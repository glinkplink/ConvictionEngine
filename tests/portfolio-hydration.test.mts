import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { GET } from "../app/api/portfolio/route.ts";
import { closeSqliteConnection } from "../db/sqlite-connection.ts";
import { resetPortfolioStore, getPortfolioStore } from "../db/portfolio-store.ts";

const originalPersistence = process.env.CE_PERSISTENCE;
const originalDbPath = process.env.CE_DB_PATH;

function withTempDb<T>(run: (dbPath: string) => Promise<T> | T): Promise<T> | T {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ce-portfolio-hydration-"));
  const dbPath = path.join(dir, "test.sqlite");
  process.env.CE_PERSISTENCE = "sqlite";
  process.env.CE_DB_PATH = dbPath;
  resetPortfolioStore();
  closeSqliteConnection();
  return run(dbPath);
}

function cleanupTemp(dbPath: string) {
  closeSqliteConnection();
  resetPortfolioStore();
  fs.rmSync(path.dirname(dbPath), { recursive: true, force: true });
  if (originalPersistence === undefined) delete process.env.CE_PERSISTENCE;
  else process.env.CE_PERSISTENCE = originalPersistence;
  if (originalDbPath === undefined) delete process.env.CE_DB_PATH;
  else process.env.CE_DB_PATH = originalDbPath;
}

test("portfolio GET returns 200 empty state on sqlite without importing", async () => {
  await withTempDb(async (dbPath) => {
    try {
      const response = await GET();
      assert.equal(response.status, 200);
      const body = await response.json() as { positions: unknown[]; lastImport: unknown };
      assert.deepEqual(body.positions, []);
      assert.equal(body.lastImport, null);
      assert.equal(getPortfolioStore().readState().positions.length, 0);
    } finally {
      cleanupTemp(dbPath);
    }
  });
});

test("portfolio GET returns 503 when persistence is not sqlite", async () => {
  const previous = process.env.CE_PERSISTENCE;
  process.env.CE_PERSISTENCE = "d1";
  try {
    const response = await GET();
    assert.equal(response.status, 503);
  } finally {
    if (previous === undefined) delete process.env.CE_PERSISTENCE;
    else process.env.CE_PERSISTENCE = previous;
  }
});
