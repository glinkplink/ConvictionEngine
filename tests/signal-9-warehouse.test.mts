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
  type Signal9CoveredIssuer,
  type Signal9ReviewIntakeInput,
  type WarehouseRevolverReview,
} from "../engine/warehouse-revolver.ts";

const NOW = "2026-08-22T16:00:00.000Z";

const ISSUER_URLS: Record<Signal9CoveredIssuer, string> = {
  ORCL: "https://www.sec.gov/Archives/edgar/data/1341439/000119312526033882/d44245dfwp.htm",
  CRWV: "https://www.sec.gov/Archives/edgar/data/1769628/000176962826000291/crwv-20260618.htm",
  APLD: "https://www.sec.gov/Archives/edgar/data/1144879/000149315226028899/form8-k.htm",
  NBIS: "https://www.sec.gov/Archives/edgar/data/1513845/000110465925055197/tm2516825d1_ex99-4.htm",
  IREN: "https://www.sec.gov/Archives/edgar/data/1878848/000114036126021285/ef20073507_8k.htm",
  EQIX: "https://www.sec.gov/Archives/edgar/data/1101239/000119312520163801/d932576dfwp.htm",
  DLR: "https://www.sec.gov/Archives/edgar/data/1297996/000119312519173689/d764945d8k.htm",
};

function cloneSnapshot(snapshot: Snapshot = seedSnapshot): Snapshot {
  return JSON.parse(JSON.stringify(snapshot)) as Snapshot;
}

function signal(snapshot: Snapshot, id: number) {
  return snapshot.signals.find((item) => item.signal_id === id)!;
}

