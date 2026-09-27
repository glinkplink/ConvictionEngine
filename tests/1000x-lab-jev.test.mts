import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { assessLabMarket } from "../engine/thousandx-lab/assessment.ts";
import { FOUR_H_MS, type LabCandle } from "../engine/thousandx-lab/indicators.ts";
import type { LabLevelSnapshot } from "../engine/thousandx-lab/levels.ts";
import { JEV_RUBRIC_VERSION, JEV_SUM_TOLERANCE, collectJev, marketEvidenceHash, observationKey, parseJevResponse, projectJevEvidence } from "../lib/thousandx-lab/jev.ts";

const START = Date.parse("2026-01-01T00:00:00.000Z");

function candles(): { candles: LabCandle[]; now: Date } {
  const rows = Array.from({ length: 30 }, (_, index) => ({
    timeMs: START + index * FOUR_H_MS,
    open: 96, high: 98, low: 92, close: 96, volume: 100,
  }));
  rows[4] = { ...rows[4], high: 160 };
  rows[22] = { ...rows[22], high: 100 };
  rows[29] = { ...rows[29], high: 104, close: 99 };
  return { candles: rows, now: new Date(rows[29].timeMs + FOUR_H_MS + 60_000) };
}

function snapshot(rows: LabCandle[], overrides: Partial<LabLevelSnapshot> = {}): LabLevelSnapshot {
  return {
    mark: 99, funding: 0.0001, openInterest: 1000, oiStalled: false, atr4h: 10, regime: "bull", btcRegime: "bull",
    relReturn7d: 0.01, relReturn20d: 0.02, volumeRatio4h: 1, candles4h: rows, displaySymbol: "ETH", ...overrides,
  };
}

function choice(labels: string[], winner: string, confidence = 0.81) {
  const probabilities = Object.fromEntries(labels.map((label) => [label, label === winner ? 1 : 0]));
  return { type: "choice", choice: winner, probabilities, confidence };
}

test("choice answers keep the official shape and reject manufactured probabilities", () => {
  const questions = {
    department: {
      type: "choice" as const,
      instructions: "Which team should handle this?",
      criteria: { billing: "Payments", technical: "Bugs", sales: "Pricing" },
    },
  };
  const official = {
    model: "jev-1.13.0",
    answers: {
      department: { type: "choice", choice: "billing", probabilities: { billing: 0.88, technical: 0.12, sales: 0 }, confidence: 0.81 },
    },
    usage: { input_tokens: 318, output_tokens: 34 },
  };
  const parsed = parseJevResponse(official, questions);
  assert.equal(parsed?.model, "jev-1.13.0");
  assert.equal(parsed?.answers[0]?.choice, "billing");
  assert.equal(parsed?.answers[0]?.probabilities.technical, 0.12);
  assert.ok(Math.abs(Object.values(parsed?.answers[0]?.probabilities ?? {}).reduce((sum, value) => sum + value, 0) - 1) <= JEV_SUM_TOLERANCE);
  const drifted = parseJevResponse({
    model: "jev-1.13.0",
    answers: { department: { type: "choice", choice: "billing", probabilities: { billing: 0.5, technical: 0.5, sales: 0.2 }, confidence: 0.2 } },
  }, questions);
  assert.equal(drifted?.answers.length, 0);
  assert.deepEqual(drifted?.rejected, ["department"]);
  assert.equal(parseJevResponse({ model: "jev-1.13.0", answers: { department: "billing" } }, questions)?.answers.length, 0);
  assert.equal(parseJevResponse({ model: "jev-1.13.0", answers: { department: { type: "label", label: "billing" } } }, questions)?.answers.length, 0);
});

