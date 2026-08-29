import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { seedSnapshot, type Snapshot } from "../data/canonical.ts";
import { mergeVerifiedManualEvidence } from "../engine/manual-evidence-merge.ts";
import { copyForwardSnapshot } from "../engine/snapshot.ts";
import type { ManualEvidenceEntry } from "../manual-evidence/model.ts";
import {
  SIGNAL_9_COVERED_ISSUERS,
  acceptSignal9ReviewIntake,
  evaluateSignal9,
  issuerCoverageComplete,
  toSignal9ManualEntry,
  type WarehouseIssuerCoverage,
  type WarehouseRevolverReview,
} from "../engine/warehouse-revolver.ts";

const NOW = "2026-08-22T16:00:00.000Z";

function cloneSnapshot(snapshot: Snapshot = seedSnapshot): Snapshot {
  return JSON.parse(JSON.stringify(snapshot)) as Snapshot;
}

function signal(snapshot: Snapshot, id: number) {
  return snapshot.signals.find((item) => item.signal_id === id)!;
}

function issuerUrl(ticker: string) {
  return `https://www.sec.gov/Archives/edgar/data/${ticker}/credit-exhibit.htm`;
}

function completeReview(omit?: string): WarehouseRevolverReview {
  const issuers = SIGNAL_9_COVERED_ISSUERS
    .filter((ticker) => ticker !== omit)
    .map((ticker) => ({ ticker, sourceUrl: issuerUrl(ticker) }));
  return { issuers };
}

function manualEntry(overrides: Partial<ManualEvidenceEntry> = {}): ManualEvidenceEntry {
  return {
    id: "ev-9",
    signalId: 9,
    signalName: "Warehouse / revolver terms",
    sourceUrl: issuerUrl("ORCL"),
    observationDate: "2026-08-21",
    checkedDate: "2026-08-22",
    conclusion: "NO_EVENT",
    supportingFact: "No qualifying warehouse or revolver deterioration across covered issuers.",
    evidenceStatus: "CURRENT",
    reviewDate: "2026-08-29",
    notes: "",
    verificationStatus: "VERIFIED",
    warehouseReview: completeReview(),
    ...overrides,
  };
}

test("issuerCoverageComplete requires all seven Canon issuers with source URLs", () => {
  const complete = issuerCoverageComplete(completeReview());
  assert.equal(complete.complete, true);
  assert.deepEqual(complete.missing, []);

  const partial = issuerCoverageComplete(completeReview("DLR"));
  assert.equal(partial.complete, false);
  assert.deepEqual(partial.missing, ["DLR"]);
});

test("evaluateSignal9 rejects NO_EVENT without full issuer coverage", () => {
  const evaluation = evaluateSignal9({
    review: completeReview("NBIS"),
    conclusion: "NO_EVENT",
    supportingFact: "Calm across reviewed borrowers.",
    verificationStatus: "VERIFIED",
    evidenceStatus: "CURRENT",
  });

  assert.equal(evaluation.applyToSnapshot, false);
  assert.equal(evaluation.skipReason, "incomplete issuer coverage");
  assert.deepEqual(evaluation.missingIssuers, ["NBIS"]);
  assert.match(evaluation.supportingFact, /Missing: NBIS/);
});

test("evaluateSignal9 accepts NO_EVENT with complete seven-issuer coverage", () => {
  const evaluation = evaluateSignal9({
    review: completeReview(),
    conclusion: "NO_EVENT",
    supportingFact: "No qualifying warehouse or revolver deterioration across covered issuers.",
    verificationStatus: "VERIFIED",
    evidenceStatus: "CURRENT",
  });

  assert.equal(evaluation.applyToSnapshot, true);
  assert.equal(evaluation.coverage, "MANUAL");
  assert.equal(evaluation.status, "NO EVENT");
  assert.match(evaluation.supportingFact, /Seven-issuer coverage complete/);
});

test("evaluateSignal9 still applies THRESHOLD_MET without full issuer survey", () => {
  const evaluation = evaluateSignal9({
    review: null,
    conclusion: "THRESHOLD_MET",
    supportingFact: "Borrower disclosed a material nonrenewal of the warehouse line.",
    verificationStatus: "VERIFIED",
    evidenceStatus: "CURRENT",
  });

  assert.equal(evaluation.applyToSnapshot, true);
  assert.equal(evaluation.coverage, "PARTIAL");
  assert.equal(evaluation.status, "THRESHOLD MET — HUMAN VERIFIED");
});

test("NO_EVENT manual evidence merge is skipped when issuer coverage is incomplete", () => {
  const snapshot = copyForwardSnapshot(cloneSnapshot(), NOW);
  const prior = signal(snapshot, 9).current_value;
  const result = mergeVerifiedManualEvidence(snapshot, [
    manualEntry({ warehouseReview: completeReview("EQIX") }),
  ], NOW);

  assert.equal(result.applied, 0);
  assert.match(result.details.join("\n"), /incomplete issuer coverage/i);
  assert.equal(signal(snapshot, 9).current_value, prior);
});

