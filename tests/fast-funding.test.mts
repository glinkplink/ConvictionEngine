import assert from "node:assert/strict";
import test from "node:test";
import { FRED_TGCR_SERIES, refreshFastFundingSignals } from "../collectors/fast-funding.ts";
import { DTCC_TREASURY_FAILS_URL, fetchDtccTreasuryFails } from "../collectors/dtcc.ts";
import { fetchFredSeries, type FredSeries } from "../collectors/fred.ts";
import { SIGNAL_3_CADENCE, seedSnapshot } from "../data/canonical.ts";
import { assertUpdatedEvidenceTimelines, dtccTreasuryFailsExpiresAt, evaluateH10ObservationStatus, evidenceCanConfirmGate, expiresAt, h10Timing, isFutureObservation, observationInstant, rejectFutureObservations } from "../engine/evidence.ts";
import { copyForwardSnapshot } from "../engine/snapshot.ts";
import {
  evaluateFundingGate,
  evaluateYenVolatilityGate,
  qualifiesTreasuryFailsOneYear,
  sofrIorbOnlyWouldClear,
  yenAppreciationPct,
} from "../engine/fast-funding.ts";
import {
  aggregateFundingComponentCoverage,
  evaluateFundingComponentStatus,
  FUNDING_COMPONENT_REQUIREMENTS,
  FUNDING_GATE_REQUIRED_COMPONENT_IDS,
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
    fetchDtccTreasuryFails: async () => ({
      value: 12_000_000_000,
      observedAt: "2026-08-25T20:30:00.000Z",
      checkedAt: "2026-08-25T20:30:00.000Z",
      releasedAt: "2026-08-25T20:30:00.000Z",
      sourceUrl: "https://www.dtcc.com/data/failsdata.csv",
      history: dtccHistory("2026-08-25T20:30:00.000Z"),
      units: "USD",
    }),
  });
  const signal = next.signals.find((item) => item.signal_id === 2)!;

  assert.equal(refreshed.updatedSignals.has(2), true);
  assert.equal(signal.freshness, "CURRENT");
  assert.deepEqual(
    [signal.observed_at, signal.released_at, signal.available_at],
    ["2026-08-21T20:00:00.000Z", "2026-08-24T20:15:00.000Z", "2026-08-24T20:20:00.000Z"],
  );
  assert.doesNotThrow(() => assertUpdatedEvidenceTimelines(next, refreshed.updatedSignals));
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
  assert.match(calmSpread.facts.find((fact) => fact.id === "treasury_fails")!.detail, /insufficient|unavailable/i);
});

