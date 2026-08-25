import type { PortfolioPositionRecord } from "@/db/portfolio-store";
import { decodeSchwabOptionSymbol } from "@/importers/schwab/option-symbol";

export type IraInstrumentBucket = "shares" | "options" | "etf" | "other";

export type IraConcentrationInstrument = {
  positionId: string;
  bucket: IraInstrumentBucket;
  label: string;
  marketValue: number;
  optionNotional: number | null;
};

export type IraConcentrationRow = {
  ticker: string;
  totalValue: number;
  allocationPct: number | null;
  sharesValue: number;
  optionsValue: number;
  etfValue: number;
  sharesAllocationPct: number | null;
  optionsAllocationPct: number | null;
  etfAllocationPct: number | null;
  instruments: IraConcentrationInstrument[];
  instrumentSummary: string;
};

export type IraDryPowderSource = "account_balance" | "cash_position" | "residual" | "none";

export type IraDryPowder = {
  cash: number;
  swvxx: number;
  totalDryPowder: number;
  dryPowderPctOfAccount: number | null;
  cashSource: IraDryPowderSource;
  cashSourceNote: string | null;
};

export type IraPortfolioMetrics = {
  accountValue: number | null;
  investedValue: number;
  investedPct: number | null;
  optionsValue: number;
  optionsPct: number | null;
  optionsPositionCount: number;
  dryPowder: IraDryPowder;
  concentration: IraConcentrationRow[];
  largestPosition: { ticker: string; allocationPct: number | null; totalValue: number } | null;
  top3ConcentrationPct: number | null;
};

const DRY_POWDER_TICKERS = new Set(["SWVXX", "CASH"]);

export function isInvestedIraPosition(position: Pick<PortfolioPositionRecord, "assetKey" | "instrumentType">): boolean {
  return !DRY_POWDER_TICKERS.has(position.assetKey) && position.instrumentType !== "cash";
}

function finite(value: number | null | undefined): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function pctOf(value: number, denominator: number | null): number | null {
  if (denominator === null || denominator <= 0) return null;
  return (value / denominator) * 100;
}

export function resolveUnderlyingTicker(position: PortfolioPositionRecord): string | null {
  if (DRY_POWDER_TICKERS.has(position.assetKey)) return null;
  if (position.instrumentType === "cash") return null;

  if (position.underlying) return position.underlying;
  if (position.instrumentType === "option") {
    const decoded = decodeSchwabOptionSymbol(position.brokerageSymbol);
    if (decoded) return decoded.underlying;
  }
  if (position.instrumentType === "equity" || position.instrumentType === "etf") {
    return position.assetKey;
  }
  return position.assetKey;
}

function instrumentBucket(position: PortfolioPositionRecord): IraInstrumentBucket {
  if (position.instrumentType === "option") return "options";
  if (position.instrumentType === "etf") return "etf";
  if (position.instrumentType === "equity") return "shares";
  return "other";
}

function optionNotional(position: PortfolioPositionRecord): number | null {
  if (position.instrumentType !== "option") return null;
  const contracts = position.contracts ?? position.quantity;
  const strike = position.strike;
  if (!Number.isFinite(contracts) || !Number.isFinite(strike) || strike === null) return null;
  return contracts * strike * 100;
}

function summarizeInstruments(instruments: IraConcentrationInstrument[]): string {
  const counts = { shares: 0, options: 0, etf: 0, other: 0 };
  for (const instrument of instruments) counts[instrument.bucket] += 1;
  const parts: string[] = [];
  if (counts.shares > 0) parts.push(`${counts.shares} ${counts.shares === 1 ? "equity" : "equities"}`);
  if (counts.etf > 0) parts.push(`${counts.etf} ${counts.etf === 1 ? "ETF/CEF" : "ETFs/CEFs"}`);
  if (counts.options > 0) parts.push(`${counts.options} ${counts.options === 1 ? "option" : "options"}`);
  if (counts.other > 0) parts.push(`${counts.other} other`);
  return parts.join(" + ") || "—";
}

export function computeDryPowder(input: {
  positions: PortfolioPositionRecord[];
  accountValue: number | null;
  accountCashAndInvestments: number | null;
}): IraDryPowder {
  const swvxxPosition = input.positions.find((position) => position.assetKey === "SWVXX");
  const swvxx = finite(swvxxPosition?.marketValue);

  const cashPosition = input.positions.find(
    (position) => position.assetKey === "CASH" || (position.instrumentType === "cash" && position.assetKey !== "SWVXX"),
  );

  let cash = 0;
  let cashSource: IraDryPowderSource = "none";
  let cashSourceNote: string | null = null;

  if (cashPosition?.marketValue != null && Number.isFinite(cashPosition.marketValue)) {
    cash = cashPosition.marketValue;
    cashSource = "cash_position";
    if (
      input.accountCashAndInvestments != null
      && Number.isFinite(input.accountCashAndInvestments)
      && cash + swvxx > input.accountCashAndInvestments + 0.01
    ) {
      cash = Math.max(0, input.accountCashAndInvestments - swvxx);
      cashSource = "account_balance";
      cashSourceNote = "Cash line treated as combined cash and SWVXX; using account Cash & Cash Investments minus SWVXX.";
    }
  } else if (input.accountCashAndInvestments != null && Number.isFinite(input.accountCashAndInvestments)) {
    cash = Math.max(0, input.accountCashAndInvestments - swvxx);
    cashSource = "account_balance";
    cashSourceNote = "Cash derived from account Cash & Cash Investments minus imported SWVXX.";
  } else if (input.accountValue != null && Number.isFinite(input.accountValue)) {
    const positionsTotal = input.positions.reduce((sum, position) => sum + finite(position.marketValue), 0);
    const residual = input.accountValue - positionsTotal;
    if (residual > 0.005) {
      cash = residual;
      cashSource = "residual";
      cashSourceNote = "Cash estimated as account value minus summed position market values.";
    }
  }

  const totalDryPowder = cash + swvxx;
  return {
    cash,
    swvxx,
    totalDryPowder,
    dryPowderPctOfAccount: pctOf(totalDryPowder, input.accountValue),
    cashSource,
    cashSourceNote,
  };
}

