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

const AFTER_CLOSE_ET = "T20:00:00.000Z";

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

function checkedOn(date: string) {
  return `${date}${AFTER_CLOSE_ET}`;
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
    const operations = await fetchRecentRepoOperations(checkedOn("2026-08-27"));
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
    const operations = await fetchRecentRepoOperations(checkedOn("2026-08-27"));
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

test("stale SRF usage does not persist when the as-of US session has no accepted usage", () => {
  const operations = [
    liveOperation({ operationDate: "2026-08-13", totalAmountBillions: 6 }),
  ];
  assert.equal(recentSrfStress(operations, checkedOn("2026-08-27")).observed, false);
  assert.equal(recentSrfStress(operations, checkedOn("2026-08-13")).observed, true);
});

test("one day with $6B total accepted SRF usage activates the facility fact", () => {
  const operations = [
    liveOperation({ operationDate: "2026-08-27", totalAmountBillions: 6 }),
  ];
  const stress = recentSrfStress(operations, checkedOn("2026-08-27"));
  assert.equal(stress.observed, true);
  assert.equal(stress.latest.totalAmountBillions, 6);
  assert.match(formatSrfStressDetail(stress), /SRF 6\.0B accepted on 2026-08-27/);
});

test("two same-day SRF ops of $3B each aggregate to $6B and activate the fact", () => {
  const operations = [
    liveOperation({ operationDate: "2026-08-27", totalAmountBillions: 3 }),
    liveOperation({ operationDate: "2026-08-27", totalAmountBillions: 3 }),
  ];
  const stress = recentSrfStress(operations, checkedOn("2026-08-27"));
  assert.equal(stress.observed, true);
  assert.equal(stress.latest.totalAmountBillions, 6);
  assert.match(formatSrfStressDetail(stress), /SRF 6\.0B accepted on 2026-08-27/);
});

test("a single $3B accepted operation does not activate the facility fact", () => {
  const operations = [
    liveOperation({ operationDate: "2026-08-27", totalAmountBillions: 3 }),
  ];
  const stress = recentSrfStress(operations, checkedOn("2026-08-27"));
  assert.equal(stress.observed, false);
  assert.equal(stress.latest.totalAmountBillions, 3);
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
  assert.equal(recentSrfStress(operations, checkedOn("2026-08-27")).observed, false);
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
    const operations = await fetchRecentRepoOperations(checkedOn("2026-08-20"));
    assert.equal(operations.length, 1);
    assert.equal(operations[0]?.totalAmountBillions, 0);
    assert.equal(isNyFedSrfOperation(operations[0]!), true);
    assert.equal(recentSrfStress(operations, checkedOn("2026-08-20")).observed, false);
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
    const operations = await fetchRecentRepoOperations(checkedOn("2026-08-19"));
    assert.equal(operations.length, 1);
    assert.equal(operations[0]?.operationDate, "2026-08-18");
    assert.equal(operations[0]?.totalAmountBillions, 6);
    const stress = recentSrfStress(operations, checkedOn("2026-08-18"));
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
    const operations = await fetchRecentRepoOperations(checkedOn("2026-08-20"));
    assert.equal(operations.length, 2);
    assert.deepEqual(
      operations.map((operation) => [
        operation.operationDate,
        operation.operationType,
        operation.operationMethod,
        operation.totalAmountBillions,
      ]),
      [
        ["2026-08-20", "Repo", "Full Allotment", 0.001],
        ["2026-08-19", "Reverse Repo", "Fixed Rate", 50],
      ],
    );
    assert.equal(recentSrfStress(operations, checkedOn("2026-08-20")).observed, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("NY Fed repo parser drops operations without a usable accepted amount", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({
    repo: {
      operations: [
        {
          operationDate: "2026-08-27",
          operationType: "Repo",
          operationMethod: "Full Allotment",
          lastUpdated: "2026-08-27 08:30:31",
        },
        {
          operationDate: "2026-08-19",
          operationType: "Repo",
          operationMethod: "Full Allotment",
          totalAmtAccepted: 1_000_000_000,
          lastUpdated: "2026-08-19 08:30:31",
        },
      ],
    },
  }), { status: 200 });

  try {
    const operations = await fetchRecentRepoOperations(checkedOn("2026-08-27"));
    assert.equal(operations.length, 1);
    assert.equal(operations[0]?.operationDate, "2026-08-19");
    assert.equal(operations[0]?.totalAmountBillions, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Signal 3 escalation uses evaluateFundingGate persistence, not prior-day SRF usage", () => {
  const operations = [
    liveOperation({ operationDate: "2026-01-06", totalAmountBillions: 6 }),
  ];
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
    srfStress: stress.observed,
    srfDetail: formatSrfStressDetail(stress),
  });

  assert.equal(evaluation.facts.find((fact) => fact.id === "srf_facility")?.active, true);
  assert.equal(evaluation.facts.find((fact) => fact.id === "rate_spread")?.active, true);
  assert.equal(evaluation.persistenceDays >= 3, true);
  assert.equal(evaluation.yellow, true);
  assert.equal(evaluation.red, true);
});
