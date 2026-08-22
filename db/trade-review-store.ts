import type {
  TradeReview,
  TradeReviewCampaign,
  TradeReviewFill,
  TradeReviewRecommendation,
} from "@/data/trade-review";
import { getPersistenceMode } from "./config";
import { getSqliteDatabase } from "./sqlite-connection";

const ENSURE_SCHEMA_SQL = `CREATE TABLE IF NOT EXISTS trade_review_fills (
  fill_id TEXT PRIMARY KEY,
  account_address TEXT NOT NULL,
  market_id TEXT,
  market_identity_status TEXT NOT NULL,
  coin TEXT NOT NULL,
  side TEXT NOT NULL,
  direction TEXT,
  price REAL,
  size REAL,
  start_position REAL,
  closed_pnl REAL,
  fee REAL,
  fee_token TEXT,
  occurred_at TEXT,
  source TEXT NOT NULL,
  raw_json TEXT NOT NULL,
  imported_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS trade_review_fills_account_time_idx ON trade_review_fills(account_address, occurred_at);
CREATE INDEX IF NOT EXISTS trade_review_fills_market_time_idx ON trade_review_fills(market_id, occurred_at);

CREATE TABLE IF NOT EXISTS trade_review_campaigns (
  campaign_id TEXT PRIMARY KEY,
  account_address TEXT NOT NULL,
  market_id TEXT NOT NULL,
  side TEXT NOT NULL,
  opened_at TEXT NOT NULL,
  closed_at TEXT,
  review_type TEXT NOT NULL,
  data_completeness TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  source_updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS trade_review_campaigns_opened_idx ON trade_review_campaigns(opened_at DESC);

CREATE TABLE IF NOT EXISTS trade_review_recommendations (
  recommendation_id TEXT PRIMARY KEY,
  account_address TEXT NOT NULL,
  market_id TEXT NOT NULL,
  recorded_at TEXT NOT NULL,
  strategy_version TEXT NOT NULL,
  action TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS trade_review_recommendations_lookup_idx ON trade_review_recommendations(account_address, market_id, recorded_at);

CREATE TABLE IF NOT EXISTS trade_reviews (
  campaign_id TEXT PRIMARY KEY,
  reviewed_at TEXT NOT NULL,
  strategy_version TEXT,
  review_type TEXT NOT NULL,
  process_classification TEXT NOT NULL,
  process_grade TEXT NOT NULL,
  data_completeness TEXT NOT NULL,
  payload_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS trade_review_sync_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  synced_at TEXT NOT NULL,
  source TEXT NOT NULL,
  fills_seen INTEGER NOT NULL,
  details_json TEXT NOT NULL
);`;

type Row = Record<string, unknown>;

export type TradeReviewStoredData = {
  fills: TradeReviewFill[];
  campaigns: TradeReviewCampaign[];
  recommendations: TradeReviewRecommendation[];
  reviews: TradeReview[];
  lastSyncedAt: string | null;
};

export interface TradeReviewStore {
  ensureSchema(): Promise<void>;
  upsertFills(fills: TradeReviewFill[]): Promise<void>;
  replaceCampaigns(campaigns: TradeReviewCampaign[]): Promise<void>;
  upsertRecommendations(recommendations: TradeReviewRecommendation[]): Promise<void>;
  replaceReviews(reviews: TradeReview[]): Promise<void>;
  recordSync(input: { source: string; fillsSeen: number; details: Record<string, unknown> }): Promise<void>;
  readData(): Promise<TradeReviewStoredData>;
}

function nowIso(): string {
  return new Date().toISOString();
}

function parse<T>(value: unknown, fallback: T): T {
  if (typeof value !== "string") return fallback;
  try { return JSON.parse(value) as T; } catch { return fallback; }
}

function fillParams(fill: TradeReviewFill) {
  return {
    fillId: fill.id, accountAddress: fill.accountAddress, marketId: fill.marketId, marketIdentityStatus: fill.marketIdentityStatus,
    coin: fill.coin, side: fill.side, direction: fill.direction, price: fill.price, size: fill.size, startPosition: fill.startPosition,
    closedPnl: fill.closedPnl, fee: fill.fee, feeToken: fill.feeToken, occurredAt: fill.occurredAt, source: fill.source,
    rawJson: JSON.stringify(fill), importedAt: nowIso(),
  };
}

