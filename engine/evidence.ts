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
  released_at?: string;
  available_at?: string;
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

const H10_RELEASE_HOUR_ET = 16;
const H10_RELEASE_MINUTE_ET = 15;
// H.10 is published Mondays at 4:15 p.m. ET. Allow one hour for the FRED
// mirror to propagate before the prior weekly release becomes stale.
export const H10_PUBLICATION_GRACE_MS = 60 * 60 * 1_000;
const VIX_SESSION_CLOSE_HOUR_ET = 16;
// FRED's VIXCLS mirror can lag one completed session. Keep the last observed
// close through the following session's publication window; this is a
// market-session boundary, not a 72-hour timestamp window.
export const VIX_SESSION_PUBLICATION_GRACE_MS = 90 * 60 * 1_000;
const MARKET_SESSION_CLOSE_HOUR_ET = 16;
// Yahoo's completed daily bars normally arrive shortly after the close. Keep
// the prior bar usable while the next session's bar is still propagating.
export const MARKET_SESSION_PUBLICATION_GRACE_MS = 90 * 60 * 1_000;

type H10Timing = {
  observedAt: string;
  releasedAt: string;
  availableAt: string;
  expiresAt: string;
};

function dateAtUtc(year: number, month: number, day: number) {
  return Date.UTC(year, month, day);
}

function observedFederalHoliday(year: number, month: number, day: number) {
  const weekday = new Date(dateAtUtc(year, month, day)).getUTCDay();
  if (weekday === 6) return { month, day: day - 1 };
  if (weekday === 0) return { month, day: day + 1 };
  return { month, day };
}

function nthWeekdayOfMonth(year: number, month: number, weekday: number, nth: number) {
  const firstWeekday = new Date(dateAtUtc(year, month, 1)).getUTCDay();
  return 1 + ((weekday - firstWeekday + 7) % 7) + (nth - 1) * 7;
}

function lastWeekdayOfMonth(year: number, month: number, weekday: number) {
  const lastDay = new Date(dateAtUtc(year, month + 1, 0)).getUTCDate();
  const lastWeekday = new Date(dateAtUtc(year, month, lastDay)).getUTCDay();
  return lastDay - ((lastWeekday - weekday + 7) % 7);
}

function isUsFederalHoliday(date: Date) {
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth();
  const day = date.getUTCDate();
  const fixed = [
    observedFederalHoliday(year, 0, 1),
    observedFederalHoliday(year, 5, 19),
    observedFederalHoliday(year, 6, 4),
    observedFederalHoliday(year, 10, 11),
    observedFederalHoliday(year, 11, 25),
  ];
  if (fixed.some((holiday) => holiday.month === month && holiday.day === day)) return true;
  return (month === 0 && day === nthWeekdayOfMonth(year, month, 1, 3))
    || (month === 1 && day === nthWeekdayOfMonth(year, month, 1, 3))
    || (month === 4 && day === lastWeekdayOfMonth(year, month, 1))
    || (month === 8 && day === nthWeekdayOfMonth(year, month, 1, 1))
    || (month === 9 && day === nthWeekdayOfMonth(year, month, 1, 2))
    || (month === 10 && day === nthWeekdayOfMonth(year, month, 4, 4));
}

function easternOffsetHours(date: Date) {
  const year = date.getUTCFullYear();
  const dstStarts = nthWeekdayOfMonth(year, 2, 0, 2);
  const dstEnds = nthWeekdayOfMonth(year, 10, 0, 1);
  const day = dateAtUtc(year, date.getUTCMonth(), date.getUTCDate());
  return day >= dateAtUtc(year, 2, dstStarts) && day < dateAtUtc(year, 10, dstEnds) ? 4 : 5;
}

function h10ReleaseAtOn(date: Date) {
  return new Date(dateAtUtc(
    date.getUTCFullYear(),
    date.getUTCMonth(),
    date.getUTCDate(),
  ) + (H10_RELEASE_HOUR_ET + easternOffsetHours(date)) * 3_600_000 + H10_RELEASE_MINUTE_ET * 60_000).toISOString();
}

