import {
  APP_STATE_KEYS,
  type HyperliquidAccountSnapshot,
  type HyperliquidStoredState,
  type AppState,
  type AppStateMigrationMeta,
  type LegacyBrowserState,
  defaultAppState,
  hasMeaningfulAppState,
  hasMeaningfulLegacyState,
  LEGACY_BROWSER_MIGRATION_VERSION,
  mergeLegacyIntoState,
} from "@/data/app-state";
import type { AppStatePatch, AppStateStore } from "./app-state-store";

async function getD1() {
  const workers = await import("cloudflare:workers");
  if (!workers.env.DB) {
    throw new Error("Application state database unavailable");
  }
  return workers.env.DB;
}

function nowIso() {
  return new Date().toISOString();
}

async function readRows() {
  const db = await getD1();
  const result = await db.prepare("SELECT key, value_json FROM application_state").all<{ key: string; value_json: string }>();
  return new Map(result.results.map((row) => [row.key, row.value_json]));
}

async function upsertKey(key: string, value: unknown) {
  const db = await getD1();
  const updatedAt = nowIso();
  await db.prepare(
    "INSERT INTO application_state (key, value_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at",
  ).bind(key, JSON.stringify(value), updatedAt).run();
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

export function createD1AppStateStore(): AppStateStore {
  return {
    async ensureSchema() {
      const db = await getD1();
      await db.prepare(`CREATE TABLE IF NOT EXISTS application_state (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`).run();
    },

    async readState() {
      await this.ensureSchema();
      return rowsToState(await readRows());
    },

    async readMigrationMeta() {
      await this.ensureSchema();
      return rowsToMigration(await readRows());
    },

    async updateState(patch: AppStatePatch) {
      await this.ensureSchema();
      const current = rowsToState(await readRows());
      const next: AppState = {
        swvxx_pct: patch.swvxx_pct ?? current.swvxx_pct,
        positions: patch.positions ?? current.positions,
        manual_evidence: patch.manual_evidence ?? current.manual_evidence,
      };
      if (patch.swvxx_pct !== undefined) await upsertKey(APP_STATE_KEYS.swvxxPct, next.swvxx_pct);
      if (patch.positions !== undefined) await upsertKey(APP_STATE_KEYS.positions, next.positions);
      if (patch.manual_evidence !== undefined) await upsertKey(APP_STATE_KEYS.manualEvidence, next.manual_evidence);
      return next;
    },

    async readHyperliquidState() {
      await this.ensureSchema();
      return rowsToHyperliquidState(await readRows());
    },

    async setHyperliquidMasterAddress(address) {
      await this.ensureSchema();
      const current = rowsToHyperliquidState(await readRows());
      if (current.masterAddress !== address) {
        await upsertKey(APP_STATE_KEYS.hyperliquidMasterAddress, address);
        await upsertKey(APP_STATE_KEYS.hyperliquidLastGoodSnapshot, null);
      }
    },

    async saveHyperliquidLastGoodSnapshot(snapshot) {
      await this.ensureSchema();
      await upsertKey(APP_STATE_KEYS.hyperliquidLastGoodSnapshot, snapshot);
    },

    async importLegacyState(legacy: LegacyBrowserState) {
      await this.ensureSchema();
      const rows = await readRows();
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
      await upsertKey(APP_STATE_KEYS.swvxxPct, next.swvxx_pct);
      await upsertKey(APP_STATE_KEYS.positions, next.positions);
      await upsertKey(APP_STATE_KEYS.manualEvidence, next.manual_evidence);

      const migratedAt = nowIso();
      await upsertKey(APP_STATE_KEYS.legacyMigratedAt, migratedAt);
      await upsertKey(APP_STATE_KEYS.legacyMigrationVersion, LEGACY_BROWSER_MIGRATION_VERSION);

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
