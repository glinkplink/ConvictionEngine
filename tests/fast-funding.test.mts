import assert from "node:assert/strict";
import test from "node:test";
import { FRED_TGCR_SERIES, refreshFastFundingSignals } from "../collectors/fast-funding.ts";
import { fetchFredSeries, type FredSeries } from "../collectors/fred.ts";
import { SIGNAL_3_CADENCE, seedSnapshot } from "../data/canonical.ts";
import { assertUpdatedEvidenceTimelines, evaluateH10ObservationStatus, h10Timing, isFutureObservation, latestKnowableSrfBusinessSessionDate, observationInstant, rejectFutureObservations } from "../engine/evidence.ts";
import { copyForwardSnapshot } from "../engine/snapshot.ts";
import {
  evaluateFundingGate,
  evaluateYenVolatilityGate,
  sofrIorbOnlyWouldClear,
  yenAppreciationPct,
} from "../engine/fast-funding.ts";
import {
  aggregateFundingComponentCoverage,
  evaluateFundingComponentStatus,
  type FundingComponentObservation,
} from "../engine/funding-components.ts";

function datedSeries(start: number, values: number[]) {
  return values.map((value, index) => ({
    date: new Date(Date.UTC(2026, 0, 2 + index)).toISOString().slice(0, 10),
    value: start - index * (start * 0.01),
  }));
}

test("yen appreciation uses canonical DEXJPUS direction over ten sessions", () => {
  const history = [
    { date: "2026-01-02", value: 150 },
    { date: "2026-01-03", value: 149 },
    { date: "2026-01-06", value: 148 },
    { date: "2026-01-07", value: 147 },
    { date: "2026-01-08", value: 146 },
    { date: "2026-01-09", value: 145 },
    { date: "2026-01-10", value: 144 },
    { date: "2026-01-13", value: 143 },
    { date: "2026-01-14", value: 142.5 },
    { date: "2026-01-15", value: 142 },
    { date: "2026-01-16", value: 141.5 },
  ];
  const appreciation = yenAppreciationPct(history, 10);
  assert.ok(appreciation !== null);
  assert.ok(Math.abs(appreciation! - 0.06) < 0.001);
});

test("coupled yen/volatility yellow requires both legs on fresh official closes", () => {
  const dexjpus = datedSeries(150, Array.from({ length: 12 }, (_, index) => 150 - index));
  const calm = evaluateYenVolatilityGate({
    dexjpus,
    dexjpusObservedAt: "2026-01-16T20:00:00.000Z",
    dexjpusReleasedAt: "2026-01-20T21:15:00.000Z",
    dexjpusAvailableAt: "2026-01-20T21:20:00.000Z",
    dexjpusExpiresAt: "2026-01-26T21:15:00.000Z",
    vix: 18,
    vixObservedAt: "2026-01-20T20:00:00.000Z",
    checkedAt: "2026-01-20T21:20:00.000Z",
  });
  assert.equal(calm.coupledYellow, false);
  assert.equal(calm.canCertifyCalm, true);

  const hotYen = evaluateYenVolatilityGate({
    dexjpus,
    dexjpusObservedAt: "2026-01-16T20:00:00.000Z",
    dexjpusReleasedAt: "2026-01-20T21:15:00.000Z",
    dexjpusAvailableAt: "2026-01-20T21:20:00.000Z",
    dexjpusExpiresAt: "2026-01-26T21:15:00.000Z",
    vix: 26,
    vixObservedAt: "2026-01-20T20:00:00.000Z",
    checkedAt: "2026-01-20T21:20:00.000Z",
  });
  assert.equal(hotYen.coupledYellow, true);

  const missingVix = evaluateYenVolatilityGate({
    dexjpus,
    dexjpusObservedAt: "2026-01-16T20:00:00.000Z",
    dexjpusReleasedAt: "2026-01-20T21:15:00.000Z",
    dexjpusAvailableAt: "2026-01-20T21:20:00.000Z",
    dexjpusExpiresAt: "2026-01-26T21:15:00.000Z",
    vix: Number.NaN,
    vixObservedAt: "2026-01-20T20:00:00.000Z",
    checkedAt: "2026-01-20T21:20:00.000Z",
  });
  assert.equal(missingVix.coupledYellow, false);
  assert.equal(missingVix.canCertifyCalm, false);
});

