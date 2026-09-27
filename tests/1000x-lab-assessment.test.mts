import assert from "node:assert/strict";
import test from "node:test";

import { assessLabMarket } from "../engine/thousandx-lab/assessment.ts";
import { FOUR_H_MS, type LabCandle } from "../engine/thousandx-lab/indicators.ts";
import { readLabLevels, type LabLevelSnapshot } from "../engine/thousandx-lab/levels.ts";

const START = Date.parse("2026-01-01T00:00:00.000Z");

function series(bars: Array<Partial<LabCandle> & Pick<LabCandle, "high" | "low" | "close">>): { candles: LabCandle[]; now: Date } {
  const candles = bars.map((bar, index) => ({
    timeMs: START + index * FOUR_H_MS,
    open: bar.open ?? bar.close,
    high: bar.high,
    low: bar.low,
    close: bar.close,
    volume: bar.volume ?? 100,
  }));
  const last = candles[candles.length - 1];
  return { candles, now: new Date(last.timeMs + FOUR_H_MS + 60_000) };
}

function flat(count: number, bar: Pick<LabCandle, "high" | "low" | "close"> & Partial<LabCandle>): Array<Partial<LabCandle> & Pick<LabCandle, "high" | "low" | "close">> {
  return Array.from({ length: count }, () => ({ ...bar }));
}

function facts(candles: LabCandle[], overrides: Partial<LabLevelSnapshot> = {}): LabLevelSnapshot {
  return {
    mark: 104,
    funding: 0.0001,
    openInterest: 1000,
    oiStalled: false,
    atr4h: 10,
    regime: "bull",
    btcRegime: "bull",
    relReturn7d: 0.01,
    relReturn20d: 0.02,
    volumeRatio4h: 1.3,
    candles4h: candles,
    displaySymbol: "ETH",
    ...overrides,
  };
}

function breakout(targetHigh: number): { candles: LabCandle[]; now: Date } {
  const bars = flat(30, { high: 98, low: 92, close: 96 });
  bars[4] = { high: targetHigh, low: 92, close: 96 };
  bars[22] = { high: 100, low: 92, close: 96 };
  bars[29] = { high: 104, low: 92, close: 102 };
  return series(bars);
}

function pullback(): { candles: LabCandle[]; now: Date } {
  const bars = flat(30, { high: 98, low: 90, close: 94, volume: 100 });
  bars[4] = { high: 180, low: 90, close: 94, volume: 100 };
  bars[26] = { high: 98, low: 90, close: 94, volume: 400 };
  bars[27] = { high: 101, low: 80, close: 90, volume: 400 };
  bars[28] = { high: 99, low: 90, close: 96, volume: 20 };
  bars[29] = { high: 102, low: 90, close: 100, volume: 200 };
  return series(bars);
}

function both(): { candles: LabCandle[]; now: Date } {
  const bars = flat(30, { high: 98, low: 90, close: 94, volume: 100 });
  bars[4] = { high: 180, low: 90, close: 94, volume: 100 };
  bars[22] = { high: 100, low: 90, close: 94, volume: 100 };
  bars[26] = { high: 98, low: 90, close: 94, volume: 400 };
  bars[27] = { high: 101, low: 80, close: 90, volume: 400 };
  bars[28] = { high: 99, low: 90, close: 96, volume: 20 };
  bars[29] = { high: 105, low: 90, close: 101, volume: 200 };
  return series(bars);
}

test("an actionable setup matches the level reader and does not invent a second state", () => {
  const broken = breakout(160);
  const read = readLabLevels(facts(broken.candles), broken.now);
  const assessment = assessLabMarket(facts(broken.candles), broken.now);
  assert.equal(read.status, "STRUCTURE");
  assert.equal(assessment.analysisState, "ACTIONABLE");
  assert.equal(assessment.closestSetup, "A");
  assert.equal(assessment.headline, "Valid Setup A detected.");
  assert.equal(assessment.narrative.source, "deterministic");
  const pulled = pullback();
  const pull = assessLabMarket(facts(pulled.candles, { mark: 100, volumeRatio4h: 1 }), pulled.now);
  assert.equal(pull.analysisState, "ACTIONABLE");
  assert.equal(pull.headline, "Valid Setup B detected.");
});

