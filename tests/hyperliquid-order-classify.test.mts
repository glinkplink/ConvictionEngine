import assert from "node:assert/strict";
import test from "node:test";
import type { HyperliquidOrder, HyperliquidPosition } from "../data/hyperliquid.ts";
import {
  classifyOrderForPosition,
  sortTakeProfitOrders,
  takeProfitCoverage,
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
      order({ id: "tp-1", limitPrice: 2558, size: 0.099 }),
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

test("short profit-side plain reduce-only limits classify as take profits and sort highest first", () => {
  const item = position({
    side: "SHORT",
    entryPrice: 3000,
    markPrice: 3200,
    orders: [
      order({ id: "ambiguous", kind: "POSITION_TPSL", side: "BUY", limitPrice: 2800, size: 0.1, isPositionTpsl: true }),
      order({ id: "tp-high", kind: "REDUCE_ONLY", side: "BUY", limitPrice: 2900, size: 0.05 }),
    ],
  });
  const sorted = sortTakeProfitOrders(item, takeProfitOrders(item));
  assert.deepEqual(sorted.map((entry) => entry.id), ["tp-high"]);
  assert.ok(Math.abs((takeProfitCoverage(item, sorted).coveragePct ?? 0) - 5) < 1e-9);
});

test("long POSITION_TPSL on adverse side without explicit TP/SL stays unclassified", () => {
  const item = position({
    orders: [order({ id: "ambiguous", kind: "POSITION_TPSL", side: "SELL", limitPrice: 2300, size: 1, isPositionTpsl: true })],
  });
  assert.equal(classifyOrderForPosition(item.orders[0], item), "POSITION_TPSL");
  assert.notEqual(classifyOrderForPosition(item.orders[0], item), "STOP_LOSS");
});

test("long POSITION_TPSL on favorable side without explicit TP/SL stays unclassified", () => {
  const item = position({
    orders: [order({ id: "ambiguous", kind: "POSITION_TPSL", side: "SELL", limitPrice: 2700, size: 1, isPositionTpsl: true })],
  });
  assert.equal(classifyOrderForPosition(item.orders[0], item), "POSITION_TPSL");
  assert.notEqual(classifyOrderForPosition(item.orders[0], item), "TAKE_PROFIT");
});

test("short POSITION_TPSL without explicit TP/SL stays unclassified on both sides", () => {
  const short = position({ side: "SHORT", entryPrice: 3000, markPrice: 3200 });
  const adverse = order({ id: "adverse", kind: "POSITION_TPSL", side: "BUY", limitPrice: 3200, size: 1, isPositionTpsl: true });
  const favorable = order({ id: "favorable", kind: "POSITION_TPSL", side: "BUY", limitPrice: 2800, size: 1, isPositionTpsl: true });
  assert.equal(classifyOrderForPosition(adverse, short), "POSITION_TPSL");
  assert.equal(classifyOrderForPosition(favorable, short), "POSITION_TPSL");
  assert.notEqual(classifyOrderForPosition(adverse, short), "STOP_LOSS");
  assert.notEqual(classifyOrderForPosition(favorable, short), "TAKE_PROFIT");
});

test("ambiguous reduce-only generic TRIGGER stays TRIGGER regardless of price side", () => {
  const item = position({
    orders: [
      order({ id: "favorable", kind: "TRIGGER", side: "SELL", limitPrice: 0, triggerPrice: 2700, size: 1, isTrigger: true, orderType: "Trigger" }),
      order({ id: "adverse", kind: "TRIGGER", side: "SELL", limitPrice: 0, triggerPrice: 2300, size: 1, isTrigger: true, orderType: "Trigger" }),
    ],
  });
  assert.equal(classifyOrderForPosition(item.orders[0], item), "TRIGGER");
  assert.equal(classifyOrderForPosition(item.orders[1], item), "TRIGGER");
});

test("explicit Take Profit Market classifies as take profit", () => {
  const item = position({
    orders: [order({
      id: "tp", kind: "TRIGGER", side: "SELL", limitPrice: 0, triggerPrice: 2700, size: 1, isTrigger: true,
      orderType: "Take Profit Market", triggerCondition: "Take Profit Market",
    })],
  });
  assert.equal(classifyOrderForPosition(item.orders[0], item), "TAKE_PROFIT");
});

test("explicit Stop Market classifies as stop loss", () => {
  const item = position({
    orders: [order({
      id: "stop", kind: "TRIGGER", side: "SELL", limitPrice: 0, triggerPrice: 2300, size: 1, isTrigger: true,
      orderType: "Stop Market", triggerCondition: "Stop Market",
    })],
  });
  assert.equal(classifyOrderForPosition(item.orders[0], item), "STOP_LOSS");
});

test("explicit Stop Limit classifies as stop loss without pre-seeding STOP_LOSS kind", () => {
  const item = position({
    orders: [order({
      id: "stop-limit", kind: "TRIGGER", side: "SELL", limitPrice: 2290, triggerPrice: 2300, size: 1,
      isTrigger: true, orderType: "Stop Limit", triggerCondition: "Stop Limit",
    })],
  });
  assert.equal(classifyOrderForPosition(item.orders[0], item), "STOP_LOSS");
});

test("Limit plus isPositionTpsl without explicit TP/SL stays unclassified", () => {
  const item = position({
    orders: [order({
      id: "ambiguous", kind: "POSITION_TPSL", side: "SELL", limitPrice: 2300, size: 1, isPositionTpsl: true,
      orderType: "Limit", triggerCondition: "N/A",
    })],
  });
  assert.equal(classifyOrderForPosition(item.orders[0], item), "POSITION_TPSL");
  assert.notEqual(classifyOrderForPosition(item.orders[0], item), "STOP_LOSS");
});

test("plain non-trigger favorable reduce-only limit still classifies as take profit", () => {
  const item = position({
    orders: [order({ id: "tp", kind: "REDUCE_ONLY", side: "SELL", limitPrice: 2558, size: 0.25 })],
  });
  assert.equal(classifyOrderForPosition(item.orders[0], item), "TAKE_PROFIT");
});

test("order chip price ignores zero trigger placeholders and uses limit price", () => {
  const item = order({ limitPrice: 2555, triggerPrice: 0 });
  assert.equal(formatOrderChipPrice(item), 2555);
});

test("take profit coverage warns when cumulative quantity exceeds open size", () => {
  const item = position({
    size: 1,
    orders: [
      order({ id: "tp-1", size: 0.6 }),
      order({ id: "tp-2", size: 0.6 }),
    ],
  });
  const coverage = takeProfitCoverage(item, takeProfitOrders(item));
  assert.equal(coverage.exceedsPosition, true);
  assert.ok((coverage.coveragePct ?? 0) > 100);
});
