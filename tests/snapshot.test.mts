import assert from "node:assert/strict";
import test from "node:test";
import { copyForwardSnapshot } from "../engine/snapshot.ts";

test("refresh inheritance copies the latest verified snapshot without fabricating observations", () => {
  const previous = {
    snapshot_at: "2026-08-20T12:00:00.000Z",
    previous_snapshot_at: null,
    signals: [{
      current_value: "verified custom observation",
      observed_at: "2026-08-19T09:00:00.000Z",
      checked_at: "2026-08-20T08:00:00.000Z",
    }],
    what_changed: [{ kind: "neutral", text: "prior record" }],
    refresh_report: { should: "be cleared" },
  };

  const next = copyForwardSnapshot(previous as never, "2026-08-21T12:00:00.000Z");
  assert.equal(next.previous_snapshot_at, previous.snapshot_at);
  assert.equal(next.snapshot_at, "2026-08-21T12:00:00.000Z");
  assert.equal(next.signals[0].current_value, "verified custom observation");
  assert.equal(next.signals[0].observed_at, "2026-08-19T09:00:00.000Z");
  assert.equal(next.signals[0].checked_at, "2026-08-20T08:00:00.000Z");
  assert.deepEqual(next.what_changed, []);
  assert.notEqual(next, previous);
  assert.notEqual(next.signals[0], previous.signals[0]);
});
