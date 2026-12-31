/** Durable deterministic inputs and outputs for Perps replay and review. */

export const PERP_STRATEGY_VERSION = "ce-perps-v1" as const;
export const PERP_STRATEGY_CONFIG_VERSION = "ce-perps-v1-open-policy" as const;
export const TRADE_REVIEW_ENGINE_VERSION = "trade-review-v2.2.0" as const;
export const BEHAVIORAL_REVIEW_VERSION = "behavioral-review-v1.0.0" as const;

export type ReviewSide = "LONG" | "SHORT";
export type ReviewFillSide = "BUY" | "SELL" | "UNKNOWN";
export type CampaignEventKind = "ENTRY" | "ADD" | "PARTIAL" | "EXIT" | "REVERSAL" | "UNRESOLVED";
export type ReviewType = "CONTEMPORANEOUS" | "RECONSTRUCTED" | "PARTIAL_RECONSTRUCTED" | "NOT_GRADABLE";
export type ReviewDataCompleteness = "FULL_REVIEW" | "PARTIAL_REVIEW" | "NOT_GRADABLE" | "INSUFFICIENT_HISTORICAL_CONTEXT";
export type ProcessClassification =
  | "VALID_LOSS"
  | "COMPLIANT_WIN"
  | "PROCESS_VIOLATION_PROFITABLE_OUTCOME"
  | "PROCESS_VIOLATION_LOSING_OUTCOME"
  | "STRATEGY_COMPLIANT_RESULT"
  | "USER_PROCESS_PROBLEM"
  | "PARTIAL_REVIEW"
  | "NOT_GRADABLE"
  | "INSUFFICIENT_HISTORICAL_CONTEXT";
export type ProcessGrade = "A" | "B" | "C" | "D" | "F" | "PARTIAL_REVIEW" | "NOT_GRADABLE" | "NOT_GRADED";
export type BehavioralGrade = "A" | "B" | "C" | "D" | "F" | "INSUFFICIENT_EVIDENCE";
export type BehavioralFindingSeverity = "POSITIVE" | "NEUTRAL" | "MINOR_MISTAKE" | "MAJOR_MISTAKE";
export type BehavioralDimension = "ENTRY" | "ADDS" | "POSITION_MANAGEMENT" | "EXIT";
export type BehavioralEvidenceArea = "FILL_BEHAVIOR" | "POSITION_MANAGEMENT" | "CANDLE_CONTEXT" | "STOP_COMPLIANCE" | "BOOK_RISK_COMPLIANCE" | "MACRO_COMPLIANCE";
export type BehavioralFindingType =
  | "STRUCTURAL_ENTRY" | "MODERATELY_EXTENDED_ENTRY" | "CHASED_SUBSTANTIALLY_EXTENDED_ENTRY"
  | "CONSTRUCTIVE_ADD" | "ADD_AFTER_FAVORABLE_MOVEMENT" | "ADD_AFTER_STABILIZATION"
  | "ADDED_WHILE_LOSING" | "REPEATED_ADVERSE_EXPANSION" | "OVER_EXPANDED_RELATIVE_TO_HISTORY"
  | "PROFITABLE_PARTIAL" | "NEUTRAL_PARTIAL" | "EXCESSIVE_FILL_CHURN"
  | "STRONG_PROFIT_CAPTURE" | "NEUTRAL_EXIT" | "SUBSTANTIAL_MFE_GIVEBACK" | "SEVERE_MFE_GIVEBACK";

export type BehavioralEvidenceCoverage = {
  area: BehavioralEvidenceArea; status: "AVAILABLE" | "UNAVAILABLE" | "UNKNOWN"; explanation: string;
};

export type BehavioralFinding = {
  type: BehavioralFindingType; severity: BehavioralFindingSeverity; dimension: BehavioralDimension;
  fillId: string | null; occurredAt: string | null; score: number; impact: number | null;
  values: Record<string, number | string | null>;
};

/** Evidence-limited execution assessment. It is intentionally independent from Canon / strategy compliance. */
export type BehavioralReview = {
  version: string; grade: BehavioralGrade; score: number | null; normalizedScore: number | null; evidenceUnits: number;
  evidenceCoverage: BehavioralEvidenceCoverage[]; findings: BehavioralFinding[]; summary: string; limitations: string[];
};

export type RuleCoverageState =
  | "GRADED_COMPLIANT"
  | "GRADED_DEVIATION"
  | "POLICY_OPEN"
  | "DATA_MISSING"
  | "IMPLEMENTATION_MISSING"
  | "NOT_APPLICABLE";

export type RuleFamilyId =
  | "ENTRY_QUALITY"
  | "HTF_ALIGNMENT"
  | "ADD_BEHAVIOR"
  | "INVALIDATION"
  | "EXIT_BEHAVIOR"
  | "PARTIALS"
  | "STOP_MANAGEMENT"
  | "BOOK_RISK"
  | "MACRO_COMPLIANCE";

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
export type ReplayInterval = "15m" | "30m" | "1h" | "4h" | "1d" | "1w";

