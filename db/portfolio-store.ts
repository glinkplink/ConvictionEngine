import fs from "node:fs";
import path from "node:path";

import type { HumanLayerState, PortfolioPosition, PositionStructureState } from "@/engine/conviction";
import { latestImportFile, resolveImportsPath } from "@/importers/config";
import { fileSha256, parseSchwabAccountSummaryPdf } from "@/importers/schwab/pdf";
import { portfolioFreshness, positionId, reconcilePositions, type PortfolioFreshness, type StoredPositionSnapshot } from "@/importers/schwab/reconcile";
import type { NormalizedHolding, ReconciliationReport } from "@/importers/schwab/types";

import { getSqliteDatabase } from "./sqlite-connection";

const ACCOUNT = "IRA";

const ENSURE_SCHEMA_SQL = `CREATE TABLE IF NOT EXISTS portfolio_imports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source_filename TEXT NOT NULL,
  source_file_mtime TEXT NOT NULL,
  source_file_hash TEXT NOT NULL,
  imported_at TEXT NOT NULL,
  snapshot_updated_at TEXT,
  account TEXT NOT NULL DEFAULT 'IRA',
  rows_parsed INTEGER NOT NULL,
  positions_imported INTEGER NOT NULL,
  rows_ignored INTEGER NOT NULL,
  warnings_json TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL,
  error_message TEXT,
  reconciliation_json TEXT,
  portfolio_nav REAL,
  account_cash_and_investments REAL
);

CREATE TABLE IF NOT EXISTS portfolio_positions (
  id TEXT PRIMARY KEY,
  account TEXT NOT NULL,
  import_id INTEGER NOT NULL,
  asset_key TEXT NOT NULL,
  brokerage_symbol TEXT NOT NULL,
  description TEXT,
  instrument_type TEXT NOT NULL,
  quantity REAL NOT NULL,
  side TEXT NOT NULL DEFAULT 'long',
  average_cost REAL,
  current_price REAL,
  market_value REAL,
  unrealized_pnl REAL,
  unrealized_pnl_pct REAL,
  holdings_pct REAL,
  underlying TEXT,
  option_type TEXT,
  strike REAL,
  expiration TEXT,
  contracts REAL,
  display_instrument TEXT NOT NULL,
  source_updated_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS asset_metadata (
  asset_key TEXT PRIMARY KEY,
  thesis TEXT NOT NULL DEFAULT '',
  theme TEXT NOT NULL DEFAULT '',
  theme_state TEXT NOT NULL DEFAULT 'HEALTHY',
  asset_state TEXT NOT NULL DEFAULT 'HEALTHY',
  catalyst_dates TEXT NOT NULL DEFAULT '[]',
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS position_metadata (
  position_id TEXT PRIMARY KEY,
  position_state TEXT NOT NULL DEFAULT 'HEALTHY',
  evidence_freshness TEXT NOT NULL DEFAULT 'UNKNOWN',
  highest_conviction INTEGER NOT NULL DEFAULT 0,
  next_proof TEXT NOT NULL DEFAULT '',
  invalidation TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS portfolio_positions_account_idx ON portfolio_positions(account);
CREATE INDEX IF NOT EXISTS portfolio_imports_hash_idx ON portfolio_imports(source_file_hash);`;

function nowIso(): string {
  return new Date().toISOString();
}

export type PortfolioPositionRecord = {
  id: string;
  account: string;
  importId: number;
  assetKey: string;
  brokerageSymbol: string;
  description: string;
  instrumentType: NormalizedHolding["instrumentType"];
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
  sourceUpdatedAt: string;
  updatedAt: string;
};

export type AssetMetadataRecord = {
  assetKey: string;
  thesis: string;
  theme: string;
  themeState: HumanLayerState;
  assetState: HumanLayerState;
  catalystDates: string[];
  updatedAt: string;
};

export type PositionMetadataRecord = {
  positionId: string;
  positionState: PositionStructureState;
  evidenceFreshness: PortfolioPosition["evidenceFreshness"];
  highestConviction: boolean;
  nextProof: string;
  invalidation: string;
  updatedAt: string;
};

