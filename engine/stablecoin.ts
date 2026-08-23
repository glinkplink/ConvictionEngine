import type { FreshnessClass } from "../data/canonical.ts";
import {
  combineObservationStatus,
  evaluateObservationStatus,
  freshnessFromObservationStatus,
  isFutureObservation,
  type DatedValue,
  type ObservationStatus,
} from "./evidence.ts";

export const PEG_YELLOW = 0.995;
export const PEG_RED = 0.98;
export const PEG_YELLOW_HOURS = 6;
export const ISSUER_WOW_DROP = 0.03;
export const SUPPLY_FOUR_WEEK_DROP = 0.05;
export const SUPPLY_WEEK_DAYS = 7;
export const SUPPLY_FOUR_WEEK_DAYS = 28;

export type PegHour = {
  timestamp: string;
  vwap: number;
};

export type PegVenueSeries = {
  venue: string;
  symbol: "USDT" | "USDC";
  sourceUrl: string;
  observedAt: string;
  hours: PegHour[];
};

export type IssuerSupplySeries = {
  symbol: "USDT" | "USDC";
  sourceUrl: string;
  observedAt: string;
  history: DatedValue[];
};

export type IssuerReportFreshness = {
  issuer: "USDT" | "USDC";
  reportPeriodEnd: string;
  publishedAt: string;
  sourceUrl: string;
  cadenceDays: number;
  observationStatus: ObservationStatus;
  reserveFreshness: FreshnessClass;
  detail: string;
};

export type SupplyDecomposition = {
  expansion: number;
  contraction: number;
  reallocation: number;
  netExit: number;
  aggregateDelta: number;
  issuerDeltas: Record<"USDT" | "USDC", number>;
};

export type StablecoinEvaluation = {
  pegYellow: boolean;
  pegRed: boolean;
  issuerYellow: boolean;
  supplyRed: boolean;
  yellow: boolean;
  red: boolean;
  marketObservationStatus: ObservationStatus;
  reserveObservationStatus: ObservationStatus;
  observationStatus: ObservationStatus;
  freshness: FreshnessClass;
  coverage: "FULL" | "PARTIAL" | "UNKNOWN";
  canCertifyCalm: boolean;
  venueCount: number;
  pegHoursBelowYellow: number;
  pegHoursBelowRed: number;
  supplyChangeFourWeekPct: number | null;
  supplyChangeWeekPct: number | null;
  decomposition: SupplyDecomposition | null;
  issuerReports: IssuerReportFreshness[];
  explanation: string;
  observedAt: string | null;
};

function percentChange(now: number, prior: number) {
  if (!Number.isFinite(now) || !Number.isFinite(prior) || prior <= 0) return null;
  return (now - prior) / prior;
}

function supplyOnOrBefore(history: DatedValue[], targetDate: string) {
  const target = new Date(`${targetDate}T00:00:00.000Z`).getTime();
  let match: DatedValue | null = null;
  for (const row of history) {
    const time = new Date(`${row.date}T00:00:00.000Z`).getTime();
    if (time <= target) match = row;
    else break;
  }
  return match?.value ?? null;
}

function daysBefore(date: string, days: number) {
  const time = new Date(`${date}T00:00:00.000Z`);
  time.setUTCDate(time.getUTCDate() - days);
  return time.toISOString().slice(0, 10);
}

export function decomposeSupplyChanges(deltas: Record<"USDT" | "USDC", number>): SupplyDecomposition {
  const issuerDeltas = { ...deltas };
  const expansion = Math.max(issuerDeltas.USDT, 0) + Math.max(issuerDeltas.USDC, 0);
  const contraction = Math.max(-issuerDeltas.USDT, 0) + Math.max(-issuerDeltas.USDC, 0);
  const reallocation = Math.min(expansion, contraction);
  const netExit = Math.max(contraction - expansion, 0);
  return {
    expansion,
    contraction,
    reallocation,
    netExit,
    aggregateDelta: issuerDeltas.USDT + issuerDeltas.USDC,
    issuerDeltas,
  };
}

