import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { HyperliquidApiError, HyperliquidClient } from "../lib/hyperliquid-client.ts";
import { refreshHyperliquidAccount } from "../lib/hyperliquid-service.ts";

const fixture = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "fixtures/hyperliquid-account-sanitized.json"), "utf8"));
const emptyPortfolio = [["day", { accountValueHistory: [[1735689600000, "0"]], pnlHistory: [[1735689600000, "0"]], vlm: "0" }]];

function stateKey(user: string, dex: string) {
  return `${user === fixture.master ? "master" : "subaccount"}:${dex || "standard"}`;
}

function fixtureFetch(overrides: Partial<Record<string, unknown>> = {}) {
  return async (_input: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}"));
    const key = body.type as string;
    if (Object.hasOwn(overrides, key)) return new Response(JSON.stringify(overrides[key]), { status: 200 });
    let payload: unknown;
    if (key === "userRole") payload = { role: "user" };
    else if (key === "subAccounts") payload = fixture.subAccounts;
    else if (key === "userAbstraction") payload = fixture.userAbstraction;
    else if (key === "spotClearinghouseState") payload = body.user === fixture.master ? fixture.spotStates.master : fixture.spotStates.subaccount;
    else if (key === "perpDexs") payload = fixture.perpDexs;
    else if (key === "clearinghouseState") payload = fixture.states[stateKey(body.user, body.dex)];
    else if (key === "metaAndAssetCtxs") payload = fixture.contexts[body.dex || "standard"];
    else if (key === "frontendOpenOrders") payload = fixture.orders[stateKey(body.user, body.dex)];
    else if (key === "userFills" || key === "userFillsByTime") payload = body.user === fixture.master ? fixture.fills : [];
    else if (key === "portfolio") payload = body.user === fixture.master ? fixture.portfolio : emptyPortfolio;
    else if (key === "delegatorSummary") payload = body.user === fixture.master ? fixture.delegatorSummary : { delegated: "0.0", undelegated: "0.0", totalPendingWithdrawal: "0.0", nPendingWithdrawals: 0 };
    else if (key === "candleSnapshot") payload = fixture.candles;
    else if (key === "l2Book") payload = fixture.l2Book;
    else if (key === "recentTrades") payload = fixture.recentTrades;
    else return new Response("unknown request", { status: 400 });
    return new Response(JSON.stringify(payload), { status: 200, headers: { "content-type": "application/json" } });
  };
}

test("normalizes long, short, subaccount, standard, and HIP-3 positions without collapsing market identity", async () => {
  const snapshot = await new HyperliquidClient(fixtureFetch()).getAccountSnapshot(fixture.master);
  assert.equal(snapshot.accounts.length, 2);
  assert.equal(snapshot.accounts[1].kind, "SUBACCOUNT");
  assert.equal(snapshot.positions.length, 3);
  assert.deepEqual(snapshot.positions.map((position) => position.marketId).sort(), ["ETH", "SOL", "xyz:XYZ100"]);
  assert.equal(snapshot.positions.find((position) => position.marketId === "SOL")?.side, "LONG");
  assert.equal(snapshot.positions.find((position) => position.marketId === "ETH")?.side, "SHORT");
  const sol = snapshot.positions.find((position) => position.marketId === "SOL")!;
  assert.equal(sol.orders.find((order) => order.id === "1")?.kind, "STOP_LOSS");
  assert.equal(sol.orders.find((order) => order.id === "2")?.kind, "TAKE_PROFIT");
  const eth = snapshot.positions.find((position) => position.marketId === "ETH")!;
  const ethTakeProfit = eth.orders.find((order) => order.id === "3");
  assert.equal(ethTakeProfit?.kind, "TAKE_PROFIT");
  assert.equal(ethTakeProfit?.triggerPrice, null);
  assert.equal(ethTakeProfit?.limitPrice, 2800);
  assert.equal(sol.recentFills.length, 1);
  assert.equal(snapshot.overview.openPositions, 3);
  assert.equal(snapshot.histories[`master:${fixture.master}`].perpDayPnl, 20);
});