test("H.10 Friday evidence remains usable through the weekend until the next release grace expires", () => {
  const timing = h10Timing("2026-08-21T20:00:00.000Z", "2026-08-24T20:20:00.000Z");
  assert.equal(timing.releasedAt, "2026-08-24T20:15:00.000Z");
  assert.equal(timing.expiresAt, "2026-08-31T21:15:00.000Z");
  assert.equal(evaluateH10ObservationStatus(timing, "2026-08-30T23:00:00.000Z"), "VALID");
  assert.equal(evaluateH10ObservationStatus(timing, "2026-08-31T21:15:00.001Z"), "STALE");
  assert.equal(evaluateH10ObservationStatus({ ...timing, availableAt: "2026-08-24T20:21:00.000Z" }, "2026-08-24T20:20:00.000Z"), "UNKNOWN");
});

test("Friday VIX remains a valid completed session through one FRED session-lag window", () => {
  const dexjpus = datedSeries(150, Array.from({ length: 12 }, (_, index) => 150 - index));
  const timing = h10Timing("2026-08-21T20:00:00.000Z", "2026-08-24T20:20:00.000Z");
  const evaluation = evaluateYenVolatilityGate({
    dexjpus,
    dexjpusObservedAt: timing.observedAt,
    dexjpusReleasedAt: timing.releasedAt,
    dexjpusAvailableAt: timing.availableAt,
    dexjpusExpiresAt: timing.expiresAt,
    vix: 18,
    vixObservedAt: "2026-08-21T20:00:00.000Z",
    checkedAt: "2026-08-25T02:30:00.000Z",
  });
  assert.equal(evaluation.observationStatus, "VALID");
  assert.equal(evaluation.freshness, "CURRENT");

  const afterPublicationWindow = evaluateYenVolatilityGate({
    dexjpus,
    dexjpusObservedAt: timing.observedAt,
    dexjpusReleasedAt: timing.releasedAt,
    dexjpusAvailableAt: timing.availableAt,
    dexjpusExpiresAt: timing.expiresAt,
    vix: 18,
    vixObservedAt: "2026-08-21T20:00:00.000Z",
    checkedAt: "2026-08-25T21:30:00.001Z",
  });
  assert.equal(afterPublicationWindow.observationStatus, "STALE");
});

test("a Monday H.10 holiday shifts this release only; expiry follows the next scheduled Monday", () => {
  const timing = h10Timing("2026-09-04T20:00:00.000Z", "2026-09-08T20:20:00.000Z");
  assert.equal(timing.releasedAt, "2026-09-08T20:15:00.000Z");
  assert.equal(timing.expiresAt, "2026-09-14T21:15:00.000Z");
});

function fredSeries(series: string, history: Array<{ date: string; value: number }>, checkedAt: string): FredSeries {
  const latest = history.at(-1)!;
  return {
    series,
    value: latest.value,
    observedAt: observationInstant(latest.date),
    checkedAt,
    sourceUrl: `https://fred.example/${series}`,
    history,
  };
}

test("Signal 2 stamps its H.10 source timeline even when VIX has a newer session", async () => {
  const dexHistory = Array.from({ length: 15 }, (_, index) => ({
    date: new Date(Date.UTC(2026, 7, 7 + index)).toISOString().slice(0, 10),
    value: 150 - index,
  }));
  const dexjpus = fredSeries("DEXJPUS", dexHistory, "2026-08-24T20:20:00.000Z");
  const vix = fredSeries("VIXCLS", [
    { date: "2026-08-24", value: 19 },
    { date: "2026-08-25", value: 18 },
  ], "2026-08-25T20:30:00.000Z");
  const fundingHistory = [
    { date: "2026-08-24", value: 3.65 },
    { date: "2026-08-25", value: 3.65 },
  ];
  const next = copyForwardSnapshot(structuredClone(seedSnapshot), "2026-08-25T20:31:00.000Z");
  const refreshed = await refreshFastFundingSignals(next, {
    now: () => "2026-08-25T20:30:00.000Z",
    fetchFredSeries: async (series) => {
      if (series === "DEXJPUS") return dexjpus;
      if (series === "VIXCLS") return vix;
      return fredSeries(series, fundingHistory, "2026-08-25T20:30:00.000Z");
    },
    fetchRecentRepoOperations: async () => [],
  });
  const signal = next.signals.find((item) => item.signal_id === 2)!;

  assert.equal(refreshed.updatedSignals.has(2), true);
  assert.equal(signal.freshness, "CURRENT");
  assert.equal(next.market.VIX?.freshness, "CURRENT");
  assert.notEqual(next.market.VIX?.freshness, "LIVE");
  assert.deepEqual(
    [signal.observed_at, signal.released_at, signal.available_at],
    ["2026-08-21T20:00:00.000Z", "2026-08-24T20:15:00.000Z", "2026-08-24T20:20:00.000Z"],
  );
  assert.doesNotThrow(() => assertUpdatedEvidenceTimelines(next, refreshed.updatedSignals));
});

