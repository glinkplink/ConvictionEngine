import assert from "node:assert/strict";
import test from "node:test";
import { seedSnapshot } from "../data/canonical.ts";
import { assertEvidenceTimeline, assertUpdatedEvidenceTimelines } from "../engine/evidence.ts";
import { applyCanonicalTransition } from "../engine/macro.ts";
import { copyForwardSnapshot } from "../engine/snapshot.ts";

test("assertEvidenceTimeline accepts observed_at <= checked_at <= snapshot_at", () => {
  assert.doesNotThrow(() => assertEvidenceTimeline({
    observed_at: "2026-08-22T20:00:00.000Z",
    effective_at: "2026-08-22T20:00:00.000Z",
    checked_at: "2026-08-24T15:01:00.000Z",
    retrieved_at: "2026-08-24T15:01:00.000Z",
    cadence: "Daily close",
  }, "2026-08-24T15:02:00.000Z", "signal 4"));
});

test("assertEvidenceTimeline rejects future observations relative to check time", () => {
  assert.throws(
    () => assertEvidenceTimeline({
      observed_at: "2026-08-24T20:00:00.000Z",
      effective_at: "2026-08-24T20:00:00.000Z",
      checked_at: "2026-08-24T15:00:00.000Z",
      retrieved_at: "2026-08-24T15:00:00.000Z",
      cadence: "Daily close",
    }, "2026-08-24T15:01:00.000Z", "signal 4"),
    /Impossible evidence timeline/,
  );
});

test("date-only verified manual evidence may be checked later on the same UTC day", () => {
  assert.doesNotThrow(() => assertEvidenceTimeline({
    observed_at: "2026-08-23T20:00:00.000Z",
    effective_at: "2026-08-23T20:00:00.000Z",
    checked_at: "2026-08-24T20:00:00.000Z",
    retrieved_at: "2026-08-24T20:00:00.000Z",
    evidence_path: "HUMAN_VERIFIED",
  }, "2026-08-24T16:00:00.000Z", "signal 9"));
});

test("automated evidence still requires a completed snapshot timestamp", () => {
  assert.throws(
    () => assertEvidenceTimeline({
      observed_at: "2026-08-24T14:00:00.000Z",
      effective_at: "2026-08-24T14:00:00.000Z",
      checked_at: "2026-08-24T16:00:00.000Z",
      retrieved_at: "2026-08-24T16:00:00.000Z",
      evidence_path: "AUTOMATED",
    }, "2026-08-24T15:00:00.000Z", "signal 4"),
    /Impossible evidence timeline/,
  );
});

test("assertUpdatedEvidenceTimelines validates only refreshed signals", () => {
  assert.doesNotThrow(() => assertUpdatedEvidenceTimelines({
    snapshot_at: "2026-08-24T15:02:00.000Z",
    signals: [{
      signal_id: 4,
      observed_at: "2026-08-22T20:00:00.000Z",
      effective_at: "2026-08-22T20:00:00.000Z",
      checked_at: "2026-08-24T15:01:00.000Z",
      retrieved_at: "2026-08-24T15:01:00.000Z",
      cadence: "Daily close",
    }],
  }, new Set([4])));
});

test("newly completed evidence can promote a B1 snapshot through the slow B2 path", () => {
  const previous = structuredClone(seedSnapshot);
  previous.snapshot_at = "2026-08-22T16:00:00.000Z";
  previous.state.code = "B1";
  const snapshot = copyForwardSnapshot(previous, "2026-08-24T15:00:00.000Z");

  for (const signalId of [4, 7, 5]) {
    const signal = snapshot.signals.find((item) => item.signal_id === signalId)!;
    signal.observed_at = "2026-08-24T14:00:00.000Z";
    signal.effective_at = signal.observed_at;
    signal.checked_at = "2026-08-24T14:01:00.000Z";
    signal.retrieved_at = signal.checked_at;
    signal.expires_at = "2026-08-27T14:00:00.000Z";
    signal.evidence_path = "AUTOMATED";
    signal.freshness = "CURRENT";
  }
  for (const gate of snapshot.b2.slow) gate.state = "SATISFIED";

  assert.deepEqual(applyCanonicalTransition(snapshot), { changed: true, path: "slow" });
  assert.equal(snapshot.state.code, "B2");
});
