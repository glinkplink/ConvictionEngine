import assert from "node:assert/strict";
import test from "node:test";
import { fetchRecentRepoOperations, recentSrfStress } from "../collectors/nyfed.ts";

test("NY Fed repo parser retains accepted amounts from the live API shape", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({
    repo: {
      operations: [
        {
          operationDate: "2026-08-20",
          operationType: "Standing Repo Facility",
          totalAmtAccepted: 6_500_000_000,
        },
        {
          operationDate: "2026-08-18",
          operationType: "Repo",
          totalAmt: 2_000_000_000,
        },
      ],
    },
  }), { status: 200 });

  try {
    const operations = await fetchRecentRepoOperations();
    assert.equal(operations.length, 2);
    assert.deepEqual(
      operations.map((operation) => [operation.operationDate, operation.totalAmountBillions]),
      [
        ["2026-08-20", 6.5],
        ["2026-08-18", 2],
      ],
    );
    const stress = recentSrfStress(operations);
    assert.equal(stress.observed, true);
    assert.equal(stress.latest?.totalAmountBillions, 6.5);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("NY Fed repo parser drops submitted-only operations because submitted is not accepted usage", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({
    repo: {
      operations: [
        {
          operationDate: "2026-08-19",
          operationType: "Repo",
          totalAmtSubmitted: 1_000_000_000,
        },
        {
          operationDate: "2026-08-18",
          operationType: "Standing Repo Facility",
          totalAmtSubmitted: 10_000_000_000,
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
    assert.equal(recentSrfStress(operations).latest?.totalAmountBillions, 6);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("NY Fed repo parser drops operations without a usable accepted amount", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({
    repo: {
      operations: [
        { operationDate: "2026-08-27", operationType: "Repo" },
        { operationDate: "2026-08-19", operationType: "Repo", totalAmtAccepted: 1_000_000_000 },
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
