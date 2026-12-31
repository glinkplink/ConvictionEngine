import assert from "node:assert/strict";
import test from "node:test";

import { beginScope, failedScope, readyScope, visibleBundle } from "../lib/thousandx-lab/scope-bundle.ts";

const empty = { events: [] as string[], notes: [] as string[] };

test("a scope change hides the previous book's records until the new request finishes", () => {
  const previous = readyScope("scope-a", { events: ["old-event"], notes: ["old-note"] });
  const shown = visibleBundle(previous, "scope-b", empty);
  assert.equal(shown.scopeId, "scope-b");
  assert.equal(shown.status, "loading");
  assert.deepEqual(shown.records, empty);
  const failed = failedScope(previous, "scope-b", "The journal did not load.", empty);
  assert.equal(failed.scopeId, "scope-b");
  assert.equal(failed.status, "error");
  assert.equal(failed.error, "The journal did not load.");
  assert.deepEqual(failed.records.events, []);
});

test("a failed reload of the same book keeps that book's records and shows the error", () => {
  const current = readyScope("scope-a", { events: ["kept"], notes: [] });
  const loading = { ...current, status: "loading" as const, error: null };
  const failed = failedScope(loading, "scope-a", "The journal did not load.", empty);
  assert.deepEqual(failed.records.events, ["kept"]);
  assert.equal(failed.status, "error");
  assert.equal(beginScope("", empty).status, "idle");
});
