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
  accountCashAndInvestments: real("account_cash_and_investments"),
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
  catalystDates: text("catalyst_dates").notNull().default("[]"),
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

export const tradeReviewFills = sqliteTable("trade_review_fills", {
  fillId: text("fill_id").primaryKey(),
  accountAddress: text("account_address").notNull(),
  marketId: text("market_id"),
  marketIdentityStatus: text("market_identity_status").notNull(),
  coin: text("coin").notNull(),
  side: text("side").notNull(),
  direction: text("direction"),
  price: real("price"),
  size: real("size"),
  startPosition: real("start_position"),
  closedPnl: real("closed_pnl"),
  fee: real("fee"),
  feeToken: text("fee_token"),
  occurredAt: text("occurred_at"),
  source: text("source").notNull(),
  rawJson: text("raw_json").notNull(),
  importedAt: text("imported_at").notNull(),
});

export const tradeReviewCampaigns = sqliteTable("trade_review_campaigns", {
  campaignId: text("campaign_id").primaryKey(),
  accountAddress: text("account_address").notNull(),
  marketId: text("market_id").notNull(),
  side: text("side").notNull(),
  openedAt: text("opened_at").notNull(),
  closedAt: text("closed_at"),
  reviewType: text("review_type").notNull(),
  dataCompleteness: text("data_completeness").notNull(),
  payloadJson: text("payload_json").notNull(),
  sourceUpdatedAt: text("source_updated_at").notNull(),
});

export const tradeReviewRecommendations = sqliteTable("trade_review_recommendations", {
  recommendationId: text("recommendation_id").primaryKey(),
  accountAddress: text("account_address").notNull(),
  marketId: text("market_id").notNull(),
  recordedAt: text("recorded_at").notNull(),
  strategyVersion: text("strategy_version").notNull(),
  action: text("action").notNull(),
  payloadJson: text("payload_json").notNull(),
  createdAt: text("created_at").notNull(),
});

export const tradeReviews = sqliteTable("trade_reviews", {
  campaignId: text("campaign_id").primaryKey(),
  reviewedAt: text("reviewed_at").notNull(),
  strategyVersion: text("strategy_version"),
  reviewType: text("review_type").notNull(),
  processClassification: text("process_classification").notNull(),
  processGrade: text("process_grade").notNull(),
  dataCompleteness: text("data_completeness").notNull(),
  payloadJson: text("payload_json").notNull(),
});

export const tradeReviewSyncLog = sqliteTable("trade_review_sync_log", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  syncedAt: text("synced_at").notNull(),
  source: text("source").notNull(),
  fillsSeen: integer("fills_seen").notNull(),
  detailsJson: text("details_json").notNull(),
});

export const tradeReviewCandles = sqliteTable("trade_review_candles", {
  marketId: text("market_id").notNull(),
  interval: text("interval").notNull(),
  startedAt: text("started_at").notNull(),
  closedAt: text("closed_at").notNull(),
  payloadJson: text("payload_json").notNull(),
  importedAt: text("imported_at").notNull(),
});

export const perpDecisionJournal = sqliteTable("perp_decision_journal", {
  decisionId: text("decision_id").primaryKey(),
  accountAddress: text("account_address").notNull(),
  marketId: text("market_id").notNull(),
  side: text("side").notNull(),
  campaignId: text("campaign_id"),
  recordedAt: text("recorded_at").notNull(),
  validFrom: text("valid_from").notNull(),
  expiresAt: text("expires_at"),
  strategyVersion: text("strategy_version").notNull(),
  strategyConfigVersion: text("strategy_config_version").notNull(),
  action: text("action").notNull(),
  fingerprint: text("fingerprint").notNull(),
  payloadJson: text("payload_json").notNull(),
  createdAt: text("created_at").notNull(),
});

export const tradeReviewsV2 = sqliteTable("trade_reviews_v2", {
  reviewId: text("review_id").primaryKey(),
  campaignId: text("campaign_id").notNull(),
  reviewedAt: text("reviewed_at").notNull(),
  strategyVersion: text("strategy_version"),
  strategyConfigVersion: text("strategy_config_version"),
  reviewType: text("review_type").notNull(),
  processClassification: text("process_classification").notNull(),
  processGrade: text("process_grade").notNull(),
  dataCompleteness: text("data_completeness").notNull(),
  inputFingerprint: text("input_fingerprint").notNull(),
  payloadJson: text("payload_json").notNull(),
});

export const tradeReviewEventLinks = sqliteTable("trade_review_event_links", {
  tradeEventId: text("trade_event_id").primaryKey(),
  recommendationId: text("recommendation_id").notNull(),
  linkedAt: text("linked_at").notNull(),
});
