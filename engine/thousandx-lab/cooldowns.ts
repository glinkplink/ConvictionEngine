import { LAB_POLICY } from "./policy";

export type Attempt = {
  thesisId: string;
  at: Date;
  realizedLoss: number | null;
  /** ARM receipt authorization. Null means the original ceiling is unknown. */
  originalR0: number | null;
};

export function utcDay(now: Date): string {
  return now.toISOString().slice(0, 10);
}

export function isoWeek(now: Date): string {
  const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const day = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((date.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
  return `${date.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

export function rollWeekOpen(storedWeek: string | null, storedEquity: number | null, now: Date, tradingEquity: number): { week: string; equity: number } {
  const week = isoWeek(now);
  if (storedWeek !== week || storedEquity === null) return { week, equity: tradingEquity };
  return { week, equity: storedEquity };
}

export function stopoutLockUntil(stopoutTimes: Date[], now: Date, hours = LAB_POLICY.cooldownHours): Date | null {
  const byDay = new Map<string, Date[]>();
  for (const stamp of stopoutTimes) {
    const key = utcDay(stamp);
    byDay.set(key, [...(byDay.get(key) ?? []), stamp]);
  }
  let active: Date | null = null;
  for (const times of byDay.values()) {
    if (times.length < 2) continue;
    const second = [...times].sort((a, b) => a.getTime() - b.getTime())[1];
    const until = new Date(second.getTime() + hours * 3_600_000);
    if (until.getTime() > now.getTime() && (active === null || until.getTime() > active.getTime())) active = until;
  }
  return active;
}

export function weeklyLockUntil(
  weekOpenEquity: number | null,
  tradingEquity: number,
  now: Date,
  existingUntil: Date | null,
  breachWeek: string | null,
): { until: Date | null; breachWeek: string | null; reasons: string[] } {
  const reasons: string[] = [];
  const week = isoWeek(now);
  if (existingUntil && existingUntil.getTime() > now.getTime()) {
    reasons.push("weekly equity loss cooldown");
    return { until: existingUntil, breachWeek, reasons };
  }
  if (weekOpenEquity === null || weekOpenEquity <= 0) return { until: null, breachWeek, reasons };
  const breached = tradingEquity <= weekOpenEquity * (1 - LAB_POLICY.weeklyLossFraction);
  if (breached && breachWeek !== week) {
    reasons.push("weekly equity loss cooldown");
    return { until: new Date(now.getTime() + LAB_POLICY.cooldownHours * 3_600_000), breachWeek: week, reasons };
  }
  return { until: null, breachWeek, reasons };
}

export function fresh4h(claimed: boolean, priorCandleMs: number | null, currentCandleMs: number | null): boolean {
  if (priorCandleMs === null) return true;
  if (!claimed || currentCandleMs === null) return false;
  return currentCandleMs > priorCandleMs;
}

export function cooldownReasons(input: {
  now: Date;
  stopoutTimes: Date[];
  weekOpenEquity: number | null;
  tradingEquity: number;
  weeklyLockExisting: Date | null;
  weeklyBreachWeek: string | null;
  attempts: Attempt[];
  thesisId: string;
  fresh: boolean;
  newDownside: number;
}): { reasons: string[]; weeklyUntil: Date | null; breachWeek: string | null } {
  const reasons: string[] = [];
  const lock = stopoutLockUntil(input.stopoutTimes, input.now);
  if (lock) reasons.push("two campaign stopouts cooldown");
  const weekly = weeklyLockUntil(input.weekOpenEquity, input.tradingEquity, input.now, input.weeklyLockExisting, input.weeklyBreachWeek);
  reasons.push(...weekly.reasons);
  const windowStart = input.now.getTime() - LAB_POLICY.thesisAttemptWindowDays * 86_400_000;
  const recent = input.attempts
    .filter((item) => item.thesisId === input.thesisId && item.at.getTime() >= windowStart)
    .sort((a, b) => a.at.getTime() - b.at.getTime());
  if (recent.length >= LAB_POLICY.maxThesisAttempts) reasons.push("two attempts per thesis in 7 days");
  else if (recent.length) {
    if (!input.fresh) reasons.push("retry requires a fresh 4H signal");
    let known = true;
    if (recent.some((item) => item.realizedLoss === null || !Number.isFinite(item.realizedLoss))) {
      reasons.push("realized outcome UNKNOWN");
      known = false;
    }
    if (recent.some((item) => item.originalR0 === null || !Number.isFinite(item.originalR0) || item.originalR0 <= 0)) {
      reasons.push("original authorization UNKNOWN");
      known = false;
    }
    if (known) {
      const realized = recent.reduce((sum, item) => sum + Math.max(0, item.realizedLoss ?? 0), 0);
      const ceiling = recent[0].originalR0;
      if (ceiling === null || realized + input.newDownside > ceiling + 1e-9) reasons.push("retry downside exceeds original R0");
    }
  }
  return { reasons, weeklyUntil: weekly.until, breachWeek: weekly.breachWeek };
}
