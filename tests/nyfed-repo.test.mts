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
    const operations = await fetchRecentRepoOperations("2026-08-27T20:00:00.000Z");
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

test("one-day >= $5B SRF is ingested with unresolved calendar-vs-nonroutine", () => {
  const operations = [
    liveOperation({ operationDate: "2026-08-27", totalAmountBillions: 6.5 }),
  ];
  assert.equal(isNyFedSrfOperation(operations[0]!), true);
  const stress = recentSrfStress(operations);
  assert.equal(stress.qualifying.length, 1);
  assert.equal(stress.observed, false);
  assert.equal(stress.unresolvedCalendar, true);
  assert.equal(stress.persistedBusinessSessions, 1);
  assert.match(formatSrfStressDetail(stress), /unresolved calendar technical vs nonroutine/i);
});

test("two consecutive US business sessions >= $5B vote SRF stress", () => {
  const operations = [
    liveOperation({ operationDate: "2026-08-26", totalAmountBillions: 6 }),
    liveOperation({ operationDate: "2026-08-27", totalAmountBillions: 6.5 }),
  ];
  const stress = recentSrfStress(operations);
  assert.equal(stress.observed, true);
  assert.equal(stress.unresolvedCalendar, false);
  assert.equal(stress.persistedBusinessSessions, 2);
});

test("Friday and Monday US business sessions are consecutive for SRF persistence", () => {
  const operations = [
    liveOperation({ operationDate: "2026-08-21", totalAmountBillions: 6 }),
    liveOperation({ operationDate: "2026-08-24", totalAmountBillions: 6.5 }),
  ];
  const stress = recentSrfStress(operations);
  assert.equal(stress.observed, true);
  assert.equal(stress.persistedBusinessSessions, 2);
});

test("gap-day SRF prints remain ingested but do not persist across missing business sessions", () => {
  const operations = [
    liveOperation({ operationDate: "2026-08-25", totalAmountBillions: 6 }),
    liveOperation({ operationDate: "2026-08-27", totalAmountBillions: 6.5 }),
  ];
  const stress = recentSrfStress(operations);
  assert.equal(stress.qualifying.length, 2);
  assert.equal(stress.observed, false);
  assert.equal(stress.unresolvedCalendar, true);
  assert.equal(stress.persistedBusinessSessions, 1);
});

test("Reverse Repo + Fixed Rate with large accepted is not SRF", () => {
  const operations = [
    liveOperation({
      operationDate: "2026-08-27",
      operationType: "Reverse Repo",
      operationMethod: "Fixed Rate",
      totalAmountBillions: 20,
    }),
  ];
  assert.equal(isNyFedSrfOperation(operations[0]!), false);
  assert.equal(recentSrfStress(operations).observed, false);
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
    const operations = await fetchRecentRepoOperations("2026-08-20T20:00:00.000Z");
    assert.equal(operations.length, 1);
    assert.equal(operations[0]?.totalAmountBillions, 0);
    assert.equal(isNyFedSrfOperation(operations[0]!), true);
    assert.equal(recentSrfStress(operations).observed, false);
    assert.equal(recentSrfStress(operations).unresolvedCalendar, false);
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
    const operations = await fetchRecentRepoOperations("2026-08-19T20:00:00.000Z");
    assert.equal(operations.length, 1);
    assert.equal(operations[0]?.operationDate, "2026-08-18");
    assert.equal(operations[0]?.totalAmountBillions, 6);
    const stress = recentSrfStress(operations);
    assert.equal(stress.observed, false);
    assert.equal(stress.unresolvedCalendar, true);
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
    const operations = await fetchRecentRepoOperations("2026-08-20T20:00:00.000Z");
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
    assert.equal(recentSrfStress(operations).observed, false);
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
    const operations = await fetchRecentRepoOperations("2026-08-27T20:00:00.000Z");
    assert.equal(operations.length, 1);
    assert.equal(operations[0]?.operationDate, "2026-08-19");
    assert.equal(operations[0]?.totalAmountBillions, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
