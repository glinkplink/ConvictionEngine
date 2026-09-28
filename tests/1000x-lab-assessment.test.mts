import assert from "node:assert/strict";
import test from "node:test";

import { assessLabMarket, closerSetup, narrativeEnvelope, type SetupReport } from "../engine/thousandx-lab/assessment.ts";
import { FOUR_H_MS, type LabCandle } from "../engine/thousandx-lab/indicators.ts";
import { readLabLevels, type LabLevelSnapshot } from "../engine/thousandx-lab/levels.ts";
import { projectJevEvidence } from "../lib/thousandx-lab/jev.ts";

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
  assert.match(assessment.invalidation ?? "", /not a trade stop/);
  assert.match(assessment.invalidation ?? "", /89\.5/);
  assert.equal(assessment.setupA.predicates.some((item) => item.result === "PASS" && item.id === "base_length"), true);
  assert.equal(assessment.setupA.predicates.find((item) => item.id === "breakout_close")?.result, "UNKNOWN");
  assert.equal(assessment.revalidation.includes("fresh Analyze"), true);
  assert.equal(assessment.separateGates.includes("does not assert"), true);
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

test("stale or unknown evidence stays insufficient and is not called NO_SETUP", () => {
  const { candles, now } = breakout(160);
  const stale = assessLabMarket(facts(candles), new Date(now.getTime() + 8 * 60 * 60 * 1000));
  assert.equal(stale.analysisState, "INSUFFICIENT");
  assert.equal(stale.analysisState === "NO_SETUP", false);
  assert.match(stale.headline, /stale/);
  assert.equal(stale.dataFailure?.includes("stale"), true);
  assert.equal(stale.facts.find((fact) => fact.id === "atr4h")?.availability, "stale");
  assert.equal(stale.setupA.predicates.every((item) => item.result === "NOT_APPLICABLE"), true);
  assert.equal(stale.setupA.failed.length, 0);
  const unknownRegime = assessLabMarket(facts(candles, { regime: "UNKNOWN" }), now);
  assert.equal(unknownRegime.analysisState, "INSUFFICIENT");
  assert.equal(unknownRegime.headline, "regime UNKNOWN");
  assert.equal(unknownRegime.facts.find((fact) => fact.id === "dailyRegime")?.availability, "missing");
  const mixed = assessLabMarket(facts(candles, { regime: "mixed" }), now);
  assert.equal(mixed.analysisState, "NO_SETUP");
});

test("a short base lists the other open gates and does not mark them passed", () => {
  const bars = flat(30, { high: 98, low: 92, close: 96 });
  bars[4] = { high: 160, low: 92, close: 96 };
  bars[26] = { high: 100, low: 92, close: 96 };
  bars[29] = { high: 100, low: 92, close: 99 };
  const { candles, now } = series(bars);
  const assessment = assessLabMarket(facts(candles, { mark: 99, volumeRatio4h: 1 }), now);
  assert.equal(assessment.analysisState, "DEVELOPING");
  assert.equal(assessment.setupA.missing.includes("base is shorter than 6 bars"), true);
  assert.equal(assessment.setupA.missing.includes("4H close is not through the breakout"), true);
  assert.equal(assessment.setupA.missing.includes("breakout volume is below 1.3 times the prior average"), true);
  assert.equal(assessment.setupA.predicates.find((item) => item.id === "breakout_volume")?.result, "UNKNOWN");
  assert.equal(assessment.setupA.predicates.some((item) => item.id === "breakout_volume" && item.result === "PASS"), false);
  assert.match(assessment.headline, /Waiting for: 6 completed 4H bars/);
});

