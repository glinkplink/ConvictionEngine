import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { GET, POST } from "../app/api/snapshots/route.ts";
import { formatSrfStressDetail, isNyFedSrfOperation, recentSrfStress } from "../collectors/nyfed.ts";
import { resetAppStateStore } from "../db/app-state-store.ts";
import { closeSqliteConnection } from "../db/sqlite-connection.ts";
import { resetSnapshotStore } from "../db/snapshots-store.ts";
import type { FundingRepoOperation } from "../engine/funding-components.ts";
import { installMacroP4MockFetch } from "./helpers/macro-p4-mock-fetch.ts";

const originalPersistence = process.env.CE_PERSISTENCE;
const originalDbPath = process.env.CE_DB_PATH;

function withTempDb<T>(run: (dbPath: string) => Promise<T> | T): Promise<T> | T {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ce-macro-p4-"));
  const dbPath = path.join(dir, "test.sqlite");
  process.env.CE_PERSISTENCE = "sqlite";
  process.env.CE_DB_PATH = dbPath;
  resetSnapshotStore();
  resetAppStateStore();
  closeSqliteConnection();
  return run(dbPath);
}

function cleanupTempDb(dbPath: string) {
  closeSqliteConnection();
  resetSnapshotStore();
  resetAppStateStore();
  fs.rmSync(path.dirname(dbPath), { recursive: true, force: true });
  if (originalPersistence === undefined) delete process.env.CE_PERSISTENCE;
  else process.env.CE_PERSISTENCE = originalPersistence;
  if (originalDbPath === undefined) delete process.env.CE_DB_PATH;
  else process.env.CE_DB_PATH = originalDbPath;
}

test("P4-1 POST /api/snapshots refresh uses mocked providers with correct freshness labels", async () => {
  const restoreFetch = installMacroP4MockFetch();
  await withTempDb(async (dbPath) => {
    try {
      const seeded = await GET();
      assert.equal(seeded.status, 200);

      const refreshed = await POST();
      assert.equal(refreshed.status, 200);
      const body = await refreshed.json() as {
        latest: {
          snapshot_at: string;
          market: Record<string, { freshness: string }>;
          signals: Array<{ signal_id: number; freshness: string; funding_components?: Array<{ id: string; payload: { kind: string; operations?: FundingRepoOperation[] } }> }>;
          refresh_report?: { attempts: Array<{ collector: string; status: string }> };
        };
      };

      const latest = body.latest;
      const attempts = latest.refresh_report?.attempts ?? [];
      assert.ok(latest.snapshot_at);
      assert.ok(attempts.length);

      const yen = latest.signals.find((signal) => signal.signal_id === 2);
      assert.ok(yen);
      assert.notEqual(yen.freshness, "LIVE");

      const vixAttempt = attempts.find((attempt) => /FRED VIXCLS adapter/i.test(attempt.collector));
      assert.equal(vixAttempt?.status, "SUCCEEDED");
      assert.ok(latest.market.VIX, "FRED VIXCLS success must populate market.VIX");
      assert.notEqual(latest.market.VIX.freshness, "LIVE");
      assert.ok(["CURRENT", "STALE", "UNKNOWN"].includes(latest.market.VIX.freshness));

      for (const key of ["QQQ", "SOXX", "SPY", "RSP"]) {
        const ticker = latest.market[key];
        if (!ticker) continue;
        assert.notEqual(ticker.freshness, "LIVE", `${key} daily bar must not be labeled LIVE`);
        assert.ok(["CURRENT", "STALE", "UNKNOWN"].includes(ticker.freshness));
      }

      const funding = latest.signals.find((signal) => signal.signal_id === 3);
      const facility = funding?.funding_components?.find((component) => component.id === "srf_facility");
      const nyFedAttempt = attempts.find((attempt) => /NY Fed repo/i.test(attempt.collector));
      assert.equal(nyFedAttempt?.status, "SUCCEEDED");
      assert.equal(facility?.payload.kind, "NYFED_REPO");
      const operations = facility?.payload.operations ?? [];
      assert.ok(operations.length > 0);
      for (const operation of operations) {
        if (/reverse repo/i.test(operation.operationType)) {
          assert.equal(isNyFedSrfOperation(operation), false);
        }
      }
      const repoFullAllotment = operations.filter((operation) =>
        /^repo$/i.test(operation.operationType)
        && /full allotment/i.test(operation.operationMethod ?? ""),
      );
      assert.ok(repoFullAllotment.length > 0, "mock NY Fed feed should retain Repo + Full Allotment operations");
      assert.ok(
        repoFullAllotment.some((operation) => isNyFedSrfOperation(operation)),
        "Repo + Full Allotment must be identifiable as SRF",
      );

      const stress = recentSrfStress(operations, "2026-08-26T14:00:00.000Z");
      assert.equal(stress.coverage, "complete");
      assert.equal(stress.observed, true);
      assert.equal(stress.sessionAggregate?.totalAmountBillions, 6);
      assert.match(formatSrfStressDetail(stress), /SRF 6\.0B accepted on 2026-08-26/);
    } finally {
      cleanupTempDb(dbPath);
      restoreFetch();
    }
  });
});
