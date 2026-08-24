import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { readFileSync } from "node:fs";
import test from "node:test";
import type { HyperliquidAccountSnapshot } from "../data/hyperliquid.ts";
import { GET, PATCH } from "../app/api/hyperliquid/route.ts";
import { recordHyperliquidJournalIfEnabled } from "../lib/hyperliquid-journal.ts";
import { closeSqliteConnection } from "../db/sqlite-connection.ts";
import { resetAppStateStore, getAppStateStore } from "../db/app-state-store.ts";
import { resetTradeReviewStore } from "../db/trade-review-store.ts";

const masterAddress = "0x1111111111111111111111111111111111111111";

const liveSnapshot: HyperliquidAccountSnapshot = {
  version: "hyperliquid-account-snapshot/1",
  source: "HYPERLIQUID",
  masterAddress,
  refreshedAt: "2026-08-22T12:00:00.000Z",
  accounts: [],
  dexes: [],
  accountStates: [],
  positions: [],
  histories: {},
  overview: { accountValue: 1000, usdcBalance: 1000, availableBalance: 900, availableBalanceSource: "clearinghouseState.withdrawable", abstractionMode: "disabled", totalNotional: 0, totalMarginUsed: 0, maintenanceMarginUsed: 0, withdrawable: 900, unrealizedPnl: 0, openPositions: 0 },
  diagnostics: { dexesChecked: ["standard"], skippedRequests: [] },
};

const originalPersistence = process.env.CE_PERSISTENCE;
const originalDbPath = process.env.CE_DB_PATH;
const originalHlAddress = process.env.HL_MASTER_ADDRESS;

function withTempDb<T>(run: (dbPath: string) => Promise<T> | T): Promise<T> | T {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ce-hl-api-"));
  const dbPath = path.join(dir, "test.sqlite");
  process.env.CE_PERSISTENCE = "sqlite";
  process.env.CE_DB_PATH = dbPath;
  delete process.env.HL_MASTER_ADDRESS;
  delete process.env.HYPERLIQUID_MASTER_ADDRESS;
  delete process.env.HYPERLIQUID_WALLET_ADDRESS;
  resetAppStateStore();
  resetTradeReviewStore();
  closeSqliteConnection();
  return run(dbPath);
}

function cleanupTemp(dbPath: string) {
  closeSqliteConnection();
  resetAppStateStore();
  resetTradeReviewStore();
  fs.rmSync(path.dirname(dbPath), { recursive: true, force: true });
  if (originalPersistence === undefined) delete process.env.CE_PERSISTENCE;
  else process.env.CE_PERSISTENCE = originalPersistence;
  if (originalDbPath === undefined) delete process.env.CE_DB_PATH;
  else process.env.CE_DB_PATH = originalDbPath;
  if (originalHlAddress === undefined) delete process.env.HL_MASTER_ADDRESS;
  else process.env.HL_MASTER_ADDRESS = originalHlAddress;
}

test("GET /api/hyperliquid returns unconfigured without touching journal storage", async () => {
  await withTempDb(async (dbPath) => {
    try {
      const response = await GET();
      assert.equal(response.status, 200);
      const body = await response.json() as { configured: boolean };
      assert.equal(body.configured, false);
    } finally {
      cleanupTemp(dbPath);
    }
  });
});

test("recordHyperliquidJournalIfEnabled skips journal writes unless enabled", async () => {
  await withTempDb(async (dbPath) => {
    try {
      const skipped = await recordHyperliquidJournalIfEnabled(liveSnapshot, false);
      assert.equal(skipped, null);

      const written = await recordHyperliquidJournalIfEnabled(liveSnapshot, true);
      assert.deepEqual(written, { inserted: 0, suppressed: 0 });
    } finally {
      cleanupTemp(dbPath);
    }
  });
});

test("hyperliquid route wires GET without journal and POST with journal", () => {
  const source = readFileSync(new URL("../app/api/hyperliquid/route.ts", import.meta.url), "utf8");
  assert.match(source, /export async function GET\(\)[\s\S]*await load\(\)/);
  assert.match(source, /export async function POST\(\)[\s\S]*recordJournal:\s*true/);
});

test("PATCH /api/hyperliquid saves the public wallet address", async () => {
  await withTempDb(async (dbPath) => {
    try {
      const response = await PATCH(new Request("http://localhost/api/hyperliquid", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ masterAddress }),
      }));
      assert.equal(response.status, 200);
      const body = await response.json() as { masterAddress: string; configured: boolean };
      assert.equal(body.configured, true);
      assert.equal(body.masterAddress, masterAddress);
      const stored = await (await getAppStateStore()).readHyperliquidState();
      assert.equal(stored.masterAddress, masterAddress);
    } finally {
      cleanupTemp(dbPath);
    }
  });
});
