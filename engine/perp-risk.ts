import type { HyperliquidFill, HyperliquidOrder, HyperliquidPosition } from "@/data/hyperliquid";
import { formatPerpPrice } from "@/lib/perp-display";
import { classifyOrderForPosition, formatOrderChipPrice, hasUnclassifiedTakeProfitLimits, isWholePositionOrder, takeProfitExecutionType, sortTakeProfitOrders, takeProfitCoverage, takeProfitOrders, takeProfitSharePct } from "@/lib/hyperliquid-order-classify";

/** Live-position / book risk policy version. Distinct from trading strategy version `ce-perps-v1`. */
export const CE_PERP_LIVE_RISK_POLICY_VERSION = "ce-perps-live-risk-v5" as const;

export type RecognizedPerpTheme = "Crypto" | "Memory" | "Metals" | "AI / Compute" | "Energy";
export type PerpTheme = RecognizedPerpTheme | "UNCLASSIFIED";
export type PerpRiskState = "NORMAL" | "ELEVATED" | "HIGH" | "CRITICAL";
export type PerpPositionRiskLevel = "LOW" | "NORMAL" | "ASSERTIVE" | "ELEVATED" | "HIGH" | "EXTREME";
export type PerpPositionRiskColorToken = "green" | "cyan" | "gold" | "orange" | "red" | "crimson";
export type PerpProtection = "FULL" | "PARTIAL" | "UNPROTECTED" | "UNKNOWN";
export type PerpSortKey = "value" | "pnl" | "roe" | "theme" | "risk";
export type PerpSortDirection = "asc" | "desc";

export type PerpPositionRiskClassification = {
  level: PerpPositionRiskLevel;
  label: PerpPositionRiskLevel;
  colorToken: PerpPositionRiskColorToken;
  description: string;
};

export const CE_PERP_RISK_POLICY = {
  /** Max planned risk / AV bands for this aggressive perps mandate. Exclusive upper bounds except EXTREME. */
  position: {
    lowMaxPctOfAccount: 0.75,
    normalMaxPctOfAccount: 1.5,
    assertiveMaxPctOfAccount: 2.5,
    elevatedMaxPctOfAccount: 4,
    highMaxPctOfAccount: 6,
  },
  aggregate: { normalMaxPctOfAccount: 10, elevatedMaxPctOfAccount: 15, highMaxPctOfAccount: 25 },
  theme: { normalMaxPctOfAccount: 5, elevatedMaxPctOfAccount: 8, highMaxPctOfAccount: 12 },
  coverage: { unprotectedMaxPct: 0, materiallyIncompleteMaxPct: 50, fullPct: 100 },
} as const;

const POSITION_RISK_CLASSIFICATIONS: Record<PerpPositionRiskLevel, PerpPositionRiskClassification> = {
  LOW: {
    level: "LOW",
    label: "LOW",
    colorToken: "green",
    description: "Small defined risk relative to account value.",
  },
  NORMAL: {
    level: "NORMAL",
    label: "NORMAL",
    colorToken: "cyan",
    description: "Standard position sizing for this aggressive mandate.",
  },
  ASSERTIVE: {
    level: "ASSERTIVE",
    label: "ASSERTIVE",
    colorToken: "gold",
    description: "Assertive sizing — within the normal range for this aggressive mandate.",
  },
  ELEVATED: {
    level: "ELEVATED",
    label: "ELEVATED",
    colorToken: "orange",
    description: "Above the normal aggressive range. Watch size and correlated exposure.",
  },
  HIGH: {
    level: "HIGH",
    label: "HIGH",
    colorToken: "red",
    description: "Large single-position defined risk. Portfolio impact is material.",
  },
  EXTREME: {
    level: "EXTREME",
    label: "EXTREME",
    colorToken: "crimson",
    description: "Extreme single-position defined risk. Isolated invalidation would be unacceptable.",
  },
};

/**
 * Explicit registry for HIP-3 / namespaced markets. The native Hyperliquid perp
 * book is Crypto, including symbols this registry uses for tradfi names.
 * Normalized keys make namespaced HIP-3 symbols work unchanged.
 */
const THEMES: Record<RecognizedPerpTheme, ReadonlySet<string>> = {
  Crypto: new Set(["BTC", "ETH", "SOL", "BNB", "HYPE", "LIT", "JTO", "ENA", "ONDO", "XRP", "DOGE", "AVAX", "SUI", "LINK", "AAVE", "UNI", "ARB", "OP", "LTC", "BCH", "ZEC", "FARTCOIN"]),
  Memory: new Set(["MU", "DRAM", "SNDK", "WDC", "STX", "SKHYNIX", "SKHX", "000660"]),
  Metals: new Set(["GOLD", "XAU", "SILVER", "XAG", "PAXG", "XAUT"]),
  "AI / Compute": new Set(["NVDA", "AMD", "AVGO", "TSM", "ASML", "ARM", "SMCI", "CRWV", "ORCL", "MSFT", "GOOGL", "META"]),
  Energy: new Set(["OIL", "WTI", "CL", "NATGAS", "NG", "XLE", "XOM", "CVX", "COP", "SLB"]),
};

export type CurrentPerpCampaign = {
  status: "AVAILABLE" | "UNAVAILABLE";
  realizedPnl: number | null;
  fees: number | null;
  fillIds: string[];
  limitation: string | null;
};

export type PerpPositionRisk = {
  coveragePct: number | null;
  /** Maximum exposure reached while walking the current campaign's adverse path. */
  simulatedExposure: number | null;
  /** Future P&L after walking current exposure and resting adverse-path orders. */
  expectedStopPnl: number | null;
  /** Remaining P&L if the currently open position’s live stops execute. Excludes realized P&L and unfilled adds. */
  currentOpenRiskPnl: number | null;
  /** Additional remaining P&L created only by currently unfilled adverse-path adds. */
  pendingIncrementalRiskPnl: number | null;
  /** `currentOpenRiskPnl + pendingIncrementalRiskPnl`: terminal stop-path P&L, measured from entry. */
  maxPlannedRiskPnl: number | null;
  /** Alias of `maxPlannedRiskPnl` when the adverse path is terminal. */
  currentAndOrdersWorstCasePnl: number | null;
  /** Campaign floor: realized campaign P&L plus remaining modeled P&L at stop execution. */
  netPnlAtStops: number | null;
  /** Campaign floor as a percent of current account value. */
  campaignFloorPctOfAccount: number | null;
  /** Current realized campaign P&L plus today’s open-position P&L at the mark. */
  currentCampaignPnlAtMark: number | null;
  givebackFromMark: number | null;
  /** Gross mark-to-stop equity surrendered: `max(0, -givebackFromMark)`. */
  givebackDollars: number | null;
  givebackPctOfAccount: number | null;
  /** Defined book downside: `max(0, -maxPlannedRiskPnl)`. Excludes realized campaign P&L. */
  riskDollars: number | null;
  riskPctOfAccount: number | null;
  protection: PerpProtection;
  outcome: "DOWNSIDE" | "PROTECTED_PROFIT" | "FLAT" | "UNAVAILABLE";
  campaign: CurrentPerpCampaign;
  simulationLimitation: string | null;
  hasUnavailableStopData: boolean;
  stopLegs: Array<{ orderId: string; quantity: number; triggerPrice: number; expectedPnl: number; givebackFromMark: number; positionWide: boolean; exposureBefore?: number; currentQuantity?: number; addedQuantity?: number }>;
};

export type PerpThemeConcentration = {
  theme: RecognizedPerpTheme;
  positionCount: number;
  riskDollars: number | null;
  riskPctOfAccount: number | null;
  givebackDollars: number | null;
  givebackPctOfAccount: number | null;
  positionNotional: number;
  notionalPctOfAccount: number | null;
  state: PerpRiskState;
  symbols: string[];
  topRiskDriver: string | null;
  otherSymbols: string[];
};

export type PerpRiskPostureAction =
  | "PROTECT NOW"
  | "REDUCE RISK NOW"
  | "REDUCE CONCENTRATION"
  | "TAKE PROFITS / TIGHTEN PROTECTION"
  | "REDUCE RISK"
  | "HOLD RISK"
  | "RISK CAPACITY AVAILABLE";

export type PerpRiskPostureReason =
  | "PROTECTION_GAP"
  | "ACCOUNT_CRITICAL"
  | "THEME_CRITICAL"
  | "POSITION_CRITICAL"
  | "ACCOUNT_HIGH"
  | "THEME_HIGH"
  | "POSITION_HIGH"
  | "ACCOUNT_ELEVATED"
  | "THEME_ELEVATED"
  | "THEME_CLASSIFICATION_INCOMPLETE"
  | "CAPACITY_AVAILABLE";