function easternTimeAt(date: Date, hour: number, minute = 0) {
  return new Date(dateAtUtc(
    date.getUTCFullYear(),
    date.getUTCMonth(),
    date.getUTCDate(),
  ) + (hour + easternOffsetHours(date)) * 3_600_000 + minute * 60_000);
}

function nextUsBusinessSessionDate(date: Date) {
  const next = new Date(dateAtUtc(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  next.setUTCDate(next.getUTCDate() + 1);
  while (next.getUTCDay() === 0 || next.getUTCDay() === 6 || isUsFederalHoliday(next)) {
    next.setUTCDate(next.getUTCDate() + 1);
  }
  return next;
}

function previousUsBusinessSessionDate(date: Date) {
  const prior = new Date(dateAtUtc(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  prior.setUTCDate(prior.getUTCDate() - 1);
  while (prior.getUTCDay() === 0 || prior.getUTCDay() === 6 || isUsFederalHoliday(prior)) {
    prior.setUTCDate(prior.getUTCDate() - 1);
  }
  return prior;
}

function parseIsoDateOnlyUtc(isoDate: string) {
  const [year, month, day] = isoDate.split("-").map(Number);
  return new Date(dateAtUtc(year, month - 1, day));
}

function formatIsoDateOnlyUtc(date: Date) {
  return [
    date.getUTCFullYear(),
    String(date.getUTCMonth() + 1).padStart(2, "0"),
    String(date.getUTCDate()).padStart(2, "0"),
  ].join("-");
}

export function instantToEasternCalendarDate(isoInstant: string) {
  const instant = new Date(isoInstant);
  const offset = easternOffsetHours(instant);
  return formatIsoDateOnlyUtc(new Date(instant.getTime() - offset * 3_600_000));
}

export function latestCompletedUsBusinessSessionDate(checkedAt: string) {
  const etCalendar = instantToEasternCalendarDate(checkedAt);
  const session = parseIsoDateOnlyUtc(etCalendar);
  if (session.getUTCDay() === 0 || session.getUTCDay() === 6 || isUsFederalHoliday(session)) {
    return formatIsoDateOnlyUtc(previousUsBusinessSessionDate(session));
  }
  const closeEt = easternTimeAt(session, MARKET_SESSION_CLOSE_HOUR_ET);
  if (new Date(checkedAt).getTime() < closeEt.getTime()) {
    return formatIsoDateOnlyUtc(previousUsBusinessSessionDate(session));
  }
  return formatIsoDateOnlyUtc(session);
}

function observedFixedHoliday(year: number, month: number, day: number) {
  const holiday = new Date(dateAtUtc(year, month, day));
  if (holiday.getUTCDay() === 6) holiday.setUTCDate(holiday.getUTCDate() - 1);
  if (holiday.getUTCDay() === 0) holiday.setUTCDate(holiday.getUTCDate() + 1);
  return holiday;
}

function easterSunday(year: number) {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31) - 1;
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(dateAtUtc(year, month, day));
}

function isUsMarketHoliday(date: Date) {
  const year = date.getUTCFullYear();
  const day = dateAtUtc(year, date.getUTCMonth(), date.getUTCDate());
  const fixed = [
    ...[year - 1, year, year + 1].map((holidayYear) => observedFixedHoliday(holidayYear, 0, 1)),
    observedFixedHoliday(year, 5, 19),
    observedFixedHoliday(year, 6, 4),
    observedFixedHoliday(year, 11, 25),
  ];
  const goodFriday = easterSunday(year);
  goodFriday.setUTCDate(goodFriday.getUTCDate() - 2);
  return fixed.some((holiday) => holiday.getTime() === day)
    || goodFriday.getTime() === day
    || (date.getUTCMonth() === 0 && date.getUTCDate() === nthWeekdayOfMonth(year, 0, 1, 3))
    || (date.getUTCMonth() === 1 && date.getUTCDate() === nthWeekdayOfMonth(year, 1, 1, 3))
    || (date.getUTCMonth() === 4 && date.getUTCDate() === lastWeekdayOfMonth(year, 4, 1))
    || (date.getUTCMonth() === 8 && date.getUTCDate() === nthWeekdayOfMonth(year, 8, 1, 1))
    || (date.getUTCMonth() === 10 && date.getUTCDate() === nthWeekdayOfMonth(year, 10, 4, 4));
}

function isDeskNonOperatingDay(date: Date) {
  return isUsFederalHoliday(date) || isUsMarketHoliday(date);
}

const SRF_KNOWABLE_HOUR_ET = 8;
const SRF_KNOWABLE_MINUTE_ET = 30;

function previousDeskOperatingSessionDate(date: Date) {
  const prior = new Date(dateAtUtc(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  prior.setUTCDate(prior.getUTCDate() - 1);
  while (prior.getUTCDay() === 0 || prior.getUTCDay() === 6 || isDeskNonOperatingDay(prior)) {
    prior.setUTCDate(prior.getUTCDate() - 1);
  }
  return prior;
}

export function latestKnowableSrfBusinessSessionDate(checkedAt: string) {
  const etCalendar = instantToEasternCalendarDate(checkedAt);
  const session = parseIsoDateOnlyUtc(etCalendar);
  if (session.getUTCDay() === 0 || session.getUTCDay() === 6 || isDeskNonOperatingDay(session)) {
    return formatIsoDateOnlyUtc(previousDeskOperatingSessionDate(session));
  }
  const knowableEt = easternTimeAt(session, SRF_KNOWABLE_HOUR_ET, SRF_KNOWABLE_MINUTE_ET);
  if (new Date(checkedAt).getTime() < knowableEt.getTime()) {
    return formatIsoDateOnlyUtc(previousDeskOperatingSessionDate(session));
  }
  return formatIsoDateOnlyUtc(session);
}

function nextUsMarketSessionDate(date: Date) {
  const next = new Date(dateAtUtc(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  next.setUTCDate(next.getUTCDate() + 1);
  while (next.getUTCDay() === 0 || next.getUTCDay() === 6 || isUsMarketHoliday(next)) {
    next.setUTCDate(next.getUTCDate() + 1);
  }
  return next;
}

export function marketSessionExpiresAt(observedAt: string) {
  const observed = new Date(observedAt);
  const nextSession = nextUsMarketSessionDate(observed);
  return new Date(
    easternTimeAt(nextSession, MARKET_SESSION_CLOSE_HOUR_ET).getTime() + MARKET_SESSION_PUBLICATION_GRACE_MS,
  ).toISOString();
}

export function evaluateMarketSessionObservationStatus(observedAt: string, checkedAt: string): ObservationStatus {
  const observed = parseTime(observedAt);
  const checked = parseTime(checkedAt);
  if (!Number.isFinite(observed) || !Number.isFinite(checked) || observed > checked) return "UNKNOWN";
  return checked > parseTime(marketSessionExpiresAt(observedAt)) ? "STALE" : "VALID";
}

function nextH10ScheduledMonday(observedAt: string) {
  const observed = new Date(observedAt);
  const releaseDate = new Date(dateAtUtc(observed.getUTCFullYear(), observed.getUTCMonth(), observed.getUTCDate()));
  const daysUntilNextMonday = (8 - releaseDate.getUTCDay()) % 7 || 7;
  releaseDate.setUTCDate(releaseDate.getUTCDate() + daysUntilNextMonday);
  return releaseDate;
}

export function h10Timing(observedAt: string, availableAt: string): H10Timing {
  const scheduledReleaseMonday = nextH10ScheduledMonday(observedAt);
  const releaseDate = isUsFederalHoliday(scheduledReleaseMonday)
    ? nextUsBusinessSessionDate(scheduledReleaseMonday)
    : scheduledReleaseMonday;
  const releasedAt = h10ReleaseAtOn(releaseDate);
  const nextScheduledReleaseMonday = new Date(scheduledReleaseMonday);
  nextScheduledReleaseMonday.setUTCDate(nextScheduledReleaseMonday.getUTCDate() + 7);
  const nextReleaseDate = isUsFederalHoliday(nextScheduledReleaseMonday)
    ? nextUsBusinessSessionDate(nextScheduledReleaseMonday)
    : nextScheduledReleaseMonday;
  return {
    observedAt,
    releasedAt,
    availableAt,
    expiresAt: new Date(new Date(h10ReleaseAtOn(nextReleaseDate)).getTime() + H10_PUBLICATION_GRACE_MS).toISOString(),
  };
}

export function evaluateVixSessionObservationStatus(observedAt: string, checkedAt: string): ObservationStatus {
  const observed = parseTime(observedAt);
  const checked = parseTime(checkedAt);
  if (!Number.isFinite(observed) || !Number.isFinite(checked) || observed > checked) return "UNKNOWN";
  const nextCompletedSession = nextUsBusinessSessionDate(new Date(observed));
  const publicationDeadline = nextUsBusinessSessionDate(nextCompletedSession);
  const expires = easternTimeAt(publicationDeadline, VIX_SESSION_CLOSE_HOUR_ET).getTime() + VIX_SESSION_PUBLICATION_GRACE_MS;
  return checked > expires ? "STALE" : "VALID";
}

export function evaluateH10ObservationStatus(timing: H10Timing, now: string): ObservationStatus {
  const observed = parseTime(timing.observedAt);
  const released = parseTime(timing.releasedAt);
  const available = parseTime(timing.availableAt);
  const expires = parseTime(timing.expiresAt);
  const asOf = parseTime(now);
  if (![observed, released, available, expires, asOf].every(Number.isFinite)) return "UNKNOWN";
  if (observed > released || released > available || available > asOf || expires < available) return "UNKNOWN";
  return asOf > expires ? "STALE" : "VALID";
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

/** Completed daily market bars use session boundaries, not intraday LIVE semantics. */
export function dailyMarketTickerFreshness(observedAt: string, checkedAt: string): "CURRENT" | "STALE" | "UNKNOWN" {
  return freshnessFromObservationStatus(evaluateMarketSessionObservationStatus(observedAt, checkedAt));
}

export type RetainedObservation = {
  signal_id?: number;
  observed_at?: string;
  checked_at?: string;
  released_at?: string;
  available_at?: string;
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
  if (signal.signal_id === 2 && signal.released_at && signal.available_at && signal.expires_at && Number.isFinite(parseTime(signal.expires_at))) {
    return signal.expires_at;
  }
  if (signal.signal_id === 4 || signal.signal_id === 5) {
    return marketSessionExpiresAt(observedAt);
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
  if (signal.signal_id === 2 && (signal.released_at || signal.available_at)) {
    if (!signal.released_at || !signal.available_at || !signal.expires_at) return "UNKNOWN";
    return evaluateH10ObservationStatus({
      observedAt,
      releasedAt: signal.released_at,
      availableAt: signal.available_at,
      expiresAt: signal.expires_at,
    }, now);
  }
  if (signal.signal_id === 4 || signal.signal_id === 5) {
    return evaluateMarketSessionObservationStatus(observedAt, now);
  }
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
  signal: Pick<RetainedObservation, "observed_at" | "effective_at" | "checked_at" | "retrieved_at" | "released_at" | "available_at" | "evidence_path">,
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
  if (signal.released_at || signal.available_at) {
    const released = parseTime(signal.released_at);
    const available = parseTime(signal.available_at);
    if (!Number.isFinite(released) || !Number.isFinite(available) || observed > released || released > available || available > checked) {
      throw new Error(`Impossible evidence availability${context ? ` (${context})` : ""}: observed_at=${observedAt}, released_at=${signal.released_at}, available_at=${signal.available_at}, checked_at=${checkedAt}`);
    }
  }
}

export function assertUpdatedEvidenceTimelines(snapshot: { snapshot_at: string; signals: Array<{ signal_id: number } & RetainedObservation> }, updatedSignalIds: Iterable<number>) {
  for (const signalId of updatedSignalIds) {
    const signal = snapshot.signals.find((item) => item.signal_id === signalId);
    if (!signal) continue;
    assertEvidenceTimeline(signal, snapshot.snapshot_at, `signal ${signalId}`);
  }
}
