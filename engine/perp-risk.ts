import type { HyperliquidFill, HyperliquidOrder, HyperliquidPosition } from "@/data/hyperliquid";

export type PerpTheme = "Crypto" | "Memory" | "Metals" | "AI / Compute" | "Energy" | "Other";
export type PerpRiskState = "NORMAL" | "ELEVATED" | "HIGH" | "CRITICAL";
export type PerpProtection = "FULL" | "PARTIAL" | "UNPROTECTED" | "UNKNOWN";
export type PerpSortKey = "value" | "pnl" | "roe" | "theme" | "risk";
export type PerpSortDirection = "asc" | "desc";

export const CE_PERP_RISK_POLICY = {
  standard: { normalMaxPctOfAccount: 1, elevatedMaxPctOfAccount: 2, highMaxPctOfAccount: 4 },
  metals: { normalMaxPctOfAccount: 2, elevatedMaxPctOfAccount: 4, highMaxPctOfAccount: 6 },
  aggregate: { normalMaxPctOfAccount: 10, elevatedMaxPctOfAccount: 15, highMaxPctOfAccount: 20 },
  coverage: { unprotectedMaxPct: 0, materiallyIncompleteMaxPct: 50, fullPct: 100 },
} as const;

/** One deterministic registry; normalized keys make namespaced HIP-3 symbols work unchanged. */
const THEMES: Record<Exclude<PerpTheme, "Other">, ReadonlySet<string>> = {
  Crypto: new Set(["BTC", "ETH", "SOL", "BNB", "HYPE", "LIT", "JTO", "ENA", "XRP", "DOGE", "AVAX", "SUI", "LINK", "AAVE", "UNI", "ARB", "OP", "LTC", "BCH"]),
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

export type PerpPortfolioRisk = {
  riskDollars: number | null;
  riskPctOfAccount: number | null;
  lockedProfitDollars: number | null;
  exact: boolean;
  positionsWithProtectionGaps: number;
  state: PerpRiskState;
};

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
  return (Object.keys(THEMES) as Array<Exclude<PerpTheme, "Other">>)
    .find((theme) => THEMES[theme].has(normalized)) ?? "Other";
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

function mostSevere(states: PerpRiskState[]): PerpRiskState {
  return states.reduce((worst, state) => SEVERITY[state] > SEVERITY[worst] ? state : worst, "NORMAL");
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
  const riskDollars = exact ? defined.reduce((total, risk) => total + Math.max(0, -(risk.netPnlAtStops ?? 0)), 0) : null;
  const lockedProfitDollars = defined.filter((risk) => risk.protection === "FULL" && risk.netPnlAtStops !== null)
    .reduce((total, risk) => total + Math.max(0, risk.netPnlAtStops ?? 0), 0);
  const riskPctOfAccount = riskDollars !== null && validNumber(accountValue) && accountValue > 0 ? (riskDollars / accountValue) * 100 : null;
  const positionStates = positions.map((position, index) => classifyPerpRisk(risks[index], classifyPerpTheme(position.displaySymbol)));
  return {
    riskDollars, riskPctOfAccount, lockedProfitDollars, exact,
    positionsWithProtectionGaps: risks.filter((risk) => risk.protection !== "FULL").length,
    state: mostSevere([exact ? classifyAggregatePerpRisk(riskPctOfAccount) : "CRITICAL", ...positionStates]),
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