test("unified-account overview uses portfolio day equity minus staking HYPE, not USDC+P/L or summed DEX account values", async () => {
  const snapshot = await new HyperliquidClient(fixtureFetch()).getAccountSnapshot(fixture.master);
  const dexAccountValues = snapshot.accountStates
    .filter((state) => state.accountId === `master:${fixture.master}`)
    .reduce((total, state) => total + (state.accountValue ?? 0), 0);
  assert.equal(snapshot.overview.abstractionMode, "unifiedAccount");
  // day accountValueHistory 2505 − 10 staking HYPE × $10 mark. Spot HYPE remains included. Includes unrealized perp P/L.
  assert.equal(snapshot.overview.accountValue, 2405);
  assert.notEqual(snapshot.overview.accountValue, 2000 + 5);
  assert.notEqual(snapshot.overview.accountValue, dexAccountValues);
  assert.equal(snapshot.overview.usdcBalance, 2000);
  assert.equal(snapshot.overview.availableBalance, 1880);
  assert.equal(snapshot.overview.availableBalanceSource, "spotClearinghouseState.tokenToAvailableAfterMaintenance.USDC");
  assert.notEqual(snapshot.overview.availableBalance, snapshot.overview.withdrawable);
  assert.notEqual(snapshot.overview.availableBalance, 1900);
  assert.equal(snapshot.overview.unrealizedPnl, 5);
  assert.equal(snapshot.overview.maintenanceMarginUsed, 120);
  assert.equal(snapshot.overview.openPositions, 3);
  assert.ok(snapshot.spotUsdc);
  assert.ok(snapshot.spotUsdc.every((item) => item.coin === "USDC"));
  assert.equal(snapshot.spotUsdc.find((item) => item.accountId === `master:${fixture.master}`)?.total, 2000);
  assert.ok(snapshot.accountSummaries);
  const masterSummary = snapshot.accountSummaries.find((item) => item.accountId === `master:${fixture.master}`);
  assert.equal(masterSummary?.abstractionMode, "unifiedAccount");
  assert.equal(masterSummary?.accountValue, 2405);
  assert.equal(masterSummary?.usdcBalance, 2000);
  assert.equal(masterSummary?.availableBalance, 1880);
  assert.equal(masterSummary?.maintenanceMarginUsed, 120);
});

test("unified account with another HIP-3 DEX does not duplicate shared USDC/account equity", async () => {
  const perpDexs = [...fixture.perpDexs, { name: "km", fullName: "Kinetiq" }];
  const states = structuredClone(fixture.states);
  states["master:km"] = {
    marginSummary: { accountValue: "2000", totalNtlPos: "50", totalRawUsd: "2000", totalMarginUsed: "10" },
    crossMarginSummary: { accountValue: "2000", totalNtlPos: "50", totalRawUsd: "2000", totalMarginUsed: "10" },
    crossMaintenanceMarginUsed: "5",
    withdrawable: "15",
    assetPositions: [{ position: {
      coin: "KM100", szi: "1", entryPx: "40", positionValue: "50", unrealizedPnl: "10", returnOnEquity: "0.2",
      leverage: { type: "cross", value: 5 }, marginUsed: "10", liquidationPx: "20",
      cumFunding: { allTime: "0", sinceOpen: "0" }, maxLeverage: 10,
    } }],
    time: 1735689600000,
  };
  states["subaccount:km"] = states["subaccount:xyz"];
  const contexts = structuredClone(fixture.contexts);
  contexts.km = [{ universe: [{ name: "KM100", szDecimals: 1, maxLeverage: 10, marginTableId: 1 }], marginTables: [], collateralToken: 0 }, [{ funding: "0", openInterest: "1", prevDayPx: "40", dayNtlVlm: "1", markPx: "50", midPx: "50" }]];
  const fetchExtraDex = async (_input: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}"));
    if (body.type === "perpDexs") return new Response(JSON.stringify(perpDexs));
    if (body.type === "clearinghouseState") {
      const key = stateKey(body.user, body.dex);
      return new Response(JSON.stringify(states[key] ?? states["subaccount:xyz"]));
    }
    if (body.type === "metaAndAssetCtxs") return new Response(JSON.stringify(contexts[body.dex || "standard"]));
    if (body.type === "frontendOpenOrders") return new Response(JSON.stringify([]));
    return fixtureFetch()(_input, init);
  };
  const snapshot = await new HyperliquidClient(fetchExtraDex).getAccountSnapshot(fixture.master);
  const masterStates = snapshot.accountStates.filter((state) => state.accountId === `master:${fixture.master}`);
  const summedDexEquity = masterStates.reduce((total, state) => total + (state.accountValue ?? 0), 0);
  assert.equal(snapshot.overview.accountValue, 2405);
  assert.ok(summedDexEquity > snapshot.overview.accountValue);
  assert.equal(snapshot.overview.usdcBalance, 2000);
  assert.equal(snapshot.overview.unrealizedPnl, 15);
  const displayed = snapshot.positions.reduce((total, position) => total + (position.positionValue ?? 0), 0);
  assert.equal(displayed, 690);
  assert.equal(snapshot.overview.openPositions, 4);
});

