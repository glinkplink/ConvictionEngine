import { desc } from "drizzle-orm";
import type { Snapshot } from "@/data/canonical";
import { getSqliteDatabase, getSqliteDb } from "./sqlite-connection";
import { snapshots } from "./schema";
import type { SnapshotRow, SnapshotStore } from "./snapshots-store";

const ENSURE_SCHEMA_SQL = `CREATE TABLE IF NOT EXISTS snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  snapshot_at TEXT NOT NULL,
  previous_snapshot_at TEXT,
  trigger TEXT NOT NULL DEFAULT 'seed',
  payload_json TEXT NOT NULL,
  created_at TEXT NOT NULL
)`;

const ENSURE_INDEX_SQL =
  "CREATE INDEX IF NOT EXISTS snapshots_snapshot_at_idx ON snapshots(snapshot_at DESC)";

export function createSqliteSnapshotStore(): SnapshotStore {
  return {
    ensureSchema() {
      const database = getSqliteDatabase();
      database.exec(ENSURE_SCHEMA_SQL);
      database.exec(ENSURE_INDEX_SQL);
    },

    listSnapshots(limit = 20) {
      this.ensureSchema();
      const db = getSqliteDb();
      return db
        .select({
          id: snapshots.id,
          snapshot_at: snapshots.snapshotAt,
          previous_snapshot_at: snapshots.previousSnapshotAt,
          trigger: snapshots.trigger,
          payload_json: snapshots.payloadJson,
          created_at: snapshots.createdAt,
        })
        .from(snapshots)
        .orderBy(desc(snapshots.id))
        .limit(limit) as SnapshotRow[];
    },

    insertSnapshot(snapshot: Snapshot, trigger: string) {
      const db = getSqliteDb();
      db.insert(snapshots).values({
        snapshotAt: snapshot.snapshot_at,
        previousSnapshotAt: snapshot.previous_snapshot_at,
        trigger,
        payloadJson: JSON.stringify(snapshot),
        createdAt: new Date().toISOString(),
      }).run();
    },
  };
}
