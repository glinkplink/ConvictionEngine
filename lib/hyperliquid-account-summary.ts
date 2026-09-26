import type { HyperliquidAbstractionMode, HyperliquidAccountSummary } from "@/data/hyperliquid";

export const USDC_AVAILABLE_AFTER_MAINTENANCE_SOURCE = "spotClearinghouseState.tokenToAvailableAfterMaintenance.USDC";

const SHARED_COLLATERAL_MODES = new Set<HyperliquidAbstractionMode>(["unifiedAccount", "portfolioMargin"]);

export function normalizeAbstractionMode(value: unknown): HyperliquidAbstractionMode {
  if (value === "unifiedAccount" || value === "portfolioMargin" || value === "disabled" || value === "default" || value === "dexAbstraction") return value;
  return "disabled";
}

export function usesSharedUnifiedCollateral(mode: HyperliquidAbstractionMode): boolean {
  return SHARED_COLLATERAL_MODES.has(mode);
}

function finiteNumber(value: unknown): number | null {
  if (typeof value !== "number" && typeof value !== "string") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Hyperliquid Unified Account Available Balance.
 *
 * Source: `spotClearinghouseState.tokenToAvailableAfterMaintenance` for USDC (token 0).
 * Identity: USDC total − Σ crossMaintenanceMarginUsed across USDC-collateral perp DEXes − isolated margin.
 * This is not `clearinghouseState.withdrawable` and not USDC `total - hold`.
 */
export function parseUsdcAvailableAfterMaintenance(spotState: unknown): number | null {
  if (!spotState || typeof spotState !== "object" || Array.isArray(spotState)) return null;
  const entries = (spotState as { tokenToAvailableAfterMaintenance?: unknown }).tokenToAvailableAfterMaintenance;
  if (!Array.isArray(entries)) return null;
  for (const entry of entries) {
    if (!Array.isArray(entry) || entry.length < 2) continue;
    if (entry[0] !== 0 && entry[0] !== "0" && entry[0] !== "USDC") continue;
    return finiteNumber(entry[1]);
  }
  return null;
}

/** HYPE in the staking account: delegated, undelegated, and in-flight withdrawals to spot. */
export function parseStakingHype(delegatorSummary: unknown): number {
  if (!delegatorSummary || typeof delegatorSummary !== "object" || Array.isArray(delegatorSummary)) return 0;
  const summary = delegatorSummary as { delegated?: unknown; undelegated?: unknown; totalPendingWithdrawal?: unknown };
  return (finiteNumber(summary.delegated) ?? 0)
    + (finiteNumber(summary.undelegated) ?? 0)
    + (finiteNumber(summary.totalPendingWithdrawal) ?? 0);
}

export function parseLatestDayAccountValue(portfolio: unknown): number | null {
  if (!Array.isArray(portfolio)) return null;
  const entry = portfolio.find((item) => Array.isArray(item) && item[0] === "day");
  if (!entry || !Array.isArray(entry) || entry.length < 2 || !entry[1] || typeof entry[1] !== "object" || Array.isArray(entry[1])) return null;
  const history = (entry[1] as { accountValueHistory?: unknown }).accountValueHistory;
  if (!Array.isArray(history) || history.length === 0) return null;
  const last = history.at(-1);
  return Array.isArray(last) ? finiteNumber(last[1]) : null;
}

export function resolveHyperliquidAccountSummary({
  accountId,
  abstractionMode,
  dayAccountValue,
  stakingHype,
  hypeMark,
  usdcTotal,
  availableAfterMaintenance,
  nativeAccountValue,
  nativeWithdrawable,
  totalNotional,
  totalMarginUsed,
  maintenanceMarginUsed,
  openPositions,
}: {
  accountId: string;
  abstractionMode: HyperliquidAbstractionMode;
  dayAccountValue: number | null;
  stakingHype: number;
  hypeMark: number | null;
  usdcTotal: number;
  availableAfterMaintenance: number | null;
  nativeAccountValue: number;
  nativeWithdrawable: number;
  totalNotional: number;
  totalMarginUsed: number;
  maintenanceMarginUsed: number;
  openPositions: number;
}): HyperliquidAccountSummary {
  if (usesSharedUnifiedCollateral(abstractionMode)) {
    if (dayAccountValue === null) throw new Error("Shared-collateral Account Value requires current portfolio-day history.");
    const stakingHypeUsd = stakingHype > 0 && hypeMark !== null ? stakingHype * hypeMark : 0;
    const availableBalance = availableAfterMaintenance ?? (usdcTotal === 0 ? 0 : null);
    return {
      accountId,
      abstractionMode,
      // Unified portfolio day equity minus staking-account HYPE only. Spot HYPE stays included
      // so Account Value tracks Hyperliquid Portfolio Value for the tradable spot balance.
      // Includes unrealized perp P/L. Do not sum per-DEX marginSummary.accountValue.
      accountValue: dayAccountValue - stakingHypeUsd,
      usdcBalance: usdcTotal,
      availableBalance,
      availableBalanceSource: availableAfterMaintenance === null && usdcTotal !== 0 ? null : USDC_AVAILABLE_AFTER_MAINTENANCE_SOURCE,
      totalNotional,
      totalMarginUsed,
      maintenanceMarginUsed,
      withdrawable: nativeWithdrawable,
      openPositions,
    };
  }
  return {
    accountId,
    abstractionMode,
    accountValue: nativeAccountValue,
    usdcBalance: usdcTotal,
    availableBalance: nativeWithdrawable,
    availableBalanceSource: "clearinghouseState.withdrawable",
    totalNotional,
    totalMarginUsed,
    maintenanceMarginUsed,
    withdrawable: nativeWithdrawable,
    openPositions,
  };
}
