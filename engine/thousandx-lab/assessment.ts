import { sha256Canonical } from "./hash";
import { FOUR_H_MS, validateCandleWindow, type LabCandle } from "./indicators";
import { direction, opposingTarget, readLabLevels, swingsOf, type LabLevelProposal, type LabLevelSnapshot, type Side, type Swing } from "./levels";

/**
 * Closest setup, for research and the Analyze screen only.
 * The closer live candidate has fewer evaluated gates that are currently unmet.
 * If those counts match, the nearer price trigger is closer. A price trigger beats a remaining gate that has no price.
 * Equal counts and equal distances are a tie. Neither setup is chosen. A narrative model does not break the tie.
 * A gate that was not evaluated is UNKNOWN. It is not a pass, and it is not counted as a closer-setup gate.
 */

export const ASSESSMENT_SCHEMA_VERSION = "1000x-lab-assessment-4";
export const REVALIDATION_TEXT = "A later completed 4H bar requires a fresh Analyze before any plan, check, or ARM. This read is not an armed order.";
export const SEPARATE_GATES_TEXT = "ACTIONABLE means an A or B structure exists. It does not assert that macro, risk, freshness, account, or policy gates passed.";
const NOT_A_PASS = "Not evaluated. This gate has not passed.";

/**
 * Market assessment for Analyze.
 * ACTIONABLE is exactly one setup the level reader accepts. Only that state may become a plan.
 * DEVELOPING means one live A/B candidate still has a trigger a later completed 4H bar can satisfy.
 * A breached base, an exhausted 8-bar pullback, a chase, a known stall, a swing inside 3R,
 * an unaligned regime, or two simultaneous matches are not developing.
 */

export type AnalysisState = "ACTIONABLE" | "DEVELOPING" | "NO_SETUP" | "INSUFFICIENT";
export type PredicateResult = "PASS" | "FAIL" | "UNKNOWN" | "NOT_APPLICABLE";
export type FactAvailability = "available" | "missing" | "invalid" | "stale";

export type SetupPredicate = {
  id: string;
  result: PredicateResult;
  detail: string;
};

export type MeasuredFact = {
  id: string;
  label: string;
  value: number | string | null;
  unit: string | null;
  availability: FactAvailability;
  reason: string | null;
};

export type AssessmentIdentity = {
  network: string | null;
  marketId: string | null;
  dex: string | null;
  coin: string | null;
  displaySymbol: string | null;
  evidenceAsOf: string | null;
  completed4hOpen: string | null;
  completed4hClose: string | null;
};

export type AssessmentEvidence = {
  network: string;
  marketId: string;
  dex: string;
  coin: string;
  displaySymbol: string;
  evidenceAsOf: string | null;
};

export type SetupReport = {
  setup: "A" | "B";
  status: "actionable" | "developing" | "absent";
  satisfied: string[];
  missing: string[];
  failed: string[];
  predicates: SetupPredicate[];
  nextTrigger: string | null;
  triggerDistance: number | null;
  reference: number | null;
  zone: { low: number; high: number } | null;
  stop: number | null;
  invalidation: string | null;
};

export type AnalysisNarrative = {
  market_structure: string;
  why_incomplete: string;
  closest_setup: "A" | "B" | "none";
  evidence_for_continuation: string[];
  evidence_against_continuation: string[];
  positioning: string;
  next_deterministic_event: string;
  unknowns: string[];
  source: "deterministic" | "codex";
};

export type AssessmentBinding = {
  scopeId: string;
  snapshotId: string;
};

export type LabAssessment = {
  schemaVersion: string;
  analysisId: string;
  scopeId: string | null;
  snapshotId: string | null;
  analysisState: AnalysisState;
  headline: string;
  side: Side | null;
  identity: AssessmentIdentity;
  facts: MeasuredFact[];
  regime: string;
  btcRegime: string;
  relReturn7d: number | null;
  relReturn20d: number | null;
  atr4h: number | null;
  volumeRatio4h: number | null;
  volumeState: string;
  funding: number | null;
  fundingState: string;
  openInterest: number | null;
  oiState: string;
  relativePerformance: string;
  latestClose: number | null;
  closestSetup: "A" | "B" | null;
  closestTie: boolean;
  waitingFor: string | null;
  structure: string;
  invalidation: string | null;
  ambiguity: boolean;
  dataFailure: string | null;
  revalidation: string;
  separateGates: string;
  setupA: SetupReport;
  setupB: SetupReport;
  narrative: AnalysisNarrative;
};

const SETUP_A_GATES = ["confirmed_swing", "unbreached_base", "base_length", "breakout_close", "breakout_volume", "extension", "open_interest", "structural_room", "positive_prices"] as const;
const SETUP_B_GATES = ["confirmed_swing", "pullback_window", "trigger_close", "inside_zone", "pullback_volume", "structural_room", "positive_prices"] as const;

type Zone = { low: number; high: number };

function num(value: number): string {
  if (!Number.isFinite(value)) return "unknown";
  if (Number.isInteger(value)) return String(value);
  return value.toFixed(8).replace(/0+$/, "").replace(/\.$/, "");
}

function signed(value: number | null): string {
  if (value === null) return "unknown";
  const word = value > 0 ? "positive" : value < 0 ? "negative" : "flat";
  return `${word} (${num(value)})`;
}

function volumeState(ratio: number | null): string {
  if (ratio === null) return "unknown";
  if (ratio >= 1.3) return `${num(ratio)} times the prior average, at or above 1.3`;
  return `${num(ratio)} times the prior average, below 1.3`;
}

function oiState(openInterest: number | null, stalled: boolean | null): string {
  if (stalled === true) return openInterest === null ? "known stalled" : `known stalled at ${num(openInterest)}`;
  if (openInterest === null) return "unknown";
  if (stalled === false) return `${num(openInterest)}, not stalled`;
  return `${num(openInterest)}, stall unknown`;
}

function gate(id: string, result: PredicateResult, detail: string): SetupPredicate {
  return { id, result, detail };
}

function fillGates(ids: readonly string[], known: SetupPredicate[], fallback: PredicateResult, detail: string): SetupPredicate[] {
  const byId = new Map(known.map((item) => [item.id, item]));
  return ids.map((id) => byId.get(id) ?? gate(id, fallback, detail));
}

