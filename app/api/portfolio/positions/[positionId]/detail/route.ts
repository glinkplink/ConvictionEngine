import { getPortfolioStore } from "@/db/portfolio-store";
import { getPersistenceMode } from "@/db/config";
import { seedSnapshot, type Snapshot } from "@/data/canonical";
import { getSnapshotStore } from "@/db/snapshots-store";
import { buildIraPositionDetail } from "@/lib/ira-position-detail";

async function resolveSnapshot(): Promise<Snapshot> {
  try {
    const snapshotStore = await getSnapshotStore();
    snapshotStore.ensureSchema();
    const rows = await snapshotStore.listSnapshots(1);
    if (rows.length > 0) {
      return JSON.parse(rows[0].payload_json) as Snapshot;
    }
  } catch {
    // fall through
  }
  return seedSnapshot;
}

export async function GET(
  _request: Request,
  context: { params: Promise<{ positionId: string }> },
) {
  if (getPersistenceMode() !== "sqlite") {
    return Response.json({ error: "Portfolio detail requires native SQLite persistence." }, { status: 503 });
  }

  const { positionId } = await context.params;
  const store = getPortfolioStore();
  store.ensureSchema();
  const state = store.readState();
  const position = state.positions.find((row) => row.id === positionId);
  if (!position) {
    return Response.json({ error: "Position not found." }, { status: 404 });
  }

  const detail = await buildIraPositionDetail(state, position, await resolveSnapshot());
  return Response.json(detail);
}