test("a held base without the breakout close is developing and does not authorize a plan", () => {
  const { candles, now } = breakout(160);
  candles[candles.length - 1] = { ...candles[candles.length - 1], close: 99, high: 100 };
  const snapshot = facts(candles, { mark: 99 });
  const read = readLabLevels(snapshot, now);
  const assessment = assessLabMarket(snapshot, now);
  assert.equal(read.status, "NO_STRUCTURE");
  assert.equal(assessment.analysisState, "DEVELOPING");
  assert.equal(assessment.closestSetup, "A");
  assert.equal(assessment.headline, "No trade yet. Closest setup: A. Waiting for: 4H close at or above 101.");
  assert.equal(assessment.setupA.status, "developing");
  assert.ok(assessment.setupA.satisfied.some((item) => item.includes("unbreached base")));
  assert.equal(assessment.invalidation, "Setup A is invalidated at stop 89.5.");
  assert.equal(assessment.regime, "bull");
  assert.equal(assessment.btcRegime, "bull");
  assert.match(assessment.relativePerformance, /positive/);
  assert.match(assessment.volumeState, /1\.3/);
  assert.equal(assessment.fundingState, "0.0001");
  assert.match(assessment.oiState, /not stalled/);
  assert.equal(assessment.narrative.closest_setup, "A");
  assert.equal(assessment.narrative.next_deterministic_event, "4H close at or above 101");
});

test("a pullback that has not triggered names the missing close", () => {
  const { candles, now } = pullback();
  candles[candles.length - 1] = { ...candles[candles.length - 1], close: 98, high: 99 };
  const assessment = assessLabMarket(facts(candles, { mark: 98, volumeRatio4h: 1 }), now);
  assert.equal(assessment.analysisState, "DEVELOPING");
  assert.equal(assessment.closestSetup, "B");
  assert.match(assessment.headline, /^No trade yet\. Closest setup: B\. Waiting for: 4H close above /);
  assert.equal(assessment.setupB.missing.includes("4H close did not break the previous bar high"), true);
  assert.equal(readLabLevels(facts(candles, { mark: 98, volumeRatio4h: 1 }), now).status, "NO_STRUCTURE");
});

test("a chase, an inside-3R swing, a mixed regime, and two matches do not become trades", () => {
  const chased = breakout(160);
  const chase = assessLabMarket(facts(chased.candles, { mark: 115.1 }), chased.now);
  assert.equal(chase.analysisState, "NO_SETUP");
  assert.equal(chase.headline, "No qualifying 1000x setup. No action required.");
  assert.match(chase.setupA.failed.join(" "), /extended beyond 1\.5 ATR/);
  const inside = breakout(110);
  const blocked = assessLabMarket(facts(inside.candles), inside.now);
  assert.equal(blocked.analysisState, "NO_SETUP");
  assert.match(blocked.setupA.failed.join(" "), /inside 3R/);
  const mixed = assessLabMarket(facts(chased.candles, { regime: "mixed" }), chased.now);
  assert.equal(mixed.analysisState, "NO_SETUP");
  assert.equal(mixed.regime, "mixed");
  assert.match(mixed.setupA.failed.join(" "), /mixed/);
  assert.match(mixed.setupB.failed.join(" "), /mixed/);
  const ambiguous = both();
  const bothMatch = assessLabMarket(facts(ambiguous.candles, { mark: 105 }), ambiguous.now);
  assert.equal(bothMatch.analysisState, "NO_SETUP");
  assert.equal(bothMatch.ambiguity, true);
  assert.equal(bothMatch.closestSetup, null);
  assert.match(bothMatch.structure, /does not choose/);
});

test("missing candles or ATR stay insufficient and do not invent a setup", () => {
  const { candles, now } = breakout(160);
  const broken = candles.filter((_, index) => index !== 10);
  const incomplete = assessLabMarket(facts(broken), now);
  assert.equal(incomplete.analysisState, "INSUFFICIENT");
  assert.match(incomplete.headline, /incomplete|stale/);
  const noAtr = assessLabMarket(facts(candles, { atr4h: null }), now);
  assert.equal(noAtr.analysisState, "INSUFFICIENT");
  assert.equal(noAtr.headline, "ATR UNKNOWN");
  assert.equal(noAtr.closestSetup, null);
});