test("a partial response keeps valid answers and does not fill the malformed one", async () => {
  const { candles: rows, now } = candles();
  const assessment = assessLabMarket(snapshot(rows), now, { network: "mainnet", marketId: "ETH", dex: "", coin: "ETH", displaySymbol: "ETH", evidenceAsOf: now.toISOString() });
  const projected = projectJevEvidence(assessment);
  const ids = Object.keys(projected.questions);
  assert.equal(ids.includes("setup_integrity"), false);
  assert.equal(projected.availability.find((item) => item.id === "setup_integrity")?.availability, "DEFERRED");
  const answers: Record<string, unknown> = {};
  for (const id of ids) {
    const labels = Object.keys(projected.questions[id].criteria);
    answers[id] = choice(labels, labels[0]);
  }
  const broken = ids[0];
  answers[broken] = { type: "choice", choice: "NOPE", probabilities: { NOPE: 1 }, confidence: 1 };
  const collected = await collectJev({
    apiKey: "test-key",
    state: projected.state,
    questions: projected.questions,
    availability: projected.availability,
    timeoutMs: 1000,
    fetchImpl: async () => Response.json({ model: "jev-1.13.0", answers, usage: { input_tokens: 10, output_tokens: 10 } }),
  });
  assert.equal(collected.status, "PARTIAL");
  assert.equal(collected.answers.some((answer) => answer.id === broken), false);
  assert.equal(collected.answers.length, ids.length - 1);
  assert.equal(collected.requestedModel, "jev-latest");
  assert.equal(collected.resolvedModel, "jev-1.13.0");
  const serialized = JSON.stringify(projected.state);
  assert.equal(serialized.includes("accountAddress"), false);
  assert.equal(serialized.includes("ACTIONABLE"), false);
  assert.equal(serialized.includes("PASS"), false);
});

test("no candidate skips setup integrity, and missing open interest is not neutral", () => {
  const { candles: rows, now } = candles();
  const mixed = assessLabMarket(snapshot(rows, { regime: "mixed" }), now);
  const projected = projectJevEvidence(mixed);
  assert.equal(Object.keys(projected.questions).includes("setup_integrity"), false);
  assert.equal(projected.availability.find((item) => item.id === "setup_integrity")?.availability, "DEFERRED");
  const missingOi = projectJevEvidence(assessLabMarket(snapshot(rows, { openInterest: null, oiStalled: null }), now));
  const positioning = missingOi.availability.find((item) => item.id === "positioning_quality");
  assert.equal(positioning?.availability, "SKIPPED");
  assert.match(positioning?.reason ?? "", /not a neutral/);
  assert.equal(projected.availability.find((item) => item.id === "market_context_quality")?.availability, "DEFERRED");
});

test("missing evidence stays partial, and a different model is a different observation", async () => {
  const { candles: rows, now } = candles();
  const missingOi = projectJevEvidence(assessLabMarket(snapshot(rows, { openInterest: null, oiStalled: null }), now));
  assert.equal(missingOi.availability.find((item) => item.id === "positioning_quality")?.availability, "SKIPPED");
  const answers: Record<string, unknown> = {};
  for (const [id, question] of Object.entries(missingOi.questions)) {
    const labels = Object.keys(question.criteria);
    answers[id] = choice(labels, labels[0]);
  }
  const collected = await collectJev({
    apiKey: "test-key", state: missingOi.state, questions: missingOi.questions, availability: missingOi.availability, timeoutMs: 1000,
    fetchImpl: async () => Response.json({ model: "jev-1.13.0", answers, usage: { input_tokens: 1, output_tokens: 1 } }),
  });
  assert.equal(collected.status, "PARTIAL");
  assert.match(collected.error ?? "", /missing evidence: positioning_quality/);
  const opposed = projectJevEvidence(assessLabMarket(snapshot(rows, { funding: -0.01, oiStalled: false }), now));
  assert.equal(opposed.availability.find((item) => item.id === "positioning_quality")?.availability, "DEFERRED");
  const shared = { scopeId: "scope-a", marketEvidenceHash: "evidence", answers: collected.answers, questionIds: Object.keys(missingOi.questions), policyId: "1000x-lab-operator-v2", schemaVersion: "1000x-lab-assessment-4" };
  assert.equal(JEV_RUBRIC_VERSION, "1000x-lab-jev-rubric-2");
  assert.notEqual(observationKey({ ...shared, resolvedModel: "jev-1.13.0" }), observationKey({ ...shared, resolvedModel: "jev-1.14.0" }));
  assert.equal(observationKey({ ...shared, resolvedModel: "jev-1.13.0" }), observationKey({ ...shared, resolvedModel: "jev-1.13.0" }));
  assert.notEqual(observationKey({ ...shared, resolvedModel: "jev-1.13.0" }), observationKey({ ...shared, scopeId: "scope-b", resolvedModel: "jev-1.13.0" }));
});

