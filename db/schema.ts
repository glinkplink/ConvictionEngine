import { integer, real, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const snapshots = sqliteTable("snapshots", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  snapshotAt: text("snapshot_at").notNull(),
  previousSnapshotAt: text("previous_snapshot_at"),
  trigger: text("trigger").notNull().default("seed"),
  payloadJson: text("payload_json").notNull(),
  createdAt: text("created_at").notNull(),
});

export const applicationState = sqliteTable("application_state", {
  key: text("key").primaryKey(),
  valueJson: text("value_json").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const portfolioImports = sqliteTable("portfolio_imports", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  sourceFilename: text("source_filename").notNull(),
  sourceFileMtime: text("source_file_mtime").notNull(),
  sourceFileHash: text("source_file_hash").notNull(),
  importedAt: text("imported_at").notNull(),
  snapshotUpdatedAt: text("snapshot_updated_at"),
  account: text("account").notNull().default("IRA"),
  rowsParsed: integer("rows_parsed").notNull(),
  positionsImported: integer("positions_imported").notNull(),
  rowsIgnored: integer("rows_ignored").notNull(),
  warningsJson: text("warnings_json").notNull().default("[]"),
  status: text("status").notNull(),
  errorMessage: text("error_message"),
  reconciliationJson: text("reconciliation_json"),
  portfolioNav: real("portfolio_nav"),
});

export const portfolioPositions = sqliteTable("portfolio_positions", {
  id: text("id").primaryKey(),
  account: text("account").notNull(),
  importId: integer("import_id").notNull(),
  assetKey: text("asset_key").notNull(),
  brokerageSymbol: text("brokerage_symbol").notNull(),
  description: text("description"),
  instrumentType: text("instrument_type").notNull(),
  quantity: real("quantity").notNull(),
  side: text("side").notNull().default("long"),
  averageCost: real("average_cost"),
  currentPrice: real("current_price"),
  marketValue: real("market_value"),
  unrealizedPnl: real("unrealized_pnl"),
  unrealizedPnlPct: real("unrealized_pnl_pct"),
  holdingsPct: real("holdings_pct"),
  underlying: text("underlying"),
  optionType: text("option_type"),
  strike: real("strike"),
  expiration: text("expiration"),
  contracts: real("contracts"),
  displayInstrument: text("display_instrument").notNull(),
  sourceUpdatedAt: text("source_updated_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const assetMetadata = sqliteTable("asset_metadata", {
  assetKey: text("asset_key").primaryKey(),
  thesis: text("thesis").notNull().default(""),
  theme: text("theme").notNull().default(""),
  themeState: text("theme_state").notNull().default("HEALTHY"),
  assetState: text("asset_state").notNull().default("HEALTHY"),
  updatedAt: text("updated_at").notNull(),
});

export const positionMetadata = sqliteTable("position_metadata", {
  positionId: text("position_id").primaryKey(),
  positionState: text("position_state").notNull().default("HEALTHY"),
  evidenceFreshness: text("evidence_freshness").notNull().default("UNKNOWN"),
  highestConviction: integer("highest_conviction", { mode: "boolean" }).notNull().default(false),
  nextProof: text("next_proof").notNull().default(""),
  invalidation: text("invalidation").notNull().default(""),
  updatedAt: text("updated_at").notNull(),
});
