import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type { HyperliquidHistoricalFill } from "../data/hyperliquid.ts";
import type { TradeReviewFill } from "../data/trade-review.ts";
import { TRADE_REVIEW_ENGINE_VERSION } from "../data/trade-review.ts";
import { calculateClosedCampaignPerformance } from "../engine/perp-performance.ts";
import { reconstructCampaigns, reviewCampaign } from "../engine/trade-review.ts";
import { createSqliteTradeReviewStore, resetTradeReviewStore } from "../db/trade-review-store.ts";
import { closeSqliteConnection } from "../db/sqlite-connection.ts";
import {
  fetchAccountReviewFills,
  loadTradeReviewDashboardWithFillSync,
  readTradeReviewDashboard,
  resolveConfiguredHyperliquidAddress,
  syncTradeReviewFills,
  syncTradeReviewHistory,
  type HyperliquidFillFetchClient,
} from "../lib/trade-review-service.ts";

const ACCOUNT = "0x1111111111111111111111111111111111111111";
const MASTER = "0x2222222222222222222222222222222222222222";
const BASE = Date.parse("2026-01-01T00:00:00.000Z");

function historicalFill(id: string, timeMs: number): HyperliquidHistoricalFill {
  return {
    id: `${ACCOUNT}:${id}`,
    accountAddress: ACCOUNT,
    marketId: "SOL",
    marketIdentityStatus: "RESOLVED",
    coin: "SOL",
    direction: null,
    side: "BUY",
    price: 100,
    size: 1,
    closedPnl: 0,
    fee: 0,
    feeToken: "USDC",
    timestamp: new Date(timeMs).toISOString(),
    startPosition: 0,
    orderId: null,
  };
}

function fillTimeMs(fill: HyperliquidHistoricalFill): number {
  return Date.parse(fill.timestamp ?? "");
}

function newestFills(fills: HyperliquidHistoricalFill[], limit = 2000): HyperliquidHistoricalFill[] {
  return fills.slice().sort((left, right) => fillTimeMs(right) - fillTimeMs(left) || right.id.localeCompare(left.id)).slice(0, limit);
}

function oldestFills(fills: HyperliquidHistoricalFill[], limit = 2000): HyperliquidHistoricalFill[] {
  return fills.slice().sort((left, right) => fillTimeMs(left) - fillTimeMs(right) || left.id.localeCompare(right.id)).slice(0, limit);
}

function buildWindowedFillClient(universe: HyperliquidHistoricalFill[]): HyperliquidFillFetchClient & { requestedStartTimes: number[] } {
  const requestedStartTimes: number[] = [];
  return {
    requestedStartTimes,
    async getAccounts() {
      return [{ id: `master:${MASTER}`, address: ACCOUNT, kind: "MASTER", name: "Master account" }];
    },
    async getHistoricalFills() {
      return newestFills(universe);
    },
    async getHistoricalFillsByTime(address: string, startTime: number, endTime: number) {
      if (address !== ACCOUNT) return [];
      requestedStartTimes.push(startTime);
      return oldestFills(universe.filter((fill) => {
        const time = fillTimeMs(fill);
        return time >= startTime && time <= endTime;
      }));
    },
  };
}

function reviewFill(id: string, occurredAt: string, closedPnl: number, startPosition: number, side: TradeReviewFill["side"]): TradeReviewFill {
  return {
    id: `${ACCOUNT}:${id}`,
    accountAddress: ACCOUNT,
    marketId: "SOL",
    marketIdentityStatus: "RESOLVED",
    coin: "SOL",
    direction: null,
    side,
    price: 100,
    size: 1,
    startPosition,
    closedPnl,
    fee: 0,
    feeToken: "USDC",
    occurredAt,
    source: "HYPERLIQUID",
  };
}

test("fill paging continues past two full pages until a short page", async () => {
  const universe = [
    ...Array.from({ length: 2000 }, (_, index) => historicalFill(`p1:${index}`, BASE + index)),
    ...Array.from({ length: 2000 }, (_, index) => historicalFill(`p2:${index}`, BASE + 2000 + index)),
    historicalFill("p3:0", BASE + 4000),
  ];
  const result = await fetchAccountReviewFills({
    address: ACCOUNT,
    client: buildWindowedFillClient(universe),
  });
  assert.equal(result.fills.length, 4001);
  assert.equal(result.coverage, "FULL_AVAILABLE_WINDOW");
  assert.ok(result.fills.some((fill) => fill.id === `${ACCOUNT}:p1:0`));
  assert.ok(result.fills.some((fill) => fill.id === `${ACCOUNT}:p2:0`));
  assert.ok(result.fills.some((fill) => fill.id === `${ACCOUNT}:p3:0`));
});

test("fill paging keeps same-millisecond fills that did not fit on the previous page", async () => {
  const boundary = BASE + 1999;
  const universe = [
    ...Array.from({ length: 1999 }, (_, index) => historicalFill(`old:${index}`, BASE + index)),
    historicalFill("same-ms-a", boundary),
    historicalFill("same-ms-b", boundary),
    historicalFill("newer", boundary + 10),
  ];
  const client = buildWindowedFillClient(universe);
  const result = await fetchAccountReviewFills({ address: ACCOUNT, client });
  assert.equal(result.fills.length, universe.length);
  assert.ok(result.fills.some((fill) => fill.id === `${ACCOUNT}:same-ms-a`));
  assert.ok(result.fills.some((fill) => fill.id === `${ACCOUNT}:same-ms-b`));
  assert.ok(result.fills.some((fill) => fill.id === `${ACCOUNT}:newer`));
  assert.ok(client.requestedStartTimes.some((startTime) => startTime === boundary));
});

