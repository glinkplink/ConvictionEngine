import assert from "node:assert/strict";
import test from "node:test";
import {
  DTCC_TREASURY_FAILS_URL,
  dtccReleasedAtFromLastModified,
  fetchDtccTreasuryFails,
  parseDtccTreasuryFailsCsv,
  rejectFutureDtccRows,
  validateDtccResponse,
} from "../collectors/dtcc.ts";
import { dtccTreasuryFailsExpiresAt, expiresAt, firstUsSettlementSessionOnOrAfter } from "../engine/evidence.ts";
import {
  qualifiesTreasuryFailsOneYear,
  treasuryFailsFiveDayAverage,
  treasuryFailsOneYearMedian,
} from "../engine/fast-funding.ts";
import { evaluateFundingComponentStatus, type FundingComponentObservation } from "../engine/funding-components.ts";

const SAMPLE_CSV = `Date,Treasury Fails Amount,Agency Fails Amount
01/02/2025,10000000000.00,5000000000.00
01/03/2025,11000000000.00,5100000000.00
01/06/2025,12000000000.00,5200000000.00
01/07/2025,13000000000.00,5300000000.00
01/08/2025,14000000000.00,5400000000.00
TRAILER,5,,,,,
`;

function weekdayTreasuryCsv(firstDate: string, lastDate: string, value: number) {
  const lines = ["Date,Treasury Fails Amount,Agency Fails Amount"];
  let count = 0;
  for (let instant = Date.parse(`${firstDate}T00:00:00.000Z`); instant <= Date.parse(`${lastDate}T00:00:00.000Z`); instant += 86_400_000) {
    const date = new Date(instant);
    if (date.getUTCDay() === 0 || date.getUTCDay() === 6) continue;
    const iso = date.toISOString().slice(0, 10);
    const month = Number(iso.slice(5, 7));
    const day = Number(iso.slice(8, 10));
    const year = iso.slice(0, 4);
    lines.push(`${month}/${day}/${year},${value.toFixed(2)},0.00`);
    count += 1;
  }
  lines.push(`TRAILER,${count},,,,,`);
  return `${lines.join("\n")}\n`;
}

function historyFromValues(values: number[], start = "2025-01-02") {
  const startMs = Date.parse(`${start}T00:00:00.000Z`);
  return values.map((value, index) => ({
    date: new Date(startMs + index * 86_400_000).toISOString().slice(0, 10),
    value,
  }));
}

function oneYearProductHistory(medianValue: number, tailValue = medianValue) {
  const start = Date.parse("2025-08-27T00:00:00.000Z");
  const end = Date.parse("2026-08-27T00:00:00.000Z");
  const rows: Array<{ date: string; value: number }> = [];
  for (let instant = start; instant <= end; instant += 86_400_000) {
    const date = new Date(instant);
    if (date.getUTCDay() === 0 || date.getUTCDay() === 6) continue;
    rows.push({ date: date.toISOString().slice(0, 10), value: medianValue });
  }
  for (let index = 1; index <= 5; index += 1) rows[rows.length - index]!.value = tailValue;
  return rows;
}

test("parseDtccTreasuryFailsCsv reads Treasury column and validates TRAILER count", () => {
  const releasedAt = "2026-08-27T12:00:00.000Z";
  const rows = parseDtccTreasuryFailsCsv(SAMPLE_CSV, releasedAt);
  assert.equal(rows.length, 5);
  assert.equal(rows[0]!.date, "2025-01-02");
  assert.equal(rows[0]!.value, 10_000_000_000);
  assert.equal(rows.at(-1)!.date, "2025-01-08");
  assert.equal(rows.at(-1)!.value, 14_000_000_000);
});

