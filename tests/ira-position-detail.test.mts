import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { closeSqliteConnection } from "../db/sqlite-connection.ts";
import { resetPortfolioStore, getPortfolioStore } from "../db/portfolio-store.ts";
import {
  concentrationForPosition,
  computeIraPortfolioMetrics,
  positionAllocationPct,
  resolveUnderlyingTicker,
} from "../lib/ira-portfolio-metrics.ts";
import { buildIraPositionDetail } from "../lib/ira-position-detail.ts";
import { seedSnapshot } from "../data/canonical.ts";
import { computeDte } from "../engine/option-exit-plan.ts";
import type { PortfolioPositionRecord } from "../db/portfolio-store.ts";

function makePosition(partial: Partial<PortfolioPositionRecord> & Pick<PortfolioPositionRecord, "id" | "assetKey" | "instrumentType">): PortfolioPositionRecord {
  return {
    account: "IRA",
    importId: 1,
    brokerageSymbol: partial.brokerageSymbol ?? partial.assetKey,
    description: partial.description ?? "",
    quantity: partial.quantity ?? 10,
    side: "long",
    averageCost: partial.averageCost ?? 1000,
    currentPrice: partial.currentPrice ?? 100,
    marketValue: partial.marketValue ?? 1000,
    unrealizedPnl: partial.unrealizedPnl ?? 0,
    unrealizedPnlPct: partial.unrealizedPnlPct ?? 0,
    holdingsPct: null,
    underlying: partial.underlying ?? partial.assetKey,
    optionType: partial.optionType ?? null,
    strike: partial.strike ?? null,
    expiration: partial.expiration ?? null,
    contracts: partial.contracts ?? null,
    displayInstrument: partial.displayInstrument ?? partial.assetKey,
    sourceUpdatedAt: "2026-08-25T12:00:00.000Z",
    updatedAt: "2026-08-25T12:00:00.000Z",
    ...partial,
  };
}

test("concentration rollup combines shares and options by underlying", () => {
  const positions = [
    makePosition({ id: "eq", assetKey: "USAS", instrumentType: "equity", marketValue: 3000, displayInstrument: "USAS shares" }),
    makePosition({
      id: "opt1",
      assetKey: "USAS",
      instrumentType: "option",
      underlying: "USAS",
      optionType: "call",
      strike: 5,
      expiration: "2028-01-21",
      contracts: 2,
      marketValue: 500,
      displayInstrument: "USAS Jan 2028 $5 Call · 2 contracts",
      brokerageSymbol: "USAS 01/21/2028 5.00 CUSAS",
    }),
    makePosition({
      id: "opt2",
      assetKey: "USAS",
      instrumentType: "option",
      underlying: "USAS",
      optionType: "call",
      strike: 10,
      expiration: "2027-06-15",
      contracts: 1,
      marketValue: 200,
      displayInstrument: "USAS Jun 2027 $10 Call · 1 contract",
      brokerageSymbol: "USAS 06/15/2027 10.00 CUSAS",
    }),
  ];
  const metrics = computeIraPortfolioMetrics({ positions, accountValue: 10000, accountCashAndInvestments: null });
  const row = metrics.concentration.find((entry) => entry.ticker === "USAS");
  assert.ok(row);
  assert.equal(row?.totalValue, 3700);
  assert.equal(row?.instruments.length, 3);
  assert.equal(row?.sharesValue, 3000);
  assert.equal(row?.optionsValue, 700);

  const optionPosition = positions[1];
  const conc = concentrationForPosition(metrics, optionPosition);
  assert.equal(conc?.ticker, "USAS");
  assert.equal(positionAllocationPct(metrics, optionPosition), 5);
});

test("buildIraPositionDetail marks equity without option exit plan", async () => {
  const portfolio = {
    account: "IRA",
    positions: [makePosition({ id: "eq", assetKey: "USAS", instrumentType: "equity" })],
    assets: {},
    positionMeta: {},
    lastImport: null,
    importedSwvxxPct: null,
    portfolioNav: 10000,
    accountCashAndInvestments: null,
    freshness: "CURRENT",
    portfolioUpdatedAt: "2026-08-25T12:00:00.000Z",
    sourceUpdatedAt: "2026-08-25T12:00:00.000Z",
  };
  const position = portfolio.positions[0];
  const detail = await buildIraPositionDetail(portfolio, position, seedSnapshot, {
    symbol: "USAS",
    price: 12,
    observedAt: "2026-08-25T15:00:00.000Z",
    source: "mock",
    status: "CURRENT",
  });
  assert.equal(detail.isOption, false);
  assert.equal(detail.optionExitPlan, null);
  assert.ok(detail.positionPlan);
  assert.equal(resolveUnderlyingTicker(position), "USAS");
});