test("a raw full fill page continues paging even if one row fails normalization", async () => {
  const firstPage = Array.from({ length: 1999 }, (_, index) => historicalFill(`kept:${index}`, BASE + index));
  const latestPage = Array.from({ length: 2000 }, (_, index) => historicalFill(`latest:${index}`, BASE + 5000 + index));
  let byTimeCalls = 0;
  const result = await fetchAccountReviewFills({
    address: ACCOUNT,
    client: {
      getAccounts: async () => [{ id: "master", address: ACCOUNT, kind: "MASTER", name: "Master account" }],
      getHistoricalFills: async () => latestPage,
      getHistoricalFillsByTime: async () => latestPage,
      getHistoricalFillPage: async () => ({ fills: latestPage, rawCount: 2000 }),
      getHistoricalFillPageByTime: async () => {
        byTimeCalls += 1;
        if (byTimeCalls === 1) return { fills: firstPage, rawCount: 2000 };
        if (byTimeCalls === 2) return { fills: latestPage, rawCount: 2000 };
        return { fills: [], rawCount: 0 };
      },
    } as HyperliquidFillFetchClient,
  });
  assert.ok(result.fills.some((fill) => fill.id === `${ACCOUNT}:latest:0`));
  assert.ok(result.fills.some((fill) => fill.id === `${ACCOUNT}:kept:0`));
  assert.equal(result.coverage, "PARTIAL_AVAILABLE_WINDOW");
  assert.equal(result.connectedToNewest, true);
});

test("fill paging reports a full window when a trailing empty page follows full pages", async () => {
  const firstPage = Array.from({ length: 2000 }, (_, index) => historicalFill(`p1:${index}`, BASE + index));
  const secondPage = Array.from({ length: 2000 }, (_, index) => historicalFill(`p2:${index}`, BASE + 2000 + index));
  let byTimeCalls = 0;
  const result = await fetchAccountReviewFills({
    address: ACCOUNT,
    client: {
      getAccounts: async () => [{ id: "master", address: ACCOUNT, kind: "MASTER", name: "Master account" }],
      getHistoricalFills: async () => newestFills([...firstPage, ...secondPage]),
      getHistoricalFillsByTime: async () => [],
      getHistoricalFillPageByTime: async () => {
        byTimeCalls += 1;
        if (byTimeCalls === 1) return { fills: firstPage, rawCount: 2000 };
        if (byTimeCalls === 2) return { fills: secondPage, rawCount: 2000 };
        return { fills: [], rawCount: 0 };
      },
    } as HyperliquidFillFetchClient,
  });
  assert.equal(result.fills.length, 4000);
  assert.equal(result.coverage, "FULL_AVAILABLE_WINDOW");
});

test("incremental fill paging reports a full window after catching up to the newest page", async () => {
  const universe = [
    ...Array.from({ length: 2000 }, (_, index) => historicalFill(`old:${index}`, BASE + index)),
    ...Array.from({ length: 2000 }, (_, index) => historicalFill(`new:${index}`, BASE + 2000 + index)),
  ];
  const result = await fetchAccountReviewFills({
    address: ACCOUNT,
    client: buildWindowedFillClient(universe),
    knownFillIds: new Set([`${ACCOUNT}:old:0`]),
  });
  assert.equal(result.fills.length, 4000);
  assert.equal(result.coverage, "FULL_AVAILABLE_WINDOW");
  assert.ok(result.fills.some((fill) => fill.id === `${ACCOUNT}:old:0`));
  assert.ok(result.fills.some((fill) => fill.id === `${ACCOUNT}:new:1999`));
});

test("fill paging stays partial when the page cap is reached on full pages", async () => {
  const universe = Array.from({ length: 50_000 }, (_, index) => historicalFill(`cap:${index}`, BASE + index));
  const result = await fetchAccountReviewFills({
    address: ACCOUNT,
    client: buildWindowedFillClient(universe),
  });
  assert.equal(result.pagesFetched, 16);
  assert.equal(result.coverage, "PARTIAL_AVAILABLE_WINDOW");
  assert.equal(result.historyIncomplete, true);
  assert.ok(result.fills.length < universe.length);
  assert.ok(result.fills.some((fill) => fill.id === `${ACCOUNT}:cap:49999`));
});

test("incremental overlap on a full newest page still backfills older retained fills", async () => {
  const knownId = `${ACCOUNT}:new:0`;
  const universe = [
    ...Array.from({ length: 2000 }, (_, index) => historicalFill(`old:${index}`, BASE + index)),
    ...Array.from({ length: 2000 }, (_, index) => historicalFill(`new:${index}`, BASE + 2000 + index)),
  ];
  const result = await fetchAccountReviewFills({
    address: ACCOUNT,
    client: buildWindowedFillClient(universe),
    knownFillIds: new Set([knownId]),
  });
  assert.ok(result.pagesFetched > 1);
  assert.equal(result.fills.length, 4000);
  assert.equal(result.coverage, "FULL_AVAILABLE_WINDOW");
  assert.ok(result.fills.some((fill) => fill.id === knownId));
  assert.ok(result.fills.some((fill) => fill.id === `${ACCOUNT}:old:0`));
});

