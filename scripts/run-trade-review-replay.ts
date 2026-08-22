import { getTradeReviewStore } from "@/db/trade-review-store";
import { reconstructCampaigns } from "@/engine/trade-review";
import { replayStoredTradeReview, syncHistoricalReplayCandles } from "@/lib/trade-review-service";

const store = await getTradeReviewStore();
const before = await store.readData();
const campaigns = reconstructCampaigns(before.fills);
await store.replaceCampaigns(campaigns);

let candleSync = { requestedWindows: 0, importedCandles: 0, failures: [] as Array<{ market: string; interval: string; start: string; end: string; error: string }> };
if (!process.argv.includes("--no-fetch")) {
  candleSync = await syncHistoricalReplayCandles(campaigns, store);
}
await store.recordSync({ source: "HISTORICAL_REPLAY", fillsSeen: before.fills.length, details: { candleSync, noFetch: process.argv.includes("--no-fetch") } });
const dashboard = await replayStoredTradeReview(store);
const after = await store.readData();

console.log(JSON.stringify({
  fills: after.fills.length,
  campaigns: dashboard.totalCampaigns,
  preCoverageCampaigns: dashboard.campaigns.filter((campaign) => campaign.startedBeforeCoverage).length,
  contemporaneous: dashboard.reviews.filter((review) => review.reviewType === "CONTEMPORANEOUS").length,
  reconstructed: dashboard.reconstructedCampaigns,
  partialReconstructed: dashboard.partialReconstructedCampaigns,
  notGradable: dashboard.notGradableCampaigns,
  strategyVersion: dashboard.currentStrategyVersion,
  implementedRuleFamilies: dashboard.implementedRuleFamilies,
  maeMfeCampaigns: dashboard.maeMfeCampaigns,
  recurringMistakes: dashboard.recurringMistakes,
  strengths: dashboard.strengths,
  ruleCoverage: dashboard.ruleCoverage,
  rulePerformance: dashboard.rulePerformance,
  journalRecords: after.recommendations.length,
  tradeEventLinks: after.links.length,
  candleRecords: after.candles.length,
  candleSync: {
    requestedWindows: candleSync.requestedWindows,
    importedCandles: candleSync.importedCandles,
    failureCount: candleSync.failures.length,
    failureSample: candleSync.failures.slice(0, 20),
  },
}, null, 2));
