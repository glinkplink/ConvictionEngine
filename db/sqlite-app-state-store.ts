import {
  APP_STATE_KEYS,
  type HyperliquidAccountSnapshot,
  type HyperliquidStoredState,
  type AppState,
  type AppStateMigrationMeta,
  defaultAppState,
  hasMeaningfulAppState,
  hasMeaningfulLegacyState,
  LEGACY_BROWSER_MIGRATION_VERSION,
  mergeLegacyIntoState,
} from "@/data/app-state";
import { getSqliteDatabase, getSqliteDb } from "./sqlite-connection";
import { applicationState } from "./schema";
import type { AppStateStore } from "./app-state-store";

const ENSURE_SCHEMA_SQL = `CREATE TABLE IF NOT EXISTS application_state (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
)`;

function nowIso() {
  return new Date().toISOString();
}

function readRows(): Map<string, string> {
  const db = getSqliteDb();
  const rows = db.select().from(applicationState).all();
  return new Map(rows.map((row) => [row.key, row.valueJson]));
}

function upsertKey(key: string, value: unknown) {
  const db = getSqliteDb();
  const updatedAt = nowIso();
  const valueJson = JSON.stringify(value);
  db.insert(applicationState).values({ key, valueJson, updatedAt }).onConflictDoUpdate({
    target: applicationState.key,
    set: { valueJson, updatedAt },
  }).run();
}

function parseJson<T>(value: string | undefined, fallback: T): T {
  if (value === undefined) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

function rowsToState(rows: Map<string, string>): AppState {
  return {
    swvxx_pct: parseJson(rows.get(APP_STATE_KEYS.swvxxPct), ""),
    positions: parseJson(rows.get(APP_STATE_KEYS.positions), []),
    manual_evidence: parseJson(rows.get(APP_STATE_KEYS.manualEvidence), []),
  };
}

function rowsToMigration(rows: Map<string, string>): AppStateMigrationMeta {
  return {
    legacy_browser_migrated_at: parseJson(rows.get(APP_STATE_KEYS.legacyMigratedAt), null),
    legacy_browser_migration_version: parseJson(rows.get(APP_STATE_KEYS.legacyMigrationVersion), null),
  };
}

function rowsToHyperliquidState(rows: Map<string, string>): HyperliquidStoredState {
  return {
    masterAddress: parseJson(rows.get(APP_STATE_KEYS.hyperliquidMasterAddress), ""),
    lastGoodSnapshot: parseJson<HyperliquidAccountSnapshot | null>(rows.get(APP_STATE_KEYS.hyperliquidLastGoodSnapshot), null),
  };
}

export function createSqliteAppStateStore(): AppStateStore {
  return {
    ensureSchema() {
      getSqliteDatabase().exec(ENSURE_SCHEMA_SQL);
    },

    readState() {
      this.ensureSchema();
      return rowsToState(readRows());
    },

    readMigrationMeta() {
      this.ensureSchema();
      return rowsToMigration(readRows());
    },

    updateState(patch) {
      this.ensureSchema();
      const current = rowsToState(readRows());
      const next: AppState = {
        swvxx_pct: patch.swvxx_pct ?? current.swvxx_pct,
        positions: patch.positions ?? current.positions,
        manual_evidence: patch.manual_evidence ?? current.manual_evidence,
      };
      if (patch.swvxx_pct !== undefined) upsertKey(APP_STATE_KEYS.swvxxPct, next.swvxx_pct);
      if (patch.positions !== undefined) upsertKey(APP_STATE_KEYS.positions, next.positions);
      if (patch.manual_evidence !== undefined) upsertKey(APP_STATE_KEYS.manualEvidence, next.manual_evidence);
      return next;
    },

    readHyperliquidState() {
      this.ensureSchema();
      return rowsToHyperliquidState(readRows());
    },

    setHyperliquidMasterAddress(address) {
      this.ensureSchema();
      const current = rowsToHyperliquidState(readRows());
      if (current.masterAddress !== address) {
        upsertKey(APP_STATE_KEYS.hyperliquidMasterAddress, address);
        upsertKey(APP_STATE_KEYS.hyperliquidLastGoodSnapshot, null);
      }
    },

    saveHyperliquidLastGoodSnapshot(snapshot) {
      this.ensureSchema();
      upsertKey(APP_STATE_KEYS.hyperliquidLastGoodSnapshot, snapshot);
    },

    async importLegacyState(legacy) {
      this.ensureSchema();
      const rows = readRows();
      const current = rowsToState(rows);
      const migration = rowsToMigration(rows);

      if (migration.legacy_browser_migrated_at) {
        return { result: { imported: false, reason: "already_migrated" }, state: current, migration };
      }
      if (hasMeaningfulAppState(current)) {
        return { result: { imported: false, reason: "server_already_initialized" }, state: current, migration };
      }
      if (!hasMeaningfulLegacyState(legacy)) {
        return { result: { imported: false, reason: "nothing_to_import" }, state: current, migration };
      }

      const next = mergeLegacyIntoState(defaultAppState(), legacy);
      upsertKey(APP_STATE_KEYS.swvxxPct, next.swvxx_pct);
      upsertKey(APP_STATE_KEYS.positions, next.positions);
      upsertKey(APP_STATE_KEYS.manualEvidence, next.manual_evidence);

      const migratedAt = nowIso();
      upsertKey(APP_STATE_KEYS.legacyMigratedAt, migratedAt);
      upsertKey(APP_STATE_KEYS.legacyMigrationVersion, LEGACY_BROWSER_MIGRATION_VERSION);

      return {
        result: { imported: true, reason: "imported" },
        state: next,
        migration: {
          legacy_browser_migrated_at: migratedAt,
          legacy_browser_migration_version: LEGACY_BROWSER_MIGRATION_VERSION,
        },
      };
    },
  };
}
