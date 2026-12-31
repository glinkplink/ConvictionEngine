import assert from "node:assert/strict";
import test from "node:test";

import { cancellationReasons } from "../engine/thousandx-lab/cancellations.ts";
import { FOUR_H_MS, type LabCandle } from "../engine/thousandx-lab/indicators.ts";
import { measuredSwingRoom, readLabLevels, type LabLevelSnapshot } from "../engine/thousandx-lab/levels.ts";
import { LAB_POLICY_ID, LAB_POLICY_V2_ID, policyDigest, policyDigestFor } from "../engine/thousandx-lab/policy.ts";
import { buildOperatorSkeleton } from "../engine/thousandx-lab/skeleton.ts";
import { assessLabMarket } from "../engine/thousandx-lab/assessment.ts";
import { buildTickerPlan } from "../engine/thousandx-lab/planning.ts";
import { parseProposal } from "../engine/thousandx-lab/validation.ts";
import { tradeIdeaPresentation } from "../components/thousandx-lab/trade-idea-presentation.ts";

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

function flat(count: number, bar: Pick<LabCandle, "high" | "low" | "close"> & Partial<LabCandle>) {
  return Array.from({ length: count }, () => ({ ...bar }));
}

function facts(candles: LabCandle[], overrides: Partial<LabLevelSnapshot> = {}): LabLevelSnapshot {
  return {
    mark: 104, funding: null, openInterest: null, oiStalled: null, atr4h: 10, regime: "bull", btcRegime: "bull",
    relReturn7d: 0.01, relReturn20d: 0.02, volumeRatio4h: 1.3, candles4h: candles, displaySymbol: "ETH", ...overrides,
  };
}

function breakout(targetHigh: number) {
  const bars = flat(30, { high: 98, low: 92, close: 96 });
  bars[4] = { high: targetHigh, low: 92, close: 96 };
  bars[22] = { high: 100, low: 92, close: 96 };
  bars[29] = { high: 104, low: 92, close: 102 };
  return series(bars);
}

function pullback() {
  const bars = flat(30, { high: 98, low: 90, close: 94, volume: 100 });
  bars[4] = { high: 180, low: 90, close: 94, volume: 100 };
  bars[26] = { high: 98, low: 90, close: 94, volume: 400 };
  bars[27] = { high: 101, low: 80, close: 90, volume: 400 };
  bars[28] = { high: 99, low: 90, close: 96, volume: 20 };
  bars[29] = { high: 102, low: 90, close: 100, volume: 200 };
  return series(bars);
}

