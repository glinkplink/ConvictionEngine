import { observationInstant, rejectFutureObservations, type DatedValue } from "../engine/evidence.ts";
import { treasuryFailsFiveDayAverage } from "../engine/fast-funding.ts";

export const DTCC_TREASURY_FAILS_URL = "https://www.dtcc.com/data/failsdata.csv";

export type DtccTreasuryFails = {
  value: number;
  observedAt: string;
  checkedAt: string;
  releasedAt?: string;
  sourceUrl: string;
  history: DatedValue[];
  units: "USD";
};

function parseDtccDate(raw: string): string | null {
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(raw.trim());
  if (!match) return null;
  const month = match[1]!.padStart(2, "0");
  const day = match[2]!.padStart(2, "0");
  const year = match[3];
  return `${year}-${month}-${day}`;
}

export function parseDtccTreasuryFailsCsv(text: string, checkedAt: string): DatedValue[] {
  const lines = text.trim().split(/\r?\n/);
  if (lines.length < 2) return [];

  const rows: DatedValue[] = [];
  for (const line of lines.slice(1)) {
    if (!line.trim()) continue;
    const parts = line.split(",");
    const rawDate = parts[0]?.trim() ?? "";
    if (/^TRAILER/i.test(rawDate)) continue;
    const isoDate = parseDtccDate(rawDate);
    if (!isoDate) continue;
    const treasury = Number(parts[1]);
    if (!Number.isFinite(treasury)) continue;
    rows.push({ date: isoDate, value: treasury });
  }
  return rejectFutureObservations(rows, checkedAt);
}

export function validateDtccResponse(contentType: string | null, body: string): void {
  const trimmed = body.trim();
  if (trimmed.startsWith("<") || /text\/html/i.test(contentType ?? "")) {
    throw new Error("DTCC Treasury fails unavailable: HTML response");
  }
  if (!trimmed.toLowerCase().startsWith("date,")) {
    throw new Error("DTCC Treasury fails unavailable: unexpected format");
  }
}

export async function fetchDtccTreasuryFails(): Promise<DtccTreasuryFails> {
  const response = await fetch(DTCC_TREASURY_FAILS_URL);
  if (!response.ok) throw new Error("DTCC Treasury fails unavailable");
  const checkedAt = new Date().toISOString();
  const contentType = response.headers.get("content-type");
  const text = await response.text();
  validateDtccResponse(contentType, text);
  const history = parseDtccTreasuryFailsCsv(text, checkedAt);
  if (!history.length) throw new Error("DTCC Treasury fails incomplete");
  const latest = history.at(-1)!;
  const lastModified = response.headers.get("last-modified");
  const releasedAt = lastModified ? new Date(lastModified).toISOString() : undefined;
  const fiveDayAverage = treasuryFailsFiveDayAverage(history);
  return {
    value: fiveDayAverage ?? latest.value,
    observedAt: observationInstant(latest.date),
    checkedAt,
    releasedAt,
    sourceUrl: DTCC_TREASURY_FAILS_URL,
    history,
    units: "USD",
  };
}
