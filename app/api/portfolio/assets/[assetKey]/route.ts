import { getPortfolioStore } from "@/db/portfolio-store";
import { getPersistenceMode } from "@/db/config";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ assetKey: string }> },
) {
  if (getPersistenceMode() !== "sqlite") {
    return Response.json({ error: "Portfolio metadata requires native SQLite persistence." }, { status: 503 });
  }
  const { assetKey } = await context.params;
  const body = await request.json() as Record<string, unknown>;
  const store = getPortfolioStore();
  store.ensureSchema();
  const updated = store.updateAssetMetadata(assetKey, {
    thesis: typeof body.thesis === "string" ? body.thesis : undefined,
    theme: typeof body.theme === "string" ? body.theme : undefined,
    themeState: body.themeState as never,
    assetState: body.assetState as never,
    catalystDates: Array.isArray(body.catalystDates) ? body.catalystDates as string[] : undefined,
  });
  return Response.json(updated);
}