test("fill paging stays partial when more than 2000 fills share one millisecond", async () => {
  const universe = Array.from({ length: 4001 }, (_, index) => historicalFill(`same:${index}`, BASE));
  const result = await fetchAccountReviewFills({
    address: ACCOUNT,
    client: buildWindowedFillClient(universe),
  });
  assert.equal(result.coverage, "PARTIAL_AVAILABLE_WINDOW");
  assert.equal(result.historyIncomplete, true);
  assert.ok(result.fills.length < universe.length);
});

test("import history fails closed when the retained window exceeds the page budget", async () => {
  await withDatabase("import-fill-sync", async (store) => {
    const universe = Array.from({ length: 50_000 }, (_, index) => historicalFill(`import:${index}`, BASE + index));
    const fillClient = buildWindowedFillClient(universe);
    const imported = await syncTradeReviewHistory({
      masterAddress: MASTER,
      store,
      client: { ...fillClient, getCandles: async () => [] } as never,
    });
    assert.equal(imported.fillSync.status, "STALE");
    assert.ok(imported.fillSync.error?.includes("page budget"));
    assert.equal((await store.readData()).fills.length, 0);
  });
});

test("first fill sync on an empty store includes the newest retained page", async () => {
  await withDatabase("empty-store-newest", async (store) => {
    const universe = Array.from({ length: 12_000 }, (_, index) => historicalFill(`bootstrap:${index}`, BASE + index));
    const sync = await syncTradeReviewFills({
      masterAddress: MASTER,
      store,
      client: buildWindowedFillClient(universe),
    });
    assert.equal(sync.error, null);
    assert.equal(sync.status, "LIVE");
    assert.equal(sync.coverage, "FULL_AVAILABLE_WINDOW");
    const stored = (await store.readData()).fills;
    assert.equal(stored.length, 12_000);
    assert.ok(stored.some((fill) => fill.id === `${ACCOUNT}:bootstrap:11999`));
    assert.ok(stored.some((fill) => fill.id === `${ACCOUNT}:bootstrap:0`));
  });
});

test("incremental fill sync backfills when the store only had the newest retained page", async () => {
  await withDatabase("newest-only-store", async (store) => {
    const universe = Array.from({ length: 4000 }, (_, index) => historicalFill(`all:${index}`, BASE + index));
    await store.upsertFills(newestFills(universe).map((fill) => ({
      id: fill.id,
      accountAddress: fill.accountAddress,
      marketId: fill.marketId,
      marketIdentityStatus: fill.marketIdentityStatus,
      coin: fill.coin,
      side: fill.side,
      direction: fill.direction,
      price: fill.price,
      size: fill.size,
      startPosition: fill.startPosition,
      closedPnl: fill.closedPnl,
      fee: fill.fee,
      feeToken: fill.feeToken,
      occurredAt: fill.timestamp!,
      source: "HYPERLIQUID",
    })));
    const sync = await syncTradeReviewFills({
      masterAddress: MASTER,
      store,
      client: buildWindowedFillClient(universe),
    });
    assert.equal(sync.error, null);
    assert.equal(sync.status, "LIVE");
    assert.equal(sync.coverage, "FULL_AVAILABLE_WINDOW");
    assert.equal((await store.readData()).fills.length, 4000);
  });
});

test("syncTradeReviewFills imports new fills and updates closed-campaign performance", async () => {
  await withDatabase("incremental", async (store) => {
    const openAt = new Date(BASE).toISOString();
    const closeAt = new Date(BASE + 60_000).toISOString();
    await store.upsertFills([
      reviewFill("open", openAt, 0, 0, "BUY"),
      reviewFill("close", closeAt, 8, 1, "SELL"),
    ]);
    const before = calculateClosedCampaignPerformance(reconstructCampaigns((await store.readData()).fills));
    assert.equal(before.sampleSize, 1);

    const latest = [
      historicalFill("open", Date.parse(openAt)),
      historicalFill("close", Date.parse(closeAt)),
      historicalFill("open2", BASE + 120_000),
      historicalFill("close2", BASE + 180_000),
    ];
    latest[1] = { ...latest[1], side: "SELL", startPosition: 1, closedPnl: 8 };
    latest[2] = { ...latest[2], side: "BUY", startPosition: 0 };
    latest[3] = { ...latest[3], side: "SELL", startPosition: 1, closedPnl: 5 };

    const sync = await syncTradeReviewFills({
      masterAddress: MASTER,
      store,
      client: buildWindowedFillClient(latest),
    });
    assert.equal(sync.error, null);
    assert.equal(sync.importedFillCount, 2);

    const dashboard = await loadTradeReviewDashboardWithFillSync(store, MASTER, buildWindowedFillClient(latest));
    assert.equal(dashboard.fillSync.status, "LIVE");
    const after = calculateClosedCampaignPerformance(dashboard.campaigns);
    assert.equal(after.sampleSize, 2);
    assert.equal(after.netRealized, 13);
  });
});