function alignVenueHours(series: PegVenueSeries[]) {
  const byTimestamp = new Map<string, Map<string, number>>();
  for (const venue of series) {
    for (const hour of venue.hours) {
      if (!byTimestamp.has(hour.timestamp)) byTimestamp.set(hour.timestamp, new Map());
      byTimestamp.get(hour.timestamp)!.set(`${venue.venue}:${venue.symbol}`, hour.vwap);
    }
  }
  return [...byTimestamp.entries()]
    .sort((left, right) => left[0].localeCompare(right[0]))
    .map(([timestamp, venues]) => ({ timestamp, venues }));
}

function consecutiveTail<T>(rows: T[], predicate: (row: T) => boolean) {
  let count = 0;
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    if (!predicate(rows[index]!)) break;
    count += 1;
  }
  return count;
}

function venuesBelowThreshold(venues: Map<string, number>, symbol: "USDT" | "USDC", threshold: number) {
  let count = 0;
  for (const [key, value] of venues.entries()) {
    if (!key.endsWith(`:${symbol}`)) continue;
    if (value < threshold) count += 1;
  }
  return count;
}

export function evaluatePegDuration(
  pegSeries: PegVenueSeries[],
  threshold: number,
  minimumVenues = 2,
  minimumHours = PEG_YELLOW_HOURS,
) {
  const aligned = alignVenueHours(pegSeries);
  const hourStates = aligned.map((row) => ({
    timestamp: row.timestamp,
    usdtVenues: venuesBelowThreshold(row.venues, "USDT", threshold),
    usdcVenues: venuesBelowThreshold(row.venues, "USDC", threshold),
  }));
  const usdtTail = consecutiveTail(hourStates, (row) => row.usdtVenues >= minimumVenues);
  const usdcTail = consecutiveTail(hourStates, (row) => row.usdcVenues >= minimumVenues);
  return {
    hoursBelow: Math.max(usdtTail, usdcTail),
    qualifying: usdtTail >= minimumHours || usdcTail >= minimumHours,
  };
}

export function evaluateIssuerReportFreshness(
  issuer: "USDT" | "USDC",
  reportPeriodEnd: string,
  publishedAt: string,
  sourceUrl: string,
  cadenceDays: number,
  checkedAt: string,
  cadence = issuer === "USDC" ? "Weekly" : "Quarterly",
): IssuerReportFreshness {
  const publishedStatus = evaluateObservationStatus(publishedAt, checkedAt, cadence);
  const ageDays = (new Date(checkedAt).getTime() - new Date(publishedAt).getTime()) / 86_400_000;
  const staleBetweenReports = ageDays > cadenceDays;
  const observationStatus = publishedStatus === "UNKNOWN"
    ? "UNKNOWN"
    : staleBetweenReports
      ? "STALE"
      : publishedStatus;
  const reserveFreshness: FreshnessClass = observationStatus === "VALID" ? "CURRENT" : observationStatus === "STALE" ? "STALE" : "UNKNOWN";
  const detail = staleBetweenReports
    ? `Reserve composition UNKNOWN between ${issuer} reports; last report ${reportPeriodEnd}.`
    : `${issuer} reserve report current through ${reportPeriodEnd}.`;
  return {
    issuer,
    reportPeriodEnd,
    publishedAt,
    sourceUrl,
    cadenceDays,
    observationStatus,
    reserveFreshness,
    detail,
  };
}

