import assert from "node:assert/strict";
import test from "node:test";
import type { HyperliquidFill, HyperliquidPosition } from "../data/hyperliquid.ts";
import { buildTakeProfitPathAnalysis, buildTpPathDisplay, calculatePerpPositionRisk, classifyPerpTpPathState, reconstructCurrentPerpCampaign } from "../engine/perp-risk.ts";

function fill(id: string, side: "BUY" | "SELL", size: number, startPosition: number, closedPnl = 0, timestamp = "2026-08-24T12:00:00.000Z"): HyperliquidFill {
  return { id, marketId: "ETH", coin: "ETH", direction: null, side, price: 100, size, closedPnl, fee: 0.1, feeToken: "USDC", timestamp, startPosition, orderId: null };
}

function stop(id: string, price: number, size: number, positionWide = false) {
  return {
    id, marketId: "ETH", coin: "ETH", kind: "STOP_LOSS" as const, side: "SELL" as const, limitPrice: 0, triggerPrice: price,
    triggerCondition: "Stop Market", orderType: "Stop Market", size, originalSize: size, reduceOnly: true, isTrigger: true,
    isPositionTpsl: positionWide, timestamp: null,
  };
}

function tp(id: string, price: number, size: number) {
  return {
    id, marketId: "ETH", coin: "ETH", kind: "REDUCE_ONLY" as const, side: "SELL" as const, limitPrice: price, triggerPrice: 0,
    triggerCondition: "N/A", orderType: "Limit", size, originalSize: size, reduceOnly: true, isTrigger: false, isPositionTpsl: false, timestamp: null,
  };
}

function position(overrides: Partial<HyperliquidPosition> = {}): HyperliquidPosition {
  const item: HyperliquidPosition = {
    id: "ETH:master", accountId: "master", accountAddress: "0x1", accountName: null, dex: "", marketId: "ETH", coin: "ETH", displaySymbol: "ETH",
    side: "LONG", size: 1, entryPrice: 2400, markPrice: 2557, positionValue: 2558, unrealizedPnl: 158, returnOnEquity: 0.1, leverage: 5,
    marginMode: "cross", marginUsed: 500, liquidationPrice: 2000, fundingSinceOpen: null, fundingAllTime: null, funding: null, openInterest: null,
    previousDayPrice: null, dayNotionalVolume: null, distanceToLiquidationPct: null, notionalToAccountValuePct: null, unrealizedPnlToAccountValuePct: null,
    orders: [], recentFills: [],
    ...overrides,
  };
  if (overrides.historicalFills === undefined) {
    item.historicalFills = [fill("entry", "BUY", item.size, 0)];
  }
  return item;
}

test("pending take profits do not change live campaign floor", () => {
  const withoutTps = calculatePerpPositionRisk(position({
    orders: [stop("core", 2300, 1, true)],
  }), 10_000);
  const withTps = calculatePerpPositionRisk(position({
    orders: [stop("core", 2300, 1, true), tp("tp-1", 2558, 0.1), tp("tp-2", 2615, 0.15)],
  }), 10_000);
  assert.equal(withoutTps.netPnlAtStops, withTps.netPnlAtStops);
  assert.equal(withoutTps.campaign.realizedPnl, withTps.campaign.realizedPnl);
});

test("filled take profit increases realized campaign P&L and clamps stop exposure to residual size", () => {
  const historicalFills = [
    fill("entry", "BUY", 1, 0, 0, "2026-08-24T10:00:00.000Z"),
    fill("partial-tp", "SELL", 0.25, 1, 39.5, "2026-08-24T11:00:00.000Z"),
  ];
  const item = position({
    size: 0.75,
    entryPrice: 2400,
    markPrice: 2558,
    historicalFills,
    orders: [stop("core", 2300, 1, true)],
  });
  const campaign = reconstructCurrentPerpCampaign(item);
  const risk = calculatePerpPositionRisk(item, 10_000);
  assert.equal(campaign.realizedPnl, 39.5);
  assert.equal(risk.stopLegs[0].quantity, 0.75);
  assert.equal(risk.netPnlAtStops, 39.5 - 75);
});

test("take profit path exposes hypothetical projected campaign floors in execution order", () => {
  const item = position({
    orders: [
      stop("core", 2300, 1, true),
      tp("tp-1", 2558, 0.1),
      tp("tp-2", 2615, 0.15),
    ],
  });
  const path = buildTakeProfitPathAnalysis(item);
  assert.equal(path.steps.length, 2);
  assert.equal(path.steps[0].orderId, "tp-1");
  assert.equal(path.steps[1].orderId, "tp-2");
  assert.equal(path.steps[0].scenarioLabel, "hypothetical");
  assert.ok(path.steps[0].projectedCampaignFloorAfterFill !== null);
  assert.ok((path.steps[1].projectedCampaignFloorAfterFill ?? 0) > (path.steps[0].projectedCampaignFloorAfterFill ?? 0));
  assert.equal(path.runnerQuantityIfAllFill, 0.75);
});

