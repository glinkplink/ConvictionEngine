import assert from "node:assert/strict";
import test from "node:test";
import { seedSnapshot, type Signal, type Snapshot } from "../data/canonical.ts";
import {
  evidenceCanConfirmGate,
  evaluateObservationStatus,
  evaluateRetainedObservationStatus,
  expiresAt,
} from "../engine/evidence.ts";
import { applyCanonicalTransition } from "../engine/macro.ts";
import { mergeVerifiedManualEvidence } from "../engine/manual-evidence-merge.ts";
import { copyForwardSnapshot, rebuildSnapshotDerivedFields } from "../engine/snapshot.ts";
import type { ManualEvidenceEntry } from "../manual-evidence/model.ts";

const NOW = "2026-08-22T16:00:00.000Z";

function cloneSnapshot(snapshot: Snapshot = seedSnapshot): Snapshot {
  return JSON.parse(JSON.stringify(snapshot)) as Snapshot;
}

function signal(snapshot: Snapshot, id: number): Signal {
  return snapshot.signals.find((item) => item.signal_id === id)!;
}

function manualEntry(overrides: Partial<ManualEvidenceEntry> = {}): ManualEvidenceEntry {
  return {
    id: "ev-1",
    signalId: 9,
    signalName: "Warehouse / revolver terms",
    sourceUrl: "https://www.sec.gov/Archives/edgar/example.htm",
    observationDate: "2026-08-21",
    checkedDate: "2026-08-22",
    conclusion: "THRESHOLD_MET",
    supportingFact: "Borrower disclosed a material nonrenewal of the warehouse line.",
    evidenceStatus: "CURRENT",
    reviewDate: "2026-08-29",
    notes: "",
    verificationStatus: "VERIFIED",
    ...overrides,
  };
}

function freshChecked(snapshot: Snapshot, ids: number[], at = NOW) {
  for (const id of ids) {
    const item = signal(snapshot, id);
    item.observed_at = at;
    item.checked_at = at;
    item.effective_at = at;
    item.retrieved_at = at;
    item.expires_at = "2026-08-25T16:00:00.000Z";
    item.freshness = "CURRENT";
  }
}

test("VERIFIED current manual evidence merges on snapshot refresh", () => {
  const snapshot = copyForwardSnapshot(cloneSnapshot(), NOW);
  const result = mergeVerifiedManualEvidence(
    snapshot,
    [
      manualEntry({
        signalId: 6,
        signalName: "Broad credit",
      }),
    ],
    NOW,
  );
  const updated = signal(snapshot, 6);

  assert.equal(result.applied, 1);
  assert.equal(result.awaiting_verification, 0);
  assert.match(result.details.join("\n"), /applied/i);
  assert.equal(updated.current_value, "Borrower disclosed a material nonrenewal of the warehouse line.");
  assert.equal(updated.source_url, "https://www.sec.gov/Archives/edgar/example.htm");
  assert.equal(updated.evidence_path, "HUMAN_VERIFIED");
  assert.equal(updated.freshness, "CURRENT");
  assert.ok(new Date(updated.observed_at ?? "").getTime() > new Date("2026-08-20T00:00:00.000Z").getTime());
});

test("DRAFT, stale, expired, malformed, future, and older manual evidence do not merge", () => {
  const snapshot = copyForwardSnapshot(cloneSnapshot(), NOW);
  const prior = signal(snapshot, 9).current_value;
  const entries = [
    manualEntry({ id: "draft", verificationStatus: "DRAFT" }),
    manualEntry({ id: "stale", evidenceStatus: "STALE" }),
    manualEntry({ id: "unknown", evidenceStatus: "UNKNOWN" }),
    manualEntry({ id: "expired", reviewDate: "2026-08-10" }),
    manualEntry({ id: "malformed", observationDate: "not-a-date", checkedDate: "also-bad" }),
    manualEntry({ id: "future", observationDate: "2026-08-30" }),
    manualEntry({
      id: "older",
      signalId: 6,
      signalName: "Broad credit",
      observationDate: "2026-08-01",
      supportingFact: "Older human credit mark",
    }),
  ];

  const result = mergeVerifiedManualEvidence(snapshot, entries, NOW);

  assert.equal(result.applied, 0);
  assert.equal(result.awaiting_verification, 1);
  assert.ok(result.skipped_stale_or_older >= 5);
  assert.equal(signal(snapshot, 9).current_value, prior);
  assert.notEqual(signal(snapshot, 6).current_value, "Older human credit mark");
  assert.match(result.details.join("\n"), /awaiting verification/i);
  assert.match(result.details.join("\n"), /stale|older|expired|malformed|future/i);
});

