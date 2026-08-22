import type { Snapshot } from "@/data/canonical";
import { getPersistenceMode } from "./config";

export type SnapshotRow = {
  id: number;
  snapshot_at: string;
  previous_snapshot_at: string | null;
  trigger: string;
  payload_json: string;
  created_at: string;
};

export interface SnapshotStore {
  ensureSchema(): void | Promise<void>;
  listSnapshots(limit?: number): SnapshotRow[] | Promise<SnapshotRow[]>;
  insertSnapshot(snapshot: Snapshot, trigger: string): void | Promise<void>;
}

let activeStore: SnapshotStore | null = null;
let activeMode: ReturnType<typeof getPersistenceMode> | null = null;

export async function getSnapshotStore(): Promise<SnapshotStore> {
  const mode = getPersistenceMode();
  if (activeStore && activeMode === mode) {
    return activeStore;
  }

  if (mode === "d1") {
    const { createD1SnapshotStore } = await import("./d1-store");
    activeStore = createD1SnapshotStore();
  } else {
    const { createSqliteSnapshotStore } = await import("./sqlite-store");
    activeStore = createSqliteSnapshotStore();
  }

  activeMode = mode;
  return activeStore;
}

export function resetSnapshotStore(): void {
  activeStore = null;
  activeMode = null;
}
