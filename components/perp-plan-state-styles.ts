import type { PerpStopProtectionState, PerpTpPathState } from "@/engine/perp-risk";

export type PlanPanelTokens = {
  panelClass: string;
  badgeClass: string;
};

const TP_PANEL_STYLES: Record<PerpTpPathState, PlanPanelTokens> = {
  "NO PLAN": { panelClass: "perp-plan-tp-no-plan", badgeClass: "perp-plan-badge-tp-no-plan" },
  THIN: { panelClass: "perp-plan-tp-thin", badgeClass: "perp-plan-badge-tp-thin" },
  "OVER-HARVESTED": { panelClass: "perp-plan-tp-over-harvested", badgeClass: "perp-plan-badge-tp-over-harvested" },
  BALANCED: { panelClass: "perp-plan-tp-balanced", badgeClass: "perp-plan-badge-tp-balanced" },
  "RUNNER-FRIENDLY": { panelClass: "perp-plan-tp-runner-friendly", badgeClass: "perp-plan-badge-tp-runner-friendly" },
};

const STOP_PANEL_STYLES: Record<PerpStopProtectionState, PlanPanelTokens> = {
  UNPROTECTED: { panelClass: "perp-plan-stop-unprotected", badgeClass: "perp-plan-badge-stop-unprotected" },
  PARTIAL: { panelClass: "perp-plan-stop-partial", badgeClass: "perp-plan-badge-stop-partial" },
  PROTECTED: { panelClass: "perp-plan-stop-protected", badgeClass: "perp-plan-badge-stop-protected" },
  "PROFIT LOCKED": { panelClass: "perp-plan-stop-profit-locked", badgeClass: "perp-plan-badge-stop-profit-locked" },
};

const NEUTRAL_PANEL: PlanPanelTokens = {
  panelClass: "perp-plan-neutral",
  badgeClass: "perp-plan-badge-neutral",
};

export function tpPanelStyle(state: PerpTpPathState | null | undefined): PlanPanelTokens {
  return state ? TP_PANEL_STYLES[state] ?? NEUTRAL_PANEL : NEUTRAL_PANEL;
}

export function stopPanelStyle(state: PerpStopProtectionState | null | undefined): PlanPanelTokens {
  return state ? STOP_PANEL_STYLES[state] ?? NEUTRAL_PANEL : NEUTRAL_PANEL;
}

export const POSITION_RISK_GLOW: Record<string, string> = {
  low: "perp-risk-glow-low",
  normal: "perp-risk-glow-normal",
  assertive: "perp-risk-glow-assertive",
  elevated: "perp-risk-glow-elevated",
  high: "perp-risk-glow-high",
  extreme: "perp-risk-glow-extreme",
  critical: "perp-risk-glow-critical",
};
