import { getAppStateStore } from "@/db/app-state-store";
import { getTradeReviewStore } from "@/db/trade-review-store";
import {
  parseTradeReviewRecommendation,
  readTradeReviewDashboard,
  recordTradeReviewRecommendations,
  syncTradeReviewHistory,
} from "@/lib/trade-review-service";

function configuredAddress(stored: { masterAddress: string; lastGoodSnapshot: { masterAddress: string } | null }): string | null {
  return stored.masterAddress.trim() || stored.lastGoodSnapshot?.masterAddress || process.env.HL_MASTER_ADDRESS?.trim() || process.env.HYPERLIQUID_MASTER_ADDRESS?.trim() || process.env.HYPERLIQUID_WALLET_ADDRESS?.trim() || null;
}

export async function GET() {
  try {
    return Response.json(await readTradeReviewDashboard(), { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Failed to load Trade Review." }, { status: 500 });
  }
}

/** Explicit, read-only Hyperliquid import plus local SQLite/D1 persistence. */
export async function POST() {
  try {
    const appState = await getAppStateStore();
    const stored = await appState.readHyperliquidState();
    const masterAddress = configuredAddress(stored);
    if (!masterAddress) return Response.json({ error: "Configure a Hyperliquid public account before importing Trade Review history." }, { status: 400 });
    const store = await getTradeReviewStore();
    return Response.json(await syncTradeReviewHistory({ masterAddress, store }), { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Failed to import Hyperliquid Trade Review history." }, { status: 500 });
  }
}

/** Future recommendation engine integration: accepts only structured CE records, never prose. */
export async function PUT(request: Request) {
  try {
    const payload = await request.json() as { recommendations?: unknown[] };
    if (!Array.isArray(payload.recommendations) || payload.recommendations.length === 0) {
      return Response.json({ error: "Provide one or more structured recommendations." }, { status: 400 });
    }
    const recommendations = payload.recommendations.map(parseTradeReviewRecommendation);
    const result = await recordTradeReviewRecommendations(recommendations);
    return Response.json({ ...result.dashboard, journal: result.journal }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Failed to record Trade Review recommendation history." }, { status: 400 });
  }
}