function emptyReport(setup: "A" | "B", failed: string[], predicates: SetupPredicate[]): SetupReport {
  return {
    setup,
    status: "absent",
    satisfied: [],
    missing: [],
    failed,
    predicates,
    nextTrigger: null,
    triggerDistance: null,
    reference: null,
    zone: null,
    stop: null,
    invalidation: null,
  };
}

function located(input: {
  setup: "A" | "B";
  status: SetupReport["status"];
  satisfied: string[];
  missing: string[];
  failed: string[];
  nextTrigger: string | null;
  triggerDistance: number | null;
  reference: number;
  zone: Zone;
  stop: number | null;
  predicates: SetupPredicate[];
}): SetupReport {
  const offset = input.stop !== null && input.stop > 0
    ? `The measured zone extreme offset by 0.25 ATR is ${num(input.stop)}.`
    : "A structure offset cannot be calculated from the zone.";
  const invalidation = `Candidate invalidation, not a trade stop. A completed close through the zone from ${num(input.zone.low)} to ${num(input.zone.high)} removes this candidate. ${offset} That level is not an order.`;
  return { ...input, invalidation };
}

function inspectA(side: Side, candles: LabCandle[], atr: number, snapshot: LabLevelSnapshot, swings: Swing[]): SetupReport {
  const kind = side === "LONG" ? "high" : "low";
  const buffer = 0.1 * atr;
  const candidates = swings.filter((swing) => swing.kind === kind).sort((a, b) => b.index - a.index);
  if (!candidates.length) {
    const reason = side === "LONG" ? "no confirmed swing high" : "no confirmed swing low";
    return emptyReport("A", [reason], fillGates(SETUP_A_GATES, [gate("confirmed_swing", "FAIL", reason)], "NOT_APPLICABLE", reason));
  }
  let holding: Swing | null = null;
  let base: LabCandle[] = [];
  for (const swing of candidates) {
    const bars = candles.slice(swing.index + 1, -1);
    if (!bars.length) continue;
    const breached = side === "LONG"
      ? bars.some((bar) => bar.high > swing.price + buffer)
      : bars.some((bar) => bar.low < swing.price - buffer);
    if (breached) continue;
    holding = swing;
    base = bars;
    break;
  }
  if (!holding) {
    return emptyReport("A", ["no breakout retest"], fillGates(SETUP_A_GATES, [
      gate("confirmed_swing", "PASS", `confirmed swing ${kind} exists`),
      gate("unbreached_base", "FAIL", "no breakout retest"),
    ], "NOT_APPLICABLE", "no unbreached base, so later Setup A gates do not apply"));
  }
  const level = holding.price;
  const zone = side === "LONG"
    ? { low: Math.min(...base.map((bar) => bar.low)), high: level }
    : { low: level, high: Math.max(...base.map((bar) => bar.high)) };
  if (zone.low > zone.high) {
    return emptyReport("A", ["no breakout retest"], fillGates(SETUP_A_GATES, [
      gate("confirmed_swing", "PASS", `confirmed swing ${kind} at ${num(level)}`),
      gate("unbreached_base", "FAIL", "zone is not ordered"),
    ], "NOT_APPLICABLE", "the zone is not ordered"));
  }
  const entry = side === "LONG" ? level + buffer : level - buffer;
  const stop = side === "LONG" ? zone.low - 0.25 * atr : zone.high + 0.25 * atr;
  const satisfied = [`confirmed swing ${kind} at ${num(level)}`, `unbreached base of ${base.length} bars`];
  const failed: string[] = [];
  if (!(entry > 0) || !(stop > 0)) failed.push("stop or entry is not positive");
  if (snapshot.mark !== null) {
    const extended = side === "LONG" ? snapshot.mark > level + 1.5 * atr : snapshot.mark < level - 1.5 * atr;
    if (extended) failed.push("price is already extended beyond 1.5 ATR");
    else satisfied.push("price is not extended beyond 1.5 ATR");
  }
  if (snapshot.oiStalled === true) failed.push("known crowded or stalled breakout");
  else if (snapshot.oiStalled === false) satisfied.push("open interest is not stalled");
  if (!failed.length) {
    const target = opposingTarget(side, entry, stop, swings);
    if ("predicate" in target) failed.push(target.predicate);
    else satisfied.push("nearest opposing swing clears 3R");
  }
  const predicates = setupAPredicates({ side, kind, level, baseLength: base.length, snapshot, satisfied, failed, candles, buffer });
  if (failed.length) {
    return located({ setup: "A", status: "absent", satisfied, missing: [], failed, predicates, nextTrigger: null, triggerDistance: null, reference: level, zone, stop });
  }
  const missing: string[] = [];
  let nextTrigger: string | null = null;
  let triggerDistance: number | null = null;
  const last = candles[candles.length - 1];
  const through = side === "LONG" ? last.close >= level + buffer : last.close <= level - buffer;
  const breakoutPrice = side === "LONG" ? level + buffer : level - buffer;
  if (base.length < 6) {
    missing.push("base is shorter than 6 bars");
    const band = side === "LONG" ? level + buffer : level - buffer;
    nextTrigger = side === "LONG"
      ? `6 completed 4H bars holding at or below ${num(band)}`
      : `6 completed 4H bars holding at or above ${num(band)}`;
  } else satisfied.push(`base of ${base.length} bars is at least 6`);
  if (!through) {
    missing.push(side === "LONG" ? "4H close is not through the breakout" : "4H close is not through the breakdown");
    if (!nextTrigger) {
      nextTrigger = side === "LONG" ? `4H close at or above ${num(breakoutPrice)}` : `4H close at or below ${num(breakoutPrice)}`;
      triggerDistance = Math.abs(breakoutPrice - last.close);
    }
  } else satisfied.push(`4H close is through ${num(breakoutPrice)}`);
  if (snapshot.volumeRatio4h === null) {
    missing.push("4H volume ratio is unknown");
    if (!nextTrigger) nextTrigger = "a known 4H volume ratio of at least 1.3 times the prior average";
  } else if (snapshot.volumeRatio4h < 1.3) {
    missing.push("breakout volume is below 1.3 times the prior average");
    if (!nextTrigger) nextTrigger = "breakout volume of at least 1.3 times the prior average";
  } else satisfied.push("breakout volume is at least 1.3 times the prior average");
  const open = setupAPredicates({ side, kind, level, baseLength: base.length, snapshot, satisfied, failed, candles, buffer });
  if (missing.length) {
    return located({ setup: "A", status: "developing", satisfied, missing, failed: [], predicates: open, nextTrigger, triggerDistance, reference: level, zone, stop });
  }
  return located({ setup: "A", status: "actionable", satisfied, missing: [], failed: [], predicates: open, nextTrigger: null, triggerDistance: null, reference: level, zone, stop });
}

