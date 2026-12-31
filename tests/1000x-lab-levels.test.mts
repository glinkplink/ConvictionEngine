import assert from "node:assert/strict";
import test from "node:test";

import { FOUR_H_MS, type LabCandle } from "../engine/thousandx-lab/indicators.ts";
import { readLabLevels, type LabLevelSnapshot } from "../engine/thousandx-lab/levels.ts";
import { setupErrors } from "../engine/thousandx-lab/setups.ts";
import { LabValidationError, parseProposal, proposalErrors } from "../engine/thousandx-lab/validation.ts";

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
    funding: null,
    openInterest: null,
    oiStalled: null,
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

/** Long breakout: reference swing 100, six-bar base, close through by 0.1 ATR, opposing swing at `targetHigh`. */
function breakout(targetHigh: number): { candles: LabCandle[]; now: Date } {
  const bars = flat(30, { high: 98, low: 92, close: 96 });
  bars[4] = { high: targetHigh, low: 92, close: 96 };
  bars[22] = { high: 100, low: 92, close: 96 };
  bars[29] = { high: 104, low: 92, close: 102 };
  return series(bars);
}

/** Long pullback into the last confirmed swing-low bar. No six-bar breakout. */
function pullback(): { candles: LabCandle[]; now: Date } {
  const bars = flat(30, { high: 98, low: 90, close: 94, volume: 100 });
  bars[4] = { high: 180, low: 90, close: 94, volume: 100 };
  bars[26] = { high: 98, low: 90, close: 94, volume: 400 };
  bars[27] = { high: 101, low: 80, close: 90, volume: 400 };
  bars[28] = { high: 99, low: 90, close: 96, volume: 20 };
  bars[29] = { high: 102, low: 90, close: 100, volume: 200 };
  return series(bars);
}

/** Eight-bar pullback whose prior window is shorter than the pullback. */
function shortPullbackWindow(): { candles: LabCandle[]; now: Date } {
  const bars = flat(12, { high: 98, low: 90, close: 94, volume: 50 });
  bars[3] = { high: 101, low: 80, close: 90, volume: 400 };
  bars[6] = { high: 180, low: 90, close: 94, volume: 400 };
  bars[10] = { high: 99, low: 90, close: 96, volume: 10 };
  bars[11] = { high: 102, low: 90, close: 100, volume: 10 };
  return series(bars);
}

/** Both the breakout base and the swing-low pullback are present. */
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

function checked(read: ReturnType<typeof readLabLevels>, snapshot: LabLevelSnapshot, now: Date) {
  assert.equal(read.status, "STRUCTURE");
  if (read.status !== "STRUCTURE") return;
  // Expiry and target fraction are not reader outputs. The check below supplies them so the existing gates can run.
  assert.equal(Object.hasOwn(read.proposal, "runner_fraction"), false);
  assert.equal(Object.hasOwn(read.proposal, "expiry"), false);
  assert.equal(Object.hasOwn(read.proposal, "cancellation_conditions"), false);
  assert.equal(Object.hasOwn(read.proposal, "quantity"), false);
  assert.equal(Object.hasOwn(read.proposal, "leverage"), false);
  assert.equal(Object.hasOwn(read.proposal, "risk_percentage"), false);
  assert.throws(() => parseProposal(read.proposal), LabValidationError);
  const targets = read.proposal.targets.map((target) => ({ ...target, fraction: 1 }));
  const proposal = parseProposal({
    ...read.proposal,
    targets,
    expiry: new Date(now.getTime() + 86_400_000).toISOString(),
  });
  assert.deepEqual(setupErrors(proposal, {
    regime: snapshot.regime,
    btcRegime: snapshot.btcRegime,
    relReturn7d: snapshot.relReturn7d,
    relReturn20d: snapshot.relReturn20d,
    atr4h: snapshot.atr4h,
    mark: snapshot.mark,
    volumeRatio4h: snapshot.volumeRatio4h,
    oiStalled: snapshot.oiStalled,
    candles4h: snapshot.candles4h,
  }), []);
  assert.deepEqual(proposalErrors(proposal, now, snapshot.atr4h, 3), []);
  return proposal;
}

