import type { FreshnessClass } from "../data/canonical.ts";
import {
  combineObservationStatus,
  evaluateH10ObservationStatus,
  evaluateObservationStatus,
  evaluateVixSessionObservationStatus,
  firstUsSettlementSessionOnOrAfter,
  freshnessFromObservationStatus,
  type DatedValue,
  type ObservationStatus,
} from "./evidence.ts";

export type YenVolEvaluation = {
  yenPct10: number | null;
  vix: number | null;
  coupledYellow: boolean;
  redCandidate: boolean;
  observationStatus: ObservationStatus;
  freshness: FreshnessClass;
  canCertifyCalm: boolean;
  coverage: "FULL" | "PARTIAL" | "UNKNOWN";
  dexjpusObservedAt: string | null;
  vixObservedAt: string | null;
};

export type FundingFactId =
  | "rate_spread"
  | "sofr_dispersion"
  | "treasury_fails"
  | "srf_facility"
  | "dealer_prime";

export type FundingFact = {
  id: FundingFactId;
  label: string;
  active: boolean;
  available: boolean;
  detail: string;
};

export type FundingEvaluation = {
  facts: FundingFact[];
  activeFactCount: number;
  yellow: boolean;
  red: boolean;
  observationStatus: ObservationStatus;
  freshness: FreshnessClass;
  canCertifyCalm: boolean;
  coverage: "PARTIAL" | "UNKNOWN";
  observedAt: string | null;
  persistenceDays: number;
};

const YEN_SESSIONS = 10;
const YEN_RED_SESSIONS = 20;
const RATE_SPREAD_BP = 20;
const DISPERSION_BP = 25;
const PERSISTENCE_DAYS = 3;
const TREASURY_FAILS_ONE_YEAR_MULTIPLIER = 3;
const TREASURY_FAILS_FIVE_DAY_SESSIONS = 5;

function sortedTreasuryFailsHistory(history: DatedValue[]) {
  return [...history].sort((left, right) => left.date.localeCompare(right.date));
}

export function yenAppreciationPct(history: DatedValue[], sessions = YEN_SESSIONS) {
  if (history.length < sessions + 1) return null;
  const latest = history.at(-1)!;
  const base = history.at(-(sessions + 1))!;
  return (base.value / latest.value) - 1;
}

export function percentile(values: number[], pct: number) {
  if (!values.length) return Number.NaN;
  const sorted = [...values].sort((left, right) => left - right);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((pct / 100) * sorted.length) - 1));
  return sorted[index]!;
}

export function alignSeries(left: DatedValue[], right: DatedValue[]) {
  const rightByDate = new Map(right.map((row) => [row.date, row.value]));
  return left.flatMap((row) => {
    const match = rightByDate.get(row.date);
    return match === undefined ? [] : [{ date: row.date, left: row.value, right: match }];
  });
}

function consecutiveTail<T>(rows: T[], predicate: (row: T) => boolean) {
  let count = 0;
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    if (!predicate(rows[index]!)) break;
    count += 1;
  }
  return count;
}

function spreadHistoryBp(rate: DatedValue[], iorb: DatedValue[]) {
  return alignSeries(rate, iorb).map((row) => ({ date: row.date, value: (row.left - row.right) * 100 }));
}

function dispersionHistoryBp(sofr99: DatedValue[], sofr25: DatedValue[]) {
  return alignSeries(sofr99, sofr25).map((row) => ({ date: row.date, value: (row.left - row.right) * 100 }));
}

function qualifiesRateSpread(spreads: DatedValue[]) {
  if (!spreads.length) return { active: false, detail: "SOFR/TGCR–IORB spread unavailable" };
  const latest = spreads.at(-1)!.value;
  const history = spreads.map((row) => row.value);
  const threshold = percentile(history, 99);
  const twoDay = consecutiveTail(spreads, (row) => row.value >= RATE_SPREAD_BP) >= 2;
  const extreme = Number.isFinite(threshold) && latest >= threshold && latest >= RATE_SPREAD_BP;
  const active = twoDay || extreme;
  return {
    active,
    detail: active
      ? `Spread ${latest.toFixed(0)} bp${twoDay ? " for two sessions" : ""}${extreme ? " at/above 99th percentile" : ""}`
      : `Spread ${latest.toFixed(0)} bp below ${RATE_SPREAD_BP} bp trigger`,
  };
}

function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((left, right) => left - right);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1]! + sorted[mid]!) / 2 : sorted[mid]!;
}

