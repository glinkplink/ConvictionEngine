import type {
  CampaignEventKind,
  PerpRecommendationAction,
  ProcessGrade,
  ReviewDataCompleteness,
  ReviewFillSide,
  ReviewSide,
  RuleAdherence,
  RulePerformance,
  TradeReview,
  TradeReviewCampaign,
  TradeReviewCampaignEvent,
  TradeReviewDashboard,
  TradeReviewDeviationType,
  TradeReviewFill,
  TradeReviewFinding,
  TradeReviewRecommendation,
  TradeReviewStrengthType,
} from "@/data/trade-review";

const HOUR_MS = 60 * 60 * 1000;

function finite(value: number | null): value is number {
  return value !== null && Number.isFinite(value);
}

function directionFor(position: number): ReviewSide | null {
  return position > 0 ? "LONG" : position < 0 ? "SHORT" : null;
}

function signedDelta(side: ReviewFillSide, size: number | null): number | null {
  if (!finite(size)) return null;
  if (side === "BUY") return size;
  if (side === "SELL") return -size;
  return null;
}

function campaignId(accountAddress: string, marketId: string, side: ReviewSide, openedAt: string): string {
  return `campaign:${accountAddress}:${marketId}:${side}:${openedAt}`;
}

function eventKind(before: number | null, after: number | null): CampaignEventKind {
  if (before === null || after === null) return "UNRESOLVED";
  const beforeSide = directionFor(before);
  const afterSide = directionFor(after);
  if (!beforeSide && afterSide) return "ENTRY";
  if (beforeSide && !afterSide) return "EXIT";
  if (beforeSide && afterSide && beforeSide !== afterSide) return "REVERSAL";
  if (beforeSide && afterSide && Math.abs(after) > Math.abs(before)) return "ADD";
  if (beforeSide && afterSide && Math.abs(after) < Math.abs(before)) return "PARTIAL";
  return "UNRESOLVED";
}

type MutableCampaign = Omit<TradeReviewCampaign, "fillIds" | "events" | "netResult" | "realizedPnl" | "fees" | "resultR" | "dataCompleteness"> & {
  fillIds: string[];
  events: TradeReviewCampaignEvent[];
  realizedPnl: number;
  fees: number;
  allPnlKnown: boolean;
  allFeesKnown: boolean;
  allPositionsKnown: boolean;
};

/**
 * Reconstructs campaigns strictly from a fill's signed pre- and post-position.
 * A campaign that begins before the available fill range stays partial rather
 * than being falsely presented as a complete thesis.
 */
