import { sha256Canonical } from "./hash";

export const LAB_POLICY_ID = "1000x-lab-day0-v1";
export const LAB_CONFIG_VERSION = "1000x-lab-day0-v1";
export const LAB_POLICY_V2_ID = "1000x-lab-operator-v2";
export const LAB_CONFIG_V2_VERSION = "1000x-lab-operator-v2";
/** Ticker-first planning policy.  It is deliberately paper-only and never reinterprets v1/v2 records. */
export const LAB_POLICY_V3_ID = "1000x-lab-ticker-plan-v3";
export const LAB_CONFIG_V3_VERSION = "1000x-lab-ticker-plan-v3";
export const LIVE_ARM_BLOCK_MESSAGE = "Live Lab policy adoption required";
export const LAB_STANDARD_PERPS_ONLY = "HIP-3 and namespaced markets are inspection-only; standard perps only";
export const LAB_THEME_CLASSIFICATION_INCOMPLETE = "THEME_CLASSIFICATION_INCOMPLETE";
export const LAB_SQLITE_REQUIRED = "1000x Lab requires native SQLite";
export const MANUAL_ONLY_BANNER = "MANUAL ONLY — nothing submitted.";
export const PAPER_EQUITY = 280;
export const STALE_SECONDS = 90;

/** Day-0 experiment policy. Exceptional 6% is stored and never selected. */
export const LAB_POLICY = {
  policyId: LAB_POLICY_ID,
  configVersion: LAB_CONFIG_VERSION,
  orderEntry: "manual",
  milestoneFloorMode: "soft",
  validationComplete: false,
  preValidationRiskFraction: 0.02,
  validationCampaignTarget: 10,
  standardCampaignRiskFraction: 0.04,
  exceptionalCampaignRiskFraction: 0.06,
  exceptionalRiskEnabled: false,
  maxTotalOpenRiskFraction: 0.08,
  maxCorrelatedThemeRiskFraction: 0.06,
  maxGrossNotionalMultiple: 3,
  minMarginReserveFraction: 0.35,
  maxCampaigns: 3,
  minRewardR: 3,
  maxFrictionR: 0.2,
  fundingReviewR: 0.15,
  liquidationDistanceMultiple: 3,
  milestones: [25000, 50000, 100000, 200000],
  objectiveNav: 280000,
  floorFraction: 0.7,
  estimatedMakerFeeRate: 0.00015,
  estimatedTakerFeeRate: 0.00045,
  estimatedSlippageRate: 0.0005,
  estimatedFundingRate: 0.0001,
  maintenanceMarginRate: 0.005,
  extremeFundingRate: 0.001,
  dryRunTradingEquity: PAPER_EQUITY,
  staleAccountSeconds: STALE_SECONDS,
  weeklyLossFraction: 0.1,
  cooldownHours: 48,
  thesisAttemptWindowDays: 7,
  maxThesisAttempts: 2,
} as const;

/** New paper scopes. Risk numbers match day 0. Exits, runner, and expiry are prescribed here. */
export const LAB_POLICY_V2 = {
  ...LAB_POLICY,
  policyId: LAB_POLICY_V2_ID,
  configVersion: LAB_CONFIG_V2_VERSION,
  exitModel: "prescribed-3r-5r",
  runnerFraction: 0.5,
  targetFractions: [0.25, 0.25],
  targetR: [3, 5],
  expiryBars: 6,
} as const;

/** V3 retains every v2 risk limit.  Only the deterministic entry-selection and runner close rule change. */
export const LAB_POLICY_V3 = {
  ...LAB_POLICY_V2,
  policyId: LAB_POLICY_V3_ID,
  configVersion: LAB_CONFIG_V3_VERSION,
  entryModel: "confirmed-structure-retest-v1",
  runnerExit: "close-unfilled-runner-at-expiry",
  requiresTopOfBookForRestingOrder: true,
} as const;

export function policyDigest(): string {
  return sha256Canonical(LAB_POLICY);
}

/** The digest belongs to one policy id. A day-0 id cannot present the v2 digest, or the reverse. */
export function policyDigestFor(policyId: string): string | null {
  if (policyId === LAB_POLICY_ID) return sha256Canonical(LAB_POLICY);
  if (policyId === LAB_POLICY_V2_ID) return sha256Canonical(LAB_POLICY_V2);
  if (policyId === LAB_POLICY_V3_ID) return sha256Canonical(LAB_POLICY_V3);
  return null;
}

export function selectFractionFor(completedCampaigns: number, validationComplete: boolean): number {
  if (!validationComplete || completedCampaigns < LAB_POLICY.validationCampaignTarget) return LAB_POLICY.preValidationRiskFraction;
  return LAB_POLICY.standardCampaignRiskFraction;
}

export function selectFraction(completedCampaigns: number): number {
  return selectFractionFor(completedCampaigns, LAB_POLICY.validationComplete);
}
