import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import type { HyperliquidFill, HyperliquidPosition } from "../data/hyperliquid.ts";
import {
  calculatePerpPortfolioRisk,
  calculatePerpPositionRisk,
  classifyPerpRisk,
  classifyPerpTheme,
  formatStopAllocation,
  reconstructCurrentPerpCampaign,
  sortPerpPositions,
  totalDisplayedNotional,
} from "../engine/perp-risk.ts";

function fill(id: string, side: "BUY" | "SELL", size: number, startPosition: number, closedPnl = 0, timestamp = "2026-08-24T12:00:00.000Z"): HyperliquidFill {
  return { id, marketId: "SOL", coin: "SOL", direction: null, side, price: 100, size, closedPnl, fee: 0.1, feeToken: "USDC", timestamp, startPosition, orderId: null };
}

function position(overrides: Partial<HyperliquidPosition> = {}): HyperliquidPosition {
  const item: HyperliquidPosition = {
    id: "SOL:master", accountId: "master", accountAddress: "0x1", accountName: null, dex: "", marketId: "SOL", coin: "SOL", displaySymbol: "SOL",
    side: "LONG", size: 2, entryPrice: 100, markPrice: 110, positionValue: 220, unrealizedPnl: 20, returnOnEquity: 0.1, leverage: 5,
    marginMode: "cross", marginUsed: 44, liquidationPrice: 78, fundingSinceOpen: null, fundingAllTime: null, funding: null, openInterest: null,
    previousDayPrice: null, dayNotionalVolume: null, distanceToLiquidationPct: null, notionalToAccountValuePct: null, unrealizedPnlToAccountValuePct: null,
    orders: [], recentFills: [],
    ...overrides,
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

test("profitable campaign with large mark giveback remains PROFIT LOCKED", () => {
  const risk = calculatePerpPositionRisk(position({ entryPrice: 80, markPrice: 120, unrealizedPnl: 80, orders: [stop("profit", 90, 2)] }), 1_000);
  assert.equal(risk.netPnlAtStops, 20);
  assert.equal(risk.givebackFromMark, -60);
  assert.equal(risk.riskDollars, 0);
  assert.equal(risk.outcome, "PROTECTED_PROFIT");
  assert.equal(classifyPerpRisk(risk, "Crypto"), "NORMAL");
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

test("aggregates downside without offsetting locked profit and counts protection gaps", () => {
  const winner = position({ id: "winner", entryPrice: 100, orders: [stop("winner-stop", 110, 2)] });
  const loser = position({ id: "loser", displaySymbol: "ETH", marketId: "ETH", entryPrice: 100, orders: [stop("loser-stop", 80, 2, "SELL", "ETH")] });
  const partial = position({ id: "partial", displaySymbol: "LIT", marketId: "LIT", size: 10, orders: [stop("partial-stop", 90, 6, "SELL", "LIT")] });
  const total = calculatePerpPortfolioRisk([winner, loser, partial], 1_000);
  assert.equal(total.riskDollars, 100);
  assert.equal(total.lockedProfitDollars, 20);
  assert.equal(total.positionsWithProtectionGaps, 1);
});

test("aggregate downside is unavailable rather than zero when a position is unprotected", () => {
  const protectedItem = position({ orders: [stop("protected", 90, 2)] });
  const unprotectedItem = position({ id: "unprotected", displaySymbol: "HYPE", orders: [] });
  const total = calculatePerpPortfolioRisk([protectedItem, unprotectedItem], 1_000);
  assert.equal(total.riskDollars, null);
  assert.equal(total.positionsWithProtectionGaps, 1);
  assert.equal(total.state, "CRITICAL");
});

test("supports independent Position Value, PNL, ROE, Theme, and net-risk sorting", () => {
  const btc = position({ id: "BTC", displaySymbol: "BTC", positionValue: 100, unrealizedPnl: 5, returnOnEquity: 0.2, orders: [stop("btc", 99, 2)] });
  const nvda = position({ id: "NVDA", displaySymbol: "NVDA", positionValue: 500, unrealizedPnl: -5, returnOnEquity: -0.1, orders: [stop("nvda", 80, 2)] });
  const risks = new Map([[btc.id, calculatePerpPositionRisk(btc, 1_000)], [nvda.id, calculatePerpPositionRisk(nvda, 1_000)]]);
  assert.deepEqual(sortPerpPositions([btc, nvda], risks, "value", "desc").map((item) => item.id), ["NVDA", "BTC"]);
  assert.deepEqual(sortPerpPositions([btc, nvda], risks, "pnl", "asc").map((item) => item.id), ["NVDA", "BTC"]);
  assert.deepEqual(sortPerpPositions([btc, nvda], risks, "roe", "desc").map((item) => item.id), ["BTC", "NVDA"]);
  assert.deepEqual(sortPerpPositions([btc, nvda], risks, "theme", "asc").map((item) => item.id), ["NVDA", "BTC"]);
  assert.deepEqual(sortPerpPositions([btc, nvda], risks, "risk", "desc").map((item) => item.id), ["NVDA", "BTC"]);
});

test("central theme registry covers traded crypto, memory, and metals symbols", () => {
  for (const symbol of ["BTC", "ETH", "SOL", "BNB", "HYPE", "LIT", "JTO", "ENA"]) assert.equal(classifyPerpTheme(symbol), "Crypto");
  for (const symbol of ["MU", "xyz:DRAM", "SK-HYNIX", "xyz:000660"]) assert.equal(classifyPerpTheme(symbol), "Memory");
  for (const symbol of ["xyz:GOLD", "SILVER", "XAU", "XAG"]) assert.equal(classifyPerpTheme(symbol), "Metals");
  assert.equal(classifyPerpTheme("UNKNOWN"), "Other");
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

test("Perps table preserves Hyperliquid column order and explicit aggregate labels", () => {
  const dashboard = readFileSync(new URL("../components/Dashboard.tsx", import.meta.url), "utf8");
  const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
  const headers = ["Market", "Size", "Position Value", "Entry Price", "Mark Price", "Liq. Price", "Margin", "Funding", "TP/SL", "Theme", "Risk"];
  let cursor = 0;
  for (const header of headers) {
    const next = dashboard.indexOf(header, cursor);
    assert.ok(next >= cursor, `${header} must appear in Hyperliquid column order`);
    cursor = next + header.length;
  }
  assert.match(dashboard, /Mark Price[\s\S]*PnlSortableHeader[\s\S]*Liq\. Price/);
  assert.match(dashboard, />PNL \{arrow\("pnl"\)\}</);
  assert.match(dashboard, />Net downside</);
  assert.match(dashboard, />Locked profit</);
  assert.match(dashboard, />Protection</);
  assert.match(dashboard, />Overall risk</);
  assert.match(dashboard, /Fully protected/);
  assert.match(dashboard, /\$\{portfolioRisk.positionsWithProtectionGaps\} gap/);
  assert.match(dashboard, /Risk uses active stop trigger prices; fees, funding and slippage excluded/);
  assert.doesNotMatch(dashboard, /Overall state:/);
  assert.match(css, /\.hyperliquid-positions thead th\{[^}]*text-align:center/);
  assert.match(css, /\.hyperliquid-positions thead \.table-sort\{[^}]*justify-content:center/);
  assert.match(css, /\.hyperliquid-positions thead \.dual-table-sort\{[^}]*justify-content:center/);
});
