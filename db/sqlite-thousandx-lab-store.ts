import Database from "better-sqlite3";

import { getSqliteDatabase } from "@/db/sqlite-connection";
import type {
  AccountStateRow, CampaignRow, CashflowRow, CheckRow, EventRow, JevAttemptRow, JevCollectionRow, JevObservationLinkRow, JevObservationRow, LabAssessmentRow, LabStore, MilestoneRow, OiSampleRow, OperatorReportRow, PlanRow, ReceiptRow, ScopeRow, SnapshotRow, ViolationRow,
} from "@/db/thousandx-lab-store";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS lab1000x_scopes (
  id TEXT PRIMARY KEY,
  mode TEXT NOT NULL,
  network TEXT NOT NULL,
  account_address TEXT,
  policy_id TEXT NOT NULL,
  policy_digest TEXT NOT NULL,
  config_digest TEXT NOT NULL,
  adoption_status TEXT NOT NULL,
  revision INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS lab1000x_account_state (
  scope_id TEXT PRIMARY KEY,
  high_water_nav REAL,
  locked_milestone REAL,
  day_latch_day TEXT,
  day_latch_fraction REAL,
  day_latch_dollar_ceiling REAL,
  week_id TEXT,
  week_open_trading_equity REAL,
  weekly_lock_until TEXT,
  weekly_breach_week TEXT,
  protection_ack_milestone REAL,
  human_recovery INTEGER NOT NULL DEFAULT 0,
  paper_trading_equity REAL NOT NULL,
  revision INTEGER NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS lab1000x_snapshots (
  id TEXT PRIMARY KEY,
  scope_id TEXT NOT NULL,
  network TEXT NOT NULL,
  market_id TEXT NOT NULL,
  dex TEXT NOT NULL,
  coin TEXT NOT NULL,
  display_symbol TEXT NOT NULL,
  as_of TEXT,
  account_as_of TEXT,
  payload_json TEXT NOT NULL,
  coverage_json TEXT NOT NULL,
  digest TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS lab1000x_campaigns (
  id TEXT PRIMARY KEY,
  scope_id TEXT NOT NULL,
  state TEXT NOT NULL,
  symbol TEXT NOT NULL,
  market_id TEXT NOT NULL,
  dex TEXT NOT NULL,
  coin TEXT NOT NULL,
  display_symbol TEXT NOT NULL,
  side TEXT NOT NULL,
  setup TEXT NOT NULL,
  thesis_id TEXT NOT NULL,
  thesis TEXT NOT NULL,
  theme TEXT NOT NULL,
  provider TEXT,
  revision INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  armed_at TEXT,
  closed_at TEXT,
  plan_id TEXT,
  authorized_r0 REAL,
  stop_price REAL,
  quantity REAL,
  exit_reason TEXT,
  signal_candle_ms INTEGER,
  actual_net_pnl REAL,
  applied_net_pnl REAL,
  reserved INTEGER NOT NULL DEFAULT 0,
  paper INTEGER NOT NULL,
  operator_reported_stop REAL
);
CREATE TABLE IF NOT EXISTS lab1000x_plans (
  id TEXT PRIMARY KEY,
  campaign_id TEXT NOT NULL,
  scope_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  proposal_json TEXT NOT NULL,
  proposal_hash TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS lab1000x_checks (
  id TEXT PRIMARY KEY,
  plan_id TEXT NOT NULL,
  campaign_id TEXT NOT NULL,
  scope_id TEXT NOT NULL,
  snapshot_id TEXT NOT NULL,
  plan_revision INTEGER NOT NULL,
  assessment_json TEXT NOT NULL,
  ticket_preview_json TEXT NOT NULL,
  ticket_digest TEXT NOT NULL,
  policy_digest TEXT NOT NULL,
  config_digest TEXT NOT NULL,
  snapshot_digest TEXT NOT NULL,
  allowed INTEGER NOT NULL,
  persisted_account INTEGER NOT NULL,
  valid INTEGER NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS lab1000x_arm_receipts (
  id TEXT PRIMARY KEY,
  plan_id TEXT NOT NULL,
  check_id TEXT NOT NULL,
  campaign_id TEXT NOT NULL,
  scope_id TEXT NOT NULL,
  snapshot_id TEXT NOT NULL,
  proposal_hash TEXT NOT NULL,
  receipt_hash TEXT NOT NULL,
  canonical_bytes TEXT NOT NULL,
  serializer_version TEXT NOT NULL,
  ticket_json TEXT NOT NULL,
  ticket_text TEXT NOT NULL,
  confirmation TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS lab1000x_events (
  id TEXT PRIMARY KEY,
  scope_id TEXT NOT NULL,
  campaign_id TEXT,
  kind TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS lab1000x_violations (
  id TEXT PRIMARY KEY,
  scope_id TEXT NOT NULL,
  campaign_id TEXT,
  rule TEXT NOT NULL,
  command TEXT NOT NULL,
  detail TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS lab1000x_cashflows (
  id TEXT PRIMARY KEY,
  scope_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  amount REAL NOT NULL,
  note TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS lab1000x_milestones (
  id TEXT PRIMARY KEY,
  scope_id TEXT NOT NULL,
  milestone REAL NOT NULL,
  locked_at TEXT NOT NULL,
  protected_floor REAL NOT NULL,
  milestone_basis REAL NOT NULL,
  campaign_nav REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS lab1000x_oi_samples (
  id TEXT PRIMARY KEY,
  scope_id TEXT NOT NULL,
  network TEXT NOT NULL,
  market_id TEXT NOT NULL,
  dex TEXT NOT NULL,
  oi REAL NOT NULL,
  sampled_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS lab1000x_arm_idempotency ON lab1000x_arm_receipts(scope_id, idempotency_key);
CREATE UNIQUE INDEX IF NOT EXISTS lab1000x_milestone_lock ON lab1000x_milestones(scope_id, milestone);
CREATE INDEX IF NOT EXISTS lab1000x_campaigns_scope ON lab1000x_campaigns(scope_id, state);
CREATE INDEX IF NOT EXISTS lab1000x_oi_market ON lab1000x_oi_samples(network, market_id, sampled_at);
CREATE TABLE IF NOT EXISTS lab1000x_jev_collections (
  id TEXT PRIMARY KEY,
  scope_id TEXT NOT NULL,
  snapshot_id TEXT,
  network TEXT NOT NULL,
  market_id TEXT NOT NULL,
  dex TEXT NOT NULL,
  coin TEXT NOT NULL,
  status TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  request_json TEXT NOT NULL,
  provider_version TEXT,
  response_json TEXT,
  error TEXT,
  collected_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS lab1000x_assessments (
  id TEXT PRIMARY KEY,
  analysis_id TEXT NOT NULL UNIQUE,
  scope_id TEXT NOT NULL,
  snapshot_id TEXT NOT NULL,
  network TEXT NOT NULL,
  market_id TEXT NOT NULL,
  dex TEXT NOT NULL,
  coin TEXT NOT NULL,
  analysis_state TEXT NOT NULL,
  episode_bar_open TEXT,
  market_evidence_hash TEXT NOT NULL,
  assessment_json TEXT NOT NULL,
  policy_id TEXT NOT NULL,
  schema_version TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS lab1000x_jev_observations (
  id TEXT PRIMARY KEY,
  observation_key TEXT NOT NULL UNIQUE,
  assessment_id TEXT NOT NULL,
  analysis_id TEXT NOT NULL,
  snapshot_id TEXT NOT NULL,
  scope_id TEXT NOT NULL,
  network TEXT NOT NULL,
  market_id TEXT NOT NULL,
  dex TEXT NOT NULL,
  coin TEXT NOT NULL,
  episode_bar_open TEXT,
  market_evidence_hash TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  snapshot_digest TEXT NOT NULL,
  policy_id TEXT NOT NULL,
  policy_digest TEXT NOT NULL,
  schema_version TEXT NOT NULL,
  rubric_version TEXT NOT NULL,
  requested_model TEXT NOT NULL,
  resolved_model TEXT,
  analysis_state TEXT NOT NULL,
  candidate_setup TEXT,
  candidate_side TEXT,
  campaign_id TEXT,
  outcome_json TEXT,
  answers_json TEXT NOT NULL,
  availability_json TEXT NOT NULL,
  collection_status TEXT NOT NULL,
  evidence_as_of TEXT,
  collected_at TEXT NOT NULL,
  response_json TEXT,
  error TEXT
);
CREATE TABLE IF NOT EXISTS lab1000x_jev_links (
  id TEXT PRIMARY KEY,
  observation_id TEXT NOT NULL,
  observation_key TEXT NOT NULL,
  scope_id TEXT NOT NULL,
  snapshot_id TEXT NOT NULL,
  analysis_id TEXT NOT NULL,
  assessment_id TEXT,
  campaign_id TEXT,
  request_hash TEXT,
  collected_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS lab1000x_jev_link_request ON lab1000x_jev_links(observation_key, scope_id, snapshot_id, analysis_id);
CREATE TABLE IF NOT EXISTS lab1000x_jev_attempts (
  id TEXT PRIMARY KEY,
  scope_id TEXT NOT NULL,
  snapshot_id TEXT,
  analysis_id TEXT,
  status TEXT NOT NULL,
  request_hash TEXT,
  error TEXT,
  collected_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS lab1000x_operator_reports (
  id TEXT PRIMARY KEY,
  scope_id TEXT NOT NULL,
  campaign_id TEXT NOT NULL,
  report_id TEXT NOT NULL,
  terms_hash TEXT NOT NULL,
  result_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS lab1000x_operator_report_identity ON lab1000x_operator_reports(scope_id, report_id);
CREATE INDEX IF NOT EXISTS lab1000x_snapshots_scope ON lab1000x_snapshots(scope_id, created_at);
CREATE INDEX IF NOT EXISTS lab1000x_events_scope ON lab1000x_events(scope_id, created_at);
CREATE INDEX IF NOT EXISTS lab1000x_events_campaign ON lab1000x_events(campaign_id);
CREATE INDEX IF NOT EXISTS lab1000x_checks_scope ON lab1000x_checks(scope_id);
CREATE INDEX IF NOT EXISTS lab1000x_checks_campaign ON lab1000x_checks(campaign_id, created_at);
CREATE INDEX IF NOT EXISTS lab1000x_plans_scope ON lab1000x_plans(scope_id);
CREATE INDEX IF NOT EXISTS lab1000x_plans_campaign ON lab1000x_plans(campaign_id, revision);
CREATE INDEX IF NOT EXISTS lab1000x_cashflows_scope ON lab1000x_cashflows(scope_id, created_at);
CREATE INDEX IF NOT EXISTS lab1000x_violations_scope ON lab1000x_violations(scope_id, created_at);
CREATE INDEX IF NOT EXISTS lab1000x_violations_campaign ON lab1000x_violations(campaign_id);
`;

type Row = Record<string, unknown>;

function num(value: unknown): number | null {
  return typeof value === "number" ? value : null;
}

function str(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

export class SqliteThousandXLabStore implements LabStore {
  private readonly db: Database.Database;
  constructor(db: Database.Database) {
    this.db = db;
    this.db.pragma("busy_timeout = 8000");
  }

  ensureSchema(): void {
    this.db.exec(SCHEMA);
    const columns = this.db.prepare("PRAGMA table_info(lab1000x_campaigns)").all() as Array<{ name: string }>;
    if (!columns.some((column) => column.name === "applied_net_pnl")) this.db.exec("ALTER TABLE lab1000x_campaigns ADD COLUMN applied_net_pnl REAL");
    const observationColumns = this.db.prepare("PRAGMA table_info(lab1000x_jev_observations)").all() as Array<{ name: string }>;
    if (!observationColumns.some((column) => column.name === "response_json")) this.db.exec("ALTER TABLE lab1000x_jev_observations ADD COLUMN response_json TEXT");
    this.db.exec(`INSERT INTO lab1000x_jev_links (id, observation_id, observation_key, scope_id, snapshot_id, analysis_id, assessment_id, campaign_id, request_hash, collected_at)
      SELECT id, id, observation_key, scope_id, snapshot_id, analysis_id, assessment_id, campaign_id, request_hash, collected_at
      FROM lab1000x_jev_observations
      WHERE NOT EXISTS (
        SELECT 1 FROM lab1000x_jev_links
        WHERE lab1000x_jev_links.observation_key = lab1000x_jev_observations.observation_key
          AND lab1000x_jev_links.scope_id = lab1000x_jev_observations.scope_id
          AND lab1000x_jev_links.snapshot_id = lab1000x_jev_observations.snapshot_id
          AND lab1000x_jev_links.analysis_id = lab1000x_jev_observations.analysis_id
      )`);
  }

  transaction<T>(fn: () => T): T {
    return this.db.transaction(fn).immediate();
  }

  insertScope(row: ScopeRow): void {
    this.db.prepare(`INSERT INTO lab1000x_scopes (id,mode,network,account_address,policy_id,policy_digest,config_digest,adoption_status,revision,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
      .run(row.id, row.mode, row.network, row.accountAddress, row.policyId, row.policyDigest, row.configDigest, row.adoptionStatus, row.revision, row.createdAt, row.updatedAt);
  }

  listScopes(): ScopeRow[] {
    return mapRows(this.db.prepare("SELECT * FROM lab1000x_scopes ORDER BY created_at").all(), scope);
  }

  getScope(id: string): ScopeRow | null {
    return maybe(this.db.prepare("SELECT * FROM lab1000x_scopes WHERE id=?").get(id), scope);
  }

  insertAccount(row: AccountStateRow): void {
    this.db.prepare(`INSERT INTO lab1000x_account_state (scope_id,high_water_nav,locked_milestone,day_latch_day,day_latch_fraction,day_latch_dollar_ceiling,week_id,week_open_trading_equity,weekly_lock_until,weekly_breach_week,protection_ack_milestone,human_recovery,paper_trading_equity,revision,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(row.scopeId, row.highWaterNav, row.lockedMilestone, row.dayLatchDay, row.dayLatchFraction, row.dayLatchDollarCeiling, row.weekId, row.weekOpenTradingEquity, row.weeklyLockUntil, row.weeklyBreachWeek, row.protectionAckMilestone, row.humanRecovery, row.paperTradingEquity, row.revision, row.updatedAt);
  }

  getAccount(scopeId: string): AccountStateRow | null {
    return maybe(this.db.prepare("SELECT * FROM lab1000x_account_state WHERE scope_id=?").get(scopeId), account);
  }

  updateAccount(row: AccountStateRow, expectedRevision: number): boolean {
    const result = this.db.prepare(`UPDATE lab1000x_account_state SET high_water_nav=?,locked_milestone=?,day_latch_day=?,day_latch_fraction=?,day_latch_dollar_ceiling=?,week_id=?,week_open_trading_equity=?,weekly_lock_until=?,weekly_breach_week=?,protection_ack_milestone=?,human_recovery=?,paper_trading_equity=?,revision=?,updated_at=? WHERE scope_id=? AND revision=?`)
      .run(row.highWaterNav, row.lockedMilestone, row.dayLatchDay, row.dayLatchFraction, row.dayLatchDollarCeiling, row.weekId, row.weekOpenTradingEquity, row.weeklyLockUntil, row.weeklyBreachWeek, row.protectionAckMilestone, row.humanRecovery, row.paperTradingEquity, row.revision, row.updatedAt, row.scopeId, expectedRevision);
    return result.changes === 1;
  }

  insertSnapshot(row: SnapshotRow): void {
    this.db.prepare(`INSERT INTO lab1000x_snapshots (id,scope_id,network,market_id,dex,coin,display_symbol,as_of,account_as_of,payload_json,coverage_json,digest,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(row.id, row.scopeId, row.network, row.marketId, row.dex, row.coin, row.displaySymbol, row.asOf, row.accountAsOf, row.payloadJson, row.coverageJson, row.digest, row.createdAt);
  }

  getSnapshot(id: string): SnapshotRow | null {
    return maybe(this.db.prepare("SELECT * FROM lab1000x_snapshots WHERE id=?").get(id), snapshot);
  }

  listSnapshots(scopeId: string): SnapshotRow[] {
    return mapRows(this.db.prepare("SELECT * FROM lab1000x_snapshots WHERE scope_id=? ORDER BY created_at").all(scopeId), snapshot);
  }

  listSnapshotSummaries(scopeId: string): Array<Omit<SnapshotRow, "payloadJson" | "coverageJson">> {
    return mapRows(this.db.prepare("SELECT id, scope_id, network, market_id, dex, coin, display_symbol, as_of, account_as_of, digest, created_at FROM lab1000x_snapshots WHERE scope_id=? ORDER BY created_at").all(scopeId), snapshotSummary);
  }

  latestSnapshot(scopeId: string): SnapshotRow | null {
    return maybe(this.db.prepare("SELECT * FROM lab1000x_snapshots WHERE scope_id=? ORDER BY created_at DESC LIMIT 1").get(scopeId), snapshot);
  }

  insertCampaign(row: CampaignRow): void {
    this.db.prepare(`INSERT INTO lab1000x_campaigns (id,scope_id,state,symbol,market_id,dex,coin,display_symbol,side,setup,thesis_id,thesis,theme,provider,revision,created_at,armed_at,closed_at,plan_id,authorized_r0,stop_price,quantity,exit_reason,signal_candle_ms,actual_net_pnl,applied_net_pnl,reserved,paper,operator_reported_stop) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(row.id, row.scopeId, row.state, row.symbol, row.marketId, row.dex, row.coin, row.displaySymbol, row.side, row.setup, row.thesisId, row.thesis, row.theme, row.provider, row.revision, row.createdAt, row.armedAt, row.closedAt, row.planId, row.authorizedR0, row.stopPrice, row.quantity, row.exitReason, row.signalCandleMs, row.actualNetPnl, row.appliedNetPnl, row.reserved, row.paper, row.operatorReportedStop);
  }

  updateCampaign(row: CampaignRow, expectedRevision: number): boolean {
    const result = this.db.prepare(`UPDATE lab1000x_campaigns SET state=?,side=?,setup=?,thesis_id=?,thesis=?,theme=?,provider=?,revision=?,armed_at=?,closed_at=?,plan_id=?,authorized_r0=?,stop_price=?,quantity=?,exit_reason=?,signal_candle_ms=?,actual_net_pnl=?,applied_net_pnl=?,reserved=?,operator_reported_stop=? WHERE id=? AND revision=?`)
      .run(row.state, row.side, row.setup, row.thesisId, row.thesis, row.theme, row.provider, row.revision, row.armedAt, row.closedAt, row.planId, row.authorizedR0, row.stopPrice, row.quantity, row.exitReason, row.signalCandleMs, row.actualNetPnl, row.appliedNetPnl, row.reserved, row.operatorReportedStop, row.id, expectedRevision);
    return result.changes === 1;
  }

  getCampaign(id: string): CampaignRow | null {
    return maybe(this.db.prepare("SELECT * FROM lab1000x_campaigns WHERE id=?").get(id), campaign);
  }

  listCampaigns(scopeId: string): CampaignRow[] {
    return mapRows(this.db.prepare("SELECT * FROM lab1000x_campaigns WHERE scope_id=? ORDER BY created_at").all(scopeId), campaign);
  }

  insertPlan(row: PlanRow): void {
    this.db.prepare(`INSERT INTO lab1000x_plans (id,campaign_id,scope_id,revision,proposal_json,proposal_hash,created_at) VALUES (?,?,?,?,?,?,?)`)
      .run(row.id, row.campaignId, row.scopeId, row.revision, row.proposalJson, row.proposalHash, row.createdAt);
  }

  latestPlan(campaignId: string): PlanRow | null {
    return maybe(this.db.prepare("SELECT * FROM lab1000x_plans WHERE campaign_id=? ORDER BY revision DESC LIMIT 1").get(campaignId), plan);
  }

  getPlan(id: string): PlanRow | null {
    return maybe(this.db.prepare("SELECT * FROM lab1000x_plans WHERE id=?").get(id), plan);
  }

  insertCheck(row: CheckRow): void {
    this.db.prepare(`INSERT INTO lab1000x_checks (id,plan_id,campaign_id,scope_id,snapshot_id,plan_revision,assessment_json,ticket_preview_json,ticket_digest,policy_digest,config_digest,snapshot_digest,allowed,persisted_account,valid,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(row.id, row.planId, row.campaignId, row.scopeId, row.snapshotId, row.planRevision, row.assessmentJson, row.ticketPreviewJson, row.ticketDigest, row.policyDigest, row.configDigest, row.snapshotDigest, row.allowed, row.persistedAccount, row.valid, row.createdAt);
  }

  invalidateChecks(campaignId: string): void {
    this.db.prepare("UPDATE lab1000x_checks SET valid=0 WHERE campaign_id=?").run(campaignId);
  }

  getCheck(id: string): CheckRow | null {
    return maybe(this.db.prepare("SELECT * FROM lab1000x_checks WHERE id=?").get(id), check);
  }

  latestCheck(campaignId: string): CheckRow | null {
    return maybe(this.db.prepare("SELECT * FROM lab1000x_checks WHERE campaign_id=? AND valid=1 ORDER BY created_at DESC LIMIT 1").get(campaignId), check);
  }

  insertReceipt(row: ReceiptRow): void {
    this.db.prepare(`INSERT INTO lab1000x_arm_receipts (id,plan_id,check_id,campaign_id,scope_id,snapshot_id,proposal_hash,receipt_hash,canonical_bytes,serializer_version,ticket_json,ticket_text,confirmation,idempotency_key,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(row.id, row.planId, row.checkId, row.campaignId, row.scopeId, row.snapshotId, row.proposalHash, row.receiptHash, row.canonicalBytes, row.serializerVersion, row.ticketJson, row.ticketText, row.confirmation, row.idempotencyKey, row.createdAt);
  }

  receiptByKey(scopeId: string, idempotencyKey: string): ReceiptRow | null {
    return maybe(this.db.prepare("SELECT * FROM lab1000x_arm_receipts WHERE scope_id=? AND idempotency_key=?").get(scopeId, idempotencyKey), receipt);
  }

  receiptForCampaign(campaignId: string): ReceiptRow | null {
    return maybe(this.db.prepare("SELECT * FROM lab1000x_arm_receipts WHERE campaign_id=? ORDER BY created_at DESC LIMIT 1").get(campaignId), receipt);
  }

  insertEvent(row: EventRow): void {
    this.db.prepare(`INSERT INTO lab1000x_events (id,scope_id,campaign_id,kind,payload_json,created_at) VALUES (?,?,?,?,?,?)`)
      .run(row.id, row.scopeId, row.campaignId, row.kind, row.payloadJson, row.createdAt);
  }

  listEvents(scopeId: string): EventRow[] {
    return mapRows(this.db.prepare("SELECT * FROM lab1000x_events WHERE scope_id=? ORDER BY created_at").all(scopeId), event);
  }

  insertViolation(row: ViolationRow): void {
    this.db.prepare(`INSERT INTO lab1000x_violations (id,scope_id,campaign_id,rule,command,detail,created_at) VALUES (?,?,?,?,?,?,?)`)
      .run(row.id, row.scopeId, row.campaignId, row.rule, row.command, row.detail, row.createdAt);
  }

  listViolations(scopeId: string): ViolationRow[] {
    return mapRows(this.db.prepare("SELECT * FROM lab1000x_violations WHERE scope_id=? ORDER BY created_at").all(scopeId), violation);
  }

  insertCashflow(row: CashflowRow): void {
    this.db.prepare(`INSERT INTO lab1000x_cashflows (id,scope_id,kind,amount,note,created_at) VALUES (?,?,?,?,?,?)`)
      .run(row.id, row.scopeId, row.kind, row.amount, row.note, row.createdAt);
  }

  listCashflows(scopeId: string): CashflowRow[] {
    return mapRows(this.db.prepare("SELECT * FROM lab1000x_cashflows WHERE scope_id=? ORDER BY created_at").all(scopeId), cashflow);
  }

  insertOperatorReport(row: OperatorReportRow): void {
    this.db.prepare(`INSERT INTO lab1000x_operator_reports (id,scope_id,campaign_id,report_id,terms_hash,result_json,created_at) VALUES (?,?,?,?,?,?,?)`)
      .run(row.id, row.scopeId, row.campaignId, row.reportId, row.termsHash, row.resultJson, row.createdAt);
  }

  operatorReportByKey(scopeId: string, reportId: string): OperatorReportRow | null {
    return maybe(this.db.prepare("SELECT * FROM lab1000x_operator_reports WHERE scope_id=? AND report_id=?").get(scopeId, reportId), operatorReport);
  }

  insertMilestone(row: MilestoneRow): void {
    this.db.prepare(`INSERT OR IGNORE INTO lab1000x_milestones (id,scope_id,milestone,locked_at,protected_floor,milestone_basis,campaign_nav) VALUES (?,?,?,?,?,?,?)`)
      .run(row.id, row.scopeId, row.milestone, row.lockedAt, row.protectedFloor, row.milestoneBasis, row.campaignNav);
  }

  listMilestones(scopeId: string): MilestoneRow[] {
    return mapRows(this.db.prepare("SELECT * FROM lab1000x_milestones WHERE scope_id=? ORDER BY milestone").all(scopeId), milestone);
  }

  insertOi(row: OiSampleRow): void {
    this.db.prepare(`INSERT INTO lab1000x_oi_samples (id,scope_id,network,market_id,dex,oi,sampled_at) VALUES (?,?,?,?,?,?,?)`)
      .run(row.id, row.scopeId, row.network, row.marketId, row.dex, row.oi, row.sampledAt);
  }

  listOi(network: string, marketId: string): OiSampleRow[] {
    return mapRows(this.db.prepare("SELECT * FROM lab1000x_oi_samples WHERE network=? AND market_id=? ORDER BY sampled_at").all(network, marketId), oi);
  }

  insertJev(row: JevCollectionRow): void {
    this.db.prepare(`INSERT INTO lab1000x_jev_collections (id,scope_id,snapshot_id,network,market_id,dex,coin,status,request_hash,request_json,provider_version,response_json,error,collected_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(row.id, row.scopeId, row.snapshotId, row.network, row.marketId, row.dex, row.coin, row.status, row.requestHash, row.requestJson, row.providerVersion, row.responseJson, row.error, row.collectedAt);
  }

  listJev(scopeId: string): JevCollectionRow[] {
    return mapRows(this.db.prepare("SELECT * FROM lab1000x_jev_collections WHERE scope_id=? ORDER BY collected_at").all(scopeId), jev);
  }

  upsertAssessment(row: LabAssessmentRow): LabAssessmentRow {
    this.db.prepare(`INSERT OR IGNORE INTO lab1000x_assessments (id,analysis_id,scope_id,snapshot_id,network,market_id,dex,coin,analysis_state,episode_bar_open,market_evidence_hash,assessment_json,policy_id,schema_version,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(row.id, row.analysisId, row.scopeId, row.snapshotId, row.network, row.marketId, row.dex, row.coin, row.analysisState, row.episodeBarOpen, row.marketEvidenceHash, row.assessmentJson, row.policyId, row.schemaVersion, row.createdAt);
    return assessmentRow(this.db.prepare("SELECT * FROM lab1000x_assessments WHERE analysis_id=?").get(row.analysisId) as Row);
  }

  listAssessments(scopeId: string): LabAssessmentRow[] {
    return mapRows(this.db.prepare("SELECT * FROM lab1000x_assessments WHERE scope_id=? ORDER BY created_at").all(scopeId), assessmentRow);
  }

  getAssessmentByAnalysisId(analysisId: string): LabAssessmentRow | null {
    const row = this.db.prepare("SELECT * FROM lab1000x_assessments WHERE analysis_id=?").get(analysisId);
    return row ? assessmentRow(row as Row) : null;
  }

  insertObservation(row: JevObservationRow): { row: JevObservationRow; inserted: boolean } {
    try {
      this.db.prepare(`INSERT INTO lab1000x_jev_observations (id,observation_key,assessment_id,analysis_id,snapshot_id,scope_id,network,market_id,dex,coin,episode_bar_open,market_evidence_hash,request_hash,snapshot_digest,policy_id,policy_digest,schema_version,rubric_version,requested_model,resolved_model,analysis_state,candidate_setup,candidate_side,campaign_id,outcome_json,answers_json,availability_json,collection_status,evidence_as_of,collected_at,response_json,error) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
        .run(row.id, row.observationKey, row.assessmentId, row.analysisId, row.snapshotId, row.scopeId, row.network, row.marketId, row.dex, row.coin, row.episodeBarOpen, row.marketEvidenceHash, row.requestHash, row.snapshotDigest, row.policyId, row.policyDigest, row.schemaVersion, row.rubricVersion, row.requestedModel, row.resolvedModel, row.analysisState, row.candidateSetup, row.candidateSide, row.campaignId, row.outcomeJson, row.answersJson, row.availabilityJson, row.collectionStatus, row.evidenceAsOf, row.collectedAt, row.responseJson, row.error);
      this.insertObservationLink({
        id: row.id, observationId: row.id, observationKey: row.observationKey, scopeId: row.scopeId, snapshotId: row.snapshotId,
        analysisId: row.analysisId, assessmentId: row.assessmentId, campaignId: row.campaignId, requestHash: row.requestHash, collectedAt: row.collectedAt,
      });
      return { row, inserted: true };
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      if (!message.includes("UNIQUE")) throw error;
      const existing = this.db.prepare("SELECT * FROM lab1000x_jev_observations WHERE observation_key=?").get(row.observationKey);
      if (!existing) throw error;
      return { row: observationRow(existing as Row), inserted: false };
    }
  }

  insertObservationLink(row: JevObservationLinkRow): { inserted: boolean } {
    const result = this.db.prepare(`INSERT OR IGNORE INTO lab1000x_jev_links (id,observation_id,observation_key,scope_id,snapshot_id,analysis_id,assessment_id,campaign_id,request_hash,collected_at) VALUES (?,?,?,?,?,?,?,?,?,?)`)
      .run(row.id, row.observationId, row.observationKey, row.scopeId, row.snapshotId, row.analysisId, row.assessmentId, row.campaignId, row.requestHash, row.collectedAt);
    return { inserted: Number(result.changes) > 0 };
  }

  assignSnapshotCampaign(scopeId: string, snapshotId: string, campaignId: string): void {
    this.db.prepare("UPDATE lab1000x_jev_links SET campaign_id=? WHERE scope_id=? AND snapshot_id=? AND campaign_id IS NULL")
      .run(campaignId, scopeId, snapshotId);
    this.db.prepare("UPDATE lab1000x_jev_observations SET campaign_id=? WHERE scope_id=? AND snapshot_id=? AND campaign_id IS NULL")
      .run(campaignId, scopeId, snapshotId);
  }

  listObservationLinks(scopeId: string): JevObservationLinkRow[] {
    return mapRows(this.db.prepare("SELECT * FROM lab1000x_jev_links WHERE scope_id=? ORDER BY collected_at").all(scopeId), observationLink);
  }

  listObservations(scopeId: string): JevObservationRow[] {
    return this.db.prepare(`SELECT o.*, l.scope_id AS link_scope_id, l.snapshot_id AS link_snapshot_id, l.analysis_id AS link_analysis_id, l.assessment_id AS link_assessment_id, l.campaign_id AS link_campaign_id, l.collected_at AS link_collected_at
      FROM lab1000x_jev_links l JOIN lab1000x_jev_observations o ON o.id = l.observation_id
      WHERE l.scope_id=? ORDER BY l.collected_at`).all(scopeId).map((row) => {
      const observation = observationRow(row as Row);
      return {
        ...observation,
        scopeId: String((row as Row).link_scope_id),
        snapshotId: String((row as Row).link_snapshot_id),
        analysisId: String((row as Row).link_analysis_id),
        assessmentId: String((row as Row).link_assessment_id ?? observation.assessmentId),
        campaignId: str((row as Row).link_campaign_id),
        collectedAt: String((row as Row).link_collected_at),
      };
    });
  }

  insertAttempt(row: JevAttemptRow): void {
    this.db.prepare(`INSERT INTO lab1000x_jev_attempts (id,scope_id,snapshot_id,analysis_id,status,request_hash,error,collected_at) VALUES (?,?,?,?,?,?,?,?)`)
      .run(row.id, row.scopeId, row.snapshotId, row.analysisId, row.status, row.requestHash, row.error, row.collectedAt);
  }

  listAttempts(scopeId: string): JevAttemptRow[] {
    return mapRows(this.db.prepare("SELECT * FROM lab1000x_jev_attempts WHERE scope_id=? ORDER BY collected_at").all(scopeId), attemptRow);
  }
}

function maybe<T>(value: unknown, map: (row: Row) => T): T | null {
  return value ? map(value as Row) : null;
}

function mapRows<T>(values: unknown[], map: (row: Row) => T): T[] {
  return values.map((row) => map(row as Row));
}

function scope(row: Row): ScopeRow {
  return { id: String(row.id), mode: row.mode as ScopeRow["mode"], network: row.network as ScopeRow["network"], accountAddress: str(row.account_address), policyId: String(row.policy_id), policyDigest: String(row.policy_digest), configDigest: String(row.config_digest), adoptionStatus: String(row.adoption_status), revision: Number(row.revision), createdAt: String(row.created_at), updatedAt: String(row.updated_at) };
}

function account(row: Row): AccountStateRow {
  return { scopeId: String(row.scope_id), highWaterNav: num(row.high_water_nav), lockedMilestone: num(row.locked_milestone), dayLatchDay: str(row.day_latch_day), dayLatchFraction: num(row.day_latch_fraction), dayLatchDollarCeiling: num(row.day_latch_dollar_ceiling), weekId: str(row.week_id), weekOpenTradingEquity: num(row.week_open_trading_equity), weeklyLockUntil: str(row.weekly_lock_until), weeklyBreachWeek: str(row.weekly_breach_week), protectionAckMilestone: num(row.protection_ack_milestone), humanRecovery: Number(row.human_recovery), paperTradingEquity: Number(row.paper_trading_equity), revision: Number(row.revision), updatedAt: String(row.updated_at) };
}

function snapshotSummary(row: Row): Omit<SnapshotRow, "payloadJson" | "coverageJson"> {
  return { id: String(row.id), scopeId: String(row.scope_id), network: String(row.network), marketId: String(row.market_id), dex: String(row.dex), coin: String(row.coin), displaySymbol: String(row.display_symbol), asOf: str(row.as_of), accountAsOf: str(row.account_as_of), digest: String(row.digest), createdAt: String(row.created_at) };
}

function snapshot(row: Row): SnapshotRow {
  return { id: String(row.id), scopeId: String(row.scope_id), network: String(row.network), marketId: String(row.market_id), dex: String(row.dex), coin: String(row.coin), displaySymbol: String(row.display_symbol), asOf: str(row.as_of), accountAsOf: str(row.account_as_of), payloadJson: String(row.payload_json), coverageJson: String(row.coverage_json), digest: String(row.digest), createdAt: String(row.created_at) };
}

function campaign(row: Row): CampaignRow {
  return { id: String(row.id), scopeId: String(row.scope_id), state: String(row.state), symbol: String(row.symbol), marketId: String(row.market_id), dex: String(row.dex), coin: String(row.coin), displaySymbol: String(row.display_symbol), side: String(row.side), setup: String(row.setup), thesisId: String(row.thesis_id), thesis: String(row.thesis), theme: String(row.theme), provider: str(row.provider), revision: Number(row.revision), createdAt: String(row.created_at), armedAt: str(row.armed_at), closedAt: str(row.closed_at), planId: str(row.plan_id), authorizedR0: num(row.authorized_r0), stopPrice: num(row.stop_price), quantity: num(row.quantity), exitReason: str(row.exit_reason), signalCandleMs: num(row.signal_candle_ms), actualNetPnl: num(row.actual_net_pnl), appliedNetPnl: num(row.applied_net_pnl), reserved: Number(row.reserved), paper: Number(row.paper), operatorReportedStop: num(row.operator_reported_stop) };
}

function plan(row: Row): PlanRow {
  return { id: String(row.id), campaignId: String(row.campaign_id), scopeId: String(row.scope_id), revision: Number(row.revision), proposalJson: String(row.proposal_json), proposalHash: String(row.proposal_hash), createdAt: String(row.created_at) };
}

function check(row: Row): CheckRow {
  return { id: String(row.id), planId: String(row.plan_id), campaignId: String(row.campaign_id), scopeId: String(row.scope_id), snapshotId: String(row.snapshot_id), planRevision: Number(row.plan_revision), assessmentJson: String(row.assessment_json), ticketPreviewJson: String(row.ticket_preview_json), ticketDigest: String(row.ticket_digest), policyDigest: String(row.policy_digest), configDigest: String(row.config_digest), snapshotDigest: String(row.snapshot_digest), allowed: Number(row.allowed), persistedAccount: Number(row.persisted_account), valid: Number(row.valid), createdAt: String(row.created_at) };
}

function receipt(row: Row): ReceiptRow {
  return { id: String(row.id), planId: String(row.plan_id), checkId: String(row.check_id), campaignId: String(row.campaign_id), scopeId: String(row.scope_id), snapshotId: String(row.snapshot_id), proposalHash: String(row.proposal_hash), receiptHash: String(row.receipt_hash), canonicalBytes: String(row.canonical_bytes), serializerVersion: String(row.serializer_version), ticketJson: String(row.ticket_json), ticketText: String(row.ticket_text), confirmation: String(row.confirmation), idempotencyKey: String(row.idempotency_key), createdAt: String(row.created_at) };
}

function event(row: Row): EventRow {
  return { id: String(row.id), scopeId: String(row.scope_id), campaignId: str(row.campaign_id), kind: String(row.kind), payloadJson: String(row.payload_json), createdAt: String(row.created_at) };
}

function violation(row: Row): ViolationRow {
  return { id: String(row.id), scopeId: String(row.scope_id), campaignId: str(row.campaign_id), rule: String(row.rule), command: String(row.command), detail: String(row.detail), createdAt: String(row.created_at) };
}

function operatorReport(row: Row): OperatorReportRow {
  return { id: String(row.id), scopeId: String(row.scope_id), campaignId: String(row.campaign_id), reportId: String(row.report_id), termsHash: String(row.terms_hash), resultJson: String(row.result_json), createdAt: String(row.created_at) };
}

function cashflow(row: Row): CashflowRow {
  return { id: String(row.id), scopeId: String(row.scope_id), kind: String(row.kind), amount: Number(row.amount), note: String(row.note), createdAt: String(row.created_at) };
}

function milestone(row: Row): MilestoneRow {
  return { id: String(row.id), scopeId: String(row.scope_id), milestone: Number(row.milestone), lockedAt: String(row.locked_at), protectedFloor: Number(row.protected_floor), milestoneBasis: Number(row.milestone_basis), campaignNav: Number(row.campaign_nav) };
}

function assessmentRow(row: Row): LabAssessmentRow {
  return { id: String(row.id), analysisId: String(row.analysis_id), scopeId: String(row.scope_id), snapshotId: String(row.snapshot_id), network: String(row.network), marketId: String(row.market_id), dex: String(row.dex), coin: String(row.coin), analysisState: String(row.analysis_state), episodeBarOpen: str(row.episode_bar_open), marketEvidenceHash: String(row.market_evidence_hash), assessmentJson: String(row.assessment_json), policyId: String(row.policy_id), schemaVersion: String(row.schema_version), createdAt: String(row.created_at) };
}

function observationRow(row: Row): JevObservationRow {
  return {
    id: String(row.id), observationKey: String(row.observation_key), assessmentId: String(row.assessment_id), analysisId: String(row.analysis_id), snapshotId: String(row.snapshot_id), scopeId: String(row.scope_id),
    network: String(row.network), marketId: String(row.market_id), dex: String(row.dex), coin: String(row.coin), episodeBarOpen: str(row.episode_bar_open), marketEvidenceHash: String(row.market_evidence_hash),
    requestHash: String(row.request_hash), snapshotDigest: String(row.snapshot_digest), policyId: String(row.policy_id), policyDigest: String(row.policy_digest), schemaVersion: String(row.schema_version),
    rubricVersion: String(row.rubric_version), requestedModel: String(row.requested_model), resolvedModel: str(row.resolved_model), analysisState: String(row.analysis_state),
    candidateSetup: str(row.candidate_setup), candidateSide: str(row.candidate_side), campaignId: str(row.campaign_id), outcomeJson: str(row.outcome_json),
    answersJson: String(row.answers_json), availabilityJson: String(row.availability_json), collectionStatus: String(row.collection_status), evidenceAsOf: str(row.evidence_as_of), collectedAt: String(row.collected_at), responseJson: str(row.response_json), error: str(row.error),
  };
}

function observationLink(row: Row): JevObservationLinkRow {
  return {
    id: String(row.id), observationId: String(row.observation_id), observationKey: String(row.observation_key), scopeId: String(row.scope_id),
    snapshotId: String(row.snapshot_id), analysisId: String(row.analysis_id), assessmentId: str(row.assessment_id), campaignId: str(row.campaign_id),
    requestHash: str(row.request_hash), collectedAt: String(row.collected_at),
  };
}

function attemptRow(row: Row): JevAttemptRow {
  return { id: String(row.id), scopeId: String(row.scope_id), snapshotId: str(row.snapshot_id), analysisId: str(row.analysis_id), status: String(row.status), requestHash: str(row.request_hash), error: str(row.error), collectedAt: String(row.collected_at) };
}

function jev(row: Row): JevCollectionRow {
  return { id: String(row.id), scopeId: String(row.scope_id), snapshotId: str(row.snapshot_id), network: String(row.network), marketId: String(row.market_id), dex: String(row.dex), coin: String(row.coin), status: String(row.status), requestHash: String(row.request_hash), requestJson: String(row.request_json), providerVersion: str(row.provider_version), responseJson: str(row.response_json), error: str(row.error), collectedAt: String(row.collected_at) };
}

function oi(row: Row): OiSampleRow {
  return { id: String(row.id), scopeId: String(row.scope_id), network: String(row.network), marketId: String(row.market_id), dex: String(row.dex), oi: Number(row.oi), sampledAt: String(row.sampled_at) };
}

const stores = new WeakMap<Database.Database, SqliteThousandXLabStore>();

export function openSqliteLabStore(db?: Database.Database): SqliteThousandXLabStore {
  const database = db ?? getSqliteDatabase();
  const existing = stores.get(database);
  if (existing) return existing;
  const store = new SqliteThousandXLabStore(database);
  store.ensureSchema();
  stores.set(database, store);
  return store;
}
