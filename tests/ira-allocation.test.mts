import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

test("IRA holdings table uses one NAV basis for row allocation", () => {
  const source = readFileSync(new URL("../components/IraPortfolio.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(source, /holdingsPct/);
  assert.match(source, /allocationLabel\(allocationOf\(position\.marketValue/);
  assert.match(source, /allocationNav/);
  assert.match(source, /Holdings total/);
});
