import assert from "node:assert/strict";
import test from "node:test";
import { seedSnapshot, type Snapshot } from "../data/canonical.ts";
import { applyCanonicalTransition } from "../engine/macro.ts";
import { mergeVerifiedManualEvidence } from "../engine/manual-evidence-merge.ts";
import { copyForwardSnapshot } from "../engine/snapshot.ts";
import type { ManualEvidenceEntry } from "../manual-evidence/model.ts";
import {
  FINRA_MARGIN_STATISTICS_URL,
  evaluateSignal1,
  expectedFinraReferenceMonth,
  finraWorkflowState,
  nextFinraReviewDate,
  toSignal1ManualEntry,
  type FinraMonthlyFacts,
} from "../engine/runnable-leverage.ts";

const NOW = "2026-08-22T16:00:00.000Z";

function cloneSnapshot(snapshot: Snapshot = seedSnapshot): Snapshot {
  return JSON.parse(JSON.stringify(snapshot)) as Snapshot;
}

function signal(snapshot: Snapshot, id: number) {
  return snapshot.signals.find((item) => item.signal_id === id)!;
}

function nearHigh(symbol: "QQQ" | "SPY") {
  return {
    symbol,
    close: 97,
    sixMonthHigh: 100,
    sourceUrl: `https://finance.yahoo.com/quote/${symbol}/history`,
    observedAt: "2026-07-21",
  };
}

function farFromHigh(symbol: "QQQ" | "SPY") {
  return {
    symbol,
    close: 90,
    sixMonthHigh: 100,
    sourceUrl: `https://finance.yahoo.com/quote/${symbol}/history`,
    observedAt: "2026-07-21",
  };
}

function completeFacts(overrides: Partial<FinraMonthlyFacts> = {}): FinraMonthlyFacts {
  return {
    referenceMonth: "2026-06",
    debitBalanceUsd: 1.502e12,
    priorYearDebitBalanceUsd: 1.008e12,
    priorMonthDebitBalanceUsd: 1.415e12,
    twoMonthsPriorDebitBalanceUsd: 1.22e12,
    sourceUrl: FINRA_MARGIN_STATISTICS_URL,
    sourceDate: "2026-07-21",
    qqq: nearHigh("QQQ"),
    spy: farFromHigh("SPY"),
    ...overrides,
  };
}

function verifiedMeta(overrides: Partial<{
  checkedDate: string;
  reviewDate: string;
  verificationStatus: "DRAFT" | "VERIFIED";
  evidenceStatus: "CURRENT" | "STALE" | "UNKNOWN";
}> = {}) {
  return {
    checkedDate: "2026-08-22",
    reviewDate: "2026-08-21",
    verificationStatus: "VERIFIED" as const,
    evidenceStatus: "CURRENT" as const,
    ...overrides,
  };
}

test("WATCH requires FINRA margin greater than 25% YoY and QQQ or SPY within 3% of the six-month high", () => {
  const watch = evaluateSignal1({
    facts: completeFacts(),
    now: NOW,
    equityStructureBreakPresent: false,
  });
  assert.ok(watch.yoyChange !== null);
  assert.ok(watch.yoyChange! > 0.25);
  assert.equal(watch.qqqDistanceFromHighPct, 0.03);
  assert.ok((watch.spyDistanceFromHighPct ?? 0) > 0.03);
  assert.equal(watch.equityLocationMet, true);
  assert.equal(watch.watch, true);
  assert.equal(watch.forcedFlowConfirmer, false);
  assert.equal(watch.status, "WATCH");
  assert.equal(watch.stateVote, "0 independent votes");
  assert.doesNotMatch(watch.status, /CLEAR/i);
  assert.match(watch.supportingFact, /1\.502/);
  assert.match(watch.supportingFact, /2026-06/);
  assert.match(watch.supportingFact, /1\.008/);
  assert.match(watch.supportingFact, /49\.0%/);
  assert.match(watch.supportingFact, /QQQ 97/);
  assert.match(watch.supportingFact, /six-month high 100/);
  assert.match(watch.supportingFact, /finra\.org\/rules-guidance\/key-topics\/margin-accounts\/margin-statistics/);

  const yoyAtThreshold = evaluateSignal1({
    facts: completeFacts({ debitBalanceUsd: 1.26e12 }),
    now: NOW,
    equityStructureBreakPresent: false,
  });
  assert.ok(Math.abs((yoyAtThreshold.yoyChange ?? 0) - 0.25) < 1e-12);
  assert.equal(yoyAtThreshold.watch, false);
  assert.doesNotMatch(yoyAtThreshold.status, /WATCH/);
  assert.doesNotMatch(yoyAtThreshold.status, /CLEAR/i);

  const far = evaluateSignal1({
    facts: completeFacts({ qqq: farFromHigh("QQQ"), spy: farFromHigh("SPY") }),
    now: NOW,
    equityStructureBreakPresent: false,
  });
  assert.equal(far.equityLocationMet, false);
  assert.equal(far.watch, false);
  assert.doesNotMatch(far.status, /WATCH/);
  assert.doesNotMatch(far.status, /CLEAR/i);
});

