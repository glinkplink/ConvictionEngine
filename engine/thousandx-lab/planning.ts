import type { LabAssessment } from "./assessment";
import { DAY_MS, FOUR_H_MS, TWELVE_H_MS, WEEK_MS, WEEK_START_OFFSET_MS, emaBarsAgo, emaLast, regime, validateCandleWindow, wilderAtr, type LabCandle } from "./indicators";
import { direction, opposingTarget, swingsOf, type LabLevelSnapshot, type Side } from "./levels";
import { parseProposal, type PlannerProposal } from "./validation";

export type EvidenceQuality = "CURRENT" | "MISSING" | "STALE" | "INVALID";
export type TradeIdeaState = "VALID" | "NONE";
export type PlacementReadiness = "RESTING_ORDER_READY" | "BLOCKED" | "CANNOT_EVALUATE";
export const CONFIRMATION_REQUIRED_FALLBACK = "No resting order is available until every higher-timeframe predicate is current.";
export type EntryDistance = { amount: number; direction: "above" | "below" | "at" };
export type TimeframeState = { timeframe: "1W" | "1D" | "12H" | "4H"; state: "BULL" | "BEAR" | "MIXED" | "UNKNOWN"; detail: string };
export type PlanningCandidate = { id: "MTF"; side: Side; state: "VALID"; entry: number; entryReason: string; reference: number; zone: { low: number; high: number }; invalidation: number; stop: number; obstacle: number | null; obstacleR: number | null; confirmations: string[]; cancellation: string[]; expiry: string | null; proposal: PlannerProposal | null; entryDistance: EntryDistance | null };
export type PlanningResult = { evidenceQuality: EvidenceQuality; snapshotMark: number | null; snapshotAsOf: string | null; tradeIdea: TradeIdeaState; placement: PlacementReadiness; placementReason: string; timeframes: TimeframeState[]; candidate: PlanningCandidate | null; alternatives: PlanningCandidate[]; rejected: string[]; candles: LabCandle[] };
type TickerPlanSnapshot = LabLevelSnapshot & { candles1w?: LabCandle[]; candles1d?: LabCandle[]; candles12h?: LabCandle[] };

function quality(assessment: LabAssessment): EvidenceQuality {
  const required = new Set(["dailyRegime", "btcRegime", "relReturn7d", "relReturn20d", "atr4h", "mark"]);
  const availability = assessment.facts.filter((item) => required.has(item.id)).map((item) => item.availability);
  if (availability.includes("invalid")) return "INVALID";
  if (availability.includes("stale")) return "STALE";
  if (availability.includes("missing") || assessment.analysisState === "INSUFFICIENT") return "MISSING";
  return "CURRENT";
}

function trend(timeframe: TimeframeState["timeframe"], candles: LabCandle[], interval: number, now: Date, offset = 0): TimeframeState {
  const window = validateCandleWindow(candles, interval, now.getTime(), 55, offset);
  if (window.error) return { timeframe, state: "UNKNOWN", detail: `${timeframe} ${window.error}.` };
  const closes = window.candles.map((bar) => bar.close);
  const value = regime(closes.at(-1) ?? null, emaLast(closes, 20), emaLast(closes, 50), emaBarsAgo(closes, 50, 5));
  return value === "bull" ? { timeframe, state: "BULL", detail: `${timeframe} close, EMA20, and rising EMA50 are aligned higher.` }
    : value === "bear" ? { timeframe, state: "BEAR", detail: `${timeframe} close, EMA20, and falling EMA50 are aligned lower.` }
      : value === "mixed" ? { timeframe, state: "MIXED", detail: `${timeframe} trend is mixed.` } : { timeframe, state: "UNKNOWN", detail: `${timeframe} trend is unavailable.` };
}

function noPlan(captured: Pick<PlanningResult, "snapshotMark" | "snapshotAsOf" | "evidenceQuality" | "candles">, timeframes: TimeframeState[], reason: string, rejected: string[] = []): PlanningResult {
  return { ...captured, tradeIdea: "NONE", placement: captured.evidenceQuality === "CURRENT" ? "BLOCKED" : "CANNOT_EVALUATE", placementReason: reason, timeframes, candidate: null, alternatives: [], rejected };
}

function proposalFor(input: { snapshot: TickerPlanSnapshot; side: Side; entry: number; stop: number; reference: number; zone: { low: number; high: number }; expiry: string; now: Date }): PlannerProposal | null {
  const risk = Math.abs(input.entry - input.stop); const sign = input.side === "LONG" ? 1 : -1;
  const first = input.entry + sign * 3 * risk; const second = input.entry + sign * 5 * risk;
  if (!(risk > 0 && first > 0 && second > 0)) return null;
  return parseProposal({ provider: "1000x-lab-ticker-plan-v3-mtf", model_if_known: null, timestamp: input.now.toISOString(), symbol: input.snapshot.displaySymbol, side: input.side, setup: "B", decision: "ENTER", thesis: `${input.side === "LONG" ? "Weekly, daily, and 12H trend align higher" : "Weekly, daily, and 12H trend align lower"}; the 4H swing supplies the resting ${input.side === "LONG" ? "bid" : "ask"} inside the 12H location.`, strongest_bear_case: "The higher-timeframe location can fail before the resting order fills.", factual_invalidation: `The structural stop is ${input.stop}, beyond the 12H location.`, benchmark: "BTC", correlated_theme: "", reference_level: input.reference, support_zone: input.zone, entry_rungs: [{ price: input.entry, risk_weight: 1 }], structural_stop: input.stop, targets: [{ type: "PRICE", fraction: 0.25, price: first, r_multiple: 3 }, { type: "PRICE", fraction: 0.25, price: second, r_multiple: 5 }], runner_fraction: 0.5, expiry: input.expiry, cancellation_conditions: ["Mark breaches structural stop before fill", "4H closes beyond the 12H location before fill", "Unfilled after 6 4H bars"], next_review: null, event_blackout: false, positioning_assessment: input.snapshot.openInterest === null || input.snapshot.funding === null ? "Funding or open interest is unknown." : "Funding and open interest are measured but do not choose this trade.", evidence_for: ["1W trend aligned", "1D trend aligned", "12H trend and location aligned", "4H resting entry measured"], evidence_against: [], unknowns: [], consolidation_bars: null, pullback_bars: null, fresh_4h_signal: true });
}