test("identical observations dedupe across overlapping writes, and a failure does not block a retry", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ce-lab-jev-dedup-"));
  const dbPath = path.join(dir, "lab.sqlite");
  const { default: Database } = await import("better-sqlite3");
  const { SqliteThousandXLabStore } = await import("../db/sqlite-thousandx-lab-store.ts");
  const db = new Database(dbPath);
  db.pragma("busy_timeout = 5000");
  const store = new SqliteThousandXLabStore(db);
  store.ensureSchema();
  const row = {
    id: "obs-1", observationKey: "same-key", assessmentId: "assessment", analysisId: "analysis", snapshotId: "snapshot", scopeId: "scope",
    network: "mainnet", marketId: "ETH", dex: "", coin: "ETH", episodeBarOpen: "2026-01-05T16:00:00.000Z", marketEvidenceHash: "evidence",
    requestHash: "request", snapshotDigest: "digest", policyId: "1000x-lab-operator-v2", policyDigest: "policy", schemaVersion: "1000x-lab-assessment-3",
    rubricVersion: "1000x-lab-jev-rubric-1", requestedModel: "jev-latest", resolvedModel: "jev-1.13.0", analysisState: "DEVELOPING",
    candidateSetup: "A", candidateSide: "LONG", campaignId: null, outcomeJson: null, answersJson: "{}", availabilityJson: "[]",
    collectionStatus: "COMPLETE", evidenceAsOf: "2026-01-05T20:00:00.000Z", collectedAt: "2026-01-05T20:00:01.000Z", responseJson: "{\"model\":\"jev-1.13.0\"}", error: null,
  };
  db.exec("BEGIN IMMEDIATE");
  const child = spawn(process.execPath, ["--experimental-strip-types", "--import", path.join(process.cwd(), "tests/alias-loader.mjs"), path.join(process.cwd(), "tests/1000x-lab-jev-worker.mts"), dbPath, "same-key"], { stdio: "pipe" });
  const childDone = new Promise<void>((resolve, reject) => {
    child.on("exit", (code) => code === 0 ? resolve() : reject(new Error(`worker exited ${code}`)));
  });
  await new Promise((resolve) => setTimeout(resolve, 200));
  const first = store.insertObservation(row);
  db.exec("COMMIT");
  await childDone;
  assert.equal(first.inserted, true);
  assert.equal(store.listObservations("scope").length, 1);
  store.insertAttempt({ id: "attempt-1", scopeId: "scope", snapshotId: "snapshot", analysisId: "analysis", status: "FAILED", requestHash: "request", error: "HTTP 500", collectedAt: "2026-01-05T20:00:02.000Z" });
  const retry = store.insertObservation({ ...row, id: "obs-2", collectedAt: "2026-01-05T20:00:03.000Z" });
  assert.equal(retry.inserted, false);
  assert.equal(retry.row.id, "obs-1");
  assert.equal(store.listAttempts("scope").length, 1);
  assert.equal(store.listObservations("scope").length, 1);
  const changed = store.insertObservation({ ...row, id: "obs-3", observationKey: "other-key", marketEvidenceHash: "other-evidence" });
  assert.equal(changed.inserted, true);
  assert.equal(changed.row.episodeBarOpen, row.episodeBarOpen);
  db.close();
});

test("market evidence identity ignores fetch time and keeps a material mark change", () => {
  const { candles: rows, now } = candles();
  const left = assessLabMarket(snapshot(rows), now, { network: "mainnet", marketId: "ETH", dex: "", coin: "ETH", displaySymbol: "ETH", evidenceAsOf: "2026-01-06T00:00:00.000Z" });
  const right = assessLabMarket(snapshot(rows), now, { network: "mainnet", marketId: "ETH", dex: "", coin: "ETH", displaySymbol: "ETH", evidenceAsOf: "2026-01-06T00:01:00.000Z" });
  const moved = assessLabMarket(snapshot(rows, { mark: 120 }), now, { network: "mainnet", marketId: "ETH", dex: "", coin: "ETH", displaySymbol: "ETH", evidenceAsOf: "2026-01-06T00:00:00.000Z" });
  assert.equal(marketEvidenceHash(left, rows), marketEvidenceHash(right, rows));
  assert.notEqual(marketEvidenceHash(left, rows), marketEvidenceHash(moved, rows));
  assert.equal(left.identity.completed4hOpen, right.identity.completed4hOpen);
});