test("market.VIX freshness uses the VIX session when the combined Signal 2 leg is stale", async () => {
  const dexHistory = Array.from({ length: 20 }, (_, index) => ({
    date: new Date(Date.UTC(2026, 6, 1 + index)).toISOString().slice(0, 10),
    value: 150 - index * 0.1,
  }));
  const dexjpus = fredSeries("DEXJPUS", dexHistory, "2026-08-27T20:00:00.000Z");
  const vix = fredSeries("VIXCLS", [
    { date: "2026-08-25", value: 18 },
    { date: "2026-08-26", value: 16 },
  ], "2026-08-27T20:00:00.000Z");
  const next = copyForwardSnapshot(structuredClone(seedSnapshot), "2026-08-27T20:01:00.000Z");
  await refreshFastFundingSignals(next, {
    now: () => "2026-08-27T20:01:00.000Z",
    fetchFredSeries: async (series) => {
      if (series === "DEXJPUS") return dexjpus;
      if (series === "VIXCLS") return vix;
      return fredSeries(series, [{ date: "2026-08-26", value: 3.65 }], "2026-08-27T20:00:00.000Z");
    },
    fetchRecentRepoOperations: async () => [],
  });
  const signal = next.signals.find((item) => item.signal_id === 2)!;

  assert.notEqual(signal.freshness, "CURRENT");
  assert.equal(next.market.VIX?.freshness, "CURRENT");
  assert.notEqual(next.market.VIX?.freshness, "LIVE");
});

test("future-dated source observations are rejected", () => {
  const checkedAt = "2026-01-10T12:00:00.000Z";
  assert.equal(isFutureObservation("2026-01-11T20:00:00.000Z", checkedAt), true);
  const rows = rejectFutureObservations([
    { date: "2026-01-09", value: 1 },
    { date: "2026-01-11", value: 2 },
  ], checkedAt);
  assert.deepEqual(rows, [{ date: "2026-01-09", value: 1 }]);
});

function fundingInput(overrides: Partial<Parameters<typeof evaluateFundingGate>[0]> = {}) {
  const day = (offset: number, sofr: number, tgcr: number, iorb: number, sofr25: number, sofr99: number) => ({
    date: new Date(Date.UTC(2026, 0, 2 + offset)).toISOString().slice(0, 10),
    sofr,
    tgcr,
    iorb,
    sofr25,
    sofr99,
  });
  const rows = [
    day(0, 3.40, 3.39, 3.65, 3.38, 3.42),
    day(1, 3.41, 3.40, 3.65, 3.38, 3.43),
    day(2, 3.90, 3.88, 3.65, 3.38, 3.95),
    day(3, 3.92, 3.90, 3.65, 3.38, 3.98),
    day(4, 3.94, 3.92, 3.65, 3.38, 4.00),
  ];
  const map = (key: "sofr" | "tgcr" | "iorb" | "sofr25" | "sofr99") => rows.map((row) => ({ date: row.date, value: row[key] }));
  return evaluateFundingGate({
    sofr: map("sofr"),
    tgcr: map("tgcr"),
    sofr25: map("sofr25"),
    sofr99: map("sofr99"),
    iorb: map("iorb"),
    observedAt: "2026-01-06T20:00:00.000Z",
    checkedAt: "2026-01-07T12:00:00.000Z",
    cadence: "Daily",
    srfStress: false,
    srfDetail: "No qualifying SRF operation",
    ...overrides,
  });
}

test("incomplete funding data cannot certify calm", () => {
  const calmSpread = fundingInput({
    sofr: [{ date: "2026-01-06", value: 3.64 }],
    tgcr: [],
    sofr25: [],
    sofr99: [],
    iorb: [{ date: "2026-01-06", value: 3.65 }],
  });
  assert.equal(calmSpread.canCertifyCalm, false);
  assert.equal(calmSpread.yellow, false);
  assert.match(calmSpread.facts.find((fact) => fact.id === "treasury_fails")!.detail, /manual inbox/i);
});

