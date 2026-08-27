import type { HyperliquidCandle, HyperliquidOrder, HyperliquidPosition } from "@/data/hyperliquid";
import type { PerpPositionRisk, PerpTakeProfitPathSummary, PerpTheme } from "@/engine/perp-risk";

/** A read-only, deterministic packet intended for a later LLM adapter. */
export type PerpAnalysisPacket = {
  version: "perp-analysis-packet/1";
  generatedAt: string;
  symbol: string;
  marketId: string;
  position: HyperliquidPosition;
  risk: PerpPositionRisk;
  portfolioContext: {
    accountValue: number;
    accountRiskPct: number | null;
    theme: PerpTheme;
    themeRiskPct: number | null;
  };
  orders: {
    stopLosses: PerpAnalysisOrder[];
    takeProfits: PerpAnalysisOrder[];
    pendingAdds: PerpAnalysisOrder[];
  };
  takeProfitPath: PerpTakeProfitPathSummary;
  timeframes: Record<PerpAnalysisTimeframe, PerpAnalysisTimeframeData>;
};

export type PerpAnalysisTimeframe = "1d" | "4h" | "1h" | "15m";

export type PerpAnalysisOrder = {
  order: HyperliquidOrder;
  remainingPositionSizeAfter: number | null;
  distanceFromMarkPct: number | null;
  percentOfOpenPosition: number | null;
  estimatedRealizedPnlIfFilled: number | null;
  projectedCampaignFloorAfterFill: number | null;
  scenarioLabel: "hypothetical" | null;
};

export type PerpAnalysisTimeframeData = {
  summary: {
    classification: "BULLISH" | "BEARISH" | "MIXED";
    price: number;
    ema20: number;
    ema50: number;
    rsi14: number;
    atr14: number;
    priceVsEma20Pct: number;
    priceVsEma50Pct: number;
    swingHigh: number;
    swingLow: number;
    tradingRange: number;
    currentVolume: number;
    averageVolume20: number;
    volumeVsAverage: number;
  };
  candles: HyperliquidCandle[];
};
