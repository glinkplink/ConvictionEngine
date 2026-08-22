import { getTradeReviewStore } from "@/db/trade-review-store";
import { buildTradeReviewDashboard } from "@/engine/trade-review";

const store = await getTradeReviewStore();
const data = await store.readData();
const dashboard = buildTradeReviewDashboard(data.campaigns, data.reviews, data.recommendations, data.lastSyncedAt);
console.log(JSON.stringify({
  fills: data.fills.length,
  fillCoverage: {
    oldest: data.fills.map((fill) => fill.occurredAt).filter(Boolean).sort()[0] ?? null,
    newest: data.fills.map((fill) => fill.occurredAt).filter(Boolean).sort().at(-1) ?? null,
  },
  campaigns: dashboard.totalCampaigns,
  preCoverageCampaigns: dashboard.campaigns.filter((campaign) => campaign.startedBeforeCoverage).length,
  reconstructed: dashboard.reconstructedCampaigns,
  partialReconstructed: dashboard.partialReconstructedCampaigns,
  notGradable: dashboard.notGradableCampaigns,
  candleRecords: data.candles.length,
  maeMfeCampaigns: dashboard.maeMfeCampaigns,
  decisions: data.recommendations.length,
  decisionSides: [...new Set(data.recommendations.map((item) => item.side))],
  strategyVersions: [...new Set(data.reviews.map((item) => item.strategyVersion).filter(Boolean))],
  immutableReviewRecords: data.reviews.length,
  links: data.links.length,
  ruleCoverage: dashboard.ruleCoverage,
  recurringMistakes: dashboard.recurringMistakes,
  strengths: dashboard.strengths,
  rulePerformance: dashboard.rulePerformance,
}, null, 2));