/** V3 is a top-down resting-order planner: 1W bias, 1D trend, 12H location/risk/target, 4H entry. */
export function buildTickerPlan(snapshot: TickerPlanSnapshot, assessment: LabAssessment, now: Date, snapshotAsOf: string | null = null): PlanningResult {
  const captured = { evidenceQuality: quality(assessment), snapshotMark: snapshot.mark, snapshotAsOf, candles: snapshot.candles4h.slice(-24) };
  const timeframes = [trend("1W", snapshot.candles1w ?? [], WEEK_MS, now, WEEK_START_OFFSET_MS), trend("1D", snapshot.candles1d ?? [], DAY_MS, now), trend("12H", snapshot.candles12h ?? [], TWELVE_H_MS, now), trend("4H", snapshot.candles4h, FOUR_H_MS, now)];
  if (captured.evidenceQuality !== "CURRENT") return noPlan(captured, timeframes, "Current sufficient market evidence is required before a resting order can be evaluated.", [assessment.dataFailure ?? "market evidence is incomplete"]);
  const priorSide = direction(snapshot);
  if (typeof priorSide !== "string") return noPlan(captured, timeframes, `Daily coin, Bitcoin, and relative-strength permission is not aligned: ${priorSide.predicate}.`);
  const expected = priorSide === "LONG" ? "BULL" : "BEAR";
  const mismatches = timeframes.filter((item) => item.state !== expected);
  if (mismatches.length) return noPlan(captured, timeframes, `No resting order: ${mismatches.map((item) => item.detail).join(" ")}`);
  const twelve = validateCandleWindow(snapshot.candles12h ?? [], TWELVE_H_MS, now.getTime(), 55); const four = validateCandleWindow(snapshot.candles4h, FOUR_H_MS, now.getTime(), 21); const atr12h = twelve.error ? null : wilderAtr(twelve.candles);
  if (twelve.error || four.error || atr12h === null || !(atr12h > 0)) return noPlan(captured, timeframes, "No resting order: 12H location or 4H entry evidence is unavailable.");
  const side = priorSide; const locationKind = side === "LONG" ? "low" : "high";
  const location = swingsOf(twelve.candles).filter((swing) => swing.kind === locationKind).sort((a, b) => b.index - a.index)[0];
  if (!location) return noPlan(captured, timeframes, `No resting order: no confirmed 12H swing ${locationKind}.`);
  const locationBar = twelve.candles[location.index]; const zone = { low: locationBar.low, high: locationBar.high };
  const entrySwing = swingsOf(four.candles).filter((swing) => swing.kind === locationKind && four.candles[swing.index].timeMs >= locationBar.timeMs && swing.price >= zone.low && swing.price <= zone.high).sort((a, b) => b.index - a.index)[0];
  if (!entrySwing) return noPlan(captured, timeframes, `No resting order: no confirmed 4H swing ${locationKind} has formed inside the 12H location.`);
  const entry = entrySwing.price; const stop = side === "LONG" ? zone.low - 0.25 * atr12h : zone.high + 0.25 * atr12h; const target = opposingTarget(side, entry, stop, swingsOf(twelve.candles));
  if ("predicate" in target) return noPlan(captured, timeframes, `No resting order: 12H ${target.predicate}.`);
  if (snapshot.mark === null || !Number.isFinite(snapshot.mark)) return noPlan(captured, timeframes, "No resting order: current mark is unknown.");
  if (side === "LONG" ? snapshot.mark <= entry : snapshot.mark >= entry) return noPlan(captured, timeframes, `No resting order: the measured ${side === "LONG" ? "bid" : "ask"} has already traded or is not beyond the current mark.`);
  const expiry = new Date(four.candles.at(-1)!.timeMs + 7 * FOUR_H_MS).toISOString(); const proposal = proposalFor({ snapshot, side, entry, stop, reference: location.price, zone, expiry, now }); const obstacleR = Math.abs(target.price - entry) / Math.abs(entry - stop); const entryDistance = { amount: Math.abs(entry - snapshot.mark), direction: entry > snapshot.mark ? "above" as const : entry < snapshot.mark ? "below" as const : "at" as const };
  const candidate: PlanningCandidate = { id: "MTF", side, state: "VALID", entry, entryReason: `The 4H confirmed swing ${locationKind} at ${entry} sits inside the latest 12H ${locationKind} location; it is the resting ${side === "LONG" ? "bid" : "ask"}, not a breakout trigger.`, reference: location.price, zone, invalidation: side === "LONG" ? zone.low : zone.high, stop, obstacle: target.price, obstacleR, confirmations: [], cancellation: ["Mark breaches structural stop before fill", "4H closes beyond the 12H location before fill", "Unfilled at expiry"], expiry, proposal, entryDistance };
  return { ...captured, tradeIdea: "VALID", placement: "RESTING_ORDER_READY", placementReason: `Resting ${side === "LONG" ? "bid" : "ask"} is below/above the captured mark and is derived from 1W → 1D → 12H → 4H evidence. Manual-only: verify venue price and order controls before placement.`, timeframes, candidate, alternatives: [], rejected: [] };
}
