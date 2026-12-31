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

export const lab1000xScopes = sqliteTable("lab1000x_scopes", {
  id: text("id").primaryKey(),
  mode: text("mode").notNull(),
  network: text("network").notNull(),
  accountAddress: text("account_address"),
  policyId: text("policy_id").notNull(),
  policyDigest: text("policy_digest").notNull(),
  configDigest: text("config_digest").notNull(),
  adoptionStatus: text("adoption_status").notNull(),
  revision: integer("revision").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const lab1000xAccountState = sqliteTable("lab1000x_account_state", {
  scopeId: text("scope_id").primaryKey(),
  highWaterNav: real("high_water_nav"),
  lockedMilestone: real("locked_milestone"),
  dayLatchDay: text("day_latch_day"),
  dayLatchFraction: real("day_latch_fraction"),
  dayLatchDollarCeiling: real("day_latch_dollar_ceiling"),
  weekId: text("week_id"),
  weekOpenTradingEquity: real("week_open_trading_equity"),
  weeklyLockUntil: text("weekly_lock_until"),
  weeklyBreachWeek: text("weekly_breach_week"),
  protectionAckMilestone: real("protection_ack_milestone"),
  humanRecovery: integer("human_recovery").notNull(),
  paperTradingEquity: real("paper_trading_equity").notNull(),
  revision: integer("revision").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const lab1000xSnapshots = sqliteTable("lab1000x_snapshots", {
  id: text("id").primaryKey(),
  scopeId: text("scope_id").notNull(),
  network: text("network").notNull(),
  marketId: text("market_id").notNull(),
  dex: text("dex").notNull(),
  coin: text("coin").notNull(),
  displaySymbol: text("display_symbol").notNull(),
  asOf: text("as_of"),
  accountAsOf: text("account_as_of"),
  payloadJson: text("payload_json").notNull(),
  coverageJson: text("coverage_json").notNull(),
  digest: text("digest").notNull(),
  createdAt: text("created_at").notNull(),
});

export const lab1000xCampaigns = sqliteTable("lab1000x_campaigns", {
  id: text("id").primaryKey(),
  scopeId: text("scope_id").notNull(),
  state: text("state").notNull(),
  symbol: text("symbol").notNull(),
  marketId: text("market_id").notNull(),
  dex: text("dex").notNull(),
  coin: text("coin").notNull(),
  displaySymbol: text("display_symbol").notNull(),
  side: text("side").notNull(),
  setup: text("setup").notNull(),
  thesisId: text("thesis_id").notNull(),
  thesis: text("thesis").notNull(),
  theme: text("theme").notNull(),
  provider: text("provider"),
  revision: integer("revision").notNull(),
  createdAt: text("created_at").notNull(),
  armedAt: text("armed_at"),
  closedAt: text("closed_at"),
  planId: text("plan_id"),
  authorizedR0: real("authorized_r0"),
  stopPrice: real("stop_price"),
  quantity: real("quantity"),
  exitReason: text("exit_reason"),
  signalCandleMs: integer("signal_candle_ms"),
  actualNetPnl: real("actual_net_pnl"),
  appliedNetPnl: real("applied_net_pnl"),
  reserved: integer("reserved").notNull(),
  paper: integer("paper").notNull(),
  operatorReportedStop: real("operator_reported_stop"),
});

export const lab1000xPlans = sqliteTable("lab1000x_plans", {
  id: text("id").primaryKey(),
  campaignId: text("campaign_id").notNull(),
  scopeId: text("scope_id").notNull(),
  revision: integer("revision").notNull(),
  proposalJson: text("proposal_json").notNull(),
  proposalHash: text("proposal_hash").notNull(),
  createdAt: text("created_at").notNull(),
});

export const lab1000xChecks = sqliteTable("lab1000x_checks", {
  id: text("id").primaryKey(),
  planId: text("plan_id").notNull(),
  campaignId: text("campaign_id").notNull(),
  scopeId: text("scope_id").notNull(),
  snapshotId: text("snapshot_id").notNull(),
  planRevision: integer("plan_revision").notNull(),
  assessmentJson: text("assessment_json").notNull(),
  ticketPreviewJson: text("ticket_preview_json").notNull(),
  ticketDigest: text("ticket_digest").notNull(),
  policyDigest: text("policy_digest").notNull(),
  configDigest: text("config_digest").notNull(),
  snapshotDigest: text("snapshot_digest").notNull(),
  allowed: integer("allowed").notNull(),
  persistedAccount: integer("persisted_account").notNull(),
  valid: integer("valid").notNull(),
  createdAt: text("created_at").notNull(),
});

export const lab1000xArmReceipts = sqliteTable("lab1000x_arm_receipts", {
  id: text("id").primaryKey(),
  planId: text("plan_id").notNull(),
  checkId: text("check_id").notNull(),
  campaignId: text("campaign_id").notNull(),
  scopeId: text("scope_id").notNull(),
  snapshotId: text("snapshot_id").notNull(),
  proposalHash: text("proposal_hash").notNull(),
  receiptHash: text("receipt_hash").notNull(),
  canonicalBytes: text("canonical_bytes").notNull(),
  serializerVersion: text("serializer_version").notNull(),
  ticketJson: text("ticket_json").notNull(),
  ticketText: text("ticket_text").notNull(),
  confirmation: text("confirmation").notNull(),
  idempotencyKey: text("idempotency_key").notNull(),
  createdAt: text("created_at").notNull(),
});

export const lab1000xEvents = sqliteTable("lab1000x_events", {
  id: text("id").primaryKey(),
  scopeId: text("scope_id").notNull(),
  campaignId: text("campaign_id"),
  kind: text("kind").notNull(),
  payloadJson: text("payload_json").notNull(),
  createdAt: text("created_at").notNull(),
});

export const lab1000xViolations = sqliteTable("lab1000x_violations", {
  id: text("id").primaryKey(),
  scopeId: text("scope_id").notNull(),
  campaignId: text("campaign_id"),
  rule: text("rule").notNull(),
  command: text("command").notNull(),
  detail: text("detail").notNull(),
  createdAt: text("created_at").notNull(),
});

export const lab1000xOperatorReports = sqliteTable("lab1000x_operator_reports", {
  id: text("id").primaryKey(),
  scopeId: text("scope_id").notNull(),
  campaignId: text("campaign_id").notNull(),
  reportId: text("report_id").notNull(),
  termsHash: text("terms_hash").notNull(),
  resultJson: text("result_json").notNull(),
  createdAt: text("created_at").notNull(),
});

export const lab1000xCashflows = sqliteTable("lab1000x_cashflows", {
  id: text("id").primaryKey(),
  scopeId: text("scope_id").notNull(),
  kind: text("kind").notNull(),
  amount: real("amount").notNull(),
  note: text("note").notNull(),
  createdAt: text("created_at").notNull(),
});

export const lab1000xMilestones = sqliteTable("lab1000x_milestones", {
  id: text("id").primaryKey(),
  scopeId: text("scope_id").notNull(),
  milestone: real("milestone").notNull(),
  lockedAt: text("locked_at").notNull(),
  protectedFloor: real("protected_floor").notNull(),
  milestoneBasis: real("milestone_basis").notNull(),
  campaignNav: real("campaign_nav").notNull(),
});

export const lab1000xJevCollections = sqliteTable("lab1000x_jev_collections", {
  id: text("id").primaryKey(),
  scopeId: text("scope_id").notNull(),
  snapshotId: text("snapshot_id"),
  network: text("network").notNull(),
  marketId: text("market_id").notNull(),
  dex: text("dex").notNull(),
  coin: text("coin").notNull(),
  status: text("status").notNull(),
  requestHash: text("request_hash").notNull(),
  requestJson: text("request_json").notNull(),
  providerVersion: text("provider_version"),
  responseJson: text("response_json"),
  error: text("error"),
  collectedAt: text("collected_at").notNull(),
});

export const lab1000xAssessments = sqliteTable("lab1000x_assessments", {
  id: text("id").primaryKey(),
  analysisId: text("analysis_id").notNull().unique(),
  scopeId: text("scope_id").notNull(),
  snapshotId: text("snapshot_id").notNull(),
  network: text("network").notNull(),
  marketId: text("market_id").notNull(),
  dex: text("dex").notNull(),
  coin: text("coin").notNull(),
  analysisState: text("analysis_state").notNull(),
  episodeBarOpen: text("episode_bar_open"),
  marketEvidenceHash: text("market_evidence_hash").notNull(),
  assessmentJson: text("assessment_json").notNull(),
  policyId: text("policy_id").notNull(),
  schemaVersion: text("schema_version").notNull(),
  createdAt: text("created_at").notNull(),
});

export const lab1000xJevObservations = sqliteTable("lab1000x_jev_observations", {
  id: text("id").primaryKey(),
  observationKey: text("observation_key").notNull().unique(),
  assessmentId: text("assessment_id").notNull(),
  analysisId: text("analysis_id").notNull(),
  snapshotId: text("snapshot_id").notNull(),
  scopeId: text("scope_id").notNull(),
  network: text("network").notNull(),
  marketId: text("market_id").notNull(),
  dex: text("dex").notNull(),
  coin: text("coin").notNull(),
  episodeBarOpen: text("episode_bar_open"),
  marketEvidenceHash: text("market_evidence_hash").notNull(),
  requestHash: text("request_hash").notNull(),
  snapshotDigest: text("snapshot_digest").notNull(),
  policyId: text("policy_id").notNull(),
  policyDigest: text("policy_digest").notNull(),
  schemaVersion: text("schema_version").notNull(),
  rubricVersion: text("rubric_version").notNull(),
  requestedModel: text("requested_model").notNull(),
  resolvedModel: text("resolved_model"),
  analysisState: text("analysis_state").notNull(),
  candidateSetup: text("candidate_setup"),
  candidateSide: text("candidate_side"),
  campaignId: text("campaign_id"),
  outcomeJson: text("outcome_json"),
  answersJson: text("answers_json").notNull(),
  availabilityJson: text("availability_json").notNull(),
  collectionStatus: text("collection_status").notNull(),
  evidenceAsOf: text("evidence_as_of"),
  collectedAt: text("collected_at").notNull(),
  responseJson: text("response_json"),
  error: text("error"),
});

export const lab1000xJevLinks = sqliteTable("lab1000x_jev_links", {
  id: text("id").primaryKey(),
  observationId: text("observation_id").notNull(),
  observationKey: text("observation_key").notNull(),
  scopeId: text("scope_id").notNull(),
  snapshotId: text("snapshot_id").notNull(),
  analysisId: text("analysis_id").notNull(),
  assessmentId: text("assessment_id"),
  campaignId: text("campaign_id"),
  requestHash: text("request_hash"),
  collectedAt: text("collected_at").notNull(),
});

export const lab1000xJevAttempts = sqliteTable("lab1000x_jev_attempts", {
  id: text("id").primaryKey(),
  scopeId: text("scope_id").notNull(),
  snapshotId: text("snapshot_id"),
  analysisId: text("analysis_id"),
  status: text("status").notNull(),
  requestHash: text("request_hash"),
  error: text("error"),
  collectedAt: text("collected_at").notNull(),
});

export const lab1000xOiSamples = sqliteTable("lab1000x_oi_samples", {
  id: text("id").primaryKey(),
  scopeId: text("scope_id").notNull(),
  network: text("network").notNull(),
  marketId: text("market_id").notNull(),
  dex: text("dex").notNull(),
  oi: real("oi").notNull(),
  sampledAt: text("sampled_at").notNull(),
});