test("equity-location uses checked QQQ/SPY values and sources rather than an unsupported yes/no", () => {
  const spyOnly = evaluateSignal1({
    facts: completeFacts({ qqq: null, spy: nearHigh("SPY") }),
    now: NOW,
    equityStructureBreakPresent: false,
  });
  assert.equal(spyOnly.watch, true);
  assert.match(spyOnly.supportingFact, /SPY 97/);
  assert.match(spyOnly.supportingFact, /https:\/\/finance\.yahoo\.com\/quote\/SPY\/history/);
  assert.doesNotMatch(spyOnly.supportingFact, /near high: yes/i);

  const oneLegFar = evaluateSignal1({
    facts: completeFacts({ qqq: farFromHigh("QQQ"), spy: null }),
    now: NOW,
    equityStructureBreakPresent: false,
  });
  assert.equal(oneLegFar.equityLocationMet, null);
  assert.equal(oneLegFar.watch, false);
  assert.equal(oneLegFar.coverage, "PARTIAL");
  assert.doesNotMatch(oneLegFar.status, /CLEAR/i);
});

test("forced-flow confirmation requires two monthly declines totaling at least 10% plus an independent equity-structure break", () => {
  const declines = {
    debitBalanceUsd: 0.9e12,
    priorMonthDebitBalanceUsd: 0.96e12,
    twoMonthsPriorDebitBalanceUsd: 1.02e12,
    priorYearDebitBalanceUsd: 0.7e12,
  };

  const withBreak = evaluateSignal1({
    facts: completeFacts(declines),
    now: NOW,
    equityStructureBreakPresent: true,
  });
  const first = (0.96e12 - 1.02e12) / 1.02e12;
  const second = (0.9e12 - 0.96e12) / 0.96e12;
  const cumulative = (1.02e12 - 0.9e12) / 1.02e12;
  assert.ok(first < 0 && second < 0);
  assert.ok(cumulative >= 0.10);
  assert.ok(Math.abs((withBreak.twoMonthDeclinePct ?? 0) - cumulative) < 1e-12);
  assert.equal(withBreak.twoMonthDeclineMet, true);
  assert.equal(withBreak.forcedFlowConfirmer, true);
  assert.match(withBreak.status, /FORCED-FLOW CONFIRMER/);
  assert.equal(withBreak.stateVote, "0 independent votes");

  const compoundedBelowThreshold = evaluateSignal1({
    facts: completeFacts({
      debitBalanceUsd: 0.9025e12,
      priorMonthDebitBalanceUsd: 0.95e12,
      twoMonthsPriorDebitBalanceUsd: 1e12,
      priorYearDebitBalanceUsd: 0.7e12,
    }),
    now: NOW,
    equityStructureBreakPresent: true,
  });
  assert.ok(Math.abs((compoundedBelowThreshold.twoMonthDeclinePct ?? 0) - 0.0975) < 1e-12);
  assert.equal(compoundedBelowThreshold.twoMonthDeclineMet, false);
  assert.equal(compoundedBelowThreshold.forcedFlowConfirmer, false);
  assert.doesNotMatch(compoundedBelowThreshold.status, /FORCED-FLOW CONFIRMER/);

  const noBreak = evaluateSignal1({
    facts: completeFacts(declines),
    now: NOW,
    equityStructureBreakPresent: false,
  });
  assert.equal(noBreak.twoMonthDeclineMet, true);
  assert.equal(noBreak.forcedFlowConfirmer, false);
  assert.doesNotMatch(noBreak.status, /FORCED-FLOW CONFIRMER/);

  const shortDecline = evaluateSignal1({
    facts: completeFacts({
      debitBalanceUsd: 0.97e12,
      priorMonthDebitBalanceUsd: 0.99e12,
      twoMonthsPriorDebitBalanceUsd: 1.02e12,
    }),
    now: NOW,
    equityStructureBreakPresent: true,
  });
  assert.equal(shortDecline.twoMonthDeclineMet, false);
  assert.equal(shortDecline.forcedFlowConfirmer, false);

  const missingMonths = evaluateSignal1({
    facts: completeFacts({
      priorMonthDebitBalanceUsd: null,
      twoMonthsPriorDebitBalanceUsd: null,
    }),
    now: NOW,
    equityStructureBreakPresent: true,
  });
  assert.equal(missingMonths.twoMonthDeclineMet, null);
  assert.equal(missingMonths.forcedFlowConfirmer, false);

  const deleveraging = evaluateSignal1({
    facts: completeFacts({
      ...declines,
      priorYearDebitBalanceUsd: 1.1e12,
      qqq: farFromHigh("QQQ"),
      spy: farFromHigh("SPY"),
    }),
    now: NOW,
    equityStructureBreakPresent: true,
  });
  assert.equal(deleveraging.watch, false);
  assert.equal(deleveraging.forcedFlowConfirmer, true);
  assert.equal(deleveraging.status, "FORCED-FLOW CONFIRMER");
  assert.doesNotMatch(deleveraging.status, /WATCH/);
  assert.equal(deleveraging.stateVote, "0 independent votes");
});

