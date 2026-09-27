import { FOUR_H_MS, validateCandleWindow, type LabCandle } from "./indicators";
import { direction, opposingTarget, readLabLevels, swingsOf, type LabLevelSnapshot, type Side, type Swing } from "./levels";

/**
 * Market assessment for Analyze.
 * ACTIONABLE is exactly one setup the level reader accepts. Only that state may become a plan.
 * DEVELOPING means one live A/B candidate still has a trigger a later completed 4H bar can satisfy.
 * A breached base, an exhausted 8-bar pullback, a chase, a known stall, a swing inside 3R,
 * an unaligned regime, or two simultaneous matches are not developing.
 */

export type AnalysisState = "ACTIONABLE" | "DEVELOPING" | "NO_SETUP" | "INSUFFICIENT";

export type SetupReport = {
  setup: "A" | "B";
  status: "actionable" | "developing" | "absent";
  satisfied: string[];
  missing: string[];
  failed: string[];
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

export type LabAssessment = {
  analysisState: AnalysisState;
  headline: string;
  side: Side | null;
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
  closestSetup: "A" | "B" | null;
  waitingFor: string | null;
  structure: string;
  invalidation: string | null;
  ambiguity: boolean;
  setupA: SetupReport;
  setupB: SetupReport;
  narrative: AnalysisNarrative;
};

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

function emptyReport(setup: "A" | "B", failed: string[]): SetupReport {
  return {
    setup,
    status: "absent",
    satisfied: [],
    missing: [],
    failed,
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
}): SetupReport {
  const invalidation = input.stop !== null && input.stop > 0
    ? `Setup ${input.setup} is invalidated at stop ${num(input.stop)}.`
    : `Setup ${input.setup} fails if price accepts through the zone from ${num(input.zone.low)} to ${num(input.zone.high)}.`;
  return { ...input, invalidation };
}

function inspectA(side: Side, candles: LabCandle[], atr: number, snapshot: LabLevelSnapshot, swings: Swing[]): SetupReport {
  const kind = side === "LONG" ? "high" : "low";
  const buffer = 0.1 * atr;
  const candidates = swings.filter((swing) => swing.kind === kind).sort((a, b) => b.index - a.index);
  if (!candidates.length) return emptyReport("A", [side === "LONG" ? "no confirmed swing high" : "no confirmed swing low"]);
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
  if (!holding) return emptyReport("A", ["no breakout retest"]);
  const level = holding.price;
  const zone = side === "LONG"
    ? { low: Math.min(...base.map((bar) => bar.low)), high: level }
    : { low: level, high: Math.max(...base.map((bar) => bar.high)) };
  if (zone.low > zone.high) return emptyReport("A", ["no breakout retest"]);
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
  else satisfied.push(snapshot.oiStalled === false ? "open interest is not stalled" : "open interest stall is unknown");
  if (!failed.length) {
    const target = opposingTarget(side, entry, stop, swings);
    if ("predicate" in target) failed.push(target.predicate);
    else satisfied.push("nearest opposing swing clears 3R");
  }
  if (failed.length) {
    return located({ setup: "A", status: "absent", satisfied, missing: [], failed, nextTrigger: null, triggerDistance: null, reference: level, zone, stop });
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
  } else if (!through) {
    satisfied.push(`base of ${base.length} bars is at least 6`);
    missing.push(side === "LONG" ? "4H close is not through the breakout" : "4H close is not through the breakdown");
    nextTrigger = side === "LONG" ? `4H close at or above ${num(breakoutPrice)}` : `4H close at or below ${num(breakoutPrice)}`;
    triggerDistance = Math.abs(breakoutPrice - last.close);
  } else {
    satisfied.push(`4H close is through ${num(breakoutPrice)}`);
    if (snapshot.volumeRatio4h === null) {
      missing.push("4H volume ratio is unknown");
      nextTrigger = "a known 4H volume ratio of at least 1.3 times the prior average";
    } else if (snapshot.volumeRatio4h < 1.3) {
      missing.push("breakout volume is below 1.3 times the prior average");
      nextTrigger = "breakout volume of at least 1.3 times the prior average";
    } else satisfied.push("breakout volume is at least 1.3 times the prior average");
  }
  if (missing.length) {
    return located({ setup: "A", status: "developing", satisfied, missing, failed: [], nextTrigger, triggerDistance, reference: level, zone, stop });
  }
  return located({ setup: "A", status: "actionable", satisfied, missing: [], failed: [], nextTrigger: null, triggerDistance: null, reference: level, zone, stop });
}

function inspectB(side: Side, candles: LabCandle[], atr: number, swings: Swing[]): SetupReport {
  const kind = side === "LONG" ? "low" : "high";
  const swing = swings.filter((item) => item.kind === kind).sort((a, b) => b.index - a.index)[0];
  if (!swing) return emptyReport("B", [side === "LONG" ? "no confirmed swing low" : "no confirmed swing high"]);
  const barsAfter = candles.length - 1 - swing.index;
  const zone = { low: candles[swing.index].low, high: candles[swing.index].high };
  const satisfied = [`confirmed swing ${kind} at ${num(swing.price)}`];
  if (barsAfter > 8) {
    return located({
      setup: "B", status: "absent", satisfied, missing: [], failed: ["setup B pullback must be 2 to 8 bars"],
      nextTrigger: null, triggerDistance: null, reference: swing.price, zone, stop: null,
    });
  }
  satisfied.push(`pullback is ${barsAfter} bars`);
  const last = candles[candles.length - 1];
  const previous = candles[candles.length - 2];
  const stop = side === "LONG" ? zone.low - 0.25 * atr : zone.high + 0.25 * atr;
  const broke = side === "LONG" ? last.close > previous.high : last.close < previous.low;
  const inside = zone.low <= last.close && last.close <= zone.high;
  const missing: string[] = [];
  const failed: string[] = [];
  if (!broke) missing.push(side === "LONG" ? "4H close did not break the previous bar high" : "4H close did not break the previous bar low");
  else satisfied.push(side === "LONG" ? "4H close broke the previous bar high" : "4H close broke the previous bar low");
  if (!inside) missing.push("entry is outside the planned zone");
  else satisfied.push("close is inside the swing zone");
  if (broke && inside) {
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
  if (failed.length || (missing.length && !windowOpen)) {
    const reasons = failed.length ? failed : missing;
    return located({
      setup: "B", status: "absent", satisfied, missing: [], failed: reasons,
      nextTrigger: null, triggerDistance: null, reference: swing.price, zone, stop,
    });
  }
  if (!missing.length) {
    return located({ setup: "B", status: "actionable", satisfied, missing: [], failed: [], nextTrigger: null, triggerDistance: null, reference: swing.price, zone, stop });
  }
  let nextTrigger = side === "LONG" ? `4H close above ${num(previous.high)}` : `4H close below ${num(previous.low)}`;
  let triggerDistance = side === "LONG" ? Math.max(0, previous.high - last.close) : Math.max(0, last.close - previous.low);
  if (!inside) {
    nextTrigger = `${nextTrigger} and inside ${num(zone.low)} to ${num(zone.high)}`;
    const outside = last.close < zone.low ? zone.low - last.close : last.close > zone.high ? last.close - zone.high : 0;
    triggerDistance = Math.max(triggerDistance, outside);
  }
  if (broke && inside && missing.includes("pullback volume is not below the impulse")) {
    nextTrigger = "pullback volume below the impulse";
    triggerDistance = null;
  }
  return located({ setup: "B", status: "developing", satisfied, missing, failed: [], nextTrigger, triggerDistance, reference: swing.price, zone, stop });
}

function downgradeUnknownVolume(report: SetupReport): SetupReport {
  if (report.status !== "actionable") return report;
  return {
    ...report,
    status: "developing",
    missing: ["4H volume ratio is unknown"],
    nextTrigger: "a known 4H volume ratio",
    triggerDistance: null,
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
  const failedA = input.setupA.failed.join("; ") || "none";
  const failedB = input.setupB.failed.join("; ") || "none";
  let why = `Setup A failed: ${failedA}. Setup B failed: ${failedB}.`;
  if (input.state === "ACTIONABLE" && input.closest) why = `Setup ${input.closest} meets the deterministic trigger.`;
  if (input.state === "DEVELOPING" && input.closest) why = `Setup ${input.closest} has no legal entry yet. Waiting for: ${next}.`;
  if (input.ambiguity) why = "Setup A and Setup B both match. The Lab does not choose between them, and neither becomes a plan.";
  if (input.state === "INSUFFICIENT") why = input.structure;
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

function headline(state: AnalysisState, setup: "A" | "B" | null, waitingFor: string | null, insufficient: string | null): string {
  if (state === "INSUFFICIENT") return insufficient ?? "Market data is insufficient.";
  if (state === "ACTIONABLE" && setup) return `Valid Setup ${setup} detected.`;
  if (state === "DEVELOPING" && setup && waitingFor) return `No trade yet. Closest setup: ${setup}. Waiting for: ${waitingFor}.`;
  return "No qualifying 1000x setup. No action required.";
}

export function assessLabMarket(snapshot: LabLevelSnapshot, now: Date): LabAssessment {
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
  if (window.error || !window.candles.length || snapshot.atr4h === null || !(snapshot.atr4h > 0)) {
    const reason = window.error || !window.candles.length ? (window.error ?? "candle window is incomplete") : "ATR UNKNOWN";
    const setupA = emptyReport("A", [reason]);
    const setupB = emptyReport("B", [reason]);
    const narrative = narrativeFor({
      state: "INSUFFICIENT", side: null, regime, btcRegime, relativePerformance, atr: atrText, closest: null, waitingFor: null,
      structure: reason, ambiguity: false, setupA, setupB, positioning, unknowns,
    });
    return {
      ...base,
      analysisState: "INSUFFICIENT",
      headline: headline("INSUFFICIENT", null, null, reason),
      side: null,
      closestSetup: null,
      waitingFor: null,
      structure: reason,
      invalidation: null,
      ambiguity: false,
      setupA,
      setupB,
      narrative,
    };
  }
  const candles = window.candles;
  const swings = swingsOf(candles);
  const side = direction(snapshot);
  let setupA = emptyReport("A", []);
  let setupB = emptyReport("B", []);
  if (typeof side !== "string") {
    setupA = emptyReport("A", [side.predicate]);
    setupB = emptyReport("B", [side.predicate]);
  } else if (!swings.length) {
    setupA = emptyReport("A", ["no confirmed 4H swing"]);
    setupB = emptyReport("B", ["no confirmed 4H swing"]);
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
  if (actionableSetup === "A") setupA = { ...setupA, status: "actionable", missing: [], failed: [], nextTrigger: null };
  if (actionableSetup === "B") setupB = { ...setupB, status: "actionable", missing: [], failed: [], nextTrigger: null };
  const developing = [setupA, setupB].filter((report) => report.status === "developing")
    .sort((left, right) => left.missing.length - right.missing.length || (left.triggerDistance ?? Number.POSITIVE_INFINITY) - (right.triggerDistance ?? Number.POSITIVE_INFINITY));
  let ambiguity = false;
  let state: AnalysisState = "NO_SETUP";
  let closest: "A" | "B" | null = null;
  let waitingFor: string | null = null;
  if (actionableSetup) {
    state = "ACTIONABLE";
    closest = actionableSetup;
  } else if (setupA.status === "actionable" && setupB.status === "actionable") {
    ambiguity = true;
  } else if (developing[0]?.nextTrigger) {
    state = "DEVELOPING";
    closest = developing[0].setup;
    waitingFor = developing[0].nextTrigger;
  }
  const resolvedSide = typeof side === "string" ? side : null;
  const structure = structureText(resolvedSide, setupA, setupB, swings, ambiguity);
  const focus = closest === "A" ? setupA : closest === "B" ? setupB : [setupA, setupB].find((report) => report.invalidation) ?? null;
  const narrative = narrativeFor({
    state, side: resolvedSide, regime, btcRegime, relativePerformance, atr: atrText, closest, waitingFor, structure, ambiguity, setupA, setupB, positioning, unknowns,
  });
  return {
    ...base,
    analysisState: state,
    headline: headline(state, closest, waitingFor, null),
    side: resolvedSide,
    closestSetup: closest,
    waitingFor,
    structure,
    invalidation: focus?.invalidation ?? null,
    ambiguity,
    setupA,
    setupB,
    narrative,
  };
}

export function narrativeEnvelope(assessment: LabAssessment): Record<string, unknown> {
  const focus = assessment.closestSetup === "A" ? assessment.setupA : assessment.closestSetup === "B" ? assessment.setupB : null;
  return {
    analysisState: assessment.analysisState,
    side: assessment.side,
    closestSetup: assessment.closestSetup ?? "none",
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
    failedA: assessment.setupA.failed,
    failedB: assessment.setupB.failed,
  };
}