test("combined treasury_fails fact stays inactive when only the one-year leg is available", () => {
  const history = dtccHistory("2026-08-27T21:00:00.000Z");
  for (let index = 1; index <= 5; index += 1) history[history.length - index]!.value = 100_000_000_000;
  const oneYear = qualifiesTreasuryFailsOneYear(history);
  assert.equal(oneYear.active, true);
  const gate = fundingInput({ treasuryFails: history });
  const treasuryFact = gate.facts.find((fact) => fact.id === "treasury_fails")!;
  assert.equal(treasuryFact.active, false);
  assert.equal(treasuryFact.available, true);
  assert.match(treasuryFact.detail, /three-year 95th percentile unavailable/i);
  assert.match(treasuryFact.detail, /above 3× 12-month daily median/i);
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

test("missing DTCC one-year marks coverage PARTIAL without blocking gate-required components", () => {
  const now = "2026-08-25T21:00:00.000Z";
  const gateComponents = FUNDING_GATE_REQUIRED_COMPONENT_IDS.map((id) => componentFixture({ id, label: id }));
  const aggregation = aggregateFundingComponentCoverage(gateComponents, FUNDING_COMPONENT_REQUIREMENTS, now);
  assert.equal(aggregation.coverage, "PARTIAL");
  assert.equal(aggregation.statuses.find((item) => item.id === "treasury_fails_one_year")?.status, "MISSING");
});

function dtccHistory(now: string) {
  const latest = new Date(`${now.slice(0, 10)}T00:00:00.000Z`);
  const start = new Date(Date.UTC(latest.getUTCFullYear() - 1, latest.getUTCMonth(), latest.getUTCDate()));
  const history: Array<{ date: string; value: number }> = [];
  for (let instant = start.getTime(); instant <= latest.getTime(); instant += 86_400_000) {
    const date = new Date(instant);
    if (date.getUTCDay() === 0 || date.getUTCDay() === 6) continue;
    history.push({ date: date.toISOString().slice(0, 10), value: 12_000_000_000 });
  }
  return history;
}

function fundingCollectorDependencies(now: string, failedSeries?: string, checkedAt = now, rateDate = now.slice(0, 10)) {
  const previousDate = new Date(new Date(rateDate + "T00:00:00.000Z").getTime() - 86_400_000).toISOString().slice(0, 10);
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
    fetchRecentRepoOperations: async () => [],
    fetchDtccTreasuryFails: async () => {
      const history = dtccHistory(now);
      const latest = history.at(-1)!;
      return {
        value: latest.value,
        observedAt: `${latest.date}T00:00:00.000Z`,
        checkedAt,
        releasedAt: checkedAt,
        sourceUrl: "https://www.dtcc.com/data/failsdata.csv",
        history,
        units: "USD" as const,
      };
    },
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

test("Signal 3 stays PARTIAL on DTCC first-miss while still evaluating rate and facility facts", async () => {
  const now = "2026-08-25T21:00:00.000Z";
  const next = copyForwardSnapshot(structuredClone(seedSnapshot), now);
  const refreshed = await refreshFastFundingSignals(next, {
    ...fundingCollectorDependencies(now),
    fetchDtccTreasuryFails: async () => { throw new Error("DTCC unavailable"); },
  });
  const signal = next.signals.find((item) => item.signal_id === 3)!;

  assert.equal(signal.coverage, "PARTIAL");
  assert.notEqual(signal.freshness, "UNKNOWN");
  assert.notEqual(signal.status, "UNKNOWN");
  assert.notEqual(signal.state_vote, "Waiting for data");
  assert.match(signal.current_value, /SOFR/i);
  assert.equal(signal.funding_components?.some((component) => component.id === "treasury_fails_one_year"), false);
  assert.equal(refreshed.attempts.find((attempt) => attempt.collector === "DTCC Treasury fails adapter")?.status, "FAILED");
  const gate = fundingInput();
  const treasuryFact = gate.facts.find((fact) => fact.id === "treasury_fails")!;
  assert.equal(treasuryFact.active, false);
  assert.equal(treasuryFact.available, false);
});

test("Signal 3 does not treat retained stale DTCC history as valid current treasury evidence", async () => {
  const firstNow = "2026-08-25T21:00:00.000Z";
  const first = copyForwardSnapshot(structuredClone(seedSnapshot), firstNow);
  const hotHistory = Array.from({ length: 250 }, (_, index) => ({
    date: new Date(Date.UTC(2025, 0, 2 + index)).toISOString().slice(0, 10),
    value: index < 245 ? 10_000_000_000 : 100_000_000_000,
  }));
  await refreshFastFundingSignals(first, {
    ...fundingCollectorDependencies(firstNow),
    fetchDtccTreasuryFails: async () => ({
      value: 100_000_000_000,
      observedAt: firstNow,
      checkedAt: firstNow,
      releasedAt: firstNow,
      sourceUrl: "https://www.dtcc.com/data/failsdata.csv",
      history: hotHistory,
      units: "USD",
    }),
  });

  const expiredNow = "2026-08-29T21:00:00.000Z";
  const second = copyForwardSnapshot(first, expiredNow);
  await refreshFastFundingSignals(second, {
    ...fundingCollectorDependencies(expiredNow),
    fetchDtccTreasuryFails: async () => { throw new Error("DTCC unavailable"); },
  });
  const signal = second.signals.find((item) => item.signal_id === 3)!;
  const dtccStatus = aggregateFundingComponentCoverage(
    signal.funding_components ?? [],
    FUNDING_COMPONENT_REQUIREMENTS,
    expiredNow,
  ).statuses.find((item) => item.id === "treasury_fails_one_year")?.status;

  assert.equal(signal.coverage, "PARTIAL");
  assert.notEqual(signal.state_vote, "Waiting for data");
  assert.match(signal.current_value, /SOFR/i);
  assert.equal(dtccStatus, "STALE");
  assert.equal(signal.freshness, "CURRENT");
  assert.equal(evidenceCanConfirmGate(signal, expiredNow), true);
  assert.match(signal.explanation, /DTCC fails and dealer\/prime evidence remain incomplete/i);
  assert.doesNotMatch(signal.explanation, /DTCC one-year components are valid/i);
});

test("Signal 3 funding yellow with stale retained DTCC keeps gate-confirming freshness", async () => {
  const firstNow = "2026-08-25T21:00:00.000Z";
  const first = copyForwardSnapshot(structuredClone(seedSnapshot), firstNow);
  await refreshFastFundingSignals(first, fundingCollectorDependencies(firstNow));

  const expiredNow = "2026-08-29T21:00:00.000Z";
  const second = copyForwardSnapshot(first, expiredNow);
  const stressedDays = [
    { date: "2026-08-28", sofr: 3.90, tgcr: 3.88, iorb: 3.65, sofr25: 3.38, sofr99: 4.00 },
    { date: "2026-08-29", sofr: 3.91, tgcr: 3.89, iorb: 3.65, sofr25: 3.38, sofr99: 4.01 },
  ];
  await refreshFastFundingSignals(second, {
    ...fundingCollectorDependencies(expiredNow),
    fetchDtccTreasuryFails: async () => { throw new Error("DTCC unavailable"); },
    fetchFredSeries: async (series: string) => {
      const deps = fundingCollectorDependencies(expiredNow);
      if (series === "DEXJPUS" || series === "VIXCLS") {
        return deps.fetchFredSeries(series);
      }
      const fieldBySeries: Record<string, "sofr" | "sofr25" | "sofr99" | "tgcr" | "iorb"> = {
        SOFR: "sofr",
        SOFR25: "sofr25",
        SOFR99: "sofr99",
        TGCRRATE: "tgcr",
        IORB: "iorb",
      };
      const field = fieldBySeries[series] ?? "sofr";
      return fredSeries(series, stressedDays.map((row) => ({ date: row.date, value: row[field] })), expiredNow);
    },
    fetchRecentRepoOperations: async () => [{
      operationDate: "2026-08-28",
      operationType: "Standing Repo Facility",
      totalAmountBillions: 6,
      sourceUrl: "https://markets.newyorkfed.org/api/rp/all/all/results/lastTwoWeeks.json",
    }],
  });
  const signal = second.signals.find((item) => item.signal_id === 3)!;

  assert.equal(signal.status, "YELLOW");
  assert.equal(signal.freshness, "CURRENT");
  assert.equal(evidenceCanConfirmGate(signal, expiredNow), true);
  assert.match(signal.explanation, /DTCC fails and dealer\/prime evidence remain incomplete|repo stress facts/i);
});

test("Signal 3 preserves an unexpired DTCC component after a failed refresh", async () => {
  const firstNow = "2026-08-25T21:00:00.000Z";
  const first = copyForwardSnapshot(structuredClone(seedSnapshot), firstNow);
  await refreshFastFundingSignals(first, fundingCollectorDependencies(firstNow));
  const retainedDtcc = structuredClone(first.signals.find((item) => item.signal_id === 3)!.funding_components?.find((component) => component.id === "treasury_fails_one_year"));

  const secondNow = "2026-08-25T22:00:00.000Z";
  const second = copyForwardSnapshot(first, secondNow);
  const refreshed = await refreshFastFundingSignals(second, {
    ...fundingCollectorDependencies(secondNow),
    fetchDtccTreasuryFails: async () => { throw new Error("DTCC unavailable"); },
  });
  const secondSignal = second.signals.find((item) => item.signal_id === 3)!;

  assert.deepEqual(secondSignal.funding_components?.find((component) => component.id === "treasury_fails_one_year"), retainedDtcc);
  assert.equal(refreshed.attempts.find((attempt) => attempt.collector === "DTCC Treasury fails adapter")?.status, "FAILED");
});

const DTCC_SAMPLE_CSV = `Date,Treasury Fails Amount,Agency Fails Amount
01/02/2025,10000000000.00,5000000000.00
01/03/2025,11000000000.00,5100000000.00
01/06/2025,12000000000.00,5200000000.00
01/07/2025,13000000000.00,5300000000.00
01/08/2025,14000000000.00,5400000000.00
TRAILER,5,,,,,
`;

test("missing Last-Modified DTCC fetch fails closed and withholds retained history from the funding gate", async () => {
  const originalFetch = globalThis.fetch;
  const firstNow = "2026-08-25T21:00:00.000Z";
  const laterNow = "2026-08-29T21:00:00.000Z";
  const first = copyForwardSnapshot(structuredClone(seedSnapshot), firstNow);
  await refreshFastFundingSignals(first, fundingCollectorDependencies(firstNow));

  const retainedDtcc = first.signals.find((item) => item.signal_id === 3)!
    .funding_components?.find((component) => component.id === "treasury_fails_one_year");
  assert.ok(retainedDtcc);
  assert.equal(evaluateFundingComponentStatus(retainedDtcc!, firstNow), "VALID");

  globalThis.fetch = async (input) => {
    assert.equal(String(input), DTCC_TREASURY_FAILS_URL);
    return new Response(DTCC_SAMPLE_CSV, {
      status: 200,
      headers: { "content-type": "application/octet-stream" },
    });
  };
  try {
    await assert.rejects(fetchDtccTreasuryFails(), /missing Last-Modified/i);

    const second = copyForwardSnapshot(first, laterNow);
    const refreshed = await refreshFastFundingSignals(second, {
      ...fundingCollectorDependencies(laterNow),
      fetchDtccTreasuryFails,
      now: () => laterNow,
    });
    const secondSignal = second.signals.find((item) => item.signal_id === 3)!;
    const dtccComponent = secondSignal.funding_components?.find((component) => component.id === "treasury_fails_one_year");
    const dtccStatus = evaluateFundingComponentStatus(dtccComponent!, laterNow);

    assert.deepEqual(dtccComponent?.observed_at, retainedDtcc?.observed_at);
    assert.notEqual(dtccStatus, "VALID");
    assert.equal(dtccStatus, "STALE");
    assert.equal(refreshed.attempts.find((attempt) => attempt.collector === "DTCC Treasury fails adapter")?.status, "FAILED");
    assert.doesNotMatch(secondSignal.explanation, /DTCC one-year components are valid/i);
  } finally {
    globalThis.fetch = originalFetch;
  }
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

function hotDtccHistory(now: string) {
  const history = dtccHistory(now);
  for (let index = 1; index <= 5; index += 1) history[history.length - index]!.value = 100_000_000_000;
  return history;
}

test("a stale retained DTCC component is not passed into evaluateFundingGate as usable Treasury-fails history", async () => {
  const firstNow = "2026-08-26T21:00:00.000Z";
  const first = copyForwardSnapshot(structuredClone(seedSnapshot), firstNow);
  const hotHistory = hotDtccHistory(firstNow);
  assert.equal(qualifiesTreasuryFailsOneYear(hotHistory).available, true);

  await refreshFastFundingSignals(first, {
    ...fundingCollectorDependencies(firstNow),
    fetchDtccTreasuryFails: async () => ({
      value: 100_000_000_000,
      observedAt: "2026-08-26T00:00:00.000Z",
      checkedAt: firstNow,
      releasedAt: firstNow,
      sourceUrl: DTCC_TREASURY_FAILS_URL,
      history: hotHistory,
      units: "USD",
    }),
  });

  const laterNow = "2026-08-28T15:00:00.000Z";
  assert.ok(Date.parse(laterNow) < Date.parse(expiresAt("2026-08-26T00:00:00.000Z", "Daily")));
  const second = copyForwardSnapshot(first, laterNow);
  await refreshFastFundingSignals(second, {
    ...fundingCollectorDependencies(laterNow),
    fetchDtccTreasuryFails: async () => { throw new Error("DTCC unavailable"); },
  });
  const signal = second.signals.find((item) => item.signal_id === 3)!;
  const dtccComponent = signal.funding_components?.find((component) => component.id === "treasury_fails_one_year");
  const dtccStatus = evaluateFundingComponentStatus(dtccComponent!, laterNow);
  const retainedHistory = dtccComponent?.payload.kind === "DTCC_TREASURY_FAILS" ? dtccComponent.payload.history : [];

  assert.equal(dtccStatus, "STALE");
  assert.equal(qualifiesTreasuryFailsOneYear(retainedHistory).available, true);
  assert.equal(fundingInput({ treasuryFails: retainedHistory }).facts.find((fact) => fact.id === "treasury_fails")!.available, true);
  assert.equal(signal.coverage, "PARTIAL");
  assert.notEqual(signal.status, "CLEAR");
  assert.match(signal.explanation, /DTCC fails and dealer\/prime evidence remain incomplete/i);
  assert.doesNotMatch(signal.explanation, /DTCC one-year components are valid/i);
  assert.doesNotMatch(signal.explanation, /3× 12-month daily median/i);
});

test("a newly refreshed valid DTCC component replaces the older retained component", async () => {
  const firstNow = "2026-08-26T21:00:00.000Z";
  const first = copyForwardSnapshot(structuredClone(seedSnapshot), firstNow);
  await refreshFastFundingSignals(first, fundingCollectorDependencies(firstNow));
  const firstDtcc = first.signals.find((item) => item.signal_id === 3)!
    .funding_components?.find((component) => component.id === "treasury_fails_one_year");

  const secondNow = "2026-08-27T21:00:00.000Z";
  const second = copyForwardSnapshot(first, secondNow);
  await refreshFastFundingSignals(second, fundingCollectorDependencies(secondNow));
  const secondDtcc = second.signals.find((item) => item.signal_id === 3)!
    .funding_components?.find((component) => component.id === "treasury_fails_one_year");

  assert.equal(firstDtcc?.observed_at, "2026-08-26T00:00:00.000Z");
  assert.equal(secondDtcc?.observed_at, "2026-08-27T00:00:00.000Z");
  assert.equal(secondDtcc?.released_at, secondNow);
  assert.equal(secondDtcc?.expires_at, dtccTreasuryFailsExpiresAt(secondDtcc!.observed_at, secondDtcc!.released_at!));
  assert.notEqual(secondDtcc?.expires_at, expiresAt(secondDtcc!.observed_at, "Daily"));
  assert.equal(evaluateFundingComponentStatus(secondDtcc!, secondNow), "VALID");
});

test("DTCC component impossible timelines still fail closed", () => {
  const now = "2026-08-26T21:00:00.000Z";
  assert.equal(evaluateFundingComponentStatus(componentFixture({
    id: "treasury_fails_one_year",
    observed_at: "2026-08-26T00:00:00.000Z",
    released_at: "2026-08-25T21:00:00.000Z",
    checked_at: now,
    expires_at: dtccTreasuryFailsExpiresAt("2026-08-26T00:00:00.000Z", now),
  }), now), "UNKNOWN");
  assert.equal(evaluateFundingComponentStatus(componentFixture({
    id: "treasury_fails_one_year",
    observed_at: "2026-08-26T00:00:00.000Z",
    released_at: "2026-08-26T22:00:00.000Z",
    checked_at: now,
    expires_at: dtccTreasuryFailsExpiresAt("2026-08-26T00:00:00.000Z", now),
  }), now), "UNKNOWN");
});