test("SOFR/IORB spread alone cannot clear the funding gate", () => {
  const calm = fundingInput({
    sofr: [
      { date: "2026-01-05", value: 3.64 },
      { date: "2026-01-06", value: 3.90 },
      { date: "2026-01-07", value: 3.91 },
    ],
    tgcr: [
      { date: "2026-01-05", value: 3.63 },
      { date: "2026-01-06", value: 3.62 },
      { date: "2026-01-07", value: 3.61 },
    ],
    sofr25: [
      { date: "2026-01-05", value: 3.60 },
      { date: "2026-01-06", value: 3.61 },
      { date: "2026-01-07", value: 3.62 },
    ],
    sofr99: [
      { date: "2026-01-05", value: 3.66 },
      { date: "2026-01-06", value: 3.67 },
      { date: "2026-01-07", value: 3.68 },
    ],
    iorb: [
      { date: "2026-01-05", value: 3.65 },
      { date: "2026-01-06", value: 3.65 },
      { date: "2026-01-07", value: 3.65 },
    ],
    observedAt: "2026-01-07T20:00:00.000Z",
    checkedAt: "2026-01-08T12:00:00.000Z",
  });
  assert.equal(calm.yellow, false);
  assert.equal(calm.canCertifyCalm, false);
  assert.equal(calm.facts.find((fact) => fact.id === "rate_spread")!.active, true);
  assert.equal(calm.activeFactCount, 1);
  assert.equal(sofrIorbOnlyWouldClear(calm.facts.filter((fact) => fact.active)), true);
});

test("unknown SRF does not block yellow when two other repo facts are active", () => {
  const yellow = fundingInput({
    sofr: [
      { date: "2026-01-05", value: 3.64 },
      { date: "2026-01-06", value: 3.90 },
      { date: "2026-01-07", value: 3.91 },
    ],
    tgcr: [
      { date: "2026-01-05", value: 3.63 },
      { date: "2026-01-06", value: 3.62 },
      { date: "2026-01-07", value: 3.61 },
    ],
    sofr25: [
      { date: "2026-01-05", value: 3.38 },
      { date: "2026-01-06", value: 3.38 },
      { date: "2026-01-07", value: 3.38 },
    ],
    sofr99: [
      { date: "2026-01-05", value: 3.42 },
      { date: "2026-01-06", value: 3.95 },
      { date: "2026-01-07", value: 3.98 },
    ],
    iorb: [
      { date: "2026-01-05", value: 3.65 },
      { date: "2026-01-06", value: 3.65 },
      { date: "2026-01-07", value: 3.65 },
    ],
    observedAt: "2026-01-07T20:00:00.000Z",
    checkedAt: "2026-01-08T12:00:00.000Z",
    srfStress: null,
    srfDetail: "NY Fed facility check unavailable",
  });
  const srfFact = yellow.facts.find((fact) => fact.id === "srf_facility")!;
  assert.equal(srfFact.active, false);
  assert.equal(srfFact.available, false);
  assert.equal(yellow.yellow, true);
  assert.equal(yellow.red, false);
});

test("unknown SRF with fewer than two other active facts does not invent yellow", () => {
  const calm = fundingInput({
    sofr: [{ date: "2026-01-06", value: 3.64 }],
    tgcr: [{ date: "2026-01-06", value: 3.63 }],
    sofr25: [{ date: "2026-01-06", value: 3.60 }],
    sofr99: [{ date: "2026-01-06", value: 3.68 }],
    iorb: [{ date: "2026-01-06", value: 3.65 }],
    srfStress: null,
    srfDetail: "SRF as-of 2026-01-07 incomplete",
  });
  assert.equal(calm.yellow, false);
  assert.equal(calm.facts.find((fact) => fact.id === "srf_facility")?.available, false);
});