test("fill sync failure leaves previously stored campaigns intact", async () => {
  await withDatabase("failure", async (store) => {
    await store.upsertFills([reviewFill("open", new Date(BASE).toISOString(), 0, 0, "BUY")]);
    await store.replaceCampaigns(reconstructCampaigns((await store.readData()).fills));
    const failing = await syncTradeReviewFills({
      masterAddress: MASTER,
      store,
      client: {
        getAccounts: async () => { throw new Error("Hyperliquid unavailable"); },
        getHistoricalFills: async () => [],
        getHistoricalFillsByTime: async () => [],
      },
    });
    assert.ok(failing.error);
    assert.equal((await store.readData()).fills.length, 1);
    assert.equal((await store.readData()).campaigns.length, 1);
  });
});

test("dashboard fill sync surfaces a failed refresh instead of treating stored history as current", async () => {
  await withDatabase("stale-load", async (store) => {
    await store.upsertFills([
      reviewFill("open", new Date(BASE).toISOString(), 0, 0, "BUY"),
      reviewFill("close", new Date(BASE + 60_000).toISOString(), 8, 1, "SELL"),
    ]);
    await store.replaceCampaigns(reconstructCampaigns((await store.readData()).fills));
    const loaded = await loadTradeReviewDashboardWithFillSync(store, MASTER, {
      getAccounts: async () => { throw new Error("Hyperliquid unavailable"); },
      getHistoricalFills: async () => [],
      getHistoricalFillsByTime: async () => [],
    });
    assert.equal(loaded.fillSync.error, "Hyperliquid unavailable");
    assert.equal(loaded.fillSync.status, "STALE");
    assert.equal(calculateClosedCampaignPerformance(loaded.campaigns).sampleSize, 1);
  });
});

test("successful fill sync rebuilds campaigns when stored fills were left without a rebuild", async () => {
  await withDatabase("rebuild-heal", async (store) => {
    await store.upsertFills([
      reviewFill("open", new Date(BASE).toISOString(), 0, 0, "BUY"),
      reviewFill("close", new Date(BASE + 60_000).toISOString(), 8, 1, "SELL"),
    ]);
    assert.equal((await store.readData()).campaigns.length, 0);
    const latest = [
      historicalFill("open", BASE),
      historicalFill("close", BASE + 60_000),
    ];
    latest[1] = { ...latest[1], side: "SELL", startPosition: 1, closedPnl: 8 };
    const sync = await syncTradeReviewFills({
      masterAddress: MASTER,
      store,
      client: buildWindowedFillClient(latest),
    });
    assert.equal(sync.error, null);
    assert.equal((await store.readData()).campaigns.length, 1);
  });
});

test("incremental fill sync refuses to splice a retained-window gap", async () => {
  await withDatabase("gap", async (store) => {
    await store.upsertFills([
      reviewFill("old-open", new Date(BASE).toISOString(), 0, 0, "BUY"),
      reviewFill("old-close", new Date(BASE + 60_000).toISOString(), 8, 1, "SELL"),
    ]);
    await store.replaceCampaigns(reconstructCampaigns((await store.readData()).fills));
    const retained = [historicalFill("new-open", BASE + 86_400_000)];
    const sync = await syncTradeReviewFills({
      masterAddress: MASTER,
      store,
      client: buildWindowedFillClient(retained),
    });
    assert.ok(sync.error);
    assert.equal(sync.status, "STALE");
    assert.equal((await store.readData()).fills.length, 2);
    assert.equal(calculateClosedCampaignPerformance((await store.readData()).campaigns).netRealized, 8);
  });
});

test("import history refuses to splice a retained-window gap", async () => {
  await withDatabase("import-gap", async (store) => {
    await store.upsertFills([
      reviewFill("old-open", new Date(BASE).toISOString(), 0, 0, "BUY"),
      reviewFill("old-close", new Date(BASE + 60_000).toISOString(), 8, 1, "SELL"),
    ]);
    await store.replaceCampaigns(reconstructCampaigns((await store.readData()).fills));
    const retained = [historicalFill("new-open", BASE + 86_400_000)];
    const fillClient = buildWindowedFillClient(retained);
    const imported = await syncTradeReviewHistory({
      masterAddress: MASTER,
      store,
      client: { ...fillClient, getCandles: async () => [] } as never,
    });
    assert.equal(imported.fillSync.status, "STALE");
    assert.ok(imported.fillSync.error);
    assert.equal((await store.readData()).fills.length, 2);
    assert.equal((await store.readData()).fills.some((fill) => fill.id === `${ACCOUNT}:new-open`), false);
    assert.equal(calculateClosedCampaignPerformance((await store.readData()).campaigns).netRealized, 8);
    assert.equal(calculateClosedCampaignPerformance(imported.campaigns).sampleSize, 1);
  });
});

test("incremental fill sync refuses a disconnected newest and oldest union", async () => {
  await withDatabase("disconnected-union", async (store) => {
    const newest = Array.from({ length: 2000 }, (_, index) => historicalFill(`new:${index}`, BASE + 10_000 + index));
    const older = [historicalFill("old:0", BASE)];
    await store.upsertFills(newest.map((fill) => ({
      id: fill.id,
      accountAddress: fill.accountAddress,
      marketId: fill.marketId,
      marketIdentityStatus: fill.marketIdentityStatus,
      coin: fill.coin,
      side: fill.side,
      direction: fill.direction,
      price: fill.price,
      size: fill.size,
      startPosition: fill.startPosition,
      closedPnl: fill.closedPnl,
      fee: fill.fee,
      feeToken: fill.feeToken,
      occurredAt: fill.timestamp!,
      source: "HYPERLIQUID",
    })));
    const sync = await syncTradeReviewFills({
      masterAddress: MASTER,
      store,
      client: {
        getAccounts: async () => [{ id: "master", address: ACCOUNT, kind: "MASTER", name: "Master account" }],
        getHistoricalFills: async () => newest,
        getHistoricalFillsByTime: async () => older,
        getHistoricalFillPage: async () => ({ fills: newest, rawCount: 2000 }),
        getHistoricalFillPageByTime: async () => ({ fills: older, rawCount: older.length }),
      } as HyperliquidFillFetchClient,
    });
    assert.ok(sync.error);
    assert.equal(sync.status, "STALE");
    assert.ok(sync.error?.includes("did not connect"));
    assert.equal((await store.readData()).fills.length, 2000);
    assert.equal((await store.readData()).fills.some((fill) => fill.id === `${ACCOUNT}:old:0`), false);
  });
});

