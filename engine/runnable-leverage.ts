import type { Snapshot } from "../data/canonical.ts";
import type { Coverage, FreshnessClass } from "../data/canonical.ts";
import type {
  EquityLocationObservation,
  FinraMonthlyFacts,
  ManualEvidenceEntry,
} from "../manual-evidence/model.ts";
import { evidenceCanConfirmGate, observationInstant } from "./evidence.ts";

export const FINRA_MARGIN_STATISTICS_URL = "https://www.finra.org/rules-guidance/key-topics/margin-accounts/margin-statistics";
export const YOY_WATCH_THRESHOLD = 0.25;
export const EQUITY_NEAR_HIGH = 0.03;
export const TWO_MONTH_DECLINE_THRESHOLD = 0.10;
export const SIGNAL_1_STATE_VOTE = "0 independent votes";

export type { FinraMonthlyFacts, EquityLocationObservation };

export type Signal1Evaluation = {
  completeness: "COMPLETE" | "INCOMPLETE" | "MALFORMED" | "STALE" | "FUTURE" | "DRAFT";
  yoyChange: number | null;
  qqqDistanceFromHighPct: number | null;
  spyDistanceFromHighPct: number | null;
  equityLocationMet: boolean | null;
  twoMonthDeclinePct: number | null;
  twoMonthDeclineMet: boolean | null;
  watch: boolean;
  forcedFlowConfirmer: boolean;
  status: string;
  conclusion: ManualEvidenceEntry["conclusion"];
  coverage: Coverage;
  freshness: FreshnessClass;
  canCertifyClear: false;
  stateVote: typeof SIGNAL_1_STATE_VOTE;
  supportingFact: string;
  currentValue: string;
  applyToSnapshot: boolean;
  skipReason?: string;
};

export type FinraWorkflowState = {
  monthlyReviewDue: boolean;
  awaitingVerification: boolean;
  appliedOnNextManualRefresh: boolean;
};

function finitePositive(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

function percentChange(now: number, prior: number) {
  if (!finitePositive(now) || !finitePositive(prior)) return null;
  return (now - prior) / prior;
}

function distanceFromHigh(close: number, high: number) {
  if (!Number.isFinite(close) || !finitePositive(high)) return null;
  return (high - close) / high;
}

function validMonth(value: string) {
  return /^\d{4}-\d{2}$/.test(value);
}

function validUrl(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

export function lastDayOfMonth(yyyyMm: string) {
  if (!validMonth(yyyyMm)) return "";
  const year = Number(yyyyMm.slice(0, 4));
  const month = Number(yyyyMm.slice(5, 7));
  return new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
}

export function nextFinraReviewDate(referenceMonth: string, now = new Date().toISOString()) {
  if (!validMonth(referenceMonth)) return "";
  const year = Number(referenceMonth.slice(0, 4));
  const month = Number(referenceMonth.slice(5, 7));
  const fromReference = new Date(Date.UTC(year, month + 1, 21)).toISOString().slice(0, 10);
  const nowDate = new Date(now);
  const thisMonth21 = new Date(Date.UTC(nowDate.getUTCFullYear(), nowDate.getUTCMonth(), 21));
  const fromNow = nowDate.getUTCDate() < 21
    ? thisMonth21
    : new Date(Date.UTC(nowDate.getUTCFullYear(), nowDate.getUTCMonth() + 1, 21));
  const fromNowDay = fromNow.toISOString().slice(0, 10);
  return fromNowDay > fromReference ? fromNowDay : fromReference;
}

export function expectedFinraReferenceMonth(now: string) {
  const date = new Date(now);
  const lagMonths = date.getUTCDate() >= 21 ? 1 : 2;
  const ref = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() - lagMonths, 1));
  return `${ref.getUTCFullYear()}-${String(ref.getUTCMonth() + 1).padStart(2, "0")}`;
}