test("missing, stale, draft, malformed, future-dated, or incomplete evidence never becomes CLEAR", () => {
  const cases = [
    evaluateSignal1({ facts: null, now: NOW, equityStructureBreakPresent: false, verificationStatus: "VERIFIED" }),
    evaluateSignal1({
      facts: completeFacts({ debitBalanceUsd: Number.NaN, sourceUrl: "" }),
      now: NOW,
      equityStructureBreakPresent: false,
    }),
    evaluateSignal1({
      facts: completeFacts({ sourceDate: "2026-08-30" }),
      now: NOW,
      equityStructureBreakPresent: false,
    }),
    evaluateSignal1({
      facts: completeFacts(),
      now: NOW,
      equityStructureBreakPresent: false,
      evidenceStatus: "STALE",
    }),
    evaluateSignal1({
      facts: completeFacts({ qqq: null, spy: null }),
      now: NOW,
      equityStructureBreakPresent: false,
    }),
  ];

  for (const result of cases) {
    assert.doesNotMatch(result.status, /CLEAR/i);
    assert.equal(result.watch, false);
    assert.equal(result.forcedFlowConfirmer, false);
    assert.equal(result.canCertifyClear, false);
    assert.equal(result.applyToSnapshot, false);
    assert.ok(result.status === "UNKNOWN" || result.status === "PARTIAL" || result.coverage === "PARTIAL" || result.coverage === "UNKNOWN");
  }

  const draft = evaluateSignal1({
    facts: completeFacts(),
    now: NOW,
    equityStructureBreakPresent: false,
    verificationStatus: "DRAFT",
  });
  assert.equal(draft.watch, true);
  assert.ok(draft.yoyChange !== null);
  assert.equal(draft.applyToSnapshot, false);
  assert.doesNotMatch(draft.status, /CLEAR/i);
});

