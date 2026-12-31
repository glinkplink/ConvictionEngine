import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { register } from "node:module";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { HyperliquidPosition, HyperliquidAccountSnapshot } from "../data/hyperliquid.ts";
import { calculatePerpPositionRisk, buildTpPathDisplay, buildStopProtectionPathDisplay, classifyPerpStopProtectionState } from "../engine/perp-risk.ts";
import { estimatedExitFee, formatPerpPrice, fundingProjection, maintenanceForNotional, netStopPath, netTpCumulativeFees, portfolioPerpSummary } from "../lib/perp-display.ts";

const order = (id: string, side: "BUY" | "SELL", price: number, size: number, trigger = false, positionWide = false) => ({ id, marketId: "PUMP", coin: "PUMP", kind: trigger ? "STOP_LOSS" as const : side === "BUY" ? "LIMIT" as const : "REDUCE_ONLY" as const, side, limitPrice: trigger ? 0 : price, triggerPrice: trigger ? price : null, triggerCondition: null, orderType: trigger ? "Stop Market" : "Limit", size, originalSize: size, reduceOnly: side === "SELL", isTrigger: trigger, isPositionTpsl: positionWide, timestamp: null });
const position = (overrides: Partial<HyperliquidPosition> = {}): HyperliquidPosition => ({ id: "p", accountId: "a", accountAddress: "0x1", accountName: null, dex: "", marketId: "PUMP", coin: "PUMP", displaySymbol: "PUMP", side: "LONG", size: 1000, entryPrice: 0.003, markPrice: 0.00365, positionValue: 3.65, unrealizedPnl: 0.65, returnOnEquity: null, leverage: 5, marginMode: "cross", marginUsed: 1, maintenanceTiers: [{ lowerBound: 0, maxLeverage: 10 }], liquidationPrice: 0.002, fundingSinceOpen: null, fundingAllTime: null, funding: 0.000013, openInterest: null, previousDayPrice: null, dayNotionalVolume: null, distanceToLiquidationPct: null, notionalToAccountValuePct: null, unrealizedPnlToAccountValuePct: null, orders: [order("stop", "SELL", 0.0032, 0, true, true)], recentFills: [], historicalFills: [{ id: "entry", marketId: "PUMP", coin: "PUMP", direction: null, side: "BUY", price: 0.003, size: 1000, closedPnl: 0, fee: 0, feeToken: "USDC", timestamp: "2026-01-01T00:00:00Z", startPosition: 0, orderId: null }], ...overrides });
function snapshot(positions: HyperliquidPosition[]): HyperliquidAccountSnapshot { return { version: "hyperliquid-account-snapshot/1", source: "HYPERLIQUID", masterAddress: "0x1", refreshedAt: "2026-01-01", accounts: [{ id: "a", address: "0x1", kind: "MASTER", name: null }], dexes: [], accountStates: [{ accountId: "a", dex: "", accountValue: 100, totalNotional: 3.65, totalMarginUsed: 1, maintenanceMarginUsed: 2, withdrawable: 0, positions: positions.length }], accountSummaries: [{ accountId: "a", abstractionMode: "unifiedAccount", accountValue: 100, usdcBalance: 100, availableBalance: 98, availableBalanceSource: null, totalNotional: 3.65, totalMarginUsed: 1, maintenanceMarginUsed: 2, withdrawable: 0, openPositions: positions.length }], positions, histories: {}, overview: { accountValue: 100, usdcBalance: 100, availableBalance: 98, availableBalanceSource: null, abstractionMode: "unifiedAccount", totalNotional: 3.65, totalMarginUsed: 1, maintenanceMarginUsed: 2, withdrawable: 0, unrealizedPnl: 0.65, openPositions: positions.length }, diagnostics: { dexesChecked: [], skippedRequests: [] } }; }

const stripUrl = new URL("../components/PerpOpenPositions.tsx", import.meta.url);
const stripSource = readFileSync(stripUrl, "utf8");
register("./perp-display-jsx-loader.mjs", import.meta.url);
const { PerpOpenPositions } = await import(stripUrl.href) as typeof import("../components/PerpOpenPositions.tsx");

function renderPosition(p: HyperliquidPosition, accountValue: number) {
  const risk = calculatePerpPositionRisk(p, accountValue);
  return renderToStaticMarkup(createElement(PerpOpenPositions, {
    positions: [p],
    risks: new Map([[p.id, risk]]),
    accountValues: new Map([[p.accountId, accountValue]]),
    sortKey: "value",
    sortDirection: "desc",
    onSort: () => {},
    onSelect: () => {},
    onAnalyze: () => {},
  }));
}