export function reconstructCampaigns(fills: TradeReviewFill[]): TradeReviewCampaign[] {
  const ordered = fills
    .filter((fill) => fill.marketId && fill.marketIdentityStatus === "RESOLVED" && fill.occurredAt)
    .slice()
    .sort((left, right) => `${left.occurredAt}:${left.id}`.localeCompare(`${right.occurredAt}:${right.id}`));
  const active = new Map<string, MutableCampaign>();
  const campaigns: MutableCampaign[] = [];

  const begin = (fill: TradeReviewFill, side: ReviewSide, openedAt: string, startedBeforeCoverage: boolean): MutableCampaign => {
    const campaign: MutableCampaign = {
      id: campaignId(fill.accountAddress, fill.marketId!, side, openedAt), accountAddress: fill.accountAddress,
      marketId: fill.marketId!, side, openedAt, closedAt: null, fillIds: [], events: [], startedBeforeCoverage,
      reviewType: startedBeforeCoverage ? "RECONSTRUCTED" : "RECONSTRUCTED", realizedPnl: 0, fees: 0,
      allPnlKnown: true, allFeesKnown: true, allPositionsKnown: !startedBeforeCoverage,
    };
    campaigns.push(campaign);
    active.set(`${fill.accountAddress}:${fill.marketId}:${side}`, campaign);
    return campaign;
  };

  const append = (campaign: MutableCampaign, fill: TradeReviewFill, kind: CampaignEventKind, before: number | null, after: number | null) => {
    campaign.fillIds.push(fill.id);
    campaign.events.push({ fillId: fill.id, occurredAt: fill.occurredAt!, kind, price: fill.price, size: fill.size, positionBefore: before, positionAfter: after });
    if (finite(fill.closedPnl)) campaign.realizedPnl += fill.closedPnl;
    else campaign.allPnlKnown = false;
    if (finite(fill.fee)) campaign.fees += fill.fee;
    else campaign.allFeesKnown = false;
    if (before === null || after === null) campaign.allPositionsKnown = false;
  };

  for (const fill of ordered) {
    const delta = signedDelta(fill.side, fill.size);
    const before = finite(fill.startPosition) ? fill.startPosition : null;
    const after = before !== null && delta !== null ? before + delta : null;
    const beforeSide = before === null ? null : directionFor(before);
    const afterSide = after === null ? null : directionFor(after);
    const kind = eventKind(before, after);
    const timestamp = fill.occurredAt!;

    if (beforeSide) {
      const key = `${fill.accountAddress}:${fill.marketId}:${beforeSide}`;
      const campaign = active.get(key) ?? begin(fill, beforeSide, timestamp, true);
      append(campaign, fill, kind, before, after);
      if (!afterSide || afterSide !== beforeSide) {
        campaign.closedAt = timestamp;
        active.delete(key);
      }
    }

    if (afterSide && (!beforeSide || afterSide !== beforeSide)) {
      const key = `${fill.accountAddress}:${fill.marketId}:${afterSide}`;
      const campaign = active.get(key) ?? begin(fill, afterSide, timestamp, false);
      if (!beforeSide) append(campaign, fill, "ENTRY", before, after);
      else if (afterSide !== beforeSide) append(campaign, fill, "ENTRY", 0, after);
    }

    if (before === null || after === null) {
      const inferredSide = beforeSide ?? afterSide;
      if (inferredSide) {
        const key = `${fill.accountAddress}:${fill.marketId}:${inferredSide}`;
        const campaign = active.get(key) ?? begin(fill, inferredSide, timestamp, true);
        append(campaign, fill, "UNRESOLVED", before, after);
      }
    }
  }

  return campaigns.map((campaign) => {
    const completeFillPath = !campaign.startedBeforeCoverage && campaign.allPositionsKnown;
    const dataCompleteness: ReviewDataCompleteness = completeFillPath ? "PARTIAL_REVIEW" : "INSUFFICIENT_HISTORICAL_CONTEXT";
    const realizedPnl = campaign.allPnlKnown ? campaign.realizedPnl : null;
    const fees = campaign.allFeesKnown ? campaign.fees : null;
    return {
      id: campaign.id, accountAddress: campaign.accountAddress, marketId: campaign.marketId, side: campaign.side,
      openedAt: campaign.openedAt, closedAt: campaign.closedAt, fillIds: campaign.fillIds, events: campaign.events,
      startedBeforeCoverage: campaign.startedBeforeCoverage, realizedPnl, fees,
      netResult: realizedPnl !== null && fees !== null ? realizedPnl - fees : null, resultR: null,
      reviewType: campaign.reviewType, dataCompleteness,
    };
  }).sort((left, right) => right.openedAt.localeCompare(left.openedAt));
}

function recommendationFor(event: TradeReviewCampaignEvent, campaign: TradeReviewCampaign, recommendations: TradeReviewRecommendation[]): TradeReviewRecommendation | null {
  const at = Date.parse(event.occurredAt);
  if (!Number.isFinite(at)) return null;
  return recommendations
    .filter((recommendation) => recommendation.accountAddress === campaign.accountAddress
      && recommendation.marketId === campaign.marketId
      && Date.parse(recommendation.recordedAt) <= at
      && (!recommendation.expiresAt || Date.parse(recommendation.expiresAt) >= at))
    .sort((left, right) => right.recordedAt.localeCompare(left.recordedAt))[0] ?? null;
}

function finding<T extends string>(type: T, event: TradeReviewCampaignEvent | null, recommendation: TradeReviewRecommendation | null, values: Record<string, number | string | null>): TradeReviewFinding<T> {
  return { type, fillId: event?.fillId ?? null, recommendationId: recommendation?.id ?? null, occurredAt: event?.occurredAt ?? null, values };
}

