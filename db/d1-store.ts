import type { Snapshot } from "@/data/canonical";
import type { SnapshotRow, SnapshotStore } from "./snapshots-store";

async function getD1() {
  const workers = await import("cloudflare:workers");
  if (!workers.env.DB) {
    throw new Error("Snapshot database unavailable");
  }
  return workers.env.DB;
}

export function createD1SnapshotStore(): SnapshotStore {
  return {
    async ensureSchema() {
      const db = await getD1();
      await db.prepare(`CREATE TABLE IF NOT EXISTS snapshots (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        snapshot_at TEXT NOT NULL,
        previous_snapshot_at TEXT,
        trigger TEXT NOT NULL DEFAULT 'seed',
        payload_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      )`).run();
      await db.prepare(
        "CREATE INDEX IF NOT EXISTS snapshots_snapshot_at_idx ON snapshots(snapshot_at DESC)",
      ).run();
    },

    async listSnapshots(limit = 20) {
      await this.ensureSchema();
      const db = await getD1();
      const result = await db.prepare(
        "SELECT id, snapshot_at, previous_snapshot_at, trigger, payload_json, created_at FROM snapshots ORDER BY id DESC LIMIT ?",
      ).bind(limit).all<SnapshotRow>();
      return result.results;
    },

    async insertSnapshot(snapshot: Snapshot, trigger: string) {
      const db = await getD1();
      await db.prepare(
        "INSERT INTO snapshots (snapshot_at, previous_snapshot_at, trigger, payload_json, created_at) VALUES (?, ?, ?, ?, ?)",
      ).bind(
        snapshot.snapshot_at,
        snapshot.previous_snapshot_at,
        trigger,
        JSON.stringify(snapshot),
        new Date().toISOString(),
      ).run();
    },
  };
}
