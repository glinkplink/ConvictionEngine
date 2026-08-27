import assert from "node:assert/strict";
import test from "node:test";
import type { HyperliquidCandle } from "../data/hyperliquid.ts";
import { summarizePerpCandles } from "../lib/perp-analysis.ts";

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
