import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type { HyperliquidHistoricalFill } from "../data/hyperliquid.ts";
import type { TradeReviewFill } from "../data/trade-review.ts";
import { calculateClosedCampaignPerformance } from "../engine/perp-performance.ts";
import { reconstructCampaigns } from "../engine/trade-review.ts";
import { createSqliteTradeReviewStore, resetTradeReviewStore } from "../db/trade-review-store.ts";
import { closeSqliteConnection } from "../db/sqlite-connection.ts";
import {
  fetchAccountReviewFills,
  loadTradeReviewDashboardWithFillSync,
  syncTradeReviewFills,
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

function buildFillClient(pages: HyperliquidHistoricalFill[][]): HyperliquidFillFetchClient {
  const byTimePages = pages.slice(1);
  let timePageIndex = 0;
  return {
    async getAccounts() {
      return [{ id: `master:${MASTER}`, address: ACCOUNT, kind: "MASTER", name: "Master account" }];
    },
    async getHistoricalFills() {
      return pages[0] ?? [];
    },
    async getHistoricalFillsByTime(_address, _startTime, _endTime) {
      const page = byTimePages[timePageIndex] ?? [];
      timePageIndex += 1;
      return page;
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
  const pageOne = Array.from({ length: 2000 }, (_, index) => historicalFill(`p1:${index}`, BASE + index));
  const pageTwo = Array.from({ length: 2000 }, (_, index) => historicalFill(`p2:${index}`, BASE - index - 1));
  const pageThree = [historicalFill("p3:0", BASE - 5000)];
  const result = await fetchAccountReviewFills({
    address: ACCOUNT,
    client: buildFillClient([pageOne, pageTwo, pageThree]),
  });
  assert.equal(result.pagesFetched, 3);
  assert.equal(result.fills.length, 4001);
  assert.equal(result.coverage, "FULL_AVAILABLE_WINDOW");
});

test("incremental fill paging stops when a page overlaps stored ids", async () => {
  const knownId = `${ACCOUNT}:stored`;
  const latest = [
    historicalFill("new", BASE + 10),
    historicalFill("stored", BASE),
  ];
  const older = Array.from({ length: 2000 }, (_, index) => historicalFill(`old:${index}`, BASE - index - 1));
  const result = await fetchAccountReviewFills({
    address: ACCOUNT,
    client: buildFillClient([latest, older]),
    knownFillIds: new Set([knownId]),
  });
  assert.equal(result.pagesFetched, 1);
  assert.equal(result.fills.length, 2);
  assert.ok(result.fills.some((fill) => fill.id === knownId));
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
      client: {
        getAccounts: async () => [{ id: "master", address: ACCOUNT, kind: "MASTER", name: "Master account" }],
        getHistoricalFills: async () => latest,
        getHistoricalFillsByTime: async () => [],
      },
    });
    assert.equal(sync.error, null);
    assert.equal(sync.importedFillCount, 2);

    const dashboard = await loadTradeReviewDashboardWithFillSync(store);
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
  });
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