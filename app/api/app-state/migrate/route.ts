import { APP_STATE_SCHEMA_VERSION, type LegacyBrowserState } from "@/data/app-state";
import { getAppStateStore } from "@/db/app-state-store";

export async function POST(request: Request) {
  try {
    const payload = await request.json() as { legacy?: LegacyBrowserState };
    const legacy = payload.legacy ?? {};
    const store = await getAppStateStore();
    const { result, state, migration } = await store.importLegacyState(legacy);
    return Response.json({
      schema_version: APP_STATE_SCHEMA_VERSION,
      imported: result.imported,
      reason: result.reason,
      state,
      migration,
    });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Failed to import legacy application state" },
      { status: 500 },
    );
  }
}
