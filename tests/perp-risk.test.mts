import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import type { HyperliquidPosition } from "../data/hyperliquid.ts";
import {
  calculatePerpPositionRisk,
  calculatePerpPortfolioRisk,
  classifyPerpRisk,
  classifyPerpTheme,
  formatStopAllocation,
  sortPerpPositions,
  totalDisplayedNotional,
} from "../engine/perp-risk.ts";

function position(overrides: Partial<HyperliquidPosition> = {}): HyperliquidPosition {
  return {
    id: "SOL:master", accountId: "master", accountAddress: "0x1", accountName: null, dex: "", marketId: "SOL", coin: "SOL", displaySymbol: "SOL",
    side: "LONG", size: 2, entryPrice: 100, markPrice: 110, positionValue: 220, unrealizedPnl: 20, returnOnEquity: 0.1, leverage: 5,
    marginMode: "cross", marginUsed: 44, liquidationPrice: 78, fundingSinceOpen: null, fundingAllTime: null, funding: null, openInterest: null,
    previousDayPrice: null, dayNotionalVolume: null, distanceToLiquidationPct: null, notionalToAccountValuePct: null, unrealizedPnlToAccountValuePct: null,
    orders: [], recentFills: [],
    ...overrides,
  };
}

function stop(id: string, price: number | null, size: number | null, side: "BUY" | "SELL" = "SELL", marketId = "SOL") {
  return {
    id, marketId, coin: marketId, kind: "STOP_LOSS" as const, side, limitPrice: 0, triggerPrice: price, triggerCondition: "Stop Market",
    orderType: "Stop Market", size, originalSize: size, reduceOnly: true, isTrigger: true, isPositionTpsl: false, timestamp: null,
  };
}

test("calculates a full long position stop from current mark and actual stop quantity", () => {
  const risk = calculatePerpPositionRisk(position({ orders: [stop("full", 90, 2)] }), 2_000);

  assert.equal(risk.coveragePct, 100);
  assert.equal(risk.markToStopPnl, -40);
  assert.equal(risk.riskDollars, 40);
  assert.equal(risk.riskPctOfAccount, 2);
  assert.equal(risk.protection, "FULL");
  assert.equal(classifyPerpRisk(risk, "Crypto"), "ELEVATED");
});

test("sums independent partial stop legs without assuming one stop protects the full long", () => {
  const risk = calculatePerpPositionRisk(position({
    size: 10, markPrice: 100, positionValue: 1_000,
    orders: [stop("first", 95, 3), stop("second", 90, 4)],
  }), 1_000);

  assert.equal(risk.coveragePct, 70);
  assert.equal(risk.markToStopPnl, -55);
  assert.equal(risk.riskDollars, 55);
  assert.equal(risk.riskPctOfAccount, 5.5);
  assert.equal(risk.protection, "PARTIAL");
  assert.equal(classifyPerpRisk(risk, "Crypto"), "CRITICAL");
});

test("keeps a full stop structure that improves current mark value as protected P&L", () => {
  const risk = calculatePerpPositionRisk(position({
    entryPrice: 80, markPrice: 100, orders: [stop("profit", 110, 2)],
  }), 1_000);

  assert.equal(risk.markToStopPnl, 20);
  assert.equal(risk.riskDollars, 0);
  assert.equal(risk.protection, "FULL");
  assert.equal(risk.outcome, "PROTECTED_PROFIT");
});

test("marks no stops as unprotected instead of zero risk", () => {
  const risk = calculatePerpPositionRisk(position(), 1_000);

  assert.equal(risk.coveragePct, 0);
  assert.equal(risk.riskDollars, null);
  assert.equal(risk.protection, "UNPROTECTED");
  assert.equal(classifyPerpRisk(risk, "Crypto"), "CRITICAL");
});

test("calculates short stop drawdown with the inverse mark-to-trigger direction", () => {
  const risk = calculatePerpPositionRisk(position({
    side: "SHORT", size: 3, markPrice: 100, positionValue: 300,
    orders: [stop("short-stop", 120, 3, "BUY")],
  }), 1_000);

  assert.equal(risk.markToStopPnl, -60);
  assert.equal(risk.riskDollars, 60);
  assert.equal(risk.riskPctOfAccount, 6);
});

