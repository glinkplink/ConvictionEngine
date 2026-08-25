import { calculateClosedCampaignPerformance } from "@/engine/perp-performance";
import { readTradeReviewDashboard } from "@/lib/trade-review-service";

export async function GET() {
  try {
    const dashboard = await readTradeReviewDashboard();
    return Response.json({
      performance: calculateClosedCampaignPerformance(dashboard.campaigns),
      lastSyncedAt: dashboard.lastSyncedAt,
    }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Failed to load Perps performance." }, { status: 500 });
  }
}