test("parseDtccTreasuryFailsCsv rejects duplicate settlement dates fail-closed", () => {
  const releasedAt = "2026-08-27T12:00:00.000Z";
  const duplicateDateCsv = `Date,Treasury Fails Amount,Agency Fails Amount
01/02/2025,10000000000.00,5000000000.00
01/03/2025,11000000000.00,5100000000.00
01/06/2025,12000000000.00,5200000000.00
01/07/2025,13000000000.00,5300000000.00
01/07/2025,15000000000.00,5400000000.00
TRAILER,5,,,,,
`;
  assert.throws(
    () => parseDtccTreasuryFailsCsv(duplicateDateCsv, releasedAt),
    /duplicate settlement date/i,
  );
});

test("parseDtccTreasuryFailsCsv rejects agency-only headers without a Treasury column", () => {
  const releasedAt = "2026-08-27T12:00:00.000Z";
  const agencyOnlyCsv = `Date,Agency Fails Amount
01/02/2025,5000000000.00
01/03/2025,5100000000.00
01/06/2025,5200000000.00
01/07/2025,5300000000.00
01/08/2025,5400000000.00
TRAILER,5,,,,,
`;
  assert.throws(
    () => parseDtccTreasuryFailsCsv(agencyOnlyCsv, releasedAt),
    /missing required columns/i,
  );
});

test("parseDtccTreasuryFailsCsv binds Treasury and TRAILER count by header name on reordered columns", () => {
  const releasedAt = "2026-08-27T12:00:00.000Z";
  const reorderedHeaderCsv = `Date,Agency Fails Amount,Treasury Fails Amount
01/02/2025,5000000000.00,10000000000.00
01/03/2025,5100000000.00,11000000000.00
01/06/2025,5200000000.00,12000000000.00
01/07/2025,5300000000.00,13000000000.00
01/08/2025,5400000000.00,14000000000.00
TRAILER,,5
`;
  const rows = parseDtccTreasuryFailsCsv(reorderedHeaderCsv, releasedAt);
  assert.equal(rows.length, 5);
  assert.equal(rows[0]!.value, 10_000_000_000);
  assert.notEqual(rows[0]!.value, 5_000_000_000);
});

test("parseDtccTreasuryFailsCsv rejects positional TRAILER count on reordered columns", () => {
  const releasedAt = "2026-08-27T12:00:00.000Z";
  const positionalTrailerCsv = `Date,Agency Fails Amount,Treasury Fails Amount
01/02/2025,5000000000.00,10000000000.00
01/03/2025,5100000000.00,11000000000.00
01/06/2025,5200000000.00,12000000000.00
01/07/2025,5300000000.00,13000000000.00
01/08/2025,5400000000.00,14000000000.00
TRAILER,5,,,,,
`;
  assert.throws(
    () => parseDtccTreasuryFailsCsv(positionalTrailerCsv, releasedAt),
    /trailer count mismatch|no trailer record/i,
  );
});

test("parseDtccTreasuryFailsCsv rejects trailer count mismatch and missing trailer", () => {
  const releasedAt = "2026-08-27T12:00:00.000Z";
  const tooLow = SAMPLE_CSV.replace("TRAILER,5", "TRAILER,3");
  const tooHigh = SAMPLE_CSV.replace("TRAILER,5", "TRAILER,10");
  const noTrailer = SAMPLE_CSV.replace("TRAILER,5,,,,,\n", "");
  assert.throws(() => parseDtccTreasuryFailsCsv(tooLow, releasedAt), /trailer count mismatch/i);
  assert.throws(() => parseDtccTreasuryFailsCsv(tooHigh, releasedAt), /trailer count mismatch/i);
  assert.throws(() => parseDtccTreasuryFailsCsv(noTrailer, releasedAt), /no trailer record/i);
});

test("parseDtccTreasuryFailsCsv rejects blank treasury amounts fail-closed", () => {
  const releasedAt = "2026-08-27T12:00:00.000Z";
  const blankAmount = SAMPLE_CSV.replace("10000000000.00", "");
  const whitespaceAmount = SAMPLE_CSV.replace("10000000000.00", " ");
  assert.throws(() => parseDtccTreasuryFailsCsv(blankAmount, releasedAt), /invalid treasury amount/i);
  assert.throws(() => parseDtccTreasuryFailsCsv(whitespaceAmount, releasedAt), /invalid treasury amount/i);
});

