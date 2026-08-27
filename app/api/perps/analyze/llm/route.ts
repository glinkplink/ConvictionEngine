import { PerpLlmError } from "@/data/perp-llm-analysis";
import { loadPerpAnalysisPacket } from "@/lib/perp-analysis-service";
import { analyzePerpWithCodex } from "@/lib/perp-llm-analysis";

export async function POST(request: Request) {
  try {
    const payload = await request.json() as { coin?: unknown; positionId?: unknown; refresh?: unknown };
    if (typeof payload.coin !== "string" || !payload.coin.trim()) return Response.json({ error: "A Hyperliquid coin is required.", code: "PACKET_UNAVAILABLE" }, { status: 400 });
    if (typeof payload.positionId !== "string" || !payload.positionId.trim()) return Response.json({ error: "A Hyperliquid position id is required.", code: "PACKET_UNAVAILABLE" }, { status: 400 });
    const loaded = await loadPerpAnalysisPacket(payload.coin.trim(), payload.positionId.trim());
    if (!loaded.ok) return Response.json({ error: loaded.error, code: "PACKET_UNAVAILABLE" }, { status: loaded.status });
    const result = await analyzePerpWithCodex(loaded.packet, { refresh: payload.refresh === true });
    return Response.json(result, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    if (error instanceof PerpLlmError) {
      return Response.json({ error: error.message, code: error.code }, { status: error.httpStatus });
    }
    return Response.json({
      error: error instanceof Error ? error.message : "Unable to complete Codex analysis.",
      code: "CODEX_UNAVAILABLE",
    }, { status: 502 });
  }
}
