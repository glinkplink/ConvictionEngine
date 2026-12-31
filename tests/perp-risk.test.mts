import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import type { HyperliquidFill, HyperliquidPosition } from "../data/hyperliquid.ts";
import {
  CE_PERP_LIVE_RISK_POLICY_VERSION,
  CE_PERP_RISK_POLICY,
  calculatePerpPortfolioRisk,
  calculatePerpPositionRisk,
  classifyAggregatePerpRisk,
  classifyPerpPositionRisk,
  classifyPerpStopProtectionState,
  classifyPerpTheme,
  classifyPerpTpPathState,
  classifyThemePerpRisk,
  buildStopProtectionPathDisplay,
  buildTpPathDisplay,
  derivePerpRiskPosture,
  formatPerpRiskActionHeadline,
  formatStopAllocation,
  reconstructCurrentPerpCampaign,
  sortPerpPositions,
  totalDisplayedNotional,
  resolvePerpActionTheme,
  resolvePerpPosturePositionPct,
  resolvePerpPostureThemePct,
  type PerpRiskPosture,
} from "../engine/perp-risk.ts";

function posture(overrides: Partial<PerpRiskPosture>): PerpRiskPosture {
  return { action: "HOLD RISK", reason: "CAPACITY_AVAILABLE", state: "NORMAL", summary: "x", ...overrides };
}

function fill(id: string, side: "BUY" | "SELL", size: number, startPosition: number, closedPnl = 0, timestamp = "2026-08-24T12:00:00.000Z"): HyperliquidFill {
  return { id, marketId: "SOL", coin: "SOL", direction: null, side, price: 100, size, closedPnl, fee: 0.1, feeToken: "USDC", timestamp, startPosition, orderId: null };
}

const HIP3_THEME_SYMBOLS = new Set(["MU", "DRAM", "SNDK", "WDC", "STX", "SKHYNIX", "SKHX", "000660", "GOLD", "XAU", "SILVER", "XAG", "PAXG", "XAUT", "NVDA", "AMD", "AVGO", "TSM", "ASML", "ARM", "SMCI", "CRWV", "ORCL", "MSFT", "GOOGL", "META", "OIL", "WTI", "CL", "NATGAS", "NG", "XLE", "XOM", "CVX", "COP", "SLB"]);

function position(overrides: Partial<HyperliquidPosition> = {}): HyperliquidPosition {
  const displaySymbol = overrides.displaySymbol ?? "SOL";
  const normalized = displaySymbol.toUpperCase().replace(/^.*:/, "").replace(/[^A-Z0-9]/g, "");
  const dex = overrides.dex ?? (HIP3_THEME_SYMBOLS.has(normalized) ? "xyz" : "");
  const item: HyperliquidPosition = {
    id: "SOL:master", accountId: "master", accountAddress: "0x1", accountName: null, dex, marketId: "SOL", coin: "SOL", displaySymbol,
    side: "LONG", size: 2, entryPrice: 100, markPrice: 110, positionValue: 220, unrealizedPnl: 20, returnOnEquity: 0.1, leverage: 5,
    marginMode: "cross", marginUsed: 44, liquidationPrice: 78, fundingSinceOpen: null, fundingAllTime: null, funding: null, openInterest: null,
    previousDayPrice: null, dayNotionalVolume: null, distanceToLiquidationPct: null, notionalToAccountValuePct: null, unrealizedPnlToAccountValuePct: null,
    orders: [], recentFills: [],
    ...overrides,
    dex,
    displaySymbol,
  };
  if (overrides.historicalFills === undefined) {
    item.historicalFills = [fill("entry", item.side === "LONG" ? "BUY" : "SELL", item.size, 0)];
  }
  return item;
}

function stop(id: string, price: number | null, size: number | null, side: "BUY" | "SELL" = "SELL", marketId = "SOL", positionWide = false) {
  return {
    id, marketId, coin: marketId, kind: "STOP_LOSS" as const, side, limitPrice: 0, triggerPrice: price, triggerCondition: "Stop Market",
    orderType: "Stop Market", size, originalSize: size, reduceOnly: true, isTrigger: true, isPositionTpsl: positionWide, timestamp: null,
  };
}

function entry(id: string, price: number | null, size: number | null, side: "BUY" | "SELL" = "BUY", marketId = "SOL") {
  return {
    id, marketId, coin: marketId, kind: "LIMIT" as const, side, limitPrice: price, triggerPrice: null, triggerCondition: "N/A",
    orderType: "Limit", size, originalSize: size, reduceOnly: false, isTrigger: false, isPositionTpsl: false, timestamp: null,
  };
}

function takeProfit(id: string, price: number | null, size: number | null, side: "BUY" | "SELL" = "SELL", marketId = "SOL") {
  return {
    id, marketId, coin: marketId, kind: "TAKE_PROFIT" as const, side, limitPrice: price, triggerPrice: price, triggerCondition: "Take Profit Market",
    orderType: "Take Profit Market", size, originalSize: size, reduceOnly: true, isTrigger: true, isPositionTpsl: false, timestamp: null,
  };
}

/** Build a fully protected LONG with exact riskPctOfAccount (entry 100, size sized so stop loss = target $). */
function downsidePosition(symbol: string, riskPct: number, accountValue: number, unrealizedPnl = 0, dex?: string): HyperliquidPosition {
  const riskDollars = (riskPct / 100) * accountValue;
  const size = riskDollars / 10; // entry 100 → stop 90 = $10 loss per unit
  return position({
    id: `${symbol}:master`,
    ...(dex !== undefined ? { dex } : {}),
    displaySymbol: symbol,
    marketId: symbol,
    coin: symbol,
    size,
    entryPrice: 100,
    markPrice: 100 + unrealizedPnl / Math.max(size, 1e-9),
    positionValue: size * 100,
    unrealizedPnl,
    historicalFills: [fill(`${symbol}-entry`, "BUY", size, 0)],
    orders: [stop(`${symbol}-stop`, 90, size, "SELL", symbol, true)],
  });
}

function protectedProfitPosition(symbol: string, lockedProfit: number, dex?: string): HyperliquidPosition {
  const size = 2;
  // entry 100, stop 100 + lockedProfit/size → positive net at stops
  const stopPrice = 100 + lockedProfit / size;
  return position({
    id: `${symbol}:master`,
    ...(dex !== undefined ? { dex } : {}),
    displaySymbol: symbol,
    marketId: symbol,
    coin: symbol,
    size,
    entryPrice: 100,
    markPrice: stopPrice + 10,
    positionValue: size * (stopPrice + 10),
    unrealizedPnl: size * 10,
    historicalFills: [fill(`${symbol}-entry`, "BUY", size, 0)],
    orders: [stop(`${symbol}-stop`, stopPrice, size, "SELL", symbol, true)],
  });
}

test("fixed partial stops plus a position-wide core stop execute only the live size", () => {
  const risk = calculatePerpPositionRisk(position({
    size: 75, entryPrice: 3, markPrice: 3.5,
    orders: [stop("partial-1", 3.1743, 20), stop("partial-2", 3.0605, 20), stop("core", 2.7709, 75, "SELL", "SOL", true)],
  }), 1_000);

  assert.deepEqual(risk.stopLegs.map((leg) => leg.quantity), [20, 20, 35]);
  assert.deepEqual(risk.stopLegs.map((leg) => leg.positionWide), [false, false, true]);
  assert.equal(risk.stopLegs.reduce((sum, leg) => sum + leg.quantity, 0), 75);
  assert.equal(risk.coveragePct, 100);
  assert.equal(risk.protection, "FULL");
  assert.match(formatStopAllocation(risk, 75), /remaining/);
});

test("position-wide core effective quantity updates after partial fills", () => {
  const risk = calculatePerpPositionRisk(position({
    size: 35, orders: [stop("core", 90, 75, "SELL", "SOL", true)],
  }), 1_000);
  assert.equal(risk.stopLegs[0].quantity, 35);
  assert.equal(risk.coveragePct, 100);
});

test("coverage never exceeds 100% even for overlapping fixed quantities", () => {
  const risk = calculatePerpPositionRisk(position({ size: 10, orders: [stop("one", 95, 8), stop("two", 90, 8)] }), 1_000);
  assert.deepEqual(risk.stopLegs.map((leg) => leg.quantity), [8, 2]);
  assert.equal(risk.coveragePct, 100);
});

test("partial take profit booked in the current campaign contributes realized P&L", () => {
  const historicalFills = [
    fill("entry", "BUY", 100, 0, 0, "2026-08-24T10:00:00.000Z"),
    fill("partial-tp", "SELL", 25, 100, 4.73, "2026-08-24T11:00:00.000Z"),
  ];
  const item = position({ size: 75, entryPrice: 3, markPrice: 3.5, historicalFills, orders: [stop("core", 2.9, 75, "SELL", "SOL", true)] });
  const campaign = reconstructCurrentPerpCampaign(item);
  const risk = calculatePerpPositionRisk(item, 1_000);
  assert.equal(campaign.realizedPnl, 4.73);
  assert.ok(Math.abs(risk.netPnlAtStops! - (-2.77)) < 1e-9);
});

test("pending adverse adds change weighted average entry before the position-wide stop executes", () => {
  const risk = calculatePerpPositionRisk(position({
    size: 10, entryPrice: 100, markPrice: 110,
    orders: [entry("add", 90, 5), stop("core", 80, 100, "SELL", "SOL", true)],
  }), 1_000);

  // 10 @ 100 plus 5 @ 90 becomes 15 @ 96.666..., all stopped at 80.
  assert.equal(risk.coveragePct, 100);
  assert.deepEqual(risk.stopLegs.map((leg) => [leg.orderId, leg.quantity]), [["core", 15]]);
  assert.ok(Math.abs(risk.currentAndOrdersWorstCasePnl! - (-250)) < 1e-9);
  assert.ok(Math.abs(risk.netPnlAtStops! - (-250)) < 1e-9);
  assert.equal(risk.currentCampaignPnlAtMark, 100);
  assert.ok(Math.abs(risk.givebackFromMark! - (-350)) < 1e-9);
  assert.match(formatStopAllocation(risk, 10), /100% remaining/);
});

test("a close-position stop closes only live size and does not double-count deeper reduce-only stops", () => {
  const risk = calculatePerpPositionRisk(position({
    size: 10, entryPrice: 100, markPrice: 120,
    orders: [
      stop("partial", 105, 5),
      stop("close-position", 100, 10, "SELL", "SOL", true),
      stop("deeper", 95, 5),
    ],
  }), 1_000);

  assert.deepEqual(risk.stopLegs.map((leg) => [leg.orderId, leg.quantity]), [["partial", 5], ["close-position", 5]]);
  assert.equal(risk.expectedStopPnl, 25);
  assert.equal(risk.netPnlAtStops, 25);
  assert.equal(risk.coveragePct, 100);
});

test("terminal outcome is unavailable when a deeper entry reopens exposure after a whole-position stop", () => {
  const risk = calculatePerpPositionRisk(position({
    size: 10, entryPrice: 100, markPrice: 110,
    orders: [
      stop("close-position", 95, 10, "SELL", "SOL", true),
      entry("reopen", 90, 5),
      stop("reopen-stop", 85, 5),
    ],
  }), 1_000);

  assert.deepEqual(risk.stopLegs.map((leg) => [leg.orderId, leg.quantity]), [["close-position", 10]]);
  assert.equal(risk.expectedStopPnl, -50);
  assert.equal(risk.outcome, "UNAVAILABLE");
  assert.equal(risk.givebackFromMark, null);
});

