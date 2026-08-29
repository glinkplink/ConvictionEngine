import assert from "node:assert/strict";
import test from "node:test";
import { collectorFor } from "../collectors/registry.ts";
import {
  SIGNAL_7_BASKET_FROZEN_AT,
  SIGNAL_7_BASKET_MAP,
  SIGNAL_7_BASKET_MAP_VERSION,
  SIGNAL_7_CANON_ISSUERS,
  SIGNAL_7_ELIGIBLE_DEBT_ISSUERS,
  SIGNAL_7_FROZEN_SENIOR_ISSUERS,
  liveSignal7Instruments,
  unresolvedSignal7Issuers,
  type Signal7MapRow,
} from "../collectors/signal7-basket-map.ts";
import {
  FINRA_FIXED_INCOME_LANDING_URL,
  collectTraceBasket,
  parseTraceIssuerDocument,
  type TraceIssuerFetchResult,
} from "../collectors/trace.ts";

const TEST_SOURCE_URL = "https://trace-provider.test/dated-input/68389XDX0/2026-08-27";

function liveRow(ticker: "ORCL" | "EQIX"): Signal7MapRow {
  return {
    ticker,
    eligibility: "LIVE",
    legalName: ticker === "ORCL" ? "Oracle Corporation" : "Equinix, Inc.",
    instrument: {
      ticker,
      legalName: ticker === "ORCL" ? "Oracle Corporation" : "Equinix, Inc.",
      description: "test fixture senior note",
      cusip: ticker === "ORCL" ? "68389XDX0" : "29444UBG0",
      isin: ticker === "ORCL" ? "US68389XDX03" : "US29444UBG04",
      couponPct: ticker === "ORCL" ? 4.95 : 2.15,
      maturity: ticker === "ORCL" ? "2031-02-04" : "2030-07-15",
      seniority: "SENIOR_UNSECURED",
      currency: "USD",
      identitySourceUrl: "https://www.sec.gov/test-fixture",
    },
  };
}

function unresolvedRow(ticker: "CRWV"): Signal7MapRow {
  return {
    ticker,
    eligibility: "UNRESOLVED",
    legalName: "CoreWeave, Inc.",
    unresolvedReason: "CUSIP not printed in the primary filing used for this map version.",
  };
}

function issuerDocument(overrides: {
  instrumentId?: string;
  ticker?: string;
  sourceUrl?: unknown;
  releasedAt?: string | null;
  observations?: Array<Record<string, unknown>>;
} = {}) {
  return JSON.stringify({
    instrumentId: overrides.instrumentId ?? "68389XDX0",
    ...(overrides.ticker !== undefined ? { ticker: overrides.ticker } : {}),
    sourceUrl: Object.hasOwn(overrides, "sourceUrl") ? overrides.sourceUrl : TEST_SOURCE_URL,
    releasedAt: Object.hasOwn(overrides, "releasedAt")
      ? overrides.releasedAt
      : "2026-08-27T21:00:00.000Z",
    observations: overrides.observations ?? [
      {
        observedAt: "2026-08-27T18:00:00.000Z",
        price: 98.5,
        yieldPct: 5.21,
        treasuryYieldPct: 4.03,
        spreadToTreasuryBp: 118,
      },
      {
        observedAt: "2026-08-26T18:00:00.000Z",
        price: 98.4,
        yieldPct: 5.23,
        treasuryYieldPct: 4.04,
        spreadToTreasuryBp: 119,
      },
    ],
  });
}