export function computeIraPortfolioMetrics(input: {
  positions: PortfolioPositionRecord[];
  accountValue: number | null;
  accountCashAndInvestments?: number | null;
}): IraPortfolioMetrics {
  const accountValue = input.accountValue;
  const dryPowder = computeDryPowder({
    positions: input.positions,
    accountValue,
    accountCashAndInvestments: input.accountCashAndInvestments ?? null,
  });

  const investedPositions = input.positions.filter(isInvestedIraPosition);
  const investedValue = investedPositions.reduce((sum, position) => sum + finite(position.marketValue), 0);

  const optionPositions = input.positions.filter((position) => position.instrumentType === "option");
  const optionsValue = optionPositions.reduce((sum, position) => sum + finite(position.marketValue), 0);

  const byTicker = new Map<string, IraConcentrationRow>();

  for (const position of input.positions) {
    const ticker = resolveUnderlyingTicker(position);
    if (!ticker) continue;

    const marketValue = finite(position.marketValue);
    const bucket = instrumentBucket(position);
    const existing = byTicker.get(ticker) ?? {
      ticker,
      totalValue: 0,
      allocationPct: null,
      sharesValue: 0,
      optionsValue: 0,
      etfValue: 0,
      sharesAllocationPct: null,
      optionsAllocationPct: null,
      etfAllocationPct: null,
      instruments: [],
      instrumentSummary: "",
    };

    existing.totalValue += marketValue;
    if (bucket === "shares") existing.sharesValue += marketValue;
    if (bucket === "options") existing.optionsValue += marketValue;
    if (bucket === "etf") existing.etfValue += marketValue;

    existing.instruments.push({
      positionId: position.id,
      bucket,
      label: position.displayInstrument,
      marketValue,
      optionNotional: optionNotional(position),
    });
    byTicker.set(ticker, existing);
  }

  const concentration = [...byTicker.values()]
    .map((row) => {
      row.allocationPct = pctOf(row.totalValue, accountValue);
      row.sharesAllocationPct = pctOf(row.sharesValue, accountValue);
      row.optionsAllocationPct = pctOf(row.optionsValue, accountValue);
      row.etfAllocationPct = pctOf(row.etfValue, accountValue);
      row.instrumentSummary = summarizeInstruments(row.instruments);
      row.instruments.sort((left, right) => right.marketValue - left.marketValue);
      return row;
    })
    .sort((left, right) => right.totalValue - left.totalValue);

  const largestPosition = concentration[0]
    ? {
        ticker: concentration[0].ticker,
        allocationPct: concentration[0].allocationPct,
        totalValue: concentration[0].totalValue,
      }
    : null;

  const top3 = concentration.slice(0, 3);
  const top3ConcentrationPct = top3.length > 0 && top3.every((row) => row.allocationPct != null)
    ? top3.reduce((sum, row) => sum + (row.allocationPct ?? 0), 0)
    : null;

  return {
    accountValue,
    investedValue,
    investedPct: pctOf(investedValue, accountValue),
    optionsValue,
    optionsPct: pctOf(optionsValue, accountValue),
    optionsPositionCount: optionPositions.length,
    dryPowder,
    concentration,
    largestPosition,
    top3ConcentrationPct,
  };
}

export function filterPositionsByBucket(
  positions: PortfolioPositionRecord[],
  bucket: IraInstrumentBucket,
): PortfolioPositionRecord[] {
  return positions.filter((position) => {
    if (!isInvestedIraPosition(position)) return false;
    return instrumentBucket(position) === bucket;
  });
}

export function concentrationForPosition(
  metrics: IraPortfolioMetrics,
  position: PortfolioPositionRecord,
): IraConcentrationRow | null {
  const ticker = resolveUnderlyingTicker(position);
  if (!ticker) return null;
  return metrics.concentration.find((row) => row.ticker === ticker) ?? null;
}

export function positionAllocationPct(
  metrics: IraPortfolioMetrics,
  position: PortfolioPositionRecord,
): number | null {
  return pctOf(finite(position.marketValue), metrics.accountValue);
}
