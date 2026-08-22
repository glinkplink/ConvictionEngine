import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { GET, POST } from "../app/api/snapshots/route.ts";
import { seedSnapshot } from "../data/canonical.ts";
import { resetAppStateStore } from "../db/app-state-store.ts";
import { closeSqliteConnection } from "../db/sqlite-connection.ts";
import { getSnapshotStore, resetSnapshotStore } from "../db/snapshots-store.ts";

const originalPersistence = process.env.CE_PERSISTENCE;
const originalDbPath = process.env.CE_DB_PATH;

function withTempDb<T>(run: (dbPath: string) => Promise<T> | T): Promise<T> | T {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ce-persistence-"));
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
  if (originalPersistence === undefined) {
    delete process.env.CE_PERSISTENCE;
  } else {
    process.env.CE_PERSISTENCE = originalPersistence;
  }
  if (originalDbPath === undefined) {
    delete process.env.CE_DB_PATH;
  } else {
    process.env.CE_DB_PATH = originalDbPath;
  }
}

function sampleSnapshot(at: string): typeof seedSnapshot {
  return {
    ...seedSnapshot,
    snapshot_at: at,
    previous_snapshot_at: null,
    what_changed: [{ kind: "neutral", text: `snapshot at ${at}` }],
  };
}

test("fresh database creates schema and seeds canonical snapshot once", async () => {
  await withTempDb(async (dbPath) => {
    try {
      assert.equal(fs.existsSync(dbPath), false);
      const store = await getSnapshotStore();
      await store.ensureSchema();
      assert.equal(fs.existsSync(dbPath), true);

      let history = await store.listSnapshots();
      assert.equal(history.length, 0);

      await store.insertSnapshot(seedSnapshot, "seed-import");
      history = await store.listSnapshots();
      assert.equal(history.length, 1);
      assert.equal(history[0].trigger, "seed-import");

      const payload = JSON.parse(history[0].payload_json);
      assert.equal(payload.snapshot_at, seedSnapshot.snapshot_at);
      assert.equal(payload.state.code, seedSnapshot.state.code);
    } finally {
      cleanupTempDb(dbPath);
    }
  });
});

test("existing database is not reseeded on subsequent initialization", async () => {
  await withTempDb(async (dbPath) => {
    try {
      const store = await getSnapshotStore();
      await store.ensureSchema();
      const custom = sampleSnapshot("2026-08-21T10:00:00.000Z");
      await store.insertSnapshot(custom, "manual-portable-refresh");

      closeSqliteConnection();
      resetSnapshotStore();

      const reopened = await getSnapshotStore();
      await reopened.ensureSchema();
      const history = await reopened.listSnapshots();
      assert.equal(history.length, 1);
      assert.equal(history[0].trigger, "manual-portable-refresh");
      assert.equal(JSON.parse(history[0].payload_json).snapshot_at, custom.snapshot_at);
    } finally {
      cleanupTempDb(dbPath);
    }
  });
});

test("persistence survives close and reopen", async () => {
  await withTempDb(async (dbPath) => {
    try {
      const store = await getSnapshotStore();
      await store.ensureSchema();
      const first = sampleSnapshot("2026-08-21T11:00:00.000Z");
      const second = sampleSnapshot("2026-08-21T12:00:00.000Z");
      second.previous_snapshot_at = first.snapshot_at;
      await store.insertSnapshot(first, "manual-portable-refresh");
      await store.insertSnapshot(second, "manual-portable-refresh");

      closeSqliteConnection();
      resetSnapshotStore();

      const reopened = await getSnapshotStore();
      const history = await reopened.listSnapshots(20);
      assert.equal(history.length, 2);
      assert.equal(history[0].snapshot_at, second.snapshot_at);
      assert.equal(history[1].snapshot_at, first.snapshot_at);
    } finally {
      cleanupTempDb(dbPath);
    }
  });
});

test("history remains queryable in descending id order", async () => {
  await withTempDb(async (dbPath) => {
    try {
      const store = await getSnapshotStore();
      await store.ensureSchema();
      for (const minute of ["01", "02", "03"]) {
        await store.insertSnapshot(
          sampleSnapshot(`2026-08-21T13:${minute}:00.000Z`),
          "manual-portable-refresh",
        );
      }

      const history = await store.listSnapshots(20);
      assert.equal(history.length, 3);
      assert.ok(history[0].id > history[1].id);
      assert.ok(history[1].id > history[2].id);
      assert.match(history[0].created_at, /^\d{4}-\d{2}-\d{2}T/);
    } finally {
      cleanupTempDb(dbPath);
    }
  });
});

test("GET /api/snapshots remains compatible and seeds only when empty", async () => {
  await withTempDb(async (dbPath) => {
    try {
      const first = await GET();
      assert.equal(first.status, 200);
      const firstBody = await first.json();
      assert.equal(firstBody.schema_version, "conviction-engine/1.1");
      assert.equal(firstBody.rules_version, "operating-model-v1.5");
      assert.ok(Array.isArray(firstBody.history));
      assert.equal(firstBody.history.length, 1);
      assert.equal(firstBody.history[0].trigger, "seed-import");
      assert.equal(firstBody.latest.snapshot_at, seedSnapshot.snapshot_at);

      const second = await GET();
      const secondBody = await second.json();
      assert.equal(secondBody.history.length, 1);
      assert.equal(secondBody.history[0].trigger, "seed-import");
    } finally {
      cleanupTempDb(dbPath);
    }
  });
});

test("POST /api/snapshots appends refresh history", async () => {
  await withTempDb(async (dbPath) => {
    try {
      const seeded = await GET();
      assert.equal(seeded.status, 200);

      const refreshed = await POST();
      assert.equal(refreshed.status, 200);
      const body = await refreshed.json();
      assert.ok(body.latest);
      assert.ok(Array.isArray(body.changed));
      assert.ok(body.report);

      const history = await GET();
      const historyBody = await history.json();
      assert.equal(historyBody.history.length, 2);
      assert.equal(historyBody.history[0].trigger, "manual-portable-refresh");
      assert.equal(historyBody.latest.snapshot_at, historyBody.history[0].snapshot_at);
    } finally {
      cleanupTempDb(dbPath);
    }
  });
});