function isLeapYear(year: number) {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

function calendarDaysInMonth(year: number, month: number) {
  if (month === 2) return isLeapYear(year) ? 29 : 28;
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

function parseCalendarDate(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year <= 0 || month < 1 || month > 12 || day < 1 || day > calendarDaysInMonth(year, month)) return null;
  return { year, month, day };
}

function trailingCalendarYearStart(latestDate: string) {
  const latest = parseCalendarDate(latestDate);
  if (!latest || latest.year <= 1) return null;
  const year = latest.year - 1;
  const day = Math.min(latest.day, calendarDaysInMonth(year, latest.month));
  return `${String(year).padStart(4, "0")}-${String(latest.month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function trailingOneYearTreasuryFailsHistory(history: DatedValue[]) {
  const sorted = sortedTreasuryFailsHistory(history);
  if (!sorted.length || sorted.some((row) => !parseCalendarDate(row.date) || !Number.isFinite(row.value) || row.value < 0)) {
    return null;
  }
  const latest = sorted.at(-1)!;
  const windowStart = trailingCalendarYearStart(latest.date);
  if (!windowStart) return null;
  const firstRequiredSession = firstUsSettlementSessionOnOrAfter(windowStart);
  if (!firstRequiredSession || sorted[0]!.date > firstRequiredSession) return null;
  return sorted.filter((row) => row.date >= windowStart && row.date <= latest.date);
}

/** DTCC FiFailsStore rolling 5-day Treasury average on the latest date (USD). */
export function treasuryFailsFiveDayAverage(history: DatedValue[]) {
  const sorted = sortedTreasuryFailsHistory(history);
  if (sorted.length < TREASURY_FAILS_FIVE_DAY_SESSIONS) return null;
  const window: number[] = [];
  let latestFiveDay: number | null = null;
  for (const row of sorted) {
    if (window.length >= TREASURY_FAILS_FIVE_DAY_SESSIONS) window.shift();
    window.push(row.value);
    if (window.length === TREASURY_FAILS_FIVE_DAY_SESSIONS) {
      latestFiveDay = window.reduce((sum, value) => sum + value, 0) / TREASURY_FAILS_FIVE_DAY_SESSIONS;
    }
  }
  return latestFiveDay;
}

/** Median of the source-complete trailing calendar year of daily Treasury fails (USD). */
export function treasuryFailsOneYearMedian(history: DatedValue[]) {
  const trailingYear = trailingOneYearTreasuryFailsHistory(history);
  return trailingYear ? median(trailingYear.map((row) => row.value)) : null;
}

function formatTreasuryFailsUsd(value: number) {
  return `$${(value / 1_000_000_000).toFixed(2)}B`;
}

export function qualifiesTreasuryFailsOneYear(history: DatedValue[]) {
  const fiveDay = treasuryFailsFiveDayAverage(history);
  const oneYearMedian = treasuryFailsOneYearMedian(history);
  if (fiveDay === null || oneYearMedian === null) {
    return {
      active: false,
      available: false,
      detail: "Insufficient DTCC Treasury fails history for trailing one-year median comparison",
    };
  }
  const threshold = TREASURY_FAILS_ONE_YEAR_MULTIPLIER * oneYearMedian;
  const active = fiveDay > threshold;
  return {
    active,
    available: true,
    detail: active
      ? `5-day avg ${formatTreasuryFailsUsd(fiveDay)} above ${TREASURY_FAILS_ONE_YEAR_MULTIPLIER}× 12-month daily median (${formatTreasuryFailsUsd(threshold)})`
      : `5-day avg ${formatTreasuryFailsUsd(fiveDay)} below ${TREASURY_FAILS_ONE_YEAR_MULTIPLIER}× 12-month daily median (${formatTreasuryFailsUsd(threshold)})`,
  };
}

function qualifiesDispersion(spreads: DatedValue[]) {
  if (!spreads.length) return { active: false, detail: "SOFR99–SOFR25 spread unavailable" };
  const latest = spreads.at(-1)!.value;
  const history = spreads.map((row) => row.value);
  const threshold = percentile(history, 99);
  const twoDay = consecutiveTail(spreads, (row) => row.value >= DISPERSION_BP) >= 2;
  const extreme = Number.isFinite(threshold) && latest >= threshold && latest >= DISPERSION_BP;
  const active = twoDay || extreme;
  return {
    active,
    detail: active
      ? `Dispersion ${latest.toFixed(0)} bp${twoDay ? " for two sessions" : ""}${extreme ? " at/above 99th percentile" : ""}`
      : `Dispersion ${latest.toFixed(0)} bp below ${DISPERSION_BP} bp trigger`,
  };
}

export function evaluateYenVolatilityGate(input: {
  dexjpus: DatedValue[];
  dexjpusObservedAt: string;
  dexjpusReleasedAt: string;
  dexjpusAvailableAt: string;
  vix: number;
  vixObservedAt: string;
  checkedAt: string;
  dexjpusExpiresAt: string;
}): YenVolEvaluation {
  const yenPct10 = yenAppreciationPct(input.dexjpus, YEN_SESSIONS);
  const yenPct20 = yenAppreciationPct(input.dexjpus, YEN_RED_SESSIONS);
  const dexStatus = evaluateH10ObservationStatus({
    observedAt: input.dexjpusObservedAt,
    releasedAt: input.dexjpusReleasedAt,
    availableAt: input.dexjpusAvailableAt,
    expiresAt: input.dexjpusExpiresAt,
  }, input.checkedAt);
  const vixStatus = evaluateVixSessionObservationStatus(input.vixObservedAt, input.checkedAt);
  const observationStatus = combineObservationStatus([dexStatus, vixStatus]);
  const hasHistory = yenPct10 !== null;
  const hasVix = Number.isFinite(input.vix);
  const coupledYellow = observationStatus === "VALID" && hasHistory && hasVix && yenPct10 >= 0.05 && input.vix > 25;
  const redCandidate = observationStatus === "VALID" && yenPct20 !== null && yenPct20 >= 0.08 && input.vix > 30;
  const canCertifyCalm = observationStatus === "VALID" && hasHistory && hasVix;
  return {
    yenPct10,
    vix: input.vix,
    coupledYellow,
    redCandidate,
    observationStatus,
    freshness: freshnessFromObservationStatus(observationStatus),
    canCertifyCalm,
    coverage: canCertifyCalm ? "FULL" : observationStatus === "UNKNOWN" ? "UNKNOWN" : "PARTIAL",
    dexjpusObservedAt: input.dexjpusObservedAt,
    vixObservedAt: input.vixObservedAt,
  };
}

export function evaluateFundingGate(input: {
  sofr: DatedValue[];
  tgcr: DatedValue[];
  sofr25: DatedValue[];
  sofr99: DatedValue[];
  iorb: DatedValue[];
  treasuryFails?: DatedValue[];
  observedAt: string;
  checkedAt: string;
  cadence: string;
  srfStress: boolean;
  srfDetail: string;
  dealerPrimeFact?: boolean;
  dealerPrimeDetail?: string;
}): FundingEvaluation {
  const observationStatus = evaluateObservationStatus(input.observedAt, input.checkedAt, input.cadence);
  const sofrSpread = spreadHistoryBp(input.sofr, input.iorb);
  const tgcrSpread = spreadHistoryBp(input.tgcr, input.iorb);
  const sofrRate = qualifiesRateSpread(sofrSpread);
  const tgcrRate = qualifiesRateSpread(tgcrSpread);
  const rateSpreadActive = sofrRate.active || tgcrRate.active;
  const rateSpreadDetail = [sofrRate.detail, tgcrRate.detail].filter((detail, index, all) => all.indexOf(detail) === index).join(" · ");
  const dispersion = qualifiesDispersion(dispersionHistoryBp(input.sofr99, input.sofr25));
  const oneYearTreasuryFails = qualifiesTreasuryFailsOneYear(input.treasuryFails ?? []);
  const treasuryFails: FundingFact = {
    id: "treasury_fails",
    label: "DTCC Treasury fails",
    // Canon requires both one-year and three-year legs; three-year remains DEFERRED.
    active: false,
    available: oneYearTreasuryFails.available,
    detail: oneYearTreasuryFails.available
      ? `${oneYearTreasuryFails.detail}; three-year 95th percentile unavailable (DEFERRED)`
      : oneYearTreasuryFails.detail,
  };
  const srfFact: FundingFact = {
    id: "srf_facility",
    label: "Standing Repo Facility use",
    active: input.srfStress,
    available: true,
    detail: input.srfDetail,
  };
  const dealerFact: FundingFact = {
    id: "dealer_prime",
    label: "Documented dealer/prime reduction",
    active: Boolean(input.dealerPrimeFact),
    available: Boolean(input.dealerPrimeDetail),
    detail: input.dealerPrimeDetail ?? "Requires verified manual evidence",
  };
  const facts: FundingFact[] = [
    { id: "rate_spread", label: "SOFR/TGCR–IORB spread", active: rateSpreadActive, available: sofrSpread.length > 0 || tgcrSpread.length > 0, detail: rateSpreadDetail },
    { id: "sofr_dispersion", label: "SOFR99–SOFR25 dispersion", active: dispersion.active, available: dispersionHistoryBp(input.sofr99, input.sofr25).length > 0, detail: dispersion.detail },
    treasuryFails,
    srfFact,
    dealerFact,
  ];
  const activeFactCount = facts.filter((fact) => fact.active).length;
  const persistenceDays = Math.max(
    consecutiveTail(sofrSpread, (row) => row.value >= RATE_SPREAD_BP),
    consecutiveTail(tgcrSpread, (row) => row.value >= RATE_SPREAD_BP),
    consecutiveTail(dispersionHistoryBp(input.sofr99, input.sofr25), (row) => row.value >= DISPERSION_BP),
  );
  const yellow = observationStatus === "VALID" && activeFactCount >= 2;
  const red = yellow && persistenceDays >= PERSISTENCE_DAYS && (srfFact.active || dealerFact.active);
  const canCertifyCalm = false;
  return {
    facts,
    activeFactCount,
    yellow,
    red,
    observationStatus,
    freshness: freshnessFromObservationStatus(observationStatus),
    canCertifyCalm,
    coverage: observationStatus === "UNKNOWN" ? "UNKNOWN" : "PARTIAL",
    observedAt: input.observedAt,
    persistenceDays,
  };
}

export function sofrIorbOnlyWouldClear(facts: FundingFact[]) {
  const active = facts.filter((fact) => fact.active);
  return active.length <= 1 && active.every((fact) => fact.id === "rate_spread");
}
