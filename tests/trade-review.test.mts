import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type { ReplayCandle, ReplayInterval, TradeReview, TradeReviewFill, TradeReviewRecommendation } from "../data/trade-review.ts";
import type { HyperliquidAccountSnapshot } from "../data/hyperliquid.ts";
import { buildTradeReviewDashboard, reconstructCampaigns, reviewCampaign, stableFingerprint } from "../engine/trade-review.ts";
import { buildReplayMarketState, decisionIsValid, evaluatePerpState, type PerpStrategyPolicy, REPLAY_INTERVALS } from "../engine/perp-strategy.ts";
import { createSqliteTradeReviewStore, resetTradeReviewStore } from "../db/trade-review-store.ts";
import { closeSqliteConnection } from "../db/sqlite-connection.ts";
import { parseTradeReviewRecommendation, readTradeReviewDashboard, recordLiveSnapshotDecisions } from "../lib/trade-review-service.ts";
import { GET as tradeReviewGet, PUT as tradeReviewPut } from "../app/api/trade-review/route.ts";

const ACCOUNT = "0x1111111111111111111111111111111111111111";
const BASE = Date.parse("2026-08-22T10:00:00.000Z");
const at = (minute: number) => new Date(BASE + minute * 60_000).toISOString();
const POLICY: PerpStrategyPolicy = { version: "test-defined-v1", configVersion: "test-defined-v1.0", htfScoreThreshold: 0.6, extensionAtrThreshold: 1, entryZoneAtrWidth: 0.25, swingAcceptanceBars: 1 };

function fill(input: Partial<TradeReviewFill> & Pick<TradeReviewFill, "id" | "side" | "startPosition" | "closedPnl">): TradeReviewFill {
  return { accountAddress: ACCOUNT, marketId: "SOL", marketIdentityStatus: "RESOLVED", coin: "SOL", direction: null,
    price: 100, size: 1, fee: 0, feeToken: "USDC", occurredAt: at(0), source: "HYPERLIQUID", ...input };
}
function recommendation(input: Partial<TradeReviewRecommendation> & Pick<TradeReviewRecommendation, "id" | "recordedAt" | "action">): TradeReviewRecommendation {
  const base = {
    accountAddress: ACCOUNT, marketId: "SOL", side: "LONG" as const, campaignId: null, validFrom: input.recordedAt,
    expiresAt: null, cancelledAt: null, strategyVersion: "ce-perps-v1", strategyConfigVersion: "ce-perps-v1-open-policy",
    setupClass: "RETEST_HOLD" as const, entryZone: { low: 99, high: 101 }, momentumTrigger: null, structuralStop: 95,
    structuralInvalidation: "4H structure", targets: [], partialPct: null, accountValue: 1_000, positionRisk: 10,
    entryRisk: 10, campaignRisk: 10, bookRisk: 10, incrementalRisk: 10, macroState: "B1", marketContext: null,
    reasonCodes: [], blockingReasonCodes: [], cancellationConditions: [], responseWindowMs: 60_000,
  };
  const value = { ...base, ...input };
  return { ...value, fingerprint: input.fingerprint ?? stableFingerprint({ ...value, id: undefined, recordedAt: undefined, validFrom: undefined, expiresAt: undefined, cancelledAt: undefined }) };
}
function candles({ future = false, repair = false }: { future?: boolean; repair?: boolean } = {}): ReplayCandle[] {
  const result: ReplayCandle[] = [];
  for (const interval of REPLAY_INTERVALS) {
    const duration: Record<ReplayInterval, number> = { "15m": 900_000, "30m": 1_800_000, "1h": 3_600_000, "4h": 14_400_000, "1d": 86_400_000, "1w": 604_800_000 };
    for (let index = 0; index < 26; index += 1) {
      const closed = BASE - (25 - index) * duration[interval] - 1;
      const close = 90 + index * 0.4;
      result.push({ marketId: "SOL", interval, startedAt: new Date(closed - duration[interval] + 1).toISOString(), closedAt: new Date(closed).toISOString(),
        open: close - 0.2, high: close + 0.5, low: close - 0.5, close, volume: 1, trades: 1 });
    }
  }
  if (repair) {
    const execution = result.filter((item) => item.interval === "15m");
    const priorLow = Math.min(...execution.slice(-23, -3).map((item) => item.low!));
    execution.at(-2)!.low = priorLow - 1; execution.at(-2)!.close = priorLow - 0.2;
    execution.at(-1)!.low = priorLow - 0.1; execution.at(-1)!.close = priorLow + 0.5;
  }
  if (future) result.push({ marketId: "SOL", interval: "15m", startedAt: at(5), closedAt: at(20), open: 100, high: 1_000, low: 1, close: 999, volume: 1, trades: 1 });
  return result;
}