export type PortfolioImportRecord = {
  id: number;
  sourceFilename: string;
  sourceFileMtime: string;
  sourceFileHash: string;
  importedAt: string;
  snapshotUpdatedAt: string | null;
  account: string;
  rowsParsed: number;
  positionsImported: number;
  rowsIgnored: number;
  warnings: string[];
  status: "success" | "failed";
  errorMessage: string | null;
  reconciliation: ReconciliationReport | null;
  portfolioNav: number | null;
  accountCashAndInvestments: number | null;
};

export type PortfolioState = {
  account: string;
  positions: PortfolioPositionRecord[];
  assets: Record<string, AssetMetadataRecord>;
  positionMeta: Record<string, PositionMetadataRecord>;
  lastImport: PortfolioImportRecord | null;
  importedSwvxxPct: number | null;
  portfolioNav: number | null;
  accountCashAndInvestments: number | null;
  freshness: PortfolioFreshness | null;
  portfolioUpdatedAt: string | null;
  sourceUpdatedAt: string | null;
};

export type ImportResult = {
  ok: boolean;
  skipped?: boolean;
  reason?: string;
  import?: PortfolioImportRecord;
  state?: PortfolioState;
  error?: string;
  savedFilename?: string;
  renamed?: boolean;
};

type PortfolioStoreRow = Record<string, unknown>;

