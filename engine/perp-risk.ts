import type { HyperliquidOrder, HyperliquidPosition } from "@/data/hyperliquid";

export type PerpTheme = "Crypto" | "Memory" | "Metals" | "AI / Compute" | "Energy" | "Other";
export type PerpRiskState = "NORMAL" | "ELEVATED" | "HIGH" | "CRITICAL";
export type PerpProtection = "FULL" | "PARTIAL" | "UNPROTECTED" | "UNKNOWN";
export type PerpSortKey = "value" | "upnl" | "theme" | "risk";
export type PerpSortDirection = "asc" | "desc";

export const CE_PERP_RISK_POLICY = {
  standard: { normalMaxPctOfAccount: 1, elevatedMaxPctOfAccount: 2, highMaxPctOfAccount: 4 },
  metals: { normalMaxPctOfAccount: 2, elevatedMaxPctOfAccount: 4, highMaxPctOfAccount: 6 },
  aggregate: { normalMaxPctOfAccount: 10, elevatedMaxPctOfAccount: 15, highMaxPctOfAccount: 20 },
  coverage: { unprotectedMaxPct: 0, materiallyIncompleteMaxPct: 50, fullPct: 100 },
} as const;

const THEMES: Record<Exclude<PerpTheme, "Other">, ReadonlySet<string>> = {
  Crypto: new Set(["BTC", "ETH", "SOL", "HYPE", "XRP", "DOGE", "AVAX", "SUI", "LINK", "AAVE", "UNI", "ARB", "OP", "LTC", "BCH"]),
  Memory: new Set(["MU", "SNDK", "WDC", "STX", "SKHYNIX"]),
  Metals: new Set(["GOLD", "XAU", "SILVER", "XAG", "PAXG", "XAUT"]),
  "AI / Compute": new Set(["NVDA", "AMD", "AVGO", "TSM", "ASML", "ARM", "SMCI", "CRWV", "ORCL", "MSFT", "GOOGL", "META"]),
  Energy: new Set(["OIL", "WTI", "CL", "NATGAS", "NG", "XLE", "XOM", "CVX", "COP", "SLB"]),
};

export type PerpPositionRisk = {
  coveragePct: number | null;
  markToStopPnl: number | null;
  riskDollars: number | null;
  riskPctOfAccount: number | null;
  protection: PerpProtection;
  outcome: "DOWNSIDE" | "PROTECTED_PROFIT" | "FLAT" | "UNAVAILABLE";
  hasUnavailableStopData: boolean;
  stopLegs: Array<{ orderId: string; quantity: number; triggerPrice: number; markToStopPnl: number }>;
};

export type PerpPortfolioRisk = {
  riskDollars: number | null;
  riskPctOfAccount: number | null;
  exact: boolean;
  positionsWithProtectionGaps: number;
  state: PerpRiskState;
};

function validNumber(value: number | null | undefined): value is number {
  return value !== null && value !== undefined && Number.isFinite(value);
}

function expectedExitSide(position: HyperliquidPosition): HyperliquidOrder["side"] {
  return position.side === "LONG" ? "SELL" : "BUY";
}

function stopOrders(position: HyperliquidPosition) {
  return position.orders.filter((order) =>
    order.kind === "STOP_LOSS"
    && order.reduceOnly
    && order.side === expectedExitSide(position)
    && order.marketId === position.marketId,
  );
}

export function classifyPerpTheme(symbol: string): PerpTheme {
  const normalized = symbol.toUpperCase().trim().replace(/^.*:/, "");
  return (Object.keys(THEMES) as Array<Exclude<PerpTheme, "Other">>)
    .find((theme) => THEMES[theme].has(normalized)) ?? "Other";
}

export function calculatePerpPositionRisk(position: HyperliquidPosition, accountValue: number | null | undefined): PerpPositionRisk {
  const stops = stopOrders(position);
  if (!stops.length) {
    return {
      coveragePct: 0,
      markToStopPnl: null,
      riskDollars: null,
      riskPctOfAccount: null,
      protection: "UNPROTECTED",
      outcome: "UNAVAILABLE",
      hasUnavailableStopData: false,
      stopLegs: [],
    };
  }
  const hasUnavailableStopData = stops.some((order) => !validNumber(order.size) || order.size <= 0 || !validNumber(order.triggerPrice));
  const canCalculate = validNumber(position.markPrice) && position.size > 0 && !hasUnavailableStopData;

  if (!canCalculate) {
    return {
      coveragePct: null,
      markToStopPnl: null,
      riskDollars: null,
      riskPctOfAccount: null,
      protection: "UNKNOWN",
      outcome: "UNAVAILABLE",
      hasUnavailableStopData,
      stopLegs: [],
    };
  }

  const stopLegs = stops.map((order) => {
    const quantity = order.size!;
    const triggerPrice = order.triggerPrice!;
    const markToStopPnl = (position.side === "LONG" ? triggerPrice - position.markPrice! : position.markPrice! - triggerPrice) * quantity;
    return { orderId: order.id, quantity, triggerPrice, markToStopPnl };
  });
  const coveredQuantity = stopLegs.reduce((total, leg) => total + leg.quantity, 0);
  const coveragePct = Math.min((coveredQuantity / position.size) * 100, CE_PERP_RISK_POLICY.coverage.fullPct);
  const markToStopPnl = stopLegs.reduce((total, leg) => total + leg.markToStopPnl, 0);
  const riskDollars = Math.max(0, -markToStopPnl);
  const riskPctOfAccount = validNumber(accountValue) && accountValue > 0 ? (riskDollars / accountValue) * 100 : null;

  return {
    coveragePct,
    markToStopPnl,
    riskDollars,
    riskPctOfAccount,
    protection: coveragePct >= CE_PERP_RISK_POLICY.coverage.fullPct ? "FULL" : coveragePct > 0 ? "PARTIAL" : "UNPROTECTED",
    outcome: markToStopPnl > 0 ? "PROTECTED_PROFIT" : markToStopPnl < 0 ? "DOWNSIDE" : "FLAT",
    hasUnavailableStopData: false,
    stopLegs,
  };
}