export type PerpRiskPosture = {
  action: PerpRiskPostureAction;
  reason: PerpRiskPostureReason;
  state: PerpRiskState;
  symbol?: string;
  /** DEX of `symbol` when the posture names a position. Empty string is the native book. */
  dex?: string;
  theme?: RecognizedPerpTheme;
  riskPctOfAccount?: number | null;
  summary: string;
};

export type PerpPortfolioRisk = {
  riskDollars: number | null;
  riskPctOfAccount: number | null;
  givebackDollars: number | null;
  givebackPctOfAccount: number | null;
  givebackExact: boolean;
  lockedProfitDollars: number | null;
  modeledStopBookPnl: number | null;
  exact: boolean;
  positionsWithProtectionGaps: number;
  accountRiskState: PerpRiskState;
  worstPositionRiskState: PerpRiskState;
  worstPositionRiskSymbol: string | null;
  worstPositionRiskPctOfAccount: number | null;
  themes: PerpThemeConcentration[];
  worstThemeRiskState: PerpRiskState;
  worstTheme: RecognizedPerpTheme | null;
  worstThemeRiskPctOfAccount: number | null;
  themeCoverageExact: boolean;
  unclassifiedRiskPctOfAccount: number | null;
  unclassifiedSymbols: string[];
  unclassifiedTopRiskDriver: string | null;
  unclassifiedOtherSymbols: string[];
  bookProtection: PerpProtection;
  posture: PerpRiskPosture;
};

function themeLabel(theme: RecognizedPerpTheme): string {
  return theme.toUpperCase();
}

export function formatPerpRiskActionHeadline(posture: PerpRiskPosture): string {
  const symbol = posture.symbol?.trim();
  const theme = posture.theme ? themeLabel(posture.theme) : undefined;
  switch (posture.action) {
    case "PROTECT NOW":
      return symbol ? `PROTECT ${symbol} NOW` : "PROTECT NOW";
    case "REDUCE RISK NOW":
      if (posture.reason === "ACCOUNT_CRITICAL") return "REDUCE BOOK RISK NOW";
      if (theme) return `REDUCE ${theme} RISK NOW`;
      if (symbol) return `REDUCE ${symbol} RISK NOW`;
      return "REDUCE RISK NOW";
    case "REDUCE CONCENTRATION":
      return symbol ? `REDUCE ${symbol} CONCENTRATION` : "REDUCE CONCENTRATION";
    case "TAKE PROFITS / TIGHTEN PROTECTION":
      return "TAKE PROFITS / TIGHTEN PROTECTION";
    case "REDUCE RISK":
      if (posture.reason === "ACCOUNT_HIGH") return "REDUCE BOOK RISK";
      if (theme) return `REDUCE ${theme} RISK`;
      if (symbol) return `REDUCE ${symbol} RISK`;
      return "REDUCE RISK";
    case "HOLD RISK":
      if (symbol) return `HOLD ${symbol} RISK`;
      if (theme) return `HOLD ${theme} RISK`;
      return "HOLD RISK";
    case "RISK CAPACITY AVAILABLE":
      return "RISK CAPACITY AVAILABLE";
  }
}

function classifyBookProtection(risks: PerpPositionRisk[]): PerpProtection {
  if (risks.length === 0) return "FULL";
  if (risks.some((risk) => risk.protection === "UNKNOWN")) return "UNKNOWN";
  if (risks.every((risk) => risk.protection === "FULL")) return "FULL";
  if (risks.every((risk) => risk.protection === "UNPROTECTED")) return "UNPROTECTED";
  return "PARTIAL";
}

function rankRiskDrivers(drivers: Array<{ symbol: string; riskDollars: number | null }>): {
  topRiskDriver: string | null;
  otherSymbols: string[];
  symbols: string[];
} {
  const ranked = drivers.slice().sort((left, right) => {
    const leftKey = left.riskDollars == null ? Number.POSITIVE_INFINITY : left.riskDollars;
    const rightKey = right.riskDollars == null ? Number.POSITIVE_INFINITY : right.riskDollars;
    if (rightKey !== leftKey) return rightKey - leftKey;
    return left.symbol.localeCompare(right.symbol);
  });
  return {
    topRiskDriver: ranked[0]?.symbol ?? null,
    otherSymbols: ranked.slice(1).map((item) => item.symbol),
    symbols: ranked.map((item) => item.symbol).slice().sort((left, right) => left.localeCompare(right)),
  };
}

function validNumber(value: number | null | undefined): value is number {
  return value !== null && value !== undefined && Number.isFinite(value);
}

function signedFillDelta(fill: HyperliquidFill): number | null {
  if (!validNumber(fill.size)) return null;
  return fill.side === "BUY" ? fill.size : fill.side === "SELL" ? -fill.size : null;
}

function fillAfterPosition(fill: HyperliquidFill): number | null {
  const delta = signedFillDelta(fill);
  if (!validNumber(fill.startPosition) || delta === null) return null;
  return fill.startPosition + delta;
}

function positionsMatch(left: number, right: number): boolean {
  return Math.abs(left - right) <= Math.max(1e-9, Math.max(Math.abs(left), Math.abs(right)) * 1e-8);
}

/**
 * Same-millisecond ladder fills share a timestamp. Fill IDs are not causal, so
 * order those bursts by startPosition chain instead of string ID.
 */
function orderSameTimestampFills(fills: HyperliquidFill[]): HyperliquidFill[] {
  const remaining = fills.slice();
  const ordered: HyperliquidFill[] = [];
  while (remaining.length) {
    const afters = remaining.map(fillAfterPosition);
    const startIndex = remaining.findIndex((fill, index) => {
      if (!validNumber(fill.startPosition)) return index === 0;
      return !afters.some((after, otherIndex) => otherIndex !== index && after !== null && positionsMatch(after, fill.startPosition!));
    });
    if (startIndex < 0) {
      remaining.sort((left, right) => left.id.localeCompare(right.id));
      ordered.push(...remaining);
      break;
    }
    ordered.push(remaining.splice(startIndex, 1)[0]);
  }
  return ordered;
}