function parseJson<T>(value: unknown, fallback: T): T {
  if (value === null || value === undefined) return fallback;
  if (typeof value !== "string") return value as T;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

function rowToPosition(row: PortfolioStoreRow): PortfolioPositionRecord {
  return {
    id: String(row.id),
    account: String(row.account),
    importId: Number(row.import_id),
    assetKey: String(row.asset_key),
    brokerageSymbol: String(row.brokerage_symbol),
    description: String(row.description ?? ""),
    instrumentType: row.instrument_type as PortfolioPositionRecord["instrumentType"],
    quantity: Number(row.quantity),
    side: row.side === "short" ? "short" : "long",
    averageCost: row.average_cost === null ? null : Number(row.average_cost),
    currentPrice: row.current_price === null ? null : Number(row.current_price),
    marketValue: row.market_value === null ? null : Number(row.market_value),
    unrealizedPnl: row.unrealized_pnl === null ? null : Number(row.unrealized_pnl),
    unrealizedPnlPct: row.unrealized_pnl_pct === null ? null : Number(row.unrealized_pnl_pct),
    holdingsPct: row.holdings_pct === null ? null : Number(row.holdings_pct),
    underlying: row.underlying === null ? null : String(row.underlying),
    optionType: row.option_type === "call" || row.option_type === "put" ? row.option_type : null,
    strike: row.strike === null ? null : Number(row.strike),
    expiration: row.expiration === null ? null : String(row.expiration),
    contracts: row.contracts === null ? null : Number(row.contracts),
    displayInstrument: String(row.display_instrument),
    sourceUpdatedAt: String(row.source_updated_at),
    updatedAt: String(row.updated_at),
  };
}

function normalizeCatalystDates(value: unknown): string[] {
  const raw = Array.isArray(value) ? value : parseJson<string[]>(value, []);
  const iso = /^\d{4}-\d{2}-\d{2}$/;
  const unique = [...new Set(raw.filter((date): date is string => typeof date === "string" && iso.test(date)))];
  unique.sort();
  return unique;
}

function rowToAsset(row: PortfolioStoreRow): AssetMetadataRecord {
  return {
    assetKey: String(row.asset_key),
    thesis: String(row.thesis ?? ""),
    theme: String(row.theme ?? ""),
    themeState: row.theme_state as HumanLayerState,
    assetState: row.asset_state as HumanLayerState,
    catalystDates: normalizeCatalystDates(row.catalyst_dates),
    updatedAt: String(row.updated_at),
  };
}

function rowToPositionMeta(row: PortfolioStoreRow): PositionMetadataRecord {
  return {
    positionId: String(row.position_id),
    positionState: row.position_state as PositionStructureState,
    evidenceFreshness: row.evidence_freshness as PortfolioPosition["evidenceFreshness"],
    highestConviction: Boolean(row.highest_conviction),
    nextProof: String(row.next_proof ?? ""),
    invalidation: String(row.invalidation ?? ""),
    updatedAt: String(row.updated_at),
  };
}

function rowToImport(row: PortfolioStoreRow): PortfolioImportRecord {
  return {
    id: Number(row.id),
    sourceFilename: String(row.source_filename),
    sourceFileMtime: String(row.source_file_mtime),
    sourceFileHash: String(row.source_file_hash),
    importedAt: String(row.imported_at),
    snapshotUpdatedAt: row.snapshot_updated_at ? String(row.snapshot_updated_at) : null,
    account: String(row.account),
    rowsParsed: Number(row.rows_parsed),
    positionsImported: Number(row.positions_imported),
    rowsIgnored: Number(row.rows_ignored),
    warnings: parseJson<string[]>(row.warnings_json, []),
    status: row.status === "failed" ? "failed" : "success",
    errorMessage: row.error_message ? String(row.error_message) : null,
    reconciliation: parseJson<ReconciliationReport | null>(row.reconciliation_json, null),
    portfolioNav: row.portfolio_nav === null ? null : Number(row.portfolio_nav),
    accountCashAndInvestments: row.account_cash_and_investments === null || row.account_cash_and_investments === undefined
      ? null
      : Number(row.account_cash_and_investments),
  };
}

export { toPortfolioPosition } from "@/lib/portfolio-client";

export function createPortfolioStore() {
  const db = getSqliteDatabase();

  function ensureSchema() {
    db.exec(ENSURE_SCHEMA_SQL);
    const columns = db.prepare("PRAGMA table_info(portfolio_imports)").all() as Array<{ name: string }>;
    if (!columns.some((column) => column.name === "account_cash_and_investments")) {
      db.exec("ALTER TABLE portfolio_imports ADD COLUMN account_cash_and_investments REAL");
    }
    const assetColumns = db.prepare("PRAGMA table_info(asset_metadata)").all() as Array<{ name: string }>;
    if (!assetColumns.some((column) => column.name === "catalyst_dates")) {
      db.exec("ALTER TABLE asset_metadata ADD COLUMN catalyst_dates TEXT NOT NULL DEFAULT '[]'");
    }
  }

  function readPositions(account = ACCOUNT): PortfolioPositionRecord[] {
    ensureSchema();
    const rows = db.prepare("SELECT * FROM portfolio_positions WHERE account = ? ORDER BY market_value DESC").all(account) as PortfolioStoreRow[];
    return rows.map(rowToPosition);
  }

  function readAssets(): Record<string, AssetMetadataRecord> {
    ensureSchema();
    const rows = db.prepare("SELECT * FROM asset_metadata").all() as PortfolioStoreRow[];
    return Object.fromEntries(rows.map((row) => [String(row.asset_key), rowToAsset(row)]));
  }

  function readPositionMeta(): Record<string, PositionMetadataRecord> {
    ensureSchema();
    const rows = db.prepare("SELECT * FROM position_metadata").all() as PortfolioStoreRow[];
    return Object.fromEntries(rows.map((row) => [String(row.position_id), rowToPositionMeta(row)]));
  }

  function readLastSuccessfulImport(account = ACCOUNT): PortfolioImportRecord | null {
    ensureSchema();
    const row = db.prepare(
      "SELECT * FROM portfolio_imports WHERE account = ? AND status = 'success' ORDER BY id DESC LIMIT 1",
    ).get(account) as PortfolioStoreRow | undefined;
    return row ? rowToImport(row) : null;
  }

  function readImportByHash(hash: string): PortfolioImportRecord | null {
    ensureSchema();
    const row = db.prepare(
      "SELECT * FROM portfolio_imports WHERE source_file_hash = ? AND status = 'success' ORDER BY id DESC LIMIT 1",
    ).get(hash) as PortfolioStoreRow | undefined;
    return row ? rowToImport(row) : null;
  }

  function readState(account = ACCOUNT): PortfolioState {
    const positions = readPositions(account);
    const assets = readAssets();
    const positionMeta = readPositionMeta();
    const lastImport = readLastSuccessfulImport(account);
    const swvxx = positions.find((position) => position.assetKey === "SWVXX");
    const importedSwvxxPct = swvxx?.holdingsPct ?? null;
    const portfolioNav = lastImport?.portfolioNav ?? null;
    const accountCashAndInvestments = lastImport?.accountCashAndInvestments ?? null;
    const portfolioUpdatedAt = lastImport?.importedAt ?? null;
    const sourceUpdatedAt = lastImport?.snapshotUpdatedAt ?? null;
    const freshness = portfolioUpdatedAt ? portfolioFreshness(portfolioUpdatedAt) : null;

    return {
      account,
      positions,
      assets,
      positionMeta,
      lastImport,
      importedSwvxxPct,
      portfolioNav,
      accountCashAndInvestments,
      freshness,
      portfolioUpdatedAt,
      sourceUpdatedAt,
    };
  }

  function recordFailedImport(input: {
    sourceFilename: string;
    sourceFileMtime: string;
    sourceFileHash: string;
    rowsParsed: number;
    rowsIgnored: number;
    warnings: string[];
    errorMessage: string;
  }): PortfolioImportRecord {
    ensureSchema();
    const importedAt = nowIso();
    const result = db.prepare(
      `INSERT INTO portfolio_imports (
        source_filename, source_file_mtime, source_file_hash, imported_at,
        account, rows_parsed, positions_imported, rows_ignored, warnings_json,
        status, error_message, reconciliation_json, portfolio_nav, account_cash_and_investments
      ) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, 'failed', ?, NULL, NULL, NULL)`,
    ).run(
      input.sourceFilename,
      input.sourceFileMtime,
      input.sourceFileHash,
      importedAt,
      ACCOUNT,
      input.rowsParsed,
      input.rowsIgnored,
      JSON.stringify(input.warnings),
      input.errorMessage,
    );
    return {
      id: Number(result.lastInsertRowid),
      sourceFilename: input.sourceFilename,
      sourceFileMtime: input.sourceFileMtime,
      sourceFileHash: input.sourceFileHash,
      importedAt,
      snapshotUpdatedAt: null,
      account: ACCOUNT,
      rowsParsed: input.rowsParsed,
      positionsImported: 0,
      rowsIgnored: input.rowsIgnored,
      warnings: input.warnings,
      status: "failed",
      errorMessage: input.errorMessage,
      reconciliation: null,
      portfolioNav: null,
      accountCashAndInvestments: null,
    };
  }

  function replacePositions(importId: number, holdings: NormalizedHolding[], sourceUpdatedAt: string) {
    const updatedAt = nowIso();
    const tx = db.transaction(() => {
      db.prepare("DELETE FROM portfolio_positions WHERE account = ?").run(ACCOUNT);
      const insert = db.prepare(
        `INSERT INTO portfolio_positions (
          id, account, import_id, asset_key, brokerage_symbol, description, instrument_type,
          quantity, side, average_cost, current_price, market_value, unrealized_pnl, unrealized_pnl_pct,
          holdings_pct, underlying, option_type, strike, expiration, contracts, display_instrument,
          source_updated_at, updated_at
        ) VALUES (
          @id, @account, @importId, @assetKey, @brokerageSymbol, @description, @instrumentType,
          @quantity, @side, @averageCost, @currentPrice, @marketValue, @unrealizedPnl, @unrealizedPnlPct,
          @holdingsPct, @underlying, @optionType, @strike, @expiration, @contracts, @displayInstrument,
          @sourceUpdatedAt, @updatedAt
        )`,
      );
      for (const holding of holdings) {
        insert.run({
          id: positionId(ACCOUNT, holding.brokerageSymbol),
          account: ACCOUNT,
          importId,
          assetKey: holding.assetKey,
          brokerageSymbol: holding.brokerageSymbol,
          description: holding.description,
          instrumentType: holding.instrumentType,
          quantity: holding.quantity,
          side: holding.side,
          averageCost: holding.averageCost,
          currentPrice: holding.currentPrice,
          marketValue: holding.marketValue,
          unrealizedPnl: holding.unrealizedPnl,
          unrealizedPnlPct: holding.unrealizedPnlPct,
          holdingsPct: holding.holdingsPct,
          underlying: holding.underlying,
          optionType: holding.optionType,
          strike: holding.strike,
          expiration: holding.expiration,
          contracts: holding.contracts,
          displayInstrument: holding.displayInstrument,
          sourceUpdatedAt,
          updatedAt,
        });
      }
    });
    tx();
  }

  function applyParsedImport(
    sourceFilename: string,
    sourceFileMtime: string,
    sourceFileHash: string,
    parsed: import("@/importers/schwab/types").ParsedSchwabExport,
  ): ImportResult {
    if (parsed.holdings.length === 0) {
      const failed = recordFailedImport({
        sourceFilename,
        sourceFileMtime,
        sourceFileHash,
        rowsParsed: parsed.rowsParsed,
        rowsIgnored: parsed.rowsIgnored,
        warnings: parsed.warnings,
        errorMessage: "No holdings parsed from brokerage export.",
      });
      return { ok: false, import: failed, state: readState(), error: failed.errorMessage };
    }

    const previousSnapshots: StoredPositionSnapshot[] = readPositions().map((position) => ({
      id: position.id,
      quantity: position.quantity,
      marketValue: position.marketValue,
      currentPrice: position.currentPrice,
      label: position.instrumentType === "option"
        ? position.displayInstrument
        : `${position.assetKey} · ${position.displayInstrument}`,
    }));
    const reconciliation = reconcilePositions(ACCOUNT, previousSnapshots, parsed.holdings);
    const importedAt = nowIso();
    const sourceUpdatedAt = parsed.snapshotUpdatedAt ?? importedAt;

    const insertResult = db.prepare(
      `INSERT INTO portfolio_imports (
        source_filename, source_file_mtime, source_file_hash, imported_at, snapshot_updated_at,
        account, rows_parsed, positions_imported, rows_ignored, warnings_json, status,
        error_message, reconciliation_json, portfolio_nav, account_cash_and_investments
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'success', NULL, ?, ?, ?)`,
    ).run(
      sourceFilename,
      sourceFileMtime,
      sourceFileHash,
      importedAt,
      parsed.snapshotUpdatedAt,
      ACCOUNT,
      parsed.rowsParsed,
      parsed.holdings.length,
      parsed.rowsIgnored,
      JSON.stringify(parsed.warnings),
      JSON.stringify(reconciliation),
      parsed.accountNav,
      parsed.accountCashAndInvestments,
    );

    const importId = Number(insertResult.lastInsertRowid);
    replacePositions(importId, parsed.holdings, sourceUpdatedAt);

    const importRecord: PortfolioImportRecord = {
      id: importId,
      sourceFilename,
      sourceFileMtime,
      sourceFileHash,
      importedAt,
      snapshotUpdatedAt: parsed.snapshotUpdatedAt,
      account: ACCOUNT,
      rowsParsed: parsed.rowsParsed,
      positionsImported: parsed.holdings.length,
      rowsIgnored: parsed.rowsIgnored,
      warnings: parsed.warnings,
      status: "success",
      errorMessage: null,
      reconciliation,
      portfolioNav: parsed.accountNav,
      accountCashAndInvestments: parsed.accountCashAndInvestments,
    };

    return { ok: true, import: importRecord, state: readState() };
  }

  function importFromFile(filePath: string): ImportResult {
    ensureSchema();
    const sourceFilename = path.basename(filePath);
    const stat = fs.statSync(filePath);
    const sourceFileMtime = stat.mtime.toISOString();
    const sourceFileHash = fileSha256(filePath);

    const existing = readImportByHash(sourceFileHash);
    if (existing) {
      return {
        ok: true,
        skipped: true,
        reason: "duplicate_file",
        import: existing,
        state: readState(),
      };
    }

    try {
      const parsed = parseSchwabAccountSummaryPdf(filePath);
      return applyParsedImport(sourceFilename, sourceFileMtime, sourceFileHash, parsed);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Brokerage import failed.";
      const failed = recordFailedImport({
        sourceFilename,
        sourceFileMtime,
        sourceFileHash,
        rowsParsed: 0,
        rowsIgnored: 0,
        warnings: [],
        errorMessage: message,
      });
      return { ok: false, import: failed, state: readState(), error: message };
    }
  }

  function importLatestFromDirectory(importsPath = resolveImportsPath()): ImportResult {
    const filePath = latestImportFile(importsPath);
    if (!filePath) {
      return { ok: false, error: "No supported brokerage export found in import directory.", state: readState() };
    }
    return importFromFile(filePath);
  }

  function updateAssetMetadata(
    assetKey: string,
    patch: Partial<Pick<AssetMetadataRecord, "thesis" | "theme" | "themeState" | "assetState" | "catalystDates">>,
  ) {
    ensureSchema();
    const existing = db.prepare("SELECT * FROM asset_metadata WHERE asset_key = ?").get(assetKey) as PortfolioStoreRow | undefined;
    const updatedAt = nowIso();
    const next = {
      thesis: patch.thesis ?? (existing ? String(existing.thesis) : ""),
      theme: patch.theme ?? (existing ? String(existing.theme) : ""),
      themeState: patch.themeState ?? (existing ? String(existing.theme_state) : "HEALTHY"),
      assetState: patch.assetState ?? (existing ? String(existing.asset_state) : "HEALTHY"),
      catalystDates: patch.catalystDates !== undefined
        ? normalizeCatalystDates(patch.catalystDates)
        : normalizeCatalystDates(existing?.catalyst_dates),
      updatedAt,
    };
    db.prepare(
      `INSERT INTO asset_metadata (asset_key, thesis, theme, theme_state, asset_state, catalyst_dates, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(asset_key) DO UPDATE SET
         thesis = excluded.thesis,
         theme = excluded.theme,
         theme_state = excluded.theme_state,
         asset_state = excluded.asset_state,
         catalyst_dates = excluded.catalyst_dates,
         updated_at = excluded.updated_at`,
    ).run(assetKey, next.thesis, next.theme, next.themeState, next.assetState, JSON.stringify(next.catalystDates), updatedAt);
    return rowToAsset({
      asset_key: assetKey,
      ...next,
      theme_state: next.themeState,
      asset_state: next.assetState,
      catalyst_dates: JSON.stringify(next.catalystDates),
    });
  }

  function updatePositionMetadata(
    positionIdValue: string,
    patch: Partial<Pick<PositionMetadataRecord, "positionState" | "evidenceFreshness" | "highestConviction" | "nextProof" | "invalidation">>,
  ) {
    ensureSchema();
    const existing = db.prepare("SELECT * FROM position_metadata WHERE position_id = ?").get(positionIdValue) as PortfolioStoreRow | undefined;
    const updatedAt = nowIso();
    const next = {
      positionState: patch.positionState ?? (existing ? String(existing.position_state) : "HEALTHY"),
      evidenceFreshness: patch.evidenceFreshness ?? (existing ? String(existing.evidence_freshness) : "UNKNOWN"),
      highestConviction: patch.highestConviction ?? (existing ? Boolean(existing.highest_conviction) : false),
      nextProof: patch.nextProof ?? (existing ? String(existing.next_proof) : ""),
      invalidation: patch.invalidation ?? (existing ? String(existing.invalidation) : ""),
      updatedAt,
    };
    db.prepare(
      `INSERT INTO position_metadata (position_id, position_state, evidence_freshness, highest_conviction, next_proof, invalidation, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(position_id) DO UPDATE SET
         position_state = excluded.position_state,
         evidence_freshness = excluded.evidence_freshness,
         highest_conviction = excluded.highest_conviction,
         next_proof = excluded.next_proof,
         invalidation = excluded.invalidation,
         updated_at = excluded.updated_at`,
    ).run(
      positionIdValue,
      next.positionState,
      next.evidenceFreshness,
      next.highestConviction ? 1 : 0,
      next.nextProof,
      next.invalidation,
      updatedAt,
    );
    return rowToPositionMeta({
      position_id: positionIdValue,
      position_state: next.positionState,
      evidence_freshness: next.evidenceFreshness,
      highest_conviction: next.highestConviction ? 1 : 0,
      next_proof: next.nextProof,
      invalidation: next.invalidation,
      updated_at: updatedAt,
    });
  }

  return {
    ensureSchema,
    readState,
    importFromFile,
    importParsedExport(sourceFilename: string, sourceFileMtime: string, sourceFileHash: string, parsed: import("@/importers/schwab/types").ParsedSchwabExport) {
      ensureSchema();
      const existing = readImportByHash(sourceFileHash);
      if (existing) {
        return {
          ok: true,
          skipped: true,
          reason: "duplicate_file",
          import: existing,
          state: readState(),
        };
      }
      return applyParsedImport(sourceFilename, sourceFileMtime, sourceFileHash, parsed);
    },
    importLatestFromDirectory,
    updateAssetMetadata,
    updatePositionMetadata,
  };
}

let activeStore: ReturnType<typeof createPortfolioStore> | null = null;

export function getPortfolioStore() {
  if (!activeStore) activeStore = createPortfolioStore();
  return activeStore;
}

export function resetPortfolioStore() {
  activeStore = null;
}