test("funding yellow requires two qualifying facts", () => {
  const yellow = fundingInput({
    sofr: [
      { date: "2026-01-05", value: 3.64 },
      { date: "2026-01-06", value: 3.90 },
      { date: "2026-01-07", value: 3.91 },
    ],
    tgcr: [
      { date: "2026-01-05", value: 3.63 },
      { date: "2026-01-06", value: 3.62 },
      { date: "2026-01-07", value: 3.61 },
    ],
    sofr25: [
      { date: "2026-01-05", value: 3.38 },
      { date: "2026-01-06", value: 3.38 },
      { date: "2026-01-07", value: 3.38 },
    ],
    sofr99: [
      { date: "2026-01-05", value: 3.42 },
      { date: "2026-01-06", value: 3.95 },
      { date: "2026-01-07", value: 3.98 },
    ],
    iorb: [
      { date: "2026-01-05", value: 3.65 },
      { date: "2026-01-06", value: 3.65 },
      { date: "2026-01-07", value: 3.65 },
    ],
    observedAt: "2026-01-07T20:00:00.000Z",
    checkedAt: "2026-01-08T12:00:00.000Z",
    srfStress: true,
    srfDetail: "SRF 6.0B on 2026-01-06",
  });
  assert.equal(yellow.activeFactCount >= 2, true);
  assert.equal(yellow.yellow, true);
  assert.equal(yellow.red, false);
});

test("funding red requires three-day persistence plus facility or dealer confirmation", () => {
  const rows = Array.from({ length: 5 }, (_, index) => ({
    date: new Date(Date.UTC(2026, 0, 2 + index)).toISOString().slice(0, 10),
    sofr: 3.90,
    tgcr: 3.88,
    iorb: 3.65,
    sofr25: 3.38,
    sofr99: 4.00,
  }));
  const map = (key: "sofr" | "tgcr" | "iorb" | "sofr25" | "sofr99") => rows.map((row) => ({ date: row.date, value: row[key] }));
  const red = evaluateFundingGate({
    sofr: map("sofr"),
    tgcr: map("tgcr"),
    sofr25: map("sofr25"),
    sofr99: map("sofr99"),
    iorb: map("iorb"),
    observedAt: "2026-01-06T20:00:00.000Z",
    checkedAt: "2026-01-07T12:00:00.000Z",
    cadence: "Daily",
    srfStress: true,
    srfDetail: "SRF 6.0B on 2026-01-06",
  });
  assert.equal(red.yellow, true);
  assert.equal(red.red, true);
  assert.equal(red.persistenceDays >= 3, true);
});

test("funding collector requests TGCRRATE from FRED and retains the observation date", async () => {
  assert.equal(FRED_TGCR_SERIES, "TGCRRATE");

  const originalFetch = globalThis.fetch;
  let requestedUrl = "";
  globalThis.fetch = async (input) => {
    requestedUrl = String(input);
    return new Response("date,TGCRRATE\n2026-08-22,4.35\n", { status: 200 });
  };

  try {
    const series = await fetchFredSeries(FRED_TGCR_SERIES);
    assert.match(requestedUrl, /id=TGCRRATE/);
    assert.equal(series.series, "TGCRRATE");
    assert.equal(series.observedAt, "2026-08-22T20:00:00.000Z");
    assert.equal(series.value, 4.35);
  } finally {
    globalThis.fetch = originalFetch;
  }
});


function componentFixture(overrides: Partial<FundingComponentObservation> = {}): FundingComponentObservation {
  return {
    id: "sofr",
    label: "SOFR",
    observed_at: "2026-08-25T20:00:00.000Z",
    checked_at: "2026-08-25T20:30:00.000Z",
    expires_at: "2026-08-28T20:00:00.000Z",
    source_url: "https://fred.example/SOFR",
    payload: {
      kind: "FRED_SERIES",
      series: "SOFR",
      value: 3.65,
      history: [{ date: "2026-08-25", value: 3.65 }],
    },
    ...overrides,
  };
}

test("funding component timing rejects observation after release and release after check", () => {
  assert.equal(evaluateFundingComponentStatus(componentFixture({
    released_at: "2026-08-25T19:00:00.000Z",
  }), "2026-08-25T21:00:00.000Z"), "UNKNOWN");
  assert.equal(evaluateFundingComponentStatus(componentFixture({
    released_at: "2026-08-25T21:00:00.000Z",
  }), "2026-08-25T21:00:00.000Z"), "UNKNOWN");
});

test("funding coverage distinguishes complete, deferred, and unusable required components", () => {
  const now = "2026-08-25T21:00:00.000Z";
  const component = componentFixture();
  assert.equal(aggregateFundingComponentCoverage(
    [component],
    [{ id: "sofr", label: "SOFR", implemented: true }],
    now,
  ).coverage, "FULL");
  assert.equal(aggregateFundingComponentCoverage(
    [component],
    [
      { id: "sofr", label: "SOFR", implemented: true },
      { id: "dealer_prime", label: "Dealer/prime", implemented: false },
    ],
    now,
  ).coverage, "PARTIAL");
  assert.equal(aggregateFundingComponentCoverage(
    [],
    [{ id: "sofr", label: "SOFR", implemented: true }],
    now,
  ).coverage, "UNKNOWN");
});