test("complete NO_EVENT manual evidence merges on snapshot refresh", () => {
  const snapshot = copyForwardSnapshot(cloneSnapshot(), NOW);
  const result = mergeVerifiedManualEvidence(snapshot, [manualEntry()], NOW);
  const updated = signal(snapshot, 9);

  assert.equal(result.applied, 1);
  assert.equal(updated.status, "NO EVENT");
  assert.equal(updated.coverage, "MANUAL");
  assert.match(updated.explanation ?? "", /Seven-issuer coverage complete/);
  assert.equal(updated.evidence_path, "HUMAN_VERIFIED");
});

test("THRESHOLD_MET manual evidence still merges without warehouse review", () => {
  const snapshot = copyForwardSnapshot(cloneSnapshot(), NOW);
  const result = mergeVerifiedManualEvidence(snapshot, [
    manualEntry({
      conclusion: "THRESHOLD_MET",
      supportingFact: "Borrower disclosed a material nonrenewal of the warehouse line.",
      warehouseReview: undefined,
    }),
  ], NOW);
  const updated = signal(snapshot, 9);

  assert.equal(result.applied, 1);
  assert.equal(updated.current_value, "Borrower disclosed a material nonrenewal of the warehouse line.");
  assert.equal(updated.coverage, "PARTIAL");
  assert.equal(snapshot.b2.fast[2].state, "SATISFIED");
});

test("toSignal9ManualEntry preserves structured issuer coverage", () => {
  const review = completeReview();
  const evaluation = evaluateSignal9({
    review,
    conclusion: "NO_EVENT",
    supportingFact: "No qualifying deterioration.",
    verificationStatus: "VERIFIED",
    evidenceStatus: "CURRENT",
  });
  const entry = toSignal9ManualEntry(review, {
    observationDate: "2026-08-21",
    checkedDate: "2026-08-22",
    reviewDate: "2026-08-29",
    conclusion: "NO_EVENT",
    supportingFact: evaluation.supportingFact,
    verificationStatus: "VERIFIED",
    evidenceStatus: "CURRENT",
    evaluation,
  });

  assert.equal(entry.warehouseReview?.issuers.length, SIGNAL_9_COVERED_ISSUERS.length);
  assert.equal(entry.sourceUrl, issuerUrl("ORCL"));
});

function intakeInput(overrides: {
  issuers?: WarehouseIssuerCoverage[];
  conclusion?: ManualEvidenceEntry["conclusion"];
  supportingFact?: string;
  verificationStatus?: ManualEvidenceEntry["verificationStatus"];
} = {}) {
  return {
    issuers: overrides.issuers ?? completeReview().issuers,
    observationDate: "2026-08-21",
    checkedDate: "2026-08-22",
    reviewDate: "2026-08-29",
    conclusion: overrides.conclusion ?? "NO_EVENT" as const,
    supportingFact: overrides.supportingFact ?? "Structured seven-issuer review recorded.",
    verificationStatus: overrides.verificationStatus ?? "DRAFT" as const,
    evidenceStatus: "CURRENT" as const,
  };
}

test("Signal 9 intake rejects NO_EVENT when a covered issuer is missing", () => {
  const result = acceptSignal9ReviewIntake(intakeInput({
    issuers: completeReview("IREN").issuers,
    verificationStatus: "VERIFIED",
  }));

  assert.equal(result.accepted, false);
  if (result.accepted) throw new Error("expected rejection");
  assert.equal(result.reason, "missing_issuer");
  assert.deepEqual(result.missingIssuers, ["IREN"]);
  assert.equal(result.evaluation.applyToSnapshot, false);
  assert.notEqual(result.evaluation.status, "NO EVENT");
});

test("Signal 9 intake rejects a missing or invalid issuer source URL", () => {
  const missingUrl = acceptSignal9ReviewIntake(intakeInput({
    issuers: completeReview().issuers.map((item) => (
      item.ticker === "EQIX" ? { ...item, sourceUrl: "" } : item
    )),
  }));
  assert.equal(missingUrl.accepted, false);
  if (missingUrl.accepted) throw new Error("expected rejection");
  assert.equal(missingUrl.reason, "missing_issuer");
  assert.deepEqual(missingUrl.missingIssuers, ["EQIX"]);
  assert.equal(missingUrl.evaluation.applyToSnapshot, false);

  const invalidUrl = acceptSignal9ReviewIntake(intakeInput({
    issuers: completeReview().issuers.map((item) => (
      item.ticker === "ORCL" ? { ...item, sourceUrl: "not-a-url" } : item
    )),
    conclusion: "WATCH",
  }));
  assert.equal(invalidUrl.accepted, false);
  if (invalidUrl.accepted) throw new Error("expected rejection");
  assert.equal(invalidUrl.reason, "invalid_url");
  assert.equal(invalidUrl.evaluation.applyToSnapshot, false);
});

