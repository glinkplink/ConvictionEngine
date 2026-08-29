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
  FINRA_FIXED_INCOME_URL,
  collectTraceBasket,
  parseTraceIssuerDocument,
} from "../collectors/trace.ts";

function liveRow(ticker: "ORCL" | "EQIX"): Signal7MapRow {
  return {
    ticker,
    eligibility: "LIVE",
    legalName: ticker === "ORCL" ? "Oracle Corporation" : "Equinix, Inc.",
    instrument: {
      ticker,
      legalName: ticker === "ORCL" ? "Oracle Corporation" : "Equinix, Inc.",
      description: "test fixture senior note",
      cusip: ticker === "ORCL" ? "68389XDX0" : "29444UBH8",
      isin: ticker === "ORCL" ? "US68389XDX03" : "US29444UBH86",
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
  releasedAt?: string;
  observations?: Array<Record<string, unknown>>;
} = {}) {
  return JSON.stringify({
    instrumentId: overrides.instrumentId ?? "68389XDX0",
    sourceUrl: FINRA_FIXED_INCOME_URL,
    releasedAt: overrides.releasedAt ?? "2026-08-27T21:00:00.000Z",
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

test("live frozen identities match the cited SEC FWP CUSIPs and are not invented placeholders", () => {
  const byTicker = new Map(liveSignal7Instruments().map((item) => [item.ticker, item]));

  const orcl = byTicker.get("ORCL");
  assert.ok(orcl);
  assert.equal(orcl.cusip, "68389XDX0");
  assert.equal(orcl.isin, "US68389XDX03");
  assert.equal(orcl.maturity, "2031-02-04");
  assert.equal(orcl.couponPct, 4.95);
  assert.equal(
    orcl.identitySourceUrl,
    "https://www.sec.gov/Archives/edgar/data/1341439/000119312526033882/d44245dfwp.htm",
  );

  const eqix = byTicker.get("EQIX");
  assert.ok(eqix);
  assert.equal(eqix.cusip, "29444UBH8");
  assert.equal(eqix.isin, "US29444UBH86");
  assert.equal(eqix.maturity, "2030-07-15");
  assert.equal(eqix.couponPct, 2.15);
  assert.equal(
    eqix.identitySourceUrl,
    "https://www.sec.gov/Archives/edgar/data/1101239/000119312520163801/d932576dfwp.htm",
  );

  const dlr = byTicker.get("DLR");
  assert.ok(dlr);
  assert.equal(dlr.cusip, "25389JAU0");
  assert.equal(dlr.isin, "US25389JAU07");
  assert.equal(dlr.maturity, "2029-07-01");
  assert.equal(dlr.couponPct, 3.6);
  assert.equal(
    dlr.identitySourceUrl,
    "https://www.sec.gov/Archives/edgar/data/1297996/000119312519169393/d762785dfwp.htm",
  );

  assert.equal(byTicker.has("CRWV"), false);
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
  assert.equal(rows[0]!.sourceUrl, FINRA_FIXED_INCOME_URL);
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
});

test("collector persists raw dated inputs and does not emit a basket Not triggered conclusion", async () => {
  const result = await collectTraceBasket({
    checkedAt: "2026-08-27T22:00:00.000Z",
    fetchIssuer: async (instrument) => ({
      body: issuerDocument({ instrumentId: instrument.cusip }),
      sourceUrl: FINRA_FIXED_INCOME_URL,
    }),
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
      sourceUrl: FINRA_FIXED_INCOME_URL,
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
      return { body: issuerDocument({ instrumentId: instrument.cusip }), sourceUrl: FINRA_FIXED_INCOME_URL };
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
      body: issuerDocument({ releasedAt: undefined }),
      sourceUrl: FINRA_FIXED_INCOME_URL,
      releasedAt: "2026-08-27T21:00:00.000Z",
    }),
  });
  assert.equal(retained.observations[0]?.releasedAt, "2026-08-27T21:00:00.000Z");

  const rejected = await collectTraceBasket({
    map: [liveRow("ORCL")],
    checkedAt: "2026-08-27T22:00:00.000Z",
    fetchIssuer: async () => ({
      body: issuerDocument({ releasedAt: "2026-08-27T20:00:00.000Z" }),
      sourceUrl: FINRA_FIXED_INCOME_URL,
      releasedAt: "2026-08-27T21:00:00.000Z",
    }),
  });
  assert.equal(rejected.coverage, "UNKNOWN");
  assert.deepEqual(rejected.missingLiveIssuers, ["ORCL"]);
});

test("registry Signal 7 describes the frozen TRACE collector and is not marked FULL", () => {
  const entry = collectorFor(7);
  assert.equal(entry.evidencePath, "PARTIAL");
  assert.match(entry.implementation, /TRACE/i);
  assert.match(entry.implementation, /2026-Q3-v1|frozen/i);
  assert.doesNotMatch(entry.implementation, /FULL/i);
  assert.notEqual(entry.implementation, "Frozen issuer panel not yet complete");
});