test("terminal outcome is unavailable with or without a deeper stop after whole-position invalidation", () => {
  const baseOrders = [
    stop("close-position", 95, 10, "SELL", "SOL", true),
    entry("reopen", 90, 5),
  ];
  const withoutDeeperStop = calculatePerpPositionRisk(position({
    size: 10, entryPrice: 100, markPrice: 110, orders: baseOrders,
  }), 1_000);
  const withDeeperStop = calculatePerpPositionRisk(position({
    size: 10, entryPrice: 100, markPrice: 110,
    orders: [...baseOrders, stop("reopen-stop", 85, 5)],
  }), 1_000);

  assert.equal(withoutDeeperStop.outcome, "UNAVAILABLE");
  assert.equal(withoutDeeperStop.currentAndOrdersWorstCasePnl, null);
  assert.equal(withDeeperStop.outcome, "UNAVAILABLE");
  assert.equal(withDeeperStop.currentAndOrdersWorstCasePnl, null);
});

test("a fixed-size stop reaching flat cancels deeper stop coverage and leaves the reopened outcome unavailable", () => {
  for (const deeperTrigger of [85, 90]) {
    const risk = calculatePerpPositionRisk(position({
      size: 10, entryPrice: 100, markPrice: 110,
      orders: [stop("fixed-full-stop", 95, 10), entry("reopen", 90, 5), stop("deeper-stop", deeperTrigger, 5)],
    }), 1_000);

    assert.deepEqual(risk.stopLegs.map((leg) => [leg.orderId, leg.positionWide]), [["fixed-full-stop", false]]);
    assert.equal(risk.protection, "PARTIAL");
    assert.equal(risk.outcome, "UNAVAILABLE");
    assert.equal(risk.currentOpenRiskPnl, -50);
    assert.equal(risk.maxPlannedRiskPnl, null);
    assert.equal(risk.givebackFromMark, null);
  }
});

test("terminal outcome is unavailable when a deeper bid reopens exposure without a stop", () => {
  const risk = calculatePerpPositionRisk(position({
    size: 10, entryPrice: 100, markPrice: 110,
    orders: [
      stop("close-position", 95, 10, "SELL", "SOL", true),
      entry("reopen", 90, 5),
    ],
  }), 1_000);

  assert.equal(risk.protection, "PARTIAL");
  assert.equal(risk.outcome, "UNAVAILABLE");
  assert.equal(risk.currentAndOrdersWorstCasePnl, null);
  assert.equal(risk.givebackFromMark, null);
  assert.match(risk.simulationLimitation!, /leave exposure open/i);
});

test("simulation terminates when no deeper entries remain after exposure reaches zero", () => {
  const risk = calculatePerpPositionRisk(position({
    size: 10, entryPrice: 100, markPrice: 110,
    orders: [stop("close-position", 95, 10, "SELL", "SOL", true)],
  }), 1_000);

  assert.deepEqual(risk.stopLegs.map((leg) => [leg.orderId, leg.quantity]), [["close-position", 10]]);
  assert.equal(risk.expectedStopPnl, -50);
  assert.equal(risk.netPnlAtStops, -50);
  assert.equal(risk.coveragePct, 100);
  assert.equal(risk.givebackFromMark, -150);
});

test("an already-consumed position-wide stop does not protect reopened exposure", () => {
  const risk = calculatePerpPositionRisk(position({
    size: 10, entryPrice: 100, markPrice: 110,
    orders: [
      stop("close-position", 95, 10, "SELL", "SOL", true),
      entry("reopen", 90, 5),
    ],
  }), 1_000);

  assert.deepEqual(risk.stopLegs.map((leg) => leg.orderId), ["close-position"]);
  assert.equal(risk.protection, "PARTIAL");
  assert.equal(risk.outcome, "UNAVAILABLE");
});

test("LIT-like adverse path is unavailable after a deeper bid reopens exposure without surviving stops", () => {
  const litOrders = [
    stop("partial-1", 3.2449, 20, "SELL", "LIT"),
    stop("partial-2", 3.0605, 20, "SELL", "LIT"),
    entry("bid-1", 2.9013, 14, "BUY", "LIT"),
    stop("close-position", 2.7709, 75, "SELL", "LIT", true),
    entry("bid-2", 2.5, 20, "BUY", "LIT"),
    stop("deeper-stop", 2.4, 20, "SELL", "LIT"),
  ];
  const withDeeper = calculatePerpPositionRisk(position({
    id: "LIT:master", displaySymbol: "LIT", marketId: "LIT", coin: "LIT",
    size: 75, entryPrice: 3, markPrice: 3.5,
    historicalFills: [fill("lit-entry", "BUY", 75, 0)],
    orders: litOrders,
  }), 1_000);
  const withoutDeeper = calculatePerpPositionRisk(position({
    id: "LIT:master", displaySymbol: "LIT", marketId: "LIT", coin: "LIT",
    size: 75, entryPrice: 3, markPrice: 3.5,
    historicalFills: [fill("lit-entry", "BUY", 75, 0)],
    orders: litOrders.slice(0, 4),
  }), 1_000);

  assert.deepEqual(withDeeper.stopLegs.map((leg) => [leg.orderId, leg.quantity]), [
    ["partial-1", 20],
    ["partial-2", 20],
    ["close-position", 49],
  ]);
  assert.equal(withDeeper.outcome, "UNAVAILABLE");
  assert.equal(withDeeper.currentAndOrdersWorstCasePnl, null);
  assert.equal(withoutDeeper.coveragePct, 100);
});

test("stop quantity percentages allocate original exposure first and require positive original size", () => {
  const item = position({
    size: 10,
    orders: [entry("add", 105, 5), stop("partial", 100, 4), stop("close", 95, 0, "SELL", "SOL", true)],
  });
  const risk = calculatePerpPositionRisk(item, 1_000);
  const { steps } = buildStopProtectionPathDisplay(item, risk);
  assert.deepEqual(steps.map((step) => [step.positionPct, step.addsPct]), [[40, 0], [60, 50]]);
  const zeroSize = buildStopProtectionPathDisplay({ ...item, size: 0 }, risk);
  assert.ok(zeroSize.steps.every((step) => step.positionPct === undefined && step.addsPct === undefined));
});

test("stop allocation uses peak concurrent exposure rather than cumulative entries", () => {
  const risk = calculatePerpPositionRisk(position({
    size: 10, entryPrice: 100, markPrice: 110,
    orders: [
      stop("partial", 100, 5),
      entry("add", 90, 5),
      stop("core", 80, 10, "SELL", "SOL", true),
    ],
  }), 1_000);
  assert.equal(formatStopAllocation(risk, 10), "$100.00 × 50% · $80.00 × 100% remaining");
});

test("realized partial profit is included once with a pending add and eventual campaign stop", () => {
  const historicalFills = [
    fill("entry", "BUY", 10, 0, 0, "2026-08-24T10:00:00.000Z"),
    fill("partial-profit", "SELL", 3, 10, 30, "2026-08-24T11:00:00.000Z"),
  ];
  const risk = calculatePerpPositionRisk(position({
    size: 7, entryPrice: 100, markPrice: 110, historicalFills,
    orders: [entry("add", 90, 3), stop("core", 80, 10, "SELL", "SOL", true)],
  }), 1_000);

  assert.equal(risk.campaign.realizedPnl, 30);
  assert.equal(risk.expectedStopPnl, -170);
  assert.equal(risk.maxPlannedRiskPnl, -170);
  assert.equal(risk.netPnlAtStops, -140);
  assert.equal(risk.riskDollars, 170);
  assert.equal(risk.currentCampaignPnlAtMark, 100);
  assert.equal(risk.givebackFromMark, -240);
});

test("no pending order preserves the current-position stop path", () => {
  const risk = calculatePerpPositionRisk(position({
    size: 2, entryPrice: 100, markPrice: 110, orders: [stop("core", 90, 2)],
  }), 1_000);
  assert.equal(risk.expectedStopPnl, -20);
  assert.equal(risk.currentAndOrdersWorstCasePnl, -20);
  assert.equal(risk.netPnlAtStops, -20);
  assert.equal(risk.givebackFromMark, -40);
});

test("a non-terminal partial path is Defined P/L, not Profit Locked or a full giveback", () => {
  const risk = calculatePerpPositionRisk(position({
    size: 10, entryPrice: 100, markPrice: 110, orders: [stop("partial", 90, 6)],
  }), 1_000);
  assert.equal(risk.protection, "PARTIAL");
  assert.equal(risk.netPnlAtStops, -60);
  assert.equal(risk.currentAndOrdersWorstCasePnl, null);
  assert.equal(risk.givebackFromMark, null);
  assert.match(risk.simulationLimitation!, /leave exposure open/i);
});

test("same-price entry and stop ambiguity fails closed", () => {
  const risk = calculatePerpPositionRisk(position({
    size: 10, entryPrice: 100, markPrice: 110,
    orders: [entry("add", 90, 5), stop("core", 90, 15)],
  }), 1_000);
  assert.equal(risk.protection, "UNKNOWN");
  assert.equal(risk.netPnlAtStops, null);
  assert.match(risk.simulationLimitation!, /same price/i);
});

test("stop-limit orders fail closed because an adverse-path fill price is not guaranteed", () => {
  const stopLimit = { ...stop("stop-limit", 90, 2), orderType: "Stop Limit", triggerCondition: "Stop Limit", limitPrice: 89 };
  const risk = calculatePerpPositionRisk(position({ orders: [stopLimit] }), 1_000);
  assert.equal(risk.protection, "UNKNOWN");
  assert.equal(risk.netPnlAtStops, null);
  assert.match(risk.simulationLimitation!, /stop-limit/i);
});

test("short campaigns mirror pending-add, weighted-entry, and stop-path accounting", () => {
  const risk = calculatePerpPositionRisk(position({
    side: "SHORT", size: 10, entryPrice: 100, markPrice: 90,
    historicalFills: [fill("short-entry", "SELL", 10, 0)],
    orders: [entry("short-add", 110, 5, "SELL"), stop("short-core", 120, 100, "BUY", "SOL", true)],
  }), 1_000);

  assert.deepEqual(risk.stopLegs.map((leg) => [leg.orderId, leg.quantity]), [["short-core", 15]]);
  assert.ok(Math.abs(risk.expectedStopPnl! - (-250)) < 1e-9);
  assert.ok(Math.abs(risk.netPnlAtStops! - (-250)) < 1e-9);
  assert.equal(risk.currentCampaignPnlAtMark, 100);
  assert.ok(Math.abs(risk.givebackFromMark! - (-350)) < 1e-9);
});

test("profitable campaign with large mark giveback remains PROFIT LOCKED", () => {
  const risk = calculatePerpPositionRisk(position({ entryPrice: 80, markPrice: 120, unrealizedPnl: 80, orders: [stop("profit", 90, 2)] }), 1_000);
  assert.equal(risk.netPnlAtStops, 20);
  assert.equal(risk.givebackFromMark, -60);
  assert.equal(risk.riskDollars, 0);
  assert.equal(risk.outcome, "PROTECTED_PROFIT");
  assert.equal(classifyPerpPositionRisk(risk.riskPctOfAccount).level, "LOW");
  assert.equal(classifyPerpStopProtectionState(risk, risk.stopLegs.length), "PROFIT LOCKED");
});

test("stop protection state follows sequential coverage and campaign floor", () => {
  const unprotected = calculatePerpPositionRisk(position({ orders: [] }), 1_000);
  assert.equal(classifyPerpStopProtectionState(unprotected, 0), "UNPROTECTED");

  const partial = calculatePerpPositionRisk(position({ size: 10, orders: [stop("half", 95, 5, "SELL", "SOL", false)] }), 1_000);
  assert.equal(partial.protection, "PARTIAL");
  assert.equal(classifyPerpStopProtectionState(partial, partial.stopLegs.length), "PARTIAL");

  const protectedFlat = calculatePerpPositionRisk(position({ size: 2, orders: [stop("flat", 100, 2, "SELL", "SOL", true)] }), 1_000);
  assert.equal(classifyPerpStopProtectionState(protectedFlat, protectedFlat.stopLegs.length), "PROTECTED");
});

