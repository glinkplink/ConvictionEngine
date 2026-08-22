import {
  APP_STATE_KEYS,
  type AppState,
  type AppStateMigrationMeta,
  type LegacyBrowserState,
  defaultAppState,
  hasMeaningfulAppState,
  hasMeaningfulLegacyState,
  LEGACY_BROWSER_MIGRATION_VERSION,
  mergeLegacyIntoState,
} from "@/data/app-state";

export type AppStatePatch = Partial<AppState>;

export type LegacyImportResult =
  | { imported: false; reason: "server_already_initialized" | "already_migrated" | "nothing_to_import" }
  | { imported: true; reason: "imported" };

export interface AppStateStore {
  ensureSchema(): void | Promise<void>;
  readState(): AppState | Promise<AppState>;
  readMigrationMeta(): AppStateMigrationMeta | Promise<AppStateMigrationMeta>;
  updateState(patch: AppStatePatch): AppState | Promise<AppState>;
  importLegacyState(legacy: LegacyBrowserState): Promise<{
    result: LegacyImportResult;
    state: AppState;
    migration: AppStateMigrationMeta;
  }>;
}

let activeStore: AppStateStore | null = null;

export async function getAppStateStore(): Promise<AppStateStore> {
  if (!activeStore) {
    const { getPersistenceMode } = await import("./config");
    if (getPersistenceMode() === "d1") {
      const { createD1AppStateStore } = await import("./d1-app-state-store");
      activeStore = createD1AppStateStore();
    } else {
      const { createSqliteAppStateStore } = await import("./sqlite-app-state-store");
      activeStore = createSqliteAppStateStore();
    }
  }
  return activeStore;
}

export function resetAppStateStore(): void {
  activeStore = null;
}

export {
  APP_STATE_KEYS,
  defaultAppState,
  hasMeaningfulAppState,
  hasMeaningfulLegacyState,
  LEGACY_BROWSER_MIGRATION_VERSION,
  mergeLegacyIntoState,
};