test("overlapping take profits preserve reported coverage but clamp cumulative hypothetical fills", () => {
  const item = position({
    orders: [
      stop("core", 2300, 1, true),
      tp("tp-1", 2558, 0.6),
      tp("tp-2", 2615, 0.6),
    ],
  });
  const path = buildTakeProfitPathAnalysis(item);
  assert.equal(path.coverageExceedsPosition, true);
  assert.equal(path.totalQuantityCovered, 1.2);
  assert.equal(path.steps[1].quantity, 0.6);
  assert.ok(Math.abs(path.steps[1].effectiveFillQuantity - 0.4) < 1e-9);
  assert.equal(path.steps[1].residualPositionQuantityAfter, 0);
  assert.ok(Math.abs((path.steps[1].projectedRealizedCampaignPnlAfterFill ?? 0) - ((2558 - 2400) * 0.6 + (2615 - 2400) * 0.4)) < 1e-9);
  assert.equal(path.runnerQuantityIfAllFill, 0);
});

test("projected campaign floor stays unavailable while a residual position has no usable stop", () => {
  const path = buildTakeProfitPathAnalysis(position({ orders: [tp("tp-1", 2558, 0.25)] }));
  assert.equal(path.steps[0].projectedRealizedCampaignPnlAfterFill, (2558 - 2400) * 0.25);
  assert.equal(path.steps[0].residualPositionQuantityAfter, 0.75);
  assert.equal(path.steps[0].projectedCampaignFloorAfterFill, null);
});

test("position TP/SL metadata does not replace an active TP's actual order quantity", () => {
  const positionTakeProfit = { ...tp("tp-position", 2558, 0.25), isPositionTpsl: true };
  const path = buildTakeProfitPathAnalysis(position({ orders: [stop("core", 2300, 1, true), positionTakeProfit] }));
  assert.equal(path.steps[0].quantity, 0.25);
  assert.equal(path.steps[0].effectiveFillQuantity, 0.25);
  assert.equal(path.steps[0].percentOfOpenPosition, 25);
  assert.equal(path.steps[0].residualPositionQuantityAfter, 0.75);
  assert.equal(path.runnerQuantityIfAllFill, 0.75);
  assert.equal(path.totalCoveragePct, 25);
});

test("a zero-size whole-position TP trigger closes the remaining exposure after earlier limits", () => {
  const wholePositionTp = {
    ...tp("tp-position", 2600, 0), orderType: "Take Profit Market", triggerPrice: 2600,
    isTrigger: true, isPositionTpsl: true,
  };
  const path = buildTakeProfitPathAnalysis(position({
    orders: [tp("tp-partial", 2558, 0.25), wholePositionTp],
  }));
  assert.equal(path.steps[1].quantity, 0);
  assert.equal(path.steps[1].effectiveFillQuantity, 0.75);
  assert.equal(path.steps[1].percentOfOpenPosition, 75);
  assert.equal(path.runnerQuantityIfAllFill, 0);
  assert.equal(path.totalCoveragePct, 100);
});

test("missing mark leaves the TP path unavailable when a closing reduce-only limit could be a TP", () => {
  const restingLimit = { ...tp("resting", 2558, 0.25), orderType: "lImIt" };
  const item = position({ markPrice: null, orders: [restingLimit] });
  const { summary, runnerPct, steps } = buildTpPathDisplay(item);
  assert.equal(classifyPerpTpPathState(item, summary), "UNAVAILABLE");
  assert.equal(summary.hasNoTakeProfitPlan, false);
  assert.equal(summary.totalQuantityCovered, null);
  assert.equal(summary.totalCoveragePct, null);
  assert.equal(runnerPct, null);
  assert.deepEqual(steps, []);
  assert.match(summary.coverageDataQualityWarning!, /live mark/);

  const unmatched = position({
    markPrice: null,
    orders: [{ ...restingLimit, side: "BUY" }, { ...restingLimit, marketId: "SOL" }],
  });
  assert.equal(classifyPerpTpPathState(unmatched, buildTakeProfitPathAnalysis(unmatched)), "NO PLAN");

  const knownTrigger = { ...restingLimit, isTrigger: true, triggerPrice: 2558, orderType: "Take Profit Market" };
  const explicitTpOnly = position({ markPrice: null, orders: [knownTrigger] });
  assert.equal(buildTakeProfitPathAnalysis(explicitTpOnly).steps[0].orderId, "resting");
});