test("manual evidence cannot overwrite a newer automated observation", () => {
  const snapshot = copyForwardSnapshot(cloneSnapshot(), NOW);
  const credit = signal(snapshot, 6);
  credit.observed_at = "2026-08-21T20:00:00.000Z";
  credit.effective_at = credit.observed_at;
  credit.checked_at = NOW;
  credit.retrieved_at = NOW;
  credit.current_value = "Automated BBB 1.10%";
  credit.evidence_path = "AUTOMATED";
  credit.freshness = "CURRENT";

  const result = mergeVerifiedManualEvidence(snapshot, [
    manualEntry({
      id: "older-human",
      signalId: 6,
      signalName: "Broad credit",
      observationDate: "2026-08-20",
      supportingFact: "Human credit override that must not win",
    }),
  ], NOW);

  assert.equal(result.applied, 0);
  assert.ok(result.skipped_stale_or_older >= 1);
  assert.equal(signal(snapshot, 6).current_value, "Automated BBB 1.10%");
  assert.equal(signal(snapshot, 6).evidence_path, "AUTOMATED");
});

test("a stale or unknown supporting gate cannot promote B1 to B2", () => {
  const snapshot = cloneSnapshot();
  snapshot.snapshot_at = NOW;
  snapshot.state.code = "B1";
  snapshot.b2.slow[0].state = "SATISFIED";
  snapshot.b2.slow[1].state = "SATISFIED";
  snapshot.b2.slow[2].state = "SATISFIED";
  freshChecked(snapshot, [7, 5]);
  const equity = signal(snapshot, 4);
  equity.observed_at = "2026-07-01T20:00:00.000Z";
  equity.checked_at = "2026-07-01T20:00:00.000Z";
  equity.retrieved_at = equity.checked_at;
  equity.expires_at = "2026-07-04T20:00:00.000Z";
  equity.freshness = "STALE";
  equity.status = "RED — CONFIRMED FAILURE";

  const staleResult = applyCanonicalTransition(snapshot);
  assert.equal(staleResult.changed, false);
  assert.equal(snapshot.state.code, "B1");
  assert.notEqual(snapshot.b2.slow[0].state, "SATISFIED");

  const unknown = cloneSnapshot();
  unknown.snapshot_at = NOW;
  unknown.state.code = "B1";
  unknown.b2.slow[0].state = "SATISFIED";
  unknown.b2.slow[1].state = "SATISFIED";
  unknown.b2.slow[2].state = "SATISFIED";
  freshChecked(unknown, [4, 5]);
  const financing = signal(unknown, 7);
  financing.freshness = "UNKNOWN";
  financing.observed_at = "";
  financing.checked_at = "";
  financing.expires_at = "";
  financing.status = "RED";

  const unknownResult = applyCanonicalTransition(unknown);
  assert.equal(unknownResult.changed, false);
  assert.equal(unknown.state.code, "B1");
  assert.notEqual(unknown.b2.slow[1].state, "SATISFIED");
});

test("valid complete slow-path cluster still promotes B1 to B2", () => {
  const snapshot = cloneSnapshot();
  snapshot.snapshot_at = NOW;
  snapshot.state.code = "B1";
  snapshot.b2.slow[0].state = "SATISFIED";
  snapshot.b2.slow[1].state = "SATISFIED";
  snapshot.b2.slow[2].state = "SATISFIED";
  freshChecked(snapshot, [4, 7, 5]);
  signal(snapshot, 4).status = "RED — CONFIRMED FAILURE";
  signal(snapshot, 7).status = "RED";
  signal(snapshot, 5).status = "YELLOW MULTIPLIER";

  const result = applyCanonicalTransition(snapshot);
  assert.equal(result.changed, true);
  assert.equal(result.path, "slow");
  assert.equal(snapshot.state.code, "B2");
});

