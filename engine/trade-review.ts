import type {
  BehavioralEvidenceCoverage, BehavioralFinding, BehavioralFindingSeverity, BehavioralFindingType, BehavioralGrade,
  BehavioralReview, CampaignEventKind, EventReplay, PerpSetupClass, ProcessGrade, ReplayCandle, ReviewFillSide, ReviewSide,
  RuleAdherence, RuleFamilyCoverage, RulePerformance, TradeReview, TradeReviewCampaign, TradeReviewCampaignEvent,
  TradeReviewDashboard, TradeReviewDeviationType, TradeReviewFill, TradeReviewFinding, TradeReviewRecommendation,
  TradeReviewStrengthType,
} from "@/data/trade-review";
import { BEHAVIORAL_REVIEW_VERSION, PERP_STRATEGY_VERSION, TRADE_REVIEW_ENGINE_VERSION } from "@/data/trade-review";
import {
  buildReplayMarketState, CE_PERPS_V1_POLICY, decisionIsValid, evaluatePerpState,
  type PerpStrategyPolicy,
} from "@/engine/perp-strategy";

const HOUR_MS = 60 * 60 * 1000;
const MIN_GRADE_COVERAGE = 0.5;

function finite(value: number | null): value is number { return value !== null && Number.isFinite(value); }
function directionFor(position: number): ReviewSide | null { return position > 0 ? "LONG" : position < 0 ? "SHORT" : null; }
function signedDelta(side: ReviewFillSide, size: number | null): number | null {
  if (!finite(size)) return null;
  return side === "BUY" ? size : side === "SELL" ? -size : null;
}
function campaignId(account: string, market: string, side: ReviewSide, openedAt: string): string {
  return `campaign:${account}:${market}:${side}:${openedAt}`;
}
function eventKind(before: number | null, after: number | null): CampaignEventKind {
  if (before === null || after === null) return "UNRESOLVED";
  const beforeSide = directionFor(before); const afterSide = directionFor(after);
  if (!beforeSide && afterSide) return "ENTRY";
  if (beforeSide && !afterSide) return "EXIT";
  if (beforeSide && afterSide && beforeSide !== afterSide) return "REVERSAL";
  if (beforeSide && afterSide && Math.abs(after) > Math.abs(before)) return "ADD";
  if (beforeSide && afterSide && Math.abs(after) < Math.abs(before)) return "PARTIAL";
  return "UNRESOLVED";
}

type MutableCampaign = Omit<TradeReviewCampaign, "fillIds" | "events" | "netResult" | "realizedPnl" | "fees" | "resultR" | "dataCompleteness"> & {
  fillIds: string[]; events: TradeReviewCampaignEvent[]; realizedPnl: number; fees: number;
  allPnlKnown: boolean; allFeesKnown: boolean; allPositionsKnown: boolean;
};

/** Reconstructs exact account + market + direction campaigns from signed fill transitions. */
export function reconstructCampaigns(fills: TradeReviewFill[]): TradeReviewCampaign[] {
  const ordered = fills.filter((fill) => fill.marketId && fill.marketIdentityStatus === "RESOLVED" && fill.occurredAt)
    .slice().sort((a, b) => `${a.occurredAt}:${a.id}`.localeCompare(`${b.occurredAt}:${b.id}`));
  const active = new Map<string, MutableCampaign>(); const campaigns: MutableCampaign[] = [];
  const expectedAfter = new Map<string, number>();
  const begin = (fill: TradeReviewFill, side: ReviewSide, openedAt: string, preCoverage: boolean): MutableCampaign => {
    const item: MutableCampaign = {
      id: campaignId(fill.accountAddress, fill.marketId!, side, openedAt), accountAddress: fill.accountAddress,
      marketId: fill.marketId!, side, openedAt, closedAt: null, fillIds: [], events: [], startedBeforeCoverage: preCoverage,
      reviewType: preCoverage ? "PARTIAL_RECONSTRUCTED" : "RECONSTRUCTED", realizedPnl: 0, fees: 0,
      allPnlKnown: true, allFeesKnown: true, allPositionsKnown: !preCoverage,
    };
    campaigns.push(item); active.set(`${fill.accountAddress}:${fill.marketId}:${side}`, item); return item;
  };
  const append = (campaign: MutableCampaign, fill: TradeReviewFill, kind: CampaignEventKind, before: number | null, after: number | null) => {
    campaign.fillIds.push(fill.id);
    campaign.events.push({ fillId: fill.id, occurredAt: fill.occurredAt!, kind, price: fill.price, size: fill.size, positionBefore: before, positionAfter: after });
    if (finite(fill.closedPnl)) campaign.realizedPnl += fill.closedPnl; else campaign.allPnlKnown = false;
    if (finite(fill.fee)) campaign.fees += fill.fee; else campaign.allFeesKnown = false;
    if (before === null || after === null) campaign.allPositionsKnown = false;
  };
  for (const fill of ordered) {
    const delta = signedDelta(fill.side, fill.size); const before = finite(fill.startPosition) ? fill.startPosition : null;
    const after = before !== null && delta !== null ? before + delta : null;
    const beforeSide = before === null ? null : directionFor(before); const afterSide = after === null ? null : directionFor(after);
    const kind = eventKind(before, after); const timestamp = fill.occurredAt!;
    const marketKey = `${fill.accountAddress}:${fill.marketId}`;
    const expected = expectedAfter.get(marketKey);
    const discontinuous = expected !== undefined && before !== null && Math.abs(before - expected) > 1e-9;
    const touched: MutableCampaign[] = [];
    if (beforeSide) {
      const key = `${fill.accountAddress}:${fill.marketId}:${beforeSide}`;
      const campaign = active.get(key) ?? begin(fill, beforeSide, timestamp, true);
      append(campaign, fill, kind, before, after);
      touched.push(campaign);
      if (!afterSide || afterSide !== beforeSide) { campaign.closedAt = timestamp; active.delete(key); }
    }
    if (afterSide && (!beforeSide || afterSide !== beforeSide)) {
      const key = `${fill.accountAddress}:${fill.marketId}:${afterSide}`;
      const campaign = active.get(key) ?? begin(fill, afterSide, timestamp, false);
      append(campaign, fill, "ENTRY", beforeSide ? 0 : before, after);
      touched.push(campaign);
    }
    if ((before === null || after === null) && (beforeSide ?? afterSide)) {
      const side = (beforeSide ?? afterSide)!; const key = `${fill.accountAddress}:${fill.marketId}:${side}`;
      const campaign = active.get(key) ?? begin(fill, side, timestamp, true);
      append(campaign, fill, "UNRESOLVED", before, after);
      touched.push(campaign);
    }
    if (discontinuous) for (const campaign of touched) campaign.allPositionsKnown = false;
    if (after !== null) expectedAfter.set(marketKey, after);
    else expectedAfter.delete(marketKey);
  }
  return campaigns.map((campaign) => {
    const hasUnresolvedEvents = campaign.events.some((event) => event.kind === "UNRESOLVED");
    const partial = campaign.startedBeforeCoverage || !campaign.allPositionsKnown || hasUnresolvedEvents;
    const realizedPnl = campaign.allPnlKnown ? campaign.realizedPnl : null;
    const fees = campaign.allFeesKnown ? campaign.fees : null;
    const reviewType: TradeReviewCampaign["reviewType"] = partial ? "PARTIAL_RECONSTRUCTED" : "RECONSTRUCTED";
    const dataCompleteness: TradeReviewCampaign["dataCompleteness"] = partial ? "PARTIAL_REVIEW" : "FULL_REVIEW";
    return {
      id: campaign.id, accountAddress: campaign.accountAddress, marketId: campaign.marketId, side: campaign.side,
      openedAt: campaign.openedAt, closedAt: campaign.closedAt, fillIds: campaign.fillIds, events: campaign.events,
      startedBeforeCoverage: campaign.startedBeforeCoverage, realizedPnl, fees,
      netResult: realizedPnl !== null && fees !== null ? realizedPnl - fees : null, resultR: null,
      reviewType, dataCompleteness,
    };
  }).sort((a, b) => b.openedAt.localeCompare(a.openedAt));
}

