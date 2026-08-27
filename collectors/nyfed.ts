import { isConsecutiveUsBusinessSession } from "../engine/evidence.ts";

export type NyFedRepoOperation = {
  operationDate: string;
  operationType: string;
  operationMethod: string;
  totalAmountBillions: number;
  releasedAt: string | null;
  sourceUrl: string;
};

type NyFedRepoResponse = {
  repo?: {
    operations?: Array<{
      operationDate?: string;
      operationType?: string;
      operationMethod?: string;
      totalAmt?: number;
      totalAmtAccepted?: number;
      totalAmtSubmitted?: number;
      lastUpdated?: string;
      releaseTime?: string;
      note?: string;
    }>;
  };
};

function dateAtUtc(year: number, month: number, day: number) {
  return Date.UTC(year, month, day);
}

function nthWeekdayOfMonth(year: number, month: number, weekday: number, nth: number) {
  const firstWeekday = new Date(dateAtUtc(year, month, 1)).getUTCDay();
  return 1 + ((weekday - firstWeekday + 7) % 7) + (nth - 1) * 7;
}

function easternOffsetHours(date: Date) {
  const year = date.getUTCFullYear();
  const dstStarts = nthWeekdayOfMonth(year, 2, 0, 2);
  const dstEnds = nthWeekdayOfMonth(year, 10, 0, 1);
  const day = dateAtUtc(year, date.getUTCMonth(), date.getUTCDate());
  return day >= dateAtUtc(year, 2, dstStarts) && day < dateAtUtc(year, 10, dstEnds) ? 4 : 5;
}

export function parseNyFedLastUpdated(value: string): string | null {
  const match = value.trim().match(/^(\d{4})-(\d{2})-(\d{2})\s+(\d{2}):(\d{2}):(\d{2})$/);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  const base = new Date(dateAtUtc(year, month, day));
  const offset = easternOffsetHours(base);
  return new Date(
    dateAtUtc(year, month, day) + (hour + offset) * 3_600_000 + minute * 60_000 + second * 1_000,
  ).toISOString();
}

function operationAmountBillions(operation: {
  totalAmt?: number;
  totalAmtAccepted?: number;
  totalAmtSubmitted?: number;
}) {
  const raw = operation.totalAmtAccepted ?? operation.totalAmt;
  return Number.isFinite(raw) ? raw! / 1_000_000_000 : Number.NaN;
}

function operationReleasedAt(operation: {
  operationDate?: string;
  lastUpdated?: string;
  releaseTime?: string;
}): string | null {
  if (operation.lastUpdated) {
    const parsed = parseNyFedLastUpdated(operation.lastUpdated);
    if (parsed) return parsed;
  }
  if (operation.operationDate && operation.releaseTime) {
    const [hourText, minuteText] = operation.releaseTime.split(":");
    const hour = Number(hourText);
    const minute = Number(minuteText);
    if (Number.isFinite(hour) && Number.isFinite(minute)) {
      const [year, month, day] = operation.operationDate.split("-").map(Number);
      const base = new Date(dateAtUtc(year, month - 1, day));
      const offset = easternOffsetHours(base);
      return new Date(
        dateAtUtc(year, month - 1, day) + (hour + offset) * 3_600_000 + minute * 60_000,
      ).toISOString();
    }
  }
  return null;
}

const REPO_RESULTS_URL = "https://markets.newyorkfed.org/api/rp/all/all/results/lastTwoWeeks.json";

export function isNyFedSrfOperation(operation: Pick<NyFedRepoOperation, "operationType" | "operationMethod">): boolean {
  if (/reverse repo/i.test(operation.operationType)) return false;
  if (/standing repo facility/i.test(operation.operationType)) return true;
  return /^repo$/i.test(operation.operationType.trim())
    && /full allotment/i.test(operation.operationMethod ?? "");
}

export async function fetchRecentRepoOperations(checkedAt: string = new Date().toISOString()): Promise<NyFedRepoOperation[]> {
  const response = await fetch(REPO_RESULTS_URL);
  if (!response.ok) throw new Error("NY Fed repo operations unavailable");
  const json = await response.json() as NyFedRepoResponse;
  const operations = json.repo?.operations ?? [];
  const checkedMs = new Date(checkedAt).getTime();
  return operations.flatMap((operation) => {
    const operationDate = operation.operationDate;
    const totalAmountBillions = operationAmountBillions(operation);
    if (!operationDate || !Number.isFinite(totalAmountBillions)) return [];
    const releasedAt = operationReleasedAt(operation);
    if (releasedAt && new Date(releasedAt).getTime() > checkedMs) return [];
    return [{
      operationDate,
      operationType: operation.operationType ?? "Unknown",
      operationMethod: operation.operationMethod ?? "",
      totalAmountBillions,
      releasedAt,
      sourceUrl: REPO_RESULTS_URL,
    }];
  });
}

function dailySrfAmountsByDate(operations: NyFedRepoOperation[]) {
  const amountByDate = new Map<string, number>();
  for (const operation of operations.filter(isNyFedSrfOperation)) {
    const prior = amountByDate.get(operation.operationDate) ?? 0;
    amountByDate.set(operation.operationDate, Math.max(prior, operation.totalAmountBillions));
  }
  return [...amountByDate.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([date, value]) => ({ date, value }));
}

function tailPersistedBusinessSessionsAtThreshold(
  operations: NyFedRepoOperation[],
  thresholdBillions: number,
) {
  const qualifyingDates = dailySrfAmountsByDate(operations)
    .filter((row) => row.value >= thresholdBillions);
  if (!qualifyingDates.length) return 0;
  let tail = 1;
  for (let index = qualifyingDates.length - 1; index > 0; index -= 1) {
    const later = qualifyingDates[index]!;
    const earlier = qualifyingDates[index - 1]!;
    if (!isConsecutiveUsBusinessSession(earlier.date, later.date)) break;
    tail += 1;
  }
  return tail;
}

export type SrfStressResult = {
  qualifying: NyFedRepoOperation[];
  latest: NyFedRepoOperation | null;
  observed: boolean;
  unresolvedCalendar: boolean;
  persistedBusinessSessions: number;
};

export function recentSrfStress(operations: NyFedRepoOperation[], thresholdBillions = 5): SrfStressResult {
  const srf = operations.filter(isNyFedSrfOperation);
  const qualifying = srf.filter((operation) => operation.totalAmountBillions >= thresholdBillions);
  const persistedBusinessSessions = tailPersistedBusinessSessionsAtThreshold(operations, thresholdBillions);
  const observed = persistedBusinessSessions >= 2;
  return {
    qualifying,
    latest: qualifying.at(-1) ?? null,
    observed,
    unresolvedCalendar: qualifying.length > 0 && !observed,
    persistedBusinessSessions,
  };
}

export function formatSrfStressDetail(stress: SrfStressResult): string {
  if (!stress.latest) return "No SRF accepted usage in the last two weeks";
  const latest = `SRF ${stress.latest.totalAmountBillions.toFixed(1)}B accepted on ${stress.latest.operationDate}`;
  if (stress.observed) {
    return `${latest}; persisted across two consecutive US business sessions at/above $5B`;
  }
  if (stress.unresolvedCalendar) {
    return `${latest}; unresolved calendar technical vs nonroutine SRF (usage ingested; no Yellow vote)`;
  }
  return latest;
}