test("campaign reconstruction preserves side and pre-coverage origin", () => {
  const campaigns = reconstructCampaigns([
    fill({ id: "pre", side: "BUY", startPosition: 1, closedPnl: 0, occurredAt: at(1) }),
    fill({ id: "pre-close", side: "SELL", startPosition: 2, size: 2, closedPnl: 2, occurredAt: at(2) }),
  ]);
  assert.equal(campaigns.length, 1); assert.equal(campaigns[0].side, "LONG"); assert.equal(campaigns[0].startedBeforeCoverage, true);
});

test("no lookahead: changing future candles cannot change an earlier replay decision", () => {
  const input = { side: "LONG" as const, eventKind: "ENTRY" as const, eventPrice: 100, lastEntryPrice: null, positionBefore: 0,
    accountValue: 1_000, positionRisk: 10, campaignRisk: 10, bookRisk: 10, macroState: "B1" };
  const before = evaluatePerpState({ ...input, marketState: buildReplayMarketState(candles(), at(1)) }, POLICY);
  const after = evaluatePerpState({ ...input, marketState: buildReplayMarketState(candles({ future: true }), at(1)) }, POLICY);
  assert.deepEqual(after, before);
});

test("valid loss is explicit and outcome does not become a process error", () => {
  const campaign = reconstructCampaigns([
    fill({ id: "open", side: "BUY", startPosition: 0, closedPnl: 0, occurredAt: at(1) }),
    fill({ id: "close", side: "SELL", startPosition: 1, closedPnl: -10, occurredAt: at(4) }),
  ])[0];
  const review = reviewCampaign(campaign, [
    recommendation({ id: "entry", recordedAt: at(0), action: "ADD_NOW" }),
    recommendation({ id: "exit", recordedAt: at(3), action: "EXIT_INVALIDATED" }),
  ], { candles: candles(), reviewedAt: at(10) });
  assert.equal(review.processGrade, "A"); assert.equal(review.processClassification, "VALID_LOSS");
  assert.ok(review.strengths.some((item) => item.type === "VALID_LOSS"));
});

test("valid fills receive a behavioral grade even when Strategy Compliance is not gradable", () => {
  const campaign = reconstructCampaigns([
    fill({ id: "open", side: "BUY", startPosition: 0, closedPnl: 0, occurredAt: at(1), price: 100 }),
    fill({ id: "close", side: "SELL", startPosition: 1, closedPnl: -5, occurredAt: at(4), price: 99 }),
  ])[0];
  const review = reviewCampaign(campaign, [], { reviewedAt: at(10) });
  assert.equal(review.processGrade, "NOT_GRADABLE");
  assert.notEqual(review.behavioral.grade, "INSUFFICIENT_EVIDENCE");
  assert.equal(review.behavioral.grade, "C");
  assert.equal(review.behavioral.evidenceCoverage.find((item) => item.area === "STOP_COMPLIANCE")?.status, "UNAVAILABLE");
});

