export const FOUR_H_MS = 4 * 60 * 60 * 1000;
export const TWELVE_H_MS = 12 * 60 * 60 * 1000;
export const DAY_MS = 24 * 60 * 60 * 1000;
export const WEEK_MS = 7 * DAY_MS;
/** Hyperliquid's weekly candles open at Monday 00:00 UTC, not Unix Thursday. */
export const WEEK_START_OFFSET_MS = 4 * DAY_MS;

export type LabCandle = {
  timeMs: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
};

export function emaSeries(values: number[], period: number): number[] | null {
  if (values.length < period) return null;
  const seed = values.slice(0, period).reduce((sum, value) => sum + value, 0) / period;
  const weight = 2 / (period + 1);
  const series = [seed];
  for (const value of values.slice(period)) series.push(value * weight + series[series.length - 1] * (1 - weight));
  return series;
}

export function emaLast(values: number[], period: number): number | null {
  const series = emaSeries(values, period);
  return series ? series[series.length - 1] : null;
}

export function emaBarsAgo(values: number[], period: number, barsAgo: number): number | null {
  const series = emaSeries(values, period);
  if (!series || series.length <= barsAgo) return null;
  return series[series.length - 1 - barsAgo];
}

export function wilderAtr(candles: LabCandle[], period = 14): number | null {
  if (candles.length < period + 1) return null;
  const trueRanges: number[] = [];
  for (let index = 1; index < candles.length; index += 1) {
    const previous = candles[index - 1];
    const bar = candles[index];
    trueRanges.push(Math.max(bar.high - bar.low, Math.abs(bar.high - previous.close), Math.abs(bar.low - previous.close)));
  }
  if (trueRanges.length < period) return null;
  let value = trueRanges.slice(0, period).reduce((sum, item) => sum + item, 0) / period;
  for (const trueRange of trueRanges.slice(period)) value = (value * (period - 1) + trueRange) / period;
  return value;
}

export function windowReturn(closes: number[], bars: number): number | null {
  if (closes.length <= bars || closes[closes.length - 1 - bars] === 0) return null;
  return closes[closes.length - 1] / closes[closes.length - 1 - bars] - 1;
}

export function relativeReturn(symbolCloses: number[], benchmarkCloses: number[], bars: number): number | null {
  const symbol = windowReturn(symbolCloses, bars);
  const benchmark = windowReturn(benchmarkCloses, bars);
  if (symbol === null || benchmark === null) return null;
  return symbol - benchmark;
}

export function volumeRatio(candles: LabCandle[]): number | null {
  if (candles.length < 21) return null;
  const prior = candles.slice(-21, -1).map((bar) => bar.volume);
  const average = prior.reduce((sum, value) => sum + value, 0) / prior.length;
  if (average === 0) return null;
  return candles[candles.length - 1].volume / average;
}

export function regime(close: number | null, ema20: number | null, ema50: number | null, ema50FiveAgo: number | null): string {
  if (close === null || ema20 === null || ema50 === null || ema50FiveAgo === null) return "UNKNOWN";
  if (close > ema50 && ema20 > ema50 && ema50 > ema50FiveAgo) return "bull";
  if (close < ema50 && ema20 < ema50 && ema50 < ema50FiveAgo) return "bear";
  return "mixed";
}

export function validateCandleWindow(candles: LabCandle[], intervalMs: number, nowMs: number, minimum: number, offsetMs = 0): { candles: LabCandle[]; error: string | null } {
  if (!candles.length) return { candles: [], error: "candle window is incomplete" };
  for (const candle of candles) {
    if (![candle.timeMs, candle.open, candle.high, candle.low, candle.close, candle.volume].every(Number.isFinite)) {
      return { candles: [], error: "candle contains a nonfinite value" };
    }
    if (candle.timeMs > nowMs) return { candles: [], error: "candle timestamp is in the future" };
    if ((candle.timeMs - offsetMs) % intervalMs !== 0) return { candles: [], error: "candle is not on an interval boundary" };
  }
  for (let index = 1; index < candles.length; index += 1) {
    if (candles[index].timeMs <= candles[index - 1].timeMs) return { candles: [], error: "candles are not strictly ordered" };
  }
  let completed = candles;
  const last = candles[candles.length - 1];
  if (nowMs < last.timeMs + intervalMs) completed = candles.slice(0, -1);
  if (completed.length < minimum) return { candles: [], error: "candle window is incomplete" };
  for (let index = 1; index < completed.length; index += 1) {
    if (completed[index].timeMs - completed[index - 1].timeMs !== intervalMs) return { candles: [], error: "candle window is incomplete" };
  }
  const lastDone = completed[completed.length - 1];
  const closeMs = lastDone.timeMs + intervalMs;
  if (closeMs > nowMs || nowMs - closeMs > intervalMs) return { candles: [], error: "candle window is stale" };
  return { candles: completed, error: null };
}

export function oiChange(samples: Array<{ atMs: number; oi: number }>, horizonMs: number): number | null {
  if (samples.length < 2) return null;
  const ordered = [...samples].sort((a, b) => a.atMs - b.atMs);
  const latest = ordered[ordered.length - 1];
  let prior: number | null = null;
  for (const sample of ordered) {
    if (latest.atMs - sample.atMs >= horizonMs) prior = sample.oi;
  }
  if (prior === null || !Number.isFinite(latest.oi) || !Number.isFinite(prior)) return null;
  return latest.oi - prior;
}

export function oiStalled(change: number | null, funding: number | null, extreme: number): boolean | null {
  if (change === null || funding === null) return null;
  return change <= 0 && Math.abs(funding) >= extreme;
}