function campaignParams(campaign: TradeReviewCampaign) {
  return {
    campaignId: campaign.id, accountAddress: campaign.accountAddress, marketId: campaign.marketId, side: campaign.side,
    openedAt: campaign.openedAt, closedAt: campaign.closedAt, reviewType: campaign.reviewType, dataCompleteness: campaign.dataCompleteness,
    payloadJson: JSON.stringify(campaign), sourceUpdatedAt: nowIso(),
  };
}

function recommendationParams(recommendation: TradeReviewRecommendation) {
  return {
    recommendationId: recommendation.id, accountAddress: recommendation.accountAddress, marketId: recommendation.marketId,
    recordedAt: recommendation.recordedAt, strategyVersion: recommendation.strategyVersion, action: recommendation.action,
    payloadJson: JSON.stringify(recommendation), createdAt: nowIso(),
  };
}

function reviewParams(review: TradeReview) {
  return {
    campaignId: review.campaignId, reviewedAt: review.reviewedAt, strategyVersion: review.strategyVersion, reviewType: review.reviewType,
    processClassification: review.processClassification, processGrade: review.processGrade, dataCompleteness: review.dataCompleteness,
    payloadJson: JSON.stringify(review),
  };
}

function storedData(rows: { fills: Row[]; campaigns: Row[]; recommendations: Row[]; reviews: Row[]; sync: Row | undefined }): TradeReviewStoredData {
  return {
    fills: rows.fills.map((row) => parse<TradeReviewFill>(row.raw_json, null as never)).filter(Boolean),
    campaigns: rows.campaigns.map((row) => parse<TradeReviewCampaign>(row.payload_json, null as never)).filter(Boolean),
    recommendations: rows.recommendations.map((row) => parse<TradeReviewRecommendation>(row.payload_json, null as never)).filter(Boolean),
    reviews: rows.reviews.map((row) => parse<TradeReview>(row.payload_json, null as never)).filter(Boolean),
    lastSyncedAt: rows.sync?.synced_at ? String(rows.sync.synced_at) : null,
  };
}

