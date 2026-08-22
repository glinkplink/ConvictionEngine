import type {
  CampaignEventKind,
  PerpStrategyDecision,
  ReplayCandle,
  ReplayInterval,
  ReplayMarketState,
  ReviewSide,
  RuleFamilyCoverage,
  RuleFamilyId,
  RuleCoverageState,
  TimeframeReplayState,
} from "@/data/trade-review";
import { PERP_STRATEGY_CONFIG_VERSION, PERP_STRATEGY_VERSION } from "@/data/trade-review";

export const REPLAY_INTERVALS: ReplayInterval[] = ["1w", "1d", "4h", "1h", "30m", "15m"];

export type PerpStrategyPolicy = {
  version: string;
  configVersion: string;
  htfScoreThreshold: number | null;
  extensionAtrThreshold: number | null;
  entryZoneAtrWidth: number | null;
  swingAcceptanceBars: number | null;
};

export const CE_PERPS_V1_POLICY: PerpStrategyPolicy = {
  version: PERP_STRATEGY_VERSION,
  configVersion: PERP_STRATEGY_CONFIG_VERSION,
  htfScoreThreshold: null,
  extensionAtrThreshold: null,
  entryZoneAtrWidth: null,
  swingAcceptanceBars: null,
};

export type PerpStrategyInput = {
  side: ReviewSide;
  eventKind: CampaignEventKind;
  eventPrice: number | null;
  lastEntryPrice: number | null;
  marketState: ReplayMarketState;
  positionBefore: number | null;
  accountValue: number | null;
  positionRisk: number | null;
  campaignRisk: number | null;
  bookRisk: number | null;
  macroState: string | null;
  strategyVersion?: string;
};

function values(candles: ReplayCandle[], field: "close" | "high" | "low"): number[] {
  return candles.map((candle) => candle[field]).filter((value): value is number => value !== null && Number.isFinite(value));
}

function ema(input: number[], period: number): number | null {
  if (input.length < period) return null;
  const multiplier = 2 / (period + 1);
  let current = input.slice(0, period).reduce((sum, value) => sum + value, 0) / period;
  for (const value of input.slice(period)) current = (value - current) * multiplier + current;
  return current;
}

function atr(candles: ReplayCandle[], period: number): number | null {
  const complete = candles.filter((candle) => candle.high !== null && candle.low !== null && candle.close !== null);
  if (complete.length < period + 1) return null;
  const ranges = complete.slice(1).map((candle, index) => Math.max(
    candle.high! - candle.low!,
    Math.abs(candle.high! - complete[index].close!),
    Math.abs(candle.low! - complete[index].close!),
  ));
  const tail = ranges.slice(-period);
  return tail.reduce((sum, value) => sum + value, 0) / tail.length;
}

function timeframe(interval: ReplayInterval, candles: ReplayCandle[]): TimeframeReplayState {
  const closes = values(candles, "close");
  const prior = candles.slice(-23, -3);
  const highs = values(prior, "high");
  const lows = values(prior, "low");
  return {
    interval,
    candleCount: candles.length,
    latestClosedAt: candles.at(-1)?.closedAt ?? null,
    close: closes.at(-1) ?? null,
    previousClose: closes.at(-2) ?? null,
    ema20: ema(closes, 20),
    atr14: atr(candles, 14),
    prior20High: highs.length ? Math.max(...highs) : null,
    prior20Low: lows.length ? Math.min(...lows) : null,
    recentCloses: closes.slice(-3),
    recentHighs: values(candles.slice(-3), "high"),
    recentLows: values(candles.slice(-3), "low"),
  };
}

/**
 * Builds a causal snapshot. Candles closing after T are discarded before any
 * feature is calculated; future candles therefore cannot change a decision.
 */
export function buildReplayMarketState(candles: ReplayCandle[], asOf: string): ReplayMarketState {
  const cutoff = Date.parse(asOf);
  const causal = candles
    .filter((candle) => Number.isFinite(cutoff) && Date.parse(candle.closedAt) <= cutoff)
    .slice()
    .sort((left, right) => left.closedAt.localeCompare(right.closedAt));
  const states = Object.fromEntries(REPLAY_INTERVALS.map((interval) => [interval, timeframe(interval, causal.filter((candle) => candle.interval === interval))])) as Record<ReplayInterval, TimeframeReplayState>;
  const latest = REPLAY_INTERVALS.map((interval) => states[interval].latestClosedAt).filter((value): value is string => value !== null).sort();
  return { asOf, timeframes: states, completeThrough: latest[0] ?? null, causalCandleCount: causal.length };
}

const labels: Record<RuleFamilyId, string> = {
  ENTRY_QUALITY: "Entry quality", HTF_ALIGNMENT: "HTF alignment", ADD_BEHAVIOR: "Add behavior",
  INVALIDATION: "Invalidation behavior", EXIT_BEHAVIOR: "Exit behavior", PARTIALS: "Partials",
  STOP_MANAGEMENT: "Stop management", BOOK_RISK: "Book risk", MACRO_COMPLIANCE: "Macro compliance",
};