test("v2 skeleton prescribes 3R and 5R exits without moving the measured swing", () => {
  const { candles, now } = breakout(160);
  const day0 = readLabLevels(facts(candles), now);
  assert.equal(day0.status, "STRUCTURE");
  if (day0.status !== "STRUCTURE") return;
  assert.equal(Object.hasOwn(day0.proposal, "runner_fraction"), false);
  const built = buildOperatorSkeleton(facts(candles), now);
  assert.equal(built.status, "STRUCTURE");
  if (built.status !== "STRUCTURE") return;
  const entry = 101;
  const stop = 89.5;
  const distance = entry - stop;
  assert.equal(built.proposal.entry_rungs[0]?.price, entry);
  assert.equal(built.proposal.entry_rungs[0]?.risk_weight, 1);
  assert.equal(built.proposal.structural_stop, stop);
  assert.deepEqual(built.proposal.targets.map((target) => ({ price: target.price, fraction: target.fraction, r: target.r_multiple })), [
    { price: entry + 3 * distance, fraction: 0.25, r: 3 },
    { price: entry + 5 * distance, fraction: 0.25, r: 5 },
  ]);
  assert.equal(built.proposal.runner_fraction, 0.5);
  assert.equal(built.measuredSwing, 160);
  assert.ok(built.structuralRoomR >= 3);
  assert.deepEqual(built.proposal.cancellation_conditions, [
    "Mark breaches structural stop before fill",
    "Price extends beyond 1.5 ATR through reference before retest fill",
    "4H bar closes beyond support zone before fill",
    "Unfilled after 6 4H bars",
  ]);
  const close = candles[candles.length - 1].timeMs + FOUR_H_MS;
  assert.equal(built.triggerCloseMs, close);
  assert.equal(built.proposal.expiry, new Date(close + 6 * FOUR_H_MS).toISOString());
  const later = new Date(close + 77 * 60 * 1000);
  const refreshed = buildOperatorSkeleton(facts(candles), later);
  assert.equal(refreshed.status, "STRUCTURE");
  if (refreshed.status === "STRUCTURE") assert.equal(refreshed.proposal.expiry, built.proposal.expiry);
  assert.equal(parseProposal(built.proposal).symbol, "ETH");
  const geometry = {
    side: "LONG" as const, setup: "A" as const, reference: 100, zoneLow: 92, zoneHigh: 100, stop, atr4h: 10,
    expiry: built.proposal.expiry, triggerCloseMs: close,
  };
  const atExpiry = cancellationReasons(geometry, { mark: 110, candles, now: new Date(built.proposal.expiry) });
  assert.ok(atExpiry.includes("Unfilled after 6 4H bars"));
  const waiting = cancellationReasons(geometry, { mark: 110, candles, now });
  assert.deepEqual(waiting, []);
  const touched = cancellationReasons(geometry, { mark: stop, candles, now });
  assert.ok(touched.includes("Mark breaches structural stop before fill"));
  const extended = cancellationReasons(geometry, { mark: 100 + 1.5 * 10 + 0.01, candles, now });
  assert.ok(extended.includes("Price extends beyond 1.5 ATR through reference before retest fill"));
});

test("v2 accepts one setup, rejects none, both, a near swing, and a misaligned open", () => {
  const longB = buildOperatorSkeleton(facts(pullback().candles, { mark: 100, volumeRatio4h: 1 }), pullback().now);
  assert.equal(longB.status, "STRUCTURE");
  if (longB.status === "STRUCTURE") {
    assert.equal(longB.proposal.setup, "B");
    assert.equal(longB.proposal.runner_fraction, 0.5);
    assert.equal(longB.proposal.cancellation_conditions.length, 3);
  }
  const inside = buildOperatorSkeleton(facts(breakout(110).candles), breakout(110).now);
  assert.equal(inside.status, "NO_STRUCTURE");
  if (inside.status === "NO_STRUCTURE") assert.match(inside.predicate, /inside 3R/);
  const bars = flat(30, { high: 98, low: 90, close: 94, volume: 100 });
  bars[4] = { high: 180, low: 90, close: 94, volume: 100 };
  bars[22] = { high: 100, low: 90, close: 94, volume: 100 };
  bars[26] = { high: 98, low: 90, close: 94, volume: 400 };
  bars[27] = { high: 101, low: 80, close: 90, volume: 400 };
  bars[28] = { high: 99, low: 90, close: 96, volume: 20 };
  bars[29] = { high: 105, low: 90, close: 101, volume: 200 };
  const both = series(bars);
  const ambiguous = buildOperatorSkeleton(facts(both.candles, { mark: 105 }), both.now);
  assert.equal(ambiguous.status, "NO_STRUCTURE");
  if (ambiguous.status === "NO_STRUCTURE") assert.match(ambiguous.predicate, /both match/);
  const shifted = breakout(160);
  shifted.candles[10] = { ...shifted.candles[10], timeMs: shifted.candles[10].timeMs + 1 };
  const misaligned = buildOperatorSkeleton(facts(shifted.candles), shifted.now);
  assert.equal(misaligned.status, "NO_STRUCTURE");
  if (misaligned.status === "NO_STRUCTURE") assert.match(misaligned.predicate, /interval boundary/);
  assert.equal("proposal" in misaligned, false);
  const room = measuredSwingRoom("LONG", 101, 89.5, breakout(110).candles);
  assert.ok("predicate" in room);
});

