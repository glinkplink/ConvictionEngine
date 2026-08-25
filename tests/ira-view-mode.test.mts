import assert from "node:assert/strict";
import test from "node:test";
import { iraViewMode } from "../lib/ira-view-mode.ts";
import type { PortfolioState } from "../db/portfolio-store.ts";

const emptyPortfolio: PortfolioState = {
  account: "IRA",
  positions: [],
  assets: {},
  positionMeta: {},
  portfolioNav: null,
  accountCashAndInvestments: null,
  portfolioUpdatedAt: null,
  sourceUpdatedAt: null,
  freshness: "UNKNOWN",
  importedSwvxxPct: null,
  lastImport: null,
};

const holdingsPortfolio = {
  ...emptyPortfolio,
  positions: [{
    id: "ira:EXAM",
    account: "IRA",
    importId: 1,
    assetKey: "EXAM",
    brokerageSymbol: "EXAM",
    displayInstrument: "Shares",
    description: "Example",
    instrumentType: "equity" as const,
    quantity: 1,
    side: "long" as const,
    averageCost: 10,
    currentPrice: 10,
    marketValue: 10,
    unrealizedPnl: 0,
    unrealizedPnlPct: 0,
    holdingsPct: 100,
    underlying: "EXAM",
    optionType: null,
    strike: null,
    expiration: null,
    contracts: null,
    sourceUpdatedAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  }],
  portfolioNav: 10,
} satisfies PortfolioState;

test("iraViewMode returns loading while portfolio status is loading", () => {
  assert.equal(iraViewMode("loading", null, null), "loading");
  assert.equal(iraViewMode("loading", holdingsPortfolio, null), "loading");
});

test("iraViewMode returns empty for ready state with no positions", () => {
  assert.equal(iraViewMode("ready", emptyPortfolio, null), "empty");
  assert.equal(iraViewMode("ready", null, null), "empty");
});

test("iraViewMode returns error for failed load without cached holdings", () => {
  assert.equal(iraViewMode("error", null, "network"), "error");
  assert.equal(iraViewMode("error", emptyPortfolio, "network"), "error");
});

test("iraViewMode returns holdings when positions exist or cache survives error", () => {
  assert.equal(iraViewMode("ready", holdingsPortfolio, null), "holdings");
  assert.equal(iraViewMode("error", holdingsPortfolio, "network"), "holdings");
});
