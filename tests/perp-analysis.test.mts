import assert from "node:assert/strict";
import test from "node:test";
import type { HyperliquidAccountSnapshot, HyperliquidCandle, HyperliquidPosition } from "../data/hyperliquid.ts";
import { buildPerpAnalysisPacket, summarizePerpCandles } from "../lib/perp-analysis.ts";

function candles(): HyperliquidCandle[] {
  return Array.from({ length: 60 }, (_, index) => ({
    marketId: "SOL", interval: "1h", startedAt: new Date(index * 3_600_000).toISOString(), closedAt: new Date((index + 1) * 3_600_000 - 1).toISOString(),
    open: 100 + index, high: 101 + index, low: 99 + index, close: 100 + index, volume: 10 + index, trades: 1,
  }));
}

test("perp analysis summary uses deterministic EMA, RSI, ATR, volume, and swing data", () => {
  const summary = summarizePerpCandles(candles(), 160);
  assert.equal(summary.classification, "BULLISH");
  assert.equal(summary.price, 160);
  assert.equal(summary.swingLow, 139);
  assert.equal(summary.swingHigh, 160);
  assert.equal(summary.tradingRange, 21);
  assert.equal(summary.currentVolume, 69);
  assert.equal(summary.averageVolume20, 59.5);
  assert.ok(summary.ema20 > summary.ema50);
  assert.equal(summary.rsi14, 100);
  assert.equal(summary.atr14, 2);
});

test("perp analysis rejects candle windows too short for EMA50", () => {
  assert.throws(() => summarizePerpCandles(candles().slice(0, 50), 150), /insufficient complete candles/);
});

test("perp analysis packet sends the complete ordered hypothetical TP path to the LLM adapter", () => {
  const position: HyperliquidPosition = {
    id: "ETH:master", accountId: "master", accountAddress: "0x1", accountName: null, dex: "", marketId: "ETH", coin: "ETH", displaySymbol: "ETH",
    side: "LONG", size: 1, entryPrice: 2400, markPrice: 2550, positionValue: 2550, unrealizedPnl: 150, returnOnEquity: 0.1, leverage: 5,
    marginMode: "cross", marginUsed: 510, liquidationPrice: 2000, fundingSinceOpen: null, fundingAllTime: null, funding: null, openInterest: null,
    previousDayPrice: null, dayNotionalVolume: null, distanceToLiquidationPct: null, notionalToAccountValuePct: null, unrealizedPnlToAccountValuePct: null,
    orders: [
      { id: "stop", marketId: "ETH", coin: "ETH", kind: "STOP_LOSS", side: "SELL", limitPrice: 0, triggerPrice: 2300, triggerCondition: "Stop Market", orderType: "Stop Market", size: 1, originalSize: 1, reduceOnly: true, isTrigger: true, isPositionTpsl: true, timestamp: null },
      { id: "tp-2", marketId: "ETH", coin: "ETH", kind: "REDUCE_ONLY", side: "SELL", limitPrice: 2700, triggerPrice: 0, triggerCondition: "N/A", orderType: "Limit", size: 0.2, originalSize: 0.2, reduceOnly: true, isTrigger: false, isPositionTpsl: false, timestamp: null },
      { id: "tp-1", marketId: "ETH", coin: "ETH", kind: "REDUCE_ONLY", side: "SELL", limitPrice: 2600, triggerPrice: 0, triggerCondition: "N/A", orderType: "Limit", size: 0.1, originalSize: 0.1, reduceOnly: true, isTrigger: false, isPositionTpsl: true, timestamp: null },
      { id: "tp-full", marketId: "ETH", coin: "ETH", kind: "TAKE_PROFIT", side: "SELL", limitPrice: 0, triggerPrice: 2800, triggerCondition: "Take Profit Market", orderType: "Take Profit Market", size: 0, originalSize: 0, reduceOnly: true, isTrigger: true, isPositionTpsl: true, timestamp: null },
    ],
    recentFills: [],
    historicalFills: [{ id: "entry", marketId: "ETH", coin: "ETH", direction: "Open Long", side: "BUY", price: 2400, size: 1, closedPnl: 0, fee: 0.1, feeToken: "USDC", timestamp: "2026-08-01T00:00:00.000Z", startPosition: 0, orderId: "entry" }],
  };
  const snapshot: HyperliquidAccountSnapshot = {
    version: "hyperliquid-account-snapshot/1", source: "HYPERLIQUID", masterAddress: "0x1", refreshedAt: "2026-08-27T14:00:00.000Z",
    accounts: [{ id: "master", address: "0x1", kind: "MASTER", name: null }], dexes: [], accountStates: [],
    accountSummaries: [{ accountId: "master", abstractionMode: "default", accountValue: 10_000, usdcBalance: 10_000, availableBalance: 9_000, availableBalanceSource: "test", totalNotional: 2550, totalMarginUsed: 510, maintenanceMarginUsed: 100, withdrawable: 9_000, openPositions: 1 }],
    positions: [position], histories: {},
    overview: { accountValue: 10_000, usdcBalance: 10_000, availableBalance: 9_000, availableBalanceSource: "test", abstractionMode: "default", totalNotional: 2550, totalMarginUsed: 510, maintenanceMarginUsed: 100, withdrawable: 9_000, unrealizedPnl: 150, openPositions: 1 },
    diagnostics: { dexesChecked: [""], skippedRequests: [] },
  };
  const series = candles();
  const packet = buildPerpAnalysisPacket(snapshot, position, { "1d": series, "4h": series, "1h": series, "15m": series });

  assert.deepEqual(packet.orders.takeProfits.map((item) => item.order.id), ["tp-1", "tp-2", "tp-full"]);
  assert.deepEqual(packet.takeProfitPath.steps.map((step) => step.orderId), ["tp-1", "tp-2", "tp-full"]);
  assert.deepEqual(packet.takeProfitPath.steps.map((step) => step.price), [2600, 2700, 2800]);
  assert.equal(packet.takeProfitPath.steps[0].percentOfOpenPosition, 10);
  assert.equal(packet.takeProfitPath.steps[0].residualPositionQuantityAfter, 0.9);
  assert.equal(packet.orders.takeProfits[0].percentOfOpenPosition, 10);
  assert.equal(packet.orders.takeProfits[0].remainingPositionSizeAfter, 0.9);
  assert.equal(packet.takeProfitPath.steps[1].residualPositionQuantityAfter, 0.7);
  assert.equal(packet.takeProfitPath.steps[2].effectiveFillQuantity, 0.7);
  assert.equal(packet.orders.takeProfits[2].percentOfOpenPosition, 70);
  assert.equal(packet.orders.takeProfits[2].remainingPositionSizeAfter, 0);
  assert.equal(packet.takeProfitPath.steps[0].scenarioLabel, "hypothetical");
  assert.ok(packet.takeProfitPath.steps.every((step) => step.projectedCampaignFloorAfterFill !== null));
});
