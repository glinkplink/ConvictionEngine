import { loadPerpAnalysisPacket } from "@/lib/perp-analysis-service";

export async function POST(request: Request) {
  try {
    const payload = await request.json() as { coin?: unknown; positionId?: unknown };
    if (typeof payload.coin !== "string" || !payload.coin.trim()) return Response.json({ error: "A Hyperliquid coin is required." }, { status: 400 });
    if (typeof payload.positionId !== "string" || !payload.positionId.trim()) return Response.json({ error: "A Hyperliquid position id is required." }, { status: 400 });
    const result = await loadPerpAnalysisPacket(payload.coin.trim(), payload.positionId.trim());
    if (!result.ok) return Response.json({ error: result.error }, { status: result.status });
    return Response.json(result.packet, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Unable to assemble the read-only perp analysis packet." }, { status: 502 });
  }
}