test("unified USDC balance ignores non-USDC spot holdings", async () => {
  const snapshot = await new HyperliquidClient(fixtureFetch()).getAccountSnapshot(fixture.master);
  assert.equal(snapshot.overview.usdcBalance, 2000);
  assert.equal(snapshot.overview.availableBalance, 1880);
  assert.equal(snapshot.spotUsdc?.every((item) => item.coin === "USDC"), true);
});

test("unified available balance is not mapped from withdrawable or USDC total-hold", async () => {
  const snapshot = await new HyperliquidClient(fixtureFetch()).getAccountSnapshot(fixture.master);
  const native = snapshot.accountStates.find((state) => state.accountId.startsWith("master:") && state.dex === "");
  const usdc = snapshot.spotUsdc?.find((item) => item.accountId.startsWith("master:"));
  assert.equal(native?.withdrawable, 850);
  assert.equal(usdc?.available, 1900);
  assert.equal(snapshot.overview.availableBalance, 1880);
  assert.notEqual(snapshot.overview.availableBalance, native?.withdrawable);
  assert.notEqual(snapshot.overview.availableBalance, usdc?.available);
});

test("standard-account overview uses native perp balances and still ignores HIP-3 DEX equity", async () => {
  const snapshot = await new HyperliquidClient(fixtureFetch({ userAbstraction: "disabled" })).getAccountSnapshot(fixture.master);
  assert.equal(snapshot.overview.abstractionMode, "disabled");
  assert.equal(snapshot.overview.accountValue, 1000);
  assert.equal(snapshot.overview.availableBalance, 850);
  assert.equal(snapshot.overview.availableBalanceSource, "clearinghouseState.withdrawable");
  assert.equal(snapshot.overview.unrealizedPnl, 5);
  assert.equal(snapshot.positions.length, 3);
});

test("portfolio-margin mode stays distinct from unified account and does not invent eligible-spot collateral", async () => {
  const snapshot = await new HyperliquidClient(fixtureFetch({ userAbstraction: "portfolioMargin" })).getAccountSnapshot(fixture.master);
  assert.equal(snapshot.overview.abstractionMode, "portfolioMargin");
  assert.equal(snapshot.overview.accountValue, 2405);
  assert.equal(snapshot.overview.usdcBalance, 2000);
  assert.equal(snapshot.overview.availableBalance, 1880);
  assert.equal(snapshot.accountSummaries?.[0]?.abstractionMode, "portfolioMargin");
});

test("unified account excludes in-flight staking-to-spot HYPE without inflating account value", async () => {
  const baseline = await new HyperliquidClient(fixtureFetch()).getAccountSnapshot(fixture.master);
  const masterId = `master:${fixture.master}`;
  const baselineMaster = baseline.accountSummaries?.find((item) => item.accountId === masterId)?.accountValue;
  const delegatorSummary = { delegated: "5", undelegated: "0.0", totalPendingWithdrawal: "5.0", nPendingWithdrawals: 1 };
  const snapshot = await new HyperliquidClient(fixtureFetch({ delegatorSummary })).getAccountSnapshot(fixture.master);
  const masterSummary = snapshot.accountSummaries?.find((item) => item.accountId === masterId);
  // Same staking HYPE excluded (5 delegated + 5 pending) whether locked or in-flight; spot HYPE stays included.
  assert.equal(masterSummary?.accountValue, baselineMaster);
});

