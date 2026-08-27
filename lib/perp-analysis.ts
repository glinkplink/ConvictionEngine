import type { HyperliquidAccountSnapshot, HyperliquidCandle, HyperliquidOrder, HyperliquidPosition } from "@/data/hyperliquid";
import type { PerpAnalysisOrder, PerpAnalysisPacket, PerpAnalysisTimeframe, PerpAnalysisTimeframeData } from "@/data/perp-analysis";
import { calculatePerpPortfolioRisk, calculatePerpPositionRisk, classifyPerpTheme } from "@/engine/perp-risk";

export const PERP_ANALYSIS_INTERVALS: PerpAnalysisTimeframe[] = ["1d", "4h", "1h", "15m"];

const HOURS_PER_INTERVAL: Record<PerpAnalysisTimeframe, number> = { "1d": 24, "4h": 4, "1h": 1, "15m": .25 };
const CANDLE_COUNT = 240;

export function analysisCandleStart(interval: PerpAnalysisTimeframe, now = Date.now()): number {
  return now - CANDLE_COUNT * HOURS_PER_INTERVAL[interval] * 60 * 60 * 1000;
}

function complete(candles: HyperliquidCandle[]) {
  return candles.filter((candle) => [candle.open, candle.high, candle.low, candle.close, candle.volume].every((value) => value !== null && Number.isFinite(value))) as Array<HyperliquidCandle & { open: number; high: number; low: number; close: number; volume: number }>;
}

function ema(values: number[], period: number): number {
  const multiplier = 2 / (period + 1);
  return values.slice(1).reduce((value, next) => next * multiplier + value * (1 - multiplier), values[0]);
}

function rsi(values: number[], period: number): number {
  const changes = values.slice(-period - 1).slice(1).map((value, index) => value - values.slice(-period - 1)[index]);
  const gains = changes.map((change) => Math.max(change, 0));
  const losses = changes.map((change) => Math.max(-change, 0));
  const averageGain = gains.reduce((total, value) => total + value, 0) / period;
  const averageLoss = losses.reduce((total, value) => total + value, 0) / period;
  if (averageLoss === 0) return 100;
  return 100 - 100 / (1 + averageGain / averageLoss);
}

function atr(candles: Array<HyperliquidCandle & { high: number; low: number; close: number }>, period: number): number {
  const window = candles.slice(-period - 1);
  const ranges = window.slice(1).map((candle, index) => Math.max(candle.high - candle.low, Math.abs(candle.high - window[index].close), Math.abs(candle.low - window[index].close)));
  return ranges.reduce((total, value) => total + value, 0) / period;
}

export function summarizePerpCandles(candles: HyperliquidCandle[], markPrice: number | null): PerpAnalysisTimeframeData["summary"] {
  const valid = complete(candles);
  if (valid.length < 51) throw new Error("Hyperliquid returned insufficient complete candles (need at least 51).");
  const closes = valid.map((candle) => candle.close);
  const price = markPrice ?? closes.at(-1)!;
  const ema20 = ema(closes, 20);
  const ema50 = ema(closes, 50);
  const swing = valid.slice(-20);
  const swingHigh = Math.max(...swing.map((candle) => candle.high));
  const swingLow = Math.min(...swing.map((candle) => candle.low));
  const currentVolume = valid.at(-1)!.volume;
  const averageVolume20 = valid.slice(-20).reduce((total, candle) => total + candle.volume, 0) / 20;
  const priceVsEma20Pct = ((price - ema20) / ema20) * 100;
  const priceVsEma50Pct = ((price - ema50) / ema50) * 100;
  return {
    classification: price > ema20 && ema20 > ema50 ? "BULLISH" : price < ema20 && ema20 < ema50 ? "BEARISH" : "MIXED",
    price, ema20, ema50, rsi14: rsi(closes, 14), atr14: atr(valid, 14), priceVsEma20Pct, priceVsEma50Pct,
    swingHigh, swingLow, tradingRange: swingHigh - swingLow, currentVolume, averageVolume20,
    volumeVsAverage: averageVolume20 === 0 ? 0 : currentVolume / averageVolume20,
  };
}

function distancePct(mark: number | null, price: number | null): number | null {
  return mark === null || price === null || mark === 0 ? null : ((price - mark) / mark) * 100;
}

function analyzedOrders(position: HyperliquidPosition, orders: HyperliquidOrder[]): PerpAnalysisOrder[] {
  let remaining = position.size;
  return orders.map((order) => {
    const size = order.isPositionTpsl ? position.size : order.size;
    const remainingPositionSizeAfter = size === null ? null : Math.max(0, remaining - size);
    if (remainingPositionSizeAfter !== null) remaining = remainingPositionSizeAfter;
    return { order, remainingPositionSizeAfter, distanceFromMarkPct: distancePct(position.markPrice, order.triggerPrice ?? order.limitPrice) };
  });
}

export function buildPerpAnalysisPacket(snapshot: HyperliquidAccountSnapshot, position: HyperliquidPosition, candles: Record<PerpAnalysisTimeframe, HyperliquidCandle[]>, generatedAt = new Date().toISOString()): PerpAnalysisPacket {
  const accountValues = new Map((snapshot.accountSummaries ?? []).map((summary) => [summary.accountId, summary.accountValue]));
  const accountValue = accountValues.get(position.accountId) ?? snapshot.overview.accountValue;
  const risk = calculatePerpPositionRisk(position, accountValue);
  const portfolioRisk = calculatePerpPortfolioRisk(snapshot.positions, snapshot.overview.accountValue, accountValues);
  const theme = classifyPerpTheme(position.displaySymbol);
  const themeRiskPct = theme === "UNCLASSIFIED" ? portfolioRisk.unclassifiedRiskPctOfAccount : portfolioRisk.themes.find((item) => item.theme === theme)?.riskPctOfAccount ?? null;
  const stops = position.orders.filter((order) => order.kind === "STOP_LOSS");
  const takeProfits = position.orders.filter((order) => order.kind === "TAKE_PROFIT");
  const pendingAdds = position.orders.filter((order) => !order.reduceOnly && order.kind === "LIMIT" && order.side === (position.side === "LONG" ? "BUY" : "SELL"));
  return {
    version: "perp-analysis-packet/1", generatedAt, symbol: position.displaySymbol, marketId: position.marketId, position, risk,
    portfolioContext: { accountValue, accountRiskPct: portfolioRisk.riskPctOfAccount, theme, themeRiskPct },
    orders: { stopLosses: analyzedOrders(position, stops), takeProfits: analyzedOrders(position, takeProfits), pendingAdds: analyzedOrders(position, pendingAdds) },
    timeframes: Object.fromEntries(PERP_ANALYSIS_INTERVALS.map((interval) => [interval, { summary: summarizePerpCandles(candles[interval], position.markPrice), candles: candles[interval] }])) as PerpAnalysisPacket["timeframes"],
  };
}

