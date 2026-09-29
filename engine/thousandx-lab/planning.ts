import type { LabAssessment, SetupReport } from "./assessment";
import { opposingTarget, swingsOf, type LabLevelSnapshot, type Side } from "./levels";
import { FOUR_H_MS, validateCandleWindow } from "./indicators";
import type { LabCandle } from "./indicators";
import { parseProposal, type PlannerProposal } from "./validation";

export type EvidenceQuality = "CURRENT" | "MISSING" | "STALE" | "INVALID";
export type TradeIdeaState = "VALID" | "CONDITIONAL" | "NONE";
export type PlacementReadiness = "RECHECK_TOP_OF_BOOK" | "CONFIRMATION_REQUIRED" | "BLOCKED" | "CANNOT_EVALUATE";

export type PlanningCandidate = {
  id: "A" | "B";
  side: Side;
  state: "VALID" | "CONDITIONAL";
  entry: number;
  entryReason: string;
  reference: number;
  zone: { low: number; high: number };
  invalidation: number;
  stop: number;
  obstacle: number | null;
  obstacleR: number | null;
  confirmations: string[];
  cancellation: string[];
  expiry: string | null;
  proposal: PlannerProposal | null;
};

export type PlanningResult = {
  evidenceQuality: EvidenceQuality;
  tradeIdea: TradeIdeaState;
  placement: PlacementReadiness;
  placementReason: string;
  candidate: PlanningCandidate | null;
  alternatives: PlanningCandidate[];
  rejected: string[];
  candles: LabCandle[];
};

function quality(assessment: LabAssessment): EvidenceQuality {
  const required = new Set(["dailyRegime", "btcRegime", "relReturn7d", "relReturn20d", "atr4h", "mark"]);
  const availability = assessment.facts.filter((item) => required.has(item.id)).map((item) => item.availability);
  if (availability.includes("invalid")) return "INVALID";
  if (availability.includes("stale")) return "STALE";
  if (availability.includes("missing") || assessment.analysisState === "INSUFFICIENT") return "MISSING";
  return "CURRENT";
}

function entryFor(report: SetupReport, side: Side): { entry: number; why: string } | null {
  if (!report.zone || report.reference === null) return null;
  // A retests the confirmed breakout edge. B retests the reclaimed edge of its measured swing bar.
  if (report.setup === "A") return { entry: report.reference, why: "The confirmed breakout reference is used as the retest limit; it is not interpolated for reward/risk." };
  return side === "LONG"
    ? { entry: report.zone.high, why: "The upper edge of the confirmed swing-low bar is the reclaimed-support retest limit." }
    : { entry: report.zone.low, why: "The lower edge of the confirmed swing-high bar is the reclaimed-resistance retest limit." };
}

function proposalFor(input: { snapshot: LabLevelSnapshot; assessment: LabAssessment; report: SetupReport; side: Side; entry: number; stop: number; expiry: string }): PlannerProposal | null {
  const risk = Math.abs(input.entry - input.stop);
  if (!(risk > 0)) return null;
  const sign = input.side === "LONG" ? 1 : -1;
  const first = input.entry + sign * 3 * risk;
  const second = input.entry + sign * 5 * risk;
  if (!(first > 0 && second > 0 && input.report.zone && input.report.reference !== null)) return null;
  return parseProposal({
    provider: "1000x-lab-ticker-plan-v3", model_if_known: null, timestamp: new Date().toISOString(), symbol: input.snapshot.displaySymbol,
    side: input.side, setup: input.report.setup, decision: "ENTER",
    thesis: input.side === "LONG"
      ? `This follows a confirmed ${input.report.setup === "A" ? "breakout" : "support reclaim"} while coin, Bitcoin, and relative strength remain aligned; the entry waits at measured support rather than chasing.`
      : `This follows a confirmed ${input.report.setup === "A" ? "breakdown" : "resistance rejection"} while coin, Bitcoin, and relative strength remain aligned; the entry waits at measured resistance rather than chasing.`,
    strongest_bear_case: "The measured structure can fail before the retest fills, and unavailable funding or open interest remains unknown.",
    factual_invalidation: `A completed 4H close through the measured zone invalidates this idea; the protective stop is ${input.stop}.`,
    benchmark: "BTC", correlated_theme: "", reference_level: input.report.reference, support_zone: input.report.zone,
    entry_rungs: [{ price: input.entry, risk_weight: 1 }], structural_stop: input.stop,
    targets: [{ type: "PRICE", fraction: 0.25, price: first, r_multiple: 3 }, { type: "PRICE", fraction: 0.25, price: second, r_multiple: 5 }],
    runner_fraction: 0.5, expiry: input.expiry, positioning_assessment: input.snapshot.openInterest === null || input.snapshot.funding === null ? "Funding or open interest is unknown." : "Funding and open interest are measured but do not choose this trade.",
    evidence_for: input.report.satisfied, evidence_against: input.report.missing, unknowns: input.assessment.narrative.unknowns,
    consolidation_bars: input.report.setup === "A" ? input.report.predicates.find((item) => item.id === "base_length")?.result === "PASS" ? 6 : null : null,
    pullback_bars: input.report.setup === "B" ? input.report.predicates.find((item) => item.id === "pullback_window")?.result === "PASS" ? 2 : null : null,
    fresh_4h_signal: true,
  });
}