export type TradeReviewDeviationType =
  | "CHASED_ENTRY" | "CHASED_ADD" | "ADDED_WITHOUT_REPAIR" | "PREMATURE_STOP_TIGHTENING"
  | "STOP_INSIDE_NORMAL_VOLATILITY" | "EXCESSIVE_STOP_DISTANCE" | "IGNORED_INVALIDATION"
  | "EXCEEDED_POSITION_RISK" | "EXCEEDED_CAMPAIGN_RISK" | "EXCEEDED_BOOK_RISK" | "POOR_RR_ENTRY"
  | "NO_STRUCTURAL_STOP" | "MISSED_REQUIRED_PARTIAL" | "EARLY_PARTIAL" | "EARLY_RUNNER_EXIT"
  | "FAILED_TO_PROTECT" | "OVERTRADING_THESIS" | "ENTERED_AGAINST_HTF" | "IGNORED_MACRO_VETO";

export type TradeReviewStrengthType =
  | "VALID_STRUCTURAL_ENTRY" | "GOOD_RETEST_ENTRY" | "GOOD_SWEEP_RECLAIM_ENTRY" | "DISCIPLINED_NO_CHASE"
  | "GOOD_RISK_CONTROL" | "VALID_REENTRY_AFTER_FAILED_ATTEMPT" | "GOOD_PARTIAL" | "GOOD_RUNNER_MANAGEMENT"
  | "RESPECTED_INVALIDATION" | "GOOD_BOOK_RISK_DISCIPLINE" | "VALID_LOSS";

export type TradeReviewFill = {
  id: string; accountAddress: string; marketId: string | null; marketIdentityStatus: "RESOLVED" | "AMBIGUOUS";
  coin: string; side: ReviewFillSide; direction: string | null; price: number | null; size: number | null;
  startPosition: number | null; closedPnl: number | null; fee: number | null; feeToken: string | null;
  occurredAt: string | null; source: "HYPERLIQUID";
};

export type TradeReviewCampaignEvent = {
  fillId: string; occurredAt: string; kind: CampaignEventKind; price: number | null; size: number | null;
  positionBefore: number | null; positionAfter: number | null;
};

export type TradeReviewCampaign = {
  id: string; accountAddress: string; marketId: string; side: ReviewSide; openedAt: string; closedAt: string | null;
  fillIds: string[]; events: TradeReviewCampaignEvent[]; startedBeforeCoverage: boolean; netResult: number | null;
  realizedPnl: number | null; fees: number | null; resultR: number | null; reviewType: ReviewType;
  dataCompleteness: ReviewDataCompleteness;
};

export type ReplayCandle = {
  marketId: string; interval: ReplayInterval; startedAt: string; closedAt: string;
  open: number | null; high: number | null; low: number | null; close: number | null;
  volume: number | null; trades: number | null;
};

export type TimeframeReplayState = {
  interval: ReplayInterval; candleCount: number; latestClosedAt: string | null; close: number | null;
  previousClose: number | null; ema20: number | null; atr14: number | null; prior20High: number | null; prior20Low: number | null;
  recentCloses: number[]; recentHighs: number[]; recentLows: number[];
};

export type ReplayMarketState = {
  asOf: string; timeframes: Record<ReplayInterval, TimeframeReplayState>; completeThrough: string | null;
  causalCandleCount: number;
};

export type RuleFamilyCoverage = {
  ruleId: RuleFamilyId; label: string; state: RuleCoverageState; eligibleEvents: number;
  compliantEvents: number; deviations: number; explanation: string;
};

export type PerpStrategyDecision = {
  side: ReviewSide; strategyVersion: string; strategyConfigVersion: string; evaluatedAt: string;
  action: PerpRecommendationAction; setupClass: PerpSetupClass; entryZone: { low: number; high: number } | null;
  structuralStop: number | null; targets: number[]; partialPct: number | null; reasonCodes: string[];
  blockingReasonCodes: string[]; cancellationConditions: string[]; marketState: ReplayMarketState;
  ruleCoverage: RuleFamilyCoverage[];
};

/** Append-only contemporaneous decision. `side` is part of matching identity. */
export type TradeReviewRecommendation = {
  id: string; accountAddress: string; marketId: string; side: ReviewSide; campaignId: string | null;
  recordedAt: string; validFrom: string; expiresAt: string | null; cancelledAt: string | null;
  strategyVersion: string; strategyConfigVersion: string; action: PerpRecommendationAction; setupClass: PerpSetupClass;
  entryZone: { low: number; high: number } | null; momentumTrigger: string | null; structuralStop: number | null;
  structuralInvalidation: string | null; targets: number[]; partialPct: number | null; accountValue: number | null;
  positionRisk: number | null; entryRisk: number | null; campaignRisk: number | null; bookRisk: number | null;
  incrementalRisk: number | null; macroState: string | null; marketContext: ReplayMarketState | null;
  reasonCodes: string[]; blockingReasonCodes: string[]; cancellationConditions: string[]; responseWindowMs: number | null;
  fingerprint: string;
};

