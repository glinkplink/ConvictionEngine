import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { GET, POST } from "../app/api/snapshots/route.ts";
import { resetAppStateStore } from "../db/app-state-store.ts";
import { closeSqliteConnection } from "../db/sqlite-connection.ts";
import { resetSnapshotStore } from "../db/snapshots-store.ts";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ce-macro-p4-live-"));
const dbPath = path.join(dir, "live.sqlite");
process.env.CE_PERSISTENCE = "sqlite";
process.env.CE_DB_PATH = dbPath;
resetSnapshotStore();
resetAppStateStore();
closeSqliteConnection();

try {
  const seeded = await GET();
  if (!seeded.ok) throw new Error(`GET /api/snapshots failed: ${seeded.status}`);
  const refreshed = await POST();
  if (!refreshed.ok) throw new Error(`POST /api/snapshots failed: ${refreshed.status}`);
  const body = await refreshed.json() as {
    latest: {
      snapshot_at: string;
      market: Record<string, { freshness: string }>;
      signals: Array<{ signal_id: number; freshness: string; status: string }>;
      refresh_report?: {
        succeeded: number;
        failed: number;
        attempts: Array<{ collector: string; status: string; detail: string }>;
      };
    };
  };
  console.log(JSON.stringify({
    snapshot_at: body.latest.snapshot_at,
    refresh_report: body.latest.refresh_report,
    market_freshness: Object.fromEntries(
      Object.entries(body.latest.market).map(([key, value]) => [key, value.freshness]),
    ),
    signal_freshness: Object.fromEntries(
      body.latest.signals.map((signal) => [signal.signal_id, { freshness: signal.freshness, status: signal.status }]),
    ),
    dbPath,
  }, null, 2));
} finally {
  closeSqliteConnection();
  resetSnapshotStore();
  resetAppStateStore();
}
