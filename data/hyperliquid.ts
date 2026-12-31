/**
 * Read-only, normalized account data from Hyperliquid's public Info API.
 *
 * These types deliberately describe observed account/market facts. They do
 * not carry CE thesis, asset, theme, or action fields; that later layer will
 * consume this identity and fact model rather than rewrite it.
 */

export const HYPERLIQUID_CANDLE_INTERVALS = ["15m", "30m", "1h", "4h", "8h", "1d", "1w"] as const;
export type HyperliquidCandleInterval = (typeof HYPERLIQUID_CANDLE_INTERVALS)[number];

export type HyperliquidDex = {
  id: string;
  name: string;
  fullName: string | null;
};

export type HyperliquidAccount = {
  id: string;
  address: string;
  kind: "MASTER" | "SUBACCOUNT";
  name: string | null;
};

export type HyperliquidOrderKind = "LIMIT" | "REDUCE_ONLY" | "TRIGGER" | "TAKE_PROFIT" | "STOP_LOSS" | "POSITION_TPSL";

export type HyperliquidOrder = {
  id: string;
  marketId: string;
  coin: string;
  kind: HyperliquidOrderKind;
  side: "BUY" | "SELL" | "UNKNOWN";
  limitPrice: number | null;
  triggerPrice: number | null;
  triggerCondition: string | null;
  orderType: string | null;
  size: number | null;
  originalSize: number | null;
  reduceOnly: boolean;
  isTrigger: boolean;
  isPositionTpsl: boolean;
  timestamp: string | null;
};

export type HyperliquidFill = {
  id: string;
  marketId: string | null;
  coin: string;
  direction: string | null;
  side: "BUY" | "SELL" | "UNKNOWN";
  price: number | null;
  size: number | null;
  closedPnl: number | null;
  fee: number | null;
  feeToken: string | null;
  timestamp: string | null;
  /** Signed aggregate position immediately before this fill, when returned by Hyperliquid. */
  startPosition: number | null;
  orderId: string | null;
};

/** Historical fills retain the queried account identity independently of a live position. */
export type HyperliquidHistoricalFill = HyperliquidFill & {
  accountAddress: string;
  marketIdentityStatus: "RESOLVED" | "AMBIGUOUS";
};

export type HyperliquidMarketContext = {
  marketId: string;
  coin: string;
  dex: string;
  markPrice: number | null;
  midPrice: number | null;
  funding: number | null;
  openInterest: number | null;
  previousDayPrice: number | null;
  dayNotionalVolume: number | null;
  /** Exchange size precision. Zero is a real precision, not a missing value. */
  szDecimals: number | null;
  maxLeverage: number | null;
  maintenanceTiers?: Array<{ lowerBound: number; maxLeverage: number }> | null;
};

export type HyperliquidOrderCoverage = {
  dex: string;
  orders: HyperliquidOrder[];
  malformedCount: number;
  complete: boolean;
  error: string | null;
};

/** Resting native perp entry exposure with no open position on the same account. */
export type HyperliquidLatentEntryOrder = {
  accountId: string;
  orderId: string;
  marketId: string;
  side: "BUY" | "SELL" | "UNKNOWN";
  orderType: string | null;
  limitPrice: number | null;
  triggerPrice: number | null;
  remainingSize: number | null;
  /** Limit price × remaining size for non-trigger limits only. */
  limitNotionalUsd: number | null;
  isTrigger: boolean;
};

export type HyperliquidPosition = {
  id: string;
  accountId: string;
  accountAddress: string;
  accountName: string | null;
  dex: string;
  marketId: string;
  coin: string;
  displaySymbol: string;
  side: "LONG" | "SHORT";
  size: number;
  entryPrice: number | null;
  markPrice: number | null;
  positionValue: number | null;
  unrealizedPnl: number | null;
  returnOnEquity: number | null;
  leverage: number | null;
  marginMode: string | null;
  maintenanceTiers?: Array<{ lowerBound: number; maxLeverage: number }> | null;
  marginUsed: number | null;
  liquidationPrice: number | null;
  /** Trader P&L from funding since open; matches Hyperliquid UI (paid negative, received positive). */
  fundingSinceOpen: number | null;
  fundingAllTime: number | null;
  funding: number | null;
  openInterest: number | null;
  previousDayPrice: number | null;
  dayNotionalVolume: number | null;
  distanceToLiquidationPct: number | null;
  notionalToAccountValuePct: number | null;
  unrealizedPnlToAccountValuePct: number | null;
  orders: HyperliquidOrder[];
  recentFills: HyperliquidFill[];
  /** Returned fill history for deterministic reconstruction of the currently open campaign. */
  historicalFills?: HyperliquidFill[];
};

