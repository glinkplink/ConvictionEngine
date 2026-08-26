import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import type { HyperliquidAccountSnapshot } from "../data/hyperliquid.ts";
import {
  calculatePerpCollateralStress,
  formatUnifiedAccountRatioPct,
  type PerpCollateralStressInput,
} from "../engine/perp-collateral-stress.ts";

function unifiedInput(overrides: Partial<PerpCollateralStressInput> = {}): PerpCollateralStressInput {
  return {
    abstractionMode: "unifiedAccount",
    collateralTokens: [{
      token: "USDC",
      spotTotal: 200,
      isolatedMarginUsed: 0,
      crossMaintenanceMarginUsed: 50,
    }],
    availableAfterMaintenance: 150,
    ...overrides,
  };
}

test("UAR basic: 25% UAR, 4× coverage, NORMAL", () => {
  const result = calculatePerpCollateralStress(unifiedInput());
  assert.equal(result.supported, true);
  assert.ok(result.unifiedAccountRatio !== null && Math.abs(result.unifiedAccountRatio - 0.25) < 1e-9);
  assert.ok(result.maintenanceCoverage !== null && Math.abs(result.maintenanceCoverage - 4) < 1e-9);
  assert.equal(result.maintenanceCoverageLabel, "4.00×");
  assert.equal(result.collateralStressState, "NORMAL");
  assert.equal(formatUnifiedAccountRatioPct(result.unifiedAccountRatio), "25.0% UAR");
});

test("threshold boundary 50%: exactly NORMAL, just above ELEVATED", () => {
  const normal = calculatePerpCollateralStress(unifiedInput({
    collateralTokens: [{ token: "USDC", spotTotal: 100, isolatedMarginUsed: 0, crossMaintenanceMarginUsed: 50 }],
  }));
  const elevated = calculatePerpCollateralStress(unifiedInput({
    collateralTokens: [{ token: "USDC", spotTotal: 100, isolatedMarginUsed: 0, crossMaintenanceMarginUsed: 50.0001 }],
  }));
  assert.equal(normal.collateralStressState, "NORMAL");
  assert.equal(elevated.collateralStressState, "ELEVATED");
});

test("threshold boundary 66.7%: exactly ELEVATED, just above HIGH", () => {
  const elevated = calculatePerpCollateralStress(unifiedInput({
    collateralTokens: [{ token: "USDC", spotTotal: 300, isolatedMarginUsed: 0, crossMaintenanceMarginUsed: 200 }],
  }));
  const high = calculatePerpCollateralStress(unifiedInput({
    collateralTokens: [{ token: "USDC", spotTotal: 300, isolatedMarginUsed: 0, crossMaintenanceMarginUsed: 200.0001 }],
  }));
  assert.equal(elevated.collateralStressState, "ELEVATED");
  assert.equal(high.collateralStressState, "HIGH");
});

test("threshold boundary 80%: exactly HIGH, just above CRITICAL", () => {
  const high = calculatePerpCollateralStress(unifiedInput({
    collateralTokens: [{ token: "USDC", spotTotal: 100, isolatedMarginUsed: 0, crossMaintenanceMarginUsed: 80 }],
  }));
  const critical = calculatePerpCollateralStress(unifiedInput({
    collateralTokens: [{ token: "USDC", spotTotal: 100, isolatedMarginUsed: 0, crossMaintenanceMarginUsed: 80.0001 }],
  }));
  assert.equal(high.collateralStressState, "HIGH");
  assert.equal(critical.collateralStressState, "CRITICAL");
});

test("zero maintenance: UAR 0, NORMAL, clean coverage label", () => {
  const result = calculatePerpCollateralStress(unifiedInput({
    collateralTokens: [{ token: "USDC", spotTotal: 200, isolatedMarginUsed: 0, crossMaintenanceMarginUsed: 0 }],
  }));
  assert.equal(result.unifiedAccountRatio, 0);
  assert.equal(result.collateralStressState, "NORMAL");
  assert.equal(result.maintenanceCoverage, null);
  assert.equal(result.maintenanceCoverageLabel, "No maintenance requirement");
});

test("isolated margin reduces available collateral before UAR", () => {
  const result = calculatePerpCollateralStress(unifiedInput({
    collateralTokens: [{ token: "USDC", spotTotal: 200, isolatedMarginUsed: 40, crossMaintenanceMarginUsed: 50 }],
  }));
  const breakdown = result.tokenBreakdown.find((entry) => entry.token === "USDC");
  assert.ok(breakdown);
  assert.equal(breakdown.availableCollateral, 160);
  assert.ok(result.unifiedAccountRatio !== null && Math.abs(result.unifiedAccountRatio - 0.3125) < 1e-9);
});

test("multi-token account UAR selects maximum token ratio", () => {
  const result = calculatePerpCollateralStress(unifiedInput({
    collateralTokens: [
      { token: "USDC", spotTotal: 100, isolatedMarginUsed: 0, crossMaintenanceMarginUsed: 30 },
      { token: "OTHER", spotTotal: 100, isolatedMarginUsed: 0, crossMaintenanceMarginUsed: 50 },
    ],
  }));
  assert.equal(result.bindingCollateralToken, "OTHER");
  assert.ok(result.unifiedAccountRatio !== null && Math.abs(result.unifiedAccountRatio - 0.5) < 1e-9);
  assert.equal(result.collateralStressState, "NORMAL");
});