test("parseDtccTreasuryFailsCsv rejects negative treasury amounts fail-closed", () => {
  const releasedAt = "2026-08-27T12:00:00.000Z";
  const negativeAmount = SAMPLE_CSV.replace("10000000000.00", "-10000000000.00");
  assert.throws(() => parseDtccTreasuryFailsCsv(negativeAmount, releasedAt), /invalid treasury amount/i);
});

test("parseDtccTreasuryFailsCsv rejects near-TRAILER date values as invalid settlement dates", () => {
  const releasedAt = "2026-08-27T12:00:00.000Z";
  const trailerX = `Date,Treasury Fails Amount,Agency Fails Amount
01/02/2025,10000000000.00,5000000000.00
01/03/2025,11000000000.00,5100000000.00
01/06/2025,12000000000.00,5200000000.00
01/07/2025,13000000000.00,5300000000.00
01/08/2025,14000000000.00,5400000000.00
TRAILERX,5,,,,,
`;
  const trailerNotes = trailerX.replace("TRAILERX,5", "TRAILER NOTES,5");
  const lowercaseTrailer = trailerX.replace("TRAILERX,5", "trailer,5");
  assert.throws(() => parseDtccTreasuryFailsCsv(trailerX, releasedAt), /invalid settlement date/i);
  assert.throws(() => parseDtccTreasuryFailsCsv(trailerNotes, releasedAt), /invalid settlement date/i);
  assert.throws(() => parseDtccTreasuryFailsCsv(lowercaseTrailer, releasedAt), /invalid settlement date/i);
});

test("parseDtccTreasuryFailsCsv rejects invalid settlement date components fail-closed", () => {
  const releasedAt = "2026-08-27T12:00:00.000Z";
  const yearZero = SAMPLE_CSV.replace("01/02/2025", "01/02/0000");
  const monthThirteen = SAMPLE_CSV.replace("01/02/2025", "13/02/2025");
  const dayZero = SAMPLE_CSV.replace("01/02/2025", "01/00/2025");
  assert.throws(() => parseDtccTreasuryFailsCsv(yearZero, releasedAt), /invalid settlement date/i);
  assert.throws(() => parseDtccTreasuryFailsCsv(monthThirteen, releasedAt), /invalid settlement date/i);
  assert.throws(() => parseDtccTreasuryFailsCsv(dayZero, releasedAt), /invalid settlement date/i);
  assert.throws(
    () => parseDtccTreasuryFailsCsv(monthThirteen, releasedAt),
    (error: Error) => !/future rows dropped after trailer validation/i.test(error.message),
  );
  assert.throws(
    () => parseDtccTreasuryFailsCsv(dayZero, releasedAt),
    (error: Error) => !/future rows dropped after trailer validation/i.test(error.message),
  );
});

test("parseDtccTreasuryFailsCsv rejects impossible calendar settlement dates", () => {
  const releasedAt = "2026-08-27T12:00:00.000Z";
  for (const impossibleDate of ["02/29/2025", "02/30/2024", "02/31/2025", "04/31/2025"]) {
    assert.throws(
      () => parseDtccTreasuryFailsCsv(SAMPLE_CSV.replace("01/02/2025", impossibleDate), releasedAt),
      /invalid settlement date/i,
    );
  }
  const leapDayRows = parseDtccTreasuryFailsCsv(SAMPLE_CSV.replace("01/02/2025", "02/29/2024"), releasedAt);
  assert.equal(leapDayRows[0]!.date, "2024-02-29");
});

test("parseDtccTreasuryFailsCsv rejects records after TRAILER fail-closed", () => {
  const releasedAt = "2026-08-27T12:00:00.000Z";
  const footnoteAfterTrailer = `${SAMPLE_CSV}footnote,comment\n`;
  assert.throws(
    () => parseDtccTreasuryFailsCsv(footnoteAfterTrailer, releasedAt),
    /records after trailer/i,
  );
});

