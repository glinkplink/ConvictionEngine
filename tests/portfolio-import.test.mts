import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { closeSqliteConnection } from "../db/sqlite-connection.ts";
import { resetPortfolioStore, getPortfolioStore } from "../db/portfolio-store.ts";
import { parseSchwabAccountSummaryText } from "../importers/schwab/parse-layout-text.ts";
import { decodeSchwabOptionSymbol, formatOptionInstrument } from "../importers/schwab/option-symbol.ts";
import { positionId, reconcilePositions } from "../importers/schwab/reconcile.ts";

const sanitizedFixturePath = fileURLToPath(new URL("./fixtures/schwab-account-summary-sanitized.layout.txt", import.meta.url));
const sanitizedFixtureText = fs.readFileSync(sanitizedFixturePath, "utf8");
const sanitizedParsed = parseSchwabAccountSummaryText(sanitizedFixtureText);

const originalPersistence = process.env.CE_PERSISTENCE;
const originalDbPath = process.env.CE_DB_PATH;
const originalImportsPath = process.env.CE_IMPORTS_PATH;

function withTempDb<T>(run: (dbPath: string) => Promise<T> | T): Promise<T> | T {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ce-portfolio-"));
  const dbPath = path.join(dir, "test.sqlite");
  process.env.CE_PERSISTENCE = "sqlite";
  process.env.CE_DB_PATH = dbPath;
  process.env.CE_IMPORTS_PATH = path.join(dir, "imports");
  fs.mkdirSync(process.env.CE_IMPORTS_PATH!, { recursive: true });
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
  if (originalImportsPath === undefined) delete process.env.CE_IMPORTS_PATH;
  else process.env.CE_IMPORTS_PATH = originalImportsPath;
}

test("parses sanitized Schwab layout fixture", () => {
  assert.equal(sanitizedParsed.holdings.length, 3);
  const equity = sanitizedParsed.holdings.find((holding) => holding.assetKey === "EXAM");
  assert.ok(equity);
  assert.equal(equity?.quantity, 10);
  assert.equal(equity?.marketValue, 1000);
  const option = sanitizedParsed.holdings.find((holding) => holding.assetKey === "DEMO");
  assert.ok(option);
  assert.match(option?.displayInstrument ?? "", /DEMO Jan 2027 \$20 Call · 2 contracts/);
  const swvxx = sanitizedParsed.holdings.find((holding) => holding.assetKey === "SWVXX");
  assert.equal(swvxx?.marketValue, 100);
});

test("sanitized Schwab fixture omits brokerage NAV but holdings total drives allocation", () => {
  assert.equal(sanitizedParsed.accountNav, null);
  const holdingsTotal = sanitizedParsed.holdings.reduce((sum, holding) => sum + holding.marketValue, 0);
  assert.equal(holdingsTotal, 1300);
  const equity = sanitizedParsed.holdings.find((holding) => holding.assetKey === "EXAM");
  assert.ok(equity);
  assert.equal(equity?.holdingsPct, 50);
  const equityAllocationPct = (equity!.marketValue / holdingsTotal) * 100;
  assert.ok(equityAllocationPct > 76.8 && equityAllocationPct < 77.0);
});

test("decodes Schwab option symbols", () => {
  const decoded = decodeSchwabOptionSymbol("MOS 01/21/2028 50.00 CMOS");
  assert.ok(decoded);
  assert.equal(decoded?.underlying, "MOS");
  assert.equal(decoded?.strike, 50);
  assert.equal(decoded?.optionType, "call");
  assert.equal(
    formatOptionInstrument("SOFI", "2028-01-21", 25, "call", 2),
    "SOFI Jan 2028 $25 Call · 2 contracts",
  );
});

test("portfolio import persists holdings and survives reopen", async () => {
  await withTempDb(async (dbPath) => {
    try {
      const store = getPortfolioStore();
      const first = store.importParsedExport("sanitized.layout.txt", new Date().toISOString(), "hash-1", sanitizedParsed);
      assert.equal(first.ok, true);
      assert.equal(first.import?.positionsImported, 3);

      closeSqliteConnection();
      resetPortfolioStore();
      const reopened = getPortfolioStore();
      assert.equal(reopened.readState().positions.length, 3);

      const duplicate = reopened.importParsedExport("sanitized.layout.txt", new Date().toISOString(), "hash-1", sanitizedParsed);
      assert.equal(duplicate.skipped, true);
    } finally {
      cleanupTemp(dbPath);
    }
  });
});

test("persists account cash and investments from a concentration fixture", async () => {
  const concentrationPath = fileURLToPath(new URL("./fixtures/schwab-ira-concentration.layout.txt", import.meta.url));
  const concentrationParsed = parseSchwabAccountSummaryText(fs.readFileSync(concentrationPath, "utf8"));
  await withTempDb(async (dbPath) => {
    try {
      const store = getPortfolioStore();
      const imported = store.importParsedExport("concentration.layout.txt", new Date().toISOString(), "hash-cash", concentrationParsed);
      assert.equal(imported.ok, true);
      assert.equal(store.readState().accountCashAndInvestments, 350);
      assert.equal(store.readState().portfolioNav, 670);

      closeSqliteConnection();
      resetPortfolioStore();
      const reopened = getPortfolioStore().readState();
      assert.equal(reopened.accountCashAndInvestments, 350);
      assert.equal(reopened.portfolioNav, 670);
    } finally {
      cleanupTemp(dbPath);
    }
  });
});

test("failed import keeps previous portfolio", async () => {
  await withTempDb(async (dbPath) => {
    try {
      const store = getPortfolioStore();
      store.importParsedExport("good.txt", new Date().toISOString(), "hash-good", sanitizedParsed);

      const emptyParsed = { ...sanitizedParsed, holdings: [] };
      const failed = store.importParsedExport("bad.txt", new Date().toISOString(), "hash-bad", emptyParsed);
      assert.equal(failed.ok, false);
      assert.equal(store.readState().positions.length, 3);
    } finally {
      cleanupTemp(dbPath);
    }
  });
});

test("thesis metadata survives portfolio refresh", async () => {
  await withTempDb(async (dbPath) => {
    try {
      const store = getPortfolioStore();
      store.importParsedExport("first.txt", new Date().toISOString(), "hash-a", sanitizedParsed);
      store.updateAssetMetadata("DEMO", { thesis: "Sanitized demo thesis." });

      store.importParsedExport("second.txt", new Date().toISOString(), "hash-b", sanitizedParsed);
      assert.equal(store.readState().assets.DEMO?.thesis, "Sanitized demo thesis.");
    } finally {
      cleanupTemp(dbPath);
    }
  });
});

test("reconciliation reports added changed removed", () => {
  const account = "IRA";
  const previous = [{
    id: positionId(account, "EXAM"),
    quantity: 5,
    marketValue: 500,
    currentPrice: 100,
    label: "EXAM · Shares",
  }];
  const report = reconcilePositions(account, previous, sanitizedParsed.holdings);
  assert.equal(report.changed.length, 1);
  assert.ok(report.added.length >= 1);
});