function setupAPredicates(input: {
  side: Side;
  kind: string;
  level: number;
  baseLength: number;
  snapshot: LabLevelSnapshot;
  satisfied: string[];
  failed: string[];
  candles: LabCandle[];
  buffer: number;
}): SetupPredicate[] {
  const known: SetupPredicate[] = [
    gate("confirmed_swing", "PASS", `confirmed swing ${input.kind} at ${num(input.level)}`),
    gate("unbreached_base", "PASS", `unbreached base of ${input.baseLength} bars`),
  ];
  const failed = (fragment: string) => input.failed.find((item) => item.includes(fragment)) ?? null;
  const passed = (fragment: string) => input.satisfied.some((item) => item.includes(fragment));
  if (input.baseLength < 6) known.push(gate("base_length", "UNKNOWN", "base is shorter than 6 bars. Still open, and not a pass."));
  else known.push(gate("base_length", "PASS", `base of ${input.baseLength} bars is at least 6`));
  const last = input.candles[input.candles.length - 1];
  const through = input.side === "LONG" ? last.close >= input.level + input.buffer : last.close <= input.level - input.buffer;
  known.push(through
    ? gate("breakout_close", "PASS", `4H close is through ${num(input.side === "LONG" ? input.level + input.buffer : input.level - input.buffer)}`)
    : gate("breakout_close", "UNKNOWN", input.side === "LONG" ? "4H close is not through the breakout. Still open, and not a pass." : "4H close is not through the breakdown. Still open, and not a pass."));
  if (input.snapshot.volumeRatio4h === null) known.push(gate("breakout_volume", "UNKNOWN", "4H volume ratio is unknown. Missing volume is not a pass."));
  else if (input.snapshot.volumeRatio4h < 1.3) known.push(gate("breakout_volume", "UNKNOWN", "breakout volume is below 1.3 times the prior average. Still open, and not a pass."));
  else known.push(gate("breakout_volume", "PASS", "breakout volume is at least 1.3 times the prior average"));
  const extended = failed("extended beyond 1.5 ATR");
  if (extended) known.push(gate("extension", "FAIL", extended));
  else if (passed("not extended beyond 1.5 ATR")) known.push(gate("extension", "PASS", "price is not extended beyond 1.5 ATR"));
  else known.push(gate("extension", "UNKNOWN", "mark is missing, so extension was neither failed nor confirmed"));
  const stalled = failed("stalled");
  if (stalled) known.push(gate("open_interest", "FAIL", stalled));
  else if (input.snapshot.oiStalled === false) known.push(gate("open_interest", "PASS", "open interest is not stalled"));
  else known.push(gate("open_interest", "UNKNOWN", "open interest stall is unknown. Missing open interest is not neutral and is not a pass."));
  const room = failed("3R") ?? failed("opposing swing");
  if (room) known.push(gate("structural_room", "FAIL", room));
  else if (passed("clears 3R")) known.push(gate("structural_room", "PASS", "nearest opposing swing clears 3R"));
  else known.push(gate("structural_room", "UNKNOWN", NOT_A_PASS));
  const prices = failed("not positive");
  if (prices) known.push(gate("positive_prices", "FAIL", prices));
  else if (!input.failed.length) known.push(gate("positive_prices", "PASS", "entry and stop are positive"));
  else known.push(gate("positive_prices", "UNKNOWN", NOT_A_PASS));
  return fillGates(SETUP_A_GATES, known, "UNKNOWN", NOT_A_PASS);
}