function orderCampaignFills(fills: HyperliquidFill[]): HyperliquidFill[] {
  const grouped = new Map<string, HyperliquidFill[]>();
  for (const fill of fills) {
    const key = fill.timestamp ?? "";
    const group = grouped.get(key);
    if (group) group.push(fill);
    else grouped.set(key, [fill]);
  }
  return [...grouped.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .flatMap(([, group]) => orderSameTimestampFills(group));
}

function sideOf(value: number): HyperliquidPosition["side"] | null {
  return value > 0 ? "LONG" : value < 0 ? "SHORT" : null;
}

/** Proves the active campaign from Hyperliquid's per-fill startPosition transitions. */
export function reconstructCurrentPerpCampaign(position: HyperliquidPosition): CurrentPerpCampaign {
  const fills = position.historicalFills;
  const unavailable = (limitation: string): CurrentPerpCampaign => ({ status: "UNAVAILABLE", realizedPnl: null, fees: null, fillIds: [], limitation });
  if (!fills?.length) return unavailable("No fill history was returned for this open market.");
  const ordered = orderCampaignFills(fills);
  if (ordered.some((fill) => !fill.timestamp || !validNumber(fill.startPosition) || signedFillDelta(fill) === null)) {
    return unavailable("Fill history lacks a timestamp, start position, side, or size required for exact campaign reconstruction.");
  }

  let startIndex = -1;
  let latestAfter: number | null = null;
  for (let index = 0; index < ordered.length; index += 1) {
    const fill = ordered[index];
    const before = fill.startPosition!;
    const after = before + signedFillDelta(fill)!;
    if (sideOf(after) === position.side && sideOf(before) !== position.side) startIndex = index;
    latestAfter = after;
  }
  if (startIndex < 0) return unavailable("The active campaign began before the returned Hyperliquid fill-history boundary.");
  const expectedLiveSize = position.side === "LONG" ? position.size : -position.size;
  const tolerance = Math.max(1e-9, position.size * 1e-8);
  if (!validNumber(latestAfter) || Math.abs(latestAfter - expectedLiveSize) > tolerance) {
    return unavailable("The latest fill transition does not reconcile to the live position side and size.");
  }

  const campaignFills = ordered.slice(startIndex);
  if (campaignFills.some((fill) => !validNumber(fill.closedPnl))) return unavailable("A current-campaign fill lacks realized P&L.");
  const boundaryBefore = campaignFills[0].startPosition!;
  const realizedPnl = campaignFills.reduce((total, fill, index) => {
    // On a reversal fill, closedPnl belongs to the campaign that just ended.
    if (index === 0 && sideOf(boundaryBefore) && sideOf(boundaryBefore) !== position.side) return total;
    return total + fill.closedPnl!;
  }, 0);
  const fees = campaignFills.every((fill) => validNumber(fill.fee))
    ? campaignFills.reduce((total, fill) => total + fill.fee!, 0)
    : null;
  return { status: "AVAILABLE", realizedPnl, fees, fillIds: campaignFills.map((fill) => fill.id), limitation: null };
}

function expectedExitSide(position: HyperliquidPosition): HyperliquidOrder["side"] {
  return position.side === "LONG" ? "SELL" : "BUY";
}

function expectedEntrySide(position: HyperliquidPosition): HyperliquidOrder["side"] {
  return position.side === "LONG" ? "BUY" : "SELL";
}

function stopOrders(position: HyperliquidPosition): HyperliquidOrder[] {
  return position.orders.filter((order) =>
    classifyOrderForPosition(order, position) === "STOP_LOSS"
    && (order.reduceOnly || order.isPositionTpsl)
    && order.side === expectedExitSide(position)
    && order.marketId === position.marketId,
  );
}

function activeLimitEntries(position: HyperliquidPosition): HyperliquidOrder[] {
  return position.orders.filter((order) =>
    order.marketId === position.marketId
    && order.kind === "LIMIT"
    && !order.isTrigger
    && !order.reduceOnly
    && order.side === expectedEntrySide(position),
  );
}

function isOnAdversePath(position: HyperliquidPosition, price: number): boolean {
  return position.side === "LONG" ? price <= position.markPrice! : price >= position.markPrice!;
}

/**
 * A non-reduce-only trigger order has no deterministic fill price in the
 * public open-order payload. Do not pretend a trigger price is an exact fill.
 */
function hasUnsupportedAdversePathOrder(position: HyperliquidPosition): boolean {
  return position.orders.some((order) => {
    if (order.marketId !== position.marketId || order.reduceOnly || order.isPositionTpsl) return false;
    const price = order.isTrigger ? order.triggerPrice : order.limitPrice;
    if (!validNumber(price) || price <= 0) return true;
    if (!isOnAdversePath(position, price)) return false;
    return order.kind !== "LIMIT" || order.isTrigger || order.side !== expectedEntrySide(position);
  });
}

function hasUnsupportedStopExecution(stops: HyperliquidOrder[]): boolean {
  return stops.some((order) => /limit/i.test(order.orderType ?? "") || /limit/i.test(order.triggerCondition ?? ""));
}

type CampaignPathEvent = {
  kind: "ENTRY" | "STOP";
  order: HyperliquidOrder;
  price: number;
};

type CampaignPathSimulation = {
  expectedStopPnl: number;
  coveragePct: number;
  simulatedExposure: number;
  remainingSize: number;
  samePriceCollision: boolean;
  stopLegs: PerpPositionRisk["stopLegs"];
};

/**
 * Walks the one monotonic adverse path from the live mark. If a resting add
 * and an active stop share a price, their execution order is unavailable.
 * Crossing flat consumes the stop book, including when later adds reopen exposure.
 */
function simulateAdverseCampaignPath(
  position: HyperliquidPosition,
  stops: HyperliquidOrder[],
  entries: HyperliquidOrder[],
): CampaignPathSimulation {
  const events: CampaignPathEvent[] = [
    ...entries.map((order) => ({ kind: "ENTRY" as const, order, price: order.limitPrice! })),
    ...stops.map((order) => ({ kind: "STOP" as const, order, price: order.triggerPrice! })),
  ].sort((left, right) => {
    const priceOrder = position.side === "LONG" ? right.price - left.price : left.price - right.price;
    if (priceOrder !== 0) return priceOrder;
    if (left.kind !== right.kind) return left.kind === "ENTRY" ? -1 : 1;
    return left.order.id.localeCompare(right.order.id);
  });

  const direction = position.side === "LONG" ? 1 : -1;
  let size = position.size;
  let averageEntry = position.entryPrice!;
  let currentRemaining = position.size;
  let totalEntered = position.size;
  let peakExposure = position.size;
  let totalStopped = 0;
  let expectedStopPnl = 0;
  let invalidationConsumed = false;
  const stopLegs: PerpPositionRisk["stopLegs"] = [];

  for (let index = 0; index < events.length; index += 1) {
    const event = events[index];
    const next = events[index + 1];
    if (!invalidationConsumed && next && event.price === next.price && event.kind !== next.kind) {
      return {
        expectedStopPnl,
        coveragePct: 0,
        simulatedExposure: peakExposure,
        remainingSize: size,
        samePriceCollision: true,
        stopLegs: [],
      };
    }
    if (event.kind === "ENTRY") {
      const quantity = event.order.size!;
      const nextSize = size + quantity;
      averageEntry = size > 0 ? ((averageEntry * size) + (event.price * quantity)) / nextSize : event.price;
      size = nextSize;
      totalEntered += quantity;
      peakExposure = Math.max(peakExposure, size);
      continue;
    }

    if (invalidationConsumed) continue;
    const positionWide = isWholePositionOrder(event.order);
    const quantity = positionWide ? size : Math.min(event.order.size!, size);
    if (quantity <= 0) continue;
    // Allocate quantity to original exposure first for display. P&L uses the
    // weighted-average entry for the entire position at the trigger.
    const currentQuantity = Math.min(currentRemaining, quantity);
    const addedQuantity = quantity - currentQuantity;
    currentRemaining -= currentQuantity;
    const expectedPnl = direction * (event.price - averageEntry) * quantity;
    stopLegs.push({
      orderId: event.order.id,
      quantity,
      triggerPrice: event.price,
      positionWide,
      exposureBefore: size,
      currentQuantity,
      addedQuantity,
      expectedPnl,
      // Per-leg mark deltas are diagnostic only. The top-level giveback is
      // calculated against the full campaign outcome below.
      givebackFromMark: direction * (event.price - position.markPrice!) * quantity,
    });
    expectedStopPnl += expectedPnl;
    totalStopped += quantity;
    size -= quantity;
    if (size <= 1e-12) {
      size = 0;
      averageEntry = 0;
      invalidationConsumed = true;
    }
  }

  return {
    expectedStopPnl,
    coveragePct: totalStopped >= totalEntered - Math.max(1e-9, totalEntered * 1e-8)
      ? CE_PERP_RISK_POLICY.coverage.fullPct
      : Math.min((totalStopped / totalEntered) * 100, CE_PERP_RISK_POLICY.coverage.fullPct),
    simulatedExposure: peakExposure,
    remainingSize: size,
    samePriceCollision: false,
    stopLegs,
  };
}

function unavailablePositionRisk(
  campaign: CurrentPerpCampaign,
  overrides: Partial<PerpPositionRisk> & Pick<PerpPositionRisk, "protection" | "simulationLimitation">,
): PerpPositionRisk {
  return {
    coveragePct: null,
    simulatedExposure: null,
    expectedStopPnl: null,
    currentOpenRiskPnl: null,
    pendingIncrementalRiskPnl: null,
    maxPlannedRiskPnl: null,
    currentAndOrdersWorstCasePnl: null,
    netPnlAtStops: null,
    campaignFloorPctOfAccount: null,
    currentCampaignPnlAtMark: null,
    givebackFromMark: null,
    givebackDollars: null,
    givebackPctOfAccount: null,
    riskDollars: null,
    riskPctOfAccount: null,
    outcome: "UNAVAILABLE",
    campaign,
    hasUnavailableStopData: false,
    stopLegs: [],
    ...overrides,
  };
}

export function classifyPerpTheme(symbol: string, dex?: string): PerpTheme {
  const normalized = symbol.toUpperCase().trim().replace(/^.*:/, "").replace(/[^A-Z0-9]/g, "");
  // Native book first. STX is Stacks there and Seagate only on a namespaced market.
  if (dex !== undefined && dex.trim() === "" && !symbol.includes(":")) return "Crypto";
  return (Object.keys(THEMES) as RecognizedPerpTheme[])
    .find((theme) => THEMES[theme].has(normalized)) ?? "UNCLASSIFIED";
}

export function isRecognizedPerpTheme(theme: PerpTheme): theme is RecognizedPerpTheme {
  return theme !== "UNCLASSIFIED";
}

export function calculatePerpPositionRisk(position: HyperliquidPosition, accountValue: number | null | undefined): PerpPositionRisk {
  const stops = stopOrders(position);
  const allEntries = activeLimitEntries(position);
  const campaign = reconstructCurrentPerpCampaign(position);
  const validLivePosition = validNumber(position.markPrice) && validNumber(position.entryPrice) && position.size > 0;
  const hasUnavailableStopData = stops.some((order) => !validNumber(order.triggerPrice) || order.triggerPrice <= 0
    || (!isWholePositionOrder(order) && (!validNumber(order.size) || order.size <= 0)));
  const hasUnsupportedStop = hasUnsupportedStopExecution(stops);
  const hasUnavailableEntryData = allEntries.some((order) => !validNumber(order.limitPrice) || order.limitPrice <= 0
    || !validNumber(order.size) || order.size <= 0);
  const hasUnsupportedOrder = validLivePosition && hasUnsupportedAdversePathOrder(position);
  const hasStopOutsideAdversePath = validLivePosition && stops.some((order) => !isOnAdversePath(position, order.triggerPrice!));
  const entries = validLivePosition
    ? allEntries.filter((order) => validNumber(order.limitPrice) && isOnAdversePath(position, order.limitPrice))
    : [];

  if (!stops.length && !hasUnsupportedOrder) {
    return unavailablePositionRisk(campaign, {
      coveragePct: 0,
      protection: "UNPROTECTED",
      simulationLimitation: "No active protective stop is available for the adverse campaign path.",
    });
  }
  const canCalculate = validLivePosition && !hasUnavailableStopData && !hasUnsupportedStop && !hasUnavailableEntryData
    && !hasUnsupportedOrder && !hasStopOutsideAdversePath;
  if (!canCalculate) {
    const simulationLimitation = hasUnsupportedOrder
      ? "An active non-reduce-only order can execute on the adverse path but has no deterministic public fill-price semantics."
      : hasUnsupportedStop
        ? "A stop-limit order has no guaranteed fill price on an adverse path."
      : hasStopOutsideAdversePath
        ? "An active stop is already beyond the current mark, so its adverse-path execution cannot be reconstructed from this snapshot."
        : hasUnavailableEntryData
          ? "A pending entry lacks a valid limit price or quantity."
          : hasUnavailableStopData
            ? "A protective stop lacks a valid trigger price or quantity."
            : "The live mark, entry price, or position size is unavailable.";
    return unavailablePositionRisk(campaign, {
      protection: "UNKNOWN",
      simulationLimitation,
      hasUnavailableStopData: hasUnavailableStopData || hasUnsupportedStop || hasUnavailableEntryData
        || hasUnsupportedOrder || hasStopOutsideAdversePath,
    });
  }

  const simulation = simulateAdverseCampaignPath(position, stops, entries);
  if (simulation.samePriceCollision) {
    return unavailablePositionRisk(campaign, {
      protection: "UNKNOWN",
      simulationLimitation: "A pending entry and protective stop execute at the same price, so their ordering and terminal outcome are unavailable.",
      hasUnavailableStopData: true,
    });
  }
  const openSimulation = entries.length ? simulateAdverseCampaignPath(position, stops, []) : simulation;
  const coveragePct = simulation.coveragePct;
  const protection: PerpProtection = coveragePct >= CE_PERP_RISK_POLICY.coverage.fullPct ? "FULL" : coveragePct > 0 ? "PARTIAL" : "UNPROTECTED";
  const expectedStopPnl = simulation.expectedStopPnl;
  // Gross of fees and funding: future stop fees and funding through trigger time are unknowable.
  const netPnlAtStops = campaign.realizedPnl === null ? null : campaign.realizedPnl + expectedStopPnl;
  const direction = position.side === "LONG" ? 1 : -1;
  const unrealizedPnl = direction * (position.markPrice! - position.entryPrice!) * position.size;
  const currentCampaignPnlAtMark = campaign.realizedPnl === null ? null : campaign.realizedPnl + unrealizedPnl;
  const terminalTolerance = Math.max(1e-9, position.size * 1e-8);
  const openTerminal = openSimulation.remainingSize <= terminalTolerance;
  const reachesTerminalOutcome = simulation.remainingSize <= terminalTolerance;
  const currentOpenRiskPnl = openTerminal ? openSimulation.expectedStopPnl : null;
  const maxPlannedRiskPnl = reachesTerminalOutcome ? expectedStopPnl : null;
  const pendingIncrementalRiskPnl = currentOpenRiskPnl !== null && maxPlannedRiskPnl !== null
    ? maxPlannedRiskPnl - currentOpenRiskPnl
    : null;
  const givebackFromMark = reachesTerminalOutcome ? expectedStopPnl - unrealizedPnl : null;
  const givebackDollars = givebackFromMark === null ? null : Math.max(0, -givebackFromMark);
  const givebackPctOfAccount = givebackDollars === 0 ? 0
    : givebackDollars !== null && validNumber(accountValue) && accountValue > 0 ? (givebackDollars / accountValue) * 100 : null;
  const riskDollars = maxPlannedRiskPnl === null ? null : Math.max(0, -maxPlannedRiskPnl);
  const riskPctOfAccount = riskDollars === 0 ? 0
    : riskDollars !== null && validNumber(accountValue) && accountValue > 0 ? (riskDollars / accountValue) * 100 : null;
  const campaignFloorPctOfAccount = netPnlAtStops === 0 ? 0
    : netPnlAtStops !== null && validNumber(accountValue) && accountValue > 0 ? (netPnlAtStops / accountValue) * 100 : null;
  return {
    coveragePct, simulatedExposure: simulation.simulatedExposure, expectedStopPnl,
    currentOpenRiskPnl, pendingIncrementalRiskPnl, maxPlannedRiskPnl,
    currentAndOrdersWorstCasePnl: maxPlannedRiskPnl, netPnlAtStops, campaignFloorPctOfAccount, currentCampaignPnlAtMark,
    givebackFromMark, givebackDollars, givebackPctOfAccount, riskDollars, riskPctOfAccount, protection,
    outcome: !reachesTerminalOutcome
      ? "UNAVAILABLE"
      : expectedStopPnl > 0 ? "PROTECTED_PROFIT" : expectedStopPnl < 0 ? "DOWNSIDE" : "FLAT",
    campaign,
    simulationLimitation: reachesTerminalOutcome ? null : "Active orders leave exposure open after the adverse path; a full terminal outcome is unavailable.",
    hasUnavailableStopData: false,
    stopLegs: simulation.stopLegs,
  };
}

export type PerpTakeProfitPathStep = {
  orderId: string;
  price: number;
  /** Resting order quantity reported by Hyperliquid. */
  quantity: number;
  /** Quantity this cumulative scenario can actually close after earlier TPs. */
  effectiveFillQuantity: number;
  percentOfOpenPosition: number | null;
  reduceOnly: boolean;
  orderType: string | null;
  executionType: "MAKER" | "TAKER";
  distanceFromMarkPct: number | null;
  estimatedRealizedPnlIfFilled: number;
  residualPositionQuantityAfter: number;
  projectedRealizedCampaignPnlAfterFill: number | null;
  /** Hypothetical only — not live Campaign Floor until the TP fill occurs. */
  projectedCampaignFloorAfterFill: number | null;
  scenarioLabel: "hypothetical";
};

export type PerpTakeProfitPathSummary = {
  steps: PerpTakeProfitPathStep[];
  totalQuantityCovered: number | null;
  totalCoveragePct: number | null;
  runnerQuantityIfAllFill: number | null;
  coverageExceedsPosition: boolean;
  hasNoTakeProfitPlan: boolean;
  coverageDataQualityWarning: string | null;
};

function distanceFromMarkPct(position: HyperliquidPosition, price: number): number | null {
  if (!validNumber(position.markPrice) || position.markPrice === 0) return null;
  return ((price - position.markPrice) / position.markPrice) * 100;
}

function takeProfitOrderQuantity(order: HyperliquidOrder, openSize: number): number | null {
  if (!(openSize > 0)) return null;
  if (!validNumber(order.size) || order.size <= 0) return null;
  return order.size;
}

function projectedStopPathPnl(position: HyperliquidPosition): number | null {
  if (!(position.size > 0) || !validNumber(position.markPrice) || !validNumber(position.entryPrice)) return null;
  const stops = stopOrders(position);
  const allEntries = activeLimitEntries(position);
  const hasUnavailableStopData = stops.some((order) => !validNumber(order.triggerPrice) || order.triggerPrice <= 0
    || (!isWholePositionOrder(order) && (!validNumber(order.size) || order.size <= 0)));
  const hasUnavailableEntryData = allEntries.some((order) => !validNumber(order.limitPrice) || order.limitPrice <= 0
    || !validNumber(order.size) || order.size <= 0);
  const hasUnsupportedOrder = hasUnsupportedAdversePathOrder(position);
  const hasStopOutsideAdversePath = stops.some((order) => !isOnAdversePath(position, order.triggerPrice!));
  if (!stops.length || hasUnavailableStopData || hasUnsupportedStopExecution(stops) || hasUnavailableEntryData
    || hasUnsupportedOrder || hasStopOutsideAdversePath) return null;

  const entries = allEntries.filter((order) => validNumber(order.limitPrice) && isOnAdversePath(position, order.limitPrice));
  const simulation = simulateAdverseCampaignPath(position, stops, entries);
  return simulation.samePriceCollision || simulation.remainingSize > Math.max(1e-9, position.size * 1e-8)
    ? null : simulation.expectedStopPnl;
}

/**
 * Builds a cumulative TP payoff path for analysis. Pending TPs do not affect live
 * campaign floor; projectedCampaignFloorAfterFill is labeled hypothetical.
 */
export function buildTakeProfitPathAnalysis(position: HyperliquidPosition): PerpTakeProfitPathSummary {
  if (hasUnclassifiedTakeProfitLimits(position)) {
    return {
      steps: [],
      totalQuantityCovered: null,
      totalCoveragePct: null,
      runnerQuantityIfAllFill: null,
      coverageExceedsPosition: false,
      hasNoTakeProfitPlan: false,
      coverageDataQualityWarning: "A live mark is needed to classify resting reduce-only limits.",
    };
  }

  const sorted = sortTakeProfitOrders(position, takeProfitOrders(position));
  const coverage = takeProfitCoverage(position, sorted);
  const campaign = reconstructCurrentPerpCampaign(position);
  const direction = position.side === "LONG" ? 1 : -1;
  const entry = position.entryPrice;
  const hasNoTakeProfitPlan = sorted.length === 0;

  if (hasNoTakeProfitPlan) {
    return {
      steps: [],
      totalQuantityCovered: 0,
      totalCoveragePct: null,
      runnerQuantityIfAllFill: validNumber(position.size) ? position.size : null,
      coverageExceedsPosition: false,
      hasNoTakeProfitPlan: true,
      coverageDataQualityWarning: null,
    };
  }

  let cumulativeQuantity = 0;
  let cumulativeTpPnl = 0;
  const steps: PerpTakeProfitPathStep[] = [];

  for (const order of sorted) {
    const price = formatOrderChipPrice(order);
    if (!validNumber(price) || !validNumber(entry)) continue;
    const remainingOpen = Math.max(0, position.size - cumulativeQuantity);
    const quantity = isWholePositionOrder(order) ? (validNumber(order.size) ? order.size : 0) : takeProfitOrderQuantity(order, position.size);
    if (quantity === null || (!isWholePositionOrder(order) && quantity <= 0)) continue;

    const effectiveFillQuantity = isWholePositionOrder(order) ? remainingOpen : Math.min(quantity, remainingOpen);
    cumulativeQuantity += effectiveFillQuantity;
    const tpPnl = direction * (price - entry) * effectiveFillQuantity;
    cumulativeTpPnl += tpPnl;
    const residualPositionQuantityAfter = Math.max(0, position.size - cumulativeQuantity);
    const residualPosition: HyperliquidPosition = { ...position, size: residualPositionQuantityAfter };
    const canProjectFloor = campaign.status === "AVAILABLE"
      && campaign.realizedPnl !== null
      && validNumber(position.markPrice)
      && validNumber(position.entryPrice)
      && residualPositionQuantityAfter >= 0;
    let projectedCampaignFloorAfterFill: number | null = null;
    let projectedRealizedCampaignPnlAfterFill: number | null = null;
    if (canProjectFloor) {
      projectedRealizedCampaignPnlAfterFill = campaign.realizedPnl! + cumulativeTpPnl;
      if (residualPositionQuantityAfter <= Math.max(1e-9, position.size * 1e-8)) {
        projectedCampaignFloorAfterFill = projectedRealizedCampaignPnlAfterFill;
      } else {
        const stopPathPnl = projectedStopPathPnl(residualPosition);
        if (stopPathPnl !== null) projectedCampaignFloorAfterFill = projectedRealizedCampaignPnlAfterFill + stopPathPnl;
      }
    }

    steps.push({
      orderId: order.id,
      price,
      quantity,
      effectiveFillQuantity,
      percentOfOpenPosition: isWholePositionOrder(order) ? effectiveFillQuantity / position.size * 100 : takeProfitSharePct(order, position.size),
      reduceOnly: order.reduceOnly,
      orderType: order.orderType,
      executionType: takeProfitExecutionType(order),
      distanceFromMarkPct: distanceFromMarkPct(position, price),
      estimatedRealizedPnlIfFilled: tpPnl,
      residualPositionQuantityAfter,
      projectedRealizedCampaignPnlAfterFill,
      projectedCampaignFloorAfterFill,
      scenarioLabel: "hypothetical",
    });
  }

  const runnerQuantityIfAllFill = Math.max(0, position.size - cumulativeQuantity);
  return {
    steps,
    totalQuantityCovered: coverage.totalQuantity,
    totalCoveragePct: coverage.coveragePct,
    runnerQuantityIfAllFill,
    coverageExceedsPosition: coverage.exceedsPosition,
    hasNoTakeProfitPlan: false,
    coverageDataQualityWarning: coverage.exceedsPosition
      ? "Active take-profit quantities exceed the current open position size; displayed TP percentages may not reflect executable coverage."
      : null,
  };
}

export type PerpStopProtectionState = "UNPROTECTED" | "PARTIAL" | "PROTECTED" | "PROFIT LOCKED";
export type PerpTpPathState = "UNAVAILABLE" | "NO PLAN" | "THIN" | "OVER-HARVESTED" | "BALANCED" | "RUNNER-FRIENDLY";

export type PerpStopPathDisplayStep = {
  label: string;
  price: number;
  stoppedPct: number;
  campaignPnl: number | null;
  isFloor: boolean;
  positionPct?: number;
  addsPct?: number;
};

export type PerpTpPathDisplayStep = {
  label: string;
  price: number;
  soldPct: number | null;
  campaignPnl: number | null;
  runnerPct: number | null;
  executionType: "MAKER" | "TAKER";
};

/** Stop-protection card state from sequential adverse-path coverage and campaign floor. */
export function classifyPerpStopProtectionState(risk: PerpPositionRisk, stopCount: number): PerpStopProtectionState {
  if (stopCount === 0 || risk.protection === "UNPROTECTED") return "UNPROTECTED";
  const coverage = risk.coveragePct;
  if (coverage === null || risk.protection === "UNKNOWN") return "UNPROTECTED";
  if (coverage < CE_PERP_RISK_POLICY.coverage.materiallyIncompleteMaxPct) return "UNPROTECTED";
  if (coverage < CE_PERP_RISK_POLICY.coverage.fullPct) return "PARTIAL";
  const floor = risk.netPnlAtStops;
  if (floor !== null && floor > 0) return "PROFIT LOCKED";
  return "PROTECTED";
}

/** TP-path card state from sequential planned reduction and runner remainder. */
export function classifyPerpTpPathState(position: HyperliquidPosition, path: PerpTakeProfitPathSummary): PerpTpPathState {
  if (path.hasNoTakeProfitPlan || !(position.size > 0)) return "NO PLAN";
  const runnerQuantity = path.runnerQuantityIfAllFill;
  if (runnerQuantity === null) return "UNAVAILABLE";
  const runnerPct = (runnerQuantity / position.size) * 100;
  const plannedReductionPct = ((position.size - runnerQuantity) / position.size) * 100;
  if (plannedReductionPct < 20) return "THIN";
  if (runnerPct < 30) return "OVER-HARVESTED";
  if (runnerPct < 50) return "BALANCED";
  if (plannedReductionPct >= 20 && runnerPct >= 50) return "RUNNER-FRIENDLY";
  return "NO PLAN";
}

export function buildStopProtectionPathDisplay(
  position: HyperliquidPosition,
  risk: PerpPositionRisk,
): { steps: PerpStopPathDisplayStep[] } {
  if (!risk.stopLegs.length) return { steps: [] };
  const realized = risk.campaign.realizedPnl;
  let cumulativeStopPnl = 0;
  let remainingSize = position.size;
  const steps: PerpStopPathDisplayStep[] = [];

  risk.stopLegs.forEach((leg, index) => {
    const exposureBefore = leg.exposureBefore ?? remainingSize;
    const stoppedPct = exposureBefore > 0 ? (leg.quantity / exposureBefore) * 100 : 0;
    cumulativeStopPnl += leg.expectedPnl;
    remainingSize = Math.max(0, remainingSize - leg.quantity);
    const campaignPnl = realized === null ? null : realized + cumulativeStopPnl;
    const isTerminal = index === risk.stopLegs.length - 1 && risk.maxPlannedRiskPnl !== null;
    const isFloor = isTerminal
      && risk.netPnlAtStops !== null
      && campaignPnl !== null
      && Math.abs(campaignPnl - risk.netPnlAtStops) < Math.max(1e-6, Math.abs(risk.netPnlAtStops) * 1e-8);
    steps.push({
      label: leg.positionWide ? "FLOOR" : `SL${index + 1}`,
      price: leg.triggerPrice,
      stoppedPct,
      positionPct: position.size > 0 && leg.currentQuantity !== undefined ? leg.currentQuantity / position.size * 100 : undefined,
      addsPct: position.size > 0 && leg.addedQuantity !== undefined ? leg.addedQuantity / position.size * 100 : undefined,
      campaignPnl,
      isFloor,
    });
  });

  return { steps };
}

export function buildTpPathDisplay(position: HyperliquidPosition): {
  steps: PerpTpPathDisplayStep[];
  runnerPct: number | null;
  summary: PerpTakeProfitPathSummary;
} {
  const summary = buildTakeProfitPathAnalysis(position);
  const steps: PerpTpPathDisplayStep[] = summary.steps.map((step, index) => ({
    label: `TP${index + 1}`,
    price: step.price,
    soldPct: step.percentOfOpenPosition,
    campaignPnl: step.projectedRealizedCampaignPnlAfterFill,
    runnerPct: position.size > 0 ? (step.residualPositionQuantityAfter / position.size) * 100 : null,
    executionType: step.executionType,
  }));
  const runnerPct = summary.runnerQuantityIfAllFill !== null && position.size > 0
    ? (summary.runnerQuantityIfAllFill / position.size) * 100
    : null;
  return { steps, runnerPct, summary };
}

function stateForPct(value: number | null, thresholds: { normalMaxPctOfAccount: number; elevatedMaxPctOfAccount: number; highMaxPctOfAccount: number }): PerpRiskState {
  if (value === null || !Number.isFinite(value)) return "CRITICAL";
  if (value <= thresholds.normalMaxPctOfAccount) return "NORMAL";
  if (value <= thresholds.elevatedMaxPctOfAccount) return "ELEVATED";
  if (value <= thresholds.highMaxPctOfAccount) return "HIGH";
  return "CRITICAL";
}

const SEVERITY: Record<PerpRiskState, number> = { NORMAL: 0, ELEVATED: 1, HIGH: 2, CRITICAL: 3 };

const POSITION_LEVEL_TO_BOOK_STATE: Record<PerpPositionRiskLevel, PerpRiskState> = {
  LOW: "NORMAL",
  NORMAL: "NORMAL",
  ASSERTIVE: "NORMAL",
  ELEVATED: "ELEVATED",
  HIGH: "HIGH",
  EXTREME: "CRITICAL",
};

function positionRiskLevelForPct(riskPctOfAccount: number): PerpPositionRiskLevel {
  if (!Number.isFinite(riskPctOfAccount)) return "EXTREME";
  const bands = CE_PERP_RISK_POLICY.position;
  if (riskPctOfAccount < bands.lowMaxPctOfAccount) return "LOW";
  if (riskPctOfAccount < bands.normalMaxPctOfAccount) return "NORMAL";
  if (riskPctOfAccount < bands.assertiveMaxPctOfAccount) return "ASSERTIVE";
  if (riskPctOfAccount < bands.elevatedMaxPctOfAccount) return "ELEVATED";
  if (riskPctOfAccount < bands.highMaxPctOfAccount) return "HIGH";
  return "EXTREME";
}

/** Position-size classification from max planned risk / AV. Does not include giveback, theme, or book aggregates. */
export function classifyPerpPositionRisk(riskPctOfAccount: number): PerpPositionRiskClassification {
  return POSITION_RISK_CLASSIFICATIONS[positionRiskLevelForPct(riskPctOfAccount)];
}

function classifyPerpPositionPosture(riskPctOfAccount: number): PerpRiskState {
  return POSITION_LEVEL_TO_BOOK_STATE[classifyPerpPositionRisk(riskPctOfAccount).level];
}

/** Stop-coverage warning. Deliberately separate from position-size classification. */
export function classifyPerpProtectionRisk(risk: PerpPositionRisk): PerpRiskState {
  if (risk.protection === "UNPROTECTED" || risk.protection === "UNKNOWN") return "CRITICAL";
  if (risk.coveragePct === null) return "CRITICAL";
  if (risk.coveragePct < CE_PERP_RISK_POLICY.coverage.materiallyIncompleteMaxPct) return "HIGH";
  if (risk.coveragePct < CE_PERP_RISK_POLICY.coverage.fullPct) return "ELEVATED";
  return "NORMAL";
}

export function classifyAggregatePerpRisk(riskPctOfAccount: number | null): PerpRiskState {
  return stateForPct(riskPctOfAccount, CE_PERP_RISK_POLICY.aggregate);
}

export function classifyThemePerpRisk(riskPctOfAccount: number | null): PerpRiskState {
  return stateForPct(riskPctOfAccount, CE_PERP_RISK_POLICY.theme);
}

function mostSevere(states: PerpRiskState[]): PerpRiskState {
  return states.reduce((worst, state) => SEVERITY[state] > SEVERITY[worst] ? state : worst, "NORMAL");
}

function pctOfAccount(dollars: number, accountValue: number | null | undefined): number | null {
  return validNumber(accountValue) && accountValue > 0 ? (dollars / accountValue) * 100 : null;
}

function grossGivebackDollars(givebackFromMark: number | null): number | null {
  return givebackFromMark === null ? null : Math.max(0, -givebackFromMark);
}

/** Position badge pct: never substitute account-level downside for a symbol. */
export function resolvePerpPosturePositionPct(
  posture: PerpRiskPosture,
  worstPositionRiskSymbol: string | null,
  worstPositionRiskPctOfAccount: number | null,
): number | null {
  if (!posture.symbol) return null;
  if (posture.symbol !== worstPositionRiskSymbol) return null;
  return worstPositionRiskPctOfAccount;
}

/**
 * Theme badge identity. An explicit posture theme is a theme-level decision.
 * Otherwise classify the named position by market and DEX. Display-symbol
 * membership in a theme bucket is not an identity.
 */
export function resolvePerpActionTheme(posture: Pick<PerpRiskPosture, "theme" | "symbol" | "dex">): RecognizedPerpTheme | undefined {
  if (posture.theme) return posture.theme;
  if (!posture.symbol) return undefined;
  const classified = classifyPerpTheme(posture.symbol, posture.dex);
  return isRecognizedPerpTheme(classified) ? classified : undefined;
}

/** Theme badge pct: use the matching theme aggregate, not account-level downside. */
export function resolvePerpPostureThemePct(
  theme: RecognizedPerpTheme | undefined,
  themes: PerpThemeConcentration[],
): number | null {
  if (!theme) return null;
  return themes.find((item) => item.theme === theme)?.riskPctOfAccount ?? null;
}

function hasMeaningfulProfitableExposure(
  positions: HyperliquidPosition[],
  risks: PerpPositionRisk[],
): boolean {
  if (positions.some((position) => validNumber(position.unrealizedPnl) && position.unrealizedPnl > 0)) return true;
  return risks.some((risk) => risk.maxPlannedRiskPnl !== null && risk.maxPlannedRiskPnl > 0);
}

export function derivePerpRiskPosture(input: {
  accountRiskState: PerpRiskState;
  accountRiskPctOfAccount: number | null;
  worstPositionRiskState: PerpRiskState;
  worstPositionRiskSymbol: string | null;
  worstPositionRiskPctOfAccount: number | null;
  worstThemeRiskState: PerpRiskState;
  worstTheme: RecognizedPerpTheme | null;
  worstThemeRiskPctOfAccount: number | null;
  positionsWithProtectionGaps: number;
  protectionGapSymbol?: string | null;
  protectionGapDex?: string | null;
  worstPositionDex?: string | null;
  exact: boolean;
  themeCoverageExact: boolean;
  hasProfitableExposure: boolean;
}): PerpRiskPosture {
  const {
    accountRiskState, accountRiskPctOfAccount, worstPositionRiskState, worstPositionRiskSymbol,
    worstPositionRiskPctOfAccount, worstThemeRiskState, worstTheme, worstThemeRiskPctOfAccount,
    positionsWithProtectionGaps, protectionGapSymbol, protectionGapDex, worstPositionDex, exact, themeCoverageExact, hasProfitableExposure,
  } = input;
  const symbolDex = (symbol: string | undefined, preferGap: boolean): string | undefined => {
    if (!symbol) return undefined;
    const dex = preferGap ? protectionGapDex ?? worstPositionDex : worstPositionDex;
    return dex === undefined || dex === null ? undefined : dex;
  };

  if (positionsWithProtectionGaps > 0) {
    const gapSymbol = protectionGapSymbol ?? worstPositionRiskSymbol ?? undefined;
    return {
      action: "PROTECT NOW",
      reason: "PROTECTION_GAP",
      state: "CRITICAL",
      symbol: gapSymbol,
      dex: symbolDex(gapSymbol, protectionGapSymbol != null),
      summary: gapSymbol
        ? `${gapSymbol} has incomplete stop coverage or unavailable stop data. Define protection before adding risk.`
        : "One or more positions lack complete stop coverage or required stop data. Define protection before adding risk.",
    };
  }

  if (accountRiskState === "CRITICAL") {
    return {
      action: "REDUCE RISK NOW",
      reason: "ACCOUNT_CRITICAL",
      state: "CRITICAL",
      riskPctOfAccount: accountRiskPctOfAccount,
      summary: accountRiskPctOfAccount !== null
        ? `Book downside is ${accountRiskPctOfAccount.toFixed(1)}% AV, above the 25% account-critical threshold.`
        : "Aggregate book downside cannot be treated as below the account-critical threshold.",
    };
  }

  if (worstThemeRiskState === "CRITICAL" && worstTheme) {
    return {
      action: "REDUCE RISK NOW",
      reason: "THEME_CRITICAL",
      state: "CRITICAL",
      theme: worstTheme,
      riskPctOfAccount: worstThemeRiskPctOfAccount,
      summary: worstThemeRiskPctOfAccount !== null
        ? `${worstTheme} contributes ${worstThemeRiskPctOfAccount.toFixed(1)}% AV of defined downside, above the 12% theme limit.`
        : `${worstTheme} theme concentration is above the critical theme limit.`,
    };
  }

  if (worstPositionRiskState === "CRITICAL") {
    return {
      action: "REDUCE CONCENTRATION",
      reason: "POSITION_CRITICAL",
      state: "CRITICAL",
      symbol: worstPositionRiskSymbol ?? undefined,
      dex: symbolDex(worstPositionRiskSymbol ?? undefined, false),
      riskPctOfAccount: worstPositionRiskPctOfAccount,
      summary: worstPositionRiskSymbol && worstPositionRiskPctOfAccount !== null
        ? `${worstPositionRiskSymbol} exceeds the single-position risk budget at ${worstPositionRiskPctOfAccount.toFixed(1)}% AV. Total book risk remains below the account-critical threshold.`
        : "A single position exceeds its risk budget while total book risk remains below the account-critical threshold.",
    };
  }

  if (accountRiskState === "HIGH" || worstThemeRiskState === "HIGH") {
    if (hasProfitableExposure) {
      const binding = accountRiskState === "HIGH"
        ? { reason: "ACCOUNT_HIGH" as const, riskPctOfAccount: accountRiskPctOfAccount, detail: accountRiskPctOfAccount !== null ? `Book downside is ${accountRiskPctOfAccount.toFixed(1)}% AV.` : "Book downside is HIGH." }
        : { reason: "THEME_HIGH" as const, riskPctOfAccount: worstThemeRiskPctOfAccount, detail: worstTheme && worstThemeRiskPctOfAccount !== null ? `${worstTheme} theme downside is ${worstThemeRiskPctOfAccount.toFixed(1)}% AV.` : "A recognized theme is HIGH." };
      return {
        action: "TAKE PROFITS / TIGHTEN PROTECTION",
        reason: binding.reason,
        state: "HIGH",
        theme: accountRiskState === "HIGH" ? undefined : worstTheme ?? undefined,
        riskPctOfAccount: binding.riskPctOfAccount,
        summary: `${binding.detail} Preserve upside, but reduce open giveback before adding more risk.`,
      };
    }
    return {
      action: "REDUCE RISK",
      reason: accountRiskState === "HIGH" ? "ACCOUNT_HIGH" : "THEME_HIGH",
      state: "HIGH",
      theme: accountRiskState === "HIGH" ? undefined : worstTheme ?? undefined,
      riskPctOfAccount: accountRiskState === "HIGH" ? accountRiskPctOfAccount : worstThemeRiskPctOfAccount,
      summary: accountRiskState === "HIGH"
        ? "Book downside is HIGH and there is no meaningful profitable exposure to harvest. Reduce open risk."
        : `${worstTheme ?? "Theme"} concentration is HIGH without meaningful profits to take. Reduce open risk.`,
    };
  }

  if (
    accountRiskState === "ELEVATED"
    || worstThemeRiskState === "ELEVATED"
    || worstPositionRiskState === "HIGH"
    || worstPositionRiskState === "ELEVATED"
  ) {
    return {
      action: "HOLD RISK",
      reason: accountRiskState === "ELEVATED" ? "ACCOUNT_ELEVATED"
        : worstThemeRiskState === "ELEVATED" ? "THEME_ELEVATED"
          : "POSITION_HIGH",
      state: mostSevere([accountRiskState, worstThemeRiskState, worstPositionRiskState]),
      symbol: worstPositionRiskState === "HIGH" || worstPositionRiskState === "ELEVATED" ? worstPositionRiskSymbol ?? undefined : undefined,
      dex: symbolDex(worstPositionRiskState === "HIGH" || worstPositionRiskState === "ELEVATED" ? worstPositionRiskSymbol ?? undefined : undefined, false),
      theme: worstThemeRiskState === "ELEVATED" ? worstTheme ?? undefined : undefined,
      riskPctOfAccount: accountRiskState === "ELEVATED" ? accountRiskPctOfAccount
        : worstThemeRiskState === "ELEVATED" ? worstThemeRiskPctOfAccount
          : worstPositionRiskPctOfAccount,
      summary: "Current exposure is acceptable but elevated. New risk should come only from a materially better setup and should not increase the stressed theme.",
    };
  }

  if (!themeCoverageExact) {
    return {
      action: "HOLD RISK",
      reason: "THEME_CLASSIFICATION_INCOMPLETE",
      state: "NORMAL",
      summary: "Material downside remains in unclassified symbols. Theme concentration is incomplete, so capacity is not confirmed.",
    };
  }

  if (
    accountRiskState === "NORMAL"
    && worstThemeRiskState === "NORMAL"
    && worstPositionRiskState === "NORMAL"
    && positionsWithProtectionGaps === 0
    && exact
    && themeCoverageExact
  ) {
    return {
      action: "RISK CAPACITY AVAILABLE",
      reason: "CAPACITY_AVAILABLE",
      state: "NORMAL",
      summary: "The book has room for selective new risk. An add still requires an independently valid setup, entry, invalidation, and acceptable incremental risk.",
    };
  }

  return {
    action: "HOLD RISK",
    reason: "THEME_CLASSIFICATION_INCOMPLETE",
    state: mostSevere([accountRiskState, worstThemeRiskState, worstPositionRiskState]),
    summary: "Current measurable risk does not support a capacity conclusion.",
  };
}

export function calculatePerpPortfolioRisk(
  positions: HyperliquidPosition[],
  accountValue: number | null | undefined,
  accountValues?: Map<string, number>,
): PerpPortfolioRisk {
  const risks = positions.map((position) => calculatePerpPositionRisk(position, accountValues?.get(position.accountId) ?? accountValue));
  const defined = risks.filter((risk) => risk.protection === "FULL" || risk.protection === "PARTIAL");
  const exact = risks.every((risk) => risk.protection === "FULL" && !risk.hasUnavailableStopData && risk.maxPlannedRiskPnl !== null);
  const givebackExact = risks.length === 0 || risks.every((risk) => risk.givebackFromMark !== null);
  const campaignExact = risks.every((risk) => risk.netPnlAtStops !== null);
  const riskDollars = exact ? defined.reduce((total, risk) => total + (risk.riskDollars ?? 0), 0) : null;
  const givebackDollars = givebackExact
    ? risks.reduce((total, risk) => total + (grossGivebackDollars(risk.givebackFromMark) ?? 0), 0)
    : null;
  const lockedProfitDollars = defined.filter((risk) => risk.protection === "FULL" && risk.maxPlannedRiskPnl !== null)
    .reduce((total, risk) => total + Math.max(0, risk.maxPlannedRiskPnl ?? 0), 0);
  const modeledStopBookPnl = exact && campaignExact
    ? risks.reduce((total, risk) => total + (risk.netPnlAtStops ?? 0), 0)
    : null;
  const riskPctOfAccount = riskDollars !== null ? pctOfAccount(riskDollars, accountValue) : null;
  const givebackPctOfAccount = givebackDollars !== null ? pctOfAccount(givebackDollars, accountValue) : null;
  const accountRiskState = classifyAggregatePerpRisk(riskPctOfAccount);

  const positionRows = positions.map((position, index) => {
    const theme = classifyPerpTheme(position.displaySymbol, position.dex);
    const risk = risks[index];
    // Missing size risk is handled by exactness/protection warnings; it is not fabricated as an EXTREME size band.
    const state = risk.riskPctOfAccount === null ? "NORMAL" : classifyPerpPositionPosture(risk.riskPctOfAccount);
    return { position, risk, theme, state };
  });

  let worstPositionRiskState: PerpRiskState = "NORMAL";
  let worstPositionRiskSymbol: string | null = null;
  let worstPositionDex: string | null = null;
  let worstPositionRiskPctOfAccount: number | null = null;
  for (const row of positionRows) {
    if (SEVERITY[row.state] > SEVERITY[worstPositionRiskState]
      || (row.state === worstPositionRiskState && (row.risk.riskPctOfAccount ?? -1) > (worstPositionRiskPctOfAccount ?? -1))) {
      worstPositionRiskState = row.state;
      worstPositionRiskSymbol = row.position.displaySymbol;
      worstPositionDex = row.position.dex;
      worstPositionRiskPctOfAccount = row.risk.riskPctOfAccount;
    }
  }

  const themeBuckets = new Map<RecognizedPerpTheme, {
    drivers: Array<{ symbol: string; riskDollars: number | null }>;
    riskDollars: number;
    riskComplete: boolean;
    givebackDollars: number;
    givebackComplete: boolean;
    positionNotional: number;
  }>();
  const unclassifiedDrivers: Array<{ symbol: string; riskDollars: number | null }> = [];
  let unclassifiedRiskDollars = 0;
  let unclassifiedRiskComplete = true;
  for (const row of positionRows) {
    const notional = validNumber(row.position.positionValue) ? row.position.positionValue : 0;
    const driver = { symbol: row.position.displaySymbol, riskDollars: row.risk.riskDollars };
    const positionGiveback = grossGivebackDollars(row.risk.givebackFromMark);
    if (!isRecognizedPerpTheme(row.theme)) {
      unclassifiedDrivers.push(driver);
      if (row.risk.riskDollars === null) unclassifiedRiskComplete = false;
      else unclassifiedRiskDollars += row.risk.riskDollars;
      continue;
    }
    const bucket = themeBuckets.get(row.theme) ?? {
      drivers: [], riskDollars: 0, riskComplete: true, givebackDollars: 0, givebackComplete: true, positionNotional: 0,
    };
    bucket.drivers.push(driver);
    if (row.risk.riskDollars === null) bucket.riskComplete = false;
    else bucket.riskDollars += row.risk.riskDollars;
    if (positionGiveback === null) bucket.givebackComplete = false;
    else bucket.givebackDollars += positionGiveback;
    bucket.positionNotional += notional;
    themeBuckets.set(row.theme, bucket);
  }

  const themes: PerpThemeConcentration[] = [...themeBuckets.entries()]
    .map(([theme, bucket]) => {
      const riskDollars = bucket.riskComplete ? bucket.riskDollars : null;
      const riskPct = riskDollars === null ? null : pctOfAccount(riskDollars, accountValue);
      const themeGivebackDollars = bucket.givebackComplete ? bucket.givebackDollars : null;
      const themeGivebackPct = themeGivebackDollars === null ? null : pctOfAccount(themeGivebackDollars, accountValue);
      const ranked = rankRiskDrivers(bucket.drivers);
      return {
        theme,
        positionCount: ranked.symbols.length,
        riskDollars,
        riskPctOfAccount: riskPct,
        givebackDollars: themeGivebackDollars,
        givebackPctOfAccount: themeGivebackPct,
        positionNotional: bucket.positionNotional,
        notionalPctOfAccount: pctOfAccount(bucket.positionNotional, accountValue),
        state: classifyThemePerpRisk(riskPct),
        symbols: ranked.symbols,
        topRiskDriver: ranked.topRiskDriver,
        otherSymbols: ranked.otherSymbols,
      };
    })
    .sort((left, right) => {
      const severity = SEVERITY[right.state] - SEVERITY[left.state];
      if (severity !== 0) return severity;
      return (right.riskPctOfAccount ?? 0) - (left.riskPctOfAccount ?? 0);
    });

  let worstThemeRiskState: PerpRiskState = "NORMAL";
  let worstTheme: RecognizedPerpTheme | null = null;
  let worstThemeRiskPctOfAccount: number | null = null;
  for (const theme of themes) {
    if (SEVERITY[theme.state] > SEVERITY[worstThemeRiskState]
      || (theme.state === worstThemeRiskState && (theme.riskPctOfAccount ?? -1) > (worstThemeRiskPctOfAccount ?? -1))) {
      worstThemeRiskState = theme.state;
      worstTheme = theme.theme;
      worstThemeRiskPctOfAccount = theme.riskPctOfAccount;
    }
  }

  const unclassifiedRanked = rankRiskDrivers(unclassifiedDrivers);
  const unclassifiedRiskPctOfAccount = unclassifiedRiskComplete
    ? pctOfAccount(unclassifiedRiskDollars, accountValue) ?? 0
    : null;
  // Material downside in unclassified symbols blocks “theme concentration fully known.”
  const themeCoverageExact = unclassifiedRiskComplete && unclassifiedRiskDollars <= 0;

  const positionsWithProtectionGaps = risks.filter((risk) => risk.protection !== "FULL").length;
  const protectionGap = positionRows.find((row) => row.risk.protection !== "FULL");
  const protectionGapSymbol = protectionGap?.position.displaySymbol ?? null;
  const protectionGapDex = protectionGap?.position.dex ?? null;
  const bookProtection = classifyBookProtection(risks);
  const posture = derivePerpRiskPosture({
    accountRiskState,
    accountRiskPctOfAccount: riskPctOfAccount,
    worstPositionRiskState,
    worstPositionRiskSymbol,
    worstPositionRiskPctOfAccount,
    worstPositionDex,
    worstThemeRiskState,
    worstTheme,
    worstThemeRiskPctOfAccount,
    positionsWithProtectionGaps,
    protectionGapSymbol,
    protectionGapDex,
    exact,
    themeCoverageExact,
    hasProfitableExposure: hasMeaningfulProfitableExposure(positions, risks),
  });

  return {
    riskDollars,
    riskPctOfAccount,
    givebackDollars,
    givebackPctOfAccount,
    givebackExact,
    lockedProfitDollars,
    modeledStopBookPnl,
    exact,
    positionsWithProtectionGaps,
    accountRiskState,
    worstPositionRiskState,
    worstPositionRiskSymbol,
    worstPositionRiskPctOfAccount,
    themes,
    worstThemeRiskState,
    worstTheme,
    worstThemeRiskPctOfAccount,
    themeCoverageExact,
    unclassifiedRiskPctOfAccount,
    unclassifiedSymbols: unclassifiedRanked.symbols,
    unclassifiedTopRiskDriver: unclassifiedRanked.topRiskDriver,
    unclassifiedOtherSymbols: unclassifiedRanked.otherSymbols,
    bookProtection,
    posture,
  };
}

export function formatStopAllocation(risk: PerpPositionRisk, positionSize: number): string {
  if (!risk.stopLegs.length || !(positionSize > 0)) return "—";
  const exposure = risk.simulatedExposure ?? positionSize;
  return risk.stopLegs.map((leg) => {
    const share = (leg.quantity / exposure) * 100;
    const formatted = Number.isInteger(Number(share.toFixed(1))) ? share.toFixed(0) : share.toFixed(1);
    return `${formatPerpPrice(leg.triggerPrice)} × ${formatted}%${leg.positionWide ? " remaining" : ""}`;
  }).join(" · ");
}

export function totalDisplayedNotional(positions: HyperliquidPosition[]): number {
  return positions.reduce((total, position) => total + (validNumber(position.positionValue) ? position.positionValue : 0), 0);
}

export function sortPerpPositions(
  positions: HyperliquidPosition[], risks: Map<string, PerpPositionRisk>, key: PerpSortKey, direction: PerpSortDirection,
): HyperliquidPosition[] {
  const numeric = (value: number | null) => value ?? (direction === "asc" ? Infinity : -Infinity);
  const compare = (left: HyperliquidPosition, right: HyperliquidPosition) => {
    if (key === "theme") return classifyPerpTheme(left.displaySymbol, left.dex).localeCompare(classifyPerpTheme(right.displaySymbol, right.dex));
    if (key === "risk") return numeric(risks.get(left.id)?.maxPlannedRiskPnl ?? null) - numeric(risks.get(right.id)?.maxPlannedRiskPnl ?? null);
    if (key === "pnl") return numeric(left.unrealizedPnl) - numeric(right.unrealizedPnl);
    if (key === "roe") return numeric(left.returnOnEquity) - numeric(right.returnOnEquity);
    return numeric(left.positionValue) - numeric(right.positionValue);
  };
  return positions.slice().sort((left, right) => {
    const value = compare(left, right);
    return value === 0 ? left.displaySymbol.localeCompare(right.displaySymbol) : direction === "asc" ? value : -value;
  });
}
