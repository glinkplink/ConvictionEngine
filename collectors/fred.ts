import { observationInstant, rejectFutureObservations, type DatedValue } from "../engine/evidence.ts";

export type FredSeries = {
  series: string;
  value: number;
  observedAt: string;
  checkedAt: string;
  sourceUrl: string;
  history: DatedValue[];
};

export async function fetchFredSeries(series: string): Promise<FredSeries> {
  const sourceUrl = `https://fred.stlouisfed.org/graph/fredgraph.csv?id=${encodeURIComponent(series)}`;
  const response = await fetch(sourceUrl);
  if (!response.ok) throw new Error(`${series} unavailable`);
  const checkedAt = new Date().toISOString();
  const rows = rejectFutureObservations(
    (await response.text()).trim().split(/\r?\n/).slice(1).flatMap((line) => {
      const split = line.lastIndexOf(",");
      const date = line.slice(0, split);
      const value = Number(line.slice(split + 1));
      return Number.isFinite(value) ? [{ date, value }] : [];
    }),
    checkedAt,
  );
  if (!rows.length) throw new Error(`${series} incomplete`);
  const latest = rows.at(-1)!;
  return {
    series,
    value: latest.value,
    observedAt: observationInstant(latest.date),
    checkedAt,
    sourceUrl,
    history: rows,
  };
}
