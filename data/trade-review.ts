/**
 * Durable, deterministic inputs and outputs for the Perps Trade Review.
 *
 * These records intentionally keep observed fills, CE recommendations, and
 * reviewed conclusions separate. A result can never overwrite process data.
 */

export const PERP_STRATEGY_VERSION = "ce-perps-v1" as const;

export type ReviewSide = "LONG" | "SHORT";
export type ReviewFillSide = "BUY" | "SELL" | "UNKNOWN";
export type CampaignEventKind = "ENTRY" | "ADD" | "PARTIAL" | "EXIT" | "REVERSAL" | "UNRESOLVED";
export type ReviewType = "CONTEMPORANEOUS" | "RECONSTRUCTED";
export type ReviewDataCompleteness = "FULL_REVIEW" | "PARTIAL_REVIEW" | "INSUFFICIENT_HISTORICAL_CONTEXT";
export type ProcessClassification = "USER_PROCESS_PROBLEM" | "STRATEGY_COMPLIANT_RESULT" | "INSUFFICIENT_HISTORICAL_CONTEXT";
export type ProcessGrade = "A" | "B" | "C" | "D" | "F" | "NOT_GRADED";

export type PerpRecommendationAction =
  | "ADD_NOW"
  | "BID_RETEST"
  | "MOMENTUM_ADD"
  | "HOLD"
  | "HOLD_NO_ADD"
  | "PROTECT"
  | "TAKE_PARTIAL"
  | "REDUCE_RISK"
  | "EXIT_INVALIDATED"
  | "HOLD_ADD_BLOCKED"
  | "MANUAL_REVIEW";

export type PerpSetupClass = "RETEST_HOLD" | "BREAKOUT_ACCEPTANCE" | "SWEEP_RECLAIM" | "STRUCTURAL_REPAIR" | null;

/** These are reason codes, not free-form model interpretation. */
export type TradeReviewDeviationType =
  | "CHASED_ENTRY"
  | "CHASED_ADD"
  | "ADDED_WITHOUT_REPAIR"
  | "PREMATURE_STOP_TIGHTENING"
  | "STOP_INSIDE_NORMAL_VOLATILITY"
  | "EXCESSIVE_STOP_DISTANCE"
  | "IGNORED_INVALIDATION"
  | "EXCEEDED_POSITION_RISK"
  | "EXCEEDED_CAMPAIGN_RISK"
  | "EXCEEDED_BOOK_RISK"
  | "POOR_RR_ENTRY"
  | "NO_STRUCTURAL_STOP"
  | "MISSED_REQUIRED_PARTIAL"
  | "EARLY_PARTIAL"
  | "EARLY_RUNNER_EXIT"
  | "FAILED_TO_PROTECT"
  | "OVERTRADING_THESIS"
  | "ENTERED_AGAINST_HTF"
  | "IGNORED_MACRO_VETO";

export type TradeReviewStrengthType =
  | "VALID_STRUCTURAL_ENTRY"
  | "GOOD_RETEST_ENTRY"
  | "GOOD_SWEEP_RECLAIM_ENTRY"
  | "DISCIPLINED_NO_CHASE"
  | "GOOD_RISK_CONTROL"
  | "VALID_REENTRY_AFTER_FAILED_ATTEMPT"
  | "GOOD_PARTIAL"
  | "GOOD_RUNNER_MANAGEMENT"
  | "RESPECTED_INVALIDATION"
  | "GOOD_BOOK_RISK_DISCIPLINE"
  | "VALID_LOSS";

export type TradeReviewFill = {
  id: string;
  accountAddress: string;
  marketId: string | null;
  marketIdentityStatus: "RESOLVED" | "AMBIGUOUS";
  coin: string;
  side: ReviewFillSide;
  direction: string | null;
  price: number | null;
  size: number | null;
  startPosition: number | null;
  closedPnl: number | null;
  fee: number | null;
  feeToken: string | null;
  occurredAt: string | null;
  source: "HYPERLIQUID";
};

export type TradeReviewCampaignEvent = {
  fillId: string;
  occurredAt: string;
  kind: CampaignEventKind;
  price: number | null;
  size: number | null;
  positionBefore: number | null;
  positionAfter: number | null;
};

export type TradeReviewCampaign = {
  id: string;
  accountAddress: string;
  marketId: string;
  side: ReviewSide;
  openedAt: string;
  closedAt: string | null;
  fillIds: string[];
  events: TradeReviewCampaignEvent[];
  startedBeforeCoverage: boolean;
  netResult: number | null;
  realizedPnl: number | null;
  fees: number | null;
  resultR: number | null;
  reviewType: ReviewType;
  dataCompleteness: ReviewDataCompleteness;
};

/**
 * Captured recommendation context. The future action engine writes this exact
 * record at recommendation time; Trade Review never fabricates it later.
 */
export type TradeReviewRecommendation = {
  id: string;
  accountAddress: string;
  marketId: string;
  recordedAt: string;
  expiresAt: string | null;
  strategyVersion: string;
  action: PerpRecommendationAction;
  setupClass: PerpSetupClass;
  entryZone: { low: number; high: number } | null;
  structuralStop: number | null;
  entryRisk: number | null;
  campaignRisk: number | null;
  bookRisk: number | null;
  macroState: string | null;
  reasonCodes: string[];
  responseWindowMs: number | null;
};

export type TradeReviewFinding<T extends string> = {
  type: T;
  fillId: string | null;
  recommendationId: string | null;
  occurredAt: string | null;
  values: Record<string, number | string | null>;
};

export type RuleAdherence = {
  ruleId: string;
  label: string;
  eligibleEvents: number;
  compliantEvents: number;
  deviations: number;
};

export type RulePerformance = {
  setupClass: Exclude<PerpSetupClass, null>;
  campaignCount: number;
  averageR: number | null;
  medianR: number | null;
  expectancyR: number | null;
  complianceRate: number | null;
  possibleStrategyProblem: boolean;
};

export type TradeReview = {
  campaignId: string;
  reviewedAt: string;
  strategyVersion: string | null;
  reviewType: ReviewType;
  dataCompleteness: ReviewDataCompleteness;
  processClassification: ProcessClassification;
  processGrade: ProcessGrade;
  deviations: TradeReviewFinding<TradeReviewDeviationType>[];
  strengths: TradeReviewFinding<TradeReviewStrengthType>[];
  ruleAdherence: RuleAdherence[];
  resultR: number | null;
  estimatedProcessLeakR: number | null;
  mae: null;
  mfe: null;
  limitations: string[];
};

export type TradeReviewDashboard = {
  campaigns: TradeReviewCampaign[];
  reviews: TradeReview[];
  totalCampaigns: number;
  reviewedCampaigns: number;
  recurringMistakes: Array<{ type: TradeReviewDeviationType; count: number; campaignsAffected: number }>;
  strengths: Array<{ type: TradeReviewStrengthType; count: number; campaignsAffected: number }>;
  biggestLeak: { type: TradeReviewDeviationType; count: number; reminder: string } | null;
  ruleAdherence: RuleAdherence[];
  rulePerformance: RulePerformance[];
  estimatedProcessLeakR: null;
  limitations: string[];
  lastSyncedAt: string | null;
};
