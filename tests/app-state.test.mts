import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { GET, PATCH } from "../app/api/app-state/route.ts";
import { POST as migratePost } from "../app/api/app-state/migrate/route.ts";
import { defaultAppState, hasMeaningfulAppState } from "../data/app-state.ts";
import { resetAppStateStore } from "../db/app-state-store.ts";
import { closeSqliteConnection } from "../db/sqlite-connection.ts";
import { getAppStateStore } from "../db/app-state-store.ts";
import { resetSnapshotStore } from "../db/snapshots-store.ts";

const originalPersistence = process.env.CE_PERSISTENCE;
const originalDbPath = process.env.CE_DB_PATH;

function withTempDb<T>(run: (dbPath: string) => Promise<T> | T): Promise<T> | T {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ce-app-state-"));
  const dbPath = path.join(dir, "test.sqlite");
  process.env.CE_PERSISTENCE = "sqlite";
  process.env.CE_DB_PATH = dbPath;
  resetSnapshotStore();
  resetAppStateStore();
  closeSqliteConnection();
  return run(dbPath);
}

function cleanupTempDb(dbPath: string) {
  closeSqliteConnection();
  resetSnapshotStore();
  resetAppStateStore();
  fs.rmSync(path.dirname(dbPath), { recursive: true, force: true });
  if (originalPersistence === undefined) delete process.env.CE_PERSISTENCE;
  else process.env.CE_PERSISTENCE = originalPersistence;
  if (originalDbPath === undefined) delete process.env.CE_DB_PATH;
  else process.env.CE_DB_PATH = originalDbPath;
}

const samplePosition = {
  id: "pos-1",
  account: "IRA" as const,
  symbol: "MOS",
  instrument: "Common",
  theme: "Phosphate",
  themeState: "HEALTHY" as const,
  assetState: "HEALTHY" as const,
  positionState: "HEALTHY" as const,
  evidenceFreshness: "FRESH" as const,
  highestConviction: false,
  nextProof: "Q3 margin",
  invalidation: "Demand collapse",
};

test("application state can be created, read, and updated", async () => {
  await withTempDb(async (dbPath) => {
    try {
      const store = await getAppStateStore();
      await store.ensureSchema();
      assert.deepEqual(await store.readState(), defaultAppState());

      const updated = await store.updateState({ swvxx_pct: "18.5", positions: [samplePosition] });
      assert.equal(updated.swvxx_pct, "18.5");
      assert.equal(updated.positions.length, 1);

      const reread = await store.readState();
      assert.equal(reread.swvxx_pct, "18.5");
      assert.equal(reread.positions[0].symbol, "MOS");
    } finally {
      cleanupTempDb(dbPath);
    }
  });
});

test("application state survives database reopen", async () => {
  await withTempDb(async (dbPath) => {
    try {
      const store = await getAppStateStore();
      await store.updateState({ swvxx_pct: "22.1" });

      closeSqliteConnection();
      resetAppStateStore();

      const reopened = await getAppStateStore();
      const state = await reopened.readState();
      assert.equal(state.swvxx_pct, "22.1");
    } finally {
      cleanupTempDb(dbPath);
    }
  });
});

test("Hyperliquid last-good account snapshots survive database reopen", async () => {
  await withTempDb(async (dbPath) => {
    try {
      const store = await getAppStateStore();
      const snapshot = {
        version: "hyperliquid-account-snapshot/1" as const,
        source: "HYPERLIQUID" as const,
        masterAddress: "0x1111111111111111111111111111111111111111",
        refreshedAt: "2026-08-22T00:00:00.000Z",
        accounts: [], dexes: [], accountStates: [], positions: [], histories: {},
        overview: { accountValue: 0, usdcBalance: 0, availableBalance: 0, availableBalanceSource: null, abstractionMode: "disabled", totalNotional: 0, totalMarginUsed: 0, maintenanceMarginUsed: 0, withdrawable: 0, unrealizedPnl: 0, openPositions: 0 },
        diagnostics: { dexesChecked: ["standard"], skippedRequests: [] },
      };
      await store.setHyperliquidMasterAddress(snapshot.masterAddress);
      await store.saveHyperliquidLastGoodSnapshot(snapshot);

      closeSqliteConnection();
      resetAppStateStore();
      const reopened = await getAppStateStore();
      const state = await reopened.readHyperliquidState();
      assert.equal(state.masterAddress, snapshot.masterAddress);
      assert.equal(state.lastGoodSnapshot?.refreshedAt, snapshot.refreshedAt);
    } finally {
      cleanupTempDb(dbPath);
    }
  });
});