test("parseDtccTreasuryFailsCsv rejects garbage mid-file before TRAILER even when count matches survivors", () => {
  const releasedAt = "2026-08-27T12:00:00.000Z";
  const garbageMidFile = `Date,Treasury Fails Amount,Agency Fails Amount
01/02/2025,10000000000.00,5000000000.00
01/03/2025,11000000000.00,5100000000.00
01/06/2025,12000000000.00,5200000000.00
01/07/2025,13000000000.00,5300000000.00
01/08/2025,14000000000.00,5400000000.00
bad,row
TRAILER,5,,,,,
`;
  assert.throws(
    () => parseDtccTreasuryFailsCsv(garbageMidFile, releasedAt),
    /invalid settlement date/i,
  );
});

test("parseDtccTreasuryFailsCsv rejects post-filter truncation after trailer validation", () => {
  const csv = `Date,Treasury Fails Amount,Agency Fails Amount
01/02/2025,10000000000.00,5000000000.00
09/01/2026,20000000000.00,5000000000.00
TRAILER,2,,,,,
`;
  assert.throws(
    () => parseDtccTreasuryFailsCsv(csv, "2026-08-27T12:00:00.000Z"),
    /future rows dropped after trailer validation/i,
  );
});

test("rejectFutureDtccRows keeps same-day rows when release is before 20:00Z", () => {
  const rows = rejectFutureDtccRows([
    { date: "2026-08-27", value: 29_736_918_414.38 },
  ], "2026-08-27T01:40:18.000Z");
  assert.deepEqual(rows, [{ date: "2026-08-27", value: 29_736_918_414.38 }]);
});

test("validateDtccResponse rejects HTML and non-CSV bodies", () => {
  assert.throws(() => validateDtccResponse("text/html", "<html>login</html>"), /HTML response/);
  assert.throws(() => validateDtccResponse("application/octet-stream", "not,a,csv"), /unexpected format/);
  assert.doesNotThrow(() => validateDtccResponse("application/octet-stream", SAMPLE_CSV));
});

test("treasuryFailsFiveDayAverage requires five settlement sessions", () => {
  const history = historyFromValues([10, 20, 30, 40, 50]);
  assert.equal(treasuryFailsFiveDayAverage(history), 30);
  assert.equal(treasuryFailsFiveDayAverage(history.slice(0, 4)), null);

  const unsorted = [
    { date: "2025-01-08", value: 50 },
    { date: "2025-01-02", value: 10 },
    { date: "2025-01-06", value: 30 },
    { date: "2025-01-03", value: 20 },
    { date: "2025-01-07", value: 40 },
  ];
  assert.equal(treasuryFailsFiveDayAverage(unsorted), 30);
});

test("treasuryFailsOneYearMedian requires the DTCC source horizon to reach the trailing calendar year", () => {
  const short = historyFromValues([10_000_000_000, 12_000_000_000, 14_000_000_000]);
  assert.equal(treasuryFailsOneYearMedian(short), null);
  const long = oneYearProductHistory(10_000_000_000);
  assert.equal(treasuryFailsOneYearMedian(long), 10_000_000_000);
  assert.equal(treasuryFailsOneYearMedian([]), null);
});

test("a structurally valid five-row DTCC CSV leaves the combined one-year comparison unavailable", () => {
  const shortHistory = parseDtccTreasuryFailsCsv(SAMPLE_CSV, "2025-01-08T01:40:18.000Z");
  assert.equal(treasuryFailsFiveDayAverage(shortHistory), 12_000_000_000);
  const result = qualifiesTreasuryFailsOneYear(shortHistory);
  assert.equal(result.available, false);
  assert.match(result.detail, /trailing one-year/i);
});

