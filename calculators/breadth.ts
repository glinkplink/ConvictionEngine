export type ClosePoint = { date: string; close: number };

export type BreadthEvaluation = {
  state: "NEUTRAL" | "WATCH" | "YELLOW_MULTIPLIER" | "INSUFFICIENT_DATA";
  confirmed: boolean;
  reasonCode: "NO_TRIGGER" | "ONE_WEEK" | "TWO_WEEK_CONFIRMATION" | "INSUFFICIENT_DATA";
  latestRatio: number | null;
  spyDistanceFromHighPct: number | null;
  qualifyingWeeks: string[];
};

function weekKey(date: string) {
  const d = new Date(`${date}T00:00:00Z`);
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const week = Math.ceil((((d.getTime() - yearStart.getTime()) / 86_400_000) + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

function weeklyLast(points: ClosePoint[]) {
  const map = new Map<string, ClosePoint>();
  [...points].sort((a, b) => a.date.localeCompare(b.date)).forEach((point) => map.set(weekKey(point.date), point));
  return map;
}

export function evaluateBreadth(spyInput: ClosePoint[], rspInput: ClosePoint[]): BreadthEvaluation {
  const spy = weeklyLast(spyInput);
  const rsp = weeklyLast(rspInput);
  const weeks = [...spy.keys()].filter((week) => rsp.has(week)).sort();
  const rows = weeks.map((week) => ({ week, spy: spy.get(week)!.close, rsp: rsp.get(week)!.close })).filter((row) => row.spy > 0 && row.rsp > 0);
  if (rows.length < 26) return { state: "INSUFFICIENT_DATA", confirmed: false, reasonCode: "INSUFFICIENT_DATA", latestRatio: null, spyDistanceFromHighPct: null, qualifyingWeeks: [] };
  const qualifyingWeeks: string[] = [];
  rows.forEach((row, index) => {
    if (index < 25) return;
    const ratio = row.rsp / row.spy;
    const ratioLow = Math.min(...rows.slice(index - 12, index + 1).map((item) => item.rsp / item.spy));
    const spyHigh = Math.max(...rows.slice(index - 25, index + 1).map((item) => item.spy));
    if (ratio <= ratioLow * 1.000001 && row.spy >= spyHigh * 0.97) qualifyingWeeks.push(row.week);
  });
  const latest = rows.at(-1)!;
  const latestRatio = latest.rsp / latest.spy;
  const spyHigh = Math.max(...rows.slice(-26).map((item) => item.spy));
  const consecutive = qualifyingWeeks.length >= 2 && qualifyingWeeks.at(-1) === rows.at(-1)?.week && qualifyingWeeks.at(-2) === rows.at(-2)?.week;
  const oneWeek = qualifyingWeeks.at(-1) === rows.at(-1)?.week;
  return {
    state: consecutive ? "YELLOW_MULTIPLIER" : oneWeek ? "WATCH" : "NEUTRAL",
    confirmed: consecutive,
    reasonCode: consecutive ? "TWO_WEEK_CONFIRMATION" : oneWeek ? "ONE_WEEK" : "NO_TRIGGER",
    latestRatio,
    spyDistanceFromHighPct: (latest.spy / spyHigh - 1) * 100,
    qualifyingWeeks,
  };
}