function issuerUrl(ticker: string) {
  return ISSUER_URLS[ticker as Signal9CoveredIssuer];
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

test("evaluateSignal9 rejects THRESHOLD_MET without structured issuer evidence", () => {
  const evaluation = evaluateSignal9({
    review: null,
    conclusion: "THRESHOLD_MET",
    supportingFact: "Borrower disclosed a material nonrenewal of the warehouse line.",
    verificationStatus: "VERIFIED",
    evidenceStatus: "CURRENT",
  });

  assert.equal(evaluation.applyToSnapshot, false);
  assert.equal(evaluation.coverage, "PARTIAL");
  assert.equal(evaluation.status, "UNKNOWN");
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

test("THRESHOLD_MET manual evidence does not merge without warehouse review", () => {
  const snapshot = copyForwardSnapshot(cloneSnapshot(), NOW);
  const result = mergeVerifiedManualEvidence(snapshot, [
    manualEntry({
      conclusion: "THRESHOLD_MET",
      supportingFact: "Borrower disclosed a material nonrenewal of the warehouse line.",
      warehouseReview: undefined,
    }),
  ], NOW);
  const updated = signal(snapshot, 9);

  assert.equal(result.applied, 0);
  assert.notEqual(updated.current_value, "Borrower disclosed a material nonrenewal of the warehouse line.");
  assert.notEqual(snapshot.b2.fast[2].state, "SATISFIED");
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

function intakeInput(overrides: Partial<Signal9ReviewIntakeInput> = {}): Signal9ReviewIntakeInput {
  return {
    issuers: completeReview().issuers,
    observationDate: "2026-08-21",
    checkedDate: "2026-08-22",
    reviewDate: "2026-08-29",
    conclusion: "NO_EVENT",
    supportingFact: "Structured seven-issuer review recorded.",
    verificationStatus: "DRAFT",
    evidenceStatus: "CURRENT",
    ...overrides,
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
  assert.equal(missingUrl.reason, "blank_row");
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
  const result = acceptSignal9ReviewIntake(intakeInput({ verificationStatus: "VERIFIED" }));

  assert.equal(result.accepted, true);
  if (!result.accepted) throw new Error("expected acceptance");
  assert.equal(result.entry.signalId, 9);
  assert.equal(result.entry.observationDate, "2026-08-21");
  assert.equal(result.entry.checkedDate, "2026-08-22");
  assert.equal(result.entry.reviewDate, "2026-08-29");
  assert.equal(result.entry.conclusion, "NO_EVENT");
  assert.equal(result.entry.verificationStatus, "VERIFIED");
  assert.equal(result.evaluation.applyToSnapshot, true);
  assert.equal(result.entry.warehouseReview?.issuers.length, SIGNAL_9_COVERED_ISSUERS.length);
  for (const ticker of SIGNAL_9_COVERED_ISSUERS) {
    const issuer = result.entry.warehouseReview?.issuers.find((item) => item.ticker === ticker);
    assert.ok(issuer, `missing ${ticker}`);
    assert.equal(issuer.sourceUrl, issuerUrl(ticker));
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
  assert.equal(result.reason, "blank_row");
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

test("Signal 9 normalizes ticker case and safe whitespace while retaining the issuer URL", () => {
  const result = acceptSignal9ReviewIntake(intakeInput({
    issuers: [{ ticker: "  crwv  ", sourceUrl: `  ${issuerUrl("CRWV")}  ` }],
    conclusion: "WATCH",
    verificationStatus: "VERIFIED",
  }));
  assert.equal(result.accepted, true);
  if (!result.accepted) throw new Error("expected acceptance");
  assert.deepEqual(result.entry.warehouseReview?.issuers, [{ ticker: "CRWV", sourceUrl: issuerUrl("CRWV") }]);
  assert.equal(result.entry.sourceUrl, issuerUrl("CRWV"));
});

test("Signal 9 rejects duplicate issuers, unknown issuers, and duplicate document identity", () => {
  const duplicateIssuer = acceptSignal9ReviewIntake(intakeInput({
    issuers: [
      { ticker: "ORCL", sourceUrl: issuerUrl("ORCL") },
      { ticker: " orcl ", sourceUrl: issuerUrl("ORCL").replace("d44245dfwp", "another-exhibit") },
    ],
    conclusion: "WATCH",
  }));
  assert.equal(duplicateIssuer.accepted, false);
  if (duplicateIssuer.accepted) throw new Error("expected rejection");
  assert.equal(duplicateIssuer.reason, "duplicate_issuer");

  const unknown = acceptSignal9ReviewIntake(intakeInput({
    issuers: [{ ticker: "MSFT", sourceUrl: issuerUrl("ORCL") }],
    conclusion: "WATCH",
  }));
  assert.equal(unknown.accepted, false);
  if (unknown.accepted) throw new Error("expected rejection");
  assert.equal(unknown.reason, "unknown_issuer");

  const duplicateSource = acceptSignal9ReviewIntake(intakeInput({
    issuers: SIGNAL_9_COVERED_ISSUERS.map((ticker) => ({ ticker, sourceUrl: issuerUrl("ORCL") })),
    conclusion: "NO_EVENT",
    verificationStatus: "VERIFIED",
  }));
  assert.equal(duplicateSource.accepted, false);
  if (duplicateSource.accepted) throw new Error("expected rejection");
  assert.equal(duplicateSource.reason, "duplicate_source");
  assert.equal(duplicateSource.evaluation.applyToSnapshot, false);
  assert.notEqual(duplicateSource.evaluation.status, "NO EVENT");
});

test("Signal 9 accepts only issuer-bound SEC EDGAR archive documents", () => {
  const cases = [
    { sourceUrl: "https://example.com/unrelated-page", reason: "unapproved_source" },
    { sourceUrl: "http://www.sec.gov/Archives/edgar/data/1341439/000119312526033882/d44245dfwp.htm", reason: "unapproved_source" },
    { sourceUrl: "https://www.sec.gov/Archives/edgar/data/1341439", reason: "unapproved_source" },
    { sourceUrl: issuerUrl("DLR"), reason: "unapproved_source" },
    { sourceUrl: "not-a-url", reason: "invalid_url" },
  ] as const;
  for (const item of cases) {
    const result = acceptSignal9ReviewIntake(intakeInput({
      issuers: [{ ticker: "ORCL", sourceUrl: item.sourceUrl }],
      conclusion: "WATCH",
    }));
    assert.equal(result.accepted, false, item.sourceUrl);
    if (result.accepted) throw new Error("expected rejection");
    assert.equal(result.reason, item.reason);
    assert.equal(result.evaluation.applyToSnapshot, false);
  }
});

test("generic sourceUrl cannot rescue empty or omitted WATCH and THRESHOLD_MET reviews", () => {
  for (const conclusion of ["WATCH", "THRESHOLD_MET"] as const) {
    for (const issuers of [[], undefined]) {
      const result = acceptSignal9ReviewIntake(intakeInput({
        issuers,
        conclusion,
        sourceUrl: "https://example.com/not-an-issuer-filing",
        verificationStatus: "VERIFIED",
      }));
      assert.equal(result.accepted, false);
      if (result.accepted) throw new Error("expected rejection");
      assert.equal(result.reason, "missing_source");
      assert.equal(result.evaluation.applyToSnapshot, false);
    }
  }
});

test("valid partial WATCH and THRESHOLD_MET use the exact structured issuer URL", () => {
  for (const conclusion of ["WATCH", "THRESHOLD_MET"] as const) {
    const result = acceptSignal9ReviewIntake(intakeInput({
      issuers: [{ ticker: "CRWV", sourceUrl: issuerUrl("CRWV") }],
      conclusion,
      sourceUrl: "https://example.com/ignored-generic-source",
      verificationStatus: "VERIFIED",
    }));
    assert.equal(result.accepted, true);
    if (!result.accepted) throw new Error("expected acceptance");
    assert.equal(result.evaluation.applyToSnapshot, true);
    assert.equal(result.evaluation.coverage, "PARTIAL");
    assert.equal(result.entry.sourceUrl, issuerUrl("CRWV"));
    assert.equal(result.entry.warehouseReview?.issuers[0]?.sourceUrl, issuerUrl("CRWV"));
  }
});

function assertSignal9Retained(entry: ManualEvidenceEntry) {
  const snapshot = copyForwardSnapshot(cloneSnapshot(), NOW);
  const priorSignal = structuredClone(signal(snapshot, 9));
  const priorGate = structuredClone(snapshot.b2.fast[2]);
  const result = mergeVerifiedManualEvidence(snapshot, [entry], NOW);
  assert.equal(result.applied, 0);
  assert.deepEqual(signal(snapshot, 9), priorSignal);
  assert.deepEqual(snapshot.b2.fast[2], priorGate);
}

test("invalid status, date, expiry, conclusion, and age preserve Signal 9 and its B2 gate", () => {
  const cases: Array<[string, ManualEvidenceEntry]> = [
    ["DRAFT", manualEntry({ verificationStatus: "DRAFT" })],
    ["STALE", manualEntry({ evidenceStatus: "STALE" })],
    ["UNKNOWN", manualEntry({ evidenceStatus: "UNKNOWN" })],
    ["malformed", manualEntry({ observationDate: "not-a-date" })],
    ["future observation", manualEntry({ observationDate: "2026-08-23" })],
    ["future checked", manualEntry({ checkedDate: "2026-08-23" })],
    ["checked before observation", manualEntry({ observationDate: "2026-08-21", checkedDate: "2026-08-20" })],
    ["review before checked", manualEntry({ checkedDate: "2026-08-22", reviewDate: "2026-08-21" })],
    ["expired", manualEntry({ observationDate: "2026-08-19", checkedDate: "2026-08-20", reviewDate: "2026-08-21" })],
    ["UNCLEAR", manualEntry({ conclusion: "UNCLEAR" })],
    ["older", manualEntry({ observationDate: "2026-08-11", checkedDate: "2026-08-12" })],
  ];
  for (const [label, entry] of cases) {
    assert.doesNotThrow(() => assertSignal9Retained(entry), label);
  }
});

test("a caller sourceUrl that diverges from the structured primary source is rejected at merge", () => {
  assertSignal9Retained(manualEntry({
    conclusion: "THRESHOLD_MET",
    sourceUrl: "https://example.com/unrelated-primary",
  }));
});

test("valid sourced WATCH merges through mergeVerifiedManualEvidence and sets WATCH", () => {
  const snapshot = copyForwardSnapshot(cloneSnapshot(), NOW);
  const intake = acceptSignal9ReviewIntake(intakeInput({
    issuers: [{ ticker: "CRWV", sourceUrl: issuerUrl("CRWV") }],
    conclusion: "WATCH",
    supportingFact: "CoreWeave disclosed a qualifying cost increase.",
    verificationStatus: "VERIFIED",
  }));
  assert.equal(intake.accepted, true);
  if (!intake.accepted) throw new Error("expected acceptance");
  const merged = mergeVerifiedManualEvidence(snapshot, [intake.entry], NOW);
  assert.equal(merged.applied, 1);
  assert.equal(signal(snapshot, 9).status, "WATCH");
  assert.equal(signal(snapshot, 9).source_url, issuerUrl("CRWV"));
  assert.equal(snapshot.b2.fast[2].state, "WATCH");
});

test("valid sourced THRESHOLD_MET reaches SATISFIED with exact persisted issuer URL", () => {
  const snapshot = copyForwardSnapshot(cloneSnapshot(), NOW);
  const intake = acceptSignal9ReviewIntake(intakeInput({
    issuers: [{ ticker: "CRWV", sourceUrl: issuerUrl("CRWV") }],
    conclusion: "THRESHOLD_MET",
    supportingFact: "CoreWeave disclosed a material nonrenewal.",
    verificationStatus: "VERIFIED",
  }));
  assert.equal(intake.accepted, true);
  if (!intake.accepted) throw new Error("expected acceptance");
  const merged = mergeVerifiedManualEvidence(snapshot, [intake.entry], NOW);
  assert.equal(merged.applied, 1);
  assert.equal(signal(snapshot, 9).status, "THRESHOLD MET — HUMAN VERIFIED");
  assert.equal(signal(snapshot, 9).source_url, issuerUrl("CRWV"));
  assert.equal(intake.entry.warehouseReview?.issuers[0]?.sourceUrl, issuerUrl("CRWV"));
  assert.equal(snapshot.b2.fast[2].state, "SATISFIED");
});

test("Signal 9 form is source-policy explicit and the generic inbox cannot select it", () => {
  const source = readFileSync(new URL("../components/Signal9WarehouseReview.tsx", import.meta.url), "utf8");
  assert.match(source, /acceptSignal9ReviewIntake/);
  assert.match(source, /warehouseReviewFromIssuerUrls/);
  assert.match(source, /SEC EDGAR/);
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
  assert.doesNotMatch(dashboard, /<option[^>]+value=["']9["']/);
});