function coverage(ruleId: RuleFamilyId, state: RuleCoverageState, explanation: string, eligibleEvents = 0, compliantEvents = 0, deviations = 0): RuleFamilyCoverage {
  return { ruleId, label: labels[ruleId], state, explanation, eligibleEvents, compliantEvents, deviations };
}

function openPolicyCoverage(input: PerpStrategyInput): RuleFamilyCoverage[] {
  const entry = input.eventKind === "ENTRY";
  const add = input.eventKind === "ADD";
  const exit = input.eventKind === "EXIT";
  const partial = input.eventKind === "PARTIAL";
  return [
    coverage("ENTRY_QUALITY", entry ? "POLICY_OPEN" : "NOT_APPLICABLE", entry ? "The Canon has no adopted ATR extension, zone, or minimum R:R parameters." : "This event is not an entry.", entry ? 1 : 0),
    coverage("HTF_ALIGNMENT", entry || add ? "POLICY_OPEN" : "NOT_APPLICABLE", entry || add ? "HTF weights exist, but directional classification thresholds remain OPQ-5." : "This event does not add risk.", entry || add ? 1 : 0),
    coverage("ADD_BEHAVIOR", add ? "POLICY_OPEN" : "NOT_APPLICABLE", add ? "Repair is required after damage, but swing/acceptance parameters remain OPQ-8." : "This event is not an add.", add ? 1 : 0),
    coverage("INVALIDATION", exit ? "POLICY_OPEN" : "NOT_APPLICABLE", exit ? "Meaningful structure and acceptance windows remain open policy." : "No invalidation response is applicable.", exit ? 1 : 0),
    coverage("EXIT_BEHAVIOR", exit ? "POLICY_OPEN" : "NOT_APPLICABLE", exit ? "Runner targets and exit continuation policy remain open." : "This event is not an exit.", exit ? 1 : 0),
    coverage("PARTIALS", partial ? "POLICY_OPEN" : "NOT_APPLICABLE", partial ? "Mandatory partial and runner rules remain open policy." : "This event is not a partial.", partial ? 1 : 0),
    coverage("STOP_MANAGEMENT", "DATA_MISSING", "Historical fills do not contain immutable stop/order amendment history.", 1),
    coverage("BOOK_RISK", "DATA_MISSING", "Exact historical account and book risk was not recorded at this timestamp.", entry || add ? 1 : 0),
    coverage("MACRO_COMPLIANCE", "DATA_MISSING", "No contemporaneous macro-to-perp permission record exists for this timestamp.", entry || add ? 1 : 0),
  ];
}

function htfScore(state: ReplayMarketState): number | null {
  const weights: Array<[ReplayInterval, number]> = [["1w", 0.2], ["1d", 0.4], ["4h", 0.4]];
  let score = 0;
  for (const [interval, weight] of weights) {
    const item = state.timeframes[interval];
    if (item.close === null || item.ema20 === null) return null;
    score += (item.close > item.ema20 ? 1 : item.close < item.ema20 ? -1 : 0) * weight;
  }
  return score;
}