test("closest-setup ties are explicit and a price trigger wins an equal gate count", () => {
  const report = (setup: "A" | "B", missing: string[], triggerDistance: number | null): SetupReport => ({
    setup, status: "developing", satisfied: [], missing, failed: [], predicates: [], nextTrigger: "trigger", triggerDistance, reference: 1, zone: { low: 1, high: 2 }, stop: 1, invalidation: null,
  });
  assert.deepEqual(closerSetup([report("A", ["one"], 2), report("B", ["one", "two"], 0.1)]), { setup: "A", tie: false });
  assert.deepEqual(closerSetup([report("A", ["one"], null), report("B", ["one"], 1)]), { setup: "B", tie: false });
  assert.deepEqual(closerSetup([report("A", ["one"], 1), report("B", ["one"], 1)]), { setup: null, tie: true });
  const tied = assessLabMarket(facts(breakout(160).candles, { regime: "mixed" }), breakout(160).now);
  assert.equal(tied.closestTie, false);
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

function contested(direction: "long" | "short") {
  const bars = flat(30, { open: 94, high: 96, low: 92, close: 94, volume: 100 });
  if (direction === "long") {
    bars[4] = { ...bars[4], high: 160 };
    bars[22] = { ...bars[22], high: 100 };
    bars[26] = { ...bars[26], high: 98 };
    bars[29] = { ...bars[29], high: 104, close: 102 };
  } else {
    bars[4] = { ...bars[4], low: 40 };
    bars[22] = { ...bars[22], low: 88 };
    bars[26] = { ...bars[26], low: 90 };
    bars[29] = { ...bars[29], low: 84, close: 86 };
  }
  return series(bars);
}

test("unknown breakout volume does not by itself block setup B", () => {
  const pulled = pullback();
  const assessment = assessLabMarket(facts(pulled.candles, { mark: 100, volumeRatio4h: null }), pulled.now);
  assert.equal(assessment.analysisState, "ACTIONABLE");
  assert.equal(assessment.headline, "Valid Setup B detected.");
  const broken = breakout(160);
  const blocked = assessLabMarket(facts(broken.candles, { volumeRatio4h: null }), broken.now);
  assert.notEqual(blocked.analysisState, "ACTIONABLE");
});

test("a setup B volume comparison that cannot be made is not a pass", () => {
  const pulled = pullback();
  const zeroImpulse = pulled.candles.map((bar, index) => index === 26 || index === 27 ? { ...bar, volume: 0 } : bar);
  const allZero = pulled.candles.map((bar) => ({ ...bar, volume: 0 }));
  const bars = flat(12, { high: 98, low: 90, close: 94, volume: 50 });
  bars[3] = { high: 101, low: 80, close: 90, volume: 400 };
  bars[6] = { high: 180, low: 90, close: 94, volume: 400 };
  bars[10] = { high: 99, low: 90, close: 96, volume: 10 };
  bars[11] = { high: 102, low: 90, close: 100, volume: 10 };
  const short = series(bars);
  for (const sample of [
    { candles: zeroImpulse, now: pulled.now },
    { candles: allZero, now: pulled.now },
    short,
  ]) {
    const assessment = assessLabMarket(facts(sample.candles, { mark: 100, volumeRatio4h: null }), sample.now);
    assert.notEqual(assessment.analysisState, "ACTIONABLE");
    const volume = assessment.setupB.predicates.find((item) => item.id === "pullback_volume");
    assert.equal(volume?.result, "UNKNOWN");
    assert.match([...assessment.setupB.missing, ...assessment.setupB.failed, volume?.detail ?? ""].join(" "), /pullback volume comparison is unavailable/);
  }
});

test("a breached newer swing does not replace an older held breakout", () => {
  const bars = flat(30, { high: 98, low: 92, close: 96 });
  bars[4] = { high: 200, low: 92, close: 96 };
  bars[14] = { high: 110, low: 92, close: 96 };
  bars[20] = { high: 100, low: 92, close: 96 };
  bars[24] = { high: 102, low: 92, close: 96 };
  bars[25] = { high: 102, low: 92, close: 96 };
  bars[29] = { high: 114, low: 92, close: 112 };
  const older = series(bars);
  const snapshot = facts(older.candles, { mark: 112 });
  const read = readLabLevels(snapshot, older.now);
  const assessment = assessLabMarket(snapshot, older.now);
  assert.equal(read.status, "STRUCTURE");
  if (read.status !== "STRUCTURE") return;
  assert.equal(read.proposal.reference_level, 110);
  assert.equal(assessment.analysisState, "ACTIONABLE");
  assert.equal(assessment.setupA.reference, 110);
});

test("a nearer short base does not replace the accepted swing", () => {
  const longer = contested("long");
  const snapshot = facts(longer.candles);
  const read = readLabLevels(snapshot, longer.now);
  const assessment = assessLabMarket(snapshot, longer.now);
  assert.equal(read.status, "STRUCTURE");
  if (read.status !== "STRUCTURE") return;
  assert.equal(read.proposal.reference_level, 100);
  assert.equal(assessment.analysisState, "ACTIONABLE");
  assert.equal(assessment.setupA.reference, 100);
  assert.equal(assessment.setupA.reference, read.proposal.reference_level);
  assert.deepEqual(assessment.setupA.zone, { low: 92, high: 100 });
  assert.equal(assessment.setupA.stop, 89.5);
  assert.equal(assessment.setupA.predicates.find((item) => item.id === "structural_room")?.result, "PASS");
  assert.equal(assessment.setupA.failed.some((item) => item.includes("inside 3R")), false);
  assert.match(assessment.structure, /reference 100/);
  assert.equal(narrativeEnvelope(assessment).reference, 100);
  assert.equal(projectJevEvidence(assessment).state.candidate?.reference, 100);
  const unbound = assessment.analysisId;
  assert.equal(assessment.scopeId, null);
  const bound = assessLabMarket(snapshot, longer.now, null, { scopeId: "scope-a", snapshotId: "snap-a" });
  assert.equal(bound.scopeId, "scope-a");
  assert.equal(bound.snapshotId, "snap-a");
  assert.notEqual(bound.analysisId, unbound);

  const shorter = contested("short");
  const shortSnapshot = facts(shorter.candles, { mark: 84, regime: "bear", btcRegime: "bear", relReturn7d: -0.01, relReturn20d: -0.02 });
  const shortRead = readLabLevels(shortSnapshot, shorter.now);
  const shortAssessment = assessLabMarket(shortSnapshot, shorter.now);
  assert.equal(shortRead.status, "STRUCTURE");
  if (shortRead.status !== "STRUCTURE") return;
  assert.equal(shortRead.proposal.reference_level, 88);
  assert.equal(shortAssessment.analysisState, "ACTIONABLE");
  assert.equal(shortAssessment.setupA.reference, 88);
  assert.equal(shortAssessment.setupA.predicates.find((item) => item.id === "structural_room")?.result, "PASS");
  assert.equal(projectJevEvidence(shortAssessment).state.candidate?.reference, 88);
});

test("an open pullback gate stays unknown, and a closed window is a failure", () => {
  const waiting = pullback();
  waiting.candles[waiting.candles.length - 1] = { ...waiting.candles[waiting.candles.length - 1], close: 98, high: 99 };
  const open = assessLabMarket(facts(waiting.candles, { mark: 98, volumeRatio4h: 1 }), waiting.now);
  assert.equal(open.analysisState, "DEVELOPING");
  assert.equal(open.setupB.status, "developing");
  assert.equal(open.setupB.predicates.find((item) => item.id === "trigger_close")?.result, "UNKNOWN");
  assert.equal(open.setupB.failed.includes("4H close did not break the previous bar high"), false);

  const loud = pullback();
  loud.candles[28] = { ...loud.candles[28], volume: 500 };
  loud.candles[29] = { ...loud.candles[29], volume: 500 };
  const volume = assessLabMarket(facts(loud.candles, { mark: 100, volumeRatio4h: 1 }), loud.now);
  assert.equal(volume.analysisState, "DEVELOPING");
  assert.equal(volume.setupB.missing.includes("pullback volume is not below the impulse"), true);
  assert.equal(volume.setupB.predicates.find((item) => item.id === "pullback_volume")?.result, "UNKNOWN");
  assert.equal(volume.setupB.status, "developing");

  const bars = flat(30, { high: 98, low: 92, close: 96, volume: 100 });
  bars[21] = { high: 98, low: 80, close: 96, volume: 100 };
  const closed = series(bars);
  const exhausted = assessLabMarket(facts(closed.candles, { mark: 96, volumeRatio4h: 1 }), closed.now);
  assert.equal(exhausted.setupB.predicates.find((item) => item.id === "pullback_window")?.result, "PASS");
  assert.equal(exhausted.setupB.predicates.find((item) => item.id === "trigger_close")?.result, "FAIL");
  assert.equal(exhausted.setupB.status, "absent");
});