export function evaluateStablecoinGate(input: {
  pegSeries: PegVenueSeries[];
  supply: IssuerSupplySeries[];
  issuerReports: IssuerReportFreshness[];
  checkedAt: string;
  cadence: string;
  frontEndFundingStress: boolean;
}): StablecoinEvaluation {
  const venueNames = new Set(input.pegSeries.map((row) => row.venue));
  const venueCount = venueNames.size;
  const supplySymbols = new Set(input.supply.map((row) => row.symbol));

  const pegStatuses = input.pegSeries.map((row) => evaluateObservationStatus(row.observedAt, input.checkedAt, "Hourly"));
  const supplyStatuses = input.supply.map((row) => evaluateObservationStatus(row.observedAt, input.checkedAt, "Daily"));
  const reportStatuses = input.issuerReports.map((row) => row.observationStatus);
  const marketObservationStatus = combineObservationStatus([...pegStatuses, ...supplyStatuses]);
  const reportSymbols = new Set(input.issuerReports.map((row) => row.issuer));
  const hasBothReports = reportSymbols.has("USDT") && reportSymbols.has("USDC");
  const reserveObservationStatus = hasBothReports ? combineObservationStatus(reportStatuses) : "UNKNOWN";
  const observationStatus = combineObservationStatus([marketObservationStatus, reserveObservationStatus]);

  const hasBothSupply = supplySymbols.has("USDT") && supplySymbols.has("USDC");
  const hasPegCoverage = (symbol: "USDT" | "USDC", minimumHours: number) => {
    const qualifyingVenues = input.pegSeries
      .filter((row) => row.symbol === symbol && row.hours.length >= minimumHours)
      .map((row) => row.venue);
    return new Set(qualifyingVenues).size >= 2;
  };
  const pegYellowDataComplete = hasPegCoverage("USDT", PEG_YELLOW_HOURS) || hasPegCoverage("USDC", PEG_YELLOW_HOURS);
  const pegRedDataComplete = hasPegCoverage("USDT", 1) || hasPegCoverage("USDC", 1);
  const pegCalmDataComplete = hasPegCoverage("USDT", PEG_YELLOW_HOURS) && hasPegCoverage("USDC", PEG_YELLOW_HOURS);
  const supplyDataComplete = hasBothSupply && input.supply.every((row) => row.history.length >= SUPPLY_FOUR_WEEK_DAYS + 1);

  const coverage: StablecoinEvaluation["coverage"] = marketObservationStatus === "UNKNOWN"
    ? "UNKNOWN"
    : marketObservationStatus === "VALID" && reserveObservationStatus === "VALID" && pegCalmDataComplete && supplyDataComplete
      ? "FULL"
      : "PARTIAL";

  const pegYellowEval = pegYellowDataComplete && marketObservationStatus === "VALID"
    ? evaluatePegDuration(input.pegSeries, PEG_YELLOW)
    : { hoursBelow: 0, qualifying: false };
  const pegRedEval = pegRedDataComplete && marketObservationStatus === "VALID"
    ? evaluatePegDuration(input.pegSeries, PEG_RED, 2, 1)
    : { hoursBelow: 0, qualifying: false };

  let supplyChangeWeekPct: number | null = null;
  let supplyChangeFourWeekPct: number | null = null;
  let decomposition: SupplyDecomposition | null = null;
  let issuerYellow = false;

  if (supplyDataComplete && marketObservationStatus === "VALID") {
    const asOf = input.supply
      .map((row) => row.observedAt.slice(0, 10))
      .sort()
      .at(-1)!;
    const weekDate = daysBefore(asOf, SUPPLY_WEEK_DAYS);
    const fourWeekDate = daysBefore(asOf, SUPPLY_FOUR_WEEK_DAYS);
    const issuerDeltas = { USDT: 0, USDC: 0 } as Record<"USDT" | "USDC", number>;
    let totalNow = 0;
    let totalWeek = 0;
    let totalFourWeek = 0;

    for (const row of input.supply) {
      const now = supplyOnOrBefore(row.history, asOf);
      const week = supplyOnOrBefore(row.history, weekDate);
      const fourWeek = supplyOnOrBefore(row.history, fourWeekDate);
      if (now === null || week === null || fourWeek === null) continue;
      issuerDeltas[row.symbol] = now - week;
      totalNow += now;
      totalWeek += week;
      totalFourWeek += fourWeek;
    }

    decomposition = decomposeSupplyChanges(issuerDeltas);
    supplyChangeWeekPct = percentChange(totalNow, totalWeek);
    supplyChangeFourWeekPct = percentChange(totalNow, totalFourWeek);

    const issuerDrop = Object.entries(issuerDeltas).some(([symbol, delta]) => {
      const weekValue = supplyOnOrBefore(input.supply.find((row) => row.symbol === symbol as "USDT" | "USDC")!.history, weekDate)!;
      return weekValue > 0 && delta / weekValue <= -ISSUER_WOW_DROP;
    });
    const aggregateContraction = totalNow < totalWeek;
    const switchingOnly = decomposition.netExit === 0 && decomposition.reallocation > 0 && Math.abs(decomposition.aggregateDelta) < totalWeek * 0.001;
    issuerYellow = issuerDrop && aggregateContraction && !switchingOnly;
  }

  const supplyRed = supplyChangeFourWeekPct !== null && supplyChangeFourWeekPct <= -SUPPLY_FOUR_WEEK_DROP;
  const pegYellow = pegYellowEval.qualifying;
  const pegRed = pegRedEval.qualifying;
  const yellow = pegYellow || issuerYellow;
  const red = pegRed && supplyRed && input.frontEndFundingStress;

  const canCertifyCalm = marketObservationStatus === "VALID"
    && reserveObservationStatus === "VALID"
    && pegCalmDataComplete
    && supplyDataComplete
    && coverage === "FULL";

  const observedAt = [
    ...input.pegSeries.map((row) => row.observedAt),
    ...input.supply.map((row) => row.observedAt),
    ...input.issuerReports.map((row) => row.publishedAt),
  ].sort().at(-1) ?? null;

  let explanation: string;
  if (red) {
    explanation = `Peg below ${PEG_RED} on two venues, aggregate USDT+USDC ${(supplyChangeFourWeekPct! * 100).toFixed(1)}% over four weeks, and front-end funding stress are concurrent.`;
  } else if (yellow) {
    explanation = pegYellow && issuerYellow
      ? `Peg below ${PEG_YELLOW} for ${pegYellowEval.hoursBelow}h on two venues and issuer contraction with net exit ${decomposition?.netExit.toFixed(0) ?? "0"} confirmed.`
      : pegYellow
        ? `Peg below ${PEG_YELLOW} for ${pegYellowEval.hoursBelow} consecutive hours across two venues.`
        : `Issuer down ${(ISSUER_WOW_DROP * 100).toFixed(0)}%/week with aggregate contraction; reallocation ${decomposition?.reallocation.toFixed(0) ?? "0"}, net exit ${decomposition?.netExit.toFixed(0) ?? "0"}.`;
  } else if (marketObservationStatus !== "VALID") {
    explanation = "Live peg or supply evidence is missing, stale, future-dated, or incomplete; no calm certification is possible.";
  } else if (reserveObservationStatus !== "VALID") {
    explanation = "Peg and supply data are current, but issuer reserve composition is stale or unknown; calm cannot be certified.";
  } else if (!pegCalmDataComplete) {
    explanation = "Multi-venue peg coverage is incomplete; calm cannot be certified.";
  } else if (canCertifyCalm) {
    explanation = "USDT/USDC pegs, supply, and issuer reports are fresh; no peg-duration or aggregate-run threshold is met.";
  } else {
    explanation = "Partial stablecoin coverage blocks calm certification even though no yellow/red threshold is met.";
  }

  return {
    pegYellow,
    pegRed,
    issuerYellow,
    supplyRed,
    yellow,
    red,
    marketObservationStatus,
    reserveObservationStatus,
    observationStatus,
    freshness: freshnessFromObservationStatus(observationStatus),
    coverage,
    canCertifyCalm,
    venueCount,
    pegHoursBelowYellow: pegYellowEval.hoursBelow,
    pegHoursBelowRed: pegRedEval.hoursBelow,
    supplyChangeFourWeekPct,
    supplyChangeWeekPct,
    decomposition,
    issuerReports: input.issuerReports,
    explanation,
    observedAt,
  };
}

export function rejectFuturePegHours(hours: PegHour[], checkedAt: string) {
  return hours.filter((hour) => !isFutureObservation(hour.timestamp, checkedAt));
}