test("buildIraPositionDetail evaluates option exit plan from concentration + quote", async () => {
  const option = makePosition({
    id: "opt1",
    assetKey: "MOS",
    instrumentType: "option",
    underlying: "MOS",
    optionType: "call",
    strike: 50,
    expiration: "2028-01-21",
    contracts: 6,
    quantity: 6,
    averageCost: 600,
    currentPrice: 1.2,
    marketValue: 720,
    displayInstrument: "MOS Jan 2028 $50 Call · 6 contracts",
    brokerageSymbol: "MOS 01/21/2028 50.00 CMOS",
  });
  const shares = makePosition({
    id: "eq",
    assetKey: "MOS",
    instrumentType: "equity",
    marketValue: 3000,
    displayInstrument: "MOS shares",
  });
  const portfolio = {
    account: "IRA",
    positions: [shares, option],
    assets: {
      MOS: {
        assetKey: "MOS",
        thesis: "Phosphate tightness",
        theme: "Fertilizer",
        themeState: "HEALTHY" as const,
        assetState: "HEALTHY" as const,
        catalystDates: ["2026-09-15"],
        updatedAt: "2026-08-25T12:00:00.000Z",
      },
    },
    positionMeta: {
      opt1: {
        positionId: "opt1",
        positionState: "HEALTHY" as const,
        evidenceFreshness: "FRESH" as const,
        highestConviction: false,
        nextProof: "Quarterly operating proof",
        invalidation: "Supply thesis breaks",
        updatedAt: "2026-08-25T12:00:00.000Z",
      },
    },
    lastImport: null,
    importedSwvxxPct: null,
    portfolioNav: 10000,
    accountCashAndInvestments: null,
    freshness: "CURRENT",
    portfolioUpdatedAt: "2026-08-25T12:00:00.000Z",
    sourceUpdatedAt: "2026-08-25T12:00:00.000Z",
  };
  const staleSnapshot = { ...seedSnapshot, snapshot_at: "2020-01-01T00:00:00.000Z" };
  const detail = await buildIraPositionDetail(portfolio, option, staleSnapshot, {
    symbol: "MOS",
    price: 20,
    observedAt: "2026-08-25T15:00:00.000Z",
    source: "mock",
    status: "CURRENT",
  });
  const today = new Date().toISOString().slice(0, 10);
  assert.equal(detail.isOption, true);
  assert.ok(detail.optionExitPlan);
  assert.equal(detail.positionPlan, null);
  assert.equal(detail.optionExitPlan?.classification, "DEEP_OTM_LOTTO");
  assert.equal(detail.optionExitPlan?.dte, computeDte(today, "2028-01-21"));
  assert.notEqual(detail.optionExitPlan?.dte, computeDte("2020-01-01", "2028-01-21"));
  assert.equal(detail.concentration?.underlying, "MOS");
  assert.equal(detail.concentration?.instrumentCount, 2);
  assert.equal(detail.optionDataLabel, "CORE_ONLY");
  assert.equal(detail.dataQualityLabel, "GOOD");
});

test("buildIraPositionDetail fails closed when an option contract is incomplete", async () => {
  const option = makePosition({
    id: "incomplete-option",
    assetKey: "MOS",
    instrumentType: "option",
    underlying: "MOS",
    optionType: "call",
    strike: 50,
    expiration: null,
    contracts: 1,
  });
  const portfolio = {
    account: "IRA",
    positions: [option],
    assets: {},
    positionMeta: {},
    lastImport: null,
    importedSwvxxPct: null,
    portfolioNav: 10_000,
    accountCashAndInvestments: null,
    freshness: "CURRENT",
    portfolioUpdatedAt: "2026-08-25T12:00:00.000Z",
    sourceUpdatedAt: "2026-08-25T12:00:00.000Z",
  };
  const detail = await buildIraPositionDetail(portfolio, option, seedSnapshot, {
    symbol: "MOS",
    price: 20,
    observedAt: "2026-08-25T15:00:00.000Z",
    source: "mock",
    status: "CURRENT",
  });
  assert.equal(detail.isOption, true);
  assert.equal(detail.optionExitPlan?.dataQuality, "INSUFFICIENT");
  assert.equal(detail.optionExitPlan?.classification, null);
  assert.match(detail.optionExitPlan?.unavailableReason ?? "", /contract metadata missing/);
});

test("catalyst dates persist on asset metadata", () => {
  const originalPersistence = process.env.CE_PERSISTENCE;
  const originalDbPath = process.env.CE_DB_PATH;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ce-catalyst-"));
  const dbPath = path.join(dir, "test.sqlite");
  process.env.CE_PERSISTENCE = "sqlite";
  process.env.CE_DB_PATH = dbPath;
  resetPortfolioStore();
  closeSqliteConnection();

  const store = getPortfolioStore();
  store.ensureSchema();
  const updated = store.updateAssetMetadata("MOS", { catalystDates: ["2026-12-01", "2026-12-01", "bad", "2027-01-15"] });
  assert.deepEqual(updated.catalystDates, ["2026-12-01", "2027-01-15"]);

  closeSqliteConnection();
  resetPortfolioStore();
  fs.rmSync(dir, { recursive: true, force: true });
  if (originalPersistence === undefined) delete process.env.CE_PERSISTENCE;
  else process.env.CE_PERSISTENCE = originalPersistence;
  if (originalDbPath === undefined) delete process.env.CE_DB_PATH;
  else process.env.CE_DB_PATH = originalDbPath;
});