export function createSqliteTradeReviewStore(): TradeReviewStore {
  const ensureSchema = async () => { getSqliteDatabase().exec(ENSURE_SCHEMA_SQL); };
  return {
    ensureSchema,
    async upsertFills(fills) {
      await ensureSchema(); if (!fills.length) return;
      const db = getSqliteDatabase();
      const write = db.prepare(`INSERT INTO trade_review_fills (
        fill_id, account_address, market_id, market_identity_status, coin, side, direction, price, size, start_position,
        closed_pnl, fee, fee_token, occurred_at, source, raw_json, imported_at
      ) VALUES (@fillId, @accountAddress, @marketId, @marketIdentityStatus, @coin, @side, @direction, @price, @size, @startPosition,
        @closedPnl, @fee, @feeToken, @occurredAt, @source, @rawJson, @importedAt)
      ON CONFLICT(fill_id) DO UPDATE SET account_address=excluded.account_address, market_id=excluded.market_id,
        market_identity_status=excluded.market_identity_status, coin=excluded.coin, side=excluded.side, direction=excluded.direction,
        price=excluded.price, size=excluded.size, start_position=excluded.start_position, closed_pnl=excluded.closed_pnl, fee=excluded.fee,
        fee_token=excluded.fee_token, occurred_at=excluded.occurred_at, source=excluded.source, raw_json=excluded.raw_json, imported_at=excluded.imported_at`);
      db.transaction(() => fills.forEach((fill) => write.run(fillParams(fill))))();
    },
    async replaceCampaigns(campaigns) {
      await ensureSchema(); const db = getSqliteDatabase();
      const write = db.prepare(`INSERT INTO trade_review_campaigns (
        campaign_id, account_address, market_id, side, opened_at, closed_at, review_type, data_completeness, payload_json, source_updated_at
      ) VALUES (@campaignId, @accountAddress, @marketId, @side, @openedAt, @closedAt, @reviewType, @dataCompleteness, @payloadJson, @sourceUpdatedAt)`);
      db.transaction(() => { db.prepare("DELETE FROM trade_review_campaigns").run(); campaigns.forEach((campaign) => write.run(campaignParams(campaign))); })();
    },
    async upsertRecommendations(recommendations) {
      await ensureSchema(); if (!recommendations.length) return;
      const db = getSqliteDatabase();
      const write = db.prepare(`INSERT INTO trade_review_recommendations (
        recommendation_id, account_address, market_id, recorded_at, strategy_version, action, payload_json, created_at
      ) VALUES (@recommendationId, @accountAddress, @marketId, @recordedAt, @strategyVersion, @action, @payloadJson, @createdAt)
      ON CONFLICT(recommendation_id) DO UPDATE SET payload_json=excluded.payload_json, strategy_version=excluded.strategy_version, action=excluded.action`);
      db.transaction(() => recommendations.forEach((recommendation) => write.run(recommendationParams(recommendation))))();
    },
    async replaceReviews(reviews) {
      await ensureSchema(); const db = getSqliteDatabase();
      const write = db.prepare(`INSERT INTO trade_reviews (
        campaign_id, reviewed_at, strategy_version, review_type, process_classification, process_grade, data_completeness, payload_json
      ) VALUES (@campaignId, @reviewedAt, @strategyVersion, @reviewType, @processClassification, @processGrade, @dataCompleteness, @payloadJson)`);
      db.transaction(() => { db.prepare("DELETE FROM trade_reviews").run(); reviews.forEach((review) => write.run(reviewParams(review))); })();
    },
    async recordSync(input) {
      await ensureSchema(); getSqliteDatabase().prepare("INSERT INTO trade_review_sync_log (synced_at, source, fills_seen, details_json) VALUES (?, ?, ?, ?)")
        .run(nowIso(), input.source, input.fillsSeen, JSON.stringify(input.details));
    },
    async readData() {
      await ensureSchema(); const db = getSqliteDatabase();
      return storedData({
        fills: db.prepare("SELECT raw_json FROM trade_review_fills ORDER BY occurred_at ASC, fill_id ASC").all() as Row[],
        campaigns: db.prepare("SELECT payload_json FROM trade_review_campaigns ORDER BY opened_at DESC").all() as Row[],
        recommendations: db.prepare("SELECT payload_json FROM trade_review_recommendations ORDER BY recorded_at ASC").all() as Row[],
        reviews: db.prepare("SELECT payload_json FROM trade_reviews ORDER BY reviewed_at DESC").all() as Row[],
        sync: db.prepare("SELECT synced_at FROM trade_review_sync_log ORDER BY id DESC LIMIT 1").get() as Row | undefined,
      });
    },
  };
}

async function getD1() {
  const workers = await import("cloudflare:workers");
  if (!workers.env.DB) throw new Error("Trade Review database unavailable");
  return workers.env.DB;
}