test("a clean breakout retest passes the existing setup and structural-room checks", () => {
  const { candles, now } = breakout(160);
  const snapshot = facts(candles);
  const read = readLabLevels(snapshot, now);
  const proposal = checked(read, snapshot, now);
  assert.equal(proposal?.setup, "A");
  assert.equal(proposal?.side, "LONG");
  assert.equal(proposal?.reference_level, 100);
  assert.deepEqual(proposal?.support_zone, { low: 92, high: 100 });
  assert.equal(proposal?.entry_rungs[0]?.price, 101);
  assert.equal(proposal?.structural_stop, 89.5);
  assert.equal(proposal?.targets[0]?.price, 160);
  assert.equal(proposal?.consolidation_bars, 6);
  assert.equal(proposal?.pullback_bars, null);
  assert.equal(proposal?.fresh_4h_signal, true);
  assert.equal(proposal?.runner_fraction, 0);
  assert.equal(proposal?.positioning_assessment, "Positioning is unknown.");
  assert.equal(proposal?.thesis, "Long setup A uses reference 100, zone 92 to 100, and stop 89.5.");
  assert.equal(proposal?.strongest_bear_case, "Long setup A fails if price accepts through the zone from 92 to 100.");
  assert.equal(proposal?.factual_invalidation, "Long setup A is invalidated at stop 89.5.");
  assert.equal(proposal?.model_if_known, null);
});

test("a missing volume ratio does not block setup B", () => {
  const { candles, now } = pullback();
  const read = readLabLevels(facts(candles, { mark: 100, volumeRatio4h: null }), now);
  assert.equal(read.status, "STRUCTURE");
  if (read.status === "STRUCTURE") assert.equal(read.proposal.setup, "B");
});

test("a setup B volume comparison that cannot be made blocks the reader and the validator", () => {
  const pulled = pullback();
  const snapshot = facts(pulled.candles, { mark: 100, volumeRatio4h: 1 });
  const proposal = checked(readLabLevels(snapshot, pulled.now), snapshot, pulled.now);
  assert.ok(proposal);
  const fields = {
    regime: "bull", btcRegime: "bull", relReturn7d: 0.01, relReturn20d: 0.02, atr4h: 10, mark: 100,
    volumeRatio4h: null, oiStalled: null,
  };
  assert.deepEqual(setupErrors(proposal, { ...fields, candles4h: pulled.candles }), []);

  const zeroImpulse = pulled.candles.map((bar, index) => index === 26 || index === 27 ? { ...bar, volume: 0 } : bar);
  const allZero = pulled.candles.map((bar) => ({ ...bar, volume: 0 }));
  const short = shortPullbackWindow();
  for (const sample of [
    { candles: zeroImpulse, now: pulled.now },
    { candles: allZero, now: pulled.now },
    short,
  ]) {
    const read = readLabLevels(facts(sample.candles, { mark: 100, volumeRatio4h: null }), sample.now);
    assert.equal(read.status, "NO_STRUCTURE");
    if (read.status === "NO_STRUCTURE") assert.match(read.predicate, /setup B: pullback volume comparison is unavailable/);
  }
  assert.ok(setupErrors(proposal, { ...fields, candles4h: zeroImpulse }).includes("pullback volume comparison is unavailable"));
  assert.ok(setupErrors(proposal, { ...fields, candles4h: allZero }).includes("pullback volume comparison is unavailable"));
  assert.ok(setupErrors({ ...proposal, pullback_bars: 8 }, { ...fields, candles4h: short.candles }).includes("pullback volume comparison is unavailable"));
});

test("a full-base breach is not accepted, and an older held swing is", () => {
  const breached = flat(30, { high: 98, low: 92, close: 96 });
  breached[16] = { high: 100, low: 92, close: 96 };
  breached[20] = { high: 112, low: 92, close: 96 };
  breached[29] = { high: 104, low: 92, close: 102 };
  const early = series(breached);
  const rejected = readLabLevels(facts(early.candles), early.now);
  assert.equal(rejected.status, "NO_STRUCTURE");
  if (rejected.status === "NO_STRUCTURE") assert.match(rejected.predicate, /no breakout retest|both match|pullback/);
  assert.equal(rejected.status === "STRUCTURE" && rejected.proposal.reference_level === 100, false);

  const held = flat(30, { high: 98, low: 92, close: 96 });
  held[4] = { high: 200, low: 92, close: 96 };
  held[14] = { high: 110, low: 92, close: 96 };
  held[20] = { high: 100, low: 92, close: 96 };
  held[24] = { high: 102, low: 92, close: 96 };
  held[25] = { high: 102, low: 92, close: 96 };
  held[29] = { high: 114, low: 92, close: 112 };
  const older = series(held);
  const read = readLabLevels(facts(older.candles, { mark: 112 }), older.now);
  assert.equal(read.status, "STRUCTURE");
  if (read.status === "STRUCTURE") assert.equal(read.proposal.reference_level, 110);
});