function candidate(snapshot: LabLevelSnapshot, assessment: LabAssessment, report: SetupReport, now: Date): PlanningCandidate | null {
  const side = assessment.side;
  const chosen = side ? entryFor(report, side) : null;
  if (!side || !chosen || !report.zone || report.stop === null || report.reference === null) return null;
  const window = validateCandleWindow(snapshot.candles4h, FOUR_H_MS, now.getTime(), 1);
  if (window.error || !window.candles.length) return null;
  const swings = swingsOf(window.candles);
  const target = opposingTarget(side, chosen.entry, report.stop, swings);
  const obstacle = "predicate" in target ? null : target.price;
  const obstacleR = obstacle === null ? null : Math.abs(obstacle - chosen.entry) / Math.abs(chosen.entry - report.stop);
  const state = report.status === "actionable" ? "VALID" as const : "CONDITIONAL" as const;
  const expiry = new Date(window.candles.at(-1)!.timeMs + 7 * FOUR_H_MS).toISOString();
  const confirmations = report.status === "actionable" ? [] : [...report.missing];
  return {
    id: report.setup, side, state, entry: chosen.entry, entryReason: chosen.why, reference: report.reference, zone: report.zone,
    invalidation: side === "LONG" ? report.zone.low : report.zone.high, stop: report.stop, obstacle, obstacleR, confirmations,
    cancellation: ["Mark breaches structural stop before fill", "Completed 4H close through the measured zone before fill", "Unfilled at the stated expiry"],
    expiry, proposal: state === "VALID" && obstacleR !== null && obstacleR >= 3 ? proposalFor({ snapshot, assessment, report, side, entry: chosen.entry, stop: report.stop, expiry }) : null,
  };
}

/** Builds measured candidates only; it never says a post-only order is placeable without bid/ask evidence. */
export function buildTickerPlan(snapshot: LabLevelSnapshot, assessment: LabAssessment, now: Date): PlanningResult {
  const evidenceQuality = quality(assessment);
  const candles = snapshot.candles4h.slice(-24);
  if (evidenceQuality !== "CURRENT") return { evidenceQuality, tradeIdea: "NONE", placement: "CANNOT_EVALUATE", placementReason: "Current sufficient market evidence is required before a trade idea or resting order can be evaluated.", candidate: null, alternatives: [], rejected: [assessment.dataFailure ?? "market evidence is incomplete"], candles };
  const reports = [assessment.setupA, assessment.setupB];
  const candidates = reports.map((report) => candidate(snapshot, assessment, report, now)).filter((item): item is PlanningCandidate => item !== null);
  const usable = candidates.filter((item) => item.proposal !== null || item.state === "CONDITIONAL");
  if (assessment.closestTie || !usable.length) return { evidenceQuality, tradeIdea: "NONE", placement: "BLOCKED", placementReason: assessment.closestTie ? "The setup families are tied, so deterministic policy does not choose one." : "No measured candidate has the required structural room.", candidate: null, alternatives: candidates, rejected: reports.flatMap((report) => report.failed), candles };
  const sorted = [...usable].sort((a, b) => (b.state === "VALID" ? 1 : 0) - (a.state === "VALID" ? 1 : 0) || (b.obstacleR ?? -1) - (a.obstacleR ?? -1) || a.id.localeCompare(b.id));
  const selected = sorted[0];
  if (selected.state === "CONDITIONAL") return { evidenceQuality, tradeIdea: "CONDITIONAL", placement: "CONFIRMATION_REQUIRED", placementReason: selected.confirmations.join("; ") || "A later completed 4H confirmation is required before placing.", candidate: selected, alternatives: sorted.slice(1), rejected: [], candles };
  return { evidenceQuality, tradeIdea: "VALID", placement: "RECHECK_TOP_OF_BOOK", placementReason: "Bid/ask evidence is not collected in this manual Lab yet, so recheck that this limit will rest before placing it. Mark alone cannot prove post-only feasibility.", candidate: selected, alternatives: sorted.slice(1), rejected: [], candles };
}