/** D1 follows the same append/upsert contract as native SQLite. */
export function createD1TradeReviewStore(): TradeReviewStore {
  const ensureSchema = async () => { await (await getD1()).exec(ENSURE_SCHEMA_SQL); };
  return {
    ensureSchema,
    async upsertFills(fills) {
      await ensureSchema(); const db = await getD1();
      for (const fill of fills) {
        const value = fillParams(fill);
        await db.prepare(`INSERT INTO trade_review_fills (
          fill_id, account_address, market_id, market_identity_status, coin, side, direction, price, size, start_position, closed_pnl, fee, fee_token, occurred_at, source, raw_json, imported_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(fill_id) DO UPDATE SET account_address=excluded.account_address, market_id=excluded.market_id, market_identity_status=excluded.market_identity_status,
          coin=excluded.coin, side=excluded.side, direction=excluded.direction, price=excluded.price, size=excluded.size, start_position=excluded.start_position,
          closed_pnl=excluded.closed_pnl, fee=excluded.fee, fee_token=excluded.fee_token, occurred_at=excluded.occurred_at, source=excluded.source, raw_json=excluded.raw_json, imported_at=excluded.imported_at`)
          .bind(value.fillId, value.accountAddress, value.marketId, value.marketIdentityStatus, value.coin, value.side, value.direction, value.price, value.size, value.startPosition, value.closedPnl, value.fee, value.feeToken, value.occurredAt, value.source, value.rawJson, value.importedAt).run();
      }
    },
    async replaceCampaigns(campaigns) {
      await ensureSchema(); const db = await getD1(); await db.prepare("DELETE FROM trade_review_campaigns").run();
      for (const campaign of campaigns) {
        const value = campaignParams(campaign);
        await db.prepare("INSERT INTO trade_review_campaigns (campaign_id, account_address, market_id, side, opened_at, closed_at, review_type, data_completeness, payload_json, source_updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
          .bind(value.campaignId, value.accountAddress, value.marketId, value.side, value.openedAt, value.closedAt, value.reviewType, value.dataCompleteness, value.payloadJson, value.sourceUpdatedAt).run();
      }
    },
    async upsertRecommendations(recommendations) {
      await ensureSchema(); const db = await getD1();
      for (const recommendation of recommendations) {
        const value = recommendationParams(recommendation);
        await db.prepare("INSERT INTO trade_review_recommendations (recommendation_id, account_address, market_id, recorded_at, strategy_version, action, payload_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(recommendation_id) DO UPDATE SET payload_json=excluded.payload_json, strategy_version=excluded.strategy_version, action=excluded.action")
          .bind(value.recommendationId, value.accountAddress, value.marketId, value.recordedAt, value.strategyVersion, value.action, value.payloadJson, value.createdAt).run();
      }
    },
    async replaceReviews(reviews) {
      await ensureSchema(); const db = await getD1(); await db.prepare("DELETE FROM trade_reviews").run();
      for (const review of reviews) {
        const value = reviewParams(review);
        await db.prepare("INSERT INTO trade_reviews (campaign_id, reviewed_at, strategy_version, review_type, process_classification, process_grade, data_completeness, payload_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
          .bind(value.campaignId, value.reviewedAt, value.strategyVersion, value.reviewType, value.processClassification, value.processGrade, value.dataCompleteness, value.payloadJson).run();
      }
    },
    async recordSync(input) {
      await ensureSchema(); await (await getD1()).prepare("INSERT INTO trade_review_sync_log (synced_at, source, fills_seen, details_json) VALUES (?, ?, ?, ?)")
        .bind(nowIso(), input.source, input.fillsSeen, JSON.stringify(input.details)).run();
    },
    async readData() {
      await ensureSchema(); const db = await getD1();
      const [fills, campaigns, recommendations, reviews, sync] = await Promise.all([
        db.prepare("SELECT raw_json FROM trade_review_fills ORDER BY occurred_at ASC, fill_id ASC").all(),
        db.prepare("SELECT payload_json FROM trade_review_campaigns ORDER BY opened_at DESC").all(),
        db.prepare("SELECT payload_json FROM trade_review_recommendations ORDER BY recorded_at ASC").all(),
        db.prepare("SELECT payload_json FROM trade_reviews ORDER BY reviewed_at DESC").all(),
        db.prepare("SELECT synced_at FROM trade_review_sync_log ORDER BY id DESC LIMIT 1").first(),
      ]);
      return storedData({ fills: fills.results as Row[], campaigns: campaigns.results as Row[], recommendations: recommendations.results as Row[], reviews: reviews.results as Row[], sync: sync as Row | undefined });
    },
  };
}

let activeStore: TradeReviewStore | null = null;

export async function getTradeReviewStore(): Promise<TradeReviewStore> {
  if (!activeStore) activeStore = getPersistenceMode() === "d1" ? createD1TradeReviewStore() : createSqliteTradeReviewStore();
  return activeStore;
}

export function resetTradeReviewStore(): void {
  activeStore = null;
}
