import type { AppState, LegacyBrowserState } from "@/data/app-state";
import type { PortfolioPosition } from "@/engine/conviction";
import type { ManualEvidenceEntry } from "@/manual-evidence/model";

export type AppStateResponse = {
  schema_version: string;
  state: AppState;
  migration?: {
    legacy_browser_migrated_at: string | null;
    legacy_browser_migration_version: string | null;
  };
  error?: string;
};

export type AppStateMigrateResponse = AppStateResponse & {
  imported: boolean;
  reason: string;
};

const LEGACY_SWVXX_V4 = "ce-v4-swvxx-pct";
const LEGACY_SWVXX_V3 = "ce-v3-swvxx-pct";
const LEGACY_POSITIONS = "ce-v4-positions";
const LEGACY_MANUAL_EVIDENCE = "ce-v4-manual-evidence";
const LEGACY_MIGRATION_MARKER = "ce-v4-legacy-migrated-at";

export function readLegacyBrowserState(): LegacyBrowserState {
  if (typeof window === "undefined") {
    return {};
  }

  const sourceKeys: string[] = [];
  const swvxxV4 = window.localStorage.getItem(LEGACY_SWVXX_V4);
  const swvxxV3 = window.localStorage.getItem(LEGACY_SWVXX_V3);
  const swvxx = swvxxV4 ?? swvxxV3;
  if (swvxxV4) sourceKeys.push(LEGACY_SWVXX_V4);
  if (!swvxxV4 && swvxxV3) sourceKeys.push(LEGACY_SWVXX_V3);

  let positions: PortfolioPosition[] = [];
  const positionsRaw = window.localStorage.getItem(LEGACY_POSITIONS);
  if (positionsRaw) {
    sourceKeys.push(LEGACY_POSITIONS);
    try {
      positions = JSON.parse(positionsRaw) as PortfolioPosition[];
    } catch {
      positions = [];
    }
  }

  let manual_evidence: ManualEvidenceEntry[] = [];
  const manualRaw = window.localStorage.getItem(LEGACY_MANUAL_EVIDENCE);
  if (manualRaw) {
    sourceKeys.push(LEGACY_MANUAL_EVIDENCE);
    try {
      manual_evidence = JSON.parse(manualRaw) as ManualEvidenceEntry[];
    } catch {
      manual_evidence = [];
    }
  }

  return {
    swvxx_pct: swvxx,
    positions,
    manual_evidence,
    source_keys: sourceKeys,
  };
}

export function markLegacyBrowserMigrated(migratedAt: string) {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(LEGACY_MIGRATION_MARKER, migratedAt);
}

export function hasLocalLegacyMigrationMarker(): boolean {
  if (typeof window === "undefined") return false;
  return window.localStorage.getItem(LEGACY_MIGRATION_MARKER) !== null;
}

export async function fetchAppState(): Promise<AppStateResponse> {
  const response = await fetch("/api/app-state", { cache: "no-store" });
  const data = await response.json() as AppStateResponse;
  if (!response.ok) {
    throw new Error(data.error ?? "Failed to load application state");
  }
  return data;
}

export async function patchAppState(patch: Partial<AppState>): Promise<AppStateResponse> {
  const response = await fetch("/api/app-state", {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(patch),
  });
  const data = await response.json() as AppStateResponse;
  if (!response.ok) {
    throw new Error(data.error ?? "Failed to save application state");
  }
  return data;
}

export async function migrateLegacyAppState(legacy: LegacyBrowserState): Promise<AppStateMigrateResponse> {
  const response = await fetch("/api/app-state/migrate", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ legacy }),
  });
  const data = await response.json() as AppStateMigrateResponse;
  if (!response.ok) {
    throw new Error(data.error ?? "Failed to migrate legacy application state");
  }
  return data;
}

export function writeLegacyBrowserBackup(state: AppState) {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(LEGACY_SWVXX_V4, state.swvxx_pct);
  window.localStorage.setItem(LEGACY_POSITIONS, JSON.stringify(state.positions));
  window.localStorage.setItem(LEGACY_MANUAL_EVIDENCE, JSON.stringify(state.manual_evidence));
}