function gradeFor(deviations: number): ProcessGrade {
  if (deviations === 0) return "A";
  if (deviations === 1) return "B";
  if (deviations === 2) return "C";
  if (deviations === 3) return "D";
  return "F";
}

function entryWithinZone(event: TradeReviewCampaignEvent, recommendation: TradeReviewRecommendation): boolean {
  if (!recommendation.entryZone || !finite(event.price)) return false;
  return event.price >= recommendation.entryZone.low && event.price <= recommendation.entryZone.high;
}

function actionNeedsRecommendation(kind: CampaignEventKind): boolean {
  return kind === "ENTRY" || kind === "ADD" || kind === "PARTIAL" || kind === "EXIT";
}

const reminderFor: Record<TradeReviewDeviationType, string> = {
  CHASED_ENTRY: "Strong HTF trend does not make a poor LTF location valid. Wait for the named retest or completed momentum confirmation.",
  CHASED_ADD: "Keep valid exposure, but do not add outside the named zone or confirmation condition.",
  ADDED_WITHOUT_REPAIR: "After damage, require the named structural repair. A lower price alone is not evidence.",
  PREMATURE_STOP_TIGHTENING: "Protect with structure and volatility in mind; a profitable trade does not require a stop inside ordinary noise.",
  STOP_INSIDE_NORMAL_VOLATILITY: "A protective stop must remain outside the established structural and volatility tolerance.",
  EXCESSIVE_STOP_DISTANCE: "Entry risk must use the strategy-supported structural invalidation, not an arbitrary wider stop.",
  IGNORED_INVALIDATION: "When CE records EXIT / INVALIDATED, respond inside the recorded window or record an explicit exception.",
  EXCEEDED_POSITION_RISK: "Do not exceed the recorded position-risk limit.", EXCEEDED_CAMPAIGN_RISK: "Repeated attempts remain one campaign risk budget.",
  EXCEEDED_BOOK_RISK: "A valid local setup remains blocked when aggregate book risk breaches the recorded policy.",
  POOR_RR_ENTRY: "A strong thesis does not make poor reward-to-risk entry quality valid.", NO_STRUCTURAL_STOP: "Every new exposure needs a recorded structural invalidation.",
  MISSED_REQUIRED_PARTIAL: "Take a required partial within the recorded tolerance, not from hindsight.", EARLY_PARTIAL: "Do not cut a winner before the recorded profit-management condition.",
  EARLY_RUNNER_EXIT: "Keep a runner until structural invalidation, a named target, or an explicit macro/emergency rule.",
  FAILED_TO_PROTECT: "Apply the recorded protection action without replacing it with an arbitrary breakeven stop.",
  OVERTRADING_THESIS: "Failed entries consume the same campaign budget even while the HTF thesis remains intact.",
  ENTERED_AGAINST_HTF: "A tactical entry needs the recorded HTF permission or an explicit permitted countertrend setup.",
  IGNORED_MACRO_VETO: "Do not add new risk when the recorded macro permission blocks it.",
};

/**
 * Only makes a process judgement when contemporaneous recommendations exist.
 * Absent rules, stop history, or market state is UNKNOWN rather than a failed
 * trade. This is the core anti-hindsight boundary.
 */
