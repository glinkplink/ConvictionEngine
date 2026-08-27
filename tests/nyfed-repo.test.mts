import assert from "node:assert/strict";
import test from "node:test";
import {
  fetchRecentRepoOperations,
  formatSrfStressDetail,
  isNyFedSrfOperation,
  parseNyFedLastUpdated,
  recentSrfStress,
  type NyFedRepoOperation,
} from "../collectors/nyfed.ts";
import { evaluateFundingGate } from "../engine/fast-funding.ts";
import { latestKnowableSrfBusinessSessionDate } from "../engine/evidence.ts";

function liveOperation(overrides: Partial<NyFedRepoOperation> & Pick<NyFedRepoOperation, "operationDate">): NyFedRepoOperation {
  return {
    operationType: "Repo",
    operationMethod: "Full Allotment",
    totalAmountBillions: 1,
    releasedAt: null,
    sourceUrl: "https://markets.newyorkfed.org/api/rp/all/all/results/lastTwoWeeks.json",
    ...overrides,
  };
}

function atEtSummer(date: string, hourEt: number, minuteEt = 0) {
  const utcHour = hourEt + 4;
  return `${date}T${String(utcHour).padStart(2, "0")}:${String(minuteEt).padStart(2, "0")}:00.000Z`;
}

test("parseNyFedLastUpdated interprets NY Fed timestamps in America/New_York", () => {
  assert.equal(parseNyFedLastUpdated("2026-08-27 08:30:31"), "2026-08-27T12:30:31.000Z");
});