test("tp path state evaluates planned reduction and runner remainder in order", () => {
  const noPlan = buildTpPathDisplay(position({ orders: [] }));
  assert.equal(classifyPerpTpPathState(position({ orders: [] }), noPlan.summary), "NO PLAN");

  const thin = buildTpPathDisplay(position({ size: 10, entryPrice: 100, orders: [takeProfit("tp1", 120, 1)] }));
  assert.equal(classifyPerpTpPathState(position({ size: 10, entryPrice: 100, orders: [takeProfit("tp1", 120, 1)] }), thin.summary), "THIN");

  const runnerFriendly = buildTpPathDisplay(position({
    size: 10,
    entryPrice: 100,
    orders: [takeProfit("tp1", 120, 2), takeProfit("tp2", 130, 2)],
  }));
  assert.equal(classifyPerpTpPathState(position({
    size: 10,
    entryPrice: 100,
    orders: [takeProfit("tp1", 120, 2), takeProfit("tp2", 130, 2)],
  }), runnerFriendly.summary), "RUNNER-FRIENDLY");
  assert.ok(runnerFriendly.runnerPct !== null && runnerFriendly.runnerPct >= 50);

  const overHarvested = buildTpPathDisplay(position({
    size: 10,
    entryPrice: 100,
    orders: [takeProfit("tp1", 120, 4), takeProfit("tp2", 130, 4)],
  }));
  assert.equal(classifyPerpTpPathState(position({
    size: 10,
    entryPrice: 100,
    orders: [takeProfit("tp1", 120, 4), takeProfit("tp2", 130, 4)],
  }), overHarvested.summary), "OVER-HARVESTED");
});

test("stop and tp path display builders expose skeletal rail milestones", () => {
  const risk = calculatePerpPositionRisk(position({
    size: 10,
    entryPrice: 2400,
    markPrice: 2558,
    orders: [stop("sl1", 2450, 5.5, "SELL", "SOL", false), stop("sl2", 2380, 4.5, "SELL", "SOL", false)],
  }), 10_000);
  const stopDisplay = buildStopProtectionPathDisplay(position({
    size: 10,
    entryPrice: 2400,
    markPrice: 2558,
    orders: [stop("sl1", 2450, 5.5, "SELL", "SOL", false), stop("sl2", 2380, 4.5, "SELL", "SOL", false)],
  }), risk);
  assert.equal(stopDisplay.steps.length, 2);
  assert.equal(stopDisplay.steps[0].label, "SL1");
  assert.ok(stopDisplay.steps[0].stoppedPct > 49 && stopDisplay.steps[0].stoppedPct < 56);

  const tpDisplay = buildTpPathDisplay(position({
    size: 10,
    entryPrice: 100,
    orders: [takeProfit("tp1", 120, 1), takeProfit("tp2", 130, 2), takeProfit("tp3", 140, 3)],
  }));
  assert.equal(tpDisplay.steps.length, 3);
  assert.equal(tpDisplay.steps[0].label, "TP1");
  assert.ok(tpDisplay.runnerPct !== null && tpDisplay.runnerPct > 0);
});

test("multi-stop LONG processes highest trigger first", () => {
  const risk = calculatePerpPositionRisk(position({ size: 10, orders: [stop("low", 90, 6), stop("high", 95, 6)] }), 1_000);
  assert.deepEqual(risk.stopLegs.map((leg) => [leg.orderId, leg.quantity]), [["high", 6], ["low", 4]]);
  assert.equal(risk.expectedStopPnl, -70);
});

test("multi-stop SHORT processes lowest trigger first", () => {
  const risk = calculatePerpPositionRisk(position({
    side: "SHORT", size: 10, historicalFills: [fill("entry", "SELL", 10, 0)],
    orders: [stop("high", 120, 6, "BUY"), stop("low", 110, 6, "BUY")],
  }), 1_000);
  assert.deepEqual(risk.stopLegs.map((leg) => [leg.orderId, leg.quantity]), [["low", 6], ["high", 4]]);
  assert.equal(risk.expectedStopPnl, -140);
});

test("position reversal starts a new campaign and excludes prior-side realized P&L", () => {
  const historicalFills = [
    fill("long-entry", "BUY", 5, 0, 0, "2026-08-24T09:00:00.000Z"),
    fill("reverse-short", "SELL", 8, 5, 10, "2026-08-24T10:00:00.000Z"),
    fill("short-partial", "BUY", 1, -3, 4, "2026-08-24T11:00:00.000Z"),
  ];
  const campaign = reconstructCurrentPerpCampaign(position({ side: "SHORT", size: 2, historicalFills }));
  assert.equal(campaign.status, "AVAILABLE");
  assert.equal(campaign.realizedPnl, 4);
  assert.deepEqual(campaign.fillIds, ["reverse-short", "short-partial"]);
});

test("campaign P&L is unavailable when fill coverage never reaches a zero or reversal boundary", () => {
  const campaign = reconstructCurrentPerpCampaign(position({ historicalFills: [fill("partial", "SELL", 1, 3, 2)] }));
  assert.equal(campaign.status, "UNAVAILABLE");
  assert.match(campaign.limitation!, /began before/);
});

test("same-timestamp ladder fills reconstruct in start-position order, not fill-id order", () => {
  const at = "2026-08-25T21:07:19.956Z";
  const historicalFills = [
    fill("close-prior", "SELL", 0.13, 0.13, -1.61, "2026-08-24T16:56:54.805Z"),
    fill("open-prior", "BUY", 0.13, 0, 0, "2026-08-24T14:12:12.182Z"),
    fill("239934146837783", "BUY", 0.02, 0.08, 0, at),
    fill("1101803596214024", "BUY", 0.02, 0.06, 0, at),
    fill("946686701636999", "BUY", 0.02, 0.04, 0, at),
    fill("711649257997583", "BUY", 0.02, 0.02, 0, at),
    fill("289344780854684", "BUY", 0.02, 0, 0, at),
  ];
  const item = position({
    displaySymbol: "ZEC", marketId: "ZEC", coin: "ZEC", size: 0.1, entryPrice: 765, markPrice: 770.11,
    historicalFills,
    orders: [stop("partial", 748.9, 0.07, "SELL", "ZEC"), stop("core", 684.63, 0, "SELL", "ZEC", true)],
  });
  const campaign = reconstructCurrentPerpCampaign(item);
  assert.equal(campaign.status, "AVAILABLE");
  assert.equal(campaign.realizedPnl, 0);
  assert.deepEqual(campaign.fillIds, ["289344780854684", "711649257997583", "946686701636999", "1101803596214024", "239934146837783"]);
  const risk = calculatePerpPositionRisk(item, 1_000);
  assert.equal(risk.protection, "FULL");
  assert.equal(risk.coveragePct, 100);
  assert.ok(risk.netPnlAtStops !== null);
  assert.equal(classifyPerpPositionRisk(risk.riskPctOfAccount).level, "LOW");
});

test("same-timestamp short adds reconstruct from the start-position chain", () => {
  const at = "2026-08-25T21:07:19.956Z";
  const historicalFills = [
    fill("1-later", "SELL", 1, -1, 0, at),
    fill("2-first", "SELL", 1, 0, 0, at),
  ];
  const campaign = reconstructCurrentPerpCampaign(position({
    side: "SHORT", size: 2, historicalFills, orders: [stop("core", 120, 2, "BUY")],
  }));
  assert.equal(campaign.status, "AVAILABLE");
  assert.deepEqual(campaign.fillIds, ["2-first", "1-later"]);
});

test("aggregate downside is unavailable with partial coverage while locked profit stays separate", () => {
  const winner = position({ id: "winner", entryPrice: 100, orders: [stop("winner-stop", 110, 2)] });
  const loser = position({ id: "loser", displaySymbol: "ETH", marketId: "ETH", entryPrice: 100, orders: [stop("loser-stop", 80, 2, "SELL", "ETH")] });
  const partial = position({ id: "partial", displaySymbol: "LIT", marketId: "LIT", size: 10, orders: [stop("partial-stop", 90, 6, "SELL", "LIT")] });
  const total = calculatePerpPortfolioRisk([winner, loser, partial], 1_000);
  assert.equal(total.riskDollars, null);
  assert.equal(total.lockedProfitDollars, 20);
  assert.equal(total.positionsWithProtectionGaps, 1);
});

test("aggregate downside is unavailable rather than zero when a position is unprotected", () => {
  const protectedItem = position({ orders: [stop("protected", 90, 2)] });
  const unprotectedItem = position({ id: "unprotected", displaySymbol: "HYPE", orders: [] });
  const total = calculatePerpPortfolioRisk([protectedItem, unprotectedItem], 1_000);
  assert.equal(total.riskDollars, null);
  assert.equal(total.positionsWithProtectionGaps, 1);
  assert.equal(total.accountRiskState, "CRITICAL");
  assert.equal(total.posture.action, "PROTECT NOW");
});

test("supports independent Position Value, PNL, ROE, Theme, and net-risk sorting", () => {
  const btc = position({ id: "BTC", displaySymbol: "BTC", positionValue: 100, unrealizedPnl: 5, returnOnEquity: 0.2, orders: [stop("btc", 99, 2)] });
  const nvda = position({ id: "NVDA", displaySymbol: "NVDA", positionValue: 500, unrealizedPnl: -5, returnOnEquity: -0.1, orders: [stop("nvda", 80, 2)] });
  const risks = new Map([[btc.id, calculatePerpPositionRisk(btc, 1_000)], [nvda.id, calculatePerpPositionRisk(nvda, 1_000)]]);
  assert.deepEqual(sortPerpPositions([btc, nvda], risks, "value", "desc").map((item) => item.id), ["NVDA", "BTC"]);
  assert.deepEqual(sortPerpPositions([btc, nvda], risks, "pnl", "asc").map((item) => item.id), ["NVDA", "BTC"]);
  assert.deepEqual(sortPerpPositions([btc, nvda], risks, "roe", "desc").map((item) => item.id), ["BTC", "NVDA"]);
  assert.deepEqual(sortPerpPositions([btc, nvda], risks, "theme", "asc").map((item) => item.id), ["NVDA", "BTC"]);
  assert.deepEqual(sortPerpPositions([btc, nvda], risks, "risk", "desc").map((item) => item.id), ["BTC", "NVDA"]);
});

test("risk column sorts by campaign net P&L at stops, not downside dollars only", () => {
  const gold = protectedProfitPosition("GOLD", 60);
  const silver = protectedProfitPosition("SILVER", 20);
  const loser = downsidePosition("SOL", 4, 1_000);
  const risks = new Map([
    [gold.id, calculatePerpPositionRisk(gold, 1_000)],
    [silver.id, calculatePerpPositionRisk(silver, 1_000)],
    [loser.id, calculatePerpPositionRisk(loser, 1_000)],
  ]);
  assert.deepEqual(
    sortPerpPositions([gold, silver, loser], risks, "risk", "desc").map((item) => item.displaySymbol),
    ["GOLD", "SILVER", "SOL"],
  );
  assert.deepEqual(
    sortPerpPositions([gold, silver, loser], risks, "risk", "asc").map((item) => item.displaySymbol),
    ["SOL", "SILVER", "GOLD"],
  );
});

