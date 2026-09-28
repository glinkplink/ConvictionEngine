import assert from "node:assert/strict";
import test from "node:test";

import { explicitFinite, reduceSubmission } from "../lib/thousandx-lab/campaign-report.ts";

test("blank P&L is not zero, and an entered zero stays valid", () => {
  assert.equal(explicitFinite(""), null);
  assert.equal(explicitFinite("   "), null);
  assert.equal(explicitFinite("abc"), null);
  assert.equal(explicitFinite("0"), 0);
  assert.equal(explicitFinite(" -4 "), -4);
  assert.equal(explicitFinite("12.5"), 12.5);
});

test("a reduction keeps its report id across an uncertain retry and mints a new id after the terms change", () => {
  let n = 0;
  const mint = () => `id-${++n}`;
  const first = reduceSubmission(null, "10", "0.5", mint);
  assert.ok(first);
  assert.equal(first.pending.reportId, "id-1");
  assert.equal(first.realizedPnl, 10);
  const retry = reduceSubmission(first.pending, "10", "0.5", mint);
  assert.equal(retry?.pending.reportId, "id-1");
  assert.equal(n, 1);
  const changed = reduceSubmission(first.pending, "11", "0.5", mint);
  assert.equal(changed?.pending.reportId, "id-2");
  assert.equal(reduceSubmission(first.pending, "", "0.5", mint), null);
  const zero = reduceSubmission(null, "0", "0.5", mint);
  assert.equal(zero?.realizedPnl, 0);
  const zeroRetry = reduceSubmission(zero?.pending ?? null, "0", "0.5", mint);
  assert.equal(zeroRetry?.pending.reportId, zero?.pending.reportId);
});
