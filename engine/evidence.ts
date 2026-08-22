export type EvidencePath = "AUTOMATED" | "PARTIAL" | "HUMAN_VERIFIED" | "NOT_IMPLEMENTED";
export type AttemptStatus = "SUCCEEDED" | "FAILED" | "UNAVAILABLE" | "HUMAN_REVIEW" | "UNCHANGED";

export type CollectorAttempt = {
  collector: string;
  signal_ids: number[];
  status: AttemptStatus;
  checked_at: string;
  detail: string;
};

export type RefreshReport = {
  checked_at: string;
  succeeded: number;
  failed: number;
  unavailable: number;
  human_review: number;
  unchanged: number;
  attempts: CollectorAttempt[];
};

export type ObservationStatus = "VALID" | "STALE" | "UNKNOWN";

export type DatedValue = {
  date: string;
  value: number;
};

export type NormalizedObservation<T> = {
  signal_id: number;
  observed_at: string;
  checked_at: string;
  expires_at: string;
  source_url: string;
  evidence_path: EvidencePath;
  status: ObservationStatus;
  value: T;
};

export function expiresAt(checkedAt: string, cadence: string) {
  const lower = cadence.toLowerCase();
  let hours = 72;
  if (lower.includes("hourly")) hours = 12;
  else if (lower.includes("daily")) hours = 72;
  else if (lower.includes("weekly")) hours = 240;
  else if (lower.includes("monthly")) hours = 1_080;
  else if (lower.includes("quarterly")) hours = 3_000;
  else if (lower.includes("event")) hours = 336;
  return new Date(new Date(checkedAt).getTime() + hours * 3_600_000).toISOString();
}

export function observationInstant(date: string) {
  return `${date}T20:00:00.000Z`;
}

export function isFutureObservation(observedAt: string, checkedAt: string) {
  return new Date(observedAt).getTime() > new Date(checkedAt).getTime();
}

export function rejectFutureObservations<T extends DatedValue>(rows: T[], checkedAt: string) {
  return rows.filter((row) => !isFutureObservation(observationInstant(row.date), checkedAt));
}

export function evaluateObservationStatus(observedAt: string, checkedAt: string, cadence: string): ObservationStatus {
  if (!observedAt || Number.isNaN(new Date(observedAt).getTime())) return "UNKNOWN";
  if (isFutureObservation(observedAt, checkedAt)) return "UNKNOWN";
  const expires = expiresAt(checkedAt, cadence);
  return new Date(checkedAt).getTime() > new Date(expires).getTime() ? "STALE" : "VALID";
}

export function combineObservationStatus(statuses: ObservationStatus[]): ObservationStatus {
  if (!statuses.length || statuses.some((status) => status === "UNKNOWN")) return "UNKNOWN";
  if (statuses.some((status) => status === "STALE")) return "STALE";
  return "VALID";
}

export function freshnessFromObservationStatus(status: ObservationStatus): "LIVE" | "CURRENT" | "STALE" | "UNKNOWN" {
  if (status === "VALID") return "CURRENT";
  if (status === "STALE") return "STALE";
  return "UNKNOWN";
}