test("Perps account summary exposes Account Value, USDC Balance, and Available Balance", () => {
  const summary = fs.readFileSync(new URL("../components/PerpsPerformanceSummary.tsx", import.meta.url), "utf8");
  assert.match(summary, />Account value</);
  assert.match(summary, />USDC balance</);
  assert.match(summary, />Available balance</);
  assert.doesNotMatch(summary, />Portfolio value</);
  assert.doesNotMatch(summary, />Withdrawable</);
});

test("handles an empty account and keeps multiple DEX discovery intact", async () => {
  const states = structuredClone(fixture.states);
  for (const key of Object.keys(states)) states[key].assetPositions = [];
  const fetchEmpty = async (_input: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}"));
    if (body.type === "clearinghouseState") return new Response(JSON.stringify(states[stateKey(body.user, body.dex)]));
    return fixtureFetch()(_input, init);
  };
  const snapshot = await new HyperliquidClient(fetchEmpty).getAccountSnapshot(fixture.master);
  assert.equal(snapshot.positions.length, 0);
  assert.deepEqual(snapshot.dexes.map((dex) => dex.id), ["", "xyz"]);
});

test("exposes future candle, L2 book, and recent-market-trade access without changing the position model", async () => {
  const client = new HyperliquidClient(fixtureFetch());
  const candles = await client.getCandles("xyz:XYZ100", "15m", 1735688700000, 1735689600000);
  const book = await client.getL2Book("SOL");
  const trades = await client.getRecentTrades("SOL");
  assert.equal(candles[0].marketId, "xyz:XYZ100");
  assert.equal(book.bids[0].price, 109.9);
  assert.equal(trades[0].side, "BUY");
});

test("keeps historical fills bound to their queried account and canonical closed-market identity", async () => {
  const client = new HyperliquidClient(fixtureFetch());
  const fills = await client.getHistoricalFills(fixture.master);
  const timed = await client.getHistoricalFillsByTime(fixture.master, 0, Date.now());
  assert.equal(fills[0].accountAddress, fixture.master);
  assert.equal(fills[0].marketId, fills[0].coin);
  assert.equal(fills[0].marketIdentityStatus, "RESOLVED");
  assert.equal(timed.length, fills.length);
});

test("does not attach one account's stops to the same symbol on another account", async () => {
  const states = structuredClone(fixture.states);
  states["subaccount:standard"] = {
    ...states["subaccount:standard"],
    marginSummary: { accountValue: "400", totalNtlPos: "110", totalRawUsd: "400", totalMarginUsed: "22" },
    crossMarginSummary: { accountValue: "400", totalNtlPos: "110", totalRawUsd: "400", totalMarginUsed: "22" },
    assetPositions: [{ position: {
      coin: "SOL", szi: "1", entryPx: "100", positionValue: "110", unrealizedPnl: "10", returnOnEquity: "0.1",
      leverage: { type: "cross", value: 5 }, marginUsed: "22", liquidationPx: "70",
      cumFunding: { allTime: "0", sinceOpen: "0" }, maxLeverage: 20,
    } }],
  };
  const orders = structuredClone(fixture.orders);
  orders["subaccount:standard"] = [{
    coin: "SOL", isPositionTpsl: false, isTrigger: true, limitPx: "0", oid: 99, orderType: "Stop Market",
    origSz: "1", reduceOnly: true, side: "A", sz: "1", timestamp: 1735689600000,
    triggerCondition: "Stop Market", triggerPx: "50",
  }];
  const fetchSplit = async (_input: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}"));
    if (body.type === "clearinghouseState") return new Response(JSON.stringify(states[stateKey(body.user, body.dex)]));
    if (body.type === "frontendOpenOrders") return new Response(JSON.stringify(orders[stateKey(body.user, body.dex)]));
    return fixtureFetch()(_input, init);
  };
  const snapshot = await new HyperliquidClient(fetchSplit).getAccountSnapshot(fixture.master);
  const masterSol = snapshot.positions.find((position) => position.marketId === "SOL" && position.accountId.startsWith("master"))!;
  const subSol = snapshot.positions.find((position) => position.marketId === "SOL" && position.accountId.startsWith("subaccount"))!;

  assert.equal(masterSol.orders.find((order) => order.kind === "STOP_LOSS")?.triggerPrice, 90);
  assert.equal(subSol.orders.find((order) => order.kind === "STOP_LOSS")?.triggerPrice, 50);
  assert.equal(masterSol.orders.some((order) => order.id === "99"), false);
  assert.equal(subSol.orders.some((order) => order.id === "1"), false);
});

