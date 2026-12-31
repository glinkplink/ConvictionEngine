import assert from "node:assert/strict";
import test from "node:test";
import type { HyperliquidOrder, HyperliquidPosition } from "../data/hyperliquid.ts";
import {
  classifyOrderForPosition,
  isWholePositionOrder,
  sortTakeProfitOrders,
  takeProfitCoverage,
  takeProfitExecutionType,
  takeProfitOrders,
  formatOrderChipPrice,
} from "../lib/hyperliquid-order-classify.ts";

function position(overrides: Partial<HyperliquidPosition> = {}): HyperliquidPosition {
  return {
    id: "ETH:master", accountId: "master", accountAddress: "0x1", accountName: null, dex: "",
    marketId: "ETH", coin: "ETH", displaySymbol: "ETH", side: "LONG", size: 1, entryPrice: 2400, markPrice: 2558,
    positionValue: 2558, unrealizedPnl: 158, returnOnEquity: 0.1, leverage: 5, marginMode: "cross", marginUsed: 500,
    liquidationPrice: 2000, fundingSinceOpen: null, fundingAllTime: null, funding: null, openInterest: null,
    previousDayPrice: null, dayNotionalVolume: null, distanceToLiquidationPct: null, notionalToAccountValuePct: null,
    unrealizedPnlToAccountValuePct: null, orders: [], recentFills: [], historicalFills: [],
    ...overrides,
  };
}

function order(overrides: Partial<HyperliquidOrder>): HyperliquidOrder {
  return {
    id: "tp-1", marketId: "ETH", coin: "ETH", kind: "REDUCE_ONLY", side: "SELL", limitPrice: 2558, triggerPrice: null,
    triggerCondition: "N/A", orderType: "Limit", size: 0.099, originalSize: 0.099, reduceOnly: true, isTrigger: false,
    isPositionTpsl: false, timestamp: null,
    ...overrides,
  };
}

test("reduce-only profit-side limits classify as take profits", () => {
  const item = position({
    orders: [
      order({ id: "tp-1", limitPrice: 2559, size: 0.099 }),
      order({ id: "tp-2", limitPrice: 2615, size: 0.148 }),
      order({ id: "tp-3", limitPrice: 2750, size: 0.197 }),
    ],
  });
  const tps = takeProfitOrders(item);
  assert.equal(tps.length, 3);
  assert.deepEqual(tps.map((entry) => entry.id), ["tp-1", "tp-2", "tp-3"]);
});

test("entry ladders and non-reduce-only limits are not classified as take profits", () => {
  const item = position({
    orders: [
      order({ id: "entry", kind: "LIMIT", side: "BUY", reduceOnly: false, limitPrice: 2300, size: 0.5 }),
      order({ id: "sell-limit", kind: "LIMIT", side: "SELL", reduceOnly: false, limitPrice: 2700, size: 0.2 }),
    ],
  });
  assert.equal(takeProfitOrders(item).length, 0);
  assert.equal(classifyOrderForPosition(item.orders[0], item), "LIMIT");
});

test("short profit-side reduce-only buys classify as take profits and sort highest first", () => {
  const item = position({
    side: "SHORT",
    entryPrice: 3000,
    markPrice: 3200,
    orders: [
      order({ id: "tp-low", kind: "POSITION_TPSL", side: "BUY", limitPrice: 2800, size: 0.1, isPositionTpsl: true }),
      order({ id: "tp-high", kind: "REDUCE_ONLY", side: "BUY", limitPrice: 2900, size: 0.05 }),
    ],
  });
  const sorted = sortTakeProfitOrders(item, takeProfitOrders(item));
  assert.deepEqual(sorted.map((entry) => entry.id), ["tp-high", "tp-low"]);
  assert.ok(Math.abs((takeProfitCoverage(item, sorted).coveragePct ?? 0) - 15) < 1e-9);
});

test("take-profit orders sort by side and place missing prices last, including across the mark", () => {
  const quoted = [
    order({ id: "near-above", limitPrice: 2605 }),
    order({ id: "unknown", limitPrice: null }),
    order({ id: "far-below", limitPrice: 2590 }),
  ];
  const long = position({ markPrice: 2600 });
  const short = position({ markPrice: 2600, side: "SHORT" });
  assert.deepEqual(sortTakeProfitOrders(long, quoted).map(formatOrderChipPrice), [2590, 2605, null]);
  assert.deepEqual(sortTakeProfitOrders(short, quoted).map(formatOrderChipPrice), [2605, 2590, null]);
  assert.deepEqual(quoted.map(formatOrderChipPrice), [2605, null, 2590]);
});

test("only trigger orders use zero size or position TP/SL metadata to close the whole position", () => {
  assert.equal(isWholePositionOrder(order({ size: 0, isPositionTpsl: true })), false);
  assert.equal(isWholePositionOrder(order({ size: 0 })), false);
  assert.equal(isWholePositionOrder(order({ size: 0, isTrigger: true, isPositionTpsl: true })), true);
  assert.equal(isWholePositionOrder(order({ size: 0, isTrigger: true })), true);
  assert.equal(isWholePositionOrder(order({ size: 0.25, isTrigger: true, isPositionTpsl: true })), true);
});

test("TP execution type handles market and limit casing", () => {
  for (const orderType of ["Take Profit Market", "take profit market", "TAKE PROFIT MARKET"]) {
    assert.equal(takeProfitExecutionType(order({ isTrigger: true, orderType })), "TAKER");
  }
  assert.equal(takeProfitExecutionType(order({ isTrigger: true, orderType: "TAKE PROFIT LIMIT" })), "MAKER");
  assert.equal(takeProfitExecutionType(order({ orderType: "limit" })), "MAKER");
});

test("adverse-side position TP/SL classifies as stop loss", () => {
  const item = position({
    orders: [order({ id: "stop", kind: "POSITION_TPSL", side: "SELL", limitPrice: 0, triggerPrice: 2300, isTrigger: true, size: 1, isPositionTpsl: true })],
  });
  assert.equal(classifyOrderForPosition(item.orders[0], item), "STOP_LOSS");
});

test("order chip price ignores zero trigger placeholders and uses limit price", () => {
  const item = order({ limitPrice: 2555, triggerPrice: 0 });
  assert.equal(formatOrderChipPrice(item), 2555);
});

test("take profit coverage warns when cumulative quantity exceeds open size", () => {
  const item = position({
    size: 1,
    orders: [
      order({ id: "tp-1", limitPrice: 2600, size: 0.6 }),
      order({ id: "tp-2", limitPrice: 2700, size: 0.6 }),
    ],
  });
  const coverage = takeProfitCoverage(item, takeProfitOrders(item));
  assert.equal(coverage.exceedsPosition, true);
  assert.ok((coverage.coveragePct ?? 0) > 100);
});

test("classification uses mark, closing side, and reduce-only or position-wide eligibility", () => {
  const item = position();
  assert.equal(classifyOrderForPosition(order({ limitPrice: 2500 }), item), "REDUCE_ONLY");
  assert.equal(classifyOrderForPosition(order({ side: "BUY", orderType: "Take Profit Market", isTrigger: true, triggerPrice: 2700 }), item), "TRIGGER");
  assert.equal(classifyOrderForPosition(order({ reduceOnly: false, isPositionTpsl: true, isTrigger: true, orderType: "Stop Limit", triggerPrice: 2300 }), item), "STOP_LOSS");
  assert.equal(classifyOrderForPosition(order({ isTrigger: true, orderType: "Trigger", triggerPrice: 2500 }), item), "STOP_LOSS");
});