test("central theme registry covers traded crypto, memory, and metals symbols", () => {
  for (const symbol of ["BTC", "ETH", "SOL", "BNB", "HYPE", "LIT", "JTO", "ENA", "ONDO", "ZEC", "FARTCOIN"]) assert.equal(classifyPerpTheme(symbol), "Crypto");
  for (const symbol of ["MU", "xyz:DRAM", "SK-HYNIX", "xyz:000660"]) assert.equal(classifyPerpTheme(symbol), "Memory");
  for (const symbol of ["xyz:GOLD", "SILVER", "XAU", "XAG"]) assert.equal(classifyPerpTheme(symbol), "Metals");
  assert.equal(classifyPerpTheme("UNKNOWN"), "UNCLASSIFIED");
});

test("displayed total exposure equals the sum of position values", () => {
  assert.equal(totalDisplayedNotional([position({ positionValue: 220 }), position({ id: "ETH", positionValue: 320 })]), 540);
});

test("net-at-stops excludes funding so a sign flip cannot change stop simulation", () => {
  const orders = [stop("core", 90, 2)];
  const without = calculatePerpPositionRisk(position({ fundingSinceOpen: null, orders }), 1_000);
  const paid = calculatePerpPositionRisk(position({ fundingSinceOpen: -0.12, orders }), 1_000);
  const received = calculatePerpPositionRisk(position({ fundingSinceOpen: 0.12, orders }), 1_000);
  assert.equal(without.netPnlAtStops, paid.netPnlAtStops);
  assert.equal(without.netPnlAtStops, received.netPnlAtStops);
});

test("live risk policy version is explicit and aggregate high max is 25", () => {
  assert.equal(CE_PERP_LIVE_RISK_POLICY_VERSION, "ce-perps-live-risk-v5");
  assert.equal(CE_PERP_RISK_POLICY.aggregate.highMaxPctOfAccount, 25);
  assert.equal(CE_PERP_RISK_POLICY.theme.highMaxPctOfAccount, 12);
});

test("realized campaign losses are excluded from current stop-path downside", () => {
  const accountValue = 269.13;
  const item = position({
    id: "SILVER:master", displaySymbol: "SILVER", marketId: "SILVER", coin: "SILVER",
    size: 1, entryPrice: 100, markPrice: 100.63, positionValue: 100.63, unrealizedPnl: 0.63,
    historicalFills: [
      fill("entry", "BUY", 2, 0, 0, "2026-08-21T15:00:00.000Z"),
      fill("partial", "SELL", 1, 2, -9.48, "2026-08-25T02:12:00.000Z"),
    ],
    orders: [stop("core", 88.73, 1, "SELL", "SILVER", true)],
  });
  const risk = calculatePerpPositionRisk(item, accountValue);

  assert.equal(risk.campaign.realizedPnl, -9.48);
  assert.ok(Math.abs(risk.expectedStopPnl! - (-11.27)) < 1e-9);
  assert.ok(Math.abs(risk.maxPlannedRiskPnl! - (-11.27)) < 1e-9);
  assert.ok(Math.abs(risk.currentOpenRiskPnl! - (-11.27)) < 1e-9);
  assert.equal(risk.pendingIncrementalRiskPnl, 0);
  assert.ok(Math.abs(risk.netPnlAtStops! - (-20.75)) < 1e-9);
  assert.ok(Math.abs(risk.currentCampaignPnlAtMark! - (-8.85)) < 1e-9);
  assert.ok(Math.abs(risk.givebackFromMark! - (-11.90)) < 1e-9);
  assert.ok(Math.abs(risk.riskDollars! - 11.27) < 1e-9);
  assert.ok(risk.riskPctOfAccount! > 4.1 && risk.riskPctOfAccount! < 4.3);
  assert.ok(Math.abs(risk.campaignFloorPctOfAccount! - (-7.71)) < 0.01);
  assert.equal(classifyPerpPositionRisk(risk.riskPctOfAccount).level, "HIGH");
});

test("realized campaign gains do not erase current stop-path downside", () => {
  const item = position({
    size: 1, entryPrice: 100, markPrice: 103, positionValue: 103, unrealizedPnl: 3,
    historicalFills: [
      fill("entry", "BUY", 2, 0, 0, "2026-08-21T15:00:00.000Z"),
      fill("partial", "SELL", 1, 2, 15, "2026-08-25T02:12:00.000Z"),
    ],
    orders: [stop("core", 90, 1)],
  });
  const risk = calculatePerpPositionRisk(item, 1_000);

  assert.equal(risk.campaign.realizedPnl, 15);
  assert.equal(risk.maxPlannedRiskPnl, -10);
  assert.equal(risk.currentOpenRiskPnl, -10);
  assert.equal(risk.pendingIncrementalRiskPnl, 0);
  assert.equal(risk.riskDollars, 10);
  assert.equal(risk.netPnlAtStops, 5);
  assert.equal(risk.currentCampaignPnlAtMark, 18);
  assert.equal(risk.givebackFromMark, -13);
  assert.equal(risk.outcome, "DOWNSIDE");
  assert.equal(classifyPerpPositionRisk(risk.riskPctOfAccount).level, "NORMAL");
});

test("pending adds contribute incremental stop-path downside without changing realized campaign P&L", () => {
  const historicalFills = [
    fill("entry", "BUY", 12, 0, 0, "2026-08-24T10:00:00.000Z"),
    fill("partial", "SELL", 2, 12, -5, "2026-08-24T11:00:00.000Z"),
  ];
  const shared = {
    size: 10, entryPrice: 100, markPrice: 110, historicalFills,
  };
  const withAdd = calculatePerpPositionRisk(position({
    ...shared,
    orders: [entry("add", 90, 5), stop("core", 80, 100, "SELL", "SOL", true)],
  }), 1_000);
  const withoutAdd = calculatePerpPositionRisk(position({
    ...shared,
    orders: [stop("core", 80, 100, "SELL", "SOL", true)],
  }), 1_000);

  assert.equal(withAdd.campaign.realizedPnl, -5);
  assert.equal(withoutAdd.campaign.realizedPnl, -5);
  assert.equal(withoutAdd.currentOpenRiskPnl, -200);
  assert.equal(withoutAdd.maxPlannedRiskPnl, -200);
  assert.equal(withoutAdd.pendingIncrementalRiskPnl, 0);
  assert.equal(withoutAdd.riskDollars, 200);
  assert.equal(withoutAdd.netPnlAtStops, -205);
  assert.equal(withAdd.currentOpenRiskPnl, -200);
  assert.ok(Math.abs(withAdd.maxPlannedRiskPnl! - (-250)) < 1e-9);
  assert.ok(Math.abs(withAdd.pendingIncrementalRiskPnl! - (-50)) < 1e-9);
  assert.ok(Math.abs(withAdd.riskDollars! - 250) < 1e-9);
  assert.ok(Math.abs(withAdd.netPnlAtStops! - (-255)) < 1e-9);
});

test("removing a pending add updates stop-path downside and leaves realized campaign P&L unchanged", () => {
  const historicalFills = [
    fill("entry", "BUY", 10, 0, 0, "2026-08-24T10:00:00.000Z"),
    fill("partial", "SELL", 2, 10, -9.48, "2026-08-24T11:00:00.000Z"),
  ];
  const item = {
    size: 8, entryPrice: 100, markPrice: 110, historicalFills,
  };
  const withAdd = calculatePerpPositionRisk(position({
    ...item,
    orders: [entry("add", 90, 4), stop("core", 80, 100, "SELL", "SOL", true)],
  }), 1_000);
  const canceled = calculatePerpPositionRisk(position({
    ...item,
    orders: [stop("core", 80, 100, "SELL", "SOL", true)],
  }), 1_000);

  assert.equal(withAdd.campaign.realizedPnl, canceled.campaign.realizedPnl);
  assert.equal(canceled.pendingIncrementalRiskPnl, 0);
  assert.ok(withAdd.riskDollars! > canceled.riskDollars!);
  assert.equal(withAdd.campaign.realizedPnl, -9.48);
});

test("pending add whose stop overlaps the live position is incremental only", () => {
  const risk = calculatePerpPositionRisk(position({
    size: 10, entryPrice: 100, markPrice: 110,
    orders: [entry("add", 90, 5), stop("core", 80, 100, "SELL", "SOL", true)],
  }), 1_000);
  assert.equal(risk.currentOpenRiskPnl, -200);
  assert.ok(Math.abs(risk.pendingIncrementalRiskPnl! - (-50)) < 1e-9);
  assert.ok(Math.abs(risk.maxPlannedRiskPnl! - (-250)) < 1e-9);
  assert.ok(Math.abs(risk.riskDollars! - 250) < 1e-9);
});

test("portfolio risk sums max planned stop-path downside and ignores realized campaign losses", () => {
  const realizedLoser = position({
    id: "SOL:master", displaySymbol: "SOL", marketId: "SOL", coin: "SOL",
    size: 1, entryPrice: 100, markPrice: 100, positionValue: 100, unrealizedPnl: 0,
    historicalFills: [
      fill("entry", "BUY", 2, 0, 0, "2026-08-24T10:00:00.000Z"),
      fill("partial", "SELL", 1, 2, -50, "2026-08-24T11:00:00.000Z"),
    ],
    orders: [stop("sol-stop", 90, 1, "SELL", "SOL", true)],
  });
  const cleanLoser = position({
    id: "ETH:master", displaySymbol: "ETH", marketId: "ETH", coin: "ETH",
    size: 1, entryPrice: 100, markPrice: 100, positionValue: 100, unrealizedPnl: 0,
    historicalFills: [fill("eth-entry", "BUY", 1, 0, 0, "2026-08-24T10:00:00.000Z")],
    orders: [stop("eth-stop", 90, 1, "SELL", "ETH", true)],
  });
  const total = calculatePerpPortfolioRisk([realizedLoser, cleanLoser], 1_000);
  assert.equal(calculatePerpPositionRisk(realizedLoser, 1_000).netPnlAtStops, -60);
  assert.equal(total.riskDollars, 20);
  assert.equal(total.modeledStopBookPnl, -70);
  assert.equal(total.exact, true);
});

test("unreconstructable campaign P&L still yields stop-path downside when stops are fully modeled", () => {
  const zec = position({
    id: "ZEC", displaySymbol: "ZEC", marketId: "ZEC", coin: "ZEC",
    size: 0.1, entryPrice: 765, markPrice: 770,
    historicalFills: [fill("zec-partial", "SELL", 0.01, 0.11, 0, "2026-08-25T21:07:19.956Z")],
    orders: [stop("zec-core", 684, 0, "SELL", "ZEC", true)],
  });
  const risk = calculatePerpPositionRisk(zec, 270);
  assert.equal(reconstructCurrentPerpCampaign(zec).status, "UNAVAILABLE");
  assert.equal(risk.netPnlAtStops, null);
  assert.equal(risk.protection, "FULL");
  assert.ok(risk.maxPlannedRiskPnl !== null);
  assert.ok(risk.riskDollars !== null);
  assert.equal(classifyPerpPositionRisk(risk.riskPctOfAccount).level, "ELEVATED");
});

test("giveback is independent of realized campaign P&L", () => {
  const orders = [stop("core", 90, 1)];
  const loss = calculatePerpPositionRisk(position({
    size: 1, entryPrice: 100, markPrice: 103,
    historicalFills: [
      fill("entry", "BUY", 2, 0, 0, "2026-08-24T10:00:00.000Z"),
      fill("partial", "SELL", 1, 2, -9.48, "2026-08-24T11:00:00.000Z"),
    ],
    orders,
  }), 1_000);
  const gain = calculatePerpPositionRisk(position({
    size: 1, entryPrice: 100, markPrice: 103,
    historicalFills: [
      fill("entry", "BUY", 2, 0, 0, "2026-08-24T10:00:00.000Z"),
      fill("partial", "SELL", 1, 2, 15, "2026-08-24T11:00:00.000Z"),
    ],
    orders,
  }), 1_000);
  assert.equal(loss.givebackFromMark, gain.givebackFromMark);
  assert.equal(loss.givebackFromMark, -13);
  assert.equal(loss.maxPlannedRiskPnl, gain.maxPlannedRiskPnl);
});