function configuredDecision(input: PerpStrategyInput, policy: PerpStrategyPolicy): PerpStrategyDecision {
  const eventAddsRisk = input.eventKind === "ENTRY" || input.eventKind === "ADD";
  const score = htfScore(input.marketState);
  const expectedSign = input.side === "LONG" ? 1 : -1;
  const htfAllowed = score !== null && policy.htfScoreThreshold !== null && score * expectedSign >= policy.htfScoreThreshold;
  const execution = input.marketState.timeframes["15m"];
  const extension = input.eventPrice !== null && execution.ema20 !== null && execution.atr14 !== null && execution.atr14 > 0
    ? (input.eventPrice - execution.ema20) * expectedSign / execution.atr14 : null;
  const extended = extension !== null && policy.extensionAtrThreshold !== null && extension > policy.extensionAtrThreshold;
  const adverseAdd = input.eventKind === "ADD" && input.eventPrice !== null && input.lastEntryPrice !== null
    && (input.side === "LONG" ? input.eventPrice < input.lastEntryPrice : input.eventPrice > input.lastEntryPrice);
  const repaired = input.side === "LONG"
    ? execution.recentLows.length >= 2 && execution.prior20Low !== null && Math.min(...execution.recentLows.slice(0, -1)) < execution.prior20Low && (execution.close ?? -Infinity) > execution.prior20Low
    : execution.recentHighs.length >= 2 && execution.prior20High !== null && Math.max(...execution.recentHighs.slice(0, -1)) > execution.prior20High && (execution.close ?? Infinity) < execution.prior20High;
  const riskMissing = eventAddsRisk && [input.positionRisk, input.campaignRisk, input.bookRisk].some((value) => value === null);
  const rules = openPolicyCoverage(input);
  const set = (ruleId: RuleFamilyId, state: RuleCoverageState, explanation: string, compliant: number, deviations: number) => {
    const index = rules.findIndex((item) => item.ruleId === ruleId);
    if (index >= 0) rules[index] = coverage(ruleId, state, explanation, 1, compliant, deviations);
  };
  if (eventAddsRisk && score !== null) set("HTF_ALIGNMENT", htfAllowed ? "GRADED_COMPLIANT" : "GRADED_DEVIATION", `Configured HTF score ${score.toFixed(2)} versus ${policy.htfScoreThreshold}.`, htfAllowed ? 1 : 0, htfAllowed ? 0 : 1);
  if (input.eventKind === "ENTRY" && extension !== null) set("ENTRY_QUALITY", extended ? "GRADED_DEVIATION" : "GRADED_COMPLIANT", `Configured extension is ${extension.toFixed(2)} ATR.`, extended ? 0 : 1, extended ? 1 : 0);
  if (input.eventKind === "ADD" && extension !== null) {
    const deviation = extended || (adverseAdd && !repaired);
    set("ADD_BEHAVIOR", deviation ? "GRADED_DEVIATION" : "GRADED_COMPLIANT", adverseAdd ? (repaired ? "Adverse add followed a configured sweep/reclaim repair." : "Adverse add had no configured structural repair.") : `Configured add extension is ${extension.toFixed(2)} ATR.`, deviation ? 0 : 1, deviation ? 1 : 0);
  }
  const blocked: string[] = [];
  if (!htfAllowed && eventAddsRisk) blocked.push("HTF_CONFLICT");
  if (riskMissing) blocked.push("RISK_CONTEXT_MISSING");
  if (extended) blocked.push(input.eventKind === "ADD" ? "CHASED_ADD" : "CHASED_ENTRY");
  if (adverseAdd && !repaired) blocked.push("ADDED_WITHOUT_REPAIR");
  const width = execution.atr14 !== null && policy.entryZoneAtrWidth !== null ? execution.atr14 * policy.entryZoneAtrWidth : null;
  const zone = execution.ema20 !== null && width !== null ? { low: execution.ema20 - width, high: execution.ema20 + width } : null;
  const action = riskMissing || !htfAllowed ? "MANUAL_REVIEW" : extended ? "BID_RETEST" : eventAddsRisk ? "ADD_NOW" : input.eventKind === "EXIT" ? "HOLD" : "HOLD";
  return {
    side: input.side, strategyVersion: policy.version, strategyConfigVersion: policy.configVersion, evaluatedAt: input.marketState.asOf,
    action, setupClass: repaired ? "STRUCTURAL_REPAIR" : extended ? "RETEST_HOLD" : null, entryZone: zone, structuralStop: null, targets: [], partialPct: null,
    reasonCodes: score === null ? [] : [`HTF_SCORE_${score.toFixed(2)}`, ...(extension === null ? [] : [`EXTENSION_ATR_${extension.toFixed(2)}`])],
    blockingReasonCodes: blocked, cancellationConditions: [], marketState: input.marketState, ruleCoverage: rules,
  };
}

/** One evaluator is used by live decisions, historical replay, review, and tests. */
export function evaluatePerpState(input: PerpStrategyInput, policy: PerpStrategyPolicy = CE_PERPS_V1_POLICY): PerpStrategyDecision {
  if (policy.htfScoreThreshold !== null && policy.extensionAtrThreshold !== null && policy.entryZoneAtrWidth !== null) return configuredDecision(input, policy);
  const missingTimeframes = REPLAY_INTERVALS.filter((interval) => input.marketState.timeframes[interval].candleCount < 20);
  return {
    side: input.side, strategyVersion: policy.version, strategyConfigVersion: policy.configVersion, evaluatedAt: input.marketState.asOf,
    action: "MANUAL_REVIEW", setupClass: null, entryZone: null, structuralStop: null, targets: [], partialPct: null,
    reasonCodes: ["RECONSTRUCTED_MARKET_STATE"],
    blockingReasonCodes: [
      ...(missingTimeframes.length ? [`MARKET_DATA_MISSING:${missingTimeframes.join(",")}`] : []),
      "POLICY_OPEN:HTF_CLASSIFICATION", "POLICY_OPEN:EXTENSION", "RISK_CONTEXT_MISSING",
    ],
    cancellationConditions: [], marketState: input.marketState, ruleCoverage: openPolicyCoverage(input),
  };
}

export function decisionIsValid(decision: { side: ReviewSide; validFrom: string; expiresAt: string | null; cancelledAt: string | null; cancellationConditions: string[] }, side: ReviewSide, at: string, firedConditions: string[] = []): boolean {
  const timestamp = Date.parse(at);
  return decision.side === side
    && Number.isFinite(timestamp)
    && Date.parse(decision.validFrom) <= timestamp
    && (!decision.expiresAt || Date.parse(decision.expiresAt) >= timestamp)
    && (!decision.cancelledAt || Date.parse(decision.cancelledAt) > timestamp)
    && !decision.cancellationConditions.some((condition) => firedConditions.includes(condition));
}