test("maps already-signed cumFunding.sinceOpen to Hyperliquid UI trader-P&L sign", async () => {
  const states = structuredClone(fixture.states);
  // API positive = trader paid funding; API negative = trader received funding.
  states["master:standard"].assetPositions[0].position.cumFunding = { allTime: "1.25", sinceOpen: "0.12" };
  states["master:standard"].assetPositions[1].position.cumFunding = { allTime: "-0.50", sinceOpen: "-0.40" };
  const fetchSigned = async (_input: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}"));
    if (body.type === "clearinghouseState") return new Response(JSON.stringify(states[stateKey(body.user, body.dex)]));
    return fixtureFetch()(_input, init);
  };
  const snapshot = await new HyperliquidClient(fetchSigned).getAccountSnapshot(fixture.master);
  const paid = snapshot.positions.find((position) => position.marketId === "SOL")!;
  const received = snapshot.positions.find((position) => position.marketId === "ETH")!;

  assert.equal(paid.fundingSinceOpen, -0.12);
  assert.equal(paid.fundingAllTime, -1.25);
  assert.equal(received.fundingSinceOpen, 0.40);
  assert.equal(received.fundingAllTime, 0.50);
});

test("Hyperliquid totalNtlPos can differ from displayed position values, so exposure uses the table's notionals", async () => {
  const snapshot = await new HyperliquidClient(fixtureFetch()).getAccountSnapshot(fixture.master);
  const displayed = snapshot.positions.reduce((total, position) => total + (position.positionValue ?? 0), 0);

  assert.equal(snapshot.overview.totalNotional, 700);
  assert.equal(displayed, 640);
  assert.notEqual(snapshot.overview.totalNotional, displayed);
});

test("rejects malformed account-state responses instead of treating them as an empty portfolio", async () => {
  const client = new HyperliquidClient(fixtureFetch({ clearinghouseState: { marginSummary: [], assetPositions: [] } }));
  await assert.rejects(() => client.getAccountSnapshot(fixture.master), HyperliquidApiError);
});

test("rejects missing or malformed portfolio-day equity for shared-collateral accounts", async () => {
  const missing = new HyperliquidClient(fixtureFetch({ portfolio: [] }));
  const malformed = new HyperliquidClient(fixtureFetch({ portfolio: [["day", { accountValueHistory: [[1735689600000, "not-a-number"]], pnlHistory: [], vlm: "0" }]] }));

  await assert.rejects(() => missing.getAccountSnapshot(fixture.master), /portfolio-day equity is unavailable/);
  await assert.rejects(() => malformed.getAccountSnapshot(fixture.master), /portfolio-day equity is unavailable/);
});

test("missing portfolio-day equity preserves the matching last-good snapshot", async () => {
  const cached = await new HyperliquidClient(fixtureFetch()).getAccountSnapshot(fixture.master);
  const incomplete = new HyperliquidClient(fixtureFetch({ portfolio: [] }));
  let saveCalls = 0;
  const result = await refreshHyperliquidAccount({
    address: fixture.master, configurationSource: "SAVED", stored: { masterAddress: fixture.master, lastGoodSnapshot: cached },
    store: { saveHyperliquidLastGoodSnapshot() { saveCalls += 1; } }, client: incomplete,
  });

  assert.equal(result.status, "STALE");
  assert.equal(result.snapshot?.overview.accountValue, cached.overview.accountValue);
  assert.equal(saveCalls, 0);
});

