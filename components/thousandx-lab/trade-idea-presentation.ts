import type { PlanningResult } from "@/engine/thousandx-lab/planning";

export type TradeIdeaPresentation = {
  headline: string;
  levelLabel: string;
  chartLevelLabel: string;
  chartInvalidationLabel: string;
  nextAction: string;
  caution: string;
  showAuthorizationMetrics: boolean;
};

/** Copy is derived solely from the deterministic planner state, so a conditional structure cannot be framed as an order. */
export function tradeIdeaPresentation(planning: PlanningResult): TradeIdeaPresentation {
  const candidate = planning.candidate;
  if (!candidate) return {
    headline: "No qualifying trade idea", levelLabel: "Measured level", chartLevelLabel: "Level", chartInvalidationLabel: "Invalidation",
    nextAction: planning.placementReason, caution: "No order may be placed or armed from this result.", showAuthorizationMetrics: false,
  };
  return {
    headline: `RESTING ${candidate.side === "LONG" ? "BID" : "ASK"} — ${candidate.side}`,
    levelLabel: candidate.side === "LONG" ? "Resting bid" : "Resting ask",
    chartLevelLabel: candidate.side === "LONG" ? "Bid" : "Ask",
    chartInvalidationLabel: "Stop loss",
    nextAction: planning.placementReason,
    caution: "These are deterministic manual-order levels. Confirm venue price and controls before placing anything.",
    showAuthorizationMetrics: true,
  };
}