test("campaign floor does not create a live-risk state", () => {
  const risk = calculatePerpPositionRisk(position({
    size: 1, entryPrice: 100, markPrice: 100,
    historicalFills: [
      fill("entry", "BUY", 2, 0, 0, "2026-08-24T10:00:00.000Z"),
      fill("partial", "SELL", 1, 2, -5, "2026-08-24T11:00:00.000Z"),
    ],
    orders: [stop("core", 90, 1)],
  }), 1_000);
  assert.equal(risk.netPnlAtStops, -15);
  assert.equal(classifyPerpPositionRisk(risk.riskPctOfAccount).level, "NORMAL");
});

test("aggregate book-risk thresholds use inclusive upper bounds", () => {
  assert.equal(classifyAggregatePerpRisk(10.0), "NORMAL");
  assert.equal(classifyAggregatePerpRisk(10.01), "ELEVATED");
  assert.equal(classifyAggregatePerpRisk(15.0), "ELEVATED");
  assert.equal(classifyAggregatePerpRisk(15.01), "HIGH");
  assert.equal(classifyAggregatePerpRisk(25.0), "HIGH");
  assert.equal(classifyAggregatePerpRisk(25.01), "CRITICAL");
});

test("theme concentration thresholds use inclusive upper bounds", () => {
  assert.equal(classifyThemePerpRisk(5.0), "NORMAL");
  assert.equal(classifyThemePerpRisk(5.01), "ELEVATED");
  assert.equal(classifyThemePerpRisk(8.0), "ELEVATED");
  assert.equal(classifyThemePerpRisk(8.01), "HIGH");
  assert.equal(classifyThemePerpRisk(12.0), "HIGH");
  assert.equal(classifyThemePerpRisk(12.01), "CRITICAL");
});

test("position risk bands classify max planned risk / AV for an aggressive mandate", () => {
  const cases: Array<[number, "LOW" | "NORMAL" | "ASSERTIVE" | "ELEVATED" | "HIGH" | "EXTREME"]> = [
    [0, "LOW"],
    [0.50, "LOW"],
    [0.749, "LOW"],
    [0.75, "NORMAL"],
    [1.00, "NORMAL"],
    [1.499, "NORMAL"],
    [1.50, "ASSERTIVE"],
    [1.71, "ASSERTIVE"],
    [2.499, "ASSERTIVE"],
    [2.50, "ELEVATED"],
    [3.99, "ELEVATED"],
    [4.00, "HIGH"],
    [5.99, "HIGH"],
    [6.00, "EXTREME"],
    [9.00, "EXTREME"],
  ];
  for (const [pct, level] of cases) {
    const classified = classifyPerpPositionRisk(pct);
    assert.equal(classified.level, level, `${pct}% AV should be ${level}`);
    assert.equal(classified.label, level);
    assert.ok(classified.colorToken);
    assert.ok(classified.description.length > 0);
  }
});

test("position risk classification uses distinct semantic colors and readable labels", () => {
  const expected = {
    LOW: "green",
    NORMAL: "cyan",
    ASSERTIVE: "gold",
    ELEVATED: "orange",
    HIGH: "red",
    EXTREME: "crimson",
  } as const;
  for (const [level, colorToken] of Object.entries(expected)) {
    const classified = classifyPerpPositionRisk(
      level === "LOW" ? 0.5
        : level === "NORMAL" ? 1
          : level === "ASSERTIVE" ? 1.71
            : level === "ELEVATED" ? 2.5
              : level === "HIGH" ? 4
                : 6,
    );
    assert.equal(classified.level, level);
    assert.equal(classified.colorToken, colorToken);
    assert.equal(classified.label, level);
  }
  assert.match(classifyPerpPositionRisk(1.71).description, /assertive sizing/i);
  assert.match(classifyPerpPositionRisk(1.71).description, /aggressive mandate/i);
});

test("giveback does not change position-risk classification", () => {
  const item = position({
    size: 1.71, entryPrice: 100, markPrice: 115, unrealizedPnl: 25.65,
    orders: [stop("core", 90, 1.71)],
  });
  const risk = calculatePerpPositionRisk(item, 1_000);
  assert.ok(Math.abs(risk.riskPctOfAccount! - 1.71) < 1e-9);
  assert.ok(risk.givebackPctOfAccount! > risk.riskPctOfAccount!);
  assert.equal(classifyPerpPositionRisk(risk.riskPctOfAccount).level, "ASSERTIVE");
});

test("ASSERTIVE positions can still produce ELEVATED theme risk", () => {
  const accountValue = 1_000;
  const total = calculatePerpPortfolioRisk([
    downsidePosition("ZEC", 2.4, accountValue),
    downsidePosition("SOL", 1.0, accountValue),
    downsidePosition("LIT", 2.4, accountValue),
  ], accountValue);
  assert.equal(classifyPerpPositionRisk(2.4).level, "ASSERTIVE");
  assert.equal(classifyPerpPositionRisk(1.0).level, "NORMAL");
  assert.equal(total.worstPositionRiskState, "NORMAL");
  assert.equal(total.accountRiskState, "NORMAL");
  assert.equal(total.worstTheme, "Crypto");
  assert.equal(total.worstThemeRiskState, "ELEVATED");
  assert.equal(total.posture.reason, "THEME_ELEVATED");
  assert.equal(total.posture.action, "HOLD RISK");
});

test("account risk stays HIGH when a single position is CRITICAL", () => {
  const accountValue = 1_000;
  // ~14.45% aggregate from diversified crypto + one 4.5% LIT
  const sol = downsidePosition("SOL", 3.5, accountValue);
  const eth = downsidePosition("ETH", 3.5, accountValue);
  const jto = downsidePosition("JTO", 3.45, accountValue);
  const ena = downsidePosition("ENA", 4.0, accountValue);
  const lit = downsidePosition("LIT", 6.5, accountValue);
  const total = calculatePerpPortfolioRisk([sol, eth, jto, ena, lit], accountValue);
  assert.ok(total.riskPctOfAccount !== null && total.riskPctOfAccount > 15 && total.riskPctOfAccount <= 25);
  assert.equal(total.accountRiskState, "HIGH");
  assert.equal(total.worstPositionRiskState, "CRITICAL");
  assert.equal(total.worstPositionRiskSymbol, "LIT");
  assert.notEqual(total.accountRiskState, "CRITICAL");
});

test("crypto theme concentration sums defined downside without inventing an Other bucket", () => {
  const accountValue = 1_000;
  const positions = [
    downsidePosition("SOL", 3, accountValue),
    downsidePosition("LIT", 3, accountValue),
    downsidePosition("JTO", 2, accountValue),
    downsidePosition("ENA", 2, accountValue),
  ];
  const total = calculatePerpPortfolioRisk(positions, accountValue);
  const crypto = total.themes.find((theme) => theme.theme === "Crypto");
  assert.ok(crypto);
  assert.ok(Math.abs(crypto!.riskPctOfAccount! - 10) < 1e-9);
  assert.equal(crypto!.state, "HIGH");
  assert.equal(total.worstTheme, "Crypto");
  assert.equal(total.worstThemeRiskState, "HIGH");
  assert.equal(total.themes.some((theme) => (theme as { theme: string }).theme === "Other"), false);
  assert.equal(total.themes.some((theme) => (theme as { theme: string }).theme === "UNCLASSIFIED"), false);
});

test("memory theme above 12% AV is CRITICAL", () => {
  const accountValue = 1_000;
  const total = calculatePerpPortfolioRisk([
    downsidePosition("MU", 4.01, accountValue),
    downsidePosition("DRAM", 4, accountValue),
    downsidePosition("SKHYNIX", 4, accountValue),
  ], accountValue);
  const memory = total.themes.find((theme) => theme.theme === "Memory");
  assert.ok(memory);
  assert.ok(memory!.riskPctOfAccount! > 12);
  assert.equal(memory!.state, "CRITICAL");
  assert.equal(total.worstThemeRiskState, "CRITICAL");
});

test("protected-profit positions contribute zero downside and do not offset another theme", () => {
  const accountValue = 1_000;
  const cryptoLoser = downsidePosition("SOL", 10, accountValue, -5);
  const metalWinner = protectedProfitPosition("GOLD", 60.77);
  const total = calculatePerpPortfolioRisk([cryptoLoser, metalWinner], accountValue);
  assert.equal(total.riskDollars, 100);
  assert.ok(Math.abs(total.lockedProfitDollars - 60.77) < 1e-9);
  const crypto = total.themes.find((theme) => theme.theme === "Crypto");
  const metals = total.themes.find((theme) => theme.theme === "Metals");
  assert.equal(crypto!.riskPctOfAccount, 10);
  assert.equal(metals!.riskDollars, 0);
  assert.equal(metals!.state, "NORMAL");
  assert.equal(total.accountRiskState, "NORMAL");
});

test("modeled stop-book outcome is gross downside plus protected profit when fully covered", () => {
  const accountValue = 1_000;
  const winner = protectedProfitPosition("GOLD", 60.77);
  // Adjust loser size so riskDollars ≈ 55.34
  const preciseLoser = position({
    id: "SOL:master", displaySymbol: "SOL", marketId: "SOL", coin: "SOL",
    size: 5.534, entryPrice: 100, markPrice: 95, positionValue: 553.4, unrealizedPnl: -27.67,
    historicalFills: [fill("sol-entry", "BUY", 5.534, 0)],
    orders: [stop("sol-stop", 90, 5.534, "SELL", "SOL", true)],
  });
  const total = calculatePerpPortfolioRisk([preciseLoser, winner], accountValue);
  assert.ok(Math.abs(total.riskDollars! - 55.34) < 1e-9);
  assert.ok(Math.abs(total.lockedProfitDollars - 60.77) < 1e-9);
  assert.ok(total.modeledStopBookPnl !== null);
  assert.ok(Math.abs(total.modeledStopBookPnl! - 5.43) < 1e-9);
});

test("modeled stop-book outcome is unavailable when coverage is incomplete", () => {
  const winner = protectedProfitPosition("GOLD", 20);
  const partial = position({
    id: "LIT:master", displaySymbol: "LIT", marketId: "LIT", size: 10, entryPrice: 100, markPrice: 100,
    historicalFills: [fill("lit-entry", "BUY", 10, 0)],
    orders: [stop("partial", 90, 6, "SELL", "LIT")],
  });
  const total = calculatePerpPortfolioRisk([winner, partial], 1_000);
  assert.equal(total.modeledStopBookPnl, null);
  assert.equal(total.riskDollars, null);
  assert.equal(total.exact, false);
});

test("partial position risk makes its theme total unavailable rather than zero", () => {
  const partial = position({
    id: "SOL:master", displaySymbol: "SOL", marketId: "SOL", size: 10, entryPrice: 100, markPrice: 100,
    historicalFills: [fill("sol-entry", "BUY", 10, 0)],
    orders: [stop("partial", 90, 6, "SELL", "SOL")],
  });
  const total = calculatePerpPortfolioRisk([partial], 1_000);
  const crypto = total.themes.find((theme) => theme.theme === "Crypto");
  assert.equal(crypto!.riskDollars, null);
  assert.equal(crypto!.riskPctOfAccount, null);
  assert.equal(crypto!.state, "CRITICAL");
});

