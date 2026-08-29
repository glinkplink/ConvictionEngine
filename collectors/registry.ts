import type { EvidencePath } from "../engine/evidence";

export type CollectorRegistryEntry = {
  signalId: number;
  targetCadence: string;
  currentRefreshMethod: "Manual refresh" | "Human verification" | "Not implemented";
  evidencePath: EvidencePath;
  implementation: string;
};

export const collectorRegistry: CollectorRegistryEntry[] = [
  { signalId: 1, targetCadence: "Monthly · third week after month-end", currentRefreshMethod: "Human verification", evidencePath: "HUMAN_VERIFIED", implementation: "FINRA monthly template · official Margin Statistics" },
  { signalId: 2, targetCadence: "Daily close", currentRefreshMethod: "Manual refresh", evidencePath: "AUTOMATED", implementation: "FRED DEXJPUS + FRED VIXCLS (Cboe VIX close)" },
  { signalId: 3, targetCadence: "Daily", currentRefreshMethod: "Manual refresh", evidencePath: "PARTIAL", implementation: "FRED SOFR/SOFR25/SOFR99/TGCRRATE/IORB + NY Fed SRF; DTCC fails and dealer/prime manual" },
  { signalId: 4, targetCadence: "Daily; Friday sequence freeze", currentRefreshMethod: "Manual refresh", evidencePath: "AUTOMATED", implementation: "Portable QQQ/SOXX OHLCV calculator" },
  { signalId: 5, targetCadence: "Daily; weekly confirmation", currentRefreshMethod: "Manual refresh", evidencePath: "AUTOMATED", implementation: "Portable 13/26-week RSP/SPY calculator" },
  { signalId: 6, targetCadence: "Daily, T+1", currentRefreshMethod: "Manual refresh", evidencePath: "AUTOMATED", implementation: "FRED credit-series adapter" },
  { signalId: 7, targetCadence: "Daily and event-driven", currentRefreshMethod: "Human verification", evidencePath: "PARTIAL", implementation: "Frozen 2026-Q3-v1 TRACE panel · dated inputs retained · CRWV APLD NBIS IREN unresolved" },
  { signalId: 8, targetCadence: "Event, monthly and quarterly", currentRefreshMethod: "Human verification", evidencePath: "HUMAN_VERIFIED", implementation: "Structured filing/tender review" },
  { signalId: 9, targetCadence: "Event and quarterly", currentRefreshMethod: "Human verification", evidencePath: "HUMAN_VERIFIED", implementation: "Structured credit-agreement review" },
  { signalId: 10, targetCadence: "Weekly and event-driven", currentRefreshMethod: "Human verification", evidencePath: "PARTIAL", implementation: "Second comparable dataset still required" },
  { signalId: 11, targetCadence: "Quarterly", currentRefreshMethod: "Human verification", evidencePath: "HUMAN_VERIFIED", implementation: "CBRE/JLL report review" },
  { signalId: 12, targetCadence: "Hourly, daily and weekly", currentRefreshMethod: "Manual refresh", evidencePath: "PARTIAL", implementation: "BTC spot works; ETF and derivatives panel incomplete" },
  { signalId: 13, targetCadence: "Hourly peg; daily supply", currentRefreshMethod: "Manual refresh", evidencePath: "PARTIAL", implementation: "DefiLlama USDT/USDC + Kraken/Bitstamp peg VWAP + Tether/Circle reserve freshness" },
  { signalId: 14, targetCadence: "Daily and event-driven", currentRefreshMethod: "Human verification", evidencePath: "HUMAN_VERIFIED", implementation: "Official release review; no announcement-only promotion" },
];

export const collectorFor = (signalId: number) => collectorRegistry.find((entry) => entry.signalId === signalId)!;