test("price formatting preserves sub-cent prices and tier precision", () => {
  assert.equal(formatPerpPrice(0), "$0.00");
  assert.equal(formatPerpPrice(0.00365), "$0.003650"); assert.equal(formatPerpPrice(0.1425), "$0.1425"); assert.equal(formatPerpPrice(4.9754), "$4.9754"); assert.equal(formatPerpPrice(66.2), "$66.20"); assert.equal(formatPerpPrice(1043.3), "$1,043.30");
});
test("funding projects long and short payments and colors only elevated payments", () => {
  assert.ok(Math.abs(fundingProjection({ funding: 0.00005, positionValue: 1000, side: "LONG" }).dailyPnl! + 1.2) < 1e-9);
  assert.ok(Math.abs(fundingProjection({ funding: -0.0001, positionValue: 1000, side: "SHORT" }).dailyPnl! + 2.4) < 1e-9);
  assert.equal(fundingProjection({ funding: 0.00005, positionValue: 1, side: "LONG" }).tone, "amber");
  assert.equal(fundingProjection({ funding: -0.0001, positionValue: 1, side: "SHORT" }).tone, "red");
  assert.equal(fundingProjection({ funding: -0.0001, positionValue: 1, side: "LONG" }).tone, "muted");
  assert.equal(fundingProjection({ funding: 0.0001, positionValue: 1, side: "SHORT" }).tone, "muted");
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
  const p = position({ orders: [{ ...order("add", "BUY", 0.0034, 1000), orderType: "limit" }, order("stop", "SELL", 0.0032, 0, true, true)], maintenanceTiers: [{ lowerBound: 0, maxLeverage: 10 }, { lowerBound: 5, maxLeverage: 5 }] });
  const risk = calculatePerpPositionRisk(p, 100), summary = portfolioPerpSummary(snapshot([p]), new Map([[p.id, risk]]));
  assert.equal(maintenanceForNotional(7.3, p.maintenanceTiers), 0.48);
  assert.ok(Math.abs(summary.postAddsRatio! - (2 + 0.48 - 0.1825)) < 1e-9);
  assert.equal(summary.currentRatio, 2); assert.equal(summary.floor, netStopPath(p, risk).floor);
  assert.equal(portfolioPerpSummary(snapshot([p]), new Map()).floor, null);
  const missing = { ...p, maintenanceTiers: null };
  assert.equal(portfolioPerpSummary(snapshot([missing]), new Map([[p.id, risk]])).postAddsRatio, null);
  const unknownMode = position({ id: "unknown", marginMode: null, orders: [] });
  const unknown = portfolioPerpSummary(snapshot([p, unknownMode]), new Map([[p.id, risk]]));
  assert.equal(unknown.currentRatio, null);
  assert.equal(unknown.postAddsRatio, null);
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
  assert.equal(result.lockedProfit, netStopPath(a, risks.get(a.id)!).atStops);
  snap.accountSummaries!.push({ ...snap.accountSummaries![0], accountId: "b" });
  assert.equal(portfolioPerpSummary(snap, risks).currentRatio, null);
});

test("open downside contributes zero locked profit even with a positive campaign floor", () => {
  const [entry] = position().historicalFills!;
  const p = position({
    size: 1,
    entryPrice: 1000,
    markPrice: 1050,
    liquidationPrice: 500,
    orders: [order("stop", "SELL", 800, 0, true, true)],
    historicalFills: [
      { ...entry, price: 1000, size: 2 },
      { ...entry, id: "trim", price: 1500, size: 1, side: "SELL", closedPnl: 500, startPosition: 2, timestamp: "2026-01-02T00:00:00Z" },
    ],
  });
  const risk = calculatePerpPositionRisk(p, 10_000);
  const result = portfolioPerpSummary(snapshot([p]), new Map([[p.id, risk]]));
  assert.equal(risk.campaign.realizedPnl, 500);
  assert.equal(risk.maxPlannedRiskPnl, -200);
  assert.equal(result.floor, 300 - 800 * 0.00045);
  assert.equal(result.lockedProfit, 0);
});

test("untyped and lowercase market trigger stops use the taker rate", () => {
  for (const orderType of ["Trigger", "stop market"]) {
    const p = position({ orders: [{ ...order("stop", "SELL", 0.0032, 0, true, true), orderType }] });
    const risk = calculatePerpPositionRisk(p, 100);
    assert.equal(risk.stopLegs.length, 1, orderType);
    assert.deepEqual(netStopPath(p, risk).cumulativeFees, [0.0032 * 1000 * 0.00045], orderType);
  }
  const marketStop = position();
  const modeledRisk = calculatePerpPositionRisk(marketStop, 100);
  const limitStop = position({ orders: [{ ...marketStop.orders[0], orderType: "STOP LIMIT" }] });
  assert.deepEqual(netStopPath(limitStop, modeledRisk).cumulativeFees, [0.0032 * 1000 * 0.00015]);
  assert.equal(calculatePerpPositionRisk(limitStop, 100).maxPlannedRiskPnl, null);
});