test("a Labor Day-gapped official one-year DTCC file remains available for the trailing median", () => {
  assert.equal(firstUsSettlementSessionOnOrAfter("2025-09-01"), "2025-09-02");
  const csv = weekdayTreasuryCsv("2025-09-02", "2026-09-01", 10_000_000_000);
  const history = parseDtccTreasuryFailsCsv(csv, "2026-09-01T21:00:00.000Z");
  assert.equal(history[0]!.date, "2025-09-02");
  assert.equal(history.at(-1)!.date, "2026-09-01");
  assert.equal(history.some((row) => row.date === "2025-09-01"), false);
  const result = qualifiesTreasuryFailsOneYear(history);
  assert.equal(result.available, true);
  const median = treasuryFailsOneYearMedian(history);
  assert.equal(typeof median, "number");
  assert.equal(Number.isFinite(median), true);
});

test("qualifiesTreasuryFailsOneYear compares latest 5-day avg to 3× 12-month daily median on ~1y product history", () => {
  const calm = qualifiesTreasuryFailsOneYear(oneYearProductHistory(10_000_000_000, 10_000_000_000));
  assert.equal(calm.available, true);
  assert.equal(calm.active, false);
  assert.match(calm.detail, /below 3× 12-month daily median/i);

  const hot = qualifiesTreasuryFailsOneYear(oneYearProductHistory(10_000_000_000, 50_000_000_000));
  assert.equal(hot.available, true);
  assert.equal(hot.active, true);
  assert.match(hot.detail, /above 3× 12-month daily median/i);
});

test("treasuryFailsOneYearMedian excludes observations older than the trailing calendar year", () => {
  const fullHistory = oneYearProductHistory(10_000_000_000);
  const historyWithOlderRows = [
    { date: "2024-08-26", value: 1_000_000_000_000 },
    { date: "2024-08-27", value: 1_000_000_000_000 },
    ...fullHistory,
  ];
  assert.equal(treasuryFailsOneYearMedian(historyWithOlderRows), 10_000_000_000);
});

