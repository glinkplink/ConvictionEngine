import type { HumanLayerState, PositionStructureState } from "./conviction";

export const OPTION_EXIT_RULES = {
  /** Fraction OTM beyond which a call/put is treated as deep OTM lotto (e.g. 0.50 = 50% OTM). */
  deepOtmPct: 0.5,
  /** Absolute moneyness band treated as near ATM. */
  nearAtmPct: 0.08,
  /** Minimum ITM fraction for deep ITM LEAP classification. */
  deepItmPct: 0.15,
  /** DTE threshold for LEAP classification. */
  leapMinDte: 365,
  /** Begin exit planning for deep OTM lotto before this many DTE remain. */
  lottoExitPlanningDte: 90,
  /** Hard sell-by planning horizon for deep OTM lotto. */
  lottoHardSellDte: 45,
  /** Theta-warning horizon (DTE). */
  thetaWarningDte: 30,
  /** Moneyness ITM fraction for ITM_HIGH_DELTA_PROXY when Greeks unavailable. */
  highDeltaProxyMoneynessPct: 0.1,
  /** Real delta threshold when optionData is ENRICHED. */
  highDeltaThreshold: 0.7,
  /** Days before expiration treated as catalyst near expiry. */
  catalystNearExpiryDays: 14,
} as const;

export type OptionGeometryClassification =
  | "DEEP_ITM_LEAP"
  | "ITM_HIGH_DELTA_PROXY"
  | "ITM_HIGH_DELTA"
  | "NEAR_ATM"
  | "DEEP_OTM_LOTTO"
  | "OTM_CONVEX";

export type OptionExitStatus =
  | "HOLD"
  | "HOLD_MONITOR"
  | "APPROACHING_EXIT_WINDOW"
  | "EXIT_ON_STRENGTH"
  | "THETA_RISK_ELEVATED"
  | "CATALYST_WINDOW"
  | "CONTRACT_IMPAIRED"
  | "REASSESS";

export type CatalystTiming =
  | "NONE"
  | "BEFORE_WINDOW"
  | "IN_WINDOW"
  | "NEAR_EXPIRY"
  | "AFTER_EXPIRY";

export type ExitTrigger = {
  kind: "MONETIZE" | "REASSESS";
  label: string;
};

export type OptionExitContract = {
  underlying: string;
  optionType: "call" | "put" | null;
  strike: number | null;
  expiration: string | null;
  contracts: number | null;
  costBasis: number | null;
  mark: number | null;
  marketValue: number | null;
  unrealizedPnl: number | null;
  unrealizedPnlPct: number | null;
};

export type OptionExitPlanInput = {
  asOf: string;

  position: OptionExitContract;

  market: {
    underlyingPrice: number | null;
    underlyingPriceObservedAt: string | null;
    underlyingQuoteStatus: "CURRENT" | "AGING" | "STALE" | "UNAVAILABLE";
    delta?: number | null;
    theta?: number | null;
    iv?: number | null;
    bid?: number | null;
    ask?: number | null;
    volume?: number | null;
    openInterest?: number | null;
  };

  thesis: {
    themeState: HumanLayerState | null;
    assetState: HumanLayerState | null;
    positionState: PositionStructureState | null;
    invalidation: string | null;
    nextProof: string | null;
    catalystDates: string[];
  };
};

export type OptionExitPlan = {
  classification: OptionGeometryClassification | null;
  status: OptionExitStatus;
  catalystTiming: CatalystTiming;
  preferredExitStart: string | null;
  preferredExitEnd: string | null;
  hardSellBy: string | null;
  dte: number;
  moneynessPct: number | null;
  breakeven: number | null;
  reasons: string[];
  triggers: ExitTrigger[];
  dataQuality: "GOOD" | "STALE" | "INSUFFICIENT";
  optionData: "CORE_ONLY" | "ENRICHED";
  unavailableReason: string | null;
};

function parseDateOnly(iso: string): Date {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

function isDateOnly(value: string | null | undefined): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = parseDateOnly(value);
  return Number.isFinite(date.getTime()) && toDateOnlyIso(date) === value;
}

function isTimestamp(value: string | null | undefined): value is string {
  return typeof value === "string" && Number.isFinite(new Date(value).getTime());
}

function hasRequiredContractMetadata(
  position: OptionExitContract,
): position is OptionExitContract & {
  optionType: "call" | "put";
  strike: number;
  expiration: string;
  contracts: number;
} {
  return (
    position.underlying.trim().length > 0
    && (position.optionType === "call" || position.optionType === "put")
    && typeof position.strike === "number"
    && Number.isFinite(position.strike)
    && position.strike > 0
    && isDateOnly(position.expiration)
    && typeof position.contracts === "number"
    && Number.isFinite(position.contracts)
    && position.contracts > 0
  );
}