export function reviewCampaign(campaign: TradeReviewCampaign, recommendations: TradeReviewRecommendation[], reviewedAt = new Date().toISOString()): TradeReview {
  const applicable = campaign.events.filter((event) => actionNeedsRecommendation(event.kind));
  const linked = applicable.map((event) => ({ event, recommendation: recommendationFor(event, campaign, recommendations) }));
  const missingRecommendation = linked.some(({ recommendation }) => !recommendation);
  const strategyVersions = [...new Set(linked.flatMap(({ recommendation }) => recommendation ? [recommendation.strategyVersion] : []))];
  const limitations: string[] = [];
  if (campaign.startedBeforeCoverage) limitations.push("Campaign began before the available fill range.");
  if (campaign.events.some((event) => event.kind === "UNRESOLVED")) limitations.push("At least one fill lacked a reliable signed position transition.");
  if (missingRecommendation) limitations.push("No contemporaneous CE recommendation was stored for one or more material actions.");
  if (strategyVersions.length > 1) limitations.push("Campaign spans more than one strategy version and is not auto-graded.");

  if (campaign.startedBeforeCoverage || campaign.events.some((event) => event.kind === "UNRESOLVED") || missingRecommendation || strategyVersions.length !== 1) {
    return {
      campaignId: campaign.id, reviewedAt, strategyVersion: strategyVersions.length === 1 ? strategyVersions[0] : null,
      reviewType: "RECONSTRUCTED", dataCompleteness: "INSUFFICIENT_HISTORICAL_CONTEXT",
      processClassification: "INSUFFICIENT_HISTORICAL_CONTEXT", processGrade: "NOT_GRADED", deviations: [], strengths: [],
      ruleAdherence: [{ ruleId: "NO_CHASE", label: "No chase rule", eligibleEvents: 0, compliantEvents: 0, deviations: 0 }],
      resultR: null, estimatedProcessLeakR: null, mae: null, mfe: null, limitations,
    };
  }

  const deviations: TradeReviewFinding<TradeReviewDeviationType>[] = [];
  const strengths: TradeReviewFinding<TradeReviewStrengthType>[] = [];
  let eligibleNoChase = 0;
  let noChaseCompliant = 0;

  for (const { event, recommendation } of linked) {
    if (!recommendation) continue;
    if (event.kind === "ENTRY" || event.kind === "ADD") {
      eligibleNoChase += 1;
      const blocked = recommendation.action === "HOLD_NO_ADD" || recommendation.action === "HOLD_ADD_BLOCKED";
      const retestOutsideZone = recommendation.action === "BID_RETEST" && !entryWithinZone(event, recommendation);
      if (blocked || retestOutsideZone) {
        const type: TradeReviewDeviationType = event.kind === "ENTRY" ? "CHASED_ENTRY" : "CHASED_ADD";
        deviations.push(finding(type, event, recommendation, {
          actualPrice: event.price, preferredZoneLow: recommendation.entryZone?.low ?? null, preferredZoneHigh: recommendation.entryZone?.high ?? null,
          governingAction: recommendation.action,
        }));
      } else {
        noChaseCompliant += 1;
        if (recommendation.action === "ADD_NOW" || recommendation.action === "MOMENTUM_ADD") {
          strengths.push(finding(
            recommendation.setupClass === "SWEEP_RECLAIM" ? "GOOD_SWEEP_RECLAIM_ENTRY" : recommendation.setupClass === "RETEST_HOLD" ? "GOOD_RETEST_ENTRY" : "VALID_STRUCTURAL_ENTRY",
            event, recommendation, { action: recommendation.action, price: event.price, structuralStop: recommendation.structuralStop },
          ));
        }
      }
      if (event.kind === "ADD" && recommendation.reasonCodes.includes("STRUCTURAL_REPAIR_REQUIRED")) {
        deviations.push(finding("ADDED_WITHOUT_REPAIR", event, recommendation, { governingAction: recommendation.action, price: event.price }));
      }
      if ((recommendation.action === "ADD_NOW" || recommendation.action === "MOMENTUM_ADD") && recommendation.structuralStop !== null && recommendation.entryRisk !== null) {
        strengths.push(finding("GOOD_RISK_CONTROL", event, recommendation, { structuralStop: recommendation.structuralStop, entryRisk: recommendation.entryRisk }));
      }
    }
    if (event.kind === "PARTIAL" && recommendation.action === "TAKE_PARTIAL") {
      strengths.push(finding("GOOD_PARTIAL", event, recommendation, { price: event.price }));
    }
    if (event.kind === "EXIT" && recommendation.action === "EXIT_INVALIDATED") {
      strengths.push(finding("RESPECTED_INVALIDATION", event, recommendation, { responseWindowMs: recommendation.responseWindowMs }));
    }
  }

  for (const recommendation of recommendations.filter((item) => item.accountAddress === campaign.accountAddress && item.marketId === campaign.marketId && item.action === "EXIT_INVALIDATED")) {
    const responseDeadline = Date.parse(recommendation.recordedAt) + (recommendation.responseWindowMs ?? HOUR_MS);
    const appliesToCampaign = responseDeadline >= Date.parse(campaign.openedAt) && (!campaign.closedAt || Date.parse(campaign.closedAt) >= Date.parse(recommendation.recordedAt));
    if (!appliesToCampaign) continue;
    const matchingExit = campaign.events.find((event) => event.kind === "EXIT" && Date.parse(event.occurredAt) <= responseDeadline && Date.parse(event.occurredAt) >= Date.parse(recommendation.recordedAt));
    if (!matchingExit) deviations.push(finding("IGNORED_INVALIDATION", null, recommendation, { responseWindowMs: recommendation.responseWindowMs, deadline: new Date(responseDeadline).toISOString() }));
  }

  const initialRisk = linked.find(({ event, recommendation }) => event.kind === "ENTRY" && finite(recommendation?.entryRisk ?? null))?.recommendation?.entryRisk ?? null;
  const resultR = campaign.netResult !== null && finite(initialRisk) && initialRisk > 0 ? campaign.netResult / initialRisk : null;
  if (deviations.length === 0 && campaign.closedAt && campaign.netResult !== null && campaign.netResult < 0) {
    strengths.push(finding("VALID_LOSS", null, null, { netResult: campaign.netResult, resultR }));
  }
  const completeness: ReviewDataCompleteness = "FULL_REVIEW";
  return {
    campaignId: campaign.id, reviewedAt, strategyVersion: strategyVersions[0], reviewType: "CONTEMPORANEOUS", dataCompleteness: completeness,
    processClassification: deviations.length ? "USER_PROCESS_PROBLEM" : "STRATEGY_COMPLIANT_RESULT", processGrade: gradeFor(deviations.length),
    deviations, strengths, ruleAdherence: [{ ruleId: "NO_CHASE", label: "No chase rule", eligibleEvents: eligibleNoChase, compliantEvents: noChaseCompliant, deviations: eligibleNoChase - noChaseCompliant }],
    resultR, estimatedProcessLeakR: null, mae: null, mfe: null, limitations,
  };
}

