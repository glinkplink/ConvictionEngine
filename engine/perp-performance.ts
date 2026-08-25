import type { TradeReviewCampaign } from "@/data/trade-review";

const SCRATCH_EPSILON = 1e-9;

export type PerpPerformanceSummary = {
  sampleSize: number;
  decisiveCampaigns: number;
  wins: number;
  losses: number;
  scratches: number;
  winRate: number | null;
  netRealized: number | null;
  grossProfit: number | null;
  grossLoss: number | null;
  profitFactor: number | null;
  averageOutcome: number | null;
  averageWin: number | null;
  averageLoss: number | null;
  payoffRatio: number | null;
  excludedIncomplete: number;
  coverageStart: string | null;
  coverageEnd: string | null;
};

function knownResult(campaign: TradeReviewCampaign): campaign is TradeReviewCampaign & { netResult: number } {
  return campaign.closedAt !== null && typeof campaign.netResult === "number" && Number.isFinite(campaign.netResult);
}

function mean(values: number[]): number | null {
  return values.length ? values.reduce((total, value) => total + value, 0) / values.length : null;
}

/**
 * Descriptive account performance from complete, closed fill campaigns only.
 * This is deliberately separate from behavioral and strategy-compliance grades.
 */
export function calculateClosedCampaignPerformance(campaigns: TradeReviewCampaign[]): PerpPerformanceSummary {
  const closedWithKnownResult = campaigns.filter(knownResult);
  const eligible = closedWithKnownResult.filter((campaign) =>
    !campaign.startedBeforeCoverage && campaign.dataCompleteness === "FULL_REVIEW"
  );
  const results = eligible.map((campaign) => campaign.netResult);
  const winningResults = results.filter((value) => value > SCRATCH_EPSILON);
  const losingResults = results.filter((value) => value < -SCRATCH_EPSILON);
  const scratches = results.length - winningResults.length - losingResults.length;
  const grossProfit = winningResults.length ? winningResults.reduce((total, value) => total + value, 0) : 0;
  const grossLoss = losingResults.length ? Math.abs(losingResults.reduce((total, value) => total + value, 0)) : 0;
  const averageWin = mean(winningResults);
  const averageLoss = losingResults.length ? Math.abs(mean(losingResults)!) : null;
  const decisiveCampaigns = winningResults.length + losingResults.length;
  const times = eligible.flatMap((campaign) => [campaign.openedAt, campaign.closedAt]).filter((value): value is string => value !== null).sort();

  return {
    sampleSize: eligible.length,
    decisiveCampaigns,
    wins: winningResults.length,
    losses: losingResults.length,
    scratches,
    winRate: decisiveCampaigns ? winningResults.length / decisiveCampaigns : null,
    netRealized: results.length ? results.reduce((total, value) => total + value, 0) : null,
    grossProfit: results.length ? grossProfit : null,
    grossLoss: results.length ? grossLoss : null,
    profitFactor: losingResults.length ? grossProfit / grossLoss : winningResults.length ? Number.POSITIVE_INFINITY : null,
    averageOutcome: mean(results),
    averageWin,
    averageLoss,
    payoffRatio: averageWin !== null && averageLoss !== null && averageLoss > 0 ? averageWin / averageLoss : null,
    excludedIncomplete: closedWithKnownResult.length - eligible.length,
    coverageStart: times[0] ?? null,
    coverageEnd: times.at(-1) ?? null,
  };
}
