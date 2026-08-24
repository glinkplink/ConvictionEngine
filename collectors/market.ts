import type { ClosePoint } from "../calculators/breadth";
import type { OhlcvPoint } from "../calculators/qvwap";
import { observationInstant, rejectFutureObservations } from "../engine/evidence.ts";

export type MarketSeries = {
  symbol: string;
  sourceUrl: string;
  observedAt: string;
  checkedAt: string;
  points: OhlcvPoint[];
  closes: ClosePoint[];
  latest: number;
  previous: number;
};

export async function fetchYahooDaily(symbol: string, range = "1y"): Promise<MarketSeries> {
  const encoded = encodeURIComponent(symbol);
  const sourceUrl = `https://query1.finance.yahoo.com/v8/finance/chart/${encoded}?interval=1d&range=${range}&events=div%2Csplits`;
  const response = await fetch(sourceUrl, { headers: { "user-agent": "ConvictionEngine/1.0" } });
  if (!response.ok) throw new Error(`${symbol} market history unavailable`);
  const json = await response.json() as { chart: { result?: Array<{ timestamp: number[]; indicators: { quote: Array<{ high: Array<number | null>; low: Array<number | null>; close: Array<number | null>; volume: Array<number | null> }>; adjclose?: Array<{ adjclose: Array<number | null> }> } }> } };
  const result = json.chart.result?.[0];
  const quote = result?.indicators.quote[0];
  if (!result || !quote) throw new Error(`${symbol} market history incomplete`);
  const adjusted = result.indicators.adjclose?.[0]?.adjclose ?? quote.close;
  const points: OhlcvPoint[] = [];
  result.timestamp.forEach((timestamp, index) => {
    const close = quote.close[index]; const high = quote.high[index]; const low = quote.low[index]; const volume = quote.volume[index]; const adjClose = adjusted[index];
    if (![close, high, low, volume, adjClose].every((value) => typeof value === "number") || !close || !volume) return;
    const factor = adjClose! / close;
    points.push({ date: new Date(timestamp * 1000).toISOString().slice(0, 10), high: high! * factor, low: low! * factor, close: adjClose!, volume: volume! / factor });
  });
  if (points.length < 2) throw new Error(`${symbol} market history incomplete`);
  const checkedAt = new Date().toISOString();
  const validDates = new Set(
    rejectFutureObservations(points.map(({ date, close }) => ({ date, value: close })), checkedAt).map((row) => row.date),
  );
  const validPoints = points.filter((point) => validDates.has(point.date));
  if (validPoints.length < 2) throw new Error(`${symbol} market history incomplete`);
  const latest = validPoints.at(-1)!;
  return {
    symbol,
    sourceUrl,
    observedAt: observationInstant(latest.date),
    checkedAt,
    points: validPoints,
    closes: validPoints.map(({ date, close }) => ({ date, close })),
    latest: latest.close,
    previous: validPoints.at(-2)!.close,
  };
}
