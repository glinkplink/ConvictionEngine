import test from "node:test";
import assert from "node:assert/strict";
import type { HyperliquidPosition, HyperliquidAccountSnapshot } from "../data/hyperliquid.ts";
import { calculatePerpPositionRisk, buildTpPathDisplay, buildStopProtectionPathDisplay } from "../engine/perp-risk.ts";
import { estimatedExitFee, formatPerpPrice, fundingProjection, maintenanceForNotional, netStopPath, netTpCumulativeFees, portfolioPerpSummary } from "../lib/perp-display.ts";

const order = (id: string, side: "BUY" | "SELL", price: number, size: number, trigger = false, positionWide = false) => ({ id, marketId: "PUMP", coin: "PUMP", kind: trigger ? "STOP_LOSS" as const : side === "BUY" ? "LIMIT" as const : "REDUCE_ONLY" as const, side, limitPrice: trigger ? 0 : price, triggerPrice: trigger ? price : null, triggerCondition: null, orderType: trigger ? "Stop Market" : "Limit", size, originalSize: size, reduceOnly: side === "SELL", isTrigger: trigger, isPositionTpsl: positionWide, timestamp: null });
const position = (overrides: Partial<HyperliquidPosition> = {}): HyperliquidPosition => ({ id: "p", accountId: "a", accountAddress: "0x1", accountName: null, dex: "", marketId: "PUMP", coin: "PUMP", displaySymbol: "PUMP", side: "LONG", size: 1000, entryPrice: 0.003, markPrice: 0.00365, positionValue: 3.65, unrealizedPnl: 0.65, returnOnEquity: null, leverage: 5, marginMode: "cross", marginUsed: 1, maintenanceTiers: [{ lowerBound: 0, maxLeverage: 10 }], liquidationPrice: 0.002, fundingSinceOpen: null, fundingAllTime: null, funding: 0.000013, openInterest: null, previousDayPrice: null, dayNotionalVolume: null, distanceToLiquidationPct: null, notionalToAccountValuePct: null, unrealizedPnlToAccountValuePct: null, orders: [order("stop", "SELL", 0.0032, 0, true, true)], recentFills: [], historicalFills: [{ id: "entry", marketId: "PUMP", coin: "PUMP", direction: null, side: "BUY", price: 0.003, size: 1000, closedPnl: 0, fee: 0, feeToken: "USDC", timestamp: "2026-01-01T00:00:00Z", startPosition: 0, orderId: null }], ...overrides });
function snapshot(positions: HyperliquidPosition[]): HyperliquidAccountSnapshot { return { version: "hyperliquid-account-snapshot/1", source: "HYPERLIQUID", masterAddress: "0x1", refreshedAt: "2026-01-01", accounts: [{ id: "a", address: "0x1", kind: "MASTER", name: null }], dexes: [], accountStates: [{ accountId: "a", dex: "", accountValue: 100, totalNotional: 3.65, totalMarginUsed: 1, maintenanceMarginUsed: 2, withdrawable: 0, positions: positions.length }], accountSummaries: [{ accountId: "a", abstractionMode: "unifiedAccount", accountValue: 100, usdcBalance: 100, availableBalance: 98, availableBalanceSource: null, totalNotional: 3.65, totalMarginUsed: 1, maintenanceMarginUsed: 2, withdrawable: 0, openPositions: positions.length }], positions, histories: {}, overview: { accountValue: 100, usdcBalance: 100, availableBalance: 98, availableBalanceSource: null, abstractionMode: "unifiedAccount", totalNotional: 3.65, totalMarginUsed: 1, maintenanceMarginUsed: 2, withdrawable: 0, unrealizedPnl: 0.65, openPositions: positions.length }, diagnostics: { dexesChecked: [], skippedRequests: [] } }; }