test("behavioral grade does not use campaign P&L", () => {
  const profitable = reconstructCampaigns([
    fill({ id: "win-open", side: "BUY", startPosition: 0, closedPnl: 0, occurredAt: at(1), price: 100 }),
    fill({ id: "win-close", side: "SELL", startPosition: 1, closedPnl: 100, occurredAt: at(4), price: 101 }),
  ])[0];
  const losing = reconstructCampaigns([
    fill({ id: "loss-open", side: "BUY", startPosition: 0, closedPnl: 0, occurredAt: at(1), price: 100 }),
    fill({ id: "loss-close", side: "SELL", startPosition: 1, closedPnl: -100, occurredAt: at(4), price: 101 }),
  ])[0];
  const winningReview = reviewCampaign(profitable, [], { candles: candles(), reviewedAt: at(10) });
  const losingReview = reviewCampaign(losing, [], { candles: candles(), reviewedAt: at(10) });
  assert.equal(winningReview.behavioral.grade, losingReview.behavioral.grade);
  assert.deepEqual(winningReview.behavioral.findings.map(({ type, severity, score, values }) => ({ type, severity, score, values })), losingReview.behavioral.findings.map(({ type, severity, score, values }) => ({ type, severity, score, values })));
});

test("behavioral findings create a deterministic per-campaign grade and Common Mistakes aggregates", () => {
  const campaign = reconstructCampaigns([
    fill({ id: "open", side: "BUY", startPosition: 0, closedPnl: 0, occurredAt: at(1), price: 100 }),
    fill({ id: "adverse-add", side: "BUY", startPosition: 1, closedPnl: 0, occurredAt: at(2), price: 90 }),
    fill({ id: "repeat-adverse-add", side: "BUY", startPosition: 2, closedPnl: 0, occurredAt: at(3), price: 80 }),
    fill({ id: "close", side: "SELL", startPosition: 3, size: 3, closedPnl: 10, occurredAt: at(4), price: 100 }),
  ])[0];
  const review = reviewCampaign(campaign, [], { candles: candles(), reviewedAt: at(10), historicalCampaigns: [campaign] });
  assert.equal(review.behavioral.grade, "D");
  assert.ok(review.behavioral.findings.some((item) => item.type === "ADDED_WHILE_LOSING" && item.severity === "MINOR_MISTAKE"));
  assert.ok(review.behavioral.findings.some((item) => item.type === "REPEATED_ADVERSE_EXPANSION" && item.severity === "MAJOR_MISTAKE"));
  const dashboard = buildTradeReviewDashboard([campaign], [review], [], at(20));
  assert.equal(dashboard.behavioralGradedCampaigns, 1);
  assert.equal(dashboard.behavioralGradeDistribution.find((item) => item.grade === "D")?.campaignCount, 1);
  assert.ok(dashboard.behavioralMistakes.some((item) => item.type === "REPEATED_ADVERSE_EXPANSION"));
});

test("reading stored historical campaigns upgrades them to the behavioral-review version", async () => {
  await withDatabase("behavioral-upgrade", async (store) => {
    const fills = [
      fill({ id: "open", side: "BUY", startPosition: 0, closedPnl: 0, occurredAt: at(1), price: 100 }),
      fill({ id: "close", side: "SELL", startPosition: 1, closedPnl: -5, occurredAt: at(4), price: 99 }),
    ];
    const campaign = reconstructCampaigns(fills)[0];
    const oldReview = { ...reviewCampaign(campaign, [], { reviewedAt: at(10) }), id: `legacy:${campaign.id}`, inputFingerprint: "legacy", reviewEngineVersion: "trade-review-v2.0.0", behavioral: undefined } as unknown as TradeReview;
    await store.upsertFills(fills); await store.replaceCampaigns([campaign]); await store.insertReviews([oldReview]);
    const dashboard = await readTradeReviewDashboard(store);
    assert.equal(dashboard.behavioralGradedCampaigns, 1);
    assert.equal(dashboard.reviews[0].behavioral.grade, "C");
  });
});

