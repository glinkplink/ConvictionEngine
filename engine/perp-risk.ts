import type { HyperliquidFill, HyperliquidOrder, HyperliquidPosition } from "@/data/hyperliquid";

/** Live-position / book risk policy version. Distinct from trading strategy version `ce-perps-v1`. */
export const CE_PERP_LIVE_RISK_POLICY_VERSION = "ce-perps-live-risk-v1" as const;

export type RecognizedPerpTheme = "Crypto" | "Memory" | "Metals" | "AI / Compute" | "Energy";
export type PerpTheme = RecognizedPerpTheme | "UNCLASSIFIED";
export type PerpRiskState = "NORMAL" | "ELEVATED" | "HIGH" | "CRITICAL";
export type PerpProtection = "FULL" | "PARTIAL" | "UNPROTECTED" | "UNKNOWN";
export type PerpSortKey = "value" | "pnl" | "roe" | "theme" | "risk";
export type PerpSortDirection = "asc" | "desc";

export const CE_PERP_RISK_POLICY = {
  standard: { normalMaxPctOfAccount: 1, elevatedMaxPctOfAccount: 2, highMaxPctOfAccount: 4 },
  metals: { normalMaxPctOfAccount: 2, elevatedMaxPctOfAccount: 4, highMaxPctOfAccount: 6 },
  aggregate: { normalMaxPctOfAccount: 10, elevatedMaxPctOfAccount: 15, highMaxPctOfAccount: 25 },
  theme: { normalMaxPctOfAccount: 5, elevatedMaxPctOfAccount: 8, highMaxPctOfAccount: 12 },
  coverage: { unprotectedMaxPct: 0, materiallyIncompleteMaxPct: 50, fullPct: 100 },
} as const;

/** One deterministic registry; normalized keys make namespaced HIP-3 symbols work unchanged. */
const THEMES: Record<RecognizedPerpTheme, ReadonlySet<string>> = {
  Crypto: new Set(["BTC", "ETH", "SOL", "BNB", "HYPE", "LIT", "JTO", "ENA", "ONDO", "XRP", "DOGE", "AVAX", "SUI", "LINK", "AAVE", "UNI", "ARB", "OP", "LTC", "BCH"]),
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
  expectedStopPnl: number | null;
  netPnlAtStops: number | null;
  givebackFromMark: number | null;
  riskDollars: number | null;
  riskPctOfAccount: number | null;
  protection: PerpProtection;
  outcome: "DOWNSIDE" | "PROTECTED_PROFIT" | "FLAT" | "UNAVAILABLE";
  campaign: CurrentPerpCampaign;
  hasUnavailableStopData: boolean;
  stopLegs: Array<{ orderId: string; quantity: number; triggerPrice: number; expectedPnl: number; givebackFromMark: number; positionWide: boolean }>;
};

export type PerpThemeConcentration = {
  theme: RecognizedPerpTheme;
  positionCount: number;
  riskDollars: number;
  riskPctOfAccount: number | null;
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
  theme?: RecognizedPerpTheme;
  riskPctOfAccount?: number | null;
  summary: string;
};