function inspectB(side: Side, candles: LabCandle[], atr: number, swings: Swing[]): SetupReport {
  const kind = side === "LONG" ? "low" : "high";
  const swing = swings.filter((item) => item.kind === kind).sort((a, b) => b.index - a.index)[0];
  if (!swing) {
    const reason = side === "LONG" ? "no confirmed swing low" : "no confirmed swing high";
    return emptyReport("B", [reason], fillGates(SETUP_B_GATES, [gate("confirmed_swing", "FAIL", reason)], "NOT_APPLICABLE", reason));
  }
  const barsAfter = candles.length - 1 - swing.index;
  const zone = { low: candles[swing.index].low, high: candles[swing.index].high };
  const satisfied = [`confirmed swing ${kind} at ${num(swing.price)}`];
  if (barsAfter > 8) {
    return located({
      setup: "B", status: "absent", satisfied, missing: [], failed: ["setup B pullback must be 2 to 8 bars"],
      predicates: fillGates(SETUP_B_GATES, [
        gate("confirmed_swing", "PASS", `confirmed swing ${kind} at ${num(swing.price)}`),
        gate("pullback_window", "FAIL", "setup B pullback must be 2 to 8 bars"),
      ], "NOT_APPLICABLE", "the pullback window is already closed"),
      nextTrigger: null, triggerDistance: null, reference: swing.price, zone, stop: null,
    });
  }
  if (barsAfter >= 2) satisfied.push(`pullback is ${barsAfter} bars`);
  const last = candles[candles.length - 1];
  const previous = candles[candles.length - 2];
  const stop = side === "LONG" ? zone.low - 0.25 * atr : zone.high + 0.25 * atr;
  const broke = side === "LONG" ? last.close > previous.high : last.close < previous.low;
  const inside = zone.low <= last.close && last.close <= zone.high;
  const missing: string[] = [];
  const failed: string[] = [];
  if (barsAfter < 2) missing.push("pullback is shorter than 2 bars");
  if (!broke) missing.push(side === "LONG" ? "4H close did not break the previous bar high" : "4H close did not break the previous bar low");
  else satisfied.push(side === "LONG" ? "4H close broke the previous bar high" : "4H close broke the previous bar low");
  if (!inside) missing.push("entry is outside the planned zone");
  else satisfied.push("close is inside the swing zone");
  if (barsAfter >= 2 && broke && inside) {
    const pullback = candles.slice(-barsAfter);
    const impulse = candles.slice(-(barsAfter * 2), -barsAfter);
    if (impulse.length) {
      const pullbackVolume = pullback.reduce((sum, bar) => sum + bar.volume, 0) / pullback.length;
      const impulseVolume = impulse.reduce((sum, bar) => sum + bar.volume, 0) / impulse.length;
      if (impulseVolume && pullbackVolume >= impulseVolume) missing.push("pullback volume is not below the impulse");
      else satisfied.push("pullback volume is below the impulse");
    }
    if (!(last.close > 0) || !(stop > 0)) failed.push("stop or entry is not positive");
    else {
      const target = opposingTarget(side, last.close, stop, swings);
      if ("predicate" in target) failed.push(target.predicate);
      else satisfied.push("nearest opposing swing clears 3R");
    }
  }
  const windowOpen = barsAfter < 8;
  const predicates = setupBPredicates({ side, kind, swing, barsAfter, broke, inside, satisfied, failed, missing, volumeKnown: barsAfter >= 2 && broke && inside, windowOpen });
  if (failed.length || (missing.length && !windowOpen)) {
    const reasons = failed.length ? failed : missing;
    return located({
      setup: "B", status: "absent", satisfied, missing: [], failed: reasons, predicates,
      nextTrigger: null, triggerDistance: null, reference: swing.price, zone, stop,
    });
  }
  if (!missing.length) {
    return located({ setup: "B", status: "actionable", satisfied, missing: [], failed: [], predicates, nextTrigger: null, triggerDistance: null, reference: swing.price, zone, stop });
  }
  let nextTrigger = barsAfter < 2 ? "pullback reaches 2 to 8 completed bars" : side === "LONG" ? `4H close above ${num(previous.high)}` : `4H close below ${num(previous.low)}`;
  let triggerDistance = barsAfter < 2 ? null : side === "LONG" ? Math.max(0, previous.high - last.close) : Math.max(0, last.close - previous.low);
  if (barsAfter >= 2 && !inside) {
    nextTrigger = `${nextTrigger} and inside ${num(zone.low)} to ${num(zone.high)}`;
    const outside = last.close < zone.low ? zone.low - last.close : last.close > zone.high ? last.close - zone.high : 0;
    triggerDistance = Math.max(triggerDistance ?? 0, outside);
  }
  if (barsAfter >= 2 && broke && inside && missing.includes("pullback volume is not below the impulse")) {
    nextTrigger = "pullback volume below the impulse";
    triggerDistance = null;
  }
  return located({ setup: "B", status: "developing", satisfied, missing, failed: [], predicates, nextTrigger, triggerDistance, reference: swing.price, zone, stop });
}

function setupBPredicates(input: {
  side: Side;
  kind: string;
  swing: Swing;
  barsAfter: number;
  broke: boolean;
  inside: boolean;
  satisfied: string[];
  failed: string[];
  missing: string[];
  volumeKnown: boolean;
  windowOpen: boolean;
}): SetupPredicate[] {
  const known: SetupPredicate[] = [
    gate("confirmed_swing", "PASS", `confirmed swing ${input.kind} at ${num(input.swing.price)}`),
  ];
  if (input.barsAfter < 2) known.push(gate("pullback_window", "UNKNOWN", "pullback is shorter than 2 bars. Still open, and not a pass."));
  else if (input.barsAfter > 8) known.push(gate("pullback_window", "FAIL", "setup B pullback must be 2 to 8 bars"));
  else known.push(gate("pullback_window", "PASS", `pullback is ${input.barsAfter} bars`));
  const closeDetail = input.side === "LONG" ? "4H close did not break the previous bar high" : "4H close did not break the previous bar low";
  if (input.broke) known.push(gate("trigger_close", "PASS", input.side === "LONG" ? "4H close broke the previous bar high" : "4H close broke the previous bar low"));
  else if (input.windowOpen) known.push(gate("trigger_close", "UNKNOWN", `${closeDetail}. A later completed bar can still print it. This is not a pass.`));
  else known.push(gate("trigger_close", "FAIL", closeDetail));
  if (input.inside) known.push(gate("inside_zone", "PASS", "close is inside the swing zone"));
  else if (input.windowOpen) known.push(gate("inside_zone", "UNKNOWN", "entry is outside the planned zone. A later completed bar can still enter it. This is not a pass."));
  else known.push(gate("inside_zone", "FAIL", "entry is outside the planned zone"));
  const volumeMiss = input.missing.includes("pullback volume is not below the impulse") || input.failed.includes("pullback volume is not below the impulse");
  if (!input.volumeKnown) known.push(gate("pullback_volume", "UNKNOWN", "Pullback volume was not compared because the trigger close and zone are not both met. This is not a pass."));
  else if (volumeMiss && input.windowOpen) known.push(gate("pullback_volume", "UNKNOWN", "pullback volume is not below the impulse. A later completed bar can still change it. This is not a pass."));
  else if (volumeMiss) known.push(gate("pullback_volume", "FAIL", "pullback volume is not below the impulse"));
  else if (input.satisfied.some((item) => item.includes("pullback volume is below"))) known.push(gate("pullback_volume", "PASS", "pullback volume is below the impulse"));
  else known.push(gate("pullback_volume", "UNKNOWN", NOT_A_PASS));
  const room = input.failed.find((item) => item.includes("3R") || item.includes("opposing swing")) ?? null;
  if (room) known.push(gate("structural_room", "FAIL", room));
  else if (input.satisfied.some((item) => item.includes("clears 3R"))) known.push(gate("structural_room", "PASS", "nearest opposing swing clears 3R"));
  else known.push(gate("structural_room", "UNKNOWN", NOT_A_PASS));
  const prices = input.failed.find((item) => item.includes("not positive")) ?? null;
  if (prices) known.push(gate("positive_prices", "FAIL", prices));
  else if (input.volumeKnown && !input.failed.length) known.push(gate("positive_prices", "PASS", "entry and stop are positive"));
  else known.push(gate("positive_prices", "UNKNOWN", NOT_A_PASS));
  return fillGates(SETUP_B_GATES, known, "UNKNOWN", NOT_A_PASS);
}

