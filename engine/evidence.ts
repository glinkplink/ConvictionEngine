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

export type NormalizedObservation<T> = {
  signal_id: number;
  observed_at: string;
  checked_at: string;
  expires_at: string;
  source_url: string;
  evidence_path: EvidencePath;
  status: "VALID" | "STALE" | "UNKNOWN";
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