function fundingCollectorDependencies(now: string, failedSeries?: string, checkedAt = now, rateDate = now.slice(0, 10)) {
  const previousDate = new Date(new Date(rateDate + "T00:00:00.000Z").getTime() - 86_400_000).toISOString().slice(0, 10);
  const asOfDate = latestKnowableSrfBusinessSessionDate(now);
  const rates: Record<string, number> = {
    SOFR: 3.64,
    SOFR25: 3.60,
    SOFR99: 3.68,
    TGCRRATE: 3.63,
    IORB: 3.65,
  };
  const dexHistory = Array.from({ length: 20 }, (_, index) => ({
    date: new Date(Date.UTC(2026, 7, 6 + index)).toISOString().slice(0, 10),
    value: 150 - index * 0.1,
  }));
  return {
    now: () => now,
    fetchFredSeries: async (series: string) => {
      if (series === failedSeries) throw new Error(series + " unavailable");
      if (series === "DEXJPUS") return fredSeries(series, dexHistory, checkedAt);
      if (series === "VIXCLS") return fredSeries(series, [{ date: rateDate, value: 18 }], checkedAt);
      return fredSeries(series, [
        { date: previousDate, value: rates[series] ?? 3.65 },
        { date: rateDate, value: rates[series] ?? 3.65 },
      ], checkedAt);
    },
    fetchRecentRepoOperations: async () => [{
      operationDate: asOfDate,
      operationType: "Repo",
      operationMethod: "Full Allotment",
      totalAmountBillions: 0,
      releasedAt: `${asOfDate}T12:30:31.000Z`,
      sourceUrl: "https://markets.newyorkfed.org/api/rp/all/all/results/lastTwoWeeks.json",
    }],
  };
}

test("Signal 3 accepts successful components checked after the refresh began", async () => {
  const refreshStartedAt = "2026-08-25T21:00:00.000Z";
  const componentCheckedAt = "2026-08-25T21:00:01.000Z";
  const next = copyForwardSnapshot(structuredClone(seedSnapshot), refreshStartedAt);

  await refreshFastFundingSignals(next, fundingCollectorDependencies(refreshStartedAt, undefined, componentCheckedAt));
  const signal = next.signals.find((item) => item.signal_id === 3)!;

  assert.equal(signal.coverage, "PARTIAL");
  assert.notEqual(signal.freshness, "UNKNOWN");
  assert.notEqual(signal.state_vote, "Waiting for data");
  assert.equal(signal.funding_components?.find((component) => component.id === "tgcr")?.checked_at, componentCheckedAt);
});

test("Signal 3 preserves an unexpired component after an individual source failure", async () => {
  const firstNow = "2026-08-25T21:00:00.000Z";
  const first = copyForwardSnapshot(structuredClone(seedSnapshot), firstNow);
  await refreshFastFundingSignals(first, fundingCollectorDependencies(firstNow));
  const firstSignal = first.signals.find((item) => item.signal_id === 3)!;
  const retainedTgcr = structuredClone(firstSignal.funding_components?.find((component) => component.id === "tgcr"));

  const secondNow = "2026-08-25T22:00:00.000Z";
  const second = copyForwardSnapshot(first, secondNow);
  const refreshed = await refreshFastFundingSignals(second, fundingCollectorDependencies(secondNow, "TGCRRATE"));
  const secondSignal = second.signals.find((item) => item.signal_id === 3)!;

  assert.deepEqual(secondSignal.funding_components?.find((component) => component.id === "tgcr"), retainedTgcr);
  assert.equal(secondSignal.coverage, "PARTIAL");
  assert.notEqual(secondSignal.state_vote, "Waiting for data");
  assert.equal(refreshed.attempts.find((attempt) => attempt.collector === "FRED TGCRRATE adapter")?.status, "FAILED");
});

