import type { HyperliquidCandle } from "@/data/hyperliquid";
import type { PerpAnalysisPacket, PerpAnalysisTimeframe } from "@/data/perp-analysis";
import { getAppStateStore } from "@/db/app-state-store";
import { HyperliquidClient } from "@/lib/hyperliquid-client";
import { analysisCandleStart, buildPerpAnalysisPacket, PERP_ANALYSIS_INTERVALS } from "@/lib/perp-analysis";

const CACHE_MS = 30_000;
const cache = new Map<string, { expiresAt: number; packet: PerpAnalysisPacket }>();

export type PerpAnalysisPacketLoad =
  | { ok: true; packet: PerpAnalysisPacket }
  | { ok: false; status: number; error: string };

export async function loadPerpAnalysisPacket(coin: string, positionId: string): Promise<PerpAnalysisPacketLoad> {
  const stored = await (await getAppStateStore()).readHyperliquidState();
  const snapshot = stored.lastGoodSnapshot;
  if (!snapshot) return { ok: false, status: 409, error: "No current Hyperliquid snapshot is available for analysis." };
  const position = snapshot.positions.find((item) => item.id === positionId && item.coin === coin);
  if (!position) return { ok: false, status: 404, error: "That Hyperliquid position is no longer open in the current CE snapshot." };
  const cached = cache.get(position.id);
  if (cached && cached.expiresAt > Date.now()) return { ok: true, packet: cached.packet };
  const client = new HyperliquidClient();
  const now = Date.now();
  const candles = Object.fromEntries(await Promise.all(PERP_ANALYSIS_INTERVALS.map(async (interval) => [interval, await client.getCandles(position.coin, interval, analysisCandleStart(interval, now), now)] as const))) as Record<PerpAnalysisTimeframe, HyperliquidCandle[]>;
  const packet = buildPerpAnalysisPacket(snapshot, position, candles);
  cache.set(position.id, { expiresAt: Date.now() + CACHE_MS, packet });
  return { ok: true, packet };
}