test("a typed setup A level that is not a confirmed swing is rejected", () => {
  const { candles, now } = breakout(160);
  const proposal = parseProposal({
    provider: "human", model_if_known: null, timestamp: now.toISOString(), symbol: "ETH", side: "LONG", setup: "A", decision: "ENTER",
    thesis: "typed", strongest_bear_case: "typed", factual_invalidation: "typed", benchmark: "BTC", correlated_theme: "",
    reference_level: 99, support_zone: { low: 92, high: 99 }, entry_rungs: [{ price: 100, risk_weight: 1 }], structural_stop: 89.5,
    targets: [{ type: "PRICE", fraction: 1, price: 160, r_multiple: null }], runner_fraction: 0, expiry: new Date(now.getTime() + 86_400_000).toISOString(),
    cancellation_conditions: ["mark below stop"], positioning_assessment: "Positioning is unknown.", evidence_for: [], evidence_against: [], unknowns: [],
    consolidation_bars: 6, pullback_bars: null, fresh_4h_signal: true, next_review: null, event_blackout: false,
  });
  const errors = setupErrors(proposal, {
    regime: "bull", btcRegime: "bull", relReturn7d: 0.01, relReturn20d: 0.02, atr4h: 10, mark: 104,
    volumeRatio4h: 1.3, oiStalled: null, candles4h: candles,
  });
  assert.ok(errors.includes("setup A reference is not a confirmed swing"));
});

test("a day-0 setup A breach earlier than the last six bars is rejected", () => {
  const bars = flat(30, { high: 98, low: 92, close: 96 });
  bars[16] = { high: 100, low: 92, close: 96 };
  bars[20] = { high: 112, low: 92, close: 96 };
  bars[29] = { high: 104, low: 92, close: 102 };
  const { candles, now } = series(bars);
  const proposal = parseProposal({
    provider: "human", model_if_known: null, timestamp: now.toISOString(), symbol: "ETH", side: "LONG", setup: "A", decision: "ENTER",
    thesis: "typed", strongest_bear_case: "typed", factual_invalidation: "typed", benchmark: "BTC", correlated_theme: "",
    reference_level: 100, support_zone: { low: 92, high: 100 }, entry_rungs: [{ price: 101, risk_weight: 1 }], structural_stop: 89.5,
    targets: [{ type: "PRICE", fraction: 1, price: 160, r_multiple: null }], runner_fraction: 0, expiry: new Date(now.getTime() + 86_400_000).toISOString(),
    cancellation_conditions: ["mark below stop"], positioning_assessment: "Positioning is unknown.", evidence_for: [], evidence_against: [], unknowns: [],
    consolidation_bars: 6, pullback_bars: null, fresh_4h_signal: true, next_review: null, event_blackout: false,
  });
  const snapshot = {
    regime: "bull", btcRegime: "bull", relReturn7d: 0.01, relReturn20d: 0.02, atr4h: 10, mark: 104,
    volumeRatio4h: 1.3, oiStalled: null, candles4h: candles,
  };
  assert.ok(setupErrors(proposal, snapshot).includes("consolidation already broke the level"));
  const clean = candles.map((bar, index) => index === 20 ? { ...bar, high: 98 } : bar);
  assert.equal(setupErrors(proposal, { ...snapshot, candles4h: clean }).includes("consolidation already broke the level"), false);
});

