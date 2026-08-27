import assert from "node:assert/strict";
import test from "node:test";
import {
  fetchRecentRepoOperations,
  isNyFedSrfOperation,
  recentSrfStress,
  type NyFedRepoOperation,
} from "../collectors/nyfed.ts";

function liveOperation(overrides: Partial<NyFedRepoOperation> & Pick<NyFedRepoOperation, "operationDate">): NyFedRepoOperation {
  return {
    operationType: "Repo",
    operationMethod: "Full Allotment",
    totalAmountBillions: 1,
    sourceUrl: "https://markets.newyorkfed.org/api/rp/all/all/results/lastTwoWeeks.json",
    ...overrides,
  };
}

test("live Repo + Full Allotment with accepted >= $5B is SRF stress", () => {
  const operations = [
    liveOperation({ operationDate: "2026-08-27", totalAmountBillions: 6 }),
  ];
  assert.equal(isNyFedSrfOperation(operations[0]!), true);
  const stress = recentSrfStress(operations);
  assert.equal(stress.observed, true);
  assert.equal(stress.latest?.totalAmountBillions, 6);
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
      operations: [
        {
          operationDate: "2026-08-20",
          operationType: "Repo",
          operationMethod: "Full Allotment",
          totalAmtAccepted: 0,
          totalAmtSubmitted: 8_000_000_000,
        },
      ],
    },
  }), { status: 200 });

  try {
    const operations = await fetchRecentRepoOperations();
    assert.equal(operations.length, 1);
    assert.equal(operations[0]?.totalAmountBillions, 0);
    assert.equal(isNyFedSrfOperation(operations[0]!), true);
    assert.equal(recentSrfStress(operations).observed, false);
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
        },
        {
          operationDate: "2026-08-18",
          operationType: "Standing Repo Facility",
          operationMethod: "",
          totalAmtAccepted: 6_000_000_000,
        },
      ],
    },
  }), { status: 200 });

  try {
    const operations = await fetchRecentRepoOperations();
    assert.equal(operations.length, 1);
    assert.equal(operations[0]?.operationDate, "2026-08-18");
    assert.equal(operations[0]?.totalAmountBillions, 6);
    assert.equal(recentSrfStress(operations).observed, true);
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
        },
        {
          operationDate: "2026-08-19",
          operationType: "Reverse Repo",
          operationMethod: "Fixed Rate",
          totalAmtAccepted: 50_000_000_000,
        },
      ],
    },
  }), { status: 200 });

  try {
    const operations = await fetchRecentRepoOperations();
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
        { operationDate: "2026-08-27", operationType: "Repo", operationMethod: "Full Allotment" },
        {
          operationDate: "2026-08-19",
          operationType: "Repo",
          operationMethod: "Full Allotment",
          totalAmtAccepted: 1_000_000_000,
        },
      ],
    },
  }), { status: 200 });

  try {
    const operations = await fetchRecentRepoOperations();
    assert.equal(operations.length, 1);
    assert.equal(operations[0]?.operationDate, "2026-08-19");
  } finally {
    globalThis.fetch = originalFetch;
  }
});