test("profitable chased entry remains a process violation", () => {
  const campaign = reconstructCampaigns([
    fill({ id: "open", side: "BUY", startPosition: 0, closedPnl: 0, occurredAt: at(1), price: 104 }),
    fill({ id: "close", side: "SELL", startPosition: 1, closedPnl: 20, occurredAt: at(4) }),
  ])[0];
  const review = reviewCampaign(campaign, [
    recommendation({ id: "hold", recordedAt: at(0), action: "HOLD_NO_ADD", entryZone: null }),
    recommendation({ id: "exit", recordedAt: at(3), action: "EXIT_INVALIDATED" }),
  ], { candles: candles(), reviewedAt: at(10) });
  assert.ok(review.deviations.some((item) => item.type === "CHASED_ENTRY"));
  assert.equal(review.processClassification, "PROCESS_VIOLATION_PROFITABLE_OUTCOME");
});

test("historical replay identifies configured chased entry and chased add", () => {
  const campaign = reconstructCampaigns([
    fill({ id: "open", side: "BUY", startPosition: 0, closedPnl: 0, occurredAt: at(1), price: 120 }),
    fill({ id: "add", side: "BUY", startPosition: 1, closedPnl: 0, occurredAt: at(2), price: 125 }),
  ])[0];
  const review = reviewCampaign(campaign, [], { candles: candles(), reviewedAt: at(10), strategyPolicy: POLICY });
  assert.ok(review.deviations.some((item) => item.type === "CHASED_ENTRY"));
  assert.ok(review.deviations.some((item) => item.type === "CHASED_ADD"));
});

test("configured repaired adverse add is compliant", () => {
  const campaign = reconstructCampaigns([
    fill({ id: "open", side: "BUY", startPosition: 0, closedPnl: 0, occurredAt: at(1), price: 92 }),
    fill({ id: "add", side: "BUY", startPosition: 1, closedPnl: 0, occurredAt: at(2), price: 91 }),
  ])[0];
  const review = reviewCampaign(campaign, [], { candles: candles({ repair: true }), reviewedAt: at(10), strategyPolicy: POLICY });
  assert.ok(!review.deviations.some((item) => item.type === "ADDED_WITHOUT_REPAIR"));
  assert.ok(review.strengths.some((item) => item.type === "VALID_REENTRY_AFTER_FAILED_ATTEMPT"));
});

test("HTF conflict is deterministic", () => {
  const bearish = candles().map((item) => ({ ...item, close: item.close === null ? null : 200 - item.close, open: item.open === null ? null : 200 - item.open }));
  const campaign = reconstructCampaigns([fill({ id: "open", side: "BUY", startPosition: 0, closedPnl: 0, occurredAt: at(1) })])[0];
  const review = reviewCampaign(campaign, [], { candles: bearish, reviewedAt: at(10), strategyPolicy: POLICY });
  assert.ok(review.deviations.some((item) => item.type === "ENTERED_AGAINST_HTF"));
});

test("LONG recommendation never binds to SHORT campaign", () => {
  const campaign = reconstructCampaigns([fill({ id: "open", side: "SELL", startPosition: 0, closedPnl: 0, occurredAt: at(1) })])[0];
  const review = reviewCampaign(campaign, [recommendation({ id: "long", recordedAt: at(0), action: "ADD_NOW" })], { candles: candles(), reviewedAt: at(10) });
  assert.notEqual(review.reviewType, "CONTEMPORANEOUS");
});

test("partial historical coverage and missing stops are explicit", () => {
  const campaign = reconstructCampaigns([
    fill({ id: "pre", side: "BUY", startPosition: 1, closedPnl: 0, occurredAt: at(1) }),
    fill({ id: "close", side: "SELL", startPosition: 2, size: 2, closedPnl: -5, occurredAt: at(3) }),
  ])[0];
  const review = reviewCampaign(campaign, [], { candles: candles(), reviewedAt: at(10) });
  assert.equal(review.reviewType, "PARTIAL_RECONSTRUCTED");
  assert.equal(review.coverage.find((item) => item.ruleId === "STOP_MANAGEMENT")?.state, "DATA_MISSING");
});

