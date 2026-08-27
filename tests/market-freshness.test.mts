import assert from "node:assert/strict";
import test from "node:test";
import { dailyMarketTickerFreshness } from "../engine/evidence.ts";

test("daily market tickers use session-aware CURRENT instead of intraday LIVE", () => {
  const fridayClose = "2026-08-21T20:00:00.000Z";
  const saturdayCheck = "2026-08-22T16:00:00.000Z";
  assert.equal(dailyMarketTickerFreshness(fridayClose, saturdayCheck), "CURRENT");
});

test("daily market tickers become STALE after the session publication window", () => {
  const observedAt = "2026-08-21T20:00:00.000Z";
  const checkedAt = "2026-08-26T21:30:00.000Z";
  assert.equal(dailyMarketTickerFreshness(observedAt, checkedAt), "STALE");
});