export function stableFingerprint(value: unknown): string {
  const canonical = JSON.stringify(value, (_key, item) => item && typeof item === "object" && !Array.isArray(item)
    ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b))) : item);
  let hash = 2166136261;
  for (let index = 0; index < canonical.length; index += 1) {
    hash ^= canonical.charCodeAt(index); hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

function material(kind: CampaignEventKind): boolean { return ["ENTRY", "ADD", "PARTIAL", "EXIT"].includes(kind); }
function recommendationFor(event: TradeReviewCampaignEvent, campaign: TradeReviewCampaign, recommendations: TradeReviewRecommendation[]): TradeReviewRecommendation | null {
  return recommendations.filter((item) => item.accountAddress === campaign.accountAddress && item.marketId === campaign.marketId
    && item.side === campaign.side && decisionIsValid(item, campaign.side, event.occurredAt))
    .sort((a, b) => b.recordedAt.localeCompare(a.recordedAt))[0] ?? null;
}
function finding<T extends string>(type: T, event: TradeReviewCampaignEvent | null, recommendationId: string | null, values: Record<string, number | string | null>): TradeReviewFinding<T> {
  return { type, fillId: event?.fillId ?? null, recommendationId, occurredAt: event?.occurredAt ?? null, values };
}
function gradeFor(count: number): ProcessGrade { return count === 0 ? "A" : count === 1 ? "B" : count === 2 ? "C" : count === 3 ? "D" : "F"; }
function withinZone(event: TradeReviewCampaignEvent, recommendation: TradeReviewRecommendation): boolean {
  return !!recommendation.entryZone && finite(event.price) && event.price >= recommendation.entryZone.low && event.price <= recommendation.entryZone.high;
}

function baseCoverage(campaign: TradeReviewCampaign): RuleFamilyCoverage[] {
  const has = (kind: CampaignEventKind) => campaign.events.some((event) => event.kind === kind);
  const row = (ruleId: RuleFamilyCoverage["ruleId"], label: string, state: RuleFamilyCoverage["state"], explanation: string, eligibleEvents: number): RuleFamilyCoverage =>
    ({ ruleId, label, state, explanation, eligibleEvents, compliantEvents: 0, deviations: 0 });
  return [
    row("ENTRY_QUALITY", "Entry quality", has("ENTRY") ? "IMPLEMENTATION_MISSING" : "NOT_APPLICABLE", "Awaiting event evidence.", has("ENTRY") ? 1 : 0),
    row("HTF_ALIGNMENT", "HTF alignment", has("ENTRY") || has("ADD") ? "IMPLEMENTATION_MISSING" : "NOT_APPLICABLE", "Awaiting event evidence.", has("ENTRY") || has("ADD") ? 1 : 0),
    row("ADD_BEHAVIOR", "Add behavior", has("ADD") ? "IMPLEMENTATION_MISSING" : "NOT_APPLICABLE", "Awaiting event evidence.", has("ADD") ? 1 : 0),
    row("INVALIDATION", "Invalidation behavior", has("EXIT") ? "IMPLEMENTATION_MISSING" : "NOT_APPLICABLE", "Awaiting event evidence.", has("EXIT") ? 1 : 0),
    row("EXIT_BEHAVIOR", "Exit behavior", has("EXIT") ? "IMPLEMENTATION_MISSING" : "NOT_APPLICABLE", "Awaiting event evidence.", has("EXIT") ? 1 : 0),
    row("PARTIALS", "Partials", has("PARTIAL") ? "IMPLEMENTATION_MISSING" : "NOT_APPLICABLE", "Awaiting event evidence.", has("PARTIAL") ? 1 : 0),
    row("STOP_MANAGEMENT", "Stop management", "DATA_MISSING", "Historical order amendments are unavailable.", 1),
    row("BOOK_RISK", "Book risk", "DATA_MISSING", "Historical book risk is unavailable.", has("ENTRY") || has("ADD") ? 1 : 0),
    row("MACRO_COMPLIANCE", "Macro compliance", "DATA_MISSING", "Historical macro permission is unavailable.", has("ENTRY") || has("ADD") ? 1 : 0),
  ];
}

const stateRank: Record<RuleFamilyCoverage["state"], number> = {
  GRADED_DEVIATION: 6, GRADED_COMPLIANT: 5, DATA_MISSING: 4, POLICY_OPEN: 3, IMPLEMENTATION_MISSING: 2, NOT_APPLICABLE: 1,
};
function aggregateCoverage(campaign: TradeReviewCampaign, events: EventReplay[]): RuleFamilyCoverage[] {
  const aggregate = new Map(baseCoverage(campaign).map((item) => [item.ruleId, { ...item, eligibleEvents: 0 }]));
  for (const replay of events) for (const rule of replay.ruleCoverage) {
    const current = aggregate.get(rule.ruleId)!;
    current.eligibleEvents += rule.eligibleEvents; current.compliantEvents += rule.compliantEvents; current.deviations += rule.deviations;
    if (stateRank[rule.state] >= stateRank[current.state]) { current.state = rule.state; current.explanation = rule.explanation; }
  }
  return [...aggregate.values()].map((rule) => rule.eligibleEvents === 0 && rule.ruleId !== "STOP_MANAGEMENT"
    ? { ...rule, state: "NOT_APPLICABLE", explanation: "No applicable event is present." } : rule);
}

function findingsFromReplay(event: TradeReviewCampaignEvent, replay: EventReplay, deviations: TradeReviewFinding<TradeReviewDeviationType>[], strengths: TradeReviewFinding<TradeReviewStrengthType>[]) {
  const decision = replay.decision; if (!decision) return;
  const blocked = decision.blockingReasonCodes;
  if (blocked.includes("HTF_CONFLICT")) deviations.push(finding("ENTERED_AGAINST_HTF", event, null, { action: decision.action }));
  if (blocked.includes("CHASED_ENTRY")) deviations.push(finding("CHASED_ENTRY", event, null, { actualPrice: event.price, governingAction: decision.action }));
  if (blocked.includes("CHASED_ADD")) deviations.push(finding("CHASED_ADD", event, null, { actualPrice: event.price, governingAction: decision.action }));
  if (blocked.includes("ADDED_WITHOUT_REPAIR")) deviations.push(finding("ADDED_WITHOUT_REPAIR", event, null, { actualPrice: event.price, governingAction: decision.action }));
  const entryRule = decision.ruleCoverage.find((rule) => rule.ruleId === "ENTRY_QUALITY");
  const addRule = decision.ruleCoverage.find((rule) => rule.ruleId === "ADD_BEHAVIOR");
  if (event.kind === "ENTRY" && entryRule?.state === "GRADED_COMPLIANT") strengths.push(finding(decision.setupClass === "RETEST_HOLD" ? "GOOD_RETEST_ENTRY" : "VALID_STRUCTURAL_ENTRY", event, null, { price: event.price }));
  if (event.kind === "ADD" && addRule?.state === "GRADED_COMPLIANT") strengths.push(finding(decision.setupClass === "STRUCTURAL_REPAIR" ? "VALID_REENTRY_AFTER_FAILED_ATTEMPT" : "VALID_STRUCTURAL_ENTRY", event, null, { price: event.price }));
}

function contemporaneousEventReview(event: TradeReviewCampaignEvent, recommendation: TradeReviewRecommendation, deviations: TradeReviewFinding<TradeReviewDeviationType>[], strengths: TradeReviewFinding<TradeReviewStrengthType>[]): RuleFamilyCoverage[] {
  const coverage = baseCoverage({ events: [event] } as TradeReviewCampaign);
  const update = (id: RuleFamilyCoverage["ruleId"], state: RuleFamilyCoverage["state"], explanation: string, compliant: number, failed: number) => {
    const item = coverage.find((rule) => rule.ruleId === id)!;
    Object.assign(item, { state, explanation, eligibleEvents: 1, compliantEvents: compliant, deviations: failed });
  };
  if (event.kind === "ENTRY" || event.kind === "ADD") {
    const blocked = recommendation.action === "HOLD_NO_ADD" || recommendation.action === "HOLD_ADD_BLOCKED";
    const outside = recommendation.action === "BID_RETEST" && !withinZone(event, recommendation);
    const type = event.kind === "ENTRY" ? "CHASED_ENTRY" : "CHASED_ADD";
    if (blocked || outside) {
      deviations.push(finding(type, event, recommendation.id, { actualPrice: event.price, preferredZoneLow: recommendation.entryZone?.low ?? null, preferredZoneHigh: recommendation.entryZone?.high ?? null, governingAction: recommendation.action }));
      update(event.kind === "ENTRY" ? "ENTRY_QUALITY" : "ADD_BEHAVIOR", "GRADED_DEVIATION", "Actual action conflicted with the valid CE decision.", 0, 1);
    } else {
      update(event.kind === "ENTRY" ? "ENTRY_QUALITY" : "ADD_BEHAVIOR", "GRADED_COMPLIANT", "Actual action complied with the valid CE decision.", 1, 0);
      if (["ADD_NOW", "MOMENTUM_ADD"].includes(recommendation.action)) strengths.push(finding(recommendation.setupClass === "SWEEP_RECLAIM" ? "GOOD_SWEEP_RECLAIM_ENTRY" : recommendation.setupClass === "RETEST_HOLD" ? "GOOD_RETEST_ENTRY" : "VALID_STRUCTURAL_ENTRY", event, recommendation.id, { price: event.price, structuralStop: recommendation.structuralStop }));
    }
    if (recommendation.structuralStop !== null && recommendation.entryRisk !== null) {
      update("STOP_MANAGEMENT", "GRADED_COMPLIANT", "The contemporaneous decision recorded structural invalidation and entry risk.", 1, 0);
      strengths.push(finding("GOOD_RISK_CONTROL", event, recommendation.id, { structuralStop: recommendation.structuralStop, entryRisk: recommendation.entryRisk }));
    }
    if (event.kind === "ADD" && recommendation.reasonCodes.includes("STRUCTURAL_REPAIR_REQUIRED")) {
      deviations.push(finding("ADDED_WITHOUT_REPAIR", event, recommendation.id, { price: event.price, governingAction: recommendation.action }));
      update("ADD_BEHAVIOR", "GRADED_DEVIATION", "The valid CE decision required structural repair.", 0, 1);
    }
  }
  if (event.kind === "PARTIAL") {
    const compliant = recommendation.action === "TAKE_PARTIAL";
    update("PARTIALS", compliant ? "GRADED_COMPLIANT" : "POLICY_OPEN", compliant ? "Partial matched the valid CE decision." : "No deterministic partial instruction applied.", compliant ? 1 : 0, 0);
    if (compliant) strengths.push(finding("GOOD_PARTIAL", event, recommendation.id, { price: event.price }));
  }
  if (event.kind === "EXIT") {
    const compliant = recommendation.action === "EXIT_INVALIDATED";
    update("INVALIDATION", compliant ? "GRADED_COMPLIANT" : "POLICY_OPEN", compliant ? "Exit matched CE invalidation." : "No deterministic exit instruction applied.", compliant ? 1 : 0, 0);
    update("EXIT_BEHAVIOR", compliant ? "GRADED_COMPLIANT" : "POLICY_OPEN", compliant ? "Exit timing matched the valid CE decision." : "No deterministic exit instruction applied.", compliant ? 1 : 0, 0);
    if (compliant) strengths.push(finding("RESPECTED_INVALIDATION", event, recommendation.id, { responseWindowMs: recommendation.responseWindowMs }));
  }
  return coverage;
}

const BEHAVIORAL_GRADES: BehavioralGrade[] = ["A", "B", "C", "D", "F", "INSUFFICIENT_EVIDENCE"];

function directionalMove(side: ReviewSide, from: number, to: number): number {
  return side === "LONG" ? to - from : from - to;
}
function eventSize(event: TradeReviewCampaignEvent): number | null {
  if (finite(event.size)) return Math.abs(event.size);
  if (finite(event.positionBefore) && finite(event.positionAfter)) return Math.abs(event.positionAfter - event.positionBefore);
  return null;
}
function orderedCandles(candles: ReplayCandle[], marketId: string, occurredAt: string): ReplayCandle[] {
  const at = Date.parse(occurredAt);
  return candles.filter((candle) => candle.marketId === marketId && candle.interval === "15m" && Date.parse(candle.closedAt) <= at
    && finite(candle.high) && finite(candle.low) && finite(candle.close))
    .slice().sort((a, b) => a.closedAt.localeCompare(b.closedAt));
}
function campaignCandles(campaign: TradeReviewCampaign, candles: ReplayCandle[]): ReplayCandle[] {
  const end = campaign.closedAt ? Date.parse(campaign.closedAt) : Infinity;
  return candles.filter((candle) => candle.marketId === campaign.marketId && candle.interval === "15m"
    && Date.parse(candle.startedAt) >= Date.parse(campaign.openedAt) && Date.parse(candle.closedAt) <= end
    && finite(candle.high) && finite(candle.low) && finite(candle.close))
    .slice().sort((a, b) => a.startedAt.localeCompare(b.startedAt));
}
function maximumObservedNotional(campaign: TradeReviewCampaign): number | null {
  const values = campaign.events.map((event) => finite(event.price) && finite(event.positionAfter) ? Math.abs(event.price * event.positionAfter) : null)
    .filter((value): value is number => value !== null && Number.isFinite(value));
  return values.length ? Math.max(...values) : null;
}
function historicalSizeMedian(campaign: TradeReviewCampaign, history: TradeReviewCampaign[]): number | null {
  const sizes = history.filter((item) => item.accountAddress === campaign.accountAddress && item.id !== campaign.id)
    .map(maximumObservedNotional).filter((value): value is number => finite(value));
  return sizes.length >= 10 ? median(sizes) : null;
}
function behavioralFinding(type: BehavioralFindingType, severity: BehavioralFindingSeverity, dimension: BehavioralFinding["dimension"], event: TradeReviewCampaignEvent | null, impact: number | null, values: Record<string, number | string | null> = {}): BehavioralFinding {
  const score = severity === "POSITIVE" ? 1 : severity === "MINOR_MISTAKE" ? -1 : severity === "MAJOR_MISTAKE" ? -2 : 0;
  return { type, severity, dimension, fillId: event?.fillId ?? null, occurredAt: event?.occurredAt ?? null, score, impact, values };
}
function behavioralGradeFor(score: number | null, evidenceUnits: number): BehavioralGrade {
  if (score === null || evidenceUnits === 0) return "INSUFFICIENT_EVIDENCE";
  const normalized = score / evidenceUnits;
  if (normalized >= 0.5) return "A";
  if (normalized >= 0.15) return "B";
  if (normalized > -0.15) return "C";
  if (normalized > -0.5) return "D";
  return "F";
}
export function behavioralFindingExplanation(type: BehavioralFindingType): string {
  switch (type) {
    case "STRUCTURAL_ENTRY": return "Initial entry was not materially extended versus the available 15-minute context.";
    case "MODERATELY_EXTENDED_ENTRY": return "Initial entry was moderately extended; this was observed but not penalized.";
    case "CHASED_SUBSTANTIALLY_EXTENDED_ENTRY": return "Initial entry was substantially extended versus the available 15-minute context.";
    case "CONSTRUCTIVE_ADD": return "Additional size was added without a material adverse move from the observed average entry.";
    case "ADD_AFTER_FAVORABLE_MOVEMENT": return "Additional size was added after favorable movement from the observed average entry.";
    case "ADD_AFTER_STABILIZATION": return "Additional size was added after the adverse move showed a short-term stabilization.";
    case "ADDED_WHILE_LOSING": return "Additional size was added while the observed campaign was materially below its average entry without a visible stabilization.";
    case "REPEATED_ADVERSE_EXPANSION": return "The campaign expanded repeatedly while materially below its observed average entry without visible stabilization.";
    case "OVER_EXPANDED_RELATIVE_TO_HISTORY": return "Maximum observed position notional was unusually large versus the account's historical campaign sizes.";
    case "PROFITABLE_PARTIAL": return "A partial exit occurred after favorable movement from the observed average entry.";
    case "NEUTRAL_PARTIAL": return "A partial exit was observed, but available fills do not support judging it as profit capture.";
    case "EXCESSIVE_FILL_CHURN": return "The campaign used an unusually high number of material fills, indicating avoidable churn.";
    case "STRONG_PROFIT_CAPTURE": return "The final exit retained most of the observed favorable excursion.";
    case "NEUTRAL_EXIT": return "The available candle path does not show material profit giveback at the final exit.";
    case "SUBSTANTIAL_MFE_GIVEBACK": return "The final exit gave back a substantial share of the observed favorable excursion.";
    case "SEVERE_MFE_GIVEBACK": return "The final exit gave back most of the observed favorable excursion.";
  }
}
function behavioralSummary(grade: BehavioralGrade, findings: BehavioralFinding[]): string {
  if (grade === "INSUFFICIENT_EVIDENCE") return "No useful behavioral judgment can be made from the observed campaign data.";
  const good = findings.find((item) => item.severity === "POSITIVE");
  const mistake = findings.find((item) => item.severity === "MAJOR_MISTAKE") ?? findings.find((item) => item.severity === "MINOR_MISTAKE");
  if (good && mistake) return `${behavioralFindingExplanation(good.type)} ${behavioralFindingExplanation(mistake.type)}`;
  if (good) return behavioralFindingExplanation(good.type);
  if (mistake) return behavioralFindingExplanation(mistake.type);
  return "Available fill behavior was mixed or neutral; unavailable dimensions were not scored.";
}
function behavioralReview(campaign: TradeReviewCampaign, candles: ReplayCandle[], history: TradeReviewCampaign[]): BehavioralReview {
  const materialEvents = campaign.events.filter((event) => material(event.kind));
  const fillBehaviorAvailable = materialEvents.some((event) => finite(event.price));
  const positionManagementAvailable = materialEvents.filter((event) => finite(event.price)).length >= 2;
  const candleContextAvailable = materialEvents.some((event) => orderedCandles(candles, campaign.marketId, event.occurredAt).length >= 3);
  const evidenceCoverage: BehavioralEvidenceCoverage[] = [
    { area: "FILL_BEHAVIOR", status: fillBehaviorAvailable ? "AVAILABLE" : "UNKNOWN", explanation: fillBehaviorAvailable ? "Observed material fills include execution prices." : "Observed fills do not provide enough price detail for execution behavior." },
    { area: "POSITION_MANAGEMENT", status: positionManagementAvailable ? "AVAILABLE" : "UNKNOWN", explanation: positionManagementAvailable ? "Observed fill sequence supports position-management review." : "Too few priced material fills support position-management review." },
    { area: "CANDLE_CONTEXT", status: candleContextAvailable ? "AVAILABLE" : "UNAVAILABLE", explanation: candleContextAvailable ? "Causal 15-minute candle context is available for at least one action." : "No causal 15-minute candle context is available for the observed actions." },
    { area: "STOP_COMPLIANCE", status: "UNAVAILABLE", explanation: "Historical stop placement and amendments are not available." },
    { area: "BOOK_RISK_COMPLIANCE", status: "UNAVAILABLE", explanation: "Historical book-risk snapshots are not available." },
    { area: "MACRO_COMPLIANCE", status: "UNAVAILABLE", explanation: "Contemporaneous macro permission is not available for this behavioral review." },
  ];
  const findings: BehavioralFinding[] = []; let evidenceUnits = fillBehaviorAvailable ? 1 : 0;
  const entry = materialEvents.find((event) => event.kind === "ENTRY" && finite(event.price));
  if (entry && finite(entry.price)) {
    const context = orderedCandles(candles, campaign.marketId, entry.occurredAt).slice(-20);
    if (context.length >= 3) {
      evidenceUnits += 1;
      const latest = context.at(-1)!; const range = latest.high! - latest.low!;
      const rangePosition = range > 0 ? (campaign.side === "LONG" ? (entry.price - latest.low!) / range : (latest.high! - entry.price) / range) : 0.5;
      const atr = buildReplayMarketState(candles.filter((candle) => candle.marketId === campaign.marketId), entry.occurredAt).timeframes["15m"].atr14;
      const atrExtension = finite(atr) && atr > 0 && finite(latest.close) ? directionalMove(campaign.side, latest.close, entry.price) / atr : null;
      if ((atrExtension !== null && atrExtension >= 1.5) || rangePosition >= 0.95) findings.push(behavioralFinding("CHASED_SUBSTANTIALLY_EXTENDED_ENTRY", "MAJOR_MISTAKE", "ENTRY", entry, atrExtension === null ? null : atrExtension * 100, { atrExtension, rangePosition }));
      else if ((atrExtension !== null && atrExtension >= 0.75) || rangePosition >= 0.8) findings.push(behavioralFinding("MODERATELY_EXTENDED_ENTRY", "NEUTRAL", "ENTRY", entry, null, { atrExtension, rangePosition }));
      else findings.push(behavioralFinding("STRUCTURAL_ENTRY", "POSITIVE", "ENTRY", entry, null, { atrExtension, rangePosition }));
    }
  }
  let averageEntry: number | null = null; let openSize = 0; let adverseAdds = 0;
  for (const event of materialEvents) {
    const size = eventSize(event);
    if ((event.kind === "ENTRY" || event.kind === "ADD") && finite(event.price)) {
      if (event.kind === "ADD" && averageEntry !== null && size !== null && size > 0) {
        evidenceUnits += 1;
        const moveFraction = directionalMove(campaign.side, averageEntry, event.price) / averageEntry;
        const context = orderedCandles(candles, campaign.marketId, event.occurredAt).slice(-3);
        const stabilized = context.length === 3 && finite(context.at(-1)!.close) && finite(context.at(-2)!.close)
          && (campaign.side === "LONG"
            ? context.at(-1)!.close! >= context.at(-2)!.close! && event.price >= Math.min(...context.map((candle) => candle.low!))
            : context.at(-1)!.close! <= context.at(-2)!.close! && event.price <= Math.max(...context.map((candle) => candle.high!)));
        if (moveFraction >= 0.003) findings.push(behavioralFinding("ADD_AFTER_FAVORABLE_MOVEMENT", "POSITIVE", "ADDS", event, null, { movePct: moveFraction * 100 }));
        else if (moveFraction <= -0.003 && stabilized) findings.push(behavioralFinding("ADD_AFTER_STABILIZATION", "POSITIVE", "ADDS", event, null, { movePct: moveFraction * 100 }));
        else if (moveFraction <= -0.003) {
          adverseAdds += 1;
          findings.push(behavioralFinding(adverseAdds > 1 ? "REPEATED_ADVERSE_EXPANSION" : "ADDED_WHILE_LOSING", adverseAdds > 1 ? "MAJOR_MISTAKE" : "MINOR_MISTAKE", "ADDS", event, Math.abs(moveFraction * 100), { movePct: moveFraction * 100 }));
        } else findings.push(behavioralFinding("CONSTRUCTIVE_ADD", "POSITIVE", "ADDS", event, null, { movePct: moveFraction * 100 }));
      }
      if (size !== null && size > 0) {
        averageEntry = averageEntry === null ? event.price : (averageEntry * openSize + event.price * size) / (openSize + size);
        openSize += size;
      }
    } else if ((event.kind === "PARTIAL" || event.kind === "EXIT") && size !== null && size > 0) {
      if (event.kind === "PARTIAL" && averageEntry !== null && finite(event.price)) {
        const moveFraction = directionalMove(campaign.side, averageEntry, event.price) / averageEntry;
        findings.push(behavioralFinding(moveFraction >= 0.003 ? "PROFITABLE_PARTIAL" : "NEUTRAL_PARTIAL", moveFraction >= 0.003 ? "POSITIVE" : "NEUTRAL", "POSITION_MANAGEMENT", event, null, { movePct: moveFraction * 100 }));
      }
      openSize = Math.max(0, openSize - size);
    }
  }
  if (positionManagementAvailable) {
    evidenceUnits += 1;
    if (materialEvents.length >= 8) findings.push(behavioralFinding("EXCESSIVE_FILL_CHURN", "MINOR_MISTAKE", "POSITION_MANAGEMENT", null, null, { materialFills: materialEvents.length }));
  }
  const maximumNotional = maximumObservedNotional(campaign); const peerMedian = historicalSizeMedian(campaign, history);
  const initialNotional = entry && finite(entry.price) && finite(entry.positionAfter) ? Math.abs(entry.price * entry.positionAfter) : null;
  if (maximumNotional !== null && peerMedian !== null && initialNotional !== null) {
    evidenceUnits += 1;
    if (maximumNotional >= peerMedian * 2.5 && maximumNotional >= initialNotional * 2) {
      findings.push(behavioralFinding("OVER_EXPANDED_RELATIVE_TO_HISTORY", "MAJOR_MISTAKE", "ADDS", null, maximumNotional / peerMedian, { maximumNotional, peerMedian, initialNotional }));
    }
  }
  const exit = materialEvents.filter((event) => event.kind === "EXIT" && finite(event.price)).at(-1) ?? null;
  if (entry && exit && finite(entry.price) && finite(exit.price)) {
    const observed = campaignCandles(campaign, candles);
    if (observed.length) {
      evidenceUnits += 1;
      const high = Math.max(...observed.map((candle) => candle.high!)); const low = Math.min(...observed.map((candle) => candle.low!));
      const mfe = campaign.side === "LONG" ? Math.max(0, high - entry.price) : Math.max(0, entry.price - low);
      const capture = Math.max(0, directionalMove(campaign.side, entry.price, exit.price));
      if (mfe / entry.price >= 0.005) {
        const giveback = Math.max(0, (mfe - capture) / mfe);
        if (giveback <= 0.25) findings.push(behavioralFinding("STRONG_PROFIT_CAPTURE", "POSITIVE", "EXIT", exit, null, { givebackPct: giveback * 100, mfePct: mfe / entry.price * 100 }));
        else if (giveback <= 0.5) findings.push(behavioralFinding("NEUTRAL_EXIT", "NEUTRAL", "EXIT", exit, null, { givebackPct: giveback * 100, mfePct: mfe / entry.price * 100 }));
        else if (giveback <= 0.75) findings.push(behavioralFinding("SUBSTANTIAL_MFE_GIVEBACK", "MINOR_MISTAKE", "EXIT", exit, giveback * mfe / entry.price * 100, { givebackPct: giveback * 100, mfePct: mfe / entry.price * 100 }));
        else findings.push(behavioralFinding("SEVERE_MFE_GIVEBACK", "MAJOR_MISTAKE", "EXIT", exit, giveback * mfe / entry.price * 100, { givebackPct: giveback * 100, mfePct: mfe / entry.price * 100 }));
      } else findings.push(behavioralFinding("NEUTRAL_EXIT", "NEUTRAL", "EXIT", exit, null, { mfePct: mfe / entry.price * 100 }));
    }
  }
  const score = evidenceUnits ? findings.reduce((total, item) => total + item.score, 0) : null;
  const grade = behavioralGradeFor(score, evidenceUnits);
  const limitations = [
    "This is an evidence-limited behavioral execution grade, not a Strategy Compliance grade.",
    "Historical stop placement and stop compliance were unavailable and not judged.",
    "Historical book risk and macro compliance were unavailable and not judged.",
  ];
  return { version: BEHAVIORAL_REVIEW_VERSION, grade, score, normalizedScore: score === null ? null : score / evidenceUnits, evidenceUnits, evidenceCoverage, findings, summary: behavioralSummary(grade, findings), limitations };
}

function excursions(campaign: TradeReviewCampaign, candles: ReplayCandle[], entryAtr: number | null, stopDistance: number | null) {
  const entry = campaign.events.find((event) => event.kind === "ENTRY" && finite(event.price))?.price ?? null;
  if (!finite(entry)) return { mae: null, mfe: null };
  const end = campaign.closedAt ? Date.parse(campaign.closedAt) : Infinity;
  const observed = candles.filter((candle) => candle.marketId === campaign.marketId && candle.interval === "15m"
    && Date.parse(candle.startedAt) >= Date.parse(campaign.openedAt) && Date.parse(candle.startedAt) <= end);
  const highs = observed.map((candle) => candle.high).filter((value): value is number => finite(value));
  const lows = observed.map((candle) => candle.low).filter((value): value is number => finite(value));
  if (!highs.length || !lows.length) return { mae: null, mfe: null };
  const adverse = campaign.side === "LONG" ? Math.max(0, entry - Math.min(...lows)) : Math.max(0, Math.max(...highs) - entry);
  const favorable = campaign.side === "LONG" ? Math.max(0, Math.max(...highs) - entry) : Math.max(0, entry - Math.min(...lows));
  const metric = (value: number) => ({ absolute: value, percent: entry ? value / entry * 100 : null, atr: entryAtr && entryAtr > 0 ? value / entryAtr : null, r: stopDistance && stopDistance > 0 ? value / stopDistance : null });
  return { mae: metric(adverse), mfe: metric(favorable) };
}

export type ReviewCampaignOptions = {
  candles?: ReplayCandle[]; reviewedAt?: string; strategyPolicy?: PerpStrategyPolicy; historicalCampaigns?: TradeReviewCampaign[];
};

/** Grades against a valid live decision first, otherwise performs causal replay at every material event. */
export function reviewCampaign(campaign: TradeReviewCampaign, recommendations: TradeReviewRecommendation[], options: ReviewCampaignOptions = {}): TradeReview {
  const candles = options.candles ?? []; const reviewedAt = options.reviewedAt ?? new Date().toISOString();
  const policy = options.strategyPolicy ?? CE_PERPS_V1_POLICY;
  const applicable = campaign.events.filter((event) => material(event.kind));
  const linked = applicable.map((event) => ({ event, recommendation: recommendationFor(event, campaign, recommendations) }));
  const allContemporaneous = applicable.length > 0 && linked.every((item) => item.recommendation);
  const versions = [...new Set(linked.flatMap((item) => item.recommendation ? [item.recommendation.strategyVersion] : []))];
  const useContemporaneous = allContemporaneous && versions.length === 1;
  const limitations: string[] = [];
  if (campaign.startedBeforeCoverage) limitations.push("Campaign began before observed fill coverage; origin state is incomplete.");
  if (campaign.events.some((event) => event.kind === "UNRESOLVED")) limitations.push("At least one signed position transition is unresolved.");
  if (!useContemporaneous) limitations.push("No complete contemporaneous CE decision set exists; decisions are explicitly reconstructed.");
  const deviations: TradeReviewFinding<TradeReviewDeviationType>[] = []; const strengths: TradeReviewFinding<TradeReviewStrengthType>[] = [];
  const eventReplays: EventReplay[] = []; let lastEntryPrice: number | null = null;
  for (const { event, recommendation } of linked) {
    if (useContemporaneous && recommendation) {
      const ruleCoverage = contemporaneousEventReview(event, recommendation, deviations, strengths);
      eventReplays.push({ event, evidenceType: "CONTEMPORANEOUS", recommendationId: recommendation.id, decision: null, ruleCoverage });
    } else {
      const state = buildReplayMarketState(candles.filter((candle) => candle.marketId === campaign.marketId), event.occurredAt);
      const decision = evaluatePerpState({
        side: campaign.side, eventKind: event.kind, eventPrice: event.price, lastEntryPrice,
        marketState: state, positionBefore: event.positionBefore, accountValue: null, positionRisk: null,
        campaignRisk: null, bookRisk: null, macroState: null, strategyVersion: policy.version,
      }, policy);
      const replay = { event, evidenceType: "RECONSTRUCTED" as const, recommendationId: null, decision, ruleCoverage: decision.ruleCoverage };
      eventReplays.push(replay); findingsFromReplay(event, replay, deviations, strengths);
    }
    if ((event.kind === "ENTRY" || event.kind === "ADD") && finite(event.price)) lastEntryPrice = event.price;
  }
  if (useContemporaneous) {
    for (const recommendation of recommendations.filter((item) => item.accountAddress === campaign.accountAddress && item.marketId === campaign.marketId && item.side === campaign.side && item.action === "EXIT_INVALIDATED")) {
      const deadline = Date.parse(recommendation.recordedAt) + (recommendation.responseWindowMs ?? HOUR_MS);
      if (deadline < Date.parse(campaign.openedAt) || (campaign.closedAt && Date.parse(campaign.closedAt) < Date.parse(recommendation.recordedAt))) continue;
      const exit = campaign.events.find((event) => event.kind === "EXIT" && Date.parse(event.occurredAt) >= Date.parse(recommendation.recordedAt) && Date.parse(event.occurredAt) <= deadline);
      if (!exit) deviations.push(finding("IGNORED_INVALIDATION", null, recommendation.id, { deadline: new Date(deadline).toISOString(), responseWindowMs: recommendation.responseWindowMs }));
    }
  }
  const coverage = aggregateCoverage(campaign, eventReplays);
  const applicableRules = coverage.filter((rule) => rule.state !== "NOT_APPLICABLE").length;
  const gradedApplicableRules = coverage.filter((rule) => rule.state === "GRADED_COMPLIANT" || rule.state === "GRADED_DEVIATION").length;
  const marketEvidence = eventReplays.some((replay) => (replay.decision?.marketState.causalCandleCount ?? 0) > 0);
  const enoughCoverage = applicableRules > 0 && gradedApplicableRules / applicableRules >= MIN_GRADE_COVERAGE;
  let reviewType: TradeReview["reviewType"] = useContemporaneous ? "CONTEMPORANEOUS" : enoughCoverage && !campaign.startedBeforeCoverage ? "RECONSTRUCTED" : marketEvidence ? "PARTIAL_RECONSTRUCTED" : "NOT_GRADABLE";
  if (useContemporaneous && campaign.startedBeforeCoverage) reviewType = "PARTIAL_RECONSTRUCTED";
  const dataCompleteness = reviewType === "CONTEMPORANEOUS" || reviewType === "RECONSTRUCTED" ? "FULL_REVIEW" : reviewType === "NOT_GRADABLE" ? "NOT_GRADABLE" : "PARTIAL_REVIEW";
  const processGrade: ProcessGrade = enoughCoverage ? gradeFor(deviations.length) : marketEvidence || useContemporaneous ? "PARTIAL_REVIEW" : "NOT_GRADABLE";
  const profitable = campaign.netResult !== null && campaign.netResult >= 0;
  const processClassification: TradeReview["processClassification"] = processGrade === "NOT_GRADABLE" ? "NOT_GRADABLE" : processGrade === "PARTIAL_REVIEW" ? "PARTIAL_REVIEW"
    : deviations.length ? (profitable ? "PROCESS_VIOLATION_PROFITABLE_OUTCOME" : "PROCESS_VIOLATION_LOSING_OUTCOME")
      : profitable ? "COMPLIANT_WIN" : "VALID_LOSS";
  const firstRecommendation = linked.find((item) => item.event.kind === "ENTRY" && item.recommendation)?.recommendation ?? null;
  const initialRisk = firstRecommendation?.entryRisk ?? null;
  const resultR = campaign.netResult !== null && finite(initialRisk) && initialRisk > 0 ? campaign.netResult / initialRisk : null;
  if (processGrade === "A" && campaign.closedAt && campaign.netResult !== null && campaign.netResult < 0) strengths.push(finding("VALID_LOSS", null, null, { netResult: campaign.netResult, resultR }));
  const firstEntry = campaign.events.find((event) => event.kind === "ENTRY" && finite(event.price));
  const entryState = firstEntry ? buildReplayMarketState(candles.filter((candle) => candle.marketId === campaign.marketId), firstEntry.occurredAt) : null;
  const stopDistance = firstEntry && firstRecommendation?.structuralStop !== null && firstRecommendation?.structuralStop !== undefined && finite(firstEntry.price)
    ? Math.abs(firstEntry.price - firstRecommendation.structuralStop) : null;
  const { mae, mfe } = excursions(campaign, candles, entryState?.timeframes["15m"].atr14 ?? null, stopDistance);
  const behavioral = behavioralReview(campaign, candles, options.historicalCampaigns ?? [campaign]);
  if (!mae || !mfe) limitations.push("MAE/MFE unavailable because campaign-period 15m candle coverage is incomplete.");
  if (!enoughCoverage && reviewType !== "NOT_GRADABLE") limitations.push(`Letter grade withheld: ${gradedApplicableRules} of ${applicableRules} applicable rule families are graded; minimum coverage is ${Math.round(MIN_GRADE_COVERAGE * 100)}%.`);
  const inputFingerprint = stableFingerprint({
    reviewEngineVersion: TRADE_REVIEW_ENGINE_VERSION,
    campaign, recommendationIds: linked.map((item) => item.recommendation?.id ?? null),
    candleKeys: candles.filter((candle) => candle.marketId === campaign.marketId).map((candle) => [candle.interval, candle.startedAt, candle.closedAt, candle.open, candle.high, candle.low, candle.close]),
    behavioral,
    strategyVersion: useContemporaneous ? versions[0] : policy.version, strategyConfigVersion: useContemporaneous ? firstRecommendation?.strategyConfigVersion : policy.configVersion,
  });
  const strategyVersion = useContemporaneous ? versions[0] : policy.version;
  const strategyConfigVersion = useContemporaneous ? firstRecommendation?.strategyConfigVersion ?? null : policy.configVersion;
  const id = `review:${campaign.id}:${strategyVersion}:${inputFingerprint}`;
  return {
    id, campaignId: campaign.id, reviewedAt, reviewEngineVersion: TRADE_REVIEW_ENGINE_VERSION, strategyVersion, strategyConfigVersion, reviewType, dataCompleteness,
    processClassification, processGrade, coverage, gradedApplicableRules, applicableRules, deviations, strengths,
    ruleAdherence: coverage.filter((rule) => rule.eligibleEvents > 0).map((rule) => ({ ruleId: rule.ruleId, label: rule.label, eligibleEvents: rule.eligibleEvents, compliantEvents: rule.compliantEvents, deviations: rule.deviations })),
    eventReplays, resultR, estimatedProcessLeakR: null, mae, mfe, behavioral, limitations, inputFingerprint,
  };
}

function aggregateRuleAdherence(reviews: TradeReview[]): RuleAdherence[] {
  const map = new Map<string, RuleAdherence>();
  for (const review of reviews) for (const rule of review.ruleAdherence) {
    const current = map.get(rule.ruleId) ?? { ...rule, eligibleEvents: 0, compliantEvents: 0, deviations: 0 };
    current.eligibleEvents += rule.eligibleEvents; current.compliantEvents += rule.compliantEvents; current.deviations += rule.deviations; map.set(rule.ruleId, current);
  }
  return [...map.values()];
}
function aggregateRuleCoverage(reviews: TradeReview[]): RuleFamilyCoverage[] {
  const map = new Map<string, RuleFamilyCoverage>();
  for (const review of reviews) for (const rule of review.coverage) {
    const current = map.get(rule.ruleId) ?? { ...rule, eligibleEvents: 0, compliantEvents: 0, deviations: 0 };
    current.eligibleEvents += rule.eligibleEvents; current.compliantEvents += rule.compliantEvents; current.deviations += rule.deviations;
    if (stateRank[rule.state] >= stateRank[current.state]) { current.state = rule.state; current.explanation = rule.explanation; }
    map.set(rule.ruleId, current);
  }
  return [...map.values()];
}
function median(values: number[]): number | null {
  if (!values.length) return null; const sorted = values.slice().sort((a, b) => a - b); const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}
function mean(values: number[]): number | null { return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null; }
function behavioralDistribution(reviews: BehavioralReview[]): Array<{ grade: BehavioralGrade; campaignCount: number }> {
  return BEHAVIORAL_GRADES.map((grade) => ({ grade, campaignCount: reviews.filter((review) => review.grade === grade).length }));
}
function behavioralCohorts(entries: Array<{ campaign: TradeReviewCampaign; review: BehavioralReview; cohort: string }>) {
  const groups = new Map<string, Array<{ campaign: TradeReviewCampaign; review: BehavioralReview }>>();
  for (const entry of entries) groups.set(entry.cohort, [...(groups.get(entry.cohort) ?? []), entry]);
  return [...groups.entries()].map(([cohort, items]) => {
    const reviews = items.map((item) => item.review); const averageScore = mean(reviews.map((review) => review.normalizedScore).filter((value): value is number => finite(value)));
    return { cohort, campaignCount: reviews.length, averageScore, averageGrade: behavioralGradeFor(averageScore, averageScore === null ? 0 : 1), gradeDistribution: behavioralDistribution(reviews) };
  }).sort((a, b) => b.campaignCount - a.campaignCount || a.cohort.localeCompare(b.cohort));
}
function quarter(iso: string): string {
  const date = new Date(iso); if (!Number.isFinite(date.getTime())) return "UNKNOWN_TIME";
  return `${date.getUTCFullYear()} Q${Math.floor(date.getUTCMonth() / 3) + 1}`;
}
function behavioralAnalytics(campaigns: TradeReviewCampaign[], reviews: TradeReview[]) {
  const campaignById = new Map(campaigns.map((campaign) => [campaign.id, campaign]));
  const entries = reviews.flatMap((review) => {
    const behavioral = review.behavioral; const campaign = campaignById.get(review.campaignId);
    return behavioral && campaign && behavioral.grade !== "INSUFFICIENT_EVIDENCE" ? [{ campaign, review: behavioral }] : [];
  });
  const behavioralReviews = entries.map((entry) => entry.review);
  const behavioralMistakeMap = new Map<BehavioralFindingType, { severity: "MINOR_MISTAKE" | "MAJOR_MISTAKE"; count: number; campaigns: Set<string>; impact: number; impacted: number }>();
  const positiveMap = new Map<BehavioralFindingType, { count: number; campaigns: Set<string> }>();
  for (const { campaign, review } of entries) for (const finding of review.findings) {
    if (finding.severity === "MINOR_MISTAKE" || finding.severity === "MAJOR_MISTAKE") {
      const current = behavioralMistakeMap.get(finding.type) ?? { severity: finding.severity, count: 0, campaigns: new Set<string>(), impact: 0, impacted: 0 };
      current.count += 1; current.campaigns.add(campaign.id);
      if (finding.impact !== null && Number.isFinite(finding.impact)) { current.impact += finding.impact; current.impacted += 1; }
      behavioralMistakeMap.set(finding.type, current);
    }
    if (finding.severity === "POSITIVE") {
      const current = positiveMap.get(finding.type) ?? { count: 0, campaigns: new Set<string>() };
      current.count += 1; current.campaigns.add(campaign.id); positiveMap.set(finding.type, current);
    }
  }
  const behavioralMistakes = [...behavioralMistakeMap].map(([type, value]) => ({ type, severity: value.severity, count: value.count, campaignsAffected: value.campaigns.size, totalObservedImpact: value.impacted ? value.impact : null }))
    .sort((a, b) => b.count - a.count || a.type.localeCompare(b.type));
  const behavioralPositives = [...positiveMap].map(([type, value]) => ({ type, count: value.count, campaignsAffected: value.campaigns.size }))
    .sort((a, b) => b.count - a.count || a.type.localeCompare(b.type));
  const largestHistoricalBehavioralImpact = behavioralMistakes.filter((item) => item.totalObservedImpact !== null)
    .sort((a, b) => (b.totalObservedImpact ?? 0) - (a.totalObservedImpact ?? 0))[0] ?? null;
  const notionals = entries.map((entry) => maximumObservedNotional(entry.campaign)).filter((value): value is number => finite(value)).sort((a, b) => a - b);
  const lower = notionals.length ? notionals[Math.floor((notionals.length - 1) / 3)] : null;
  const upper = notionals.length ? notionals[Math.ceil((notionals.length - 1) * 2 / 3)] : null;
  const sizeBucket = (campaign: TradeReviewCampaign): string => {
    const value = maximumObservedNotional(campaign);
    if (value === null || lower === null || upper === null) return "SIZE_UNKNOWN";
    if (lower === upper) return "MEDIUM";
    return value <= lower ? "SMALL" : value <= upper ? "MEDIUM" : "LARGE";
  };
  const averageBehavioralScore = mean(behavioralReviews.map((review) => review.normalizedScore).filter((value): value is number => finite(value)));
  return {
    behavioralGradedCampaigns: behavioralReviews.length,
    behavioralGradeDistribution: behavioralDistribution(behavioralReviews),
    averageBehavioralGrade: behavioralGradeFor(averageBehavioralScore, averageBehavioralScore === null ? 0 : 1), averageBehavioralScore,
    behavioralMistakes, behavioralPositives,
    largestHistoricalBehavioralImpact: largestHistoricalBehavioralImpact && largestHistoricalBehavioralImpact.totalObservedImpact !== null
      ? { type: largestHistoricalBehavioralImpact.type, severity: largestHistoricalBehavioralImpact.severity, totalObservedImpact: largestHistoricalBehavioralImpact.totalObservedImpact } : null,
    behavioralGradeByMarket: behavioralCohorts(entries.map((entry) => ({ ...entry, cohort: entry.campaign.marketId }))),
    behavioralGradeBySide: behavioralCohorts(entries.map((entry) => ({ ...entry, cohort: entry.campaign.side }))),
    behavioralGradeBySizeBucket: behavioralCohorts(entries.map((entry) => ({ ...entry, cohort: sizeBucket(entry.campaign) }))),
    behavioralGradeOverTime: behavioralCohorts(entries.map((entry) => ({ ...entry, cohort: quarter(entry.campaign.openedAt) }))),
  };
}
function performance(campaigns: TradeReviewCampaign[], reviews: TradeReview[]): RulePerformance[] {
  const byCampaign = new Map(campaigns.map((item) => [item.id, item]));
  const groups = new Map<Exclude<PerpSetupClass, null>, TradeReview[]>();
  for (const review of reviews) {
    if (!["A", "B", "C", "D", "F"].includes(review.processGrade)) continue;
    const setup = review.eventReplays.find((item) => item.decision?.setupClass)?.decision?.setupClass;
    if (setup) groups.set(setup, [...(groups.get(setup) ?? []), review]);
  }
  return [...groups.entries()].map(([setupClass, items]) => {
    const r = items.map((item) => item.resultR).filter((value): value is number => finite(value));
    const mae = items.map((item) => item.mae?.percent ?? null).filter((value): value is number => finite(value));
    const mfe = items.map((item) => item.mfe?.percent ?? null).filter((value): value is number => finite(value));
    const outcomes = items.map((item) => byCampaign.get(item.campaignId)?.netResult ?? null).filter((value): value is number => finite(value));
    const adherence = items.flatMap((item) => item.ruleAdherence); const eligible = adherence.reduce((sum, item) => sum + item.eligibleEvents, 0);
    const compliant = adherence.reduce((sum, item) => sum + item.compliantEvents, 0); const averageR = mean(r);
    return { setupClass, campaignCount: items.length, winRate: outcomes.length ? outcomes.filter((value) => value > 0).length / outcomes.length : null,
      averageR, medianR: median(r), expectancyR: averageR, averageMaePct: mean(mae), averageMfePct: mean(mfe),
      complianceRate: eligible ? compliant / eligible : null, possibleStrategyProblem: items.length >= 10 && averageR !== null && averageR < 0 };
  });
}

const reminderFor: Record<TradeReviewDeviationType, string> = {
  CHASED_ENTRY: "Wait for the named retest or a completed momentum confirmation.",
  CHASED_ADD: "Keep valid exposure, but do not add outside the named zone or confirmation.",
  ADDED_WITHOUT_REPAIR: "After damage, require the named structural repair; lower price alone is not evidence.",
  PREMATURE_STOP_TIGHTENING: "Protect with structure and volatility in mind.", STOP_INSIDE_NORMAL_VOLATILITY: "Keep protection outside normal structural noise.",
  EXCESSIVE_STOP_DISTANCE: "Use the strategy-supported structural invalidation.", IGNORED_INVALIDATION: "Respond to a valid recorded invalidation inside its window.",
  EXCEEDED_POSITION_RISK: "Respect recorded position risk.", EXCEEDED_CAMPAIGN_RISK: "Repeated attempts share one campaign budget.",
  EXCEEDED_BOOK_RISK: "A local setup can be blocked by book risk.", POOR_RR_ENTRY: "Strong thesis does not make poor reward-to-risk valid.",
  NO_STRUCTURAL_STOP: "New exposure needs structural invalidation.", MISSED_REQUIRED_PARTIAL: "Take a rule-required partial inside tolerance.",
  EARLY_PARTIAL: "Do not cut a winner before the deterministic condition.", EARLY_RUNNER_EXIT: "Keep a runner until a named exit condition.",
  FAILED_TO_PROTECT: "Apply the recorded protection action.", OVERTRADING_THESIS: "Failed attempts consume campaign risk.",
  ENTERED_AGAINST_HTF: "New exposure needs governing-timeframe permission.", IGNORED_MACRO_VETO: "Do not add when macro permission blocks it.",
};

/** Chooses one current result per campaign while preserving older versioned reviews in storage. */
export function buildTradeReviewDashboard(campaigns: TradeReviewCampaign[], reviews: TradeReview[], _recommendations: TradeReviewRecommendation[], lastSyncedAt: string | null): TradeReviewDashboard {
  const current = campaigns.flatMap((campaign) => {
    const candidates = reviews.filter((review) => review.campaignId === campaign.id);
    const currentEngine = candidates.filter((review) => review.reviewEngineVersion === TRADE_REVIEW_ENGINE_VERSION);
    const versioned = currentEngine.length ? currentEngine : candidates;
    const preferred = versioned.filter((review) => review.strategyVersion === PERP_STRATEGY_VERSION);
    return [...(preferred.length ? preferred : versioned)].sort((a, b) => b.reviewedAt.localeCompare(a.reviewedAt)).slice(0, 1);
  });
  const deviationMap = new Map<TradeReviewDeviationType, { count: number; campaigns: Set<string>; sample: number }>();
  const strengthMap = new Map<TradeReviewStrengthType, { count: number; campaigns: Set<string>; sample: number }>();
  for (const review of current.filter((item) => item.processGrade !== "NOT_GRADABLE")) {
    const sample = review.coverage.reduce((sum, item) => sum + item.eligibleEvents, 0);
    for (const item of review.deviations) { const value = deviationMap.get(item.type) ?? { count: 0, campaigns: new Set(), sample: 0 }; value.count += 1; value.campaigns.add(review.campaignId); value.sample += sample; deviationMap.set(item.type, value); }
    for (const item of review.strengths) { const value = strengthMap.get(item.type) ?? { count: 0, campaigns: new Set(), sample: 0 }; value.count += 1; value.campaigns.add(review.campaignId); value.sample += sample; strengthMap.set(item.type, value); }
  }
  const recurringMistakes = [...deviationMap].map(([type, value]) => ({ type, count: value.count, campaignsAffected: value.campaigns.size, relevantSampleSize: value.sample })).sort((a, b) => b.count - a.count);
  const strengths = [...strengthMap].map(([type, value]) => ({ type, count: value.count, campaignsAffected: value.campaigns.size, relevantSampleSize: value.sample })).sort((a, b) => b.count - a.count);
  const lead = recurringMistakes[0] ?? null; const strongest = strengths[0] ?? null;
  const behavioral = behavioralAnalytics(campaigns, current);
  return {
    campaigns, reviews: current, totalCampaigns: campaigns.length,
    reviewedCampaigns: current.filter((review) => review.reviewType !== "NOT_GRADABLE").length,
    reconstructedCampaigns: current.filter((review) => review.reviewType === "RECONSTRUCTED").length,
    partialReconstructedCampaigns: current.filter((review) => review.reviewType === "PARTIAL_RECONSTRUCTED").length,
    notGradableCampaigns: current.filter((review) => review.reviewType === "NOT_GRADABLE").length,
    currentStrategyVersion: PERP_STRATEGY_VERSION,
    implementedRuleFamilies: aggregateRuleCoverage(current).filter((rule) => ["GRADED_COMPLIANT", "GRADED_DEVIATION"].includes(rule.state)).length,
    recurringMistakes, strengths, biggestLeak: lead ? { type: lead.type, count: lead.count, reminder: reminderFor[lead.type] } : null,
    strongestBehavior: strongest ? { type: strongest.type, count: strongest.count } : null,
    ruleCoverage: aggregateRuleCoverage(current), ruleAdherence: aggregateRuleAdherence(current), rulePerformance: performance(campaigns, current),
    maeMfeCampaigns: current.filter((review) => review.mae && review.mfe).length, estimatedProcessLeakR: null,
    limitations: [
      "Process leak is withheld unless a rule-defined counterfactual traded during its valid window.",
      "Open ce-perps-v1 policy questions are shown as POLICY OPEN and never converted into inferred compliance.",
      "Historical stop/order amendments and exact book-risk snapshots remain unavailable.",
    ], lastSyncedAt, ...behavioral,
  };
}

export function deterministicFindingExplanation(item: TradeReviewFinding<TradeReviewDeviationType | TradeReviewStrengthType>): string {
  switch (item.type) {
    case "CHASED_ENTRY": return `Entry at ${item.values.actualPrice ?? "unknown"} conflicted with ${item.values.governingAction ?? "the deterministic replay"}.`;
    case "CHASED_ADD": return `Add at ${item.values.actualPrice ?? "unknown"} conflicted with ${item.values.governingAction ?? "the deterministic replay"}.`;
    case "ADDED_WITHOUT_REPAIR": return "The add occurred before the configured structural repair condition completed.";
    case "ENTERED_AGAINST_HTF": return "The action opposed the configured governing-timeframe permission.";
    case "IGNORED_INVALIDATION": return `No exit was observed by ${item.values.deadline ?? "the response deadline"}.`;
    case "VALID_LOSS": return "The campaign lost money while every graded rule remained compliant.";
    case "GOOD_RETEST_ENTRY": return "The action used the deterministic retest setup.";
    case "GOOD_SWEEP_RECLAIM_ENTRY": return "The action followed the deterministic sweep/reclaim setup.";
    case "VALID_REENTRY_AFTER_FAILED_ATTEMPT": return "The add followed the configured structural repair.";
    case "VALID_STRUCTURAL_ENTRY": return "The action complied with the deterministic entry decision.";
    case "GOOD_PARTIAL": return "The partial matched the deterministic instruction.";
    case "RESPECTED_INVALIDATION": return "The exit matched the deterministic invalidation instruction.";
    default: return item.type.replaceAll("_", " ").toLowerCase();
  }
}

export { MIN_GRADE_COVERAGE };