test("same historical input produces the same semantic replay result", () => {
  const campaign = reconstructCampaigns([fill({ id: "open", side: "BUY", startPosition: 0, closedPnl: 0, occurredAt: at(1) })])[0];
  const first = reviewCampaign(campaign, [], { candles: candles(), reviewedAt: at(10) });
  const second = reviewCampaign(campaign, [], { candles: candles(), reviewedAt: at(10) });
  assert.deepEqual(second, first);
});

test("recommendation parser requires side and deterministic validity", () => {
  assert.throws(() => parseTradeReviewRecommendation({ ...recommendation({ id: "bad", recordedAt: at(0), action: "HOLD" }), side: undefined }), /side/);
  const value = recommendation({ id: "valid", recordedAt: at(0), action: "HOLD", expiresAt: at(2), cancellationConditions: ["ZONE_FAILED"] });
  assert.equal(decisionIsValid(value, "LONG", at(1)), true);
  assert.equal(decisionIsValid(value, "SHORT", at(1)), false);
  assert.equal(decisionIsValid(value, "LONG", at(3)), false);
  assert.equal(decisionIsValid(value, "LONG", at(1), ["ZONE_FAILED"]), false);
});

test("journal is immutable, suppresses duplicate polls, and writes changed or expired decisions", async () => {
  await withDatabase("journal", async (store) => {
    const first = recommendation({ id: "one", recordedAt: at(0), action: "HOLD", expiresAt: at(2) });
    assert.deepEqual(await store.insertRecommendations([first]), { inserted: 1, suppressed: 0 });
    assert.deepEqual(await store.insertRecommendations([{ ...first, id: "two", recordedAt: at(1), validFrom: at(1) }]), { inserted: 0, suppressed: 1 });
    const changed = recommendation({ id: "three", recordedAt: at(1), validFrom: at(1), action: "PROTECT", expiresAt: at(2) });
    assert.deepEqual(await store.insertRecommendations([changed]), { inserted: 1, suppressed: 0 });
    const expired = recommendation({ id: "four", recordedAt: at(3), validFrom: at(3), action: "PROTECT", expiresAt: at(5) });
    assert.deepEqual(await store.insertRecommendations([expired]), { inserted: 1, suppressed: 0 });
    await assert.rejects(() => store.insertRecommendations([{ ...first, action: "EXIT_INVALIDATED" }]), /Immutable recommendation conflict/);
  });
});

test("live snapshot decisions record side, suppress polls, and renew after expiry", async () => {
  await withDatabase("live-journal", async (store) => {
    const snapshot = {
      refreshedAt: at(0),
      positions: [{ accountId: "master", accountAddress: ACCOUNT, marketId: "SOL", side: "LONG", size: 1, markPrice: 100, entryPrice: 90 }],
      accountStates: [{ accountId: "master", accountValue: 1_000 }],
    } as unknown as HyperliquidAccountSnapshot;
    assert.deepEqual(await recordLiveSnapshotDecisions(snapshot, store), { inserted: 1, suppressed: 0 });
    assert.deepEqual(await recordLiveSnapshotDecisions({ ...snapshot, refreshedAt: at(1) }, store), { inserted: 0, suppressed: 1 });
    assert.deepEqual(await recordLiveSnapshotDecisions({ ...snapshot, refreshedAt: at(6) }, store), { inserted: 1, suppressed: 0 });
    const data = await store.readData();
    assert.equal(data.recommendations.length, 2); assert.equal(data.recommendations[0].side, "LONG");
    assert.equal(data.recommendations[0].action, "MANUAL_REVIEW");
  });
});