function utcDay(value: string) {
  const iso = /^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T20:00:00.000Z` : value;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return Number.NaN;
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

function isFutureDate(value: string | undefined, now: string) {
  if (!value) return false;
  const day = utcDay(value);
  return Number.isFinite(day) && day > utcDay(now);
}

function formatTrillions(value: number) {
  return `$${(value / 1e12).toFixed(3)}T`;
}

function formatPct(fraction: number) {
  const pct = fraction * 100;
  return `${pct >= 0 ? "+" : ""}${pct.toFixed(1)}%`;
}

function locationLeg(leg: EquityLocationObservation | null | undefined) {
  if (!leg) return { distance: null as number | null, complete: false, sourceOk: false };
  const distance = distanceFromHigh(leg.close, leg.sixMonthHigh);
  const complete = distance !== null && validUrl(leg.sourceUrl) && Boolean(leg.observedAt) && !Number.isNaN(utcDay(leg.observedAt));
  return { distance, complete, sourceOk: complete };
}

function locationSentence(leg: EquityLocationObservation, distance: number) {
  const relation = distance === 0
    ? "at the six-month high"
    : distance < 0
      ? `${(Math.abs(distance) * 100).toFixed(2)}% above the six-month high`
      : `${(distance * 100).toFixed(2)}% below the six-month high`;
  return `${leg.symbol} ${leg.close} vs six-month high ${leg.sixMonthHigh} (${relation}; source ${leg.sourceUrl} on ${leg.observedAt})`;
}

export function equityStructureBreakPresent(snapshot: Snapshot, now: string) {
  const equity = snapshot.signals.find((item) => item.signal_id === 4);
  if (!equity || !evidenceCanConfirmGate(equity, now)) return false;
  const status = equity.status.toUpperCase();
  return status.includes("RED") || status.includes("CONFIRMED FAILURE");
}

function unknownEvaluation(overrides: Partial<Signal1Evaluation>): Signal1Evaluation {
  return {
    completeness: "INCOMPLETE",
    yoyChange: null,
    qqqDistanceFromHighPct: null,
    spyDistanceFromHighPct: null,
    equityLocationMet: null,
    twoMonthDeclinePct: null,
    twoMonthDeclineMet: null,
    watch: false,
    forcedFlowConfirmer: false,
    status: "UNKNOWN",
    conclusion: "UNCLEAR",
    coverage: "UNKNOWN",
    freshness: "UNKNOWN",
    canCertifyClear: false,
    stateVote: SIGNAL_1_STATE_VOTE,
    supportingFact: "FINRA monthly observation is incomplete. Missing or invalid evidence is not a CLEAR reading.",
    currentValue: "FINRA monthly observation incomplete",
    applyToSnapshot: false,
    skipReason: "incomplete",
    ...overrides,
  };
}

export function evaluateSignal1(input: {
  facts: FinraMonthlyFacts | null;
  now: string;
  equityStructureBreakPresent: boolean;
  verificationStatus?: ManualEvidenceEntry["verificationStatus"];
  evidenceStatus?: ManualEvidenceEntry["evidenceStatus"];
}): Signal1Evaluation {
  const verificationStatus = input.verificationStatus ?? "VERIFIED";
  const evidenceStatus = input.evidenceStatus ?? "CURRENT";
  if (evidenceStatus === "STALE") {
    return unknownEvaluation({
      completeness: "STALE",
      freshness: "STALE",
      skipReason: "stale",
      supportingFact: "FINRA monthly observation is stale. Stale evidence cannot confirm WATCH, forced flow, or CLEAR.",
    });
  }
  if (evidenceStatus === "UNKNOWN") {
    return unknownEvaluation({ skipReason: "unknown" });
  }
  const facts = input.facts;
  if (!facts) {
    return unknownEvaluation({ skipReason: "incomplete" });
  }

  const yoyChange = percentChange(facts.debitBalanceUsd, facts.priorYearDebitBalanceUsd);
  const malformedCore = !validMonth(facts.referenceMonth)
    || !validUrl(facts.sourceUrl)
    || !facts.sourceDate
    || Number.isNaN(utcDay(facts.sourceDate))
    || yoyChange === null
    || !finitePositive(facts.debitBalanceUsd)
    || !finitePositive(facts.priorYearDebitBalanceUsd);

  if (malformedCore) {
    return unknownEvaluation({
      completeness: "MALFORMED",
      skipReason: "malformed",
      supportingFact: "FINRA monthly observation is malformed. Malformed evidence cannot confirm WATCH, forced flow, or CLEAR.",
    });
  }

  if (isFutureDate(facts.sourceDate, input.now) || isFutureDate(facts.qqq?.observedAt, input.now) || isFutureDate(facts.spy?.observedAt, input.now)) {
    return unknownEvaluation({
      completeness: "FUTURE",
      skipReason: "future-dated",
      yoyChange,
      supportingFact: "FINRA monthly observation is future-dated and cannot be applied.",
    });
  }

  const qqq = locationLeg(facts.qqq);
  const spy = locationLeg(facts.spy);
  const qqqDistanceFromHighPct = qqq.complete ? qqq.distance : null;
  const spyDistanceFromHighPct = spy.complete ? spy.distance : null;
  const nearHigh = (distance: number | null) => distance !== null && distance <= EQUITY_NEAR_HIGH;
  let equityLocationMet: boolean | null = null;
  if (nearHigh(qqqDistanceFromHighPct) || nearHigh(spyDistanceFromHighPct)) equityLocationMet = true;
  else if (qqq.complete && spy.complete) equityLocationMet = false;

  const firstMonth = facts.twoMonthsPriorDebitBalanceUsd != null && facts.priorMonthDebitBalanceUsd != null
    ? percentChange(facts.priorMonthDebitBalanceUsd, facts.twoMonthsPriorDebitBalanceUsd)
    : null;
  const secondMonth = facts.priorMonthDebitBalanceUsd != null
    ? percentChange(facts.debitBalanceUsd, facts.priorMonthDebitBalanceUsd)
    : null;
  const twoMonthChange = facts.twoMonthsPriorDebitBalanceUsd != null
    ? percentChange(facts.debitBalanceUsd, facts.twoMonthsPriorDebitBalanceUsd)
    : null;
  let twoMonthDeclinePct: number | null = null;
  let twoMonthDeclineMet: boolean | null = null;
  if (firstMonth !== null && secondMonth !== null && twoMonthChange !== null) {
    twoMonthDeclinePct = -twoMonthChange;
    twoMonthDeclineMet = firstMonth < 0 && secondMonth < 0 && twoMonthDeclinePct >= TWO_MONTH_DECLINE_THRESHOLD;
  }

  const watch = yoyChange > YOY_WATCH_THRESHOLD && equityLocationMet === true;
  const forcedFlowConfirmer = twoMonthDeclineMet === true && input.equityStructureBreakPresent;
  const locationPartial = equityLocationMet === null;
  const coverage: Coverage = locationPartial ? "PARTIAL" : "MANUAL";
  const status = forcedFlowConfirmer && watch
    ? "WATCH — FORCED-FLOW CONFIRMER"
    : forcedFlowConfirmer
      ? "FORCED-FLOW CONFIRMER"
      : watch
        ? "WATCH"
        : locationPartial
          ? "PARTIAL"
          : "NO EVENT";
  const conclusion: ManualEvidenceEntry["conclusion"] = forcedFlowConfirmer
    ? "THRESHOLD_MET"
    : watch
      ? "WATCH"
      : locationPartial
        ? "UNCLEAR"
        : "NO_EVENT";
  const draft = verificationStatus === "DRAFT";

  const locationParts = [
    facts.qqq && qqqDistanceFromHighPct !== null ? locationSentence(facts.qqq, qqqDistanceFromHighPct) : facts.qqq ? `${facts.qqq.symbol} location check is incomplete.` : "QQQ six-month location was not recorded.",
    facts.spy && spyDistanceFromHighPct !== null ? locationSentence(facts.spy, spyDistanceFromHighPct) : facts.spy ? `${facts.spy.symbol} location check is incomplete.` : "SPY six-month location was not recorded.",
  ];
  const declineText = twoMonthDeclineMet === null
    ? "Two-month decline not established; prior-month debit values are required."
    : twoMonthDeclineMet
      ? `Two consecutive monthly declines total ${formatPct(twoMonthDeclinePct ?? 0).replace("+", "")}.`
      : `Two consecutive monthly declines totaling at least 10% are not present (${formatPct(twoMonthDeclinePct ?? 0).replace("+", "")} combined).`;
  const breakText = input.equityStructureBreakPresent
    ? "Independent equity-structure break is present."
    : "Independent equity-structure break is not present.";
  const labelText = forcedFlowConfirmer
    ? "Forced-flow confirmer only; Signal 1 still casts 0 independent votes."
    : watch
      ? "Vulnerability WATCH; Signal 1 still casts 0 independent votes."
      : "WATCH conditions are not met; Signal 1 still casts 0 independent votes.";

  const supportingFact = [
    `FINRA debit balances ${formatTrillions(facts.debitBalanceUsd)} for ${facts.referenceMonth} vs ${formatTrillions(facts.priorYearDebitBalanceUsd)} prior year (${formatPct(yoyChange)} YoY).`,
    `Source ${facts.sourceUrl} dated ${facts.sourceDate}.`,
    locationParts.join(" "),
    declineText,
    breakText,
    labelText,
  ].join(" ");

  return {
    completeness: draft ? "DRAFT" : locationPartial ? "INCOMPLETE" : "COMPLETE",
    yoyChange,
    qqqDistanceFromHighPct,
    spyDistanceFromHighPct,
    equityLocationMet,
    twoMonthDeclinePct,
    twoMonthDeclineMet,
    watch,
    forcedFlowConfirmer,
    status,
    conclusion,
    coverage,
    freshness: "CURRENT",
    canCertifyClear: false,
    stateVote: SIGNAL_1_STATE_VOTE,
    supportingFact,
    currentValue: `${formatTrillions(facts.debitBalanceUsd)} · ${formatPct(yoyChange)} YoY · ${facts.referenceMonth}`,
    applyToSnapshot: !draft && !locationPartial && verificationStatus === "VERIFIED" && evidenceStatus === "CURRENT",
    skipReason: draft ? "awaiting verification" : locationPartial ? "incomplete" : undefined,
  };
}

export function toSignal1ManualEntry(
  facts: FinraMonthlyFacts,
  meta: {
    checkedDate: string;
    reviewDate: string;
    verificationStatus: ManualEvidenceEntry["verificationStatus"];
    evidenceStatus: ManualEvidenceEntry["evidenceStatus"];
    evaluation: Signal1Evaluation;
    id?: string;
    notes?: string;
  },
): ManualEvidenceEntry {
  return {
    id: meta.id ?? "signal-1-finra",
    signalId: 1,
    signalName: "Runnable leverage",
    sourceUrl: facts.sourceUrl,
    observationDate: lastDayOfMonth(facts.referenceMonth),
    checkedDate: meta.checkedDate,
    conclusion: meta.evaluation.conclusion,
    supportingFact: meta.evaluation.supportingFact,
    evidenceStatus: meta.evidenceStatus,
    reviewDate: meta.reviewDate,
    notes: meta.notes ?? "",
    verificationStatus: meta.verificationStatus,
    finraMonthly: facts,
  };
}

function snapshotReferenceMonth(snapshot: Snapshot) {
  const item = snapshot.signals.find((entry) => entry.signal_id === 1);
  if (!item) return null;
  const fromValue = item.current_value.match(/(\d{4}-\d{2})/);
  if (fromValue) return fromValue[1]!;
  const observed = item.observed_at || item.effective_at;
  if (observed && /^\d{4}-\d{2}/.test(observed)) return observed.slice(0, 7);
  return null;
}

function entryInstant(value: string) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return Date.parse(observationInstant(value));
  return Date.parse(value);
}

export function finraWorkflowState(input: {
  now: string;
  snapshot: Snapshot;
  entries: ManualEvidenceEntry[];
}): FinraWorkflowState {
  const signalEntries = input.entries.filter((entry) => entry.signalId === 1);
  const awaitingVerification = signalEntries.some((entry) => entry.verificationStatus === "DRAFT");
  const signal = input.snapshot.signals.find((item) => item.signal_id === 1);
  const snapshotTime = Date.parse(signal?.observed_at || signal?.effective_at || "") || 0;
  const snapshotChecked = Date.parse(signal?.checked_at || signal?.retrieved_at || "") || 0;
  const appliedOnNextManualRefresh = signalEntries.some((entry) => {
    if (entry.verificationStatus !== "VERIFIED" || entry.evidenceStatus !== "CURRENT") return false;
    const observed = entryInstant(entry.observationDate);
    const checked = entryInstant(entry.checkedDate);
    const review = entryInstant(entry.reviewDate);
    if (!Number.isFinite(observed) || !Number.isFinite(checked) || !Number.isFinite(review)) return false;
    if (review < Date.parse(input.now)) return false;
    if (checked < observed) return false;
    const newerMonth = observed > snapshotTime;
    const sameMonthCorrection = observed === snapshotTime && checked > snapshotChecked;
    if (!newerMonth && !sameMonthCorrection) return false;
    const evaluation = evaluateSignal1({
      facts: entry.finraMonthly ?? null,
      now: input.now,
      equityStructureBreakPresent: equityStructureBreakPresent(input.snapshot, input.now),
      verificationStatus: entry.verificationStatus,
      evidenceStatus: entry.evidenceStatus,
    });
    return evaluation.applyToSnapshot;
  });
  const appliedMonth = snapshotReferenceMonth(input.snapshot);
  const expected = expectedFinraReferenceMonth(input.now);
  const monthlyReviewDue = !appliedOnNextManualRefresh && (!appliedMonth || appliedMonth < expected);
  return { monthlyReviewDue, awaitingVerification, appliedOnNextManualRefresh };
}
