export type InstrumentType = "equity" | "etf" | "option" | "cash";

export type NormalizedHolding = {
  brokerageSymbol: string;
  assetKey: string;
  description: string;
  instrumentType: InstrumentType;
  quantity: number;
  side: "long" | "short";
  averageCost: number | null;
  currentPrice: number | null;
  marketValue: number | null;
  unrealizedPnl: number | null;
  unrealizedPnlPct: number | null;
  holdingsPct: number | null;
  underlying: string | null;
  optionType: "call" | "put" | null;
  strike: number | null;
  expiration: string | null;
  contracts: number | null;
  displayInstrument: string;
};

export type ParsedSchwabExport = {
  snapshotUpdatedAt: string | null;
  accountLabel: string;
  accountNav: number | null;
  /** Cash & Cash Investments from the IRA account row (includes SWVXX when swept). */
  accountCashAndInvestments: number | null;
  holdings: NormalizedHolding[];
  rowsParsed: number;
  rowsIgnored: number;
  warnings: string[];
  sectionTotals: Record<string, number>;
};

export type ReconciliationChange = {
  kind: "added" | "removed" | "changed" | "unchanged";
  positionId: string;
  label: string;
  detail?: string;
};

export type ReconciliationReport = {
  added: ReconciliationChange[];
  removed: ReconciliationChange[];
  changed: ReconciliationChange[];
  unchanged: ReconciliationChange[];
};
