import { getPortfolioStore } from "@/db/portfolio-store";
import { getPersistenceMode } from "@/db/config";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ positionId: string }> },
) {
  if (getPersistenceMode() !== "sqlite") {
    return Response.json({ error: "Portfolio metadata requires native SQLite persistence." }, { status: 503 });
  }
  const { positionId } = await context.params;
  const body = await request.json() as Record<string, unknown>;
  const store = getPortfolioStore();
  store.ensureSchema();
  const updated = store.updatePositionMetadata(positionId, {
    positionState: body.positionState as never,
    evidenceFreshness: body.evidenceFreshness as never,
    highestConviction: typeof body.highestConviction === "boolean" ? body.highestConviction : undefined,
    nextProof: typeof body.nextProof === "string" ? body.nextProof : undefined,
    invalidation: typeof body.invalidation === "string" ? body.invalidation : undefined,
  });
  return Response.json(updated);
}