test("reports incomplete order quantities instead of fabricating exact risk", () => {
  const risk = calculatePerpPositionRisk(position({ orders: [stop("unknown-size", 90, null)] }), 1_000);

  assert.equal(risk.hasUnavailableStopData, true);
  assert.equal(risk.riskDollars, null);
  assert.equal(risk.protection, "UNKNOWN");
});

test("aggregates valid per-position drawdowns and separately counts protection gaps", () => {
  const full = position({ id: "SOL", orders: [stop("sol", 90, 2)] });
  const partial = position({ id: "ETH", displaySymbol: "ETH", marketId: "ETH", size: 10, markPrice: 100, positionValue: 1_000, orders: [stop("eth", 95, 5, "SELL", "ETH")] });
  const noStop = position({ id: "HYPE", displaySymbol: "HYPE", marketId: "HYPE", orders: [] });
  const total = calculatePerpPortfolioRisk([full, partial, noStop], 1_000);

  assert.equal(total.riskDollars, 65);
  assert.equal(total.riskPctOfAccount, 6.5);
  assert.equal(total.positionsWithProtectionGaps, 2);
  assert.equal(total.exact, true);
  assert.equal(total.state, "CRITICAL");
});

test("does not classify low defined stop risk as NORMAL when another position is unprotected", () => {
  const protectedSol = position({ orders: [stop("sol", 109, 2)] });
  const unprotectedEth = position({ id: "ETH", displaySymbol: "ETH", marketId: "ETH", orders: [] });
  const total = calculatePerpPortfolioRisk([protectedSol, unprotectedEth], 2_000);

  assert.equal(total.riskDollars, 2);
  assert.equal(total.riskPctOfAccount, 0.1);
  assert.equal(total.positionsWithProtectionGaps, 1);
  assert.equal(total.state, "CRITICAL");
});

test("raises aggregate state to at least ELEVATED when a position is only partially covered", () => {
  const full = position({ orders: [stop("sol", 109.5, 2)] });
  const partial = position({
    id: "ETH", displaySymbol: "ETH", marketId: "ETH", size: 10, markPrice: 100, positionValue: 1_000,
    orders: [stop("eth", 99.9, 6, "SELL", "ETH")],
  });
  const total = calculatePerpPortfolioRisk([full, partial], 2_000);

  assert.ok((total.riskDollars ?? 0) < 2);
  assert.equal(total.positionsWithProtectionGaps, 1);
  assert.equal(total.state, "ELEVATED");
});

test("formats matched stop-leg sizes instead of equally weighting stop prices", () => {
  const risk = calculatePerpPositionRisk(position({
    size: 10, markPrice: 100, orders: [stop("first", 80.51, 3), stop("second", 89.57, 7)],
  }), 1_000);

  assert.equal(formatStopAllocation(risk, 10), "$80.51 × 30% · $89.57 × 70%");
  assert.deepEqual(risk.stopLegs.map((leg) => leg.quantity), [3, 7]);
});

test("calculates the same symbol independently per account instead of sharing stops", () => {
  const master = position({ id: "master:SOL", accountId: "master", orders: [stop("master-stop", 90, 2)] });
  const sub = position({
    id: "sub:SOL", accountId: "sub", size: 1, markPrice: 110, positionValue: 110,
    orders: [stop("sub-stop", 50, 1)],
  });

  assert.equal(calculatePerpPositionRisk(master, 2_000).markToStopPnl, -40);
  assert.equal(calculatePerpPositionRisk(sub, 500).markToStopPnl, -60);
  assert.equal(calculatePerpPositionRisk(master, 2_000).stopLegs[0]?.orderId, "master-stop");
  assert.equal(calculatePerpPositionRisk(sub, 500).stopLegs[0]?.orderId, "sub-stop");
});