test("a pullback passes the existing setup and structural-room checks", () => {
  const { candles, now } = pullback();
  const snapshot = facts(candles, { mark: 100, volumeRatio4h: 1 });
  const read = readLabLevels(snapshot, now);
  const proposal = checked(read, snapshot, now);
  assert.equal(proposal?.setup, "B");
  assert.equal(proposal?.reference_level, 80);
  assert.deepEqual(proposal?.support_zone, { low: 80, high: 101 });
  assert.equal(proposal?.entry_rungs[0]?.price, 100);
  assert.equal(proposal?.structural_stop, 77.5);
  assert.equal(proposal?.targets[0]?.price, 180);
  assert.equal(proposal?.pullback_bars, 2);
  assert.equal(proposal?.consolidation_bars, null);
  assert.equal(proposal?.fresh_4h_signal, true);
});

test("a chase beyond 1.5 ATR is not a plan", () => {
  const { candles, now } = breakout(160);
  const read = readLabLevels(facts(candles, { mark: 115.1 }), now);
  assert.equal(read.status, "NO_STRUCTURE");
  if (read.status === "NO_STRUCTURE") assert.match(read.predicate, /extended beyond 1\.5 ATR/);
});

test("a target swing inside 3R is not replaced with a 3R price", () => {
  const { candles, now } = breakout(110);
  const read = readLabLevels(facts(candles), now);
  assert.equal(read.status, "NO_STRUCTURE");
  if (read.status === "NO_STRUCTURE") {
    assert.match(read.predicate, /inside 3R/);
    assert.equal(read.predicate.includes("110"), false);
  }
});

test("an EMA slope with no confirmed swing is not a level", () => {
  const bars = Array.from({ length: 30 }, (_, index) => ({ high: 101 + index, low: 100 + index, close: 100.5 + index }));
  const { candles, now } = series(bars);
  const read = readLabLevels(facts(candles), now);
  assert.equal(read.status, "NO_STRUCTURE");
  if (read.status === "NO_STRUCTURE") assert.match(read.predicate, /no confirmed 4H swing/);
});

test("an incomplete candle window stays missing", () => {
  const { candles, now } = breakout(160);
  const broken = candles.filter((_, index) => index !== 10);
  const read = readLabLevels(facts(broken), now);
  assert.equal(read.status, "NO_STRUCTURE");
  if (read.status === "NO_STRUCTURE") assert.match(read.predicate, /incomplete/);
});

test("a chart that matches both setups is ambiguous", () => {
  const { candles, now } = both();
  const read = readLabLevels(facts(candles, { mark: 105 }), now);
  assert.equal(read.status, "NO_STRUCTURE");
  if (read.status === "NO_STRUCTURE") assert.equal(read.predicate, "setup A and setup B both match");
});

function predicate(read: ReturnType<typeof readLabLevels>): string {
  return read.status === "NO_STRUCTURE" ? read.predicate : "";
}

test("unknown ATR, volume, or regime does not manufacture a level", () => {
  const { candles, now } = breakout(160);
  assert.match(predicate(readLabLevels(facts(candles, { atr4h: null }), now)), /ATR UNKNOWN/);
  assert.match(predicate(readLabLevels(facts(candles, { volumeRatio4h: null }), now)), /volume ratio UNKNOWN/);
  assert.match(predicate(readLabLevels(facts(candles, { regime: "mixed" }), now)), /mixed/);
  assert.match(predicate(readLabLevels(facts(candles, { relReturn7d: null }), now)), /relative return UNKNOWN/);
});

test("a short breakout mirrors the long gates", () => {
  const bars = flat(30, { high: 110, low: 102, close: 106 });
  bars[4] = { high: 80, low: 50, close: 70 };
  bars[22] = { high: 110, low: 100, close: 104 };
  bars[29] = { high: 110, low: 97, close: 98 };
  const { candles, now } = series(bars);
  const snapshot = facts(candles, {
    mark: 96,
    regime: "bear",
    btcRegime: "bear",
    relReturn7d: -0.01,
    relReturn20d: -0.02,
  });
  const proposal = checked(readLabLevels(snapshot, now), snapshot, now);
  assert.equal(proposal?.side, "SHORT");
  assert.equal(proposal?.setup, "A");
  assert.equal(proposal?.reference_level, 100);
  assert.deepEqual(proposal?.support_zone, { low: 100, high: 110 });
  assert.equal(proposal?.entry_rungs[0]?.price, 99);
  assert.equal(proposal?.structural_stop, 112.5);
  assert.equal(proposal?.targets[0]?.price, 50);
});