test("verified complete Signal 1 evidence merges with zero independent votes and does not move B2 gates", () => {
  const snapshot = copyForwardSnapshot(cloneSnapshot(), NOW);
  snapshot.b2.slow[0].state = "MISSING";
  snapshot.b2.slow[2].state = "MISSING";
  const priorSlow = snapshot.b2.slow.map((gate) => gate.state);
  const priorFast = snapshot.b2.fast.map((gate) => gate.state);
  const july = completeFacts({ referenceMonth: "2026-07", sourceDate: "2026-08-21" });
  const evaluation = evaluateSignal1({
    facts: july,
    now: NOW,
    equityStructureBreakPresent: false,
  });
  const entry = toSignal1ManualEntry(july, {
    ...verifiedMeta({ reviewDate: "2026-09-21" }),
    evaluation,
  });

  const result = mergeVerifiedManualEvidence(snapshot, [entry], NOW);
  const updated = signal(snapshot, 1);

  assert.equal(result.applied, 1);
  assert.equal(updated.status, "WATCH");
  assert.equal(updated.state_vote, "0 independent votes");
  assert.equal(updated.evidence_path, "HUMAN_VERIFIED");
  assert.equal(updated.source_url, FINRA_MARGIN_STATISTICS_URL);
  assert.match(updated.current_value, /2026-07/);
  assert.deepEqual(snapshot.b2.slow.map((gate) => gate.state), priorSlow);
  assert.deepEqual(snapshot.b2.fast.map((gate) => gate.state), priorFast);

  snapshot.state.code = "B1";
  const transition = applyCanonicalTransition(snapshot);
  assert.equal(transition.changed, false);
  assert.equal(snapshot.state.code, "B1");
});

test("a later check of the same FINRA month can replace the retained observation", () => {
  const snapshot = copyForwardSnapshot(cloneSnapshot(), NOW);
  const july = completeFacts({ referenceMonth: "2026-07", sourceDate: "2026-08-21", debitBalanceUsd: 1.4e12 });
  mergeVerifiedManualEvidence(snapshot, [toSignal1ManualEntry(july, {
    ...verifiedMeta({ checkedDate: "2026-08-21", reviewDate: "2026-09-21" }),
    evaluation: evaluateSignal1({ facts: july, now: NOW, equityStructureBreakPresent: false }),
  })], NOW);
  assert.match(signal(snapshot, 1).current_value, /1\.400T/);

  const corrected = completeFacts({ referenceMonth: "2026-07", sourceDate: "2026-08-21", debitBalanceUsd: 1.502e12 });
  const later = "2026-08-22T18:00:00.000Z";
  const result = mergeVerifiedManualEvidence(snapshot, [toSignal1ManualEntry(corrected, {
    ...verifiedMeta({ checkedDate: "2026-08-22", reviewDate: "2026-09-21" }),
    evaluation: evaluateSignal1({ facts: corrected, now: later, equityStructureBreakPresent: false }),
  })], later);
  assert.equal(result.applied, 1);
  assert.match(signal(snapshot, 1).current_value, /1\.502T/);
});

test("draft, stale, future-dated, malformed, and generic Signal 1 inbox entries do not merge as WATCH or CLEAR", () => {
  const snapshot = copyForwardSnapshot(cloneSnapshot(), NOW);
  signal(snapshot, 1).status = "WATCH";
  const prior = signal(snapshot, 1).current_value;
  const genericWatch: ManualEvidenceEntry = {
    id: "generic-watch",
    signalId: 1,
    signalName: "Runnable leverage",
    sourceUrl: FINRA_MARGIN_STATISTICS_URL,
    observationDate: "2026-07-31",
    checkedDate: "2026-08-22",
    conclusion: "WATCH",
    supportingFact: "Margin looks high",
    evidenceStatus: "CURRENT",
    reviewDate: "2026-09-21",
    notes: "",
    verificationStatus: "VERIFIED",
  };
  const entries: ManualEvidenceEntry[] = [
    toSignal1ManualEntry(completeFacts(), {
      ...verifiedMeta({ reviewDate: "2026-09-21", verificationStatus: "DRAFT" }),
      evaluation: evaluateSignal1({ facts: completeFacts(), now: NOW, equityStructureBreakPresent: false, verificationStatus: "DRAFT" }),
    }),
    toSignal1ManualEntry(completeFacts(), {
      ...verifiedMeta({ reviewDate: "2026-09-21", evidenceStatus: "STALE" }),
      evaluation: evaluateSignal1({ facts: completeFacts(), now: NOW, equityStructureBreakPresent: false, evidenceStatus: "STALE" }),
    }),
    toSignal1ManualEntry(completeFacts({ sourceDate: "2026-08-30" }), {
      ...verifiedMeta({ checkedDate: "2026-08-30", reviewDate: "2026-09-21" }),
      evaluation: evaluateSignal1({ facts: completeFacts({ sourceDate: "2026-08-30" }), now: NOW, equityStructureBreakPresent: false }),
    }),
    toSignal1ManualEntry(completeFacts({ debitBalanceUsd: Number.NaN, sourceUrl: "not-a-url" }), {
      ...verifiedMeta({ reviewDate: "2026-09-21" }),
      evaluation: evaluateSignal1({
        facts: completeFacts({ debitBalanceUsd: Number.NaN, sourceUrl: "not-a-url" }),
        now: NOW,
        equityStructureBreakPresent: false,
      }),
    }),
    genericWatch,
  ];

  const result = mergeVerifiedManualEvidence(snapshot, entries, NOW);

  assert.equal(result.applied, 0);
  assert.equal(result.awaiting_verification, 1);
  assert.equal(signal(snapshot, 1).current_value, prior);
  assert.doesNotMatch(signal(snapshot, 1).status, /CLEAR/i);
});