function addDays(date: Date, days: number): Date {
  const next = new Date(date.getTime());
  next.setUTCDate(next.getUTCDate() + days);
  return next;
}

function toDateOnlyIso(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function computeDte(asOf: string, expiration: string): number {
  const start = parseDateOnly(asOf);
  const end = parseDateOnly(expiration);
  return Math.round((end.getTime() - start.getTime()) / (24 * 60 * 60 * 1000));
}

export function computeMoneynessPct(
  optionType: "call" | "put",
  strike: number,
  underlyingPrice: number,
): number | null {
  if (!Number.isFinite(underlyingPrice) || underlyingPrice <= 0) return null;
  if (optionType === "call") return (strike - underlyingPrice) / underlyingPrice;
  return (underlyingPrice - strike) / underlyingPrice;
}

export function computePremiumPerShare(
  costBasisTotal: number | null,
  contracts: number,
): number | null {
  if (costBasisTotal === null || !Number.isFinite(costBasisTotal) || contracts <= 0) return null;
  return costBasisTotal / (contracts * 100);
}

export function computeBreakeven(
  optionType: "call" | "put",
  strike: number,
  premiumPerShare: number | null,
): number | null {
  if (premiumPerShare === null) return null;
  return optionType === "call" ? strike + premiumPerShare : strike - premiumPerShare;
}

function hasEnrichedGreeks(market: OptionExitPlanInput["market"]): boolean {
  return market.delta != null && Number.isFinite(market.delta);
}

function classifyGeometry(
  input: OptionExitPlanInput,
  dte: number,
  moneynessPct: number,
  optionData: OptionExitPlan["optionData"],
): OptionGeometryClassification {
  const rules = OPTION_EXIT_RULES;
  const itmFraction = -moneynessPct;
  const otmFraction = moneynessPct;

  if (dte >= rules.leapMinDte && itmFraction >= rules.deepItmPct) {
    return "DEEP_ITM_LEAP";
  }

  if (optionData === "ENRICHED" && input.market.delta != null && input.market.delta >= rules.highDeltaThreshold) {
    return "ITM_HIGH_DELTA";
  }

  if (itmFraction >= rules.highDeltaProxyMoneynessPct) {
    return optionData === "ENRICHED" ? "ITM_HIGH_DELTA" : "ITM_HIGH_DELTA_PROXY";
  }

  if (Math.abs(moneynessPct) <= rules.nearAtmPct) return "NEAR_ATM";
  if (otmFraction >= rules.deepOtmPct) return "DEEP_OTM_LOTTO";
  if (otmFraction > 0) return "OTM_CONVEX";

  return "NEAR_ATM";
}

function thesisFailed(thesis: OptionExitPlanInput["thesis"]): boolean {
  return thesis.themeState === "FAILED" || thesis.assetState === "FAILED" || thesis.positionState === "FAILED";
}

function computeCatalystTiming(
  catalystDates: string[],
  asOf: string,
  expiration: string,
  preferredExitStart: string | null,
  preferredExitEnd: string | null,
): CatalystTiming {
  if (catalystDates.length === 0) return "NONE";
  const asOfDate = parseDateOnly(asOf);
  const expirationDate = parseDateOnly(expiration);
  const relevant = catalystDates
    .filter(isDateOnly)
    .map((date) => parseDateOnly(date))
    .filter((date) => date.getTime() <= expirationDate.getTime());
  if (relevant.length === 0) return "AFTER_EXPIRY";

  const next = relevant.find((date) => date.getTime() >= asOfDate.getTime()) ?? relevant[relevant.length - 1];
  if (next.getTime() > expirationDate.getTime()) return "AFTER_EXPIRY";

  const nearExpiryStart = addDays(expirationDate, -OPTION_EXIT_RULES.catalystNearExpiryDays);
  if (next.getTime() >= nearExpiryStart.getTime()) return "NEAR_EXPIRY";

  if (preferredExitStart && preferredExitEnd) {
    const windowStart = parseDateOnly(preferredExitStart);
    const windowEnd = parseDateOnly(preferredExitEnd);
    if (next.getTime() < windowStart.getTime()) return "BEFORE_WINDOW";
    if (next.getTime() <= windowEnd.getTime()) return "IN_WINDOW";
    if (next.getTime() > windowEnd.getTime()) return "NEAR_EXPIRY";
  }

  return next.getTime() >= asOfDate.getTime() ? "BEFORE_WINDOW" : "NEAR_EXPIRY";
}

function computeExitWindows(asOf: string, expiration: string, classification: OptionGeometryClassification) {
  const exp = parseDateOnly(expiration);
  const asOfDate = parseDateOnly(asOf);
  const rules = OPTION_EXIT_RULES;

  if (classification === "DEEP_OTM_LOTTO" || classification === "OTM_CONVEX") {
    const hardSellBy = addDays(exp, -rules.thetaWarningDte);
    const preferredExitEnd = addDays(exp, -rules.lottoHardSellDte);
    const preferredExitStart = addDays(exp, -rules.lottoExitPlanningDte);
    return {
      preferredExitStart: preferredExitStart.getTime() >= asOfDate.getTime() ? toDateOnlyIso(preferredExitStart) : toDateOnlyIso(asOfDate),
      preferredExitEnd: preferredExitEnd.getTime() >= asOfDate.getTime() ? toDateOnlyIso(preferredExitEnd) : toDateOnlyIso(hardSellBy),
      hardSellBy: hardSellBy.getTime() >= asOfDate.getTime() ? toDateOnlyIso(hardSellBy) : toDateOnlyIso(exp),
    };
  }

  if (classification === "DEEP_ITM_LEAP" || classification === "ITM_HIGH_DELTA" || classification === "ITM_HIGH_DELTA_PROXY") {
    const hardSellBy = addDays(exp, -rules.thetaWarningDte);
    const preferredExitEnd = addDays(exp, -rules.lottoHardSellDte);
    const preferredExitStart = addDays(exp, -rules.lottoExitPlanningDte);
    return {
      preferredExitStart: preferredExitStart.getTime() >= asOfDate.getTime() ? toDateOnlyIso(preferredExitStart) : null,
      preferredExitEnd: preferredExitEnd.getTime() >= asOfDate.getTime() ? toDateOnlyIso(preferredExitEnd) : toDateOnlyIso(hardSellBy),
      hardSellBy: hardSellBy.getTime() >= asOfDate.getTime() ? toDateOnlyIso(hardSellBy) : toDateOnlyIso(exp),
    };
  }

  const hardSellBy = addDays(exp, -rules.thetaWarningDte);
  const preferredExitEnd = addDays(exp, -rules.lottoHardSellDte);
  const preferredExitStart = addDays(exp, -rules.lottoExitPlanningDte);
  return {
    preferredExitStart: preferredExitStart.getTime() >= asOfDate.getTime() ? toDateOnlyIso(preferredExitStart) : toDateOnlyIso(asOfDate),
    preferredExitEnd: preferredExitEnd.getTime() >= asOfDate.getTime() ? toDateOnlyIso(preferredExitEnd) : toDateOnlyIso(hardSellBy),
    hardSellBy: hardSellBy.getTime() >= asOfDate.getTime() ? toDateOnlyIso(hardSellBy) : toDateOnlyIso(exp),
  };
}

function deriveStatus(
  classification: OptionGeometryClassification,
  dte: number,
  moneynessPct: number,
  catalystTiming: CatalystTiming,
  thesisFailedFlag: boolean,
): OptionExitStatus {
  if (thesisFailedFlag) return classification === "DEEP_OTM_LOTTO" ? "CONTRACT_IMPAIRED" : "REASSESS";

  if (catalystTiming === "IN_WINDOW") return "CATALYST_WINDOW";

  const rules = OPTION_EXIT_RULES;
  if (classification === "DEEP_OTM_LOTTO") {
    if (dte <= rules.thetaWarningDte) return "THETA_RISK_ELEVATED";
    if (dte <= rules.lottoHardSellDte) return "THETA_RISK_ELEVATED";
    if (dte <= rules.lottoExitPlanningDte) return moneynessPct >= rules.deepOtmPct ? "EXIT_ON_STRENGTH" : "APPROACHING_EXIT_WINDOW";
    return moneynessPct >= rules.deepOtmPct ? "HOLD_MONITOR" : "HOLD";
  }

  if (classification === "OTM_CONVEX") {
    if (dte <= rules.thetaWarningDte) return "THETA_RISK_ELEVATED";
    if (dte <= rules.lottoExitPlanningDte) return "APPROACHING_EXIT_WINDOW";
    return "HOLD_MONITOR";
  }

  if (classification === "NEAR_ATM") {
    if (dte <= rules.thetaWarningDte) return "APPROACHING_EXIT_WINDOW";
    return "HOLD_MONITOR";
  }

  if (classification === "ITM_HIGH_DELTA" || classification === "ITM_HIGH_DELTA_PROXY" || classification === "DEEP_ITM_LEAP") {
    if (dte <= rules.thetaWarningDte) return "APPROACHING_EXIT_WINDOW";
    return "HOLD";
  }

  return "HOLD";
}

function buildTriggers(
  input: OptionExitPlanInput,
  classification: OptionGeometryClassification,
  dte: number,
  catalystTiming: CatalystTiming,
  thesisFailedFlag: boolean,
): ExitTrigger[] {
  const triggers: ExitTrigger[] = [];
  const rules = OPTION_EXIT_RULES;

  if (input.thesis.invalidation?.trim()) {
    triggers.push({
      kind: "REASSESS",
      label: `Reassess if: ${input.thesis.invalidation.trim()}`,
    });
  }

  if (thesisFailedFlag) {
    triggers.push({ kind: "REASSESS", label: "Structured CE state is FAILED at theme, asset, or position layer." });
  }

  if (classification === "DEEP_OTM_LOTTO" && dte <= rules.lottoHardSellDte) {
    triggers.push({
      kind: "REASSESS",
      label: "Deep OTM inside the hard DTE threshold — remaining time no longer justifies holding the lotto.",
    });
  }

  if (thesisFailedFlag) return triggers;

  if (catalystTiming === "IN_WINDOW" || catalystTiming === "NEAR_EXPIRY") {
    triggers.push({ kind: "MONETIZE", label: "Stored catalyst date is inside or near the exit window — favor monetization on strength." });
  }

  if (
    classification === "DEEP_OTM_LOTTO"
    && dte <= rules.lottoExitPlanningDte
    && dte > rules.lottoHardSellDte
  ) {
    triggers.push({
      kind: "MONETIZE",
      label: "Contract enters preferred exit window while still deeply OTM — favor monetization into underlying strength.",
    });
  }

  return triggers;
}

function buildReasons(
  classification: OptionGeometryClassification,
  status: OptionExitStatus,
  dte: number,
  moneynessPct: number,
  catalystTiming: CatalystTiming,
  thesisFailedFlag: boolean,
  optionData: OptionExitPlan["optionData"],
): string[] {
  const reasons: string[] = [];
  const otmPct = moneynessPct > 0 ? moneynessPct * 100 : 0;
  const itmPct = moneynessPct < 0 ? -moneynessPct * 100 : 0;

  if (thesisFailedFlag) {
    reasons.push("Structured CE thesis or position state is FAILED — calendar optimization is secondary.");
  } else {
    reasons.push("Thesis layers remain intact at the structured CE state fields.");
  }

  if (classification === "DEEP_OTM_LOTTO") {
    reasons.push(`Remains deeply OTM (${otmPct.toFixed(0)}% OTM).`);
    reasons.push("Useful runway is shrinking as DTE falls.");
  } else if (classification === "ITM_HIGH_DELTA_PROXY") {
    reasons.push(`Contract is ITM by moneyness proxy (${itmPct.toFixed(0)}% ITM) — delta inferred, not measured.`);
  } else if (classification === "ITM_HIGH_DELTA") {
    reasons.push(`High-delta ITM contract (${itmPct.toFixed(0)}% ITM).`);
  } else if (classification === "NEAR_ATM") {
    reasons.push("Contract geometry is near ATM — monitor both direction and time decay.");
  } else if (classification === "DEEP_ITM_LEAP") {
    reasons.push("Long-dated deep ITM LEAP — time value less dominant than shorter-dated structures.");
  } else {
    reasons.push("Moderate OTM convex exposure — balance thesis progress against time decay.");
  }

  reasons.push(`${dte} DTE remaining.`);

  if (catalystTiming === "NONE") {
    reasons.push("No stored catalyst dates for this underlying.");
  } else if (catalystTiming === "AFTER_EXPIRY") {
    reasons.push("Stored catalyst dates occur after expiration — they do not justify holding this contract.");
  } else if (catalystTiming === "IN_WINDOW") {
    reasons.push("Stored catalyst falls inside the preferred sell window.");
  } else if (catalystTiming === "BEFORE_WINDOW") {
    reasons.push("Stored catalyst occurs before the preferred sell window.");
  } else if (catalystTiming === "NEAR_EXPIRY") {
    reasons.push("Stored catalyst is near expiration — prioritize resolution timing.");
  }

  if (optionData === "CORE_ONLY") {
    reasons.push("Greeks unavailable — geometry uses underlying price and moneyness only.");
  }

  if (status === "EXIT_ON_STRENGTH") {
    reasons.push("Preserve remaining extrinsic value before the final theta window.");
  }

  return reasons;
}

function unavailablePlan(
  input: OptionExitPlanInput,
  optionData: OptionExitPlan["optionData"],
  unavailableReason: string,
): OptionExitPlan {
  const dte = isDateOnly(input.asOf) && isDateOnly(input.position.expiration)
    ? computeDte(input.asOf, input.position.expiration)
    : 0;
  return {
    classification: null,
    status: "REASSESS",
    catalystTiming: "NONE",
    preferredExitStart: null,
    preferredExitEnd: null,
    hardSellBy: null,
    dte,
    moneynessPct: null,
    breakeven: null,
    reasons: [unavailableReason],
    triggers: [],
    dataQuality: "INSUFFICIENT",
    optionData,
    unavailableReason,
  };
}

export function evaluateOptionExitPlan(input: OptionExitPlanInput): OptionExitPlan {
  const optionData: OptionExitPlan["optionData"] = hasEnrichedGreeks(input.market) ? "ENRICHED" : "CORE_ONLY";

  const missingUnderlyingQuote =
    input.market.underlyingPrice == null
    || !Number.isFinite(input.market.underlyingPrice)
    || input.market.underlyingPrice <= 0
    || !isTimestamp(input.market.underlyingPriceObservedAt)
    || input.market.underlyingQuoteStatus === "UNAVAILABLE";

  if (missingUnderlyingQuote) return unavailablePlan(input, optionData, "Exit plan unavailable — current underlying quote missing.");
  if (!isDateOnly(input.asOf) || !hasRequiredContractMetadata(input.position)) {
    return unavailablePlan(input, optionData, "Exit plan unavailable — required contract metadata missing.");
  }

  const dataQuality: OptionExitPlan["dataQuality"] =
    input.market.underlyingQuoteStatus === "STALE" ? "STALE" : "GOOD";

  const dte = computeDte(input.asOf, input.position.expiration);
  const moneynessPct = computeMoneynessPct(
    input.position.optionType,
    input.position.strike,
    input.market.underlyingPrice!,
  );
  if (moneynessPct === null) {
    return unavailablePlan(input, optionData, "Exit plan unavailable — could not compute moneyness.");
  }
  const premiumPerShare = computePremiumPerShare(input.position.costBasis, input.position.contracts);
  const breakeven = computeBreakeven(input.position.optionType, input.position.strike, premiumPerShare);
  const classification = classifyGeometry(input, dte, moneynessPct, optionData);
  const windows = computeExitWindows(input.asOf, input.position.expiration, classification);
  const catalystTiming = computeCatalystTiming(
    input.thesis.catalystDates,
    input.asOf,
    input.position.expiration,
    windows.preferredExitStart,
    windows.preferredExitEnd,
  );
  const failed = thesisFailed(input.thesis);
  const status = deriveStatus(classification, dte, moneynessPct, catalystTiming, failed);
  const reasons = buildReasons(classification, status, dte, moneynessPct, catalystTiming, failed, optionData);
  const triggers = buildTriggers(input, classification, dte, catalystTiming, failed);

  if (dataQuality === "STALE") {
    reasons.push("Underlying quote is stale per market-session rules — treat geometry cautiously.");
  }

  return {
    classification,
    status,
    catalystTiming,
    preferredExitStart: failed ? null : windows.preferredExitStart,
    preferredExitEnd: failed ? null : windows.preferredExitEnd,
    hardSellBy: failed ? null : windows.hardSellBy,
    dte,
    moneynessPct,
    breakeven,
    reasons,
    triggers,
    dataQuality,
    optionData,
    unavailableReason: null,
  };
}

export function classificationDisplayLabel(classification: OptionGeometryClassification | null): string | null {
  if (classification === null) return null;
  switch (classification) {
    case "DEEP_ITM_LEAP": return "DEEP ITM LEAP";
    case "ITM_HIGH_DELTA_PROXY": return "ITM HIGH DELTA PROXY";
    case "ITM_HIGH_DELTA": return "ITM HIGH DELTA";
    case "NEAR_ATM": return "NEAR ATM";
    case "DEEP_OTM_LOTTO": return "DEEP OTM LOTTO";
    case "OTM_CONVEX": return "OTM CONVEX";
  }
}

export function statusDisplayLabel(status: OptionExitStatus): string {
  return status.replace(/_/g, " ");
}