test("campaigns with unresolved fill events stay out of performance totals", async () => {
  const complete = [
    reviewFill("entry", new Date(BASE).toISOString(), 0, 0, "BUY"),
    reviewFill("exit", new Date(BASE + 10).toISOString(), 10, 1, "SELL"),
  ];
  const holed = [
    reviewFill("holed-entry", new Date(BASE + 20_000).toISOString(), 0, 0, "BUY"),
    { ...reviewFill("holed-gap", new Date(BASE + 20_005).toISOString(), 0, 1, "SELL"), size: null as never },
  ];
  const campaigns = reconstructCampaigns([...complete, ...holed]);
  const holedCampaign = campaigns.find((campaign) => campaign.fillIds.includes(`${ACCOUNT}:holed-entry`) && campaign.events.some((event) => event.kind === "UNRESOLVED"));
  assert.equal(holedCampaign?.dataCompleteness, "PARTIAL_REVIEW");
  const performance = calculateClosedCampaignPerformance(campaigns);
  assert.equal(performance.sampleSize, 1);
  assert.equal(performance.netRealized, 10);
  assert.equal(performance.excludedIncomplete, 1);
});

test("fills without a timestamp make retained history incomplete", async () => {
  const valid = historicalFill("valid", BASE);
  const result = await fetchAccountReviewFills({
    address: ACCOUNT,
    client: {
      getAccounts: async () => [{ id: "master", address: ACCOUNT, kind: "MASTER", name: "Master account" }],
      getHistoricalFills: async () => [valid, { ...valid, id: `${ACCOUNT}:bad`, timestamp: null }],
      getHistoricalFillsByTime: async () => [],
    } as HyperliquidFillFetchClient,
  });
  assert.equal(result.fills.length, 1);
  assert.equal(result.coverage, "PARTIAL_AVAILABLE_WINDOW");
  assert.equal(result.historyIncomplete, true);
});

test("newest and older fill pages must share fill IDs before coverage is full", async () => {
  const newest = Array.from({ length: 2000 }, (_, index) => historicalFill(`new:${index}`, BASE + 10_000 + index));
  const older = [historicalFill("old:0", BASE), historicalFill("old:1", BASE + 1)];
  const result = await fetchAccountReviewFills({
    address: ACCOUNT,
    client: {
      getAccounts: async () => [{ id: "master", address: ACCOUNT, kind: "MASTER", name: "Master account" }],
      getHistoricalFills: async () => newest,
      getHistoricalFillsByTime: async () => older,
      getHistoricalFillPage: async () => ({ fills: newest, rawCount: 2000 }),
      getHistoricalFillPageByTime: async () => ({ fills: older, rawCount: older.length }),
    } as HyperliquidFillFetchClient,
  });
  assert.equal(result.connectedToNewest, false);
  assert.notEqual(result.coverage, "FULL_AVAILABLE_WINDOW");
});

test("an empty first userFillsByTime page after 2000 newest fills is incomplete", async () => {
  const newest = Array.from({ length: 2000 }, (_, index) => historicalFill(`n:${index}`, BASE + index));
  const result = await fetchAccountReviewFills({
    address: ACCOUNT,
    client: {
      getAccounts: async () => [{ id: "master", address: ACCOUNT, kind: "MASTER", name: "Master account" }],
      getHistoricalFills: async () => newest,
      getHistoricalFillsByTime: async () => [],
      getHistoricalFillPage: async () => ({ fills: newest, rawCount: 2000 }),
      getHistoricalFillPageByTime: async () => ({ fills: [], rawCount: 0 }),
    } as HyperliquidFillFetchClient,
  });
  assert.equal(result.fills.length, 2000);
  assert.equal(result.connectedToNewest, false);
  assert.equal(result.historyIncomplete, true);
  assert.notEqual(result.coverage, "FULL_AVAILABLE_WINDOW");
});

test("fill sync fails closed when the first backfill page is empty after a full newest page", async () => {
  await withDatabase("empty-bytime", async (store) => {
    const newest = Array.from({ length: 2000 }, (_, index) => historicalFill(`n:${index}`, BASE + index));
    const sync = await syncTradeReviewFills({
      masterAddress: MASTER,
      store,
      client: {
        getAccounts: async () => [{ id: "master", address: ACCOUNT, kind: "MASTER", name: "Master account" }],
        getHistoricalFills: async () => newest,
        getHistoricalFillsByTime: async () => [],
        getHistoricalFillPage: async () => ({ fills: newest, rawCount: 2000 }),
        getHistoricalFillPageByTime: async () => ({ fills: [], rawCount: 0 }),
      } as HyperliquidFillFetchClient,
    });
    assert.equal(sync.status, "STALE");
    assert.ok(sync.error);
    assert.equal((await store.readData()).fills.length, 0);
  });
});