test("price formatting preserves sub-cent prices and tier precision", () => {
  assert.equal(formatPerpPrice(0.00365), "$0.003650"); assert.equal(formatPerpPrice(0.1425), "$0.1425"); assert.equal(formatPerpPrice(4.9754), "$4.9754"); assert.equal(formatPerpPrice(66.2), "$66.20"); assert.equal(formatPerpPrice(1043.3), "$1,043.30");
});
test("funding projects long and short payments and severity from absolute rate", () => {
  assert.ok(Math.abs(fundingProjection({ funding: 0.00005, positionValue: 1000, side: "LONG" }).dailyPnl! + 1.2) < 1e-9);
  assert.ok(Math.abs(fundingProjection({ funding: -0.0001, positionValue: 1000, side: "SHORT" }).dailyPnl! + 2.4) < 1e-9);
  assert.equal(fundingProjection({ funding: 0.00005, positionValue: 1, side: "LONG" }).tone, "amber");
  assert.equal(fundingProjection({ funding: -0.0001, positionValue: 1, side: "LONG" }).tone, "red");
  assert.equal(fundingProjection({ funding: null, positionValue: 1, side: "LONG" }).dailyPnl, null);
});
test("fee projection applies each executed stop and capped maker TP once", () => {
  const p = position({ orders: [order("tp", "SELL", 0.004, 500), order("partial", "SELL", 0.0034, 400, true), order("stop", "SELL", 0.0032, 0, true, true)] });
  const risk = calculatePerpPositionRisk(p, 100), net = netStopPath(p, risk), tp = buildTpPathDisplay(p);
  const fees = (0.0034 * 400 + 0.0032 * 600) * 0.00045;
  assert.ok(Math.abs(net.floor! - (risk.netPnlAtStops! - fees)) < 1e-10);
  assert.equal(netTpCumulativeFees(tp.summary.steps)[0], estimatedExitFee(0.004, 500, "MAKER"));
  assert.deepEqual(buildStopProtectionPathDisplay(p, risk).steps.map((x) => x.label), ["SL1", "FLOOR"]);
});
test("portfolio totals fail closed and post-add ratio applies tier changes", () => {
  const p = position({ orders: [order("add", "BUY", 0.0034, 1000), order("stop", "SELL", 0.0032, 0, true, true)], maintenanceTiers: [{ lowerBound: 0, maxLeverage: 10 }, { lowerBound: 5, maxLeverage: 5 }] });
  const risk = calculatePerpPositionRisk(p, 100), summary = portfolioPerpSummary(snapshot([p]), new Map([[p.id, risk]]));
  assert.equal(maintenanceForNotional(7.3, p.maintenanceTiers), 0.48);
  assert.ok(Math.abs(summary.postAddsRatio! - (2 + 0.48 - 0.1825)) < 1e-9);
  assert.equal(summary.currentRatio, 2); assert.equal(summary.floor, netStopPath(p, risk).floor);
  assert.equal(portfolioPerpSummary(snapshot([p]), new Map()).floor, null);
  const missing = { ...p, maintenanceTiers: null };
  assert.equal(portfolioPerpSummary(snapshot([missing]), new Map([[p.id, risk]])).postAddsRatio, null);
});

test("stop display splits current exposure from pending adds", () => {
  const p = position({ orders: [order("add", "BUY", 0.0035, 174), order("stop", "SELL", 0.0032, 0, true, true)] });
  const steps = buildStopProtectionPathDisplay(p, calculatePerpPositionRisk(p, 100)).steps;
  assert.equal(steps[0].positionPct, 100);
  assert.ok(Math.abs(steps[0].addsPct! - 17.4) < 1e-9);
  assert.equal(steps[0].stoppedPct, 100);
});

test("portfolio sums positive and negative net floors and refuses multiple collateral pools", () => {
  const a = position();
  const b = position({ id: "p2", orders: [order("stop2", "SELL", 0.0025, 0, true, true)] });
  const risks = new Map([[a.id, calculatePerpPositionRisk(a, 100)], [b.id, calculatePerpPositionRisk(b, 100)]]);
  const snap = snapshot([a, b]), result = portfolioPerpSummary(snap, risks);
  assert.ok(Math.abs(result.floor! - (netStopPath(a, risks.get(a.id)!).floor! + netStopPath(b, risks.get(b.id)!).floor!)) < 1e-10);
  assert.equal(result.lockedProfit, netStopPath(a, risks.get(a.id)!).floor);
  snap.accountSummaries!.push({ ...snap.accountSummaries![0], accountId: "b" });
  assert.equal(portfolioPerpSummary(snap, risks).currentRatio, null);
});
