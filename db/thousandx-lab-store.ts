export type LabMode = "paper" | "live-read";
export type LabNetwork = "testnet" | "mainnet";

export type ScopeRow = {
  id: string;
  mode: LabMode;
  network: LabNetwork;
  accountAddress: string | null;
  policyId: string;
  policyDigest: string;
  configDigest: string;
  adoptionStatus: string;
  revision: number;
  createdAt: string;
  updatedAt: string;
};

export type AccountStateRow = {
  scopeId: string;
  highWaterNav: number | null;
  lockedMilestone: number | null;
  dayLatchDay: string | null;
  dayLatchFraction: number | null;
  dayLatchDollarCeiling: number | null;
  weekId: string | null;
  weekOpenTradingEquity: number | null;
  weeklyLockUntil: string | null;
  weeklyBreachWeek: string | null;
  protectionAckMilestone: number | null;
  humanRecovery: number;
  paperTradingEquity: number;
  revision: number;
  updatedAt: string;
};

export type SnapshotRow = {
  id: string;
  scopeId: string;
  network: string;
  marketId: string;
  dex: string;
  coin: string;
  displaySymbol: string;
  asOf: string | null;
  accountAsOf: string | null;
  payloadJson: string;
  coverageJson: string;
  digest: string;
  createdAt: string;
};

export type CampaignRow = {
  id: string;
  scopeId: string;
  state: string;
  symbol: string;
  marketId: string;
  dex: string;
  coin: string;
  displaySymbol: string;
  side: string;
  setup: string;
  thesisId: string;
  thesis: string;
  theme: string;
  provider: string | null;
  revision: number;
  createdAt: string;
  armedAt: string | null;
  closedAt: string | null;
  planId: string | null;
  authorizedR0: number | null;
  stopPrice: number | null;
  quantity: number | null;
  exitReason: string | null;
  signalCandleMs: number | null;
  actualNetPnl: number | null;
  appliedNetPnl: number | null;
  reserved: number;
  paper: number;
  operatorReportedStop: number | null;
};

export type PlanRow = {
  id: string;
  campaignId: string;
  scopeId: string;
  revision: number;
  proposalJson: string;
  proposalHash: string;
  createdAt: string;
};

export type CheckRow = {
  id: string;
  planId: string;
  campaignId: string;
  scopeId: string;
  snapshotId: string;
  planRevision: number;
  assessmentJson: string;
  ticketPreviewJson: string;
  ticketDigest: string;
  policyDigest: string;
  configDigest: string;
  snapshotDigest: string;
  allowed: number;
  persistedAccount: number;
  valid: number;
  createdAt: string;
};

export type ReceiptRow = {
  id: string;
  planId: string;
  checkId: string;
  campaignId: string;
  scopeId: string;
  snapshotId: string;
  proposalHash: string;
  receiptHash: string;
  canonicalBytes: string;
  serializerVersion: string;
  ticketJson: string;
  ticketText: string;
  confirmation: string;
  idempotencyKey: string;
  createdAt: string;
};

export type EventRow = { id: string; scopeId: string; campaignId: string | null; kind: string; payloadJson: string; createdAt: string };
export type ViolationRow = { id: string; scopeId: string; campaignId: string | null; rule: string; command: string; detail: string; createdAt: string };
export type CashflowRow = { id: string; scopeId: string; kind: string; amount: number; note: string; createdAt: string };
export type MilestoneRow = { id: string; scopeId: string; milestone: number; lockedAt: string; protectedFloor: number; milestoneBasis: number; campaignNav: number };
export type OiSampleRow = { id: string; scopeId: string; network: string; marketId: string; dex: string; oi: number; sampledAt: string };
export type JevCollectionRow = {
  id: string;
  scopeId: string;
  snapshotId: string | null;
  network: string;
  marketId: string;
  dex: string;
  coin: string;
  status: string;
  requestHash: string;
  requestJson: string;
  providerVersion: string | null;
  responseJson: string | null;
  error: string | null;
  collectedAt: string;
};

export interface LabStore {
  ensureSchema(): void;
  transaction<T>(fn: () => T): T;
  insertScope(row: ScopeRow): void;
  listScopes(): ScopeRow[];
  getScope(id: string): ScopeRow | null;
  insertAccount(row: AccountStateRow): void;
  getAccount(scopeId: string): AccountStateRow | null;
  updateAccount(row: AccountStateRow, expectedRevision: number): boolean;
  insertSnapshot(row: SnapshotRow): void;
  getSnapshot(id: string): SnapshotRow | null;
  listSnapshots(scopeId: string): SnapshotRow[];
  insertCampaign(row: CampaignRow): void;
  updateCampaign(row: CampaignRow, expectedRevision: number): boolean;
  getCampaign(id: string): CampaignRow | null;
  listCampaigns(scopeId: string): CampaignRow[];
  insertPlan(row: PlanRow): void;
  latestPlan(campaignId: string): PlanRow | null;
  getPlan(id: string): PlanRow | null;
  insertCheck(row: CheckRow): void;
  invalidateChecks(campaignId: string): void;
  getCheck(id: string): CheckRow | null;
  latestCheck(campaignId: string): CheckRow | null;
  insertReceipt(row: ReceiptRow): void;
  receiptByKey(scopeId: string, idempotencyKey: string): ReceiptRow | null;
  receiptForCampaign(campaignId: string): ReceiptRow | null;
  insertEvent(row: EventRow): void;
  listEvents(scopeId: string): EventRow[];
  insertViolation(row: ViolationRow): void;
  listViolations(scopeId: string): ViolationRow[];
  insertCashflow(row: CashflowRow): void;
  listCashflows(scopeId: string): CashflowRow[];
  insertMilestone(row: MilestoneRow): void;
  listMilestones(scopeId: string): MilestoneRow[];
  insertOi(row: OiSampleRow): void;
  listOi(network: string, marketId: string): OiSampleRow[];
  insertJev(row: JevCollectionRow): void;
  listJev(scopeId: string): JevCollectionRow[];
}