export type PerpPortfolioRisk = {
  riskDollars: number | null;
  riskPctOfAccount: number | null;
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
  unclassifiedRiskPctOfAccount: number;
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

function sideOf(value: number): HyperliquidPosition["side"] | null {
  return value > 0 ? "LONG" : value < 0 ? "SHORT" : null;
}

/** Proves the active campaign from Hyperliquid's per-fill startPosition transitions. */
export function reconstructCurrentPerpCampaign(position: HyperliquidPosition): CurrentPerpCampaign {
  const fills = position.historicalFills;
  const unavailable = (limitation: string): CurrentPerpCampaign => ({ status: "UNAVAILABLE", realizedPnl: null, fees: null, fillIds: [], limitation });
  if (!fills?.length) return unavailable("No fill history was returned for this open market.");
  const ordered = fills.slice().sort((left, right) => `${left.timestamp ?? ""}:${left.id}`.localeCompare(`${right.timestamp ?? ""}:${right.id}`));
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

function stopOrders(position: HyperliquidPosition) {
  return position.orders.filter((order) =>
    order.kind === "STOP_LOSS" && order.reduceOnly && order.side === expectedExitSide(position) && order.marketId === position.marketId,
  ).sort((left, right) => position.side === "LONG"
    ? (right.triggerPrice ?? -Infinity) - (left.triggerPrice ?? -Infinity)
    : (left.triggerPrice ?? Infinity) - (right.triggerPrice ?? Infinity));
}

export function classifyPerpTheme(symbol: string): PerpTheme {
  const normalized = symbol.toUpperCase().trim().replace(/^.*:/, "").replace(/[^A-Z0-9]/g, "");
  return (Object.keys(THEMES) as RecognizedPerpTheme[])
    .find((theme) => THEMES[theme].has(normalized)) ?? "UNCLASSIFIED";
}

export function isRecognizedPerpTheme(theme: PerpTheme): theme is RecognizedPerpTheme {
  return theme !== "UNCLASSIFIED";
}

export function calculatePerpPositionRisk(position: HyperliquidPosition, accountValue: number | null | undefined): PerpPositionRisk {
  const stops = stopOrders(position);
  const campaign = reconstructCurrentPerpCampaign(position);
  if (!stops.length) {
    return {
      coveragePct: 0, expectedStopPnl: null, netPnlAtStops: null, givebackFromMark: null, riskDollars: null,
      riskPctOfAccount: null, protection: "UNPROTECTED", outcome: "UNAVAILABLE", campaign,
      hasUnavailableStopData: false, stopLegs: [],
    };
  }
  const hasUnavailableStopData = stops.some((order) => !validNumber(order.triggerPrice)
    || (!order.isPositionTpsl && (!validNumber(order.size) || order.size <= 0)));
  const canCalculate = validNumber(position.markPrice) && validNumber(position.entryPrice) && position.size > 0 && !hasUnavailableStopData;
  if (!canCalculate) {
    return {
      coveragePct: null, expectedStopPnl: null, netPnlAtStops: null, givebackFromMark: null, riskDollars: null,
      riskPctOfAccount: null, protection: "UNKNOWN", outcome: "UNAVAILABLE", campaign,
      hasUnavailableStopData, stopLegs: [],
    };
  }

  let remaining = position.size;
  const direction = position.side === "LONG" ? 1 : -1;
  const stopLegs: PerpPositionRisk["stopLegs"] = [];
  for (const order of stops) {
    if (remaining <= 0) break;
    const quantity = order.isPositionTpsl ? remaining : Math.min(order.size!, remaining);
    if (quantity <= 0) continue;
    const triggerPrice = order.triggerPrice!;
    stopLegs.push({
      orderId: order.id, quantity, triggerPrice, positionWide: order.isPositionTpsl,
      expectedPnl: direction * (triggerPrice - position.entryPrice!) * quantity,
      givebackFromMark: direction * (triggerPrice - position.markPrice!) * quantity,
    });
    remaining -= quantity;
  }
  const coveredQuantity = position.size - remaining;
  const coveragePct = Math.min((coveredQuantity / position.size) * 100, CE_PERP_RISK_POLICY.coverage.fullPct);
  const protection: PerpProtection = coveragePct >= CE_PERP_RISK_POLICY.coverage.fullPct ? "FULL" : coveragePct > 0 ? "PARTIAL" : "UNPROTECTED";
  const expectedStopPnl = stopLegs.reduce((total, leg) => total + leg.expectedPnl, 0);
  const givebackFromMark = stopLegs.reduce((total, leg) => total + leg.givebackFromMark, 0);
  // Gross of fees and funding: future stop fees and funding through trigger time are unknowable.
  const netPnlAtStops = campaign.realizedPnl === null ? null : campaign.realizedPnl + expectedStopPnl;
  const riskDollars = netPnlAtStops === null ? null : Math.max(0, -netPnlAtStops);
  const riskPctOfAccount = riskDollars === 0 ? 0
    : riskDollars !== null && validNumber(accountValue) && accountValue > 0 ? (riskDollars / accountValue) * 100 : null;
  return {
    coveragePct, expectedStopPnl, netPnlAtStops, givebackFromMark, riskDollars, riskPctOfAccount, protection,
    outcome: netPnlAtStops === null ? "UNAVAILABLE" : netPnlAtStops > 0 ? "PROTECTED_PROFIT" : netPnlAtStops < 0 ? "DOWNSIDE" : "FLAT",
    campaign, hasUnavailableStopData: false, stopLegs,
  };
}

function stateForPct(value: number | null, thresholds: { normalMaxPctOfAccount: number; elevatedMaxPctOfAccount: number; highMaxPctOfAccount: number }): PerpRiskState {
  if (value === null || !Number.isFinite(value)) return "CRITICAL";
  if (value <= thresholds.normalMaxPctOfAccount) return "NORMAL";
  if (value <= thresholds.elevatedMaxPctOfAccount) return "ELEVATED";
  if (value <= thresholds.highMaxPctOfAccount) return "HIGH";
  return "CRITICAL";
}

const SEVERITY: Record<PerpRiskState, number> = { NORMAL: 0, ELEVATED: 1, HIGH: 2, CRITICAL: 3 };

export function classifyPerpRisk(risk: PerpPositionRisk, theme: PerpTheme): PerpRiskState {
  if (risk.protection === "UNPROTECTED" || risk.protection === "UNKNOWN" || risk.netPnlAtStops === null) return "CRITICAL";
  const coverageState = risk.coveragePct! < CE_PERP_RISK_POLICY.coverage.materiallyIncompleteMaxPct ? "HIGH"
    : risk.coveragePct! < CE_PERP_RISK_POLICY.coverage.fullPct ? "ELEVATED" : "NORMAL";
  const thresholdState = stateForPct(risk.riskPctOfAccount, theme === "Metals" ? CE_PERP_RISK_POLICY.metals : CE_PERP_RISK_POLICY.standard);
  return SEVERITY[coverageState] > SEVERITY[thresholdState] ? coverageState : thresholdState;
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

function hasMeaningfulProfitableExposure(
  positions: HyperliquidPosition[],
  risks: PerpPositionRisk[],
  modeledStopBookPnl: number | null,
): boolean {
  if (modeledStopBookPnl !== null && modeledStopBookPnl > 0) return true;
  if (positions.some((position) => validNumber(position.unrealizedPnl) && position.unrealizedPnl > 0)) return true;
  return risks.some((risk) => risk.netPnlAtStops !== null && risk.netPnlAtStops > 0);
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
  exact: boolean;
  themeCoverageExact: boolean;
  hasProfitableExposure: boolean;
}): PerpRiskPosture {
  const {
    accountRiskState, accountRiskPctOfAccount, worstPositionRiskState, worstPositionRiskSymbol,
    worstPositionRiskPctOfAccount, worstThemeRiskState, worstTheme, worstThemeRiskPctOfAccount,
    positionsWithProtectionGaps, exact, themeCoverageExact, hasProfitableExposure,
  } = input;

  if (positionsWithProtectionGaps > 0 || !exact) {
    return {
      action: "PROTECT NOW",
      reason: "PROTECTION_GAP",
      state: "CRITICAL",
      symbol: worstPositionRiskSymbol ?? undefined,
      summary: worstPositionRiskSymbol
        ? `${worstPositionRiskSymbol} has incomplete stop coverage or unavailable stop data. Define protection before adding risk.`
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
  const exact = risks.every((risk) => (risk.protection === "FULL" || risk.protection === "PARTIAL")
    && !risk.hasUnavailableStopData && risk.netPnlAtStops !== null);
  const fullyCoveredExact = risks.every((risk) => risk.protection === "FULL" && !risk.hasUnavailableStopData && risk.netPnlAtStops !== null);
  const riskDollars = exact ? defined.reduce((total, risk) => total + Math.max(0, -(risk.netPnlAtStops ?? 0)), 0) : null;
  const lockedProfitDollars = defined.filter((risk) => risk.protection === "FULL" && risk.netPnlAtStops !== null)
    .reduce((total, risk) => total + Math.max(0, risk.netPnlAtStops ?? 0), 0);
  const modeledStopBookPnl = fullyCoveredExact
    ? risks.reduce((total, risk) => total + (risk.netPnlAtStops ?? 0), 0)
    : null;
  const riskPctOfAccount = riskDollars !== null ? pctOfAccount(riskDollars, accountValue) : null;
  const accountRiskState = classifyAggregatePerpRisk(riskPctOfAccount);

  const positionRows = positions.map((position, index) => {
    const theme = classifyPerpTheme(position.displaySymbol);
    const risk = risks[index];
    const state = classifyPerpRisk(risk, theme);
    return { position, risk, theme, state };
  });

  let worstPositionRiskState: PerpRiskState = "NORMAL";
  let worstPositionRiskSymbol: string | null = null;
  let worstPositionRiskPctOfAccount: number | null = null;
  for (const row of positionRows) {
    if (SEVERITY[row.state] > SEVERITY[worstPositionRiskState]
      || (row.state === worstPositionRiskState && (row.risk.riskPctOfAccount ?? -1) > (worstPositionRiskPctOfAccount ?? -1))) {
      worstPositionRiskState = row.state;
      worstPositionRiskSymbol = row.position.displaySymbol;
      worstPositionRiskPctOfAccount = row.risk.riskPctOfAccount;
    }
  }

  const themeBuckets = new Map<RecognizedPerpTheme, {
    drivers: Array<{ symbol: string; riskDollars: number | null }>;
    riskDollars: number;
    positionNotional: number;
  }>();
  const unclassifiedDrivers: Array<{ symbol: string; riskDollars: number | null }> = [];
  let unclassifiedRiskDollars = 0;
  for (const row of positionRows) {
    const notional = validNumber(row.position.positionValue) ? row.position.positionValue : 0;
    const downside = row.risk.riskDollars ?? 0;
    const driver = { symbol: row.position.displaySymbol, riskDollars: row.risk.riskDollars };
    if (!isRecognizedPerpTheme(row.theme)) {
      unclassifiedDrivers.push(driver);
      unclassifiedRiskDollars += downside;
      continue;
    }
    const bucket = themeBuckets.get(row.theme) ?? { drivers: [], riskDollars: 0, positionNotional: 0 };
    bucket.drivers.push(driver);
    bucket.riskDollars += downside;
    bucket.positionNotional += notional;
    themeBuckets.set(row.theme, bucket);
  }

  const themes: PerpThemeConcentration[] = [...themeBuckets.entries()]
    .map(([theme, bucket]) => {
      const riskPct = pctOfAccount(bucket.riskDollars, accountValue);
      const ranked = rankRiskDrivers(bucket.drivers);
      return {
        theme,
        positionCount: ranked.symbols.length,
        riskDollars: bucket.riskDollars,
        riskPctOfAccount: riskPct,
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
  const unclassifiedRiskPctOfAccount = pctOfAccount(unclassifiedRiskDollars, accountValue) ?? 0;
  // Material downside in unclassified symbols blocks “theme concentration fully known.”
  const themeCoverageExact = unclassifiedRiskDollars <= 0;

  const positionsWithProtectionGaps = risks.filter((risk) => risk.protection !== "FULL").length;
  const bookProtection = classifyBookProtection(risks);
  const posture = derivePerpRiskPosture({
    accountRiskState,
    accountRiskPctOfAccount: riskPctOfAccount,
    worstPositionRiskState,
    worstPositionRiskSymbol,
    worstPositionRiskPctOfAccount,
    worstThemeRiskState,
    worstTheme,
    worstThemeRiskPctOfAccount,
    positionsWithProtectionGaps,
    exact,
    themeCoverageExact,
    hasProfitableExposure: hasMeaningfulProfitableExposure(positions, risks, modeledStopBookPnl),
  });

  return {
    riskDollars,
    riskPctOfAccount,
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
  return risk.stopLegs.map((leg) => {
    const share = (leg.quantity / positionSize) * 100;
    const formatted = Number.isInteger(Number(share.toFixed(1))) ? share.toFixed(0) : share.toFixed(1);
    return `$${leg.triggerPrice.toFixed(2)} × ${formatted}%${leg.positionWide ? " remaining" : ""}`;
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
    if (key === "theme") return classifyPerpTheme(left.displaySymbol).localeCompare(classifyPerpTheme(right.displaySymbol));
    if (key === "risk") return numeric(risks.get(left.id)?.riskDollars ?? null) - numeric(risks.get(right.id)?.riskDollars ?? null);
    if (key === "pnl") return numeric(left.unrealizedPnl) - numeric(right.unrealizedPnl);
    if (key === "roe") return numeric(left.returnOnEquity) - numeric(right.returnOnEquity);
    return numeric(left.positionValue) - numeric(right.positionValue);
  };
  return positions.slice().sort((left, right) => {
    const value = compare(left, right);
    return value === 0 ? left.displaySymbol.localeCompare(right.displaySymbol) : direction === "asc" ? value : -value;
  });
}
