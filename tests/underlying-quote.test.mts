import assert from "node:assert/strict";
import test from "node:test";

import { evaluateMarketSessionObservationStatus } from "../engine/evidence.ts";
import {
  fetchYahooIntradayQuote,
  getUnderlyingQuote,
  clearUnderlyingQuoteCacheForTests,
  setUnderlyingQuoteFetcherForTests,
  mapUnderlyingQuoteStatus,
  type UnderlyingQuote,
} from "../collectors/underlying-quote.ts";

test("market session keeps Friday observation VALID over weekend", () => {
  const fridayClose = "2026-08-21T20:00:00.000Z";
  const saturdayCheck = "2026-08-22T14:00:00.000Z";
  assert.equal(evaluateMarketSessionObservationStatus(fridayClose, saturdayCheck), "VALID");
  assert.equal(mapUnderlyingQuoteStatus(fridayClose, saturdayCheck), "CURRENT");
});

test("intraday quote mapper respects session STALE after expiry", () => {
  const observedAt = "2026-08-10T20:00:00.000Z";
  const checkedAt = "2026-08-25T15:00:00.000Z";
  assert.equal(evaluateMarketSessionObservationStatus(observedAt, checkedAt), "STALE");
  assert.equal(mapUnderlyingQuoteStatus(observedAt, checkedAt), "STALE");
});

test("in-session quotes older than 15 minutes are AGING, not STALE", () => {
  const observedAt = "2026-08-25T13:30:00.000Z";
  const checkedAt = "2026-08-25T14:00:00.000Z";
  assert.equal(evaluateMarketSessionObservationStatus(observedAt, checkedAt), "VALID");
  assert.equal(mapUnderlyingQuoteStatus(observedAt, checkedAt), "AGING");
});

test("intraday collector requests 1-minute chart, not daily bars", async () => {
  const originalFetch = globalThis.fetch;
  let requested = "";
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    requested = String(input);
    return new Response(JSON.stringify({
      chart: {
        result: [{
          timestamp: [1_777_000_000],
          indicators: { quote: [{ close: [12.5] }] },
          meta: { regularMarketPrice: 12.5, regularMarketTime: 1_777_000_000 },
        }],
      },
    }), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  try {
    const quote = await fetchYahooIntradayQuote("USAS");
    assert.match(requested, /interval=1m/);
    assert.match(requested, /range=1d/);
    assert.doesNotMatch(requested, /interval=1d/);
    assert.equal(quote.price, 12.5);
    assert.equal(quote.source.includes("interval=1m"), true);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("intraday collector never fabricates an observation time from the request time", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response(JSON.stringify({
    chart: { result: [{ meta: { regularMarketPrice: 12.5 } }] },
  }), { status: 200, headers: { "content-type": "application/json" } })) as typeof fetch;
  try {
    const quote = await fetchYahooIntradayQuote("USAS");
    assert.equal(quote.price, null);
    assert.equal(quote.observedAt, null);
    assert.equal(quote.status, "UNAVAILABLE");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("getUnderlyingQuote uses cache within TTL", async () => {
  clearUnderlyingQuoteCacheForTests();
  let calls = 0;
  setUnderlyingQuoteFetcherForTests(async (symbol): Promise<UnderlyingQuote> => {
    calls += 1;
    return {
      symbol,
      price: 42,
      observedAt: "2026-08-25T15:00:00.000Z",
      source: "mock",
      status: "CURRENT",
    };
  });
  try {
    const q1 = await getUnderlyingQuote("TESTCACHE");
    const q2 = await getUnderlyingQuote("TESTCACHE");
    assert.equal(calls, 1);
    assert.equal(q1.price, 42);
    assert.equal(q2.price, 42);
  } finally {
    setUnderlyingQuoteFetcherForTests(null);
    clearUnderlyingQuoteCacheForTests();
  }
});