test("DATA workflow distinguishes monthly review due, awaiting verification, and applied on next manual refresh", () => {
  assert.equal(expectedFinraReferenceMonth(NOW), "2026-07");

  const snapshot = cloneSnapshot();
  signal(snapshot, 1).effective_at = "2026-06-30T20:00:00.000Z";
  signal(snapshot, 1).observed_at = "2026-06-30T20:00:00.000Z";
  signal(snapshot, 1).current_value = "$1.502T · +49.0% YoY · 2026-06";

  const due = finraWorkflowState({ now: NOW, snapshot, entries: [] });
  assert.equal(due.monthlyReviewDue, true);
  assert.equal(due.awaitingVerification, false);
  assert.equal(due.appliedOnNextManualRefresh, false);

  const draft = toSignal1ManualEntry(completeFacts({ referenceMonth: "2026-07" }), {
    ...verifiedMeta({ verificationStatus: "DRAFT", reviewDate: "2026-09-21" }),
    evaluation: evaluateSignal1({
      facts: completeFacts({ referenceMonth: "2026-07" }),
      now: NOW,
      equityStructureBreakPresent: false,
      verificationStatus: "DRAFT",
    }),
  });
  const awaiting = finraWorkflowState({ now: NOW, snapshot, entries: [draft] });
  assert.equal(awaiting.awaitingVerification, true);
  assert.equal(awaiting.appliedOnNextManualRefresh, false);

  const verified = toSignal1ManualEntry(completeFacts({ referenceMonth: "2026-07" }), {
    ...verifiedMeta({ reviewDate: "2026-09-21" }),
    evaluation: evaluateSignal1({
      facts: completeFacts({ referenceMonth: "2026-07" }),
      now: NOW,
      equityStructureBreakPresent: false,
    }),
  });
  const pending = finraWorkflowState({ now: NOW, snapshot, entries: [verified] });
  assert.equal(pending.appliedOnNextManualRefresh, true);
  assert.equal(pending.awaitingVerification, false);

  const incompleteVerified = toSignal1ManualEntry(completeFacts({ referenceMonth: "2026-07", qqq: null, spy: null }), {
    ...verifiedMeta({ reviewDate: "2026-09-21" }),
    evaluation: evaluateSignal1({
      facts: completeFacts({ referenceMonth: "2026-07", qqq: null, spy: null }),
      now: NOW,
      equityStructureBreakPresent: false,
    }),
  });
  const notPending = finraWorkflowState({ now: NOW, snapshot, entries: [incompleteVerified] });
  assert.equal(notPending.appliedOnNextManualRefresh, false);

  assert.equal(nextFinraReviewDate("2026-06", NOW), "2026-09-21");
  assert.equal(nextFinraReviewDate("2026-07", NOW), "2026-09-21");
  const expiredReview = toSignal1ManualEntry(completeFacts({ referenceMonth: "2026-07" }), {
    ...verifiedMeta({ reviewDate: "2026-08-21" }),
    evaluation: evaluateSignal1({
      facts: completeFacts({ referenceMonth: "2026-07" }),
      now: NOW,
      equityStructureBreakPresent: false,
    }),
  });
  assert.equal(finraWorkflowState({ now: NOW, snapshot, entries: [expiredReview] }).appliedOnNextManualRefresh, false);
});