test("native Hyperliquid perps are Crypto without a hand-maintained ticker", () => {
  assert.equal(classifyPerpTheme("WIF", ""), "Crypto");
  assert.equal(classifyPerpTheme("kPEPE", ""), "Crypto");
  assert.equal(classifyPerpTheme("STX", ""), "Crypto");
  assert.equal(classifyPerpTheme("PAXG", ""), "Crypto");
  assert.equal(classifyPerpTheme("WIF"), "UNCLASSIFIED");
  assert.equal(classifyPerpTheme("STX", "xyz"), "Memory");
  assert.equal(classifyPerpTheme("PAXG"), "Metals");
  assert.equal(classifyPerpTheme("AAPL", "xyz"), "UNCLASSIFIED");
  assert.equal(classifyPerpTheme("xyz:NVDA", "xyz"), "AI / Compute");
  const accountValue = 1_000;
  const total = calculatePerpPortfolioRisk([
    downsidePosition("WIF", 2, accountValue),
    downsidePosition("PEPE", 2, accountValue),
  ], accountValue);
  const crypto = total.themes.find((theme) => theme.theme === "Crypto");
  assert.deepEqual(crypto?.symbols.slice().sort(), ["PEPE", "WIF"]);
  assert.deepEqual(total.unclassifiedSymbols, []);
});

test("unrelated unclassified symbols are not summed into one correlated theme", () => {
  const accountValue = 1_000;
  const a = downsidePosition("FOO", 3, accountValue, 0, "xyz");
  const b = downsidePosition("BAR", 3, accountValue, 0, "xyz");
  const total = calculatePerpPortfolioRisk([a, b], accountValue);
  assert.deepEqual(total.themes, []);
  assert.deepEqual(total.unclassifiedSymbols, ["BAR", "FOO"]);
  assert.ok(Math.abs(total.unclassifiedRiskPctOfAccount - 6) < 1e-9);
  assert.equal(total.themeCoverageExact, false);
  assert.notEqual(total.posture.action, "RISK CAPACITY AVAILABLE");
});

test("zero-risk unclassified protected profit does not poison theme coverage", () => {
  const winner = protectedProfitPosition("ZZZ", 10, "xyz");
  assert.equal(classifyPerpTheme("ZZZ"), "UNCLASSIFIED");
  const total = calculatePerpPortfolioRisk([winner], 1_000);
  assert.equal(total.themeCoverageExact, true);
  assert.equal(total.unclassifiedRiskPctOfAccount, 0);
  assert.equal(total.posture.action, "RISK CAPACITY AVAILABLE");
});

test("posture precedence: unprotected position forces PROTECT NOW even when aggregate is tiny", () => {
  const tiny = downsidePosition("SOL", 0.5, 1_000);
  const unprotected = position({ id: "LIT:master", displaySymbol: "LIT", marketId: "LIT", orders: [] });
  const total = calculatePerpPortfolioRisk([tiny, unprotected], 1_000);
  assert.equal(total.posture.action, "PROTECT NOW");
  assert.equal(total.posture.reason, "PROTECTION_GAP");
  assert.equal(total.posture.symbol, "LIT");
});

test("full stops with unreconstructable campaign P&L do not accuse another fully stopped position of missing coverage", () => {
  const silver = position({
    id: "SILVER", displaySymbol: "SILVER", marketId: "SILVER", coin: "SILVER",
    size: 3.01, entryPrice: 68.118, markPrice: 68.987,
    historicalFills: [
      fill("old-entry", "BUY", 2.87, 0, 0, "2026-08-21T15:49:46.597Z"),
      fill("scratch", "SELL", 2.86, 2.87, -9.47, "2026-08-25T02:12:32.297Z"),
      fill("rebuild", "BUY", 3, 0.01, 0, "2026-08-25T02:33:08.169Z"),
    ],
    orders: [stop("silver-core", 65.62, 0, "SELL", "SILVER", true)],
  });
  const zec = position({
    id: "ZEC", displaySymbol: "ZEC", marketId: "ZEC", coin: "ZEC",
    size: 0.1, entryPrice: 765, markPrice: 770,
    historicalFills: [fill("zec-partial", "SELL", 0.01, 0.11, 0, "2026-08-25T21:07:19.956Z")],
    orders: [stop("zec-core", 684, 0, "SELL", "ZEC", true)],
  });
  const total = calculatePerpPortfolioRisk([silver, zec], 270);
  assert.equal(calculatePerpPositionRisk(silver, 270).protection, "FULL");
  assert.equal(calculatePerpPositionRisk(zec, 270).protection, "FULL");
  assert.equal(reconstructCurrentPerpCampaign(zec).status, "UNAVAILABLE");
  assert.equal(total.positionsWithProtectionGaps, 0);
  assert.equal(total.exact, true);
  assert.equal(total.modeledStopBookPnl, null);
  assert.equal(total.worstPositionRiskSymbol, "ZEC");
  assert.notEqual(total.posture.action, "PROTECT NOW");
});

test("posture precedence: account CRITICAL forces REDUCE RISK NOW", () => {
  const total = calculatePerpPortfolioRisk([
    downsidePosition("SOL", 9, 1_000),
    downsidePosition("ETH", 9, 1_000),
    downsidePosition("BTC", 8, 1_000),
  ], 1_000);
  assert.ok(total.riskPctOfAccount! > 25);
  assert.equal(total.accountRiskState, "CRITICAL");
  assert.equal(total.posture.action, "REDUCE RISK NOW");
  assert.equal(total.posture.reason, "ACCOUNT_CRITICAL");
});

test("posture precedence: theme CRITICAL forces REDUCE RISK NOW", () => {
  const total = calculatePerpPortfolioRisk([
    downsidePosition("MU", 4.1, 1_000),
    downsidePosition("DRAM", 4.1, 1_000),
    downsidePosition("SKHYNIX", 4.1, 1_000),
  ], 1_000);
  assert.ok(total.accountRiskState === "ELEVATED" || total.accountRiskState === "HIGH");
  assert.equal(total.worstThemeRiskState, "CRITICAL");
  assert.equal(total.posture.action, "REDUCE RISK NOW");
  assert.equal(total.posture.reason, "THEME_CRITICAL");
});

test("posture precedence: position CRITICAL with HIGH account is REDUCE CONCENTRATION", () => {
  const total = calculatePerpPortfolioRisk([
    downsidePosition("LIT", 6.5, 1_000),
    downsidePosition("ETH", 1, 1_000),
    downsidePosition("MU", 4, 1_000),
    downsidePosition("NVDA", 4, 1_000),
    downsidePosition("GOLD", 4, 1_000),
  ], 1_000);
  assert.equal(total.accountRiskState, "HIGH");
  assert.ok(total.worstThemeRiskState !== "CRITICAL");
  assert.equal(total.worstPositionRiskState, "CRITICAL");
  assert.equal(total.posture.action, "REDUCE CONCENTRATION");
  assert.equal(total.posture.reason, "POSITION_CRITICAL");
});

test("posture precedence: HIGH account with profits recommends TAKE PROFITS / TIGHTEN PROTECTION", () => {
  const total = calculatePerpPortfolioRisk([
    downsidePosition("SOL", 3, 1_000, 5),
    downsidePosition("ETH", 3, 1_000, 5),
    downsidePosition("MU", 3, 1_000, 5),
    downsidePosition("DRAM", 3, 1_000, 5),
    downsidePosition("NVDA", 3, 1_000, 5),
    downsidePosition("AMD", 3, 1_000, 5),
    protectedProfitPosition("GOLD", 20),
  ], 1_000);
  assert.equal(total.accountRiskState, "HIGH");
  assert.ok(total.worstThemeRiskState !== "CRITICAL");
  assert.ok(total.worstPositionRiskState !== "CRITICAL");
  assert.equal(total.posture.action, "TAKE PROFITS / TIGHTEN PROTECTION");
  assert.match(total.posture.summary, /Preserve upside/i);
});

test("posture precedence: HIGH account without profits recommends REDUCE RISK not TAKE PROFITS", () => {
  const total = calculatePerpPortfolioRisk([
    downsidePosition("SOL", 3, 1_000, -5),
    downsidePosition("ETH", 3, 1_000, -5),
    downsidePosition("MU", 3, 1_000, -5),
    downsidePosition("DRAM", 3, 1_000, -5),
    downsidePosition("NVDA", 3, 1_000, -5),
    downsidePosition("AMD", 3.5, 1_000, -5),
  ], 1_000);
  assert.equal(total.accountRiskState, "HIGH");
  assert.ok(total.worstThemeRiskState !== "CRITICAL");
  assert.ok(total.worstPositionRiskState !== "CRITICAL");
  assert.equal(total.posture.action, "REDUCE RISK");
  assert.doesNotMatch(total.posture.action, /TAKE PROFITS/);
});

test("posture precedence: ELEVATED account recommends HOLD RISK", () => {
  const total = calculatePerpPortfolioRisk([
    downsidePosition("SOL", 4, 1_000),
    downsidePosition("MU", 4, 1_000),
    downsidePosition("NVDA", 4, 1_000),
  ], 1_000);
  assert.equal(total.accountRiskState, "ELEVATED");
  assert.ok(total.worstThemeRiskState !== "HIGH" && total.worstThemeRiskState !== "CRITICAL");
  assert.equal(total.posture.action, "HOLD RISK");
  assert.equal(total.posture.reason, "ACCOUNT_ELEVATED");
});

test("posture precedence: all NORMAL with full protection and classification yields RISK CAPACITY AVAILABLE", () => {
  const total = calculatePerpPortfolioRisk([
    downsidePosition("SOL", 0.5, 1_000),
    downsidePosition("MU", 0.5, 1_000),
  ], 1_000);
  assert.equal(total.accountRiskState, "NORMAL");
  assert.equal(total.worstPositionRiskState, "NORMAL");
  assert.equal(total.worstThemeRiskState, "NORMAL");
  assert.equal(total.themeCoverageExact, true);
  assert.equal(total.exact, true);
  assert.equal(total.posture.action, "RISK CAPACITY AVAILABLE");
  assert.equal(total.posture.reason, "CAPACITY_AVAILABLE");
});

test("RISK CAPACITY AVAILABLE is not an unconditional add/buy/long signal", () => {
  const posture = derivePerpRiskPosture({
    accountRiskState: "NORMAL",
    accountRiskPctOfAccount: 1,
    worstPositionRiskState: "NORMAL",
    worstPositionRiskSymbol: "SOL",
    worstPositionRiskPctOfAccount: 0.5,
    worstThemeRiskState: "NORMAL",
    worstTheme: "Crypto",
    worstThemeRiskPctOfAccount: 0.5,
    positionsWithProtectionGaps: 0,
    exact: true,
    themeCoverageExact: true,
    hasProfitableExposure: false,
  });
  assert.equal(posture.action, "RISK CAPACITY AVAILABLE");
  assert.doesNotMatch(posture.summary, /\b(add now|buy|long|unconditional)\b/i);
  assert.match(posture.summary, /independently valid setup/i);
  assert.match(posture.summary, /does not|still requires/i);
});