test("fresh qVWAP RED and broad-credit RED drop conflicting copied-forward veto prose without forcing B2", () => {
  const previous = cloneSnapshot();
  const snapshot = copyForwardSnapshot(previous, NOW);
  const equity = signal(snapshot, 4);
  equity.status = "RED — CONFIRMED FAILURE";
  equity.state_vote = "Equity-structure failure";
  equity.current_value = "QQQ and SOXX completed the quarterly-VWAP failure sequence";
  equity.explanation = "Both proxies completed the canonical confirmation sequence.";
  equity.last_change = "No confirmed break";
  equity.freshness = "CURRENT";
  equity.coverage = "FULL";
  equity.evidence_path = "AUTOMATED";
  freshChecked(snapshot, [4, 6], NOW);
  snapshot.b2.slow[0] = {
    condition: "QQQ/SOXX confirmed qVWAP failure",
    state: "SATISFIED",
    nearest: "Both structures remain intact",
  };

  const credit = signal(snapshot, 6);
  credit.status = "RED";
  credit.state_vote = "Broad-credit red";
  credit.current_value = "BBB 2.10% · HY 5.00% · Baa–10Y 2.80%";
  credit.explanation = "63-observation changes crossed the red-equivalent threshold.";
  credit.last_change = "No material widening";
  credit.freshness = "CURRENT";
  credit.coverage = "FULL";
  credit.evidence_path = "AUTOMATED";

  snapshot.b2.slow[1].state = "WATCH";
  snapshot.b2.slow[2].state = "MISSING";
  snapshot.state.code = "B1";

  const transition = applyCanonicalTransition(snapshot);
  rebuildSnapshotDerivedFields(snapshot, previous);

  assert.equal(transition.changed, false);
  assert.equal(snapshot.state.code, "B1");
  assert.equal(snapshot.b2.slow[0].state, "SATISFIED");
  assert.doesNotMatch(snapshot.active_vetoes.join(" | "), /QQQ\/SOXX structure intact/i);
  assert.doesNotMatch(snapshot.active_vetoes.join(" | "), /Broad credit calm/i);
  assert.doesNotMatch(snapshot.why_still_long.join(" "), /QQQ\/SOXX structure remains intact/i);
  assert.doesNotMatch(snapshot.why_still_long.join(" "), /Broad credit remains calm/i);
  assert.doesNotMatch(snapshot.b2.slow[0].nearest, /intact/i);
  assert.doesNotMatch(signal(snapshot, 4).last_change, /no confirmed break/i);
  assert.doesNotMatch(signal(snapshot, 6).last_change, /no material widening/i);
});

test("data-quality counts do not report unavailable or manual streams as fresh full automation", () => {
  const snapshot = copyForwardSnapshot(cloneSnapshot(), NOW);
  rebuildSnapshotDerivedFields(snapshot, seedSnapshot);

  const quality = snapshot.data_quality;
  assert.ok(quality.manual >= 1);
  assert.ok(quality.coverage_pct < 100);

  const stablecoin = signal(snapshot, 13);
  assert.equal(stablecoin.coverage, "PARTIAL");
  assert.notEqual(stablecoin.freshness, "LIVE");

  const humanOnly = signal(snapshot, 1);
  assert.notEqual(humanOnly.coverage, "FULL");
});

