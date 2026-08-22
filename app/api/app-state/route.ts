import { APP_STATE_SCHEMA_VERSION, type AppState } from "@/data/app-state";
import { getAppStateStore } from "@/db/app-state-store";

export async function GET() {
  try {
    const store = await getAppStateStore();
    const state = await store.readState();
    const migration = await store.readMigrationMeta();
    return Response.json({ schema_version: APP_STATE_SCHEMA_VERSION, state, migration });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Failed to read application state" },
      { status: 500 },
    );
  }
}

export async function PATCH(request: Request) {
  try {
    const payload = await request.json() as Partial<AppState>;
    const store = await getAppStateStore();
    const state = await store.updateState({
      ...(payload.swvxx_pct !== undefined ? { swvxx_pct: String(payload.swvxx_pct) } : {}),
      ...(payload.positions !== undefined ? { positions: payload.positions } : {}),
      ...(payload.manual_evidence !== undefined ? { manual_evidence: payload.manual_evidence } : {}),
    });
    const migration = await store.readMigrationMeta();
    return Response.json({ schema_version: APP_STATE_SCHEMA_VERSION, state, migration });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Failed to update application state" },
      { status: 500 },
    );
  }
}