test("an earlier adverse zone close stays disqualifying after price recovers", () => {
  const triggerClose = START + 10 * FOUR_H_MS;
  const adverse = { timeMs: triggerClose, open: 96, high: 97, low: 87, close: 88, volume: 10 };
  const recovered = { timeMs: triggerClose + FOUR_H_MS, open: 88, high: 103, low: 88, close: 102, volume: 10 };
  const now = new Date(recovered.timeMs + FOUR_H_MS + 60_000);
  const facts = {
    side: "LONG" as const, setup: "A" as const, reference: 100, zoneLow: 92, zoneHigh: 100, stop: 89.5, atr4h: 10,
    expiry: new Date(triggerClose + 6 * FOUR_H_MS).toISOString(), triggerCloseMs: triggerClose,
  };
  const reasons = cancellationReasons(facts, { mark: 101, candles: [adverse, recovered], now });
  assert.ok(reasons.includes("4H bar closes beyond support zone before fill"));
  const skipped = cancellationReasons(facts, { mark: 101, candles: [recovered], now });
  assert.ok(skipped.includes("4H history since the trigger is incomplete"));
  assert.equal(skipped.includes("4H bar closes beyond support zone before fill"), false);
});

test("policy digests stay paired to one id", () => {
  assert.equal(policyDigestFor(LAB_POLICY_ID), policyDigest());
  const v2 = policyDigestFor(LAB_POLICY_V2_ID);
  assert.ok(v2);
  assert.notEqual(v2, policyDigest());
  assert.equal(policyDigestFor("1000x-lab-day0-v1-with-v2-digest"), null);
});

test("v3 refuses to reduce a 4H/daily-only snapshot to a breakout plan", () => {
  const { candles, now } = breakout(160);
  const snapshot = facts(candles);
  const planning = buildTickerPlan(snapshot, assessLabMarket(snapshot, now), now, "2026-01-05T00:01:00.000Z");
  assert.equal(planning.tradeIdea, "NONE");
  assert.equal(planning.placement, "BLOCKED");
  assert.equal(planning.candidate, null);
  assert.match(planning.placementReason, /1W candle window is incomplete/);
  assert.equal(planning.snapshotMark, 104);
  assert.equal(planning.snapshotAsOf, "2026-01-05T00:01:00.000Z");
  const presentation = tradeIdeaPresentation(planning);
  assert.equal(presentation.headline, "No qualifying trade idea");
});

test("v3 preserves missing higher-timeframe evidence as no plan", () => {
  const { candles, now } = breakout(160);
  candles[candles.length - 1] = { ...candles[candles.length - 1], close: 99, high: 100 };
  const snapshot = facts(candles, { mark: 99 });
  const assessment = assessLabMarket(snapshot, now);
  const planning = buildTickerPlan(snapshot, assessment, now, "2026-01-05T00:01:00.000Z");
  assert.equal(planning.tradeIdea, "NONE");
  assert.equal(planning.placement, "BLOCKED");
  assert.equal(planning.candidate, null);
  assert.match(planning.placementReason, /1W candle window is incomplete/);
  assert.equal(planning.snapshotMark, 99);
  assert.equal(planning.snapshotAsOf, "2026-01-05T00:01:00.000Z");
  const presentation = tradeIdeaPresentation(planning);
  assert.equal(presentation.headline, "No qualifying trade idea");
  assert.ok(presentation.nextAction.length > 0);
  assert.match(presentation.caution, /No order may be placed or armed/);
  assert.equal(presentation.showAuthorizationMetrics, false);
  assert.doesNotMatch(presentation.headline, /LONG|SHORT|Resting bid/);

  const fallback = buildTickerPlan(snapshot, { ...assessment, setupA: { ...assessment.setupA, missing: [] } }, now);
  assert.match(fallback.placementReason, /1W candle window is incomplete/);
});