test("an old observed source fetched today is STALE and cannot satisfy a B2 gate", () => {
  const snapshot = cloneSnapshot();
  snapshot.snapshot_at = NOW;
  snapshot.state.code = "B1";
  snapshot.b2.slow[0].state = "SATISFIED";
  snapshot.b2.slow[1].state = "SATISFIED";
  snapshot.b2.slow[2].state = "SATISFIED";
  freshChecked(snapshot, [7, 5]);
  const equity = signal(snapshot, 4);
  equity.observed_at = "2026-07-01T20:00:00.000Z";
  equity.effective_at = equity.observed_at;
  equity.checked_at = NOW;
  equity.retrieved_at = NOW;
  equity.expires_at = expiresAt(NOW, equity.cadence);
  equity.freshness = "CURRENT";
  equity.status = "RED — CONFIRMED FAILURE";
  equity.evidence_path = "AUTOMATED";

  assert.equal(evaluateObservationStatus(equity.observed_at!, NOW, equity.cadence), "STALE");
  assert.equal(evaluateRetainedObservationStatus(equity, NOW), "STALE");
  assert.equal(evidenceCanConfirmGate(equity, NOW), false);

  const result = applyCanonicalTransition(snapshot);
  assert.equal(result.changed, false);
  assert.equal(snapshot.state.code, "B1");
  assert.notEqual(snapshot.b2.slow[0].state, "SATISFIED");
});

test("a fresh observed source remains valid after a same-day retrieval", () => {
  const observedAt = "2026-08-21T20:00:00.000Z";
  const snapshot = cloneSnapshot();
  snapshot.snapshot_at = NOW;
  snapshot.state.code = "B1";
  snapshot.b2.slow[0].state = "SATISFIED";
  snapshot.b2.slow[1].state = "SATISFIED";
  snapshot.b2.slow[2].state = "SATISFIED";
  freshChecked(snapshot, [4, 7, 5], observedAt);
  for (const id of [4, 7, 5]) {
    const item = signal(snapshot, id);
    item.checked_at = NOW;
    item.retrieved_at = NOW;
    item.expires_at = expiresAt(observedAt, item.cadence);
  }
  signal(snapshot, 4).status = "RED — CONFIRMED FAILURE";
  signal(snapshot, 7).status = "RED";
  signal(snapshot, 5).status = "YELLOW MULTIPLIER";

  const equity = signal(snapshot, 4);
  assert.equal(evaluateObservationStatus(observedAt, NOW, equity.cadence), "VALID");
  assert.equal(evaluateRetainedObservationStatus(equity, NOW), "VALID");
  assert.equal(evidenceCanConfirmGate(equity, NOW), true);

  const result = applyCanonicalTransition(snapshot);
  assert.equal(result.changed, true);
  assert.equal(snapshot.state.code, "B2");
});

test("Friday Signals 4 and 5 remain gate-eligible while Monday bars propagate", () => {
  const snapshot = cloneSnapshot();
  snapshot.snapshot_at = "2026-08-24T21:15:00.000Z";
  snapshot.state.code = "B1";
  snapshot.b2.slow[0].state = "SATISFIED";
  snapshot.b2.slow[1].state = "SATISFIED";
  snapshot.b2.slow[2].state = "SATISFIED";
  freshChecked(snapshot, [7], "2026-08-24T20:00:00.000Z");

  for (const id of [4, 5]) {
    const item = signal(snapshot, id);
    item.observed_at = "2026-08-21T20:00:00.000Z";
    item.effective_at = item.observed_at;
    item.checked_at = "2026-08-21T20:30:00.000Z";
    item.retrieved_at = item.checked_at;
    item.expires_at = "2026-08-24T20:00:00.000Z";
    item.freshness = "CURRENT";
    item.evidence_path = "AUTOMATED";
  }
  signal(snapshot, 4).status = "RED — CONFIRMED FAILURE";
  signal(snapshot, 5).status = "YELLOW MULTIPLIER";
  signal(snapshot, 7).status = "RED";

  assert.equal(evaluateRetainedObservationStatus(signal(snapshot, 4), snapshot.snapshot_at), "VALID");
  assert.equal(evaluateRetainedObservationStatus(signal(snapshot, 5), snapshot.snapshot_at), "VALID");
  assert.deepEqual(applyCanonicalTransition(snapshot), { changed: true, path: "slow" });
  assert.equal(snapshot.state.code, "B2");
});