test("current-wallet reconciliation approximates 30.1% UAR and 3.33× coverage", () => {
  const result = calculatePerpCollateralStress(unifiedInput({
    collateralTokens: [{ token: "USDC", spotTotal: 171.144, isolatedMarginUsed: 0, crossMaintenanceMarginUsed: 51.467 }],
  }));
  assert.ok(result.unifiedAccountRatio !== null && Math.abs(result.unifiedAccountRatio - 0.301) < 0.002);
  assert.ok(result.maintenanceCoverage !== null && Math.abs(result.maintenanceCoverage - 3.33) < 0.02);
  assert.equal(result.collateralStressState, "NORMAL");
});

test("wrong denominator regression: UAR is not maintenance / accountValue", () => {
  const result = calculatePerpCollateralStress(unifiedInput());
  const accountValue = 1_000;
  const wrongDenominator = 50 / accountValue;
  assert.ok(result.unifiedAccountRatio !== null);
  assert.notEqual(result.unifiedAccountRatio, wrongDenominator);
  assert.ok(Math.abs(result.unifiedAccountRatio - 0.25) < 1e-9);
  assert.ok(Math.abs(wrongDenominator - 0.05) < 1e-9);
});

test("unsupported account modes return supported false", () => {
  for (const mode of ["disabled", "default", "dexAbstraction"] as const) {
    const result = calculatePerpCollateralStress(unifiedInput({ abstractionMode: mode }));
    assert.equal(result.supported, false, mode);
    assert.equal(result.unifiedAccountRatio, null, mode);
    assert.match(result.unsupportedReason ?? "", /Unified Account Ratio/);
  }
});

test("zero available collateral leaves UAR unclassified rather than using account value", () => {
  const result = calculatePerpCollateralStress(unifiedInput({
    collateralTokens: [{ token: "USDC", spotTotal: 40, isolatedMarginUsed: 40, crossMaintenanceMarginUsed: 50 }],
  }));
  assert.equal(result.supported, true);
  assert.equal(result.unifiedAccountRatio, null);
  assert.equal(result.collateralStressState, null);
});

test("non-finite inputs stay unclassified instead of falling through to CRITICAL", () => {
  const result = calculatePerpCollateralStress(unifiedInput({
    collateralTokens: [{ token: "USDC", spotTotal: Number.NaN, isolatedMarginUsed: 0, crossMaintenanceMarginUsed: 50 }],
  }));
  assert.equal(result.supported, true);
  assert.equal(result.unifiedAccountRatio, null);
  assert.equal(result.collateralStressState, null);
});

test("portfolioMargin mode is supported", () => {
  const result = calculatePerpCollateralStress(unifiedInput({ abstractionMode: "portfolioMargin" }));
  assert.equal(result.supported, true);
  assert.equal(result.collateralStressState, "NORMAL");
});

test("buildPerpCollateralStressFromSnapshot uses aggregated maintenance and USDC AAM source", async () => {
  const { buildPerpCollateralStressFromSnapshot } = await import("../engine/perp-collateral-stress.ts");
  const snapshot = {
    overview: {
      abstractionMode: "unifiedAccount",
      usdcBalance: 171.144,
      maintenanceMarginUsed: 51.467,
      availableBalance: 119.677,
      availableBalanceSource: "spotClearinghouseState.tokenToAvailableAfterMaintenance.USDC",
    },
    positions: [],
  } as unknown as HyperliquidAccountSnapshot;
  const result = buildPerpCollateralStressFromSnapshot(snapshot);
  assert.equal(result.supported, true);
  assert.equal(result.availableAfterMaintenance, 119.677);
  assert.ok(result.unifiedAccountRatio !== null && Math.abs(result.unifiedAccountRatio - 0.301) < 0.002);
});

test("buildPerpCollateralStressFromSnapshot ignores withdrawable when AAM source differs", async () => {
  const { buildPerpCollateralStressFromSnapshot } = await import("../engine/perp-collateral-stress.ts");
  const snapshot = {
    overview: {
      abstractionMode: "unifiedAccount",
      usdcBalance: 200,
      maintenanceMarginUsed: 50,
      availableBalance: 850,
      availableBalanceSource: "clearinghouseState.withdrawable",
    },
    positions: [],
  } as unknown as HyperliquidAccountSnapshot;
  const result = buildPerpCollateralStressFromSnapshot(snapshot);
  assert.equal(result.availableAfterMaintenance, null);
});

test("buildPerpCollateralStressFromSnapshot subtracts isolated marginUsed from USDC spot", async () => {
  const { buildPerpCollateralStressFromSnapshot } = await import("../engine/perp-collateral-stress.ts");
  const snapshot = {
    overview: {
      abstractionMode: "unifiedAccount",
      usdcBalance: 200,
      maintenanceMarginUsed: 50,
      availableBalance: 110,
      availableBalanceSource: "spotClearinghouseState.tokenToAvailableAfterMaintenance.USDC",
    },
    positions: [
      { marginMode: "isolated", marginUsed: 40 },
      { marginMode: "cross", marginUsed: 10 },
    ],
  } as unknown as HyperliquidAccountSnapshot;
  const result = buildPerpCollateralStressFromSnapshot(snapshot);
  assert.ok(result.unifiedAccountRatio !== null && Math.abs(result.unifiedAccountRatio - 0.3125) < 1e-9);
  assert.equal(result.tokenBreakdown[0]?.availableCollateral, 160);
});

test("wrong-denominator guard is test-only and not exported from production module", () => {
  const source = readFileSync(new URL("../engine/perp-collateral-stress.ts", import.meta.url), "utf8");
  assert.doesNotMatch(source, /assertUarNotAccountValueBased/);
  assert.doesNotMatch(source, /export function assert/);
});