test("action headlines interpolate the binding symbol or theme without changing the verb", () => {
  assert.equal(formatPerpRiskActionHeadline(posture({ action: "PROTECT NOW", reason: "PROTECTION_GAP", state: "CRITICAL", symbol: "ONDO" })), "PROTECT ONDO NOW");
  assert.equal(formatPerpRiskActionHeadline(posture({ action: "PROTECT NOW", reason: "PROTECTION_GAP", state: "CRITICAL" })), "PROTECT NOW");
  assert.equal(formatPerpRiskActionHeadline(posture({ action: "REDUCE RISK NOW", reason: "ACCOUNT_CRITICAL", state: "CRITICAL" })), "REDUCE BOOK RISK NOW");
  assert.equal(formatPerpRiskActionHeadline(posture({ action: "REDUCE RISK NOW", reason: "THEME_CRITICAL", state: "CRITICAL", theme: "Metals" })), "REDUCE METALS RISK NOW");
  assert.equal(formatPerpRiskActionHeadline(posture({ action: "REDUCE CONCENTRATION", reason: "POSITION_CRITICAL", state: "CRITICAL", symbol: "SILVER" })), "REDUCE SILVER CONCENTRATION");
  assert.equal(formatPerpRiskActionHeadline(posture({ action: "REDUCE RISK", reason: "ACCOUNT_HIGH", state: "HIGH" })), "REDUCE BOOK RISK");
  assert.equal(formatPerpRiskActionHeadline(posture({ action: "REDUCE RISK", reason: "THEME_HIGH", state: "HIGH", theme: "Metals" })), "REDUCE METALS RISK");
  assert.equal(formatPerpRiskActionHeadline(posture({ action: "REDUCE RISK", reason: "THEME_HIGH", state: "HIGH", symbol: "SILVER" })), "REDUCE SILVER RISK");
  assert.equal(formatPerpRiskActionHeadline(posture({ action: "TAKE PROFITS / TIGHTEN PROTECTION", reason: "ACCOUNT_HIGH", state: "HIGH" })), "TAKE PROFITS / TIGHTEN PROTECTION");
  assert.equal(formatPerpRiskActionHeadline(posture({ action: "HOLD RISK", reason: "POSITION_HIGH", state: "HIGH", symbol: "HYPE" })), "HOLD HYPE RISK");
  assert.equal(formatPerpRiskActionHeadline(posture({ action: "HOLD RISK", reason: "THEME_ELEVATED", state: "ELEVATED", theme: "Crypto" })), "HOLD CRYPTO RISK");
  assert.equal(formatPerpRiskActionHeadline(posture({ action: "RISK CAPACITY AVAILABLE", reason: "CAPACITY_AVAILABLE", state: "NORMAL" })), "RISK CAPACITY AVAILABLE");
});

test("theme top risk driver is highest risk-to-stops, not largest notional", () => {
  const accountValue = 1_000;
  const silver = downsidePosition("SILVER", 7.4, accountValue);
  const fatGold = protectedProfitPosition("GOLD", 5);
  fatGold.positionValue = 5_000;
  const total = calculatePerpPortfolioRisk([silver, fatGold], accountValue);
  const metals = total.themes.find((theme) => theme.theme === "Metals");
  assert.ok(metals);
  assert.equal(metals!.topRiskDriver, "SILVER");
  assert.deepEqual(metals!.otherSymbols, ["GOLD"]);
  assert.ok((fatGold.positionValue ?? 0) > (silver.positionValue ?? 0));
});

test("unprotected symbols outrank defined downside as the top risk driver", () => {
  const sol = downsidePosition("SOL", 2, 1_000);
  const lit = position({ id: "LIT:master", displaySymbol: "LIT", marketId: "LIT", coin: "LIT", orders: [] });
  const total = calculatePerpPortfolioRisk([sol, lit], 1_000);
  const crypto = total.themes.find((theme) => theme.theme === "Crypto");
  assert.equal(crypto!.topRiskDriver, "LIT");
  assert.deepEqual(crypto!.otherSymbols, ["SOL"]);
  assert.equal(total.bookProtection, "PARTIAL");
});

test("unclassified top risk driver uses risk-to-stops among unclassified symbols only", () => {
  const foo = downsidePosition("FOO", 3, 1_000, 0, "xyz");
  const bar = downsidePosition("BAR", 1, 1_000, 0, "xyz");
  const total = calculatePerpPortfolioRisk([foo, bar], 1_000);
  assert.deepEqual(total.themes, []);
  assert.equal(total.unclassifiedTopRiskDriver, "FOO");
  assert.deepEqual(total.unclassifiedOtherSymbols, ["BAR"]);
  assert.equal(total.bookProtection, "FULL");
});

test("book protection is FULL only when every open position is fully covered", () => {
  assert.equal(calculatePerpPortfolioRisk([downsidePosition("SOL", 1, 1_000)], 1_000).bookProtection, "FULL");
  assert.equal(calculatePerpPortfolioRisk([position({ orders: [] })], 1_000).bookProtection, "UNPROTECTED");
});

test("posture position badge uses position risk pct, not overloaded account pct", () => {
  const accountValue = 1_000;
  const silver = downsidePosition("SILVER", 4.49, accountValue);
  const extras = [
    downsidePosition("SOL", 2.67, accountValue),
    downsidePosition("ETH", 2.67, accountValue),
    downsidePosition("JTO", 2.66, accountValue),
  ];
  const total = calculatePerpPortfolioRisk([silver, ...extras], accountValue);
  const silverRisk = calculatePerpPositionRisk(silver, accountValue);

  assert.ok(total.riskPctOfAccount !== null && total.riskPctOfAccount > 12.4 && total.riskPctOfAccount < 12.6);
  assert.ok(silverRisk.riskPctOfAccount !== null && silverRisk.riskPctOfAccount > 4.4 && silverRisk.riskPctOfAccount < 4.6);
  assert.equal(total.accountRiskState, "ELEVATED");
  assert.equal(total.worstPositionRiskSymbol, "SILVER");
  assert.equal(total.posture.action, "HOLD RISK");
  assert.equal(total.posture.symbol, "SILVER");
  assert.equal(formatPerpRiskActionHeadline(total.posture), "HOLD SILVER RISK");
  assert.equal(total.posture.riskPctOfAccount, total.riskPctOfAccount);
  const positionPct = resolvePerpPosturePositionPct(total.posture, total.worstPositionRiskSymbol, total.worstPositionRiskPctOfAccount);
  assert.ok(positionPct !== null && positionPct > 4.4 && positionPct < 4.6);
  assert.notEqual(Math.round((positionPct ?? 0) * 10) / 10, Math.round((total.riskPctOfAccount ?? 0) * 10) / 10);
});

test("aggregate giveback sums gross mark-to-stop surrender across positions", () => {
  const accountValue = 500;
  const first = position({
    id: "A:master", displaySymbol: "A", marketId: "A", coin: "A",
    size: 2, entryPrice: 100, markPrice: 110, positionValue: 220, unrealizedPnl: 20,
    historicalFills: [fill("a-entry", "BUY", 2, 0)],
    orders: [stop("a-stop", 100, 2, "SELL", "A", true)],
  });
  const second = position({
    id: "B:master", displaySymbol: "B", marketId: "B", coin: "B",
    size: 3, entryPrice: 100, markPrice: 110, positionValue: 330, unrealizedPnl: 30,
    historicalFills: [fill("b-entry", "BUY", 3, 0)],
    orders: [stop("b-stop", 100, 3, "SELL", "B", true)],
  });
  const total = calculatePerpPortfolioRisk([first, second], accountValue);
  assert.equal(calculatePerpPositionRisk(first, accountValue).givebackDollars, 20);
  assert.equal(calculatePerpPositionRisk(second, accountValue).givebackDollars, 30);
  assert.equal(total.givebackExact, true);
  assert.equal(total.givebackDollars, 50);
  assert.equal(total.givebackPctOfAccount, 10);
});

test("profitable stop path can show zero entry downside and non-zero giveback", () => {
  const risk = calculatePerpPositionRisk(position({
    entryPrice: 80, markPrice: 120, unrealizedPnl: 80, orders: [stop("profit", 90, 2)],
  }), 1_000);
  assert.equal(risk.maxPlannedRiskPnl, 20);
  assert.equal(risk.riskDollars, 0);
  assert.equal(risk.givebackFromMark, -60);
  assert.equal(risk.givebackDollars, 60);
  assert.equal(risk.givebackPctOfAccount, 6);
  assert.equal(risk.outcome, "PROTECTED_PROFIT");
});

test("aggregate giveback is unavailable when any position lacks deterministic giveback", () => {
  const modeled = downsidePosition("SOL", 2, 1_000);
  const partial = position({
    id: "LIT:master", displaySymbol: "LIT", marketId: "LIT", size: 10, entryPrice: 100, markPrice: 100,
    historicalFills: [fill("lit-entry", "BUY", 10, 0)],
    orders: [stop("partial", 90, 6, "SELL", "LIT")],
  });
  const total = calculatePerpPortfolioRisk([modeled, partial], 1_000);
  assert.equal(total.givebackExact, false);
  assert.equal(total.givebackDollars, null);
  assert.equal(total.givebackPctOfAccount, null);
});

test("campaign floor isolation: realized campaign P&L does not change downside or giveback", () => {
  const orders = [stop("core", 90, 1)];
  const loss = calculatePerpPositionRisk(position({
    size: 1, entryPrice: 100, markPrice: 103,
    historicalFills: [
      fill("entry", "BUY", 2, 0, 0, "2026-08-24T10:00:00.000Z"),
      fill("partial", "SELL", 1, 2, -9.48, "2026-08-24T11:00:00.000Z"),
    ],
    orders,
  }), 1_000);
  const gain = calculatePerpPositionRisk(position({
    size: 1, entryPrice: 100, markPrice: 103,
    historicalFills: [
      fill("entry", "BUY", 2, 0, 0, "2026-08-24T10:00:00.000Z"),
      fill("partial", "SELL", 1, 2, 15, "2026-08-24T11:00:00.000Z"),
    ],
    orders,
  }), 1_000);
  assert.equal(loss.riskDollars, gain.riskDollars);
  assert.equal(loss.givebackDollars, gain.givebackDollars);
  assert.notEqual(loss.netPnlAtStops, gain.netPnlAtStops);
});

test("theme giveback aggregates gross mark-to-stop surrender within a theme", () => {
  const accountValue = 1_000;
  const silver = position({
    id: "SILVER:master", displaySymbol: "SILVER", marketId: "SILVER", coin: "SILVER",
    size: 2, entryPrice: 100, markPrice: 110, positionValue: 220, unrealizedPnl: 20,
    historicalFills: [fill("silver-entry", "BUY", 2, 0)],
    orders: [stop("silver-stop", 100, 2, "SELL", "SILVER", true)],
  });
  const gold = position({
    id: "GOLD:master", displaySymbol: "GOLD", marketId: "GOLD", coin: "GOLD",
    size: 1, entryPrice: 100, markPrice: 120, positionValue: 120, unrealizedPnl: 20,
    historicalFills: [fill("gold-entry", "BUY", 1, 0)],
    orders: [stop("gold-stop", 110, 1, "SELL", "GOLD", true)],
  });
  const total = calculatePerpPortfolioRisk([silver, gold], accountValue);
  const metals = total.themes.find((theme) => theme.theme === "Metals");
  assert.ok(metals);
  assert.equal(metals!.givebackDollars, 30);
  assert.equal(metals!.givebackPctOfAccount, 3);
});

test("posture theme badge uses theme aggregate pct, not account pct", () => {
  const accountValue = 1_000;
  const total = calculatePerpPortfolioRisk([
    downsidePosition("SOL", 3, accountValue),
    downsidePosition("LIT", 3, accountValue),
    downsidePosition("JTO", 2, accountValue),
    downsidePosition("ENA", 2, accountValue),
    downsidePosition("MU", 2, accountValue),
  ], accountValue);
  const themePct = resolvePerpPostureThemePct("Crypto", total.themes);
  assert.ok(themePct !== null && Math.abs(themePct - 10) < 1e-9);
  assert.ok(total.riskPctOfAccount !== null && total.riskPctOfAccount > 11);
});

