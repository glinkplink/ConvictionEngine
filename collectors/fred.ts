export type FredSeries = { value: number; observedAt: string; checkedAt: string; sourceUrl: string; history: number[] };

export async function fetchFredSeries(series: string): Promise<FredSeries> {
  const sourceUrl = `https://fred.stlouisfed.org/graph/fredgraph.csv?id=${encodeURIComponent(series)}`;
  const response = await fetch(sourceUrl);
  if (!response.ok) throw new Error(`${series} unavailable`);
  const rows = (await response.text()).trim().split(/\r?\n/).slice(1).map((line) => {
    const split = line.lastIndexOf(",");
    return { date: line.slice(0, split), value: Number(line.slice(split + 1)) };
  }).filter((row) => Number.isFinite(row.value));
  if (!rows.length) throw new Error(`${series} incomplete`);
  return { value: rows.at(-1)!.value, observedAt: `${rows.at(-1)!.date}T20:00:00.000Z`, checkedAt: new Date().toISOString(), sourceUrl, history: rows.map((row) => row.value) };
}
