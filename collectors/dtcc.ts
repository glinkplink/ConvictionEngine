import type { DatedValue } from "../engine/evidence.ts";
import { treasuryFailsFiveDayAverage } from "../engine/fast-funding.ts";

export const DTCC_TREASURY_FAILS_URL = "https://www.dtcc.com/data/failsdata.csv";

export type DtccTreasuryFails = {
  value: number;
  observedAt: string;
  checkedAt: string;
  releasedAt: string;
  sourceUrl: string;
  history: DatedValue[];
  units: "USD";
};

function parseDtccDate(raw: string): string | null {
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(raw.trim());
  if (!match) return null;
  const month = Number(match[1]);
  const day = Number(match[2]);
  const year = Number(match[3]);
  if (year <= 0 || month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) return null;
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function daysInMonth(year: number, month: number) {
  if (month === 2) return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28;
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

/** DTCC settlement rows are date-only, so represent the observation at UTC day start. */
function dtccObservedAt(settlementDate: string) {
  return `${settlementDate}T00:00:00.000Z`;
}

function utcCalendarDay(value: string) {
  const instant = value.length === 10 ? `${value}T00:00:00.000Z` : value;
  const parsed = new Date(instant);
  return Date.UTC(parsed.getUTCFullYear(), parsed.getUTCMonth(), parsed.getUTCDate());
}

/** Drop rows whose Treasury calendar date is after the source release/check calendar date. */
export function rejectFutureDtccRows(rows: DatedValue[], sourceReleasedAt: string) {
  const releaseDay = utcCalendarDay(sourceReleasedAt);
  return rows
    .filter((row) => utcCalendarDay(row.date) <= releaseDay)
    .sort((left, right) => left.date.localeCompare(right.date));
}

function parseDtccTreasuryAmount(raw: string): number {
  const trimmed = raw.trim();
  if (!trimmed || !/^\d+(?:\.\d+)?$/.test(trimmed)) {
    throw new Error("DTCC Treasury fails unavailable: invalid treasury amount");
  }
  const treasury = Number(trimmed);
  if (!Number.isFinite(treasury) || treasury < 0) {
    throw new Error("DTCC Treasury fails unavailable: invalid treasury amount");
  }
  return treasury;
}

function parseDtccHeader(line: string) {
  const columns = line.split(",").map((column) => column.trim().toLowerCase());
  const dateIndex = columns.indexOf("date");
  const treasuryIndex = columns.indexOf("treasury fails amount");
  if (dateIndex < 0 || treasuryIndex < 0) {
    throw new Error("DTCC Treasury fails unavailable: missing required columns");
  }
  return { dateIndex, treasuryIndex };
}

export function dtccReleasedAtFromLastModified(lastModified: string | null): string {
  if (!lastModified) throw new Error("DTCC Treasury fails unavailable: missing Last-Modified");
  const parsed = new Date(lastModified);
  if (Number.isNaN(parsed.getTime())) throw new Error("DTCC Treasury fails unavailable: missing Last-Modified");
  return parsed.toISOString();
}

export function parseDtccTreasuryFailsCsv(text: string, sourceReleasedAt: string): DatedValue[] {
  const lines = text.trim().split(/\r?\n/);
  if (lines.length < 2) throw new Error("DTCC Treasury fails unavailable: no trailer record");

  const { dateIndex, treasuryIndex } = parseDtccHeader(lines[0]!);
  const rows: DatedValue[] = [];
  const seenDates = new Set<string>();
  let recordCursor = 0;
  let trailerSeen = false;
  for (const line of lines.slice(1)) {
    if (!line.trim()) continue;
    if (trailerSeen) {
      throw new Error("DTCC Treasury fails unavailable: records after trailer");
    }

    const parts = line.split(",");
    const rawDate = parts[dateIndex]?.trim() ?? "";
    if (rawDate === "TRAILER") {
      recordCursor += 1;
      const trailerValue = parts[treasuryIndex]?.trim() ?? "";
      const trailerCount = /^\d+$/.test(trailerValue) ? Number(trailerValue) : Number.NaN;
      const expectedCount = recordCursor - 1;
      if (!Number.isFinite(trailerCount) || trailerCount !== expectedCount) {
        throw new Error("DTCC Treasury fails unavailable: trailer count mismatch");
      }
      trailerSeen = true;
      continue;
    }

    const isoDate = parseDtccDate(rawDate);
    if (!isoDate) {
      throw new Error("DTCC Treasury fails unavailable: invalid settlement date");
    }
    if (seenDates.has(isoDate)) {
      throw new Error("DTCC Treasury fails unavailable: duplicate settlement date");
    }
    seenDates.add(isoDate);
    const treasury = parseDtccTreasuryAmount(parts[treasuryIndex] ?? "");
    rows.push({ date: isoDate, value: treasury });
    recordCursor += 1;
  }

  if (!trailerSeen) throw new Error("DTCC Treasury fails unavailable: no trailer record");

  const filtered = rejectFutureDtccRows(rows, sourceReleasedAt);
  if (filtered.length !== rows.length) {
    throw new Error("DTCC Treasury fails unavailable: future rows dropped after trailer validation");
  }
  return filtered;
}

export function validateDtccResponse(contentType: string | null, body: string): void {
  const trimmed = body.trim();
  if (trimmed.startsWith("<") || /text\/html/i.test(contentType ?? "")) {
    throw new Error("DTCC Treasury fails unavailable: HTML response");
  }
  const header = trimmed.split(/\r?\n/)[0]?.toLowerCase() ?? "";
  if (!header.includes("date") || !header.includes("treasury fails amount")) {
    throw new Error("DTCC Treasury fails unavailable: unexpected format");
  }
}

export async function fetchDtccTreasuryFails(): Promise<DtccTreasuryFails> {
  const response = await fetch(DTCC_TREASURY_FAILS_URL);
  if (!response.ok) throw new Error("DTCC Treasury fails unavailable");
  const contentType = response.headers.get("content-type");
  const text = await response.text();
  validateDtccResponse(contentType, text);
  const releasedAt = dtccReleasedAtFromLastModified(response.headers.get("last-modified"));
  const history = parseDtccTreasuryFailsCsv(text, releasedAt);
  if (!history.length) throw new Error("DTCC Treasury fails incomplete");
  const latest = history.at(-1)!;
  const observedAt = dtccObservedAt(latest.date);
  // Capture this only after the body has passed all validation, not when the
  // HTTP response first arrived.
  const checkedAt = new Date().toISOString();
  if (Date.parse(observedAt) > Date.parse(releasedAt) || Date.parse(releasedAt) > Date.parse(checkedAt)) {
    throw new Error("DTCC Treasury fails unavailable: impossible observation timeline");
  }
  const fiveDayAverage = treasuryFailsFiveDayAverage(history);
  return {
    value: fiveDayAverage ?? latest.value,
    observedAt,
    checkedAt,
    releasedAt,
    sourceUrl: DTCC_TREASURY_FAILS_URL,
    history,
    units: "USD",
  };
}
