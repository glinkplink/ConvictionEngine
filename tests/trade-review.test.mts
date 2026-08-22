import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { buildTradeReviewDashboard, reconstructCampaigns, reviewCampaign } from "../engine/trade-review.ts";
import type { TradeReviewFill, TradeReviewRecommendation } from "../data/trade-review.ts";
import { createSqliteTradeReviewStore } from "../db/trade-review-store.ts";
import { resetTradeReviewStore } from "../db/trade-review-store.ts";
import { closeSqliteConnection } from "../db/sqlite-connection.ts";
import { GET as tradeReviewGet, PUT as tradeReviewPut } from "../app/api/trade-review/route.ts";

const ACCOUNT = "0x1111111111111111111111111111111111111111";
const at = (minute: number) => `2026-08-22T10:${String(minute).padStart(2, "0")}:00.000Z`;

function fill(input: Partial<TradeReviewFill> & Pick<TradeReviewFill, "id" | "side" | "startPosition" | "closedPnl">): TradeReviewFill {
  return {
    accountAddress: ACCOUNT, marketId: "SOL", marketIdentityStatus: "RESOLVED", coin: "SOL", direction: null,
    price: 100, size: 1, fee: 0, feeToken: "USDC", occurredAt: at(0), source: "HYPERLIQUID", ...input,
  };
}

function recommendation(input: Partial<TradeReviewRecommendation> & Pick<TradeReviewRecommendation, "id" | "recordedAt" | "action">): TradeReviewRecommendation {
  return {
    accountAddress: ACCOUNT, marketId: "SOL", expiresAt: null, strategyVersion: "ce-perps-v1", setupClass: "RETEST_HOLD",
    entryZone: { low: 99, high: 101 }, structuralStop: 95, entryRisk: 10, campaignRisk: 10, bookRisk: 10,
    macroState: "B1", reasonCodes: [], responseWindowMs: 60_000, ...input,
  };
}

test("valid winning campaign is compliant regardless of outcome direction", () => {
  const fills = [fill({ id: "open", side: "BUY", startPosition: 0, closedPnl: 0, occurredAt: at(1) }), fill({ id: "close", side: "SELL", startPosition: 1, closedPnl: 10, occurredAt: at(4) })];
  const campaign = reconstructCampaigns(fills)[0];
  const review = reviewCampaign(campaign, [recommendation({ id: "entry", recordedAt: at(0), action: "ADD_NOW" }), recommendation({ id: "exit", recordedAt: at(3), action: "EXIT_INVALIDATED" })]);
  assert.equal(review.processGrade, "A");
  assert.equal(review.processClassification, "STRATEGY_COMPLIANT_RESULT");
  assert.equal(review.resultR, 1);
  assert.equal(review.deviations.length, 0);
});

test("valid loss is explicit and does not become a process error", () => {
  const fills = [fill({ id: "open", side: "BUY", startPosition: 0, closedPnl: 0, occurredAt: at(1) }), fill({ id: "close", side: "SELL", startPosition: 1, closedPnl: -10, occurredAt: at(4) })];
  const campaign = reconstructCampaigns(fills)[0];
  const review = reviewCampaign(campaign, [recommendation({ id: "entry", recordedAt: at(0), action: "ADD_NOW" }), recommendation({ id: "exit", recordedAt: at(3), action: "EXIT_INVALIDATED" })]);
  assert.equal(review.processGrade, "A");
  assert.equal(review.deviations.length, 0);
  assert.ok(review.strengths.some((finding) => finding.type === "VALID_LOSS"));
});