test("fill sync fails closed when a fill timestamp is missing", async () => {
  await withDatabase("missing-ts-sync", async (store) => {
    const entry = historicalFill("entry", BASE);
    const add = { ...historicalFill("add", BASE + 10), startPosition: 1, timestamp: null };
    const exit = { ...historicalFill("exit", BASE + 20), side: "SELL" as const, startPosition: 2, size: 2, closedPnl: 12 };
    const sync = await syncTradeReviewFills({
      masterAddress: MASTER,
      store,
      client: {
        getAccounts: async () => [{ id: "master", address: ACCOUNT, kind: "MASTER", name: "Master account" }],
        getHistoricalFills: async () => [entry, add, exit],
        getHistoricalFillsByTime: async () => [],
        getHistoricalFillPage: async () => ({ fills: [entry, add, exit], rawCount: 3 }),
        getHistoricalFillPageByTime: async () => ({ fills: [], rawCount: 0 }),
      } as HyperliquidFillFetchClient,
    });
    assert.equal(sync.status, "STALE");
    assert.ok(sync.error);
    assert.equal((await store.readData()).fills.length, 0);
    assert.equal(calculateClosedCampaignPerformance(reconstructCampaigns((await store.readData()).fills)).sampleSize, 0);
  });
});

function holeFillUniverse(): HyperliquidHistoricalFill[] {
  return [
    historicalFill("hole-entry", BASE + 20_000),
    {
      ...historicalFill("hole-exit", BASE + 20_020),
      side: "SELL",
      startPosition: 2,
      size: 2,
      closedPnl: 12,
    },
  ];
}

async function seedStoredFullReviewHole(
  store: ReturnType<typeof createSqliteTradeReviewStore>,
  reviewEngineVersion: string = TRADE_REVIEW_ENGINE_VERSION,
) {
  const entryAt = new Date(BASE + 20_000).toISOString();
  const exitAt = new Date(BASE + 20_020).toISOString();
  const fills = [
    reviewFill("hole-entry", entryAt, 0, 0, "BUY"),
    { ...reviewFill("hole-exit", exitAt, 12, 2, "SELL"), size: 2 },
  ];
  await store.upsertFills(fills);
  const holeId = `${ACCOUNT}:hole-entry`;
  const campaigns = reconstructCampaigns(fills).map((campaign) => (campaign.fillIds.includes(holeId)
    ? { ...campaign, dataCompleteness: "FULL_REVIEW" as const, reviewType: "RECONSTRUCTED" as const }
    : campaign));
  await store.replaceCampaigns(campaigns);
  const reviewedAt = new Date().toISOString();
  const reviews = campaigns.map((campaign) => ({
    ...reviewCampaign(campaign, [], { candles: [], reviewedAt, historicalCampaigns: campaigns }),
    reviewEngineVersion,
  }));
  await store.insertReviews(reviews);
  assert.equal(campaigns.find((campaign) => campaign.fillIds.includes(holeId))?.dataCompleteness, "FULL_REVIEW");
  assert.ok(reviews.every((review) => review.behavioral && review.reviewEngineVersion === reviewEngineVersion));
  return { fills, holeId };
}

test("stored FULL_REVIEW hole heals on successful fill sync and dashboard load", async () => {
  await withDatabase("stored-hole-sync", async (store) => {
    const universe = holeFillUniverse();
    await seedStoredFullReviewHole(store);
    const sync = await syncTradeReviewFills({
      masterAddress: MASTER,
      store,
      client: buildWindowedFillClient(universe),
    });
    assert.equal(sync.error, null);
    assert.equal(sync.status, "LIVE");
    assert.equal(sync.importedFillCount, 0);
    const storedHole = (await store.readData()).campaigns.find((campaign) => campaign.fillIds.includes(`${ACCOUNT}:hole-entry`));
    assert.equal(storedHole?.dataCompleteness, "PARTIAL_REVIEW");
    const dashboard = await loadTradeReviewDashboardWithFillSync(store, MASTER, buildWindowedFillClient(universe));
    assert.equal(dashboard.fillSync.status, "LIVE");
    const hole = dashboard.campaigns.find((campaign) => campaign.fillIds.includes(`${ACCOUNT}:hole-entry`));
    assert.equal(hole?.dataCompleteness, "PARTIAL_REVIEW");
    const performance = calculateClosedCampaignPerformance(dashboard.campaigns);
    assert.equal(performance.sampleSize, 0);
    assert.equal(performance.excludedIncomplete, 1);
    assert.notEqual(performance.netRealized, 12);
  });
});

test("stored FULL_REVIEW hole is excluded after SKIPPED fill sync dashboard load", async () => {
  await withDatabase("stored-hole-skipped", async (store) => {
    await seedStoredFullReviewHole(store, "trade-review-v2.1.0");
    const dashboard = await loadTradeReviewDashboardWithFillSync(store, null);
    assert.equal(dashboard.fillSync.status, "SKIPPED");
    const hole = dashboard.campaigns.find((campaign) => campaign.fillIds.includes(`${ACCOUNT}:hole-entry`));
    assert.equal(hole?.dataCompleteness, "PARTIAL_REVIEW");
    const performance = calculateClosedCampaignPerformance(dashboard.campaigns);
    assert.equal(performance.sampleSize, 0);
    assert.equal(performance.excludedIncomplete, 1);
  });
});

