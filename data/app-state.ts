import type { PortfolioPosition } from "@/engine/conviction";
import type { ManualEvidenceEntry } from "@/manual-evidence/model";
import type { HyperliquidAccountSnapshot, HyperliquidStoredState } from "@/data/hyperliquid";

export const APP_STATE_SCHEMA_VERSION = "conviction-engine/app-state/1";
export const LEGACY_BROWSER_MIGRATION_VERSION = "ce-v4-localstorage-1";

export const APP_STATE_KEYS = {
  swvxxPct: "swvxx_pct",
  positions: "positions",
  manualEvidence: "manual_evidence",
  hyperliquidMasterAddress: "hyperliquid_master_address",
  hyperliquidLastGoodSnapshot: "hyperliquid_last_good_snapshot",
  legacyMigratedAt: "_meta.legacy_browser_migrated_at",
  legacyMigrationVersion: "_meta.legacy_browser_migration_version",
} as const;

export type AppState = {
  swvxx_pct: string;
  positions: PortfolioPosition[];
  manual_evidence: ManualEvidenceEntry[];
};

export type AppStateMigrationMeta = {
  legacy_browser_migrated_at: string | null;
  legacy_browser_migration_version: string | null;
};

export type LegacyBrowserState = {
  swvxx_pct?: string | null;
  positions?: PortfolioPosition[];
  manual_evidence?: ManualEvidenceEntry[];
  source_keys?: string[];
};

export const defaultAppState = (): AppState => ({
  swvxx_pct: "",
  positions: [],
  manual_evidence: [],
});

export const defaultHyperliquidStoredState = (): HyperliquidStoredState => ({
  masterAddress: "",
  lastGoodSnapshot: null,
});

export type { HyperliquidAccountSnapshot, HyperliquidStoredState };

export function hasMeaningfulAppState(state: AppState): boolean {
  return Boolean(
    state.swvxx_pct.trim()
    || state.positions.length > 0
    || state.manual_evidence.length > 0,
  );
}

export function hasMeaningfulLegacyState(legacy: LegacyBrowserState): boolean {
  return Boolean(
    (legacy.swvxx_pct ?? "").trim()
    || (legacy.positions?.length ?? 0) > 0
    || (legacy.manual_evidence?.length ?? 0) > 0,
  );
}

export function mergeLegacyIntoState(current: AppState, legacy: LegacyBrowserState): AppState {
  return {
    swvxx_pct: (legacy.swvxx_pct ?? "").trim() || current.swvxx_pct,
    positions: legacy.positions?.length ? legacy.positions : current.positions,
    manual_evidence: legacy.manual_evidence?.length ? legacy.manual_evidence : current.manual_evidence,
  };
}