test("fetchDtccTreasuryFails rejects malformed HTML responses", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response("<html>login</html>", {
    status: 200,
    headers: { "content-type": "text/html" },
  });
  try {
    await assert.rejects(fetchDtccTreasuryFails(), /HTML response/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("dtccReleasedAtFromLastModified rejects missing or unparseable Last-Modified", () => {
  assert.throws(() => dtccReleasedAtFromLastModified(null), /missing Last-Modified/i);
  assert.throws(() => dtccReleasedAtFromLastModified(""), /missing Last-Modified/i);
  assert.throws(() => dtccReleasedAtFromLastModified("not-a-date"), /missing Last-Modified/i);
});

test("fetchDtccTreasuryFails rejects missing Last-Modified", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(SAMPLE_CSV, {
    status: 200,
    headers: { "content-type": "application/octet-stream" },
  });
  try {
    await assert.rejects(fetchDtccTreasuryFails(), /missing Last-Modified/i);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("fetchDtccTreasuryFails keeps settlement observation, release, and completed check times separate", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    assert.equal(String(input), DTCC_TREASURY_FAILS_URL);
    return new Response(SAMPLE_CSV, {
      status: 200,
      headers: {
        "content-type": "application/octet-stream",
        "last-modified": "Wed, 27 Aug 2025 01:40:18 GMT",
      },
    });
  };
  try {
    const series = await fetchDtccTreasuryFails();
    assert.equal(series.units, "USD");
    assert.equal(series.value, 12_000_000_000);
    assert.equal(series.observedAt, "2025-01-08T00:00:00.000Z");
    assert.equal(series.releasedAt, "2025-08-27T01:40:18.000Z");
    assert.equal(series.history.length, 5);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("same-day settlement row remains a valid timeline when DTCC releases early UTC", async () => {
  const originalFetch = globalThis.fetch;
  const sameDayCsv = `Date,Treasury Fails Amount,Agency Fails Amount
08/25/2025,10000000000.00,5000000000.00
08/26/2025,11000000000.00,5100000000.00
08/27/2025,12000000000.00,5200000000.00
TRAILER,3,,,,,
`;
  globalThis.fetch = async () => new Response(sameDayCsv, {
    status: 200,
    headers: {
      "content-type": "application/octet-stream",
      "last-modified": "Wed, 27 Aug 2025 01:40:18 GMT",
    },
  });
  try {
    const series = await fetchDtccTreasuryFails();
    assert.equal(series.observedAt, "2025-08-27T00:00:00.000Z");
    assert.equal(series.releasedAt, "2025-08-27T01:40:18.000Z");
    assert.ok(Date.parse(series.observedAt) <= Date.parse(series.releasedAt));
    assert.ok(Date.parse(series.releasedAt) <= Date.parse(series.checkedAt));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("failed DTCC refresh does not convert missing data into zero", () => {
  const malformed = "Date,Treasury Fails Amount,Agency Fails Amount\nbad,row\n";
  assert.throws(
    () => parseDtccTreasuryFailsCsv(malformed, "2026-08-27T12:00:00.000Z"),
    /invalid settlement date/i,
  );
  const noTrailer = `Date,Treasury Fails Amount,Agency Fails Amount
01/02/2025,10000000000.00,5000000000.00
`;
  assert.throws(
    () => parseDtccTreasuryFailsCsv(noTrailer, "2026-08-27T12:00:00.000Z"),
    /no trailer record/i,
  );
  const unavailable = qualifiesTreasuryFailsOneYear([]);
  assert.equal(unavailable.available, false);
  assert.equal(unavailable.active, false);
  assert.match(unavailable.detail, /insufficient/i);
});

function dtccComponent(overrides: Partial<FundingComponentObservation> = {}): FundingComponentObservation {
  return {
    id: "treasury_fails_one_year",
    label: "DTCC one-year Treasury fails",
    observed_at: "2026-08-26T00:00:00.000Z",
    checked_at: "2026-08-26T21:00:00.000Z",
    released_at: "2026-08-26T21:00:00.000Z",
    expires_at: expiresAt("2026-08-26T00:00:00.000Z", "Daily"),
    source_url: DTCC_TREASURY_FAILS_URL,
    payload: {
      kind: "DTCC_TREASURY_FAILS",
      value: 12_000_000_000,
      history: [{ date: "2026-08-26", value: 12_000_000_000 }],
      units: "USD",
    },
    ...overrides,
  };
}

test("a weekday DTCC observation stays valid through the subsequent settlement's morning publication, then goes stale after grace", () => {
  const observedAt = "2026-08-26T00:00:00.000Z";
  const releasedAt = "2026-08-26T21:00:00.000Z";
  const expiresAtDedicated = dtccTreasuryFailsExpiresAt(observedAt, releasedAt);
  assert.equal(expiresAtDedicated, "2026-08-28T14:30:00.000Z");
  assert.ok(Date.parse(expiresAtDedicated) < Date.parse(expiresAt(observedAt, "Daily")));

  const component = dtccComponent({ expires_at: expiresAt(observedAt, "Daily") });
  assert.equal(evaluateFundingComponentStatus(component, "2026-08-27T20:00:00.000Z"), "VALID");
  assert.equal(evaluateFundingComponentStatus(component, "2026-08-28T13:00:00.000Z"), "VALID");
  assert.equal(evaluateFundingComponentStatus(component, "2026-08-28T14:30:00.000Z"), "VALID");
  assert.equal(evaluateFundingComponentStatus(component, "2026-08-28T14:30:00.001Z"), "STALE");
});

test("a Friday DTCC observation stays valid across a normal weekend until Tuesday morning publication of the subsequent Monday settlement", () => {
  const observedAt = "2026-08-21T00:00:00.000Z";
  const releasedAt = "2026-08-21T21:00:00.000Z";
  assert.equal(dtccTreasuryFailsExpiresAt(observedAt, releasedAt), "2026-08-25T14:30:00.000Z");

  const component = dtccComponent({
    observed_at: observedAt,
    checked_at: releasedAt,
    released_at: releasedAt,
    expires_at: expiresAt(observedAt, "Daily"),
  });
  assert.equal(evaluateFundingComponentStatus(component, "2026-08-22T18:00:00.000Z"), "VALID");
  assert.equal(evaluateFundingComponentStatus(component, "2026-08-23T18:00:00.000Z"), "VALID");
  assert.equal(evaluateFundingComponentStatus(component, "2026-08-24T13:00:00.000Z"), "VALID");
  assert.equal(evaluateFundingComponentStatus(component, "2026-08-24T20:00:00.000Z"), "VALID");
  assert.equal(evaluateFundingComponentStatus(component, "2026-08-25T14:30:00.000Z"), "VALID");
  assert.equal(evaluateFundingComponentStatus(component, "2026-08-25T14:30:00.001Z"), "STALE");
});

test("a DTCC observation before a settlement holiday does not go stale before the next business morning after the gap", () => {
  const laborDayFriday = "2026-09-04T00:00:00.000Z";
  const laborDayFridayRelease = "2026-09-04T21:00:00.000Z";
  assert.equal(dtccTreasuryFailsExpiresAt(laborDayFriday, laborDayFridayRelease), "2026-09-09T14:30:00.000Z");

  const laborDayComponent = dtccComponent({
    observed_at: laborDayFriday,
    checked_at: laborDayFridayRelease,
    released_at: laborDayFridayRelease,
    expires_at: expiresAt(laborDayFriday, "Daily"),
  });
  assert.equal(evaluateFundingComponentStatus(laborDayComponent, "2026-09-07T20:00:00.000Z"), "VALID");
  assert.equal(evaluateFundingComponentStatus(laborDayComponent, "2026-09-08T13:00:00.000Z"), "VALID");
  assert.equal(evaluateFundingComponentStatus(laborDayComponent, "2026-09-08T20:00:00.000Z"), "VALID");
  assert.equal(evaluateFundingComponentStatus(laborDayComponent, "2026-09-09T14:30:00.000Z"), "VALID");
  assert.equal(evaluateFundingComponentStatus(laborDayComponent, "2026-09-09T14:30:00.001Z"), "STALE");

  const goodFridayThursday = "2026-04-02T00:00:00.000Z";
  const goodFridayRelease = "2026-04-02T21:00:00.000Z";
  assert.equal(dtccTreasuryFailsExpiresAt(goodFridayThursday, goodFridayRelease), "2026-04-07T14:30:00.000Z");
  const goodFridayComponent = dtccComponent({
    observed_at: goodFridayThursday,
    checked_at: goodFridayRelease,
    released_at: goodFridayRelease,
    expires_at: expiresAt(goodFridayThursday, "Daily"),
  });
  assert.equal(evaluateFundingComponentStatus(goodFridayComponent, "2026-04-03T20:00:00.000Z"), "VALID");
  assert.equal(evaluateFundingComponentStatus(goodFridayComponent, "2026-04-04T18:00:00.000Z"), "VALID");
  assert.equal(evaluateFundingComponentStatus(goodFridayComponent, "2026-04-06T13:00:00.000Z"), "VALID");
});

test("a Thursday DTCC observation stays valid through Monday morning publication of the subsequent Friday settlement", () => {
  const observedAt = "2026-08-27T00:00:00.000Z";
  const releasedAt = "2026-08-28T01:47:23.000Z";
  const dedicated = dtccTreasuryFailsExpiresAt(observedAt, releasedAt);
  assert.equal(dedicated, "2026-08-31T14:30:00.000Z");
  assert.ok(Date.parse(dedicated) > Date.parse(expiresAt(observedAt, "Daily")));

  const component = dtccComponent({
    observed_at: observedAt,
    checked_at: releasedAt,
    released_at: releasedAt,
    expires_at: expiresAt(observedAt, "Daily"),
  });
  assert.equal(evaluateFundingComponentStatus(component, "2026-08-29T16:00:00.000Z"), "VALID");
  assert.equal(evaluateFundingComponentStatus(component, "2026-08-31T13:00:00.000Z"), "VALID");
  assert.equal(evaluateFundingComponentStatus(component, "2026-08-31T14:30:00.000Z"), "VALID");
  assert.equal(evaluateFundingComponentStatus(component, "2026-08-31T14:30:00.001Z"), "STALE");
});
