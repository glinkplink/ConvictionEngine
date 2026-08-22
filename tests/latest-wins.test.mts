import assert from "node:assert/strict";
import test from "node:test";
import { createLatestWinsGate } from "../lib/latest-wins.ts";

test("stale GET response is dropped after a newer POST begins", async () => {
  const gate = createLatestWinsGate();
  const applied: string[] = [];

  const getId = gate.begin();
  const postId = gate.begin();

  const apply = (id: number, label: string) => {
    if (gate.isLatest(id)) applied.push(label);
  };

  await new Promise((resolve) => setTimeout(resolve, 10));
  apply(getId, "get");
  apply(postId, "post");

  assert.deepEqual(applied, ["post"]);
});

test("stale finally does not clear a newer refreshing flag", async () => {
  const gate = createLatestWinsGate();
  let refreshing = false;

  const end = (id: number) => {
    if (gate.isLatest(id)) refreshing = false;
  };

  const slowId = gate.begin();
  refreshing = true;
  const fastId = gate.begin();
  refreshing = true;

  end(slowId);
  assert.equal(refreshing, true);
  end(fastId);
  assert.equal(refreshing, false);
});

test("stale failure does not replace a newer error", async () => {
  const gate = createLatestWinsGate();
  let error: string | null = null;

  const slowId = gate.begin();
  const fastId = gate.begin();
  error = "newer failure";

  if (gate.isLatest(slowId)) error = "stale failure";
  assert.equal(error, "newer failure");
  assert.equal(gate.isLatest(fastId), true);
});

test("stale PATCH does not dispatch follow-up POST after a newer operation", async () => {
  const gate = createLatestWinsGate();
  const dispatched: string[] = [];

  const patchId = gate.begin();
  const newerId = gate.begin();

  const maybeDispatchPost = (originId: number) => {
    if (gate.isLatest(originId)) dispatched.push("post");
  };

  maybeDispatchPost(patchId);
  assert.deepEqual(dispatched, []);
  assert.equal(gate.isLatest(newerId), true);
});

test("the forced POST after a current PATCH owns the refreshing lifecycle", () => {
  const gate = createLatestWinsGate();
  let refreshing = true;

  const patchId = gate.begin();
  const forcedPostId = gate.begin();

  // The completed PATCH is stale once it hands off to its forced POST.
  if (gate.isLatest(patchId)) refreshing = false;
  assert.equal(refreshing, true);

  if (gate.isLatest(forcedPostId)) refreshing = false;
  assert.equal(refreshing, false);
});