test("the rendered stop badge uses gross profit and the partial stop metric uses net tone", () => {
  const p = position({ orders: [order("stop", "SELL", 0.003001, 0, true, true)] });
  const risk = calculatePerpPositionRisk(p, 100);
  assert.ok(risk.netPnlAtStops! > 0);
  assert.ok(netStopPath(p, risk).floor! < 0);
  assert.equal(classifyPerpStopProtectionState(risk, risk.stopLegs.length), "PROFIT LOCKED");
  assert.match(renderPosition(p, 100), /perp-plan-badge-stop-profit-locked">PROFIT LOCKED/);

  const partial = position({ orders: [order("partial", "SELL", 0.003001, 750, true)] });
  const partialRisk = calculatePerpPositionRisk(partial, 100);
  const fees = netStopPath(partial, partialRisk).cumulativeFees[0];
  assert.equal(partialRisk.maxPlannedRiskPnl, null);
  assert.ok(partialRisk.expectedStopPnl! > 0 && partialRisk.expectedStopPnl! < fees);
  assert.match(renderPosition(partial, 100), /Defined P\/L<\/span><strong class="perp-num text-red">-/);
});

test("the rendered at-stops percentage matches the gross risk tier even when fees cross its threshold", () => {
  const p = position({
    size: 1,
    entryPrice: 250,
    markPrice: 260,
    liquidationPrice: 200,
    orders: [order("stop", "SELL", 247.51, 0, true, true)],
  });
  const html = renderPosition(p, 100);
  assert.match(html, /ASSERTIVE/);
  assert.match(html, /-\$2\.60/);
  assert.match(html, /2\.49% AV \(gross\)/);
});

test("the rendered TP rail reports unavailable classification for resting limits without a mark", () => {
  const p = position({ markPrice: null, orders: [order("tp", "SELL", 0.004, 250)] });
  const html = renderPosition(p, 100);
  assert.match(html, /Take-profit classification unavailable/);
  assert.doesNotMatch(html, /NO PLAN|No take-profit orders/);
});

test("skeletal rail rows preserve input steps and use keys scoped by label, price and index", () => {
  assert.doesNotMatch(stripSource, /(?:stopDisplay|tpDisplay)\.steps\.forEach/);
  const key = 'key={`${node.label}-${node.price}-${index}`}';
  assert.equal(stripSource.split(key).length - 1, 3);
});

const latentUrl = new URL("../components/PerpsLatentEntryRisk.tsx", import.meta.url);
const { PerpsLatentEntryRisk } = await import(latentUrl.href) as typeof import("../components/PerpsLatentEntryRisk.tsx");

test("PerpsLatentEntryRisk renders populated, empty, and unavailable coverage states", () => {
  const accounts = [{ id: "a", address: "0x1", kind: "MASTER" as const, name: "Master" }];
  const populated = renderToStaticMarkup(createElement(PerpsLatentEntryRisk, {
    orders: [{ accountId: "a", orderId: "1", marketId: "FARTCOIN", side: "BUY", orderType: "Limit", limitPrice: 0.4, triggerPrice: null, remainingSize: 10, limitNotionalUsd: 4, isTrigger: false }],
    accounts, snapshotStatus: "LIVE", refreshedAt: "2026-01-01T00:00:00Z",
  }));
  assert.match(populated, /LATENT ENTRY RISK/);
  assert.match(populated, /FARTCOIN/);
  const empty = renderToStaticMarkup(createElement(PerpsLatentEntryRisk, { orders: [], accounts, snapshotStatus: "LIVE", refreshedAt: "2026-01-01T00:00:00Z" }));
  assert.match(empty, /NO LATENT NATIVE ENTRIES/);
  const unavailable = renderToStaticMarkup(createElement(PerpsLatentEntryRisk, { orders: undefined, accounts, snapshotStatus: "STALE", refreshedAt: "2026-01-01T00:00:00Z" }));
  assert.match(unavailable, /COVERAGE UNAVAILABLE/);
});

test("Stop Limit latent entries show both order prices with unavailable notional", () => {
  const markup = renderToStaticMarkup(createElement(PerpsLatentEntryRisk, {
    orders: [{ accountId: "a", orderId: "1", marketId: "FARTCOIN", side: "SELL", orderType: "Stop Limit", limitPrice: 0.012345, triggerPrice: 0.012349, remainingSize: 50, limitNotionalUsd: null, isTrigger: true }],
    accounts: [{ id: "a", address: "0x1", kind: "MASTER" as const, name: "Master" }],
    snapshotStatus: "LIVE", refreshedAt: "2026-01-01T00:00:00Z",
  }));
  assert.match(markup, /Stop Limit<\/td><td>\$0\.012345<\/td><td>\$0\.012349<\/td><td>50<\/td><td>unavailable/);
});

test("latent entry orders do not inflate portfolio perp summary risk totals", () => {
  const p = position();
  const risks = new Map([[p.id, calculatePerpPositionRisk(p, 100)]]);
  const withLatent = snapshot([p]);
  withLatent.latentEntryOrders = [{ accountId: "a", orderId: "99", marketId: "FARTCOIN", side: "BUY", orderType: "Limit", limitPrice: 1, triggerPrice: null, remainingSize: 1_000_000, limitNotionalUsd: 1_000_000, isTrigger: false }];
  assert.deepEqual(portfolioPerpSummary(withLatent, risks), portfolioPerpSummary(snapshot([p]), risks));
});