test("readTradeReviewDashboard rebuilds stored FULL_REVIEW holes without fill sync", async () => {
  await withDatabase("stored-hole-read", async (store) => {
    await seedStoredFullReviewHole(store, "trade-review-v2.1.0");
    const dashboard = await readTradeReviewDashboard(store);
    const hole = dashboard.campaigns.find((campaign) => campaign.fillIds.includes(`${ACCOUNT}:hole-entry`));
    assert.equal(hole?.dataCompleteness, "PARTIAL_REVIEW");
    assert.equal(calculateClosedCampaignPerformance(dashboard.campaigns).sampleSize, 0);
  });
});

test("complete stored campaign stays performance-eligible after no-new-fill sync", async () => {
  await withDatabase("stored-complete-sync", async (store) => {
    const openAt = new Date(BASE).toISOString();
    const closeAt = new Date(BASE + 60_000).toISOString();
    const fills = [
      reviewFill("open", openAt, 0, 0, "BUY"),
      reviewFill("close", closeAt, 8, 1, "SELL"),
    ];
    await store.upsertFills(fills);
    const campaigns = reconstructCampaigns(fills);
    await store.replaceCampaigns(campaigns);
    const reviewedAt = new Date().toISOString();
    await store.insertReviews(campaigns.map((campaign) => reviewCampaign(campaign, [], {
      candles: [], reviewedAt, historicalCampaigns: campaigns,
    })));
    const latest = [
      historicalFill("open", Date.parse(openAt)),
      { ...historicalFill("close", Date.parse(closeAt)), side: "SELL", startPosition: 1, closedPnl: 8 },
    ];
    const sync = await syncTradeReviewFills({
      masterAddress: MASTER,
      store,
      client: buildWindowedFillClient(latest),
    });
    assert.equal(sync.status, "LIVE");
    assert.equal(sync.importedFillCount, 0);
    const dashboard = await loadTradeReviewDashboardWithFillSync(store, MASTER, buildWindowedFillClient(latest));
    const performance = calculateClosedCampaignPerformance(dashboard.campaigns);
    assert.equal(performance.sampleSize, 1);
    assert.equal(performance.netRealized, 8);
  });
});

test("failed fill sync keeps last-known-good performance totals", async () => {
  await withDatabase("failed-sync-performance", async (store) => {
    const fills = [
      reviewFill("open", new Date(BASE).toISOString(), 0, 0, "BUY"),
      reviewFill("close", new Date(BASE + 60_000).toISOString(), 8, 1, "SELL"),
    ];
    await store.upsertFills(fills);
    const campaigns = reconstructCampaigns(fills);
    await store.replaceCampaigns(campaigns);
    const before = calculateClosedCampaignPerformance(campaigns);
    assert.equal(before.sampleSize, 1);
    const failing = await syncTradeReviewFills({
      masterAddress: MASTER,
      store,
      client: {
        getAccounts: async () => { throw new Error("Hyperliquid unavailable"); },
        getHistoricalFills: async () => [],
        getHistoricalFillsByTime: async () => [],
      },
    });
    assert.equal(failing.status, "STALE");
    assert.equal(reconstructCampaigns((await store.readData()).fills).length, 1);
    assert.equal((await store.readData()).campaigns.length, 1);
    assert.equal((await store.readData()).campaigns[0]?.dataCompleteness, "FULL_REVIEW");
    const dashboard = await loadTradeReviewDashboardWithFillSync(store, MASTER, {
      getAccounts: async () => { throw new Error("Hyperliquid unavailable"); },
      getHistoricalFills: async () => [],
      getHistoricalFillsByTime: async () => [],
    });
    assert.equal(dashboard.fillSync.status, "STALE");
    assert.equal(calculateClosedCampaignPerformance(dashboard.campaigns).sampleSize, 1);
    assert.equal(calculateClosedCampaignPerformance(dashboard.campaigns).netRealized, 8);
  });
});

test("incremental fill sync fails closed on page-cap overflow and keeps last-known-good fills", async () => {
  await withDatabase("incremental-page-cap", async (store) => {
    const universe = Array.from({ length: 50_000 }, (_, index) => historicalFill(`cap:${index}`, BASE + index));
    const anchor = newestFills(universe)[0]!;
    await store.upsertFills([{
      id: anchor.id,
      accountAddress: anchor.accountAddress,
      marketId: anchor.marketId,
      marketIdentityStatus: anchor.marketIdentityStatus,
      coin: anchor.coin,
      side: anchor.side,
      direction: anchor.direction,
      price: anchor.price,
      size: anchor.size,
      startPosition: anchor.startPosition,
      closedPnl: anchor.closedPnl,
      fee: anchor.fee,
      feeToken: anchor.feeToken,
      occurredAt: anchor.timestamp!,
      source: "HYPERLIQUID",
    }]);
    const sync = await syncTradeReviewFills({
      masterAddress: MASTER,
      store,
      client: buildWindowedFillClient(universe),
    });
    assert.equal(sync.status, "STALE");
    assert.ok(sync.error?.includes("page budget"));
    assert.equal((await store.readData()).fills.length, 1);
    assert.equal((await store.readData()).fills[0]?.id, anchor.id);
  });
});