test("Signal 3 becomes Waiting for data when a required retained component expires", async () => {
  const firstNow = "2026-08-25T21:00:00.000Z";
  const first = copyForwardSnapshot(structuredClone(seedSnapshot), firstNow);
  await refreshFastFundingSignals(first, fundingCollectorDependencies(firstNow));

  const expiredNow = "2026-08-29T21:00:00.000Z";
  const second = copyForwardSnapshot(first, expiredNow);
  await refreshFastFundingSignals(second, fundingCollectorDependencies(expiredNow, "TGCRRATE"));
  const signal = second.signals.find((item) => item.signal_id === 3)!;

  assert.equal(signal.coverage, "UNKNOWN");
  assert.equal(signal.freshness, "UNKNOWN");
  assert.equal(signal.status, "UNKNOWN");
  assert.equal(signal.state_vote, "Waiting for data");
  assert.equal(second.b2.fast[1].state, "MISSING");
  assert.match(signal.explanation, /missing, expired, or has impossible timing/i);
});

function poisonSignal3Timeline(next: typeof seedSnapshot) {
  const signal = next.signals.find((item) => item.signal_id === 3)!;
  signal.cadence = "Daily / hourly where public";
  signal.effective_at = "2026-08-24T20:00:00.000Z";
  signal.observed_at = "2026-08-24T20:00:00.000Z";
  signal.retrieved_at = "2026-08-22T18:43:12.380Z";
  signal.checked_at = "2026-08-22T18:43:12.380Z";
  signal.expires_at = "2026-08-23T06:43:12.380Z";
  signal.funding_components = [];
}

test("Signal 3 heals a poisoned persisted timeline with valid two-day-old daily funding", async () => {
  const now = "2026-08-26T21:00:00.000Z";
  const next = copyForwardSnapshot(structuredClone(seedSnapshot), now);
  poisonSignal3Timeline(next);

  const refreshed = await refreshFastFundingSignals(
    next,
    fundingCollectorDependencies(now, undefined, now, "2026-08-24"),
  );
  const signal = next.signals.find((item) => item.signal_id === 3)!;

  assert.equal(signal.cadence, SIGNAL_3_CADENCE);
  assert.equal(signal.expires_at, "2026-08-27T20:00:00.000Z");
  assert.notEqual(signal.state_vote, "Waiting for data");
  assert.doesNotThrow(() => assertUpdatedEvidenceTimelines(next, refreshed.updatedSignals));
});

test("Signal 3 incomplete refresh restamps a poisoned parent check without inventing an observation", async () => {
  const now = "2026-08-26T21:00:00.000Z";
  const next = copyForwardSnapshot(structuredClone(seedSnapshot), now);
  poisonSignal3Timeline(next);

  const refreshed = await refreshFastFundingSignals(
    next,
    fundingCollectorDependencies(now, "TGCRRATE", now, "2026-08-24"),
  );
  const signal = next.signals.find((item) => item.signal_id === 3)!;

  assert.equal(signal.state_vote, "Waiting for data");
  assert.equal(signal.observed_at, "2026-08-24T20:00:00.000Z");
  assert.equal(signal.checked_at, now);
  assert.equal(signal.retrieved_at, now);
  assert.doesNotThrow(() => assertUpdatedEvidenceTimelines(next, refreshed.updatedSignals));
});

function stressedFundingFredDeps(now: string, repo: "fail" | "empty" | Array<{
  operationDate: string;
  operationType: string;
  operationMethod: string;
  totalAmountBillions: number;
  releasedAt: string;
  sourceUrl: string;
}>) {
  const rateDates = ["2026-08-24", "2026-08-25", "2026-08-26"];
  const seriesRates: Record<string, number[]> = {
    SOFR: [3.64, 3.90, 3.92],
    SOFR25: [3.60, 3.38, 3.38],
    SOFR99: [3.68, 3.95, 4.00],
    TGCRRATE: [3.63, 3.88, 3.90],
    IORB: [3.65, 3.65, 3.65],
  };
  const dexHistory = Array.from({ length: 20 }, (_, index) => ({
    date: new Date(Date.UTC(2026, 7, 6 + index)).toISOString().slice(0, 10),
    value: 150 - index * 0.1,
  }));
  return {
    now: () => now,
    fetchFredSeries: async (series: string) => {
      if (series === "DEXJPUS") return fredSeries(series, dexHistory, now);
      if (series === "VIXCLS") return fredSeries(series, [{ date: "2026-08-26", value: 18 }], now);
      const history = rateDates.map((date, index) => ({
        date,
        value: seriesRates[series]?.[index] ?? 3.65,
      }));
      return fredSeries(series, history, now);
    },
    fetchRecentRepoOperations: repo === "fail"
      ? async () => { throw new Error("NY Fed repo operations unavailable"); }
      : async () => (repo === "empty" ? [] : repo),
  };
}

