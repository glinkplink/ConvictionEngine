export type EvidencePath = "AUTOMATED" | "PARTIAL" | "HUMAN_VERIFIED" | "NOT_IMPLEMENTED";
export type AttemptStatus = "SUCCEEDED" | "FAILED" | "UNAVAILABLE" | "HUMAN_REVIEW" | "UNCHANGED";

export type CollectorAttempt = {
  collector: string;
  signal_ids: number[];
  status: AttemptStatus;
  checked_at: string;
  detail: string;
};

export type ManualEvidenceReport = {
  applied: number;
  skipped_stale_or_older: number;
  awaiting_verification: number;
  details: string[];
};

export type RefreshReport = {
  checked_at: string;
  succeeded: number;
  failed: number;
  unavailable: number;
  human_review: number;
  unchanged: number;
  attempts: CollectorAttempt[];
  manual_evidence?: ManualEvidenceReport;
};

export const B2_SLOW_SIGNAL_IDS = [4, 7, 5] as const;
export const B2_FAST_SIGNAL_IDS = [2, 3, 9] as const;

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

export function expiresAt(observedAt: string, cadence: string) {
  const lower = cadence.toLowerCase();
  let hours = 72;
  if (lower.includes("hourly")) hours = 12;
  else if (lower.includes("daily")) hours = 72;
  else if (lower.includes("weekly")) hours = 240;
  else if (lower.includes("monthly")) hours = 1_080;
  else if (lower.includes("quarterly")) hours = 3_000;
  else if (lower.includes("event")) hours = 336;
  return new Date(new Date(observedAt).getTime() + hours * 3_600_000).toISOString();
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

function parseTime(value?: string) {
  if (!value) return Number.NaN;
  return new Date(value).getTime();
}

function utcDay(time: number) {
  const date = new Date(time);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

function hasImpossibleDateSequence(observed: number, checked: number, expires?: number) {
  if (checked < observed) return true;
  if (Number.isFinite(expires) && expires < checked) return true;
  return false;
}

export function evaluateObservationStatus(observedAt: string, checkedAt: string, cadence: string): ObservationStatus {
  if (!observedAt || Number.isNaN(new Date(observedAt).getTime())) return "UNKNOWN";
  if (isFutureObservation(observedAt, checkedAt)) return "UNKNOWN";
  const expires = expiresAt(observedAt, cadence);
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

export type RetainedObservation = {
  observed_at?: string;
  checked_at?: string;
  expires_at?: string;
  effective_at: string;
  retrieved_at: string;
  cadence: string;
  freshness?: string;
  evidence_path?: EvidencePath;
};

export function effectiveExpiryAt(signal: RetainedObservation): string {
  const observedAt = signal.observed_at || signal.effective_at;
  if (signal.evidence_path === "HUMAN_VERIFIED" && signal.expires_at && Number.isFinite(parseTime(signal.expires_at))) {
    return signal.expires_at;
  }
  const derived = expiresAt(observedAt, signal.cadence);
  const stored = parseTime(signal.expires_at);
  if (!Number.isFinite(stored)) return derived;
  return new Date(Math.min(stored, parseTime(derived))).toISOString();
}

export function evaluateRetainedObservationStatus(signal: RetainedObservation, now: string): ObservationStatus {
  const observedAt = signal.observed_at || signal.effective_at;
  const checkedAt = signal.checked_at || signal.retrieved_at;
  const observed = parseTime(observedAt);
  const checked = parseTime(checkedAt);
  const nowTime = parseTime(now);
  if (!Number.isFinite(observed) || !Number.isFinite(checked) || !Number.isFinite(nowTime)) return "UNKNOWN";
  if (observed > nowTime) return "UNKNOWN";
  if (utcDay(checked) > utcDay(nowTime)) return "UNKNOWN";
  if (checked < observed) return "UNKNOWN";
  const stored = parseTime(signal.expires_at);
  if (signal.evidence_path === "HUMAN_VERIFIED") {
    if (hasImpossibleDateSequence(observed, checked, stored) || !Number.isFinite(stored)) return "UNKNOWN";
    return nowTime > stored ? "STALE" : "VALID";
  }
  const expiry = parseTime(effectiveExpiryAt(signal));
  return nowTime > expiry ? "STALE" : "VALID";
}

export function evidenceCanConfirmGate(signal: RetainedObservation | undefined, now: string): boolean {
  if (!signal) return false;
  if (signal.freshness === "UNKNOWN" || signal.freshness === "STALE" || signal.freshness === "MANUAL") return false;
  if (signal.evidence_path === "NOT_IMPLEMENTED") return false;
  return evaluateRetainedObservationStatus(signal, now) === "VALID";
}

export function assertEvidenceTimeline(
  signal: Pick<RetainedObservation, "observed_at" | "effective_at" | "checked_at" | "retrieved_at" | "evidence_path">,
  snapshotAt: string,
  context?: string,
) {
  const observedAt = signal.observed_at || signal.effective_at;
  const checkedAt = signal.checked_at || signal.retrieved_at;
  const observed = parseTime(observedAt);
  const checked = parseTime(checkedAt);
  const snapshot = parseTime(snapshotAt);
  if (!Number.isFinite(observed) || !Number.isFinite(checked) || !Number.isFinite(snapshot)) {
    throw new Error(`Impossible evidence timeline${context ? ` (${context})` : ""}: missing timestamp`);
  }
  const sameDayHumanCheck = signal.evidence_path === "HUMAN_VERIFIED" && utcDay(checked) === utcDay(snapshot);
  if (observed > checked || (checked > snapshot && !sameDayHumanCheck)) {
    throw new Error(
      `Impossible evidence timeline${context ? ` (${context})` : ""}: observed_at=${observedAt}, checked_at=${checkedAt}, snapshot_at=${snapshotAt}`,
    );
  }
}

export function assertUpdatedEvidenceTimelines(snapshot: { snapshot_at: string; signals: Array<{ signal_id: number } & RetainedObservation> }, updatedSignalIds: Iterable<number>) {
  for (const signalId of updatedSignalIds) {
    const signal = snapshot.signals.find((item) => item.signal_id === signalId);
    if (!signal) continue;
    assertEvidenceTimeline(signal, snapshot.snapshot_at, `signal ${signalId}`);
  }
}
