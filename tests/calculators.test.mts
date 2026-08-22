import assert from "node:assert/strict";
import test from "node:test";
import { calculateQuarterlyVwap, evaluateQvwapFailure, type OhlcvPoint } from "../calculators/qvwap.ts";
import { evaluateBreadth, type ClosePoint } from "../calculators/breadth.ts";

test("quarterly VWAP uses volume-weighted typical price and resets by quarter", () => {
  const result = calculateQuarterlyVwap([
    { date: "2026-01-02", high: 12, low: 9, close: 9, volume: 100 },
    { date: "2026-01-05", high: 24, low: 18, close: 18, volume: 300 },
    { date: "2026-04-01", high: 33, low: 27, close: 30, volume: 200 },
  ]);
  assert.equal(result[0].qvwap, 10);
  assert.equal(result[1].qvwap, 17.5);
  assert.equal(result[2].qvwap, 30);
});

test("qVWAP failure requires paired break, failed reclaim, and another below close", () => {
  const prices = [100, 104, 108, 78, 76, 74, 72];
  const build = (offset = 0): OhlcvPoint[] => prices.map((close, index) => ({
    date: new Date(Date.UTC(2026, 0, 2 + index * 7)).toISOString().slice(0, 10),
    high: close + 1 + offset,
    low: close - 1 + offset,
    close: close + offset,
    volume: 100,
  }));
  const result = evaluateQvwapFailure(build(), build(1));
  assert.equal(result.confirmed, true);
  assert.equal(result.reasonCode, "CONFIRMED_BELOW_CLOSE");
  assert.equal(result.sequence.length, 3);
});

test("breadth requires two consecutive weekly lows while SPY remains near its high", () => {
  const spy: ClosePoint[] = [];
  const rsp: ClosePoint[] = [];
  for (let index = 0; index < 28; index += 1) {
    const date = new Date(Date.UTC(2025, 0, 3 + index * 7)).toISOString().slice(0, 10);
    const spyClose = 100 + index;
    const ratio = index < 26 ? 0.50 : index === 26 ? 0.47 : 0.46;
    spy.push({ date, close: spyClose });
    rsp.push({ date, close: spyClose * ratio });
  }
  const result = evaluateBreadth(spy, rsp);
  assert.equal(result.confirmed, true);
  assert.equal(result.reasonCode, "TWO_WEEK_CONFIRMATION");
});
