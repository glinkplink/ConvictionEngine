import assert from "node:assert/strict";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import test from "node:test";

import type { PortfolioPositionRecord } from "../db/portfolio-store.ts";
import {
  computeDryPowder,
  computeIraPortfolioMetrics,
  isInvestedIraPosition,
  resolveUnderlyingTicker,
} from "../lib/ira-portfolio-metrics.ts";
import { parseSchwabAccountSummaryText } from "../importers/schwab/parse-layout-text.ts";
import { decodeSchwabOptionSymbol } from "../importers/schwab/option-symbol.ts";

const concentrationFixturePath = fileURLToPath(new URL("./fixtures/schwab-ira-concentration.layout.txt", import.meta.url));
const concentrationParsed = parseSchwabAccountSummaryText(fs.readFileSync(concentrationFixturePath, "utf8"));

function basePosition(overrides: Partial<PortfolioPositionRecord>): PortfolioPositionRecord {
  return {
    id: "ira:TEST",
    account: "IRA",
    importId: 1,
    assetKey: "TEST",
    brokerageSymbol: "TEST",
    description: "",
    instrumentType: "equity",
    quantity: 1,
    side: "long",
    averageCost: 1,
    currentPrice: 1,
    marketValue: 1,
    unrealizedPnl: 0,
    unrealizedPnlPct: 0,
    holdingsPct: 1,
    underlying: "TEST",
    optionType: null,
    strike: null,
    expiration: null,
    contracts: null,
    displayInstrument: "Shares",
    sourceUpdatedAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

test("parses IRA account cash and cash position from Schwab layout", () => {
  assert.equal(concentrationParsed.accountNav, 670);
  assert.equal(concentrationParsed.accountCashAndInvestments, 350);
  const cash = concentrationParsed.holdings.find((holding) => holding.assetKey === "CASH");
  const swvxx = concentrationParsed.holdings.find((holding) => holding.assetKey === "SWVXX");
  assert.equal(cash?.marketValue, 50);
  assert.equal(swvxx?.marketValue, 300);
});

test("treats last two account-row dollars as NAV and cash when day-change dollars are omitted", () => {
  const parsed = parseSchwabAccountSummaryText(`Accounts
Account Name    Day Change $   Day Change %   Account Value   Cash & Cash Investments
Roth Contributory IRA    --    -0.05%    $670.00    $350.00

Positions
 Equities
`);
  assert.equal(parsed.accountNav, 670);
  assert.equal(parsed.accountCashAndInvestments, 350);
});

test("reads wrapped Roth account-row dollars from the following line", () => {
  const parsed = parseSchwabAccountSummaryText(`Accounts
Account Name    Day Change $   Day Change %   Account Value   Cash & Cash Investments
Roth Contributory IRA
    -$12.34    -0.05%    $670.00    $350.00

Positions
 Equities
`);
  assert.equal(parsed.accountNav, 670);
  assert.equal(parsed.accountCashAndInvestments, 350);
});

test("decodes option underlying for concentration rollup", () => {
  const decoded = decodeSchwabOptionSymbol("USAS 01/15/2027 20.00 CUSAS");
  assert.equal(decoded?.underlying, "USAS");
  const option = basePosition({
    id: "ira:USAS-OPT",
    assetKey: "USAS",
    brokerageSymbol: "USAS 01/15/2027 20.00 CUSAS",
    instrumentType: "option",
    underlying: "USAS",
    optionType: "call",
    strike: 20,
    expiration: "2027-01-15",
    contracts: 2,
    marketValue: 50,
    displayInstrument: "USAS Jan 2027 $20 Call · 2 contracts",
  });
  assert.equal(resolveUnderlyingTicker(option), "USAS");
});

test("rolls up one ticker with shares only", () => {
  const metrics = computeIraPortfolioMetrics({
    positions: [basePosition({ assetKey: "EXAM", underlying: "EXAM", marketValue: 400 })],
    accountValue: 1000,
  });
  assert.equal(metrics.concentration.length, 1);
  assert.equal(metrics.concentration[0].ticker, "EXAM");
  assert.equal(metrics.concentration[0].totalValue, 400);
  assert.equal(metrics.concentration[0].allocationPct, 40);
  assert.equal(metrics.concentration[0].sharesValue, 400);
  assert.equal(metrics.concentration[0].optionsValue, 0);
});

test("rolls up one ticker with options only", () => {
  const metrics = computeIraPortfolioMetrics({
    positions: [basePosition({
      id: "ira:MOS-OPT",
      assetKey: "MOS",
      instrumentType: "option",
      underlying: "MOS",
      optionType: "call",
      strike: 50,
      contracts: 4,
      marketValue: 120,
      displayInstrument: "MOS Jan 2028 $50 Call · 4 contracts",
    })],
    accountValue: 2000,
  });
  const row = metrics.concentration[0];
  assert.equal(row.ticker, "MOS");
  assert.equal(row.optionsValue, 120);
  assert.equal(row.sharesValue, 0);
  assert.equal(row.allocationPct, 6);
});

test("rolls up one ticker with shares and multiple option strikes", () => {
  const metrics = computeIraPortfolioMetrics({
    positions: concentrationParsed.holdings.filter((holding) => holding.assetKey === "USAS" || holding.underlying === "USAS").map((holding) => basePosition({
      id: `ira:${holding.brokerageSymbol}`,
      assetKey: holding.assetKey,
      brokerageSymbol: holding.brokerageSymbol,
      instrumentType: holding.instrumentType,
      underlying: holding.underlying,
      optionType: holding.optionType,
      strike: holding.strike,
      expiration: holding.expiration,
      contracts: holding.contracts,
      marketValue: holding.marketValue,
      displayInstrument: holding.displayInstrument,
      quantity: holding.quantity,
    })),
    accountValue: concentrationParsed.accountNav,
  });
  const usas = metrics.concentration.find((row) => row.ticker === "USAS");
  assert.ok(usas);
  assert.equal(usas?.sharesValue, 100);
  assert.equal(usas?.optionsValue, 100);
  assert.equal(usas?.totalValue, 200);
  assert.ok(Math.abs((usas?.allocationPct ?? 0) - (200 / 670 * 100)) < 0.01);
  assert.equal(usas?.instruments.length, 3);
});

test("uses total IRA account value including cash and SWVXX as allocation denominator", () => {
  const metrics = computeIraPortfolioMetrics({
    positions: concentrationParsed.holdings.map((holding) => basePosition({
      id: `ira:${holding.brokerageSymbol}`,
      assetKey: holding.assetKey,
      brokerageSymbol: holding.brokerageSymbol,
      instrumentType: holding.instrumentType,
      underlying: holding.underlying,
      optionType: holding.optionType,
      strike: holding.strike,
      expiration: holding.expiration,
      contracts: holding.contracts,
      marketValue: holding.marketValue,
      displayInstrument: holding.displayInstrument,
      quantity: holding.quantity,
    })),
    accountValue: concentrationParsed.accountNav,
    accountCashAndInvestments: concentrationParsed.accountCashAndInvestments,
  });

  const totalAllocation = metrics.concentration.reduce((sum, row) => sum + (row.allocationPct ?? 0), 0)
    + (metrics.dryPowder.dryPowderPctOfAccount ?? 0);
  assert.ok(Math.abs(totalAllocation - 100) < 0.2, `expected ~100%, got ${totalAllocation}`);
});

test("keeps cash and SWVXX separate and avoids double counting SWVXX", () => {
  const dryPowder = computeDryPowder({
    positions: concentrationParsed.holdings.map((holding) => basePosition({
      id: `ira:${holding.brokerageSymbol}`,
      assetKey: holding.assetKey,
      brokerageSymbol: holding.brokerageSymbol,
      instrumentType: holding.instrumentType,
      marketValue: holding.marketValue,
      displayInstrument: holding.displayInstrument,
    })),
    accountValue: 2000,
    accountCashAndInvestments: 350,
  });
  assert.equal(dryPowder.swvxx, 300);
  assert.equal(dryPowder.cash, 50);
  assert.equal(dryPowder.totalDryPowder, 350);
  assert.equal(dryPowder.cashSource, "cash_position");
});

test("derives cash from account balance when no cash position exists", () => {
  const dryPowder = computeDryPowder({
    positions: [basePosition({ assetKey: "SWVXX", instrumentType: "cash", marketValue: 300, displayInstrument: "Money market" })],
    accountValue: 2000,
    accountCashAndInvestments: 350,
  });
  assert.equal(dryPowder.swvxx, 300);
  assert.equal(dryPowder.cash, 50);
  assert.equal(dryPowder.cashSource, "account_balance");
});

test("does not double-count SWVXX when the Cash line is already the sweep total", () => {
  const dryPowder = computeDryPowder({
    positions: [
      basePosition({ id: "ira:CASH", assetKey: "CASH", instrumentType: "cash", marketValue: 350, displayInstrument: "Cash" }),
      basePosition({ id: "ira:SWVXX", assetKey: "SWVXX", instrumentType: "cash", marketValue: 300, displayInstrument: "Money market" }),
    ],
    accountValue: 2000,
    accountCashAndInvestments: 350,
  });
  assert.equal(dryPowder.swvxx, 300);
  assert.equal(dryPowder.cash, 50);
  assert.equal(dryPowder.totalDryPowder, 350);
  assert.equal(dryPowder.cashSource, "account_balance");
});

test("estimates residual cash from account value minus positions", () => {
  const dryPowder = computeDryPowder({
    positions: [basePosition({ assetKey: "EXAM", underlying: "EXAM", marketValue: 400 })],
    accountValue: 500,
    accountCashAndInvestments: null,
  });
  assert.equal(dryPowder.cash, 100);
  assert.equal(dryPowder.swvxx, 0);
  assert.equal(dryPowder.cashSource, "residual");
});

test("omits top-3 concentration percent when account value is missing", () => {
  const metrics = computeIraPortfolioMetrics({
    positions: [basePosition({ assetKey: "EXAM", underlying: "EXAM", marketValue: 400 })],
    accountValue: null,
  });
  assert.equal(metrics.concentration[0].allocationPct, null);
  assert.equal(metrics.top3ConcentrationPct, null);
  assert.equal(metrics.largestPosition?.ticker, "EXAM");
  assert.equal(metrics.largestPosition?.allocationPct, null);
});

test("rolls up an ETF/CEF to its ticker", () => {
  const metrics = computeIraPortfolioMetrics({
    positions: [basePosition({
      assetKey: "DEMO",
      underlying: "DEMO",
      instrumentType: "etf",
      marketValue: 80,
      displayInstrument: "ETF",
    })],
    accountValue: 400,
  });
  assert.equal(metrics.concentration[0].ticker, "DEMO");
  assert.equal(metrics.concentration[0].etfValue, 80);
  assert.equal(metrics.concentration[0].allocationPct, 20);
});

test("treats cash and SWVXX as dry powder, not invested conviction inputs", () => {
  assert.equal(isInvestedIraPosition(basePosition({ assetKey: "CASH", instrumentType: "cash" })), false);
  assert.equal(isInvestedIraPosition(basePosition({ assetKey: "SWVXX", instrumentType: "cash" })), false);
  assert.equal(isInvestedIraPosition(basePosition({ assetKey: "EXAM", instrumentType: "equity" })), true);
});

test("rolled-up ticker values equal component positions", () => {
  const positions = concentrationParsed.holdings.map((holding) => basePosition({
    id: `ira:${holding.brokerageSymbol}`,
    assetKey: holding.assetKey,
    brokerageSymbol: holding.brokerageSymbol,
    instrumentType: holding.instrumentType,
    underlying: holding.underlying,
    optionType: holding.optionType,
    strike: holding.strike,
    expiration: holding.expiration,
    contracts: holding.contracts,
    marketValue: holding.marketValue,
    displayInstrument: holding.displayInstrument,
    quantity: holding.quantity,
  }));

  const metrics = computeIraPortfolioMetrics({
    positions,
    accountValue: concentrationParsed.accountNav,
    accountCashAndInvestments: concentrationParsed.accountCashAndInvestments,
  });

  for (const row of metrics.concentration) {
    const componentTotal = row.instruments.reduce((sum, instrument) => sum + instrument.marketValue, 0);
    assert.equal(componentTotal, row.totalValue);
    const expected = positions
      .filter((position) => resolveUnderlyingTicker(position) === row.ticker)
      .reduce((sum, position) => sum + (position.marketValue ?? 0), 0);
    assert.equal(expected, row.totalValue);
  }
});
