import type { HyperliquidAccountSnapshot, HyperliquidPosition } from "@/data/hyperliquid";
import type { PerpPositionRisk, PerpTakeProfitPathStep } from "@/engine/perp-risk";
import { usesSharedUnifiedCollateral } from "@/lib/hyperliquid-account-summary";

export const MAKER_FEE = 0.00015;
export const TAKER_FEE = 0.00045;

export function formatPerpPrice(px: number | null | undefined): string {
  if (px == null || !Number.isFinite(px)) return "—";
  const absolute = Math.abs(px);
  const digits = absolute === 0 || absolute >= 1000 ? [2, 2] : absolute >= 1 ? [2, 4] : absolute >= 0.01 ? [4, 4] : [6, 6];
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: digits[0], maximumFractionDigits: digits[1] }).format(px);
}

export function fundingProjection(position: Pick<HyperliquidPosition, "funding" | "positionValue" | "side">) {
  const rate = position.funding;
  if (rate == null || !Number.isFinite(rate)) return { hourlyPct: null, dailyPnl: null, tone: "muted" as const };
  const hourlyPct = rate * 100;
  const notional = position.positionValue;
  const paymentRate = rate * (position.side === "LONG" ? 1 : -1);
  const dailyPnl = notional == null || !Number.isFinite(notional) || notional < 0 ? null : -paymentRate * notional * 24;
  const paymentPct = paymentRate * 100;
  return { hourlyPct, dailyPnl, tone: paymentPct >= 0.01 ? "red" as const : paymentPct >= 0.005 ? "amber" as const : "muted" as const };
}

export function estimatedExitFee(price: number, quantity: number, execution: "MAKER" | "TAKER"): number {
  return price * quantity * (execution === "MAKER" ? MAKER_FEE : TAKER_FEE);
}

export function netStopPath(position: HyperliquidPosition, risk: PerpPositionRisk) {
  let fees = 0;
  const cumulativeFees = risk.stopLegs.map((leg) => {
    const order = position.orders.find((item) => item.id === leg.orderId);
    const isLimit = (order?.orderType ?? "").toLowerCase().includes("limit")
      || (order?.triggerCondition ?? "").toLowerCase().includes("limit");
    fees += estimatedExitFee(leg.triggerPrice, leg.quantity, isLimit ? "MAKER" : "TAKER");
    return fees;
  });
  return { cumulativeFees, floor: risk.maxPlannedRiskPnl === null || risk.netPnlAtStops === null ? null : risk.netPnlAtStops - fees, atStops: risk.maxPlannedRiskPnl === null ? null : risk.maxPlannedRiskPnl - fees };
}

export function netTpCumulativeFees(steps: PerpTakeProfitPathStep[]): number[] {
  let fees = 0;
  return steps.map((step) => { fees += estimatedExitFee(step.price, step.effectiveFillQuantity, step.executionType); return fees; });
}

export type MarginTier = { lowerBound: number; maxLeverage: number };
export function maintenanceForNotional(notional: number, tiers: MarginTier[] | null | undefined): number | null {
  if (!Number.isFinite(notional) || notional < 0 || !tiers?.length || tiers[0].lowerBound !== 0) return null;
  let amount = 0;
  for (let i = 0; i < tiers.length; i++) {
    const tier = tiers[i], next = tiers[i + 1];
    if (!Number.isFinite(tier.lowerBound) || !Number.isFinite(tier.maxLeverage) || tier.maxLeverage <= 0 || tier.lowerBound < 0 || (i > 0 && (tier.lowerBound <= tiers[i - 1].lowerBound || tier.maxLeverage > tiers[i - 1].maxLeverage))) return null;
    if (notional > tier.lowerBound) amount += (Math.min(notional, next?.lowerBound ?? notional) - tier.lowerBound) / (2 * tier.maxLeverage);
  }
  return amount;
}

export function portfolioPerpSummary(snapshot: HyperliquidAccountSnapshot, risks: Map<string, PerpPositionRisk>) {
  let floor: number | null = 0;
  let lockedProfit = 0;
  for (const position of snapshot.positions) {
    const risk = risks.get(position.id);
    const net = risk ? netStopPath(position, risk) : null;
    if (floor !== null) {
      floor = net?.floor != null && Number.isFinite(net.floor) ? floor + net.floor : null;
    }
    if (risk?.protection === "FULL" && net?.atStops != null && Number.isFinite(net.atStops)) {
      lockedProfit += Math.max(0, net.atStops);
    }
  }
  const floorPct = floor !== null && snapshot.overview.accountValue > 0 ? floor / snapshot.overview.accountValue * 100 : null;
  // A single unified account is required: independent collateral pools cannot be summed into one ratio.
  const accounts = snapshot.accountSummaries;
  let currentRatio: number | null = null, postAddsRatio: number | null = null;
  if (accounts?.length === 1 && usesSharedUnifiedCollateral(accounts[0].abstractionMode)
    && snapshot.positions.every((p) => p.accountId === accounts[0].accountId && (p.marginMode === "cross" || p.marginMode === "isolated"))) {
    const isolated = snapshot.positions.filter((p) => p.marginMode === "isolated");
    const isolatedKnown = isolated.every((p) => p.marginUsed !== null && Number.isFinite(p.marginUsed));
    const collateral = accounts[0].usdcBalance - isolated.reduce((sum, p) => sum + (p.marginUsed ?? 0), 0);
    const maintenance = accounts[0].maintenanceMarginUsed;
    const states = snapshot.accountStates.filter((state) => state.accountId === accounts[0].accountId);
    const maintenanceKnown = states.length > 0 && states.every((state) => state.maintenanceMarginUsed !== null && Number.isFinite(state.maintenanceMarginUsed));
    if (isolatedKnown && maintenanceKnown && collateral > 0 && Number.isFinite(maintenance) && maintenance >= 0) {
      currentRatio = maintenance / collateral * 100;
      let increment = 0, supported = true;
      for (const position of snapshot.positions) {
        const adds = position.orders.filter((o) => o.marketId === position.marketId && !o.reduceOnly && !o.isPositionTpsl && !o.isTrigger
          && o.orderType?.toLowerCase() === "limit" && o.side === (position.side === "LONG" ? "BUY" : "SELL"));
        if (!adds.length) continue;
        if (position.marginMode !== "cross" || position.markPrice == null || position.markPrice <= 0 || adds.some((o) => o.size == null || !Number.isFinite(o.size) || o.size <= 0 || o.limitPrice == null || !Number.isFinite(o.limitPrice) || o.limitPrice <= 0)) { supported = false; break; }
        const before = maintenanceForNotional(position.size * position.markPrice, position.maintenanceTiers);
        const after = maintenanceForNotional((position.size + adds.reduce((sum, o) => sum + o.size!, 0)) * position.markPrice, position.maintenanceTiers);
        if (before === null || after === null) { supported = false; break; }
        increment += after - before;
      }
      if (supported) postAddsRatio = (maintenance + increment) / collateral * 100;
    }
  }
  return { floor, floorPct, lockedProfit, currentRatio, postAddsRatio };
}
