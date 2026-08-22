import type { Snapshot } from "../data/canonical.ts";

export function copyForwardSnapshot(previous: Snapshot, checkedAt: string): Snapshot {
  const next = JSON.parse(JSON.stringify(previous)) as Snapshot;
  next.previous_snapshot_at = previous.snapshot_at;
  next.snapshot_at = checkedAt;
  next.what_changed = [];
  next.refresh_report = undefined;
  return next;
}