function aggregateRuleAdherence(reviews: TradeReview[]): RuleAdherence[] {
  const totals = new Map<string, RuleAdherence>();
  for (const item of reviews) for (const rule of item.ruleAdherence) {
    const current = totals.get(rule.ruleId) ?? { ...rule, eligibleEvents: 0, compliantEvents: 0, deviations: 0 };
    current.eligibleEvents += rule.eligibleEvents; current.compliantEvents += rule.compliantEvents; current.deviations += rule.deviations;
    totals.set(rule.ruleId, current);
  }
  return [...totals.values()];
}

function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = values.slice().sort((a, b) => a - b); const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function performance(campaigns: TradeReviewCampaign[], reviews: TradeReview[], recommendations: TradeReviewRecommendation[]): RulePerformance[] {
  const byCampaign = new Map(campaigns.map((campaign) => [campaign.id, campaign]));
  const groups = new Map<string, Array<{ review: TradeReview; setup: Exclude<TradeReviewRecommendation["setupClass"], null> }>>();
  for (const review of reviews) {
    if (review.processClassification !== "STRATEGY_COMPLIANT_RESULT" || review.resultR === null) continue;
    const campaign = byCampaign.get(review.campaignId); if (!campaign) continue;
    const setup = recommendations.find((recommendation) => recommendation.accountAddress === campaign.accountAddress && recommendation.marketId === campaign.marketId && recommendation.setupClass)?.setupClass;
    if (!setup) continue;
    groups.set(setup, [...(groups.get(setup) ?? []), { review, setup }]);
  }
  return [...groups.entries()].map(([setupClass, items]) => {
    const values = items.map((item) => item.review.resultR!).filter(Number.isFinite);
    const averageR = values.length ? values.reduce((total, value) => total + value, 0) / values.length : null;
    const eligible = items.flatMap((item) => item.review.ruleAdherence).reduce((total, item) => total + item.eligibleEvents, 0);
    const compliant = items.flatMap((item) => item.review.ruleAdherence).reduce((total, item) => total + item.compliantEvents, 0);
    return { setupClass: setupClass as Exclude<TradeReviewRecommendation["setupClass"], null>, campaignCount: items.length, averageR, medianR: median(values), expectancyR: averageR, complianceRate: eligible ? compliant / eligible : null, possibleStrategyProblem: items.length >= 10 && averageR !== null && averageR < 0 };
  });
}

