import type { HyperliquidAbstractionMode, HyperliquidAccountSnapshot } from "@/data/hyperliquid";
import { USDC_AVAILABLE_AFTER_MAINTENANCE_SOURCE, usesSharedUnifiedCollateral } from "@/lib/hyperliquid-account-summary";
import type { PerpRiskState } from "@/engine/perp-risk";

export const CE_PERP_COLLATERAL_STRESS_POLICY = {
  normalMaxUar: 0.50,
  elevatedMaxUar: 2 / 3,
  highMaxUar: 0.80,
} as const;

export type PerpCollateralTokenInput = {
  token: string;
  spotTotal: number;
  isolatedMarginUsed: number;
  crossMaintenanceMarginUsed: number;
};

export type PerpCollateralStressInput = {
  abstractionMode: HyperliquidAbstractionMode | null;
  collateralTokens: PerpCollateralTokenInput[];
  availableAfterMaintenance: number | null;
};

export type PerpCollateralTokenBreakdown = {
  token: string;
  availableCollateral: number;
  tokenUar: number;
};

export type PerpCollateralStress = {
  supported: boolean;
  unsupportedReason: string | null;
  unifiedAccountRatio: number | null;
  maintenanceCoverage: number | null;
  maintenanceCoverageLabel: string;
  collateralStressState: PerpRiskState | null;
  availableAfterMaintenance: number | null;
  bindingCollateralToken: string | null;
  bindingCollateralUar: number | null;
  tokenBreakdown: PerpCollateralTokenBreakdown[];
};

function classifyCollateralStressState(uar: number): PerpRiskState | null {
  if (!Number.isFinite(uar)) return null;
  if (uar <= CE_PERP_COLLATERAL_STRESS_POLICY.normalMaxUar) return "NORMAL";
  if (uar <= CE_PERP_COLLATERAL_STRESS_POLICY.elevatedMaxUar) return "ELEVATED";
  if (uar <= CE_PERP_COLLATERAL_STRESS_POLICY.highMaxUar) return "HIGH";
  return "CRITICAL";
}

function formatMaintenanceCoverage(coverage: number | null): string {
  if (coverage === null) return "No maintenance requirement";
  return `${coverage.toFixed(2)}×`;
}

function computeTokenBreakdown(token: PerpCollateralTokenInput): PerpCollateralTokenBreakdown | null {
  const availableCollateral = token.spotTotal - token.isolatedMarginUsed;
  if (!Number.isFinite(availableCollateral) || availableCollateral <= 0) return null;
  if (!Number.isFinite(token.crossMaintenanceMarginUsed)) return null;
  const tokenUar = token.crossMaintenanceMarginUsed <= 0 ? 0 : token.crossMaintenanceMarginUsed / availableCollateral;
  if (!Number.isFinite(tokenUar)) return null;
  return { token: token.token, availableCollateral, tokenUar };
}

export function calculatePerpCollateralStress(input: PerpCollateralStressInput): PerpCollateralStress {
  const unsupported = !usesSharedUnifiedCollateral(input.abstractionMode ?? "disabled");
  if (unsupported) {
    return {
      supported: false,
      unsupportedReason: "Collateral stress uses Hyperliquid Unified Account Ratio semantics and is unavailable for this account mode.",
      unifiedAccountRatio: null,
      maintenanceCoverage: null,
      maintenanceCoverageLabel: "unavailable",
      collateralStressState: null,
      availableAfterMaintenance: null,
      bindingCollateralToken: null,
      bindingCollateralUar: null,
      tokenBreakdown: [],
    };
  }

  const tokenBreakdown = input.collateralTokens
    .map(computeTokenBreakdown)
    .filter((entry): entry is PerpCollateralTokenBreakdown => entry !== null);

  if (tokenBreakdown.length === 0) {
    return {
      supported: true,
      unsupportedReason: null,
      unifiedAccountRatio: null,
      maintenanceCoverage: null,
      maintenanceCoverageLabel: "unavailable",
      collateralStressState: null,
      availableAfterMaintenance: input.availableAfterMaintenance,
      bindingCollateralToken: null,
      bindingCollateralUar: null,
      tokenBreakdown: [],
    };
  }

  const binding = tokenBreakdown.reduce((worst, current) => (current.tokenUar > worst.tokenUar ? current : worst));
  const bindingToken = input.collateralTokens.find((token) => token.token === binding.token);
  const unifiedAccountRatio = binding.tokenUar;
  const totalMaintenance = bindingToken?.crossMaintenanceMarginUsed ?? 0;
  const maintenanceCoverage = totalMaintenance <= 0 ? null : binding.availableCollateral / totalMaintenance;
  const collateralStressState = classifyCollateralStressState(unifiedAccountRatio);

  return {
    supported: true,
    unsupportedReason: null,
    unifiedAccountRatio,
    maintenanceCoverage,
    maintenanceCoverageLabel: formatMaintenanceCoverage(maintenanceCoverage),
    collateralStressState,
    availableAfterMaintenance: input.availableAfterMaintenance,
    bindingCollateralToken: binding.token,
    bindingCollateralUar: binding.tokenUar,
    tokenBreakdown,
  };
}

function sumIsolatedMarginUsed(snapshot: HyperliquidAccountSnapshot): number {
  return snapshot.positions.reduce((total, position) => {
    if (position.marginMode !== "isolated") return total;
    return total + (position.marginUsed ?? 0);
  }, 0);
}

/**
 * Snapshot adapter for collateral stress. USDC-only until non-USDC spot balances
 * are normalized in hyperliquid-client.ts.
 *
 * crossMaintenanceMarginUsed is aggregated across all perp DEXes sharing unified collateral.
 * Resting-order collateral beyond maintenance is not modeled; USDC total - hold may reflect
 * additional encumbrance that must not be classified as collateral stress here.
 */
export function buildPerpCollateralStressFromSnapshot(snapshot: HyperliquidAccountSnapshot): PerpCollateralStress {
  const { overview } = snapshot;
  const availableAfterMaintenance = overview.availableBalanceSource === USDC_AVAILABLE_AFTER_MAINTENANCE_SOURCE
    ? overview.availableBalance
    : null;

  return calculatePerpCollateralStress({
    abstractionMode: overview.abstractionMode,
    collateralTokens: [{
      token: "USDC",
      spotTotal: overview.usdcBalance,
      isolatedMarginUsed: sumIsolatedMarginUsed(snapshot),
      crossMaintenanceMarginUsed: overview.maintenanceMarginUsed,
    }],
    availableAfterMaintenance,
  });
}

export function formatUnifiedAccountRatioPct(uar: number | null): string {
  if (uar === null || !Number.isFinite(uar)) return "unavailable";
  return `${(uar * 100).toFixed(1)}% UAR`;
}