test("profitable chased entry remains a user process problem", () => {
  const fills = [fill({ id: "open", side: "BUY", startPosition: 0, closedPnl: 0, occurredAt: at(1), price: 104 }), fill({ id: "close", side: "SELL", startPosition: 1, closedPnl: 20, occurredAt: at(4) })];
  const campaign = reconstructCampaigns(fills)[0];
  const review = reviewCampaign(campaign, [recommendation({ id: "hold", recordedAt: at(0), action: "HOLD_NO_ADD", entryZone: null }), recommendation({ id: "exit", recordedAt: at(3), action: "EXIT_INVALIDATED" })]);
  assert.equal(review.processClassification, "USER_PROCESS_PROBLEM");
  assert.ok(review.deviations.some((finding) => finding.type === "CHASED_ENTRY"));
  assert.equal(review.resultR, 2);
});

test("add after a recorded structural-repair block is not classified from price alone", () => {
  const fills = [
    fill({ id: "open", side: "BUY", startPosition: 0, closedPnl: 0, occurredAt: at(1) }),
    fill({ id: "add", side: "BUY", startPosition: 1, closedPnl: 0, occurredAt: at(2), price: 96 }),
    fill({ id: "close", side: "SELL", startPosition: 2, closedPnl: -10, occurredAt: at(4), size: 2 }),
  ];
  const campaign = reconstructCampaigns(fills)[0];
  const review = reviewCampaign(campaign, [
    recommendation({ id: "entry", recordedAt: at(0), action: "ADD_NOW" }),
    recommendation({ id: "repair", recordedAt: at(1), action: "HOLD_NO_ADD", entryZone: null, reasonCodes: ["STRUCTURAL_REPAIR_REQUIRED"] }),
    recommendation({ id: "exit", recordedAt: at(3), action: "EXIT_INVALIDATED" }),
  ]);
  assert.ok(review.deviations.some((finding) => finding.type === "CHASED_ADD"));
  assert.ok(review.deviations.some((finding) => finding.type === "ADDED_WITHOUT_REPAIR"));
});

test("unresponded recorded invalidation is deterministic", () => {
  const campaign = reconstructCampaigns([fill({ id: "open", side: "BUY", startPosition: 0, closedPnl: 0, occurredAt: at(1) })])[0];
  const review = reviewCampaign(campaign, [
    recommendation({ id: "entry", recordedAt: at(0), action: "ADD_NOW" }),
    recommendation({ id: "invalid", recordedAt: at(2), action: "EXIT_INVALIDATED", responseWindowMs: 0 }),
  ]);
  assert.ok(review.deviations.some((finding) => finding.type === "IGNORED_INVALIDATION"));
});

test("legacy fills without CE state are reconstructed but never graded", () => {
  const campaign = reconstructCampaigns([fill({ id: "open", side: "BUY", startPosition: 0, closedPnl: 0, occurredAt: at(1) }), fill({ id: "close", side: "SELL", startPosition: 1, closedPnl: -5, occurredAt: at(3) })])[0];
  const review = reviewCampaign(campaign, []);
  assert.equal(review.reviewType, "RECONSTRUCTED");
  assert.equal(review.dataCompleteness, "INSUFFICIENT_HISTORICAL_CONTEXT");
  assert.equal(review.processGrade, "NOT_GRADED");
  assert.equal(review.deviations.length, 0);
});

test("mixed strategy versions fail closed rather than rewriting history", () => {
  const campaign = reconstructCampaigns([fill({ id: "open", side: "BUY", startPosition: 0, closedPnl: 0, occurredAt: at(1) }), fill({ id: "close", side: "SELL", startPosition: 1, closedPnl: 5, occurredAt: at(3) })])[0];
  const review = reviewCampaign(campaign, [recommendation({ id: "old", recordedAt: at(0), action: "ADD_NOW", strategyVersion: "ce-perps-v1" }), recommendation({ id: "new", recordedAt: at(2), action: "EXIT_INVALIDATED", strategyVersion: "ce-perps-v2" })]);
  assert.equal(review.processGrade, "NOT_GRADED");
  assert.ok(review.limitations.some((limit) => limit.includes("more than one strategy version")));
});