test("displayed total exposure equals the sum of the same snapshot's position notionals", () => {
  const rows = [
    position({ id: "SOL", positionValue: 220 }),
    position({ id: "ETH", displaySymbol: "ETH", marketId: "ETH", positionValue: 320 }),
    position({ id: "XYZ", displaySymbol: "XYZ100", marketId: "xyz:XYZ100", positionValue: 100 }),
  ];

  assert.equal(totalDisplayedNotional(rows), 640);
});

test("classifies metals with their wider configured thresholds and coverage overrides", () => {
  const metalsRisk = calculatePerpPositionRisk(position({ markPrice: 100, orders: [stop("gold", 95, 2)] }), 1_000);
  const partialRisk = calculatePerpPositionRisk(position({ markPrice: 100, orders: [stop("partial", 99.5, 0.8)] }), 1_000);

  assert.equal(classifyPerpRisk(metalsRisk, "Metals"), "NORMAL");
  assert.equal(classifyPerpRisk(partialRisk, "Crypto"), "HIGH");
});

test("classifies themes and sorts local table rows by value, P&L, theme, and calculated risk", () => {
  const lowRisk = position({ id: "BTC", displaySymbol: "BTC", marketId: "BTC", positionValue: 100, unrealizedPnl: 5, orders: [stop("btc", 109, 2, "SELL", "BTC")] });
  const highRisk = position({ id: "NVDA", displaySymbol: "NVDA", marketId: "NVDA", positionValue: 500, unrealizedPnl: -5, orders: [stop("nvda", 80, 2, "SELL", "NVDA")] });
  const risks = new Map([[lowRisk.id, calculatePerpPositionRisk(lowRisk, 1_000)], [highRisk.id, calculatePerpPositionRisk(highRisk, 1_000)]]);

  assert.equal(classifyPerpTheme("BTC"), "Crypto");
  assert.equal(classifyPerpTheme("NVDA"), "AI / Compute");
  assert.equal(classifyPerpTheme("UNKNOWN"), "Other");
  assert.deepEqual(sortPerpPositions([lowRisk, highRisk], risks, "value", "desc").map((item) => item.id), ["NVDA", "BTC"]);
  assert.deepEqual(sortPerpPositions([lowRisk, highRisk], risks, "upnl", "asc").map((item) => item.id), ["NVDA", "BTC"]);
  assert.deepEqual(sortPerpPositions([lowRisk, highRisk], risks, "theme", "asc").map((item) => item.id), ["NVDA", "BTC"]);
  assert.deepEqual(sortPerpPositions([lowRisk, highRisk], risks, "risk", "desc").map((item) => item.id), ["NVDA", "BTC"]);
});

test("uses each position account's equity for per-position risk percentages", () => {
  const dashboard = readFileSync(new URL("../components/Dashboard.tsx", import.meta.url), "utf8");

  assert.match(dashboard, /new Map\(accountSummaries\.map\(\(summary\) => \[summary\.accountId, summary\.accountValue\]\)\)/);
  assert.match(dashboard, /calculatePerpPositionRisk\(position, accountEquityById\.get\(position\.accountId\) \?\? null\)/);
});

test("renders stop severity and defined-risk footer outside the Theme column", () => {
  const dashboard = readFileSync(new URL("../components/Dashboard.tsx", import.meta.url), "utf8");

  assert.match(dashboard, /label="STOP \/ RISK"/);
  assert.match(dashboard, /Defined stop risk:/);
  assert.match(dashboard, /formatStopAllocation\(risk, position\.size\)/);
  assert.match(dashboard, /totalDisplayedNotional\(snapshot\.positions\)/);
  assert.match(dashboard, /const aggregateState = portfolioRisk\.state;/);
  assert.doesNotMatch(dashboard, /const aggregateState = portfolioRisk\.exact \? classifyAggregatePerpRisk/);
  assert.doesNotMatch(dashboard, /<td>\{theme\}<small className=\{`text-\$\{riskTone\(state\)\}`\}>\{state\}<\/small><\/td>/);
});