test("Signal 3 escalates to yellow from FRED facts when NY Fed fetch fails", async () => {
  const now = "2026-08-26T21:00:00.000Z";
  const next = copyForwardSnapshot(structuredClone(seedSnapshot), now);
  const signal = next.signals.find((item) => item.signal_id === 3)!;
  assert.match(signal.status, /NO YELLOW|PARTIAL/i);

  await refreshFastFundingSignals(next, stressedFundingFredDeps(now, "fail"));
  const refreshed = next.signals.find((item) => item.signal_id === 3)!;
  assert.equal(refreshed.status, "YELLOW");
  assert.equal(refreshed.freshness, "UNKNOWN");
  assert.match(refreshed.explanation, /Two or more repo stress facts are active/i);
});

test("Signal 3 escalates to yellow from FRED facts when SRF as-of row is incomplete", async () => {
  const now = "2026-08-26T21:00:00.000Z";
  const next = copyForwardSnapshot(structuredClone(seedSnapshot), now);
  await refreshFastFundingSignals(next, stressedFundingFredDeps(now, "empty"));
  const signal = next.signals.find((item) => item.signal_id === 3)!;
  assert.equal(signal.status, "YELLOW");
  assert.equal(signal.freshness, "UNKNOWN");
  assert.match(signal.explanation, /Two or more repo stress facts are active/i);
});

test("Signal 3 does not invent yellow when SRF is unknown and fewer than two other facts are active", async () => {
  const now = "2026-08-26T21:00:00.000Z";
  const next = copyForwardSnapshot(structuredClone(seedSnapshot), now);
  await refreshFastFundingSignals(next, fundingCollectorDependencies(now, undefined, now, "2026-08-26"));
  const calm = next.signals.find((item) => item.signal_id === 3)!;
  assert.match(calm.status, /NO YELLOW|PARTIAL/i);
  assert.notEqual(calm.status, "YELLOW");
});

test("Signal 3 NY Fed fetch failure re-evaluates gate without re-scoring preserved facility ops", async () => {
  const now = "2026-08-24T21:00:00.000Z";
  const repoOps = [{
    operationDate: "2026-08-24",
    operationType: "Repo",
    operationMethod: "Full Allotment",
    totalAmountBillions: 6,
    releasedAt: "2026-08-24T12:30:31.000Z",
    sourceUrl: "https://markets.newyorkfed.org/api/rp/all/all/results/lastTwoWeeks.json",
  }];
  const rateHistory = [
    { date: "2026-08-24", value: 3.92 },
  ];
  const dexHistory = Array.from({ length: 20 }, (_, index) => ({
    date: new Date(Date.UTC(2026, 7, 6 + index)).toISOString().slice(0, 10),
    value: 150 - index * 0.1,
  }));
  const makeDeps = (failRepo: boolean) => ({
    now: () => now,
    fetchFredSeries: async (series: string) => {
      if (series === "DEXJPUS") return fredSeries(series, dexHistory, now);
      if (series === "VIXCLS") return fredSeries(series, [{ date: "2026-08-24", value: 18 }], now);
      const rates: Record<string, number> = {
        SOFR: 3.92,
        SOFR25: 3.38,
        SOFR99: 4.00,
        TGCRRATE: 3.90,
        IORB: 3.65,
      };
      return fredSeries(series, rateHistory.map((row) => ({ date: row.date, value: rates[series] ?? row.value })), now);
    },
    fetchRecentRepoOperations: failRepo
      ? async () => { throw new Error("NY Fed repo operations unavailable"); }
      : async () => repoOps,
  });

  const first = copyForwardSnapshot(structuredClone(seedSnapshot), now);
  await refreshFastFundingSignals(first, makeDeps(false));
  const firstSignal = first.signals.find((item) => item.signal_id === 3)!;
  assert.equal(firstSignal.status, "YELLOW");

  const second = copyForwardSnapshot(first, now);
  await refreshFastFundingSignals(second, makeDeps(true));
  const secondSignal = second.signals.find((item) => item.signal_id === 3)!;
  assert.equal(secondSignal.status, "YELLOW");
  assert.equal(secondSignal.freshness, "UNKNOWN");
  assert.match(secondSignal.explanation, /Two or more repo stress facts are active/i);
  assert.doesNotMatch(secondSignal.explanation, /prior.*preserved/i);
});
