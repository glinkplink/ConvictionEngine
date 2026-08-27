import type { HyperliquidCandle } from "@/data/hyperliquid";
import type { PerpAnalysisPacket, PerpAnalysisTimeframe } from "@/data/perp-analysis";
import { getAppStateStore } from "@/db/app-state-store";
import { HyperliquidClient } from "@/lib/hyperliquid-client";
import { analysisCandleStart, buildPerpAnalysisPacket, PERP_ANALYSIS_INTERVALS } from "@/lib/perp-analysis";

const CACHE_MS = 30_000;
const cache = new Map<string, { expiresAt: number; packet: PerpAnalysisPacket }>();

export async function POST(request: Request) {
  try {
    const payload = await request.json() as { coin?: unknown; positionId?: unknown };
    if (typeof payload.coin !== "string" || !payload.coin.trim()) return Response.json({ error: "A Hyperliquid coin is required." }, { status: 400 });
    if (typeof payload.positionId !== "string" || !payload.positionId.trim()) return Response.json({ error: "A Hyperliquid position id is required." }, { status: 400 });
    const stored = await (await getAppStateStore()).readHyperliquidState();
    const snapshot = stored.lastGoodSnapshot;
    if (!snapshot) return Response.json({ error: "No current Hyperliquid snapshot is available for analysis." }, { status: 409 });
    const position = snapshot.positions.find((item) => item.id === payload.positionId && item.coin === payload.coin);
    if (!position) return Response.json({ error: "That Hyperliquid position is no longer open in the current CE snapshot." }, { status: 404 });
    const cacheKey = position.id;
    const cached = cache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) return Response.json(cached.packet, { headers: { "cache-control": "no-store" } });
    const client = new HyperliquidClient();
    const now = Date.now();
    const candles = Object.fromEntries(await Promise.all(PERP_ANALYSIS_INTERVALS.map(async (interval) => [interval, await client.getCandles(position.coin, interval, analysisCandleStart(interval, now), now)] as const))) as Record<PerpAnalysisTimeframe, HyperliquidCandle[]>;
    const packet = buildPerpAnalysisPacket(snapshot, position, candles);
    cache.set(cacheKey, { expiresAt: Date.now() + CACHE_MS, packet });
    return Response.json(packet, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Unable to assemble the read-only perp analysis packet." }, { status: 502 });
  }
}
