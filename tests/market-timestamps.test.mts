import assert from "node:assert/strict";
import test from "node:test";
import { isFutureObservation, observationInstant, rejectFutureObservations } from "../engine/evidence.ts";

test("daily market observations reject future-dated closes before US market close", () => {
  const checkedAt = "2026-08-24T15:00:00.000Z";
  const rows = rejectFutureObservations([
    { date: "2026-08-22", value: 100 },
    { date: "2026-08-24", value: 101 },
  ], checkedAt);
  assert.deepEqual(rows, [{ date: "2026-08-22", value: 100 }]);
  assert.equal(isFutureObservation(observationInstant("2026-08-24"), checkedAt), true);
  assert.equal(isFutureObservation(observationInstant("2026-08-22"), checkedAt), false);
});

test("DefiLlama-style daily supply rows reject future dates the same way", () => {
  const checkedAt = "2026-08-24T14:30:00.000Z";
  const history = rejectFutureObservations([
    { date: "2026-08-23", value: 1_000_000_000 },
    { date: "2026-08-24", value: 1_010_000_000 },
  ], checkedAt);
  assert.deepEqual(history, [{ date: "2026-08-23", value: 1_000_000_000 }]);
});