test("dashboard withholds recurring claims and process leak for ungradeable history", () => {
  const campaign = reconstructCampaigns([fill({ id: "open", side: "BUY", startPosition: 0, closedPnl: 0, occurredAt: at(1) })])[0];
  const review = reviewCampaign(campaign, []);
  const dashboard = buildTradeReviewDashboard([campaign], [review], [], at(5));
  assert.equal(dashboard.reviewedCampaigns, 0);
  assert.equal(dashboard.recurringMistakes.length, 0);
  assert.equal(dashboard.estimatedProcessLeakR, null);
});

test("fills, derived campaigns, reviews, and sync audit survive SQLite reopen", async () => {
  const originalPath = process.env.CE_DB_PATH;
  const originalPersistence = process.env.CE_PERSISTENCE;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ce-trade-review-"));
  try {
    process.env.CE_PERSISTENCE = "sqlite";
    process.env.CE_DB_PATH = path.join(dir, "review.sqlite");
    closeSqliteConnection();
    const fills = [fill({ id: "open", side: "BUY", startPosition: 0, closedPnl: 0, occurredAt: at(1) }), fill({ id: "close", side: "SELL", startPosition: 1, closedPnl: -5, occurredAt: at(3) })];
    const campaigns = reconstructCampaigns(fills);
    const reviews = campaigns.map((campaign) => reviewCampaign(campaign, []));
    const store = createSqliteTradeReviewStore();
    await store.upsertFills(fills);
    await store.replaceCampaigns(campaigns);
    await store.replaceReviews(reviews);
    await store.recordSync({ source: "HYPERLIQUID", fillsSeen: fills.length, details: { fixture: true } });
    closeSqliteConnection();
    const reopened = createSqliteTradeReviewStore();
    const state = await reopened.readData();
    assert.equal(state.fills.length, 2);
    assert.equal(state.campaigns.length, 1);
    assert.equal(state.reviews[0].processGrade, "NOT_GRADED");
    assert.ok(state.lastSyncedAt);
  } finally {
    closeSqliteConnection();
    fs.rmSync(dir, { recursive: true, force: true });
    if (originalPath === undefined) delete process.env.CE_DB_PATH;
    else process.env.CE_DB_PATH = originalPath;
    if (originalPersistence === undefined) delete process.env.CE_PERSISTENCE;
    else process.env.CE_PERSISTENCE = originalPersistence;
  }
});

test("Trade Review API persists structured recommendation history without prose interpretation", async () => {
  const originalPath = process.env.CE_DB_PATH;
  const originalPersistence = process.env.CE_PERSISTENCE;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ce-trade-review-api-"));
  try {
    process.env.CE_PERSISTENCE = "sqlite";
    process.env.CE_DB_PATH = path.join(dir, "review.sqlite");
    closeSqliteConnection(); resetTradeReviewStore();
    const initial = await tradeReviewGet();
    assert.equal(initial.status, 200);
    assert.equal((await initial.json()).totalCampaigns, 0);
    const saved = await tradeReviewPut(new Request("http://localhost/api/trade-review", {
      method: "PUT", headers: { "content-type": "application/json" },
      body: JSON.stringify({ recommendations: [{ ...recommendation({ id: "api-entry", recordedAt: at(0), action: "ADD_NOW" }) }] }),
    }));
    assert.equal(saved.status, 200);
    const state = await createSqliteTradeReviewStore().readData();
    assert.equal(state.recommendations.length, 1);
    assert.equal(state.recommendations[0].action, "ADD_NOW");
  } finally {
    closeSqliteConnection(); resetTradeReviewStore();
    fs.rmSync(dir, { recursive: true, force: true });
    if (originalPath === undefined) delete process.env.CE_DB_PATH;
    else process.env.CE_DB_PATH = originalPath;
    if (originalPersistence === undefined) delete process.env.CE_PERSISTENCE;
    else process.env.CE_PERSISTENCE = originalPersistence;
  }
});