export type TradeReviewFinding<T extends string> = {
  type: T; fillId: string | null; recommendationId: string | null; occurredAt: string | null;
  values: Record<string, number | string | null>;
};

export type EventReplay = {
  event: TradeReviewCampaignEvent; evidenceType: "CONTEMPORANEOUS" | "RECONSTRUCTED";
  recommendationId: string | null; decision: PerpStrategyDecision | null; ruleCoverage: RuleFamilyCoverage[];
};

export type ExcursionMetric = { absolute: number; percent: number | null; atr: number | null; r: number | null };

export type RuleAdherence = { ruleId: string; label: string; eligibleEvents: number; compliantEvents: number; deviations: number };
export type RulePerformance = {
  setupClass: Exclude<PerpSetupClass, null>; campaignCount: number; winRate: number | null; averageR: number | null;
  medianR: number | null; expectancyR: number | null; averageMaePct: number | null; averageMfePct: number | null;
  complianceRate: number | null; possibleStrategyProblem: boolean;
};

export type TradeReview = {
  id: string; campaignId: string; reviewedAt: string; reviewEngineVersion: string; strategyVersion: string | null; strategyConfigVersion: string | null;
  reviewType: ReviewType; dataCompleteness: ReviewDataCompleteness; processClassification: ProcessClassification;
  processGrade: ProcessGrade; coverage: RuleFamilyCoverage[]; gradedApplicableRules: number; applicableRules: number;
  deviations: TradeReviewFinding<TradeReviewDeviationType>[]; strengths: TradeReviewFinding<TradeReviewStrengthType>[];
  ruleAdherence: RuleAdherence[]; eventReplays: EventReplay[]; resultR: number | null; estimatedProcessLeakR: number | null;
  mae: ExcursionMetric | null; mfe: ExcursionMetric | null; behavioral: BehavioralReview; limitations: string[]; inputFingerprint: string;
};

export type TradeEventDecisionLink = { tradeEventId: string; recommendationId: string; linkedAt: string };

export type TradeReviewDashboard = {
  campaigns: TradeReviewCampaign[]; reviews: TradeReview[]; totalCampaigns: number; reviewedCampaigns: number;
  reconstructedCampaigns: number; partialReconstructedCampaigns: number; notGradableCampaigns: number;
  currentStrategyVersion: string; implementedRuleFamilies: number;
  recurringMistakes: Array<{ type: TradeReviewDeviationType; count: number; campaignsAffected: number; relevantSampleSize: number }>;
  strengths: Array<{ type: TradeReviewStrengthType; count: number; campaignsAffected: number; relevantSampleSize: number }>;
  biggestLeak: { type: TradeReviewDeviationType; count: number; reminder: string } | null;
  strongestBehavior: { type: TradeReviewStrengthType; count: number } | null;
  ruleCoverage: RuleFamilyCoverage[]; ruleAdherence: RuleAdherence[]; rulePerformance: RulePerformance[];
  maeMfeCampaigns: number; estimatedProcessLeakR: number | null; limitations: string[]; lastSyncedAt: string | null;
  behavioralGradedCampaigns: number; behavioralGradeDistribution: Array<{ grade: BehavioralGrade; campaignCount: number }>;
  averageBehavioralGrade: BehavioralGrade; averageBehavioralScore: number | null;
  behavioralMistakes: Array<{ type: BehavioralFindingType; severity: "MINOR_MISTAKE" | "MAJOR_MISTAKE"; count: number; campaignsAffected: number; totalObservedImpact: number | null }>;
  behavioralPositives: Array<{ type: BehavioralFindingType; count: number; campaignsAffected: number }>;
  largestHistoricalBehavioralImpact: { type: BehavioralFindingType; severity: "MINOR_MISTAKE" | "MAJOR_MISTAKE"; totalObservedImpact: number } | null;
  behavioralGradeByMarket: BehavioralGradeCohort[]; behavioralGradeBySide: BehavioralGradeCohort[];
  behavioralGradeBySizeBucket: BehavioralGradeCohort[]; behavioralGradeOverTime: BehavioralGradeCohort[];
};

export type BehavioralGradeCohort = {
  cohort: string; campaignCount: number; averageScore: number | null; averageGrade: BehavioralGrade;
  gradeDistribution: Array<{ grade: BehavioralGrade; campaignCount: number }>;
};