test("same-day SRF results are retained when checked after lastUpdated", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({
    repo: {
      operations: [{
        operationDate: "2026-08-27",
        operationType: "Repo",
        operationMethod: "Full Allotment",
        totalAmtAccepted: 6_500_000_000,
        lastUpdated: "2026-08-27 08:30:31",
      }],
    },
  }), { status: 200 });

  try {
    const operations = await fetchRecentRepoOperations(atEtSummer("2026-08-27", 16));
    assert.equal(operations.length, 1);
    assert.equal(operations[0]?.operationDate, "2026-08-27");
    assert.equal(operations[0]?.releasedAt, "2026-08-27T12:30:31.000Z");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("future lastUpdated results are dropped even on the same operation date", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({
    repo: {
      operations: [{
        operationDate: "2026-08-27",
        operationType: "Repo",
        operationMethod: "Full Allotment",
        totalAmtAccepted: 6_500_000_000,
        lastUpdated: "2026-08-27 16:00:00",
      }],
    },
  }), { status: 200 });

  try {
    const operations = await fetchRecentRepoOperations("2026-08-27T14:00:00.000Z");
    assert.equal(operations.length, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("future operation dates are rejected when release metadata is missing", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({
    repo: {
      operations: [{
        operationDate: "2026-08-28",
        operationType: "Repo",
        operationMethod: "Full Allotment",
        totalAmtAccepted: 6_000_000_000,
      }],
    },
  }), { status: 200 });

  try {
    const operations = await fetchRecentRepoOperations(atEtSummer("2026-08-27", 16));
    assert.equal(operations.length, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("same Eastern operation date is retained after UTC midnight on the prior ET day", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({
    repo: {
      operations: [{
        operationDate: "2026-08-27",
        operationType: "Repo",
        operationMethod: "Full Allotment",
        totalAmtAccepted: 6_000_000_000,
        lastUpdated: "2026-08-27 20:30:00",
      }],
    },
  }), { status: 200 });

  try {
    const operations = await fetchRecentRepoOperations("2026-08-28T00:30:00.000Z");
    assert.equal(operations.length, 1);
    assert.equal(operations[0]?.operationDate, "2026-08-27");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Good Friday April 3 2026 is not a knowable Desk SRF session day", () => {
  assert.equal(latestKnowableSrfBusinessSessionDate(atEtSummer("2026-04-03", 10)), "2026-04-02");
});

test("weekend after Good Friday April 3 uses April 2 Desk session when no April 3 row exists", () => {
  const operations = [liveOperation({ operationDate: "2026-04-02", totalAmountBillions: 6 })];
  const stress = recentSrfStress(operations, atEtSummer("2026-04-04", 10));
  assert.equal(stress.asOfDate, "2026-04-02");
  assert.equal(stress.coverage, "complete");
  assert.equal(stress.observed, true);
});

test("early Monday after Good Friday April 3 uses April 2 Desk session", () => {
  const operations = [liveOperation({ operationDate: "2026-04-02", totalAmountBillions: 6 })];
  const stress = recentSrfStress(operations, atEtSummer("2026-04-06", 7));
  assert.equal(stress.asOfDate, "2026-04-02");
  assert.equal(stress.coverage, "complete");
});

test("observed Independence Day Friday July 3 2026 is not a knowable Desk SRF session day", () => {
  assert.equal(latestKnowableSrfBusinessSessionDate(atEtSummer("2026-07-03", 10)), "2026-07-02");
  const operations = [liveOperation({ operationDate: "2026-07-02", totalAmountBillions: 6 })];
  const stress = recentSrfStress(operations, atEtSummer("2026-07-03", 10));
  assert.equal(stress.asOfDate, "2026-07-02");
  assert.equal(stress.coverage, "complete");
});

test("Columbus Day October 12 2026 is not a knowable Desk SRF session day", () => {
  assert.equal(latestKnowableSrfBusinessSessionDate(atEtSummer("2026-10-12", 10)), "2026-10-09");
});

test("Veterans Day November 11 2026 is not a knowable Desk SRF session day", () => {
  assert.equal(latestKnowableSrfBusinessSessionDate(atEtSummer("2026-11-11", 10)), "2026-11-10");
});

test("Monday 10:00 ET after published >=$5B SRF activates on Monday as-of", () => {
  const operations = [liveOperation({ operationDate: "2026-08-24", totalAmountBillions: 6 })];
  const stress = recentSrfStress(operations, atEtSummer("2026-08-24", 10));
  assert.equal(stress.asOfDate, "2026-08-24");
  assert.equal(stress.coverage, "complete");
  assert.equal(stress.observed, true);
});

test("Tuesday 10:00 ET after explicit $0 as-of row turns facility off despite prior $6B", () => {
  const operations = [
    liveOperation({ operationDate: "2026-08-24", totalAmountBillions: 6 }),
    liveOperation({ operationDate: "2026-08-25", totalAmountBillions: 0 }),
  ];
  const stress = recentSrfStress(operations, atEtSummer("2026-08-25", 10));
  assert.equal(stress.asOfDate, "2026-08-25");
  assert.equal(stress.coverage, "complete");
  assert.equal(stress.observed, false);
});

test("absent as-of row after 16:00 ET is incomplete, not observed false", () => {
  const operations = [liveOperation({ operationDate: "2026-08-24", totalAmountBillions: 6 })];
  const stress = recentSrfStress(operations, atEtSummer("2026-08-25", 17));
  assert.equal(stress.asOfDate, "2026-08-25");
  assert.equal(stress.coverage, "incomplete");
  assert.equal(stress.observed, null);
  assert.match(formatSrfStressDetail(stress), /incomplete/i);
});

test("older SRF usage is not sticky when later as-of date has no published row", () => {
  const operations = [liveOperation({ operationDate: "2026-08-13", totalAmountBillions: 6 })];
  const later = recentSrfStress(operations, atEtSummer("2026-08-27", 10));
  assert.equal(later.coverage, "incomplete");
  assert.equal(later.observed, null);
  assert.equal(recentSrfStress(operations, atEtSummer("2026-08-13", 10)).observed, true);
});

test("one day with $6B total accepted SRF usage activates the facility fact", () => {
  const operations = [liveOperation({ operationDate: "2026-08-27", totalAmountBillions: 6 })];
  const stress = recentSrfStress(operations, atEtSummer("2026-08-27", 10));
  assert.equal(stress.observed, true);
  assert.equal(stress.sessionAggregate?.totalAmountBillions, 6);
  assert.match(formatSrfStressDetail(stress), /SRF 6\.0B accepted on 2026-08-27/);
});

test("two same-day SRF ops of $3B each aggregate to $6B and activate the fact", () => {
  const operations = [
    liveOperation({ operationDate: "2026-08-27", totalAmountBillions: 3 }),
    liveOperation({ operationDate: "2026-08-27", totalAmountBillions: 3 }),
  ];
  const stress = recentSrfStress(operations, atEtSummer("2026-08-27", 10));
  assert.equal(stress.observed, true);
  assert.equal(stress.sessionAggregate?.totalAmountBillions, 6);
});

test("a single $3B accepted operation does not activate the facility fact", () => {
  const operations = [liveOperation({ operationDate: "2026-08-27", totalAmountBillions: 3 })];
  const stress = recentSrfStress(operations, atEtSummer("2026-08-27", 10));
  assert.equal(stress.observed, false);
  assert.equal(stress.sessionAggregate?.totalAmountBillions, 3);
});

test("Reverse Repo never counts toward SRF stress", () => {
  const operations = [
    liveOperation({
      operationDate: "2026-08-27",
      operationType: "Reverse Repo",
      operationMethod: "Fixed Rate",
      totalAmountBillions: 20,
    }),
  ];
  assert.equal(isNyFedSrfOperation(operations[0]!), false);
  const stress = recentSrfStress(operations, atEtSummer("2026-08-27", 10));
  assert.equal(stress.coverage, "incomplete");
  assert.equal(stress.observed, null);
});

test("zero accepted with positive submitted is amount zero and not SRF usage", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({
    repo: {
      operations: [{
        operationDate: "2026-08-20",
        operationType: "Repo",
        operationMethod: "Full Allotment",
        totalAmtAccepted: 0,
        totalAmtSubmitted: 8_000_000_000,
        lastUpdated: "2026-08-20 08:30:31",
      }],
    },
  }), { status: 200 });

  try {
    const operations = await fetchRecentRepoOperations(atEtSummer("2026-08-20", 10));
    assert.equal(operations.length, 1);
    assert.equal(operations[0]?.totalAmountBillions, 0);
    assert.equal(recentSrfStress(operations, atEtSummer("2026-08-20", 10)).observed, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("submitted-only operations are dropped and never count as SRF usage", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({
    repo: {
      operations: [
        {
          operationDate: "2026-08-19",
          operationType: "Repo",
          operationMethod: "Full Allotment",
          totalAmtSubmitted: 1_000_000_000,
          lastUpdated: "2026-08-19 08:30:31",
        },
        {
          operationDate: "2026-08-18",
          operationType: "Standing Repo Facility",
          operationMethod: "",
          totalAmtAccepted: 6_000_000_000,
          lastUpdated: "2026-08-18 08:30:31",
        },
      ],
    },
  }), { status: 200 });

  try {
    const operations = await fetchRecentRepoOperations(atEtSummer("2026-08-19", 10));
    assert.equal(operations.length, 1);
    const stress = recentSrfStress(operations, atEtSummer("2026-08-18", 10));
    assert.equal(stress.observed, true);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("NY Fed repo parser retains accepted amounts and operationMethod from the live API shape", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({
    repo: {
      operations: [
        {
          operationDate: "2026-08-20",
          operationType: "Repo",
          operationMethod: "Full Allotment",
          totalAmtAccepted: 1_000_000,
          lastUpdated: "2026-08-20 08:30:31",
        },
        {
          operationDate: "2026-08-19",
          operationType: "Reverse Repo",
          operationMethod: "Fixed Rate",
          totalAmtAccepted: 50_000_000_000,
          lastUpdated: "2026-08-19 08:30:31",
        },
      ],
    },
  }), { status: 200 });

  try {
    const operations = await fetchRecentRepoOperations(atEtSummer("2026-08-20", 10));
    assert.equal(recentSrfStress(operations, atEtSummer("2026-08-20", 10)).observed, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Signal 3 escalation uses evaluateFundingGate persistence, not prior-day SRF usage", () => {
  const operations = [liveOperation({ operationDate: "2026-01-06", totalAmountBillions: 6 })];
  const stress = recentSrfStress(operations, "2026-01-06T22:00:00.000Z");
  assert.equal(stress.observed, true);

  const rows = Array.from({ length: 5 }, (_, index) => ({
    date: new Date(Date.UTC(2026, 0, 2 + index)).toISOString().slice(0, 10),
    sofr: 3.90,
    tgcr: 3.88,
    iorb: 3.65,
    sofr25: 3.38,
    sofr99: 4.00,
  }));
  const map = (key: "sofr" | "tgcr" | "iorb" | "sofr25" | "sofr99") => rows.map((row) => ({ date: row.date, value: row[key] }));
  const evaluation = evaluateFundingGate({
    sofr: map("sofr"),
    tgcr: map("tgcr"),
    sofr25: map("sofr25"),
    sofr99: map("sofr99"),
    iorb: map("iorb"),
    observedAt: "2026-01-06T20:00:00.000Z",
    checkedAt: "2026-01-07T12:00:00.000Z",
    cadence: "Daily",
    srfStress: stress.observed!,
    srfDetail: formatSrfStressDetail(stress),
  });

  assert.equal(evaluation.facts.find((fact) => fact.id === "srf_facility")?.active, true);
  assert.equal(evaluation.yellow, true);
  assert.equal(evaluation.red, true);
});
