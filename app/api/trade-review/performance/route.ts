import { getAppStateStore } from "@/db/app-state-store";
import { calculateClosedCampaignPerformance } from "@/engine/perp-performance";
import { loadTradeReviewDashboardWithFillSync, resolveConfiguredHyperliquidAddress } from "@/lib/trade-review-service";

export async function GET() {
  try {
    const appState = await getAppStateStore();
    const stored = await appState.readHyperliquidState();
    const masterAddress = resolveConfiguredHyperliquidAddress(stored);
    const dashboard = await loadTradeReviewDashboardWithFillSync(undefined, masterAddress);
    return Response.json({
      performance: calculateClosedCampaignPerformance(dashboard.campaigns),
      lastSyncedAt: dashboard.lastSyncedAt,
      fillSyncStatus: dashboard.fillSync.status,
      fillSyncError: dashboard.fillSync.error,
      fillCoverage: dashboard.fillSync.coverage,
    }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Failed to load Perps performance." }, { status: 500 });
  }
}