export type HyperliquidAbstractionMode = "unifiedAccount" | "portfolioMargin" | "disabled" | "default" | "dexAbstraction";

export type HyperliquidDexAccountState = {
  accountId: string;
  dex: string;
  accountValue: number | null;
  totalNotional: number | null;
  totalMarginUsed: number | null;
  /** Hyperliquid cross-maintenance margin; this is the Unified Account Summary margin metric. */
  maintenanceMarginUsed: number | null;
  withdrawable: number | null;
  positions: number;
};

export type HyperliquidSpotUsdc = {
  accountId: string;
  coin: "USDC";
  total: number;
  /** USDC total minus hold. This is not Hyperliquid's Available Balance. */
  available: number;
  /** Canonical Unified Account Available Balance when returned by Hyperliquid. */
  availableAfterMaintenance: number | null;
};

export type HyperliquidAccountSummary = {
  accountId: string;
  abstractionMode: HyperliquidAbstractionMode;
  accountValue: number;
  usdcBalance: number;
  availableBalance: number | null;
  availableBalanceSource: string | null;
  totalNotional: number;
  totalMarginUsed: number;
  maintenanceMarginUsed: number;
  withdrawable: number;
  openPositions: number;
};

export type HyperliquidHistory = {
  dayPnl: number | null;
  weekPnl: number | null;
  monthPnl: number | null;
  allTimePnl: number | null;
  perpDayPnl: number | null;
  perpWeekPnl: number | null;
  perpMonthPnl: number | null;
  perpAllTimePnl: number | null;
  /** Latest portfolio-day account value; Unified Account Summary equity source. */
  dayAccountValue: number | null;
};

export type HyperliquidAccountSnapshot = {
  version: "hyperliquid-account-snapshot/1";
  source: "HYPERLIQUID";
  masterAddress: string;
  refreshedAt: string;
  accounts: HyperliquidAccount[];
  dexes: HyperliquidDex[];
  accountStates: HyperliquidDexAccountState[];
  accountSummaries?: HyperliquidAccountSummary[];
  spotUsdc?: HyperliquidSpotUsdc[];
  positions: HyperliquidPosition[];
  /** Present on every successful fresh snapshot; omitted on older cached snapshots. */
  latentEntryOrders?: HyperliquidLatentEntryOrder[];
  histories: Record<string, HyperliquidHistory>;
  overview: {
    accountValue: number;
    usdcBalance: number;
    availableBalance: number | null;
    availableBalanceSource: string | null;
    abstractionMode: HyperliquidAbstractionMode | null;
    totalNotional: number;
    totalMarginUsed: number;
    maintenanceMarginUsed: number;
    withdrawable: number;
    unrealizedPnl: number;
    openPositions: number;
  };
  diagnostics: {
    dexesChecked: string[];
    skippedRequests: string[];
  };
};

export type HyperliquidSnapshotStatus = "LIVE" | "STALE" | "ERROR";

export type HyperliquidApiResponse = {
  configured: boolean;
  masterAddress: string | null;
  configurationSource: "SAVED" | "ENVIRONMENT" | null;
  status: HyperliquidSnapshotStatus | null;
  snapshot: HyperliquidAccountSnapshot | null;
  error?: string;
};

export type HyperliquidStoredState = {
  masterAddress: string;
  lastGoodSnapshot: HyperliquidAccountSnapshot | null;
};

export type HyperliquidCandle = {
  marketId: string;
  interval: HyperliquidCandleInterval;
  startedAt: string;
  closedAt: string;
  open: number | null;
  high: number | null;
  low: number | null;
  close: number | null;
  volume: number | null;
  trades: number | null;
};

/** A point-in-time book shape; a later collector can append this unchanged. */
export type HyperliquidL2Book = {
  marketId: string;
  observedAt: string;
  bids: Array<{ price: number; size: number; orders: number | null }>;
  asks: Array<{ price: number; size: number; orders: number | null }>;
};

/** Typed public market trade facts for a future action-engine input. */
export type HyperliquidMarketTrade = {
  marketId: string;
  side: "BUY" | "SELL" | "UNKNOWN";
  price: number | null;
  size: number | null;
  timestamp: string | null;
  hash: string | null;
};
