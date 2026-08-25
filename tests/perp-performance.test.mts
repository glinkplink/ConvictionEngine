import assert from "node:assert/strict";
import test from "node:test";
import type { TradeReviewCampaign } from "../data/trade-review.ts";
import { calculateClosedCampaignPerformance } from "../engine/perp-performance.ts";

function campaign(netResult: number | null, overrides: Partial<TradeReviewCampaign> = {}): TradeReviewCampaign {
  return {
    id: "campaign-" + Math.random(),
    accountAddress: "0x1",
    marketId: "SOL",
    side: "LONG",
    openedAt: "2026-08-01T00:00:00.000Z",
    closedAt: "2026-08-02T00:00:00.000Z",
    fillIds: [],
    events: [],
    startedBeforeCoverage: false,
    netResult,
    realizedPnl: netResult,
    fees: 0,
    resultR: null,
    reviewType: "RECONSTRUCTED",
    dataCompleteness: "FULL_REVIEW",
    ...overrides,
  };
}

test("closed-campaign performance uses only complete campaign origins", () => {
  const summary = calculateClosedCampaignPerformance([
    campaign(10),
    campaign(-4),
    campaign(0),
    campaign(50, { startedBeforeCoverage: true, dataCompleteness: "PARTIAL_REVIEW" }),
    campaign(25, { closedAt: null }),
    campaign(null),
  ]);

  assert.equal(summary.sampleSize, 3);
  assert.equal(summary.wins, 1);
  assert.equal(summary.losses, 1);
  assert.equal(summary.scratches, 1);
  assert.equal(summary.decisiveCampaigns, 2);
  assert.equal(summary.winRate, 0.5);
  assert.equal(summary.netRealized, 6);
  assert.equal(summary.grossProfit, 10);
  assert.equal(summary.grossLoss, 4);
  assert.equal(summary.profitFactor, 2.5);
  assert.equal(summary.averageOutcome, 2);
  assert.equal(summary.payoffRatio, 2.5);
  assert.equal(summary.excludedIncomplete, 1);
});

test("profit factor is infinite when complete history has wins but no losses", () => {
  const summary = calculateClosedCampaignPerformance([campaign(3), campaign(7)]);
  assert.equal(summary.winRate, 1);
  assert.equal(summary.profitFactor, Number.POSITIVE_INFINITY);
  assert.equal(summary.netRealized, 10);
});

test("empty complete history withholds performance ratios", () => {
  const summary = calculateClosedCampaignPerformance([
    campaign(12, { startedBeforeCoverage: true, dataCompleteness: "PARTIAL_REVIEW" }),
    campaign(5, { closedAt: null }),
  ]);
  assert.equal(summary.sampleSize, 0);
  assert.equal(summary.winRate, null);
  assert.equal(summary.netRealized, null);
  assert.equal(summary.profitFactor, null);
  assert.equal(summary.averageOutcome, null);
});
