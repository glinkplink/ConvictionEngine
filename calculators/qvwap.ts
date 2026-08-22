export type OhlcvPoint = {
  date: string;
  high: number;
  low: number;
  close: number;
  volume: number;
};

export type QvwapPoint = OhlcvPoint & { qvwap: number; below: boolean };

export type QvwapEvaluation = {
  state: "INTACT" | "FIRST_BREAK" | "DISTRIBUTION" | "CONFIRMED_FAILURE";
  confirmed: boolean;
  reasonCode: "ABOVE_QVWAP" | "ONE_PROXY_BELOW" | "PAIRED_BREAK" | "FAILED_RECLAIM" | "CONFIRMED_BELOW_CLOSE" | "INSUFFICIENT_DATA";
  qqq: { close: number; qvwap: number; below: boolean } | null;
  soxx: { close: number; qvwap: number; below: boolean } | null;
  sequence: string[];
};

function quarterKey(date: string) {
  const d = new Date(`${date}T00:00:00Z`);
  return `${d.getUTCFullYear()}-Q${Math.floor(d.getUTCMonth() / 3) + 1}`;
}

function weekKey(date: string) {
  const d = new Date(`${date}T00:00:00Z`);
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const week = Math.ceil((((d.getTime() - yearStart.getTime()) / 86_400_000) + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

export function calculateQuarterlyVwap(points: OhlcvPoint[]): QvwapPoint[] {
  const ordered = [...points].filter((point) => point.volume > 0).sort((a, b) => a.date.localeCompare(b.date));
  let activeQuarter = "";
  let volumeTotal = 0;
  let valueTotal = 0;
  return ordered.map((point) => {
    const quarter = quarterKey(point.date);
    if (quarter !== activeQuarter) {
      activeQuarter = quarter;
      volumeTotal = 0;
      valueTotal = 0;
    }
    const typicalPrice = (point.high + point.low + point.close) / 3;
    volumeTotal += point.volume;
    valueTotal += point.volume * typicalPrice;
    const qvwap = valueTotal / volumeTotal;
    return { ...point, qvwap, below: point.close < qvwap };
  });
}

function weeklyLast(points: QvwapPoint[]) {
  const currentQuarter = points.length ? quarterKey(points.at(-1)!.date) : "";
  const byWeek = new Map<string, QvwapPoint>();
  points.filter((point) => quarterKey(point.date) === currentQuarter).forEach((point) => byWeek.set(weekKey(point.date), point));
  return [...byWeek.entries()].sort(([a], [b]) => a.localeCompare(b));
}

export function evaluateQvwapFailure(qqqInput: OhlcvPoint[], soxxInput: OhlcvPoint[]): QvwapEvaluation {
  const qqq = weeklyLast(calculateQuarterlyVwap(qqqInput));
  const soxx = weeklyLast(calculateQuarterlyVwap(soxxInput));
  const qMap = new Map(qqq);
  const sMap = new Map(soxx);
  const weeks = [...new Set([...qMap.keys(), ...sMap.keys()])].sort();
  const rows = weeks.map((week) => ({ week, q: qMap.get(week), s: sMap.get(week) })).filter((row) => row.q && row.s) as Array<{ week: string; q: QvwapPoint; s: QvwapPoint }>;
  const latest = rows.at(-1);
  const base = {
    qqq: latest ? { close: latest.q.close, qvwap: latest.q.qvwap, below: latest.q.below } : null,
    soxx: latest ? { close: latest.s.close, qvwap: latest.s.qvwap, below: latest.s.below } : null,
  };
  if (rows.length < 3) return { ...base, state: "INTACT", confirmed: false, reasonCode: "INSUFFICIENT_DATA", sequence: [] };

  const belowQ = rows.map((row, index) => row.q.below ? index : -99);
  const belowS = rows.map((row, index) => row.s.below ? index : -99);
  let pairedIndex = -1;
  for (const qi of belowQ) for (const si of belowS) if (qi >= 0 && si >= 0 && Math.abs(qi - si) <= 1) pairedIndex = pairedIndex < 0 ? Math.max(qi, si) : Math.min(pairedIndex, Math.max(qi, si));
  if (pairedIndex < 0) {
    const oneBelow = Boolean(latest?.q.below || latest?.s.below);
    return { ...base, state: oneBelow ? "FIRST_BREAK" : "INTACT", confirmed: false, reasonCode: oneBelow ? "ONE_PROXY_BELOW" : "ABOVE_QVWAP", sequence: oneBelow ? ["One proxy closed below quarterly VWAP"] : [] };
  }

  const sequence = [`Paired break by ${rows[pairedIndex].week}`];
  const reclaimWindow = rows.slice(pairedIndex + 1, pairedIndex + 4);
  const failedReclaimOffset = reclaimWindow.findIndex((row) => row.q.below || row.s.below);
  if (failedReclaimOffset < 0) return { ...base, state: "DISTRIBUTION", confirmed: false, reasonCode: "PAIRED_BREAK", sequence };
  const failedIndex = pairedIndex + 1 + failedReclaimOffset;
  sequence.push(`At least one proxy failed to reclaim in ${rows[failedIndex].week}`);
  const confirmation = rows.slice(failedIndex + 1).find((row) => row.q.below && row.s.below);
  if (!confirmation) return { ...base, state: "DISTRIBUTION", confirmed: false, reasonCode: "FAILED_RECLAIM", sequence };
  sequence.push(`Both proxies closed below again in ${confirmation.week}`);
  return { ...base, state: "CONFIRMED_FAILURE", confirmed: true, reasonCode: "CONFIRMED_BELOW_CLOSE", sequence };
}