function downgradeUnknownVolume(report: SetupReport): SetupReport {
  if (report.status !== "actionable") return report;
  const volumeId = report.setup === "A" ? "breakout_volume" : "pullback_volume";
  return {
    ...report,
    status: "developing",
    missing: ["4H volume ratio is unknown"],
    nextTrigger: "a known 4H volume ratio",
    triggerDistance: null,
    predicates: report.predicates.map((item) => item.id === volumeId ? gate(volumeId, "UNKNOWN", "4H volume ratio is unknown. Missing volume is not a pass.") : item),
  };
}

function swingSummary(swings: Swing[]): string {
  if (!swings.length) return "No confirmed 4H swing.";
  const highs = swings.filter((swing) => swing.kind === "high");
  const lows = swings.filter((swing) => swing.kind === "low");
  const lastHigh = highs.sort((a, b) => b.index - a.index)[0];
  const lastLow = lows.sort((a, b) => b.index - a.index)[0];
  const parts = [];
  if (lastHigh) parts.push(`swing high ${num(lastHigh.price)}`);
  if (lastLow) parts.push(`swing low ${num(lastLow.price)}`);
  return parts.length ? `Measured structure: ${parts.join(", ")}.` : "No confirmed 4H swing.";
}

function structureText(side: Side | null, setupA: SetupReport, setupB: SetupReport, swings: Swing[], ambiguity: boolean): string {
  if (ambiguity && setupA.zone && setupB.zone) {
    return `Setup A and Setup B both match. Reference ${num(setupA.reference ?? 0)} and ${num(setupB.reference ?? 0)}. The Lab does not choose between them.`;
  }
  const chosen = [setupA, setupB].find((report) => report.status === "developing" && report.zone)
    ?? [setupA, setupB].find((report) => report.zone);
  if (chosen?.zone && side) {
    const name = side === "LONG" ? "Long" : "Short";
    return `${name} setup ${chosen.setup} reference ${num(chosen.reference ?? 0)}, zone ${num(chosen.zone.low)} to ${num(chosen.zone.high)}.`;
  }
  return swingSummary(swings);
}

function narrativeFor(input: {
  state: AnalysisState;
  side: Side | null;
  regime: string;
  btcRegime: string;
  relativePerformance: string;
  atr: string;
  closest: "A" | "B" | null;
  waitingFor: string | null;
  structure: string;
  ambiguity: boolean;
  setupA: SetupReport;
  setupB: SetupReport;
  positioning: string;
  unknowns: string[];
}): AnalysisNarrative {
  const closest = input.closest ?? "none";
  const next = input.waitingFor ?? "none";
  let why = `${openGates(input.setupA, "A")} ${openGates(input.setupB, "B")}`.trim() || "No qualifying 1000x setup. No action required.";
  if (input.state === "DEVELOPING" && input.closest) why = `Setup ${input.closest} has no legal entry yet. Waiting for: ${next}. ${openGates(input.setupA, "A")} ${openGates(input.setupB, "B")}`.trim();
  if (input.state === "DEVELOPING" && !input.closest) why = `No trade yet. The live setups are tied, so neither is chosen. Waiting for: ${next}.`;
  if (input.ambiguity) why = "Setup A and Setup B both match. The Lab does not choose between them, and neither becomes a plan.";
  if (input.state === "INSUFFICIENT") why = `${input.structure} This is missing or unusable evidence. It is not a NO_SETUP market conclusion.`;
  if (input.state === "ACTIONABLE" && input.closest) why = `Setup ${input.closest} meets the deterministic trigger. ${openGates(input.setupA, "A")} ${openGates(input.setupB, "B")} ${SEPARATE_GATES_TEXT} ${REVALIDATION_TEXT}`.trim();
  const focus = input.closest === "A" ? input.setupA : input.closest === "B" ? input.setupB : null;
  return {
    market_structure: `${input.structure} Daily regime is ${input.regime}. Bitcoin regime is ${input.btcRegime}. Relative performance is ${input.relativePerformance}. ATR is ${input.atr}.`,
    why_incomplete: why,
    closest_setup: closest,
    evidence_for_continuation: focus?.satisfied ?? [],
    evidence_against_continuation: [
      ...input.setupA.failed.map((item) => `Setup A: ${item}`),
      ...input.setupA.missing.map((item) => `Setup A: ${item}`),
      ...input.setupB.failed.map((item) => `Setup B: ${item}`),
      ...input.setupB.missing.map((item) => `Setup B: ${item}`),
    ],
    positioning: input.positioning,
    next_deterministic_event: next,
    unknowns: input.unknowns,
    source: "deterministic",
  };
}

function openGates(report: SetupReport, name: "A" | "B"): string {
  const unknown = report.predicates.filter((item) => item.result === "UNKNOWN").map((item) => item.detail);
  const parts = [];
  if (report.satisfied.length) parts.push(`Setup ${name} already true: ${report.satisfied.join("; ")}.`);
  if (report.missing.length) parts.push(`Setup ${name} still missing: ${report.missing.join("; ")}.`);
  if (report.failed.length) parts.push(`Setup ${name} failed: ${report.failed.join("; ")}.`);
  if (unknown.length) parts.push(`Setup ${name} not established: ${unknown.join("; ")}.`);
  return parts.join(" ");
}

function headline(state: AnalysisState, setup: "A" | "B" | null, waitingFor: string | null, insufficient: string | null, tie = false): string {
  if (state === "INSUFFICIENT") return insufficient ?? "Market data is insufficient.";
  if (state === "ACTIONABLE" && setup) return `Valid Setup ${setup} detected.`;
  if (state === "DEVELOPING" && tie && waitingFor) return `No trade yet. Closest setups are tied. Waiting for: ${waitingFor}.`;
  if (state === "DEVELOPING" && setup && waitingFor) return `No trade yet. Closest setup: ${setup}. Waiting for: ${waitingFor}.`;
  return "No qualifying 1000x setup. No action required.";
}