test("native STX posture keeps Crypto when namespaced STX sorts Memory first", () => {
  const native = position({
    id: "STX:native", displaySymbol: "STX", marketId: "STX", coin: "STX", dex: "",
    size: 2, entryPrice: 100, markPrice: 100, positionValue: 200, unrealizedPnl: 0,
    historicalFills: [fill("stx-native", "BUY", 2, 0)],
    orders: [stop("stx-native-stop", 90, 1, "SELL", "STX", false)],
  });
  const memory = downsidePosition("STX", 20, 1_000, 0, "xyz");
  const total = calculatePerpPortfolioRisk([native, memory], 1_000);
  assert.equal(total.posture.symbol, "STX");
  assert.equal(total.posture.dex, "");
  assert.equal(total.posture.reason, "PROTECTION_GAP");
  assert.equal(total.themes[0]?.theme, "Memory");
  const crypto = total.themes.find((theme) => theme.theme === "Crypto");
  const memoryTheme = total.themes.find((theme) => theme.theme === "Memory");
  const actionTheme = resolvePerpActionTheme(total.posture);
  const themePct = resolvePerpPostureThemePct(actionTheme, total.themes);
  assert.equal(actionTheme, "Crypto");
  assert.equal(themePct, crypto?.riskPctOfAccount ?? null);
  assert.notEqual(themePct, memoryTheme?.riskPctOfAccount);
  assert.equal(resolvePerpActionTheme({ symbol: "STX", dex: "", theme: "Memory" }), "Memory");
});

test("native STX stays Crypto when the book dex is empty", () => {
  const total = calculatePerpPortfolioRisk([downsidePosition("STX", 7, 1_000, 0, "")], 1_000);
  assert.equal(total.posture.symbol, "STX");
  assert.equal(total.posture.dex, "");
  assert.equal(classifyPerpTheme("STX", ""), "Crypto");
  assert.equal(classifyPerpTheme("STX"), "Memory");
});

test("Perps open positions use a four-tier card layout and keep separated risk labels", () => {
  const dashboard = readFileSync(new URL("../components/Dashboard.tsx", import.meta.url), "utf8");
  const positions = readFileSync(new URL("../components/PerpOpenPositions.tsx", import.meta.url), "utf8");
  const panel = readFileSync(new URL("../components/PerpRiskConcentration.tsx", import.meta.url), "utf8");
  const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
  const stripBlocks = ["Position value", "Unrealized P&L", "Margin", "Entry → mark", "Liquidation", "Funding since open", "TP Plan", "Stop Plan", "Position risk", "Campaign floor"];
  for (const block of stripBlocks) {
    assert.ok(positions.includes(block), `${block} must appear in the Open Positions strip`);
  }
  assert.match(dashboard, /PerpOpenPositions/);
  assert.doesNotMatch(dashboard, /hyperliquid-positions/);
  assert.doesNotMatch(positions, /hyperliquid-positions/);
  assert.match(positions, /perp-position-strip/);
  assert.match(positions, /event\.key === "Enter" \|\| event\.key === " "/);
  assert.match(positions, /perp-skeletal-rail/);
  assert.match(positions, /classifyPerpStopProtectionState/);
  assert.match(positions, /classifyPerpTpPathState/);
  assert.match(positions, /formatStopAllocation/);
  assert.match(dashboard, /Modeled stop allocation/);
  assert.match(panel, /Risk &amp; Concentration/);
  assert.match(panel, /ENTRY-BASIS DOWNSIDE/);
  assert.match(panel, /EQUITY GIVEBACK/);
  assert.match(panel, /COLLATERAL STRESS/);
  assert.match(panel, /AVAILABLE AFTER MAINTENANCE/);
  assert.match(panel, /perp-conc-metric-strip/);
  assert.match(panel, /perp-conc-second-row/);
  assert.match(panel, /perp-conc-campaign-row/);
  assert.match(panel, /STOP PROTECTION/);
  assert.match(panel, /ACTION REQUIRED/);
  assert.match(panel, /THEME RISK/);
  assert.match(panel, /resolvePerpActionTheme\(risk\.posture\)/);
  assert.doesNotMatch(panel, /symbols\.includes\(risk\.posture\.symbol/);
  assert.match(panel, /Risk-to-stops/);
  assert.match(panel, />GIVEBACK</);
  assert.match(panel, />POSITION</);
  assert.match(panel, /LIVE MODEL|INCOMPLETE MODEL/);
  assert.match(panel, /% AV/);
  assert.match(panel, /THEME_CRITICAL_LIMIT|highMaxPctOfAccount/);
  assert.match(panel, /Protected profit/);
  assert.match(panel, /Gross downside/);
  assert.match(panel, /CAMPAIGN FLOOR/);
  assert.match(panel, /Remaining at stops/);
  assert.match(panel, /Protected profit exceeds modeled downside/);
  assert.match(panel, /sentenceCaseHeadline/);
  assert.match(panel, /resolvePerpPosturePositionPct/);
  assert.match(panel, /perp-conc-tooltip/);
  assert.match(panel, /aria-describedby=\{tooltipId\}/);
  assert.match(panel, /Loss from entry basis if all currently modeled stops/);
  assert.match(panel, /Hyperliquid Unified Account Ratio/);
  assert.match(panel, /Available cross-margin collateral divided by cross maintenance requirement/);
  assert.match(panel, /This does not include CE's modeled stop-path risk/);
  assert.match(panel, /maintenanceCoverageLabel/);
  assert.match(panel, /collateralStress/);
  assert.match(panel, /maintenanceCoverage/);
  assert.match(panel, /availableAfterMaintenance/);
  assert.match(panel, /Risk-to-stops, giveback, collateral stress and campaign accounting are distinct metrics/);
  assert.match(positions, /Profit locked/);
  assert.match(positions, /Position risk/);
  assert.match(positions, /classifyPerpPositionRisk/);
  assert.match(positions, /positionRisk\.colorToken/);
  assert.match(positions, /positionRisk\.description/);
  assert.match(dashboard, /Giveback risk/);
  assert.match(dashboard, /Giveback is mark-to-stop equity that could be surrendered/);
  assert.doesNotMatch(dashboard, /classifyPerpRisk\(/);
  assert.match(dashboard, /buildPerpCollateralStressFromSnapshot/);
  assert.match(dashboard, /collateralStress=\{collateralStress\}/);
  assert.match(positions, /Pending adds/);
  assert.match(positions, /Campaign floor/);
  assert.match(positions, /At mark/);
  assert.match(panel, /ENTRY-RISK STATUS/);
  assert.match(panel, /AV = account value/);
  assert.doesNotMatch(panel, /Entry-basis loss at modeled stops, including adverse-path pending entries/);
  assert.doesNotMatch(panel, /FULL = all live exposure has modeled stop coverage/);
  assert.doesNotMatch(dashboard, /Accounting only/);
  assert.doesNotMatch(panel, /ACCOUNT DOWNSIDE/);
  assert.doesNotMatch(dashboard, /Campaign worst case/);
  assert.doesNotMatch(panel, /Campaign worst case/);
  assert.doesNotMatch(dashboard, /Current\/open orders worst case/);
  assert.doesNotMatch(panel, /TOP RISK DRIVER/);
  assert.doesNotMatch(dashboard, /Net downside/);
  assert.doesNotMatch(dashboard, /Overall risk/);
  assert.doesNotMatch(panel, /add now|Buy SOL|Long crypto/i);
  assert.match(css, /\.perp-position-strip/);
  assert.match(css, /\.perp-open-positions\{[^}]*--sans:var\(--font-geist-sans,Inter\)[^}]*--mono:var\(--font-geist-mono,ui-monospace\)/);
  assert.match(css, /\.perp-strip-hero/);
  assert.match(css, /\.perp-strip-band/);
  assert.match(css, /\.perp-strip-paths/);
  assert.match(css, /\.perp-plan-panel/);
  assert.match(css, /\.perp-skeletal-rail/);
  assert.match(css, /grid-template-columns:repeat\(4,minmax\(0,1fr\)\)/);
  assert.match(css, /grid-template-columns:repeat\(3,minmax\(0,1fr\)\)/);
  assert.match(css, /grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
  assert.match(css, /@media\(max-width:960px\)\{[\s\S]*?\.perp-strip-band\{grid-template-columns:repeat\(2,minmax\(0,1fr\)\)\}/);
  assert.match(css, /\.perp-risk-concentration/);
  assert.match(css, /\.perp-conc-metric-strip/);
  assert.match(css, /\.perp-conc-second-row/);
  assert.match(panel, /perp-conc-aam-metric/);
  assert.match(css, /\.perp-conc-aam-inline\{display:none\}/);
  assert.match(css, /grid-template-columns:minmax\(0,1\.6fr\) minmax\(340px,1fr\)/);
  assert.match(css, /@media\(max-width:1100px\)\{\.perp-conc-metric-strip\{grid-template-columns:repeat\(2,minmax\(0,1fr\)\)\}\.perp-conc-second-row\{grid-template-columns:1fr\}/);
  assert.match(css, /@media\(max-width:520px\)[\s\S]*?\.perp-conc-metric-strip\{grid-template-columns:1fr\}/);
  assert.match(panel, /perp-conc-protection-answer/);
  assert.match(panel, /THEME RISK DETAIL/);
  assert.match(css, /\.pill-gold/);
  assert.match(css, /\.pill-orange/);
  assert.match(css, /\.pill-crimson/);
  assert.match(css, /\.perp-risk-assertive/);
  assert.match(css, /\.perp-risk-extreme/);
  assert.doesNotMatch(css, /\.hyperliquid-positions\{min-width:1880px\}/);
});

test("maker limits and native trigger TPs use a capped favorable waterfall", () => {
  const maker = (id: string, price: number, size: number) => ({ ...entry(id, price, size, "SELL"), kind: "REDUCE_ONLY" as const, reduceOnly: true });
  const item = position({ size: 10, orders: [maker("far", 130, 8), takeProfit("market", 125, 3), maker("near", 120, 4)] });
  const path = buildTpPathDisplay(item);
  assert.deepEqual(path.summary.steps.map((step) => [step.orderId, step.effectiveFillQuantity, step.executionType]), [["near", 4, "MAKER"], ["market", 3, "TAKER"], ["far", 3, "MAKER"]]);
  assert.equal(path.runnerPct, 0);
  assert.equal(path.summary.steps[2].estimatedRealizedPnlIfFilled, 90);
});

test("partial stop then zero-size invalidation closes only the remainder", () => {
  const item = position({ size: 10, orders: [stop("floor", 90, 0), stop("partial", 105, 4)] });
  const risk = calculatePerpPositionRisk(item, 1000);
  assert.deepEqual(risk.stopLegs.map((leg) => [leg.orderId, leg.quantity]), [["partial", 4], ["floor", 6]]);
  assert.equal(risk.expectedStopPnl, -40);
  assert.equal(risk.netPnlAtStops, -40);
  assert.equal(risk.givebackFromMark, -140);
  assert.deepEqual(buildStopProtectionPathDisplay(item, risk).steps.map((step) => step.label), ["SL1", "FLOOR"]);
});

test("stacked stops never close more than current size and preceding filled adds", () => {
  const item = position({ size: 10, orders: [stop("partial", 105, 7), entry("add", 100, 3), stop("partial2", 95, 50), stop("floor", 90, 0)] });
  const risk = calculatePerpPositionRisk(item, 1000);
  assert.deepEqual(risk.stopLegs.map((leg) => leg.quantity), [7, 6]);
  assert.equal(risk.stopLegs.reduce((sum, leg) => sum + leg.quantity, 0), 13);
});

test("whole-position TP consumes remaining size even when its reported quantity is zero", () => {
  const item = position({ size: 10, orders: [takeProfit("partial", 120, 4), { ...takeProfit("whole", 130, 0), isPositionTpsl: true }] });
  const path = buildTpPathDisplay(item);
  assert.deepEqual(path.summary.steps.map((step) => step.effectiveFillQuantity), [4, 6]);
  assert.equal(path.runnerPct, 0);
});
