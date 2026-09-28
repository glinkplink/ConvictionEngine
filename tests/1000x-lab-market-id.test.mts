import assert from "node:assert/strict";
import test from "node:test";

import { labMarketId, resolveLabMarket } from "../lib/thousandx-lab/market-id.ts";

test("a namespaced ticker is not uppercased into a second prefix", () => {
  const resolved = resolveLabMarket("xyz", "xyz:GOLD");
  assert.equal("error" in resolved, false);
  if ("error" in resolved) return;
  assert.equal(resolved.dex, "xyz");
  assert.equal(resolved.coin, "GOLD");
  assert.equal(resolved.marketId, "xyz:GOLD");
  assert.equal(resolved.displaySymbol, "GOLD");
  assert.notEqual(resolved.marketId, `xyz:${"xyz:GOLD".toUpperCase()}`);
  assert.equal(labMarketId("xyz", "XYZ:GOLD"), "xyz:GOLD");
  assert.equal(labMarketId("", "ETH"), "ETH");
  assert.equal(labMarketId("xyz", "GOLD"), "xyz:GOLD");
});

test("conflicting ticker and DEX namespaces are rejected", () => {
  const conflict = resolveLabMarket("abc", "xyz:GOLD");
  assert.deepEqual(conflict, { error: "ticker namespace conflicts with the DEX" });
  assert.equal(labMarketId("abc", "xyz:GOLD"), "");
  const blankDex = resolveLabMarket("", "xyz:GOLD");
  assert.equal("error" in blankDex, true);
});