export function closerSetup(reports: SetupReport[]): { setup: "A" | "B" | null; tie: boolean } {
  const live = reports.filter((report) => report.status === "developing" && report.nextTrigger);
  if (live.length === 0) return { setup: null, tie: false };
  if (live.length === 1) return { setup: live[0].setup, tie: false };
  const ranked = [...live].sort((left, right) => left.missing.length - right.missing.length || (left.triggerDistance ?? Number.POSITIVE_INFINITY) - (right.triggerDistance ?? Number.POSITIVE_INFINITY));
  const [best, next] = ranked;
  if (best.missing.length === next.missing.length && (best.triggerDistance ?? null) === (next.triggerDistance ?? null)) return { setup: null, tie: true };
  return { setup: best.setup, tie: false };
}

function finiteFact(id: string, label: string, value: number | null, unit: string, availability: FactAvailability | null, reason: string | null): MeasuredFact {
  if (availability) return { id, label, value, unit, availability, reason };
  if (value === null) return { id, label, value: null, unit, availability: "missing", reason: `${label} is missing` };
  if (!Number.isFinite(value)) return { id, label, value: null, unit, availability: "invalid", reason: `${label} is not a finite number` };
  return { id, label, value, unit, availability: "available", reason: null };
}

function labelFact(id: string, label: string, value: string): MeasuredFact {
  const missing = value === "UNKNOWN" || value === "unknown";
  return { id, label, value: missing ? null : value, unit: null, availability: missing ? "missing" : "available", reason: missing ? `${label} is missing` : null };
}

function measuredFacts(snapshot: LabLevelSnapshot, candleAvailability: FactAvailability | null, candleReason: string | null): MeasuredFact[] {
  const atr = finiteFact("atr4h", "ATR", snapshot.atr4h, "price", candleAvailability, candleReason);
  const volume = finiteFact("volumeRatio4h", "4H volume ratio", snapshot.volumeRatio4h, "multiple of the prior 20 completed 4H bars", candleAvailability, candleReason);
  return [
    labelFact("dailyRegime", "Daily regime", snapshot.regime),
    labelFact("btcRegime", "Bitcoin regime", snapshot.btcRegime),
    finiteFact("relReturn7d", "7-day relative return", snapshot.relReturn7d, "fraction", null, null),
    finiteFact("relReturn20d", "20-day relative return", snapshot.relReturn20d, "fraction", null, null),
    atr,
    volume,
    finiteFact("funding", "Funding", snapshot.funding, "venue funding rate", null, null),
    finiteFact("openInterest", "Open interest", snapshot.openInterest, "contracts", null, null),
    {
      id: "oiStall",
      label: "Open-interest stall",
      value: snapshot.oiStalled === null ? null : snapshot.oiStalled ? "stalled" : "not stalled",
      unit: null,
      availability: snapshot.oiStalled === null ? "missing" : "available",
      reason: snapshot.oiStalled === null ? "open interest stall is unknown" : null,
    },
    finiteFact("mark", "Mark", snapshot.mark, "price", null, null),
  ];
}

function identityFor(evidence: AssessmentEvidence | null, candles: LabCandle[]): AssessmentIdentity {
  const last = candles.at(-1) ?? null;
  return {
    network: evidence?.network ?? null,
    marketId: evidence?.marketId ?? null,
    dex: evidence?.dex ?? null,
    coin: evidence?.coin ?? null,
    displaySymbol: evidence?.displaySymbol ?? null,
    evidenceAsOf: evidence?.evidenceAsOf ?? null,
    completed4hOpen: last ? new Date(last.timeMs).toISOString() : null,
    completed4hClose: last ? new Date(last.timeMs + FOUR_H_MS).toISOString() : null,
  };
}

function candleAvailability(error: string | null): FactAvailability | null {
  if (!error) return null;
  if (error.includes("stale")) return "stale";
  if (error.includes("nonfinite") || error.includes("future") || error.includes("not strictly ordered") || error.includes("interval boundary")) return "invalid";
  return "missing";
}

function dataGap(predicate: string): boolean {
  return predicate === "regime UNKNOWN" || predicate === "relative return UNKNOWN";
}