test("Signal 9 intake accepts a complete structured review as a data shape", () => {
  const result = acceptSignal9ReviewIntake(intakeInput());

  assert.equal(result.accepted, true);
  if (!result.accepted) throw new Error("expected acceptance");
  assert.equal(result.entry.signalId, 9);
  assert.equal(result.entry.observationDate, "2026-08-21");
  assert.equal(result.entry.checkedDate, "2026-08-22");
  assert.equal(result.entry.reviewDate, "2026-08-29");
  assert.equal(result.entry.conclusion, "NO_EVENT");
  assert.equal(result.entry.verificationStatus, "DRAFT");
  assert.equal(result.entry.warehouseReview?.issuers.length, SIGNAL_9_COVERED_ISSUERS.length);
  for (const ticker of SIGNAL_9_COVERED_ISSUERS) {
    const issuer = result.entry.warehouseReview?.issuers.find((item) => item.ticker === ticker);
    assert.ok(issuer, `missing ${ticker}`);
    assert.match(issuer.sourceUrl, /^https:\/\//);
  }
});

test("Signal 9 intake rejects an unsourced THRESHOLD_MET conclusion", () => {
  const result = acceptSignal9ReviewIntake(intakeInput({
    issuers: SIGNAL_9_COVERED_ISSUERS.map((ticker) => ({ ticker, sourceUrl: "" })),
    conclusion: "THRESHOLD_MET",
    supportingFact: "Borrower disclosed a material nonrenewal of the warehouse line.",
    verificationStatus: "VERIFIED",
  }));

  assert.equal(result.accepted, false);
  if (result.accepted) throw new Error("expected rejection");
  assert.equal(result.reason, "missing_source");
  assert.equal(result.evaluation.applyToSnapshot, false);
});

test("Signal 9 intake accepts a sourced THRESHOLD_MET without a full survey", () => {
  const result = acceptSignal9ReviewIntake(intakeInput({
    issuers: [{ ticker: "CRWV", sourceUrl: issuerUrl("CRWV") }],
    conclusion: "THRESHOLD_MET",
    supportingFact: "Borrower disclosed a material nonrenewal of the warehouse line.",
    verificationStatus: "VERIFIED",
  }));

  assert.equal(result.accepted, true);
  if (!result.accepted) throw new Error("expected acceptance");
  assert.equal(result.evaluation.applyToSnapshot, true);
  assert.equal(result.entry.warehouseReview?.issuers.length, 1);
});

test("Signal 9 UNCLEAR evidence cannot overwrite the snapshot", () => {
  const evaluation = evaluateSignal9({
    review: { issuers: [{ ticker: "ORCL", sourceUrl: issuerUrl("ORCL") }] },
    conclusion: "UNCLEAR",
    supportingFact: "The filing does not disclose enough information to classify the terms.",
    verificationStatus: "VERIFIED",
    evidenceStatus: "CURRENT",
  });

  assert.equal(evaluation.applyToSnapshot, false);
  assert.equal(evaluation.skipReason, "unclear");
});

test("Signal 9 DRAFT intake does not apply a snapshot conclusion", () => {
  const snapshot = copyForwardSnapshot(cloneSnapshot(), NOW);
  const priorValue = signal(snapshot, 9).current_value;
  const priorStatus = signal(snapshot, 9).status;
  const result = acceptSignal9ReviewIntake(intakeInput({ verificationStatus: "DRAFT" }));

  assert.equal(result.accepted, true);
  if (!result.accepted) throw new Error("expected acceptance");
  assert.equal(result.evaluation.applyToSnapshot, false);

  const merged = mergeVerifiedManualEvidence(snapshot, [result.entry], NOW);
  assert.equal(merged.applied, 0);
  assert.equal(merged.awaiting_verification, 1);
  assert.equal(signal(snapshot, 9).current_value, priorValue);
  assert.equal(signal(snapshot, 9).status, priorStatus);
});

test("Signal 9 review form captures the seven-issuer intake fields", () => {
  const source = readFileSync(new URL("../components/Signal9WarehouseReview.tsx", import.meta.url), "utf8");
  assert.match(source, /acceptSignal9ReviewIntake/);
  assert.match(source, /warehouseReviewFromIssuerUrls/);
  assert.match(source, /observationDate/);
  assert.match(source, /checkedDate/);
  assert.match(source, /reviewDate/);
  assert.match(source, /supportingFact/);
  assert.match(source, /verificationStatus/);
  assert.match(source, /NO_EVENT/);
  assert.match(source, /WATCH/);
  assert.match(source, /THRESHOLD_MET/);
  assert.match(source, /UNCLEAR/);
  assert.match(source, /DRAFT/);
  assert.match(source, /VERIFIED/);
  for (const ticker of SIGNAL_9_COVERED_ISSUERS) {
    assert.match(source, new RegExp(ticker));
  }

  const dashboard = readFileSync(new URL("../components/Dashboard.tsx", import.meta.url), "utf8");
  assert.match(dashboard, /Signal9WarehouseReview/);
  assert.match(dashboard, /signal\.signal_id !== 9/);
});