test("Signal 7 map is a frozen versioned panel and does not pick instruments from the clock", () => {
  assert.equal(SIGNAL_7_BASKET_MAP_VERSION, "2026-Q3-v1");
  assert.equal(SIGNAL_7_BASKET_FROZEN_AT, "2026-07-01T00:00:00.000Z");
  assert.deepEqual([...SIGNAL_7_CANON_ISSUERS], ["ORCL", "CRWV", "EQIX", "DLR", "APLD", "NBIS", "IREN"]);
  assert.deepEqual([...SIGNAL_7_FROZEN_SENIOR_ISSUERS], ["ORCL", "CRWV", "EQIX", "DLR"]);
  assert.deepEqual([...SIGNAL_7_ELIGIBLE_DEBT_ISSUERS], ["APLD", "NBIS", "IREN"]);
  assert.deepEqual(SIGNAL_7_BASKET_MAP.map((row) => row.ticker), [...SIGNAL_7_CANON_ISSUERS]);

  const first = liveSignal7Instruments();
  const later = liveSignal7Instruments();
  assert.deepEqual(first.map((item) => item.cusip), later.map((item) => item.cusip));
  assert.equal(typeof liveSignal7Instruments, "function");

  const live = liveSignal7Instruments();
  assert.ok(live.length >= 1);
  for (const instrument of live) {
    assert.match(instrument.cusip, /^[0-9A-Z]{9}$/);
    assert.match(instrument.isin, /^[A-Z]{2}[0-9A-Z]{9}[0-9]$/);
    assert.match(instrument.maturity, /^\d{4}-\d{2}-\d{2}$/);
    assert.equal(instrument.seniority, "SENIOR_UNSECURED");
    assert.equal(instrument.currency, "USD");
    assert.match(instrument.identitySourceUrl, /^https:\/\/www\.sec\.gov\//);
  }
});

test("unresolved Canon issuers stay on the map and are excluded from the live instrument set", () => {
  const liveTickers = liveSignal7Instruments().map((item) => item.ticker);
  const unresolved = unresolvedSignal7Issuers();
  const unresolvedTickers = unresolved.map((row) => row.ticker);

  assert.ok(unresolvedTickers.includes("CRWV"));
  assert.ok(unresolvedTickers.includes("APLD"));
  assert.ok(unresolvedTickers.includes("NBIS"));
  assert.ok(unresolvedTickers.includes("IREN"));
  for (const ticker of unresolvedTickers) {
    assert.equal(liveTickers.includes(ticker), false);
    const row = unresolved.find((item) => item.ticker === ticker);
    assert.ok(row?.unresolvedReason);
    assert.equal(row?.instrument, undefined);
  }

  const listed = new Set(SIGNAL_7_BASKET_MAP.map((row) => row.ticker));
  for (const ticker of SIGNAL_7_CANON_ISSUERS) {
    assert.equal(listed.has(ticker), true);
  }
});

test("parseTraceIssuerDocument retains dated price yield spread and times, not only a median", () => {
  const rows = parseTraceIssuerDocument(issuerDocument(), "2026-08-27T22:00:00.000Z");
  assert.equal(rows.length, 2);
  assert.equal(rows[0]!.instrumentId, "68389XDX0");
  assert.equal(rows[0]!.price, 98.5);
  assert.equal(rows[0]!.yieldPct, 5.21);
  assert.equal(rows[0]!.treasuryYieldPct, 4.03);
  assert.equal(rows[0]!.spreadToTreasuryBp, 118);
  assert.equal(rows[0]!.observedAt, "2026-08-27T18:00:00.000Z");
  assert.equal(rows[0]!.releasedAt, "2026-08-27T21:00:00.000Z");
  assert.equal(rows[0]!.checkedAt, "2026-08-27T22:00:00.000Z");
  assert.equal(rows[0]!.sourceUrl, TEST_SOURCE_URL);
  assert.equal(rows[1]!.observedAt, "2026-08-26T18:00:00.000Z");
  assert.equal(rows[1]!.yieldPct, 5.23);
  const median = (5.21 + 5.23) / 2;
  assert.notEqual(rows[0]!.yieldPct, median);
});

test("parseTraceIssuerDocument rejects impossible timestamp order when released_at is present", () => {
  const observedAfterRelease = issuerDocument({
    observations: [{ observedAt: "2026-08-27T22:00:00.000Z", yieldPct: 5.21 }],
    releasedAt: "2026-08-27T21:00:00.000Z",
  });
  assert.throws(
    () => parseTraceIssuerDocument(observedAfterRelease, "2026-08-27T23:00:00.000Z"),
    /impossible observation timeline/i,
  );

  const releasedAfterCheck = issuerDocument({
    observations: [{ observedAt: "2026-08-27T18:00:00.000Z", yieldPct: 5.21 }],
    releasedAt: "2026-08-27T23:00:00.000Z",
  });
  assert.throws(
    () => parseTraceIssuerDocument(releasedAfterCheck, "2026-08-27T22:00:00.000Z"),
    /impossible observation timeline/i,
  );
});

test("parseTraceIssuerDocument rejects blank required values and HTML", () => {
  assert.throws(() => parseTraceIssuerDocument("<html>login</html>", "2026-08-27T22:00:00.000Z"), /HTML response/i);
  assert.throws(
    () => parseTraceIssuerDocument(issuerDocument({ instrumentId: "" }), "2026-08-27T22:00:00.000Z"),
    /missing instrument/i,
  );
  assert.throws(
    () => parseTraceIssuerDocument(issuerDocument({ observations: [{ observedAt: "2026-08-27T18:00:00.000Z" }] }), "2026-08-27T22:00:00.000Z"),
    /missing price or yield/i,
  );
  assert.throws(
    () => parseTraceIssuerDocument(issuerDocument({ observations: [{ observedAt: "2026-08-27T18:00:00.000Z", yieldPct: "n/a" }] }), "2026-08-27T22:00:00.000Z"),
    /invalid numeric/i,
  );
  assert.throws(
    () => parseTraceIssuerDocument("{not-json", "2026-08-27T22:00:00.000Z"),
    /unexpected format/i,
  );
  assert.throws(
    () => parseTraceIssuerDocument(issuerDocument({ sourceUrl: "" }), "2026-08-27T22:00:00.000Z"),
    /missing source URL/i,
  );
  assert.throws(
    () => parseTraceIssuerDocument(issuerDocument({ sourceUrl: "not a url" }), "2026-08-27T22:00:00.000Z"),
    /invalid source URL/i,
  );
});

test("TRACE numeric validation rejects impossible values but admits stressed observations", () => {
  const checkedAt = "2026-08-27T22:00:00.000Z";
  const row = (values: Record<string, unknown>) => issuerDocument({
    observations: [{ observedAt: "2026-08-27T18:00:00.000Z", ...values }],
  });
  assert.throws(() => parseTraceIssuerDocument(row({ price: -1, yieldPct: 5 }), checkedAt), /out-of-range price/i);
  assert.throws(() => parseTraceIssuerDocument(row({ price: 0, yieldPct: 5 }), checkedAt), /out-of-range price/i);
  assert.throws(() => parseTraceIssuerDocument(row({ yieldPct: -999 }), checkedAt), /out-of-range yield/i);
  assert.throws(() => parseTraceIssuerDocument(row({ yieldPct: 1_001 }), checkedAt), /out-of-range yield/i);
  assert.throws(() => parseTraceIssuerDocument(row({ yieldPct: 5, treasuryYieldPct: 101 }), checkedAt), /out-of-range treasury yield/i);
  assert.throws(() => parseTraceIssuerDocument(row({ yieldPct: 5, spreadToTreasuryBp: 100_001 }), checkedAt), /out-of-range spread/i);

  const stressed = parseTraceIssuerDocument(row({
    price: 0.01,
    yieldPct: 1_000,
    treasuryYieldPct: -20,
    spreadToTreasuryBp: 100_000,
  }), checkedAt);
  assert.equal(stressed[0]?.price, 0.01);
});

test("TRACE observation identity is unique and input must be newest-to-oldest", () => {
  const exactDuplicate = issuerDocument({ observations: [
    { observedAt: "2026-08-27T18:00:00.000Z", price: 98, yieldPct: 5 },
    { observedAt: "2026-08-27T18:00:00.000Z", price: 98, yieldPct: 5 },
  ] });
  assert.throws(
    () => parseTraceIssuerDocument(exactDuplicate, "2026-08-27T22:00:00.000Z"),
    /duplicate observation identity/i,
  );

  const conflictingDuplicate = issuerDocument({ observations: [
    { observedAt: "2026-08-27T18:00:00.000Z", price: 98, yieldPct: 5 },
    { observedAt: "2026-08-27T18:00:00.000Z", price: 97, yieldPct: 6 },
  ] });
  assert.throws(
    () => parseTraceIssuerDocument(conflictingDuplicate, "2026-08-27T22:00:00.000Z"),
    /duplicate observation identity/i,
  );

  const unsorted = issuerDocument({ observations: [
    { observedAt: "2026-08-26T18:00:00.000Z", yieldPct: 5 },
    { observedAt: "2026-08-27T18:00:00.000Z", yieldPct: 6 },
  ] });
  assert.throws(
    () => parseTraceIssuerDocument(unsorted, "2026-08-27T22:00:00.000Z"),
    /newest-to-oldest/i,
  );
});

test("TRACE payload ticker and no-release observation timeline are validated", () => {
  assert.throws(
    () => parseTraceIssuerDocument(issuerDocument({ ticker: "EQIX" }), "2026-08-27T22:00:00.000Z", "ORCL"),
    /ticker mismatch/i,
  );
  assert.throws(
    () => parseTraceIssuerDocument(issuerDocument({
      releasedAt: null,
      observations: [{ observedAt: "2026-08-27T23:00:00.000Z", yieldPct: 5 }],
    }), "2026-08-27T22:00:00.000Z"),
    /impossible observation timeline/i,
  );
});

test("collector persists raw dated inputs and does not emit a basket Not triggered conclusion", async () => {
  const result = await collectTraceBasket({
    checkedAt: "2026-08-27T22:00:00.000Z",
    fetchIssuer: async (instrument) => {
      const sourceUrl = TEST_SOURCE_URL.replace("68389XDX0", instrument.cusip);
      return { body: issuerDocument({ instrumentId: instrument.cusip, sourceUrl }), sourceUrl };
    },
  });

  assert.equal(result.mapVersion, SIGNAL_7_BASKET_MAP_VERSION);
  assert.equal(result.frozenAt, SIGNAL_7_BASKET_FROZEN_AT);
  assert.equal(result.conclusion, "WAITING_FOR_DATA");
  assert.notEqual(result.conclusion, "NOT_TRIGGERED");
  assert.ok(result.coverage === "PARTIAL" || result.coverage === "UNKNOWN");
  assert.notEqual(result.coverage, "FULL");
  assert.ok(result.observations.length > 0);
  assert.ok(result.observations.some((row) => row.price === 98.5 && row.yieldPct === 5.21 && row.spreadToTreasuryBp === 118));
  assert.ok(result.unresolvedIssuers.includes("CRWV"));
});

test("missing or unresolved issuers are not silently treated as a complete basket", async () => {
  const incompleteMap: Signal7MapRow[] = [liveRow("ORCL"), unresolvedRow("CRWV")];
  const result = await collectTraceBasket({
    map: incompleteMap,
    checkedAt: "2026-08-27T22:00:00.000Z",
    fetchIssuer: async (instrument) => ({
      body: issuerDocument({ instrumentId: instrument.cusip }),
      sourceUrl: TEST_SOURCE_URL,
    }),
  });

  assert.equal(result.coverage, "PARTIAL");
  assert.equal(result.conclusion, "WAITING_FOR_DATA");
  assert.deepEqual(result.unresolvedIssuers, ["CRWV"]);
  assert.equal(result.completeBasket, false);
});

test("a live issuer fetch failure leaves coverage PARTIAL or UNKNOWN and never Not triggered", async () => {
  const result = await collectTraceBasket({
    map: [liveRow("ORCL"), liveRow("EQIX"), unresolvedRow("CRWV")],
    checkedAt: "2026-08-27T22:00:00.000Z",
    fetchIssuer: async (instrument) => {
      if (instrument.ticker === "EQIX") throw new Error("TRACE unavailable");
      const sourceUrl = TEST_SOURCE_URL.replace("68389XDX0", instrument.cusip);
      return { body: issuerDocument({ instrumentId: instrument.cusip, sourceUrl }), sourceUrl };
    },
  });

  assert.ok(result.coverage === "PARTIAL" || result.coverage === "UNKNOWN");
  assert.notEqual(result.coverage, "FULL");
  assert.equal(result.conclusion, "WAITING_FOR_DATA");
  assert.ok(result.missingLiveIssuers.includes("EQIX"));
  assert.equal(result.completeBasket, false);
  assert.equal(result.observations.some((row) => row.ticker === "EQIX"), false);
  assert.equal(result.observations.some((row) => row.ticker === "ORCL"), true);
});

test("total collector failure is UNKNOWN and does not invent a calm or clear conclusion", async () => {
  const result = await collectTraceBasket({
    map: [liveRow("ORCL"), unresolvedRow("CRWV")],
    checkedAt: "2026-08-27T22:00:00.000Z",
    fetchIssuer: async () => {
      throw new Error("TRACE unavailable");
    },
  });

  assert.equal(result.coverage, "UNKNOWN");
  assert.equal(result.conclusion, "WAITING_FOR_DATA");
  assert.equal(result.observations.length, 0);
  assert.deepEqual(result.missingLiveIssuers, ["ORCL"]);
  assert.equal(result.completeBasket, false);
});

test("collector fails closed when no dated-input provider is configured", async () => {
  const result = await collectTraceBasket({
    map: [liveRow("ORCL")],
    checkedAt: "2026-08-27T22:00:00.000Z",
  });
  assert.equal(result.coverage, "UNKNOWN");
  assert.equal(result.conclusion, "WAITING_FOR_DATA");
  assert.equal(result.observations.length, 0);
  assert.deepEqual(result.missingLiveIssuers, ["ORCL"]);
});

test("collector retains provider release time and rejects conflicting payload metadata", async () => {
  const retained = await collectTraceBasket({
    map: [liveRow("ORCL")],
    checkedAt: "2026-08-27T22:00:00.000Z",
    fetchIssuer: async () => ({
      body: issuerDocument({ releasedAt: null }),
      sourceUrl: TEST_SOURCE_URL,
      releasedAt: "2026-08-27T21:00:00.000Z",
    }),
  });
  assert.equal(retained.observations[0]?.releasedAt, "2026-08-27T21:00:00.000Z");

  const rejected = await collectTraceBasket({
    map: [liveRow("ORCL")],
    checkedAt: "2026-08-27T22:00:00.000Z",
    fetchIssuer: async () => ({
      body: issuerDocument({ releasedAt: "2026-08-27T20:00:00.000Z" }),
      sourceUrl: TEST_SOURCE_URL,
      releasedAt: "2026-08-27T21:00:00.000Z",
    }),
  });
  assert.equal(rejected.coverage, "UNKNOWN");
  assert.deepEqual(rejected.missingLiveIssuers, ["ORCL"]);
});

test("collector binds source, instrument, ticker, and release metadata and preserves valid payload source", async () => {
  const collect = (fetchResult: TraceIssuerFetchResult) => collectTraceBasket({
    map: [liveRow("ORCL")],
    checkedAt: "2026-08-27T22:00:00.000Z",
    fetchIssuer: async () => fetchResult,
  });

  const blankProvider = await collect({ body: issuerDocument(), sourceUrl: "" });
  assert.equal(blankProvider.observations[0]?.sourceUrl, TEST_SOURCE_URL);
  assert.deepEqual(blankProvider.sourceUrls, [TEST_SOURCE_URL]);
  assert.notEqual(blankProvider.sourceUrls[0], FINRA_FIXED_INCOME_LANDING_URL);

  for (const fetchResult of [
    { body: issuerDocument(), sourceUrl: "not a url" },
    { body: issuerDocument(), sourceUrl: "https://evil.example/not-finra" },
    { body: issuerDocument(), sourceUrl: TEST_SOURCE_URL, instrumentId: "000000000" },
    { body: issuerDocument(), sourceUrl: TEST_SOURCE_URL, ticker: "EQIX" },
    { body: issuerDocument(), sourceUrl: TEST_SOURCE_URL, releasedAt: "2026-08-27T20:00:00.000Z" },
  ]) {
    const result = await collect(fetchResult);
    assert.equal(result.coverage, "UNKNOWN");
    assert.equal(result.observations.length, 0);
    assert.deepEqual(result.missingLiveIssuers, ["ORCL"]);
  }

  const payloadInstrumentMismatch = await collect({
    body: issuerDocument({ instrumentId: "000000000" }),
    sourceUrl: TEST_SOURCE_URL,
  });
  assert.equal(payloadInstrumentMismatch.coverage, "UNKNOWN");
});

test("poisoned duplicate negative observations and spoofed source fail the issuer closed", async () => {
  const result = await collectTraceBasket({
    map: [liveRow("ORCL")],
    checkedAt: "2026-08-27T22:00:00.000Z",
    fetchIssuer: async () => ({
      body: issuerDocument({ observations: [
        { observedAt: "2026-08-27T18:00:00Z", price: -1, yieldPct: -999 },
        { observedAt: "2026-08-27T18:00:00Z", price: -1, yieldPct: -999 },
      ] }),
      sourceUrl: "https://evil.example/not-finra",
    }),
  });
  assert.equal(result.coverage, "UNKNOWN");
  assert.equal(result.observations.length, 0);
  assert.deepEqual(result.missingLiveIssuers, ["ORCL"]);
  assert.equal(result.conclusion, "WAITING_FOR_DATA");
  assert.equal(result.completeBasket, false);
  assert.equal("median" in result, false);
  assert.equal("threshold" in result, false);
});

test("registry Signal 7 describes the frozen TRACE collector and is not marked FULL", () => {
  const entry = collectorFor(7);
  assert.equal(entry.evidencePath, "PARTIAL");
  assert.match(entry.implementation, /TRACE/i);
  assert.match(entry.implementation, /2026-Q3-v1|frozen/i);
  assert.doesNotMatch(entry.implementation, /FULL/i);
  assert.notEqual(entry.implementation, "Frozen issuer panel not yet complete");
});