function acceptedReport(proposal: LabLevelProposal, snapshot: LabLevelSnapshot): SetupReport {
  const side = proposal.side;
  const reference = proposal.reference_level;
  const zone = proposal.support_zone;
  const stop = proposal.structural_stop;
  const entry = proposal.entry_rungs[0]?.price ?? reference;
  if (proposal.setup === "A") {
    const bars = proposal.consolidation_bars ?? 0;
    const kind = side === "LONG" ? "high" : "low";
    const satisfied = [
      `confirmed swing ${kind} at ${num(reference)}`,
      `unbreached base of ${bars} bars`,
      `base of ${bars} bars is at least 6`,
      `4H close is through ${num(entry)}`,
      "breakout volume is at least 1.3 times the prior average",
      "nearest opposing swing clears 3R",
    ];
    if (snapshot.mark !== null) satisfied.push("price is not extended beyond 1.5 ATR");
    if (snapshot.oiStalled === false) satisfied.push("open interest is not stalled");
    const predicates = [
      gate("confirmed_swing", "PASS", `confirmed swing ${kind} at ${num(reference)}`),
      gate("unbreached_base", "PASS", `unbreached base of ${bars} bars`),
      gate("base_length", "PASS", `base of ${bars} bars is at least 6`),
      gate("breakout_close", "PASS", `4H close is through ${num(entry)}`),
      gate("breakout_volume", "PASS", "breakout volume is at least 1.3 times the prior average"),
      snapshot.mark === null
        ? gate("extension", "UNKNOWN", "mark is missing, so extension was neither failed nor confirmed")
        : gate("extension", "PASS", "price is not extended beyond 1.5 ATR"),
      snapshot.oiStalled === false
        ? gate("open_interest", "PASS", "open interest is not stalled")
        : gate("open_interest", "UNKNOWN", "open interest stall is unknown. Missing open interest is not neutral and is not a pass."),
      gate("structural_room", "PASS", "nearest opposing swing clears 3R"),
      gate("positive_prices", "PASS", "entry and stop are positive"),
    ];
    return located({
      setup: "A", status: "actionable", satisfied, missing: [], failed: [], predicates: fillGates(SETUP_A_GATES, predicates, "UNKNOWN", NOT_A_PASS),
      nextTrigger: null, triggerDistance: null, reference, zone, stop,
    });
  }
  const bars = proposal.pullback_bars ?? 0;
  const kind = side === "LONG" ? "low" : "high";
  const satisfied = [
    `confirmed swing ${kind} at ${num(reference)}`,
    `pullback is ${bars} bars`,
    side === "LONG" ? "4H close broke the previous bar high" : "4H close broke the previous bar low",
    "close is inside the swing zone",
    "pullback volume is below the impulse",
    "nearest opposing swing clears 3R",
  ];
  const predicates = [
    gate("confirmed_swing", "PASS", `confirmed swing ${kind} at ${num(reference)}`),
    gate("pullback_window", "PASS", `pullback is ${bars} bars`),
    gate("trigger_close", "PASS", side === "LONG" ? "4H close broke the previous bar high" : "4H close broke the previous bar low"),
    gate("inside_zone", "PASS", "close is inside the swing zone"),
    gate("pullback_volume", "PASS", "pullback volume is below the impulse"),
    gate("structural_room", "PASS", "nearest opposing swing clears 3R"),
    gate("positive_prices", "PASS", "entry and stop are positive"),
  ];
  return located({
    setup: "B", status: "actionable", satisfied, missing: [], failed: [], predicates: fillGates(SETUP_B_GATES, predicates, "UNKNOWN", NOT_A_PASS),
    nextTrigger: null, triggerDistance: null, reference, zone, stop,
  });
}

function seal(assessment: Omit<LabAssessment, "analysisId" | "schemaVersion" | "revalidation" | "separateGates" | "scopeId" | "snapshotId"> & { dataFailure: string | null }, binding: AssessmentBinding | null): LabAssessment {
  const body = {
    ...assessment,
    scopeId: binding?.scopeId ?? null,
    snapshotId: binding?.snapshotId ?? null,
    schemaVersion: ASSESSMENT_SCHEMA_VERSION,
    revalidation: REVALIDATION_TEXT,
    separateGates: SEPARATE_GATES_TEXT,
  };
  const { narrative, ...frozen } = body;
  return { ...body, analysisId: sha256Canonical({ ...frozen, narrative: { ...narrative, source: "deterministic" } }) };
}