test("a legacy stored expiry cannot extend freshness beyond the observed-at deadline", () => {
  const observedAt = "2026-07-01T20:00:00.000Z";
  const cadence = "Daily calculation";
  const legacy = {
    observed_at: observedAt,
    effective_at: observedAt,
    checked_at: NOW,
    retrieved_at: NOW,
    expires_at: expiresAt(NOW, cadence),
    cadence,
    freshness: "CURRENT",
    evidence_path: "AUTOMATED" as const,
  };

  assert.ok(new Date(legacy.expires_at).getTime() > new Date(NOW).getTime());
  assert.equal(evaluateObservationStatus(observedAt, NOW, cadence), "STALE");
  assert.equal(evaluateRetainedObservationStatus(legacy, NOW), "STALE");
  assert.equal(evidenceCanConfirmGate(legacy, NOW), false);
});

test("an explicit stale collector result remains stale when a newer component timestamp is retained", () => {
  const snapshot = cloneSnapshot();
  snapshot.snapshot_at = NOW;
  freshChecked(snapshot, snapshot.signals.map((item) => item.signal_id));
  const stablecoin = signal(snapshot, 13);
  stablecoin.freshness = "STALE";
  stablecoin.coverage = "PARTIAL";
  stablecoin.observed_at = NOW;
  stablecoin.checked_at = NOW;
  stablecoin.expires_at = expiresAt(NOW, stablecoin.cadence);

  assert.equal(evidenceCanConfirmGate(stablecoin, NOW), false);
  rebuildSnapshotDerivedFields(snapshot);
  assert.equal(snapshot.data_quality.stale, 1);
});

test("future checkedDate and invalid manual date ordering are skipped", () => {
  const snapshot = copyForwardSnapshot(cloneSnapshot(), NOW);
  const prior = signal(snapshot, 9).current_value;
  const entries = [
    manualEntry({ id: "future-checked", checkedDate: "2026-08-23" }),
    manualEntry({
      id: "checked-before-observed",
      observationDate: "2026-08-21",
      checkedDate: "2026-08-20",
      reviewDate: "2026-08-29",
    }),
    manualEntry({
      id: "review-before-checked",
      observationDate: "2026-08-20",
      checkedDate: "2026-08-22",
      reviewDate: "2026-08-21",
    }),
  ];

  const result = mergeVerifiedManualEvidence(snapshot, entries, NOW);

  assert.equal(result.applied, 0);
  assert.ok(result.skipped_stale_or_older >= 3);
  assert.equal(signal(snapshot, 9).current_value, prior);
  assert.match(result.details.join("\n"), /future-dated/);
  assert.match(result.details.join("\n"), /invalid date order/);
});

test("a completed B2 transition has no stale B1-derived rationale", () => {
  const snapshot = cloneSnapshot();
  snapshot.snapshot_at = NOW;
  snapshot.state.code = "B1";
  snapshot.b2.slow[0].state = "SATISFIED";
  snapshot.b2.slow[1].state = "SATISFIED";
  snapshot.b2.slow[2].state = "SATISFIED";
  freshChecked(snapshot, [4, 7, 5]);
  signal(snapshot, 4).status = "RED — CONFIRMED FAILURE";
  signal(snapshot, 7).status = "RED";
  signal(snapshot, 5).status = "YELLOW MULTIPLIER";

  const transition = applyCanonicalTransition(snapshot);
  rebuildSnapshotDerivedFields(snapshot);

  assert.equal(transition.changed, true);
  assert.equal(snapshot.state.code, "B2");
  const rationale = [...snapshot.why_still_long, ...snapshot.why_b1].join(" | ");
  assert.doesNotMatch(rationale, /exit path must be prepared/i);
  assert.doesNotMatch(rationale, /risk is still permitted/i);
  assert.doesNotMatch(rationale, /why B1 warnings are active/i);
  assert.doesNotMatch(rationale, /Fast-shock yen\/volatility and funding gates are not satisfied/i);
  assert.equal(snapshot.why_still_long.length, 0);
  assert.equal(snapshot.why_b1.length, 0);
});