test("fills, candles, versioned reviews, journal, and links survive SQLite reopen", async () => {
  await withDatabase("restart", async (store, dbPath) => {
    const fills = [fill({ id: "open", side: "BUY", startPosition: 0, closedPnl: 0, occurredAt: at(1) })];
    const campaign = reconstructCampaigns(fills)[0]; const decision = recommendation({ id: "entry", recordedAt: at(0), action: "ADD_NOW" });
    await store.upsertFills(fills); await store.replaceCampaigns([campaign]); await store.upsertCandles(candles()); await store.insertRecommendations([decision]);
    const review = reviewCampaign(campaign, [decision], { candles: candles(), reviewedAt: at(10) });
    await store.insertReviews([review]); await store.insertLinks([{ tradeEventId: "open", recommendationId: "entry", linkedAt: at(10) }]);
    closeSqliteConnection(); process.env.CE_DB_PATH = dbPath;
    const state = await createSqliteTradeReviewStore().readData();
    assert.equal(state.fills.length, 1); assert.ok(state.candles.length); assert.equal(state.reviews.length, 1);
    assert.equal(state.recommendations[0].side, "LONG"); assert.equal(state.links[0].recommendationId, "entry");
  });
});

test("Trade Review API records immutable structured decision history", async () => {
  await withDatabase("api", async () => {
    resetTradeReviewStore(); const initial = await tradeReviewGet(); assert.equal(initial.status, 200);
    const saved = await tradeReviewPut(new Request("http://localhost/api/trade-review", {
      method: "PUT", headers: { "content-type": "application/json" },
      body: JSON.stringify({ recommendations: [recommendation({ id: "api-entry", recordedAt: at(0), action: "ADD_NOW" })] }),
    }));
    assert.equal(saved.status, 200); const body = await saved.json(); assert.equal(body.journal.inserted, 1);
    const state = await createSqliteTradeReviewStore().readData(); assert.equal(state.recommendations.length, 1); assert.equal(state.recommendations[0].side, "LONG");
  });
});

test("dashboard reports review modes, coverage, and MAE/MFE without inventing leak", () => {
  const campaign = reconstructCampaigns([
    fill({ id: "open", side: "BUY", startPosition: 0, closedPnl: 0, occurredAt: at(1) }),
    fill({ id: "close", side: "SELL", startPosition: 1, closedPnl: 5, occurredAt: at(4) }),
  ])[0];
  const review = reviewCampaign(campaign, [], { candles: candles({ future: true }), reviewedAt: at(10) });
  const dashboard = buildTradeReviewDashboard([campaign], [review], [], at(20));
  assert.equal(dashboard.totalCampaigns, 1); assert.equal(dashboard.partialReconstructedCampaigns, 1);
  assert.equal(dashboard.estimatedProcessLeakR, null); assert.ok(dashboard.maeMfeCampaigns >= 0);
});

async function withDatabase(name: string, run: (store: ReturnType<typeof createSqliteTradeReviewStore>, dbPath: string) => Promise<void>) {
  const originalPath = process.env.CE_DB_PATH; const originalPersistence = process.env.CE_PERSISTENCE;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `ce-trade-review-${name}-`)); const dbPath = path.join(dir, "review.sqlite");
  try {
    process.env.CE_PERSISTENCE = "sqlite"; process.env.CE_DB_PATH = dbPath; closeSqliteConnection(); resetTradeReviewStore();
    delete process.env.HL_MASTER_ADDRESS; delete process.env.HYPERLIQUID_MASTER_ADDRESS; delete process.env.HYPERLIQUID_WALLET_ADDRESS;
    await run(createSqliteTradeReviewStore(), dbPath);
  } finally {
    closeSqliteConnection(); resetTradeReviewStore(); fs.rmSync(dir, { recursive: true, force: true });
    if (originalPath === undefined) delete process.env.CE_DB_PATH; else process.env.CE_DB_PATH = originalPath;
    if (originalPersistence === undefined) delete process.env.CE_PERSISTENCE; else process.env.CE_PERSISTENCE = originalPersistence;
  }
}