export function assessLabMarket(snapshot: LabLevelSnapshot, now: Date, evidence: AssessmentEvidence | null = null, binding: AssessmentBinding | null = null): LabAssessment {
  const regime = snapshot.regime;
  const btcRegime = snapshot.btcRegime;
  const relativePerformance = `7-day ${signed(snapshot.relReturn7d)}, 20-day ${signed(snapshot.relReturn20d)}`;
  const atrText = snapshot.atr4h === null ? "unknown" : num(snapshot.atr4h);
  const fundingState = snapshot.funding === null ? "unknown" : num(snapshot.funding);
  const positioning = snapshot.funding === null || snapshot.openInterest === null
    ? "Positioning is unknown."
    : `Funding is ${num(snapshot.funding)}. Open interest is ${oiState(snapshot.openInterest, snapshot.oiStalled)}.`;
  const unknowns = [
    snapshot.funding === null ? "funding" : null,
    snapshot.openInterest === null ? "open interest" : null,
    snapshot.volumeRatio4h === null ? "volume ratio" : null,
    snapshot.relReturn7d === null || snapshot.relReturn20d === null ? "relative return" : null,
    snapshot.oiStalled === null ? "open-interest stall" : null,
  ].filter((item): item is string => item !== null);
  const base = {
    regime,
    btcRegime,
    relReturn7d: snapshot.relReturn7d,
    relReturn20d: snapshot.relReturn20d,
    atr4h: snapshot.atr4h,
    volumeRatio4h: snapshot.volumeRatio4h,
    volumeState: volumeState(snapshot.volumeRatio4h),
    funding: snapshot.funding,
    fundingState,
    openInterest: snapshot.openInterest,
    oiState: oiState(snapshot.openInterest, snapshot.oiStalled),
    relativePerformance,
  };
  const window = validateCandleWindow(snapshot.candles4h, FOUR_H_MS, now.getTime(), 1);
  const latestClose = window.candles.at(-1)?.close ?? null;
  if (window.error || !window.candles.length || snapshot.atr4h === null || !(snapshot.atr4h > 0)) {
    const reason = window.error || !window.candles.length ? (window.error ?? "candle window is incomplete") : "ATR UNKNOWN";
    const availability = window.error ? candleAvailability(window.error) : snapshot.atr4h === null || !(snapshot.atr4h > 0) ? "missing" as const : "missing" as const;
    const predicates = fillGates(SETUP_A_GATES, [], "NOT_APPLICABLE", reason);
    const setupA = emptyReport("A", [], predicates);
    const setupB = emptyReport("B", [], fillGates(SETUP_B_GATES, [], "NOT_APPLICABLE", reason));
    const structure = `${reason} This is missing or unusable evidence. It is not a NO_SETUP market conclusion.`;
    const narrative = narrativeFor({
      state: "INSUFFICIENT", side: null, regime, btcRegime, relativePerformance, atr: atrText, closest: null, waitingFor: null,
      structure, ambiguity: false, setupA, setupB, positioning, unknowns,
    });
    return seal({
      ...base,
      analysisState: "INSUFFICIENT",
      headline: headline("INSUFFICIENT", null, null, reason),
      side: null,
      identity: identityFor(evidence, []),
      facts: measuredFacts(snapshot, availability, reason),
      latestClose: null,
      closestSetup: null,
      closestTie: false,
      waitingFor: null,
      structure,
      invalidation: null,
      ambiguity: false,
      dataFailure: reason,
      setupA,
      setupB,
      narrative,
    }, binding);
  }
  const candles = window.candles;
  const swings = swingsOf(candles);
  const side = direction(snapshot);
  const notApplicable = (predicate: string) => fillGates(SETUP_A_GATES, [], "NOT_APPLICABLE", predicate);
  let setupA = emptyReport("A", [], notApplicable("not evaluated"));
  let setupB = emptyReport("B", [], fillGates(SETUP_B_GATES, [], "NOT_APPLICABLE", "not evaluated"));
  if (typeof side !== "string" && dataGap(side.predicate)) {
    const structure = `${side.predicate} This is missing evidence. It is not a NO_SETUP market conclusion.`;
    const blockedA = emptyReport("A", [], notApplicable(side.predicate));
    const blockedB = emptyReport("B", [], fillGates(SETUP_B_GATES, [], "NOT_APPLICABLE", side.predicate));
    return seal({
      ...base,
      analysisState: "INSUFFICIENT",
      headline: headline("INSUFFICIENT", null, null, side.predicate),
      side: null,
      identity: identityFor(evidence, candles),
      facts: measuredFacts(snapshot, null, null),
      latestClose,
      closestSetup: null,
      closestTie: false,
      waitingFor: null,
      structure,
      invalidation: null,
      ambiguity: false,
      dataFailure: side.predicate,
      setupA: blockedA,
      setupB: blockedB,
      narrative: narrativeFor({
        state: "INSUFFICIENT", side: null, regime, btcRegime, relativePerformance, atr: atrText, closest: null, waitingFor: null,
        structure, ambiguity: false, setupA: blockedA, setupB: blockedB, positioning, unknowns,
      }),
    }, binding);
  }
  if (typeof side !== "string") {
    setupA = emptyReport("A", [side.predicate], notApplicable(side.predicate));
    setupB = emptyReport("B", [side.predicate], fillGates(SETUP_B_GATES, [], "NOT_APPLICABLE", side.predicate));
  } else if (!swings.length) {
    const reason = "no confirmed 4H swing";
    setupA = emptyReport("A", [reason], fillGates(SETUP_A_GATES, [gate("confirmed_swing", "FAIL", reason)], "NOT_APPLICABLE", reason));
    setupB = emptyReport("B", [reason], fillGates(SETUP_B_GATES, [gate("confirmed_swing", "FAIL", reason)], "NOT_APPLICABLE", reason));
  } else {
    setupA = inspectA(side, candles, snapshot.atr4h, snapshot, swings);
    setupB = inspectB(side, candles, snapshot.atr4h, swings);
    if (snapshot.volumeRatio4h === null) {
      setupA = downgradeUnknownVolume(setupA);
      setupB = downgradeUnknownVolume(setupB);
    }
  }
  const read = readLabLevels(snapshot, now);
  const actionableSetup = read.status === "STRUCTURE" ? read.proposal.setup : null;
  if (read.status === "STRUCTURE") {
    const canonical = acceptedReport(read.proposal, snapshot);
    if (read.proposal.setup === "A") setupA = canonical;
    else setupB = canonical;
  }
  const choice = closerSetup([setupA, setupB]);
  let ambiguity = false;
  let state: AnalysisState = "NO_SETUP";
  let closest: "A" | "B" | null = null;
  let waitingFor: string | null = null;
  let closestTie = false;
  if (actionableSetup) {
    state = "ACTIONABLE";
    closest = actionableSetup;
  } else if (setupA.status === "actionable" && setupB.status === "actionable") {
    ambiguity = true;
  } else if (choice.tie) {
    state = "DEVELOPING";
    closestTie = true;
    waitingFor = [setupA, setupB].filter((report) => report.status === "developing").map((report) => `Setup ${report.setup}: ${report.nextTrigger}`).join("; ");
  } else if (choice.setup) {
    state = "DEVELOPING";
    closest = choice.setup;
    waitingFor = (choice.setup === "A" ? setupA : setupB).nextTrigger;
  }
  const resolvedSide = typeof side === "string" ? side : null;
  const structure = structureText(resolvedSide, setupA, setupB, swings, ambiguity);
  const focus = closest === "A" ? setupA : closest === "B" ? setupB : [setupA, setupB].find((report) => report.invalidation) ?? null;
  const narrative = narrativeFor({
    state, side: resolvedSide, regime, btcRegime, relativePerformance, atr: atrText, closest, waitingFor, structure, ambiguity, setupA, setupB, positioning, unknowns,
  });
  return seal({
    ...base,
    analysisState: state,
    headline: headline(state, closest, waitingFor, null, closestTie),
    side: resolvedSide,
    identity: identityFor(evidence, candles),
    facts: measuredFacts(snapshot, null, null).concat(latestClose === null ? [] : [finiteFact("latestClose", "Latest completed 4H close", latestClose, "price", null, null)]),
    latestClose,
    closestSetup: closest,
    closestTie,
    waitingFor,
    structure,
    invalidation: focus?.invalidation ?? null,
    ambiguity,
    dataFailure: null,
    setupA,
    setupB,
    narrative,
  }, binding);
}

export function narrativeEnvelope(assessment: LabAssessment): Record<string, unknown> {
  const focus = assessment.closestSetup === "A" ? assessment.setupA : assessment.closestSetup === "B" ? assessment.setupB : null;
  return {
    analysisId: assessment.analysisId,
    analysisState: assessment.analysisState,
    side: assessment.side,
    closestSetup: assessment.closestSetup ?? "none",
    closestTie: assessment.closestTie,
    nextTrigger: assessment.waitingFor ?? "none",
    regime: assessment.regime,
    btcRegime: assessment.btcRegime,
    relReturn7d: assessment.relReturn7d,
    relReturn20d: assessment.relReturn20d,
    atr4h: assessment.atr4h,
    volumeRatio4h: assessment.volumeRatio4h,
    funding: assessment.funding,
    openInterest: assessment.openInterest,
    reference: focus?.reference ?? null,
    zoneLow: focus?.zone?.low ?? null,
    zoneHigh: focus?.zone?.high ?? null,
    stop: focus?.stop ?? null,
    failedA: assessment.setupA.failed,
    failedB: assessment.setupB.failed,
    missingA: assessment.setupA.missing,
    missingB: assessment.setupB.missing,
  };
}