export function buildTradeReviewDashboard(campaigns: TradeReviewCampaign[], reviews: TradeReview[], recommendations: TradeReviewRecommendation[], lastSyncedAt: string | null): TradeReviewDashboard {
  const reviewed = reviews.filter((review) => review.dataCompleteness === "FULL_REVIEW");
  const deviationMap = new Map<TradeReviewDeviationType, { count: number; campaignIds: Set<string> }>();
  const strengthMap = new Map<TradeReviewStrengthType, { count: number; campaignIds: Set<string> }>();
  for (const review of reviewed) {
    for (const deviation of review.deviations) {
      const current = deviationMap.get(deviation.type) ?? { count: 0, campaignIds: new Set<string>() };
      current.count += 1; current.campaignIds.add(review.campaignId); deviationMap.set(deviation.type, current);
    }
    for (const strength of review.strengths) {
      const current = strengthMap.get(strength.type) ?? { count: 0, campaignIds: new Set<string>() };
      current.count += 1; current.campaignIds.add(review.campaignId); strengthMap.set(strength.type, current);
    }
  }
  const recurringMistakes = [...deviationMap.entries()].map(([type, value]) => ({ type, count: value.count, campaignsAffected: value.campaignIds.size })).sort((left, right) => right.count - left.count);
  const strengths = [...strengthMap.entries()].map(([type, value]) => ({ type, count: value.count, campaignsAffected: value.campaignIds.size })).sort((left, right) => right.count - left.count);
  const lead = recurringMistakes[0] ?? null;
  return {
    campaigns, reviews, totalCampaigns: campaigns.length, reviewedCampaigns: reviewed.length, recurringMistakes, strengths,
    biggestLeak: lead ? { type: lead.type, count: lead.count, reminder: reminderFor[lead.type] } : null,
    ruleAdherence: aggregateRuleAdherence(reviewed), rulePerformance: performance(campaigns, reviewed, recommendations), estimatedProcessLeakR: null,
    limitations: [
      "Estimated process leak is withheld until rule-based counterfactuals and historical candle coverage are stored.",
      "MAE and MFE are not calculated in V1 because campaign-period candles are not yet persisted with the fill history.",
      "Legacy fills without contemporaneous CE recommendations remain reconstructed context, not strategy-adherence grades.",
    ], lastSyncedAt,
  };
}

export function deterministicFindingExplanation(finding: TradeReviewFinding<TradeReviewDeviationType | TradeReviewStrengthType>): string {
  switch (finding.type) {
    case "CHASED_ENTRY": return `Entry occurred at ${finding.values.actualPrice ?? "an unrecorded price"} while CE required ${finding.values.governingAction ?? "a different action"}.`;
    case "CHASED_ADD": return `Add occurred at ${finding.values.actualPrice ?? "an unrecorded price"} while CE required ${finding.values.governingAction ?? "a different action"}.`;
    case "ADDED_WITHOUT_REPAIR": return "Add occurred while the stored recommendation still required structural repair.";
    case "IGNORED_INVALIDATION": return `No campaign exit was recorded by ${finding.values.deadline ?? "the recorded response deadline"}.`;
    case "VALID_LOSS": return "The recorded entry, risk, and management actions were compliant; the strategy loss is not classified as a mistake.";
    default: return finding.type.replaceAll("_", " ");
  }
}

export function actionLabel(action: PerpRecommendationAction): string {
  return action.replaceAll("_", " ");
}