test("fill sync fails closed on same-millisecond page stall", async () => {
  await withDatabase("same-ms-sync", async (store) => {
    const universe = Array.from({ length: 4001 }, (_, index) => historicalFill(`same:${index}`, BASE));
    const sync = await syncTradeReviewFills({
      masterAddress: MASTER,
      store,
      client: buildWindowedFillClient(universe),
    });
    assert.equal(sync.status, "STALE");
    assert.ok(sync.error);
    assert.equal((await store.readData()).fills.length, 0);
  });
});

test("a dropped interior fill with intact later startPosition stays out of performance totals", () => {
  const complete = [
    reviewFill("entry", new Date(BASE).toISOString(), 0, 0, "BUY"),
    reviewFill("exit", new Date(BASE + 10).toISOString(), 10, 1, "SELL"),
  ];
  const holed = [
    reviewFill("hole-entry", new Date(BASE + 20_000).toISOString(), 0, 0, "BUY"),
    { ...reviewFill("hole-exit", new Date(BASE + 20_020).toISOString(), 12, 2, "SELL"), size: 2 },
  ];
  const campaigns = reconstructCampaigns([...complete, ...holed]);
  const holedCampaign = campaigns.find((campaign) => campaign.fillIds.includes(`${ACCOUNT}:hole-entry`));
  assert.equal(holedCampaign?.dataCompleteness, "PARTIAL_REVIEW");
  const performance = calculateClosedCampaignPerformance(campaigns);
  assert.equal(performance.sampleSize, 1);
  assert.equal(performance.netRealized, 10);
  assert.equal(performance.excludedIncomplete, 1);
});

test("successful fill sync records lastSyncedAt even when no new fills arrived", async () => {
  await withDatabase("noop-sync", async (store) => {
    const latest = [
      historicalFill("open", BASE),
      historicalFill("close", BASE + 60_000),
    ];
    latest[1] = { ...latest[1], side: "SELL", startPosition: 1, closedPnl: 8 };
    await store.upsertFills([
      reviewFill("open", new Date(BASE).toISOString(), 0, 0, "BUY"),
      reviewFill("close", new Date(BASE + 60_000).toISOString(), 8, 1, "SELL"),
    ]);
    await store.replaceCampaigns(reconstructCampaigns((await store.readData()).fills));
    assert.equal((await store.readData()).lastSyncedAt, null);
    const sync = await syncTradeReviewFills({
      masterAddress: MASTER,
      store,
      client: buildWindowedFillClient(latest),
    });
    assert.equal(sync.error, null);
    assert.ok((await store.readData()).lastSyncedAt);
  });
});

test("fill sync address resolution matches the live Hyperliquid saved-or-env account", () => {
  const original = {
    HL_MASTER_ADDRESS: process.env.HL_MASTER_ADDRESS,
    HYPERLIQUID_MASTER_ADDRESS: process.env.HYPERLIQUID_MASTER_ADDRESS,
    HYPERLIQUID_WALLET_ADDRESS: process.env.HYPERLIQUID_WALLET_ADDRESS,
  };
  try {
    process.env.HL_MASTER_ADDRESS = MASTER;
    delete process.env.HYPERLIQUID_MASTER_ADDRESS;
    delete process.env.HYPERLIQUID_WALLET_ADDRESS;
    assert.equal(resolveConfiguredHyperliquidAddress({
      masterAddress: "",
      lastGoodSnapshot: { masterAddress: ACCOUNT },
    }), MASTER);
  } finally {
    if (original.HL_MASTER_ADDRESS === undefined) delete process.env.HL_MASTER_ADDRESS;
    else process.env.HL_MASTER_ADDRESS = original.HL_MASTER_ADDRESS;
    if (original.HYPERLIQUID_MASTER_ADDRESS === undefined) delete process.env.HYPERLIQUID_MASTER_ADDRESS;
    else process.env.HYPERLIQUID_MASTER_ADDRESS = original.HYPERLIQUID_MASTER_ADDRESS;
    if (original.HYPERLIQUID_WALLET_ADDRESS === undefined) delete process.env.HYPERLIQUID_WALLET_ADDRESS;
    else process.env.HYPERLIQUID_WALLET_ADDRESS = original.HYPERLIQUID_WALLET_ADDRESS;
  }
});

async function withDatabase(name: string, run: (store: ReturnType<typeof createSqliteTradeReviewStore>) => Promise<void>) {
  const originalPath = process.env.CE_DB_PATH;
  const originalPersistence = process.env.CE_PERSISTENCE;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `ce-fill-sync-${name}-`));
  const dbPath = path.join(dir, "review.sqlite");
  try {
    process.env.CE_PERSISTENCE = "sqlite";
    process.env.CE_DB_PATH = dbPath;
    closeSqliteConnection();
    resetTradeReviewStore();
    await run(createSqliteTradeReviewStore());
  } finally {
    closeSqliteConnection();
    resetTradeReviewStore();
    fs.rmSync(dir, { recursive: true, force: true });
    if (originalPath === undefined) delete process.env.CE_DB_PATH;
    else process.env.CE_DB_PATH = originalPath;
    if (originalPersistence === undefined) delete process.env.CE_PERSISTENCE;
    else process.env.CE_PERSISTENCE = originalPersistence;
  }
}