function stateForPct(value: number | null, thresholds: typeof CE_PERP_RISK_POLICY.standard): PerpRiskState {
  if (value === null || !Number.isFinite(value)) return "CRITICAL";
  if (value <= thresholds.normalMaxPctOfAccount) return "NORMAL";
  if (value <= thresholds.elevatedMaxPctOfAccount) return "ELEVATED";
  if (value <= thresholds.highMaxPctOfAccount) return "HIGH";
  return "CRITICAL";
}

const SEVERITY: Record<PerpRiskState, number> = { NORMAL: 0, ELEVATED: 1, HIGH: 2, CRITICAL: 3 };

export function classifyPerpRisk(risk: PerpPositionRisk, theme: PerpTheme): PerpRiskState {
  if (risk.protection === "UNPROTECTED" || risk.protection === "UNKNOWN") return "CRITICAL";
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

export function calculatePerpPortfolioRisk(positions: HyperliquidPosition[], accountValue: number | null | undefined): PerpPortfolioRisk {
  const risks = positions.map((position) => calculatePerpPositionRisk(position, accountValue));
  const exact = risks.every((risk) => !risk.hasUnavailableStopData);
  const definedRisks = risks.filter((risk) => risk.protection === "FULL" || risk.protection === "PARTIAL");
  const riskDollars = exact ? definedRisks.reduce((total, risk) => total + (risk.riskDollars ?? 0), 0) : null;
  const riskPctOfAccount = riskDollars !== null && validNumber(accountValue) && accountValue > 0 ? (riskDollars / accountValue) * 100 : null;
  const positionStates = positions.map((position, index) => classifyPerpRisk(risks[index], classifyPerpTheme(position.displaySymbol)));
  return {
    riskDollars,
    riskPctOfAccount,
    exact,
    positionsWithProtectionGaps: risks.filter((risk) => risk.protection !== "FULL").length,
    state: mostSevere([exact ? classifyAggregatePerpRisk(riskPctOfAccount) : "CRITICAL", ...positionStates]),
  };
}

export function formatStopAllocation(risk: PerpPositionRisk, positionSize: number): string {
  if (!risk.stopLegs.length || !(positionSize > 0)) return "—";
  if (risk.stopLegs.length === 1 && risk.protection === "FULL") return `$${risk.stopLegs[0].triggerPrice.toFixed(2)}`;
  return risk.stopLegs.map((leg) => {
    const share = (leg.quantity / positionSize) * 100;
    const formatted = Number.isInteger(Number(share.toFixed(1))) ? share.toFixed(0) : share.toFixed(1);
    return `$${leg.triggerPrice.toFixed(2)} × ${formatted}%`;
  }).join(" · ");
}

export function totalDisplayedNotional(positions: HyperliquidPosition[]): number {
  return positions.reduce((total, position) => total + (validNumber(position.positionValue) ? position.positionValue : 0), 0);
}

export function sortPerpPositions(
  positions: HyperliquidPosition[],
  risks: Map<string, PerpPositionRisk>,
  key: PerpSortKey,
  direction: PerpSortDirection,
): HyperliquidPosition[] {
  const numeric = (value: number | null) => value ?? (direction === "asc" ? Infinity : -Infinity);
  const compare = (left: HyperliquidPosition, right: HyperliquidPosition) => {
    if (key === "theme") return classifyPerpTheme(left.displaySymbol).localeCompare(classifyPerpTheme(right.displaySymbol));
    if (key === "risk") return numeric(risks.get(left.id)?.riskDollars ?? null) - numeric(risks.get(right.id)?.riskDollars ?? null);
    if (key === "upnl") return numeric(left.unrealizedPnl) - numeric(right.unrealizedPnl);
    return numeric(left.positionValue) - numeric(right.positionValue);
  };
  return positions.slice().sort((left, right) => {
    const value = compare(left, right);
    return value === 0 ? left.displaySymbol.localeCompare(right.displaySymbol) : direction === "asc" ? value : -value;
  });
}