test("API failure preserves a matching last-good snapshot", async () => {
  const cached = await new HyperliquidClient(fixtureFetch()).getAccountSnapshot(fixture.master);
  const failed = new HyperliquidClient(async () => { throw new Error("offline"); });
  const result = await refreshHyperliquidAccount({
    address: fixture.master, configurationSource: "SAVED", stored: { masterAddress: fixture.master, lastGoodSnapshot: cached },
    store: { saveHyperliquidLastGoodSnapshot() {} }, client: failed,
  });
  assert.equal(result.status, "STALE");
  assert.equal(result.snapshot?.positions.length, 3);
});

test("normalizes exchange margin tiers for position estimates", async () => {
  const contexts = structuredClone(fixture.contexts.standard);
  contexts[0].universe[0].marginTableId = 55;
  contexts[0].marginTables = [[55, { description: "tiered", marginTiers: [{ lowerBound: "0", maxLeverage: 20 }, { lowerBound: "10000", maxLeverage: 10 }] }]];
  const snapshot = await new HyperliquidClient(fixtureFetch({ metaAndAssetCtxs: contexts })).getAccountSnapshot(fixture.master);
  assert.deepEqual(snapshot.positions.find((position) => position.marketId === "SOL")?.maintenanceTiers, [{ lowerBound: 0, maxLeverage: 20 }, { lowerBound: 10000, maxLeverage: 10 }]);
});

test("SOL fixture leaves maintenance unavailable when the unlisted low table ID disagrees with max leverage", async () => {
  const client = new HyperliquidClient(fixtureFetch());
  const market = await client.getMarketContexts();
  assert.equal(market.get("SOL")?.maxLeverage, 20);
  const snapshot = await client.getAccountSnapshot(fixture.master);
  const sol = snapshot.positions.find((position) => position.marketId === "SOL");
  assert.equal(sol?.maintenanceTiers, null);
});

test("an unlisted low table ID can supply a flat tier when confirmed by descriptor max leverage", async () => {
  const contexts = structuredClone(fixture.contexts.standard);
  contexts[0].universe[0].marginTableId = 20;
  const market = await new HyperliquidClient(fixtureFetch({ metaAndAssetCtxs: contexts })).getMarketContexts();
  assert.deepEqual(market.get("SOL")?.maintenanceTiers, [{ lowerBound: 0, maxLeverage: 20 }]);
});

test("invalid explicit tables do not fall back even when the low table ID matches descriptor max leverage", async (t) => {
  const validTiers = [{ lowerBound: "0", maxLeverage: 20 }, { lowerBound: "100", maxLeverage: 10 }];
  const cases: Record<string, unknown> = {
    "missing table body": [[20]],
    "missing tiers": [[20, {}]],
    "empty tiers": [[20, { marginTiers: [] }]],
    "blank lower bound": [[20, { marginTiers: [{ lowerBound: " ", maxLeverage: 20 }] }]],
    "nonzero first bound": [[20, { marginTiers: [{ lowerBound: "1", maxLeverage: 20 }] }]],
    "duplicate bound": [[20, { marginTiers: [...validTiers, { lowerBound: "100", maxLeverage: 5 }] }]],
    "increasing leverage": [[20, { marginTiers: [...validTiers, { lowerBound: "200", maxLeverage: 15 }] }]],
    "nonpositive leverage": [[20, { marginTiers: [{ lowerBound: "0", maxLeverage: 0 }] }]],
    "duplicate table ID": [[20, { marginTiers: validTiers }], [20, { marginTiers: validTiers }]],
    "duplicate table ID with invalid then valid table": [[20], [20, { marginTiers: validTiers }]],
    "malformed table collection": {},
  };
  for (const [name, marginTables] of Object.entries(cases)) {
    await t.test(name, async () => {
      const contexts = structuredClone(fixture.contexts.standard);
      contexts[0].universe[0].marginTableId = 20;
      contexts[0].marginTables = marginTables;
      const market = await new HyperliquidClient(fixtureFetch({ metaAndAssetCtxs: contexts })).getMarketContexts();
      assert.equal(market.get("SOL")?.maintenanceTiers, null);
    });
  }
});