test("legacy browser state imports only when server state is empty", async () => {
  await withTempDb(async (dbPath) => {
    try {
      const store = await getAppStateStore();
      const imported = await store.importLegacyState({
        swvxx_pct: "17.2",
        positions: [samplePosition],
        manual_evidence: [],
        source_keys: ["ce-v4-swvxx-pct", "ce-v4-positions"],
      });
      assert.equal(imported.result.imported, true);
      assert.equal(imported.state.swvxx_pct, "17.2");
      assert.equal(imported.migration.legacy_browser_migration_version, "ce-v4-localstorage-1");

      const blocked = await store.importLegacyState({ swvxx_pct: "99.9" });
      assert.equal(blocked.result.imported, false);
      assert.ok(["server_already_initialized", "already_migrated"].includes(blocked.result.reason));
      assert.equal(blocked.state.swvxx_pct, "17.2");
    } finally {
      cleanupTempDb(dbPath);
    }
  });
});

test("legacy import is idempotent after migration marker is recorded", async () => {
  await withTempDb(async (dbPath) => {
    try {
      const store = await getAppStateStore();
      await store.importLegacyState({ swvxx_pct: "12.0" });

      closeSqliteConnection();
      resetAppStateStore();
      const reopened = await getAppStateStore();
      const second = await reopened.importLegacyState({ swvxx_pct: "88.0" });
      assert.equal(second.result.imported, false);
      assert.equal(second.result.reason, "already_migrated");
      assert.equal(second.state.swvxx_pct, "12.0");
    } finally {
      cleanupTempDb(dbPath);
    }
  });
});

test("GET and PATCH /api/app-state remain compatible", async () => {
  await withTempDb(async (dbPath) => {
    try {
      const initial = await GET();
      assert.equal(initial.status, 200);
      const initialBody = await initial.json();
      assert.equal(initialBody.schema_version, "conviction-engine/app-state/1");
      assert.deepEqual(initialBody.state, defaultAppState());

      const patched = await PATCH(new Request("http://localhost/api/app-state", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ swvxx_pct: "19.9" }),
      }));
      assert.equal(patched.status, 200);
      const patchedBody = await patched.json();
      assert.equal(patchedBody.state.swvxx_pct, "19.9");
      assert.ok(hasMeaningfulAppState(patchedBody.state));
    } finally {
      cleanupTempDb(dbPath);
    }
  });
});

test("POST /api/app-state/migrate reports server-authoritative rejection", async () => {
  await withTempDb(async (dbPath) => {
    try {
      const store = await getAppStateStore();
      await store.updateState({ swvxx_pct: "21.0" });

      const response = await migratePost(new Request("http://localhost/api/app-state/migrate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ legacy: { swvxx_pct: "5.0" } }),
      }));
      const body = await response.json();
      assert.equal(body.imported, false);
      assert.equal(body.reason, "server_already_initialized");
      assert.equal(body.state.swvxx_pct, "21.0");
    } finally {
      cleanupTempDb(dbPath);
    }
  });
});

test("PATCH /api/app-state returns an error response on invalid JSON", async () => {
  await withTempDb(async (dbPath) => {
    try {
      const response = await PATCH(new Request("http://localhost/api/app-state", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: "{",
      }));
      assert.equal(response.status, 500);
      const body = await response.json();
      assert.ok(body.error);
    } finally {
      cleanupTempDb(dbPath);
    }
  });
});
