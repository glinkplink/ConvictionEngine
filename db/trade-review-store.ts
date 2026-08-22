import type {
  ReplayCandle, TradeEventDecisionLink, TradeReview, TradeReviewCampaign, TradeReviewFill, TradeReviewRecommendation,
} from "@/data/trade-review";
import { getPersistenceMode } from "./config";
import { getSqliteDatabase } from "./sqlite-connection";

const ENSURE_SCHEMA_SQL = `CREATE TABLE IF NOT EXISTS trade_review_fills (
  fill_id TEXT PRIMARY KEY, account_address TEXT NOT NULL, market_id TEXT, market_identity_status TEXT NOT NULL,
  coin TEXT NOT NULL, side TEXT NOT NULL, direction TEXT, price REAL, size REAL, start_position REAL, closed_pnl REAL,
  fee REAL, fee_token TEXT, occurred_at TEXT, source TEXT NOT NULL, raw_json TEXT NOT NULL, imported_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS trade_review_fills_account_time_idx ON trade_review_fills(account_address, occurred_at);
CREATE INDEX IF NOT EXISTS trade_review_fills_market_time_idx ON trade_review_fills(market_id, occurred_at);
CREATE TABLE IF NOT EXISTS trade_review_campaigns (
  campaign_id TEXT PRIMARY KEY, account_address TEXT NOT NULL, market_id TEXT NOT NULL, side TEXT NOT NULL,
  opened_at TEXT NOT NULL, closed_at TEXT, review_type TEXT NOT NULL, data_completeness TEXT NOT NULL,
  payload_json TEXT NOT NULL, source_updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS trade_review_campaigns_opened_idx ON trade_review_campaigns(opened_at DESC);
CREATE TABLE IF NOT EXISTS trade_review_recommendations (
  recommendation_id TEXT PRIMARY KEY, account_address TEXT NOT NULL, market_id TEXT NOT NULL, recorded_at TEXT NOT NULL,
  strategy_version TEXT NOT NULL, action TEXT NOT NULL, payload_json TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS trade_reviews (
  campaign_id TEXT PRIMARY KEY, reviewed_at TEXT NOT NULL, strategy_version TEXT, review_type TEXT NOT NULL,
  process_classification TEXT NOT NULL, process_grade TEXT NOT NULL, data_completeness TEXT NOT NULL, payload_json TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS perp_decision_journal (
  decision_id TEXT PRIMARY KEY, account_address TEXT NOT NULL, market_id TEXT NOT NULL, side TEXT NOT NULL,
  campaign_id TEXT, recorded_at TEXT NOT NULL, valid_from TEXT NOT NULL, expires_at TEXT,
  strategy_version TEXT NOT NULL, strategy_config_version TEXT NOT NULL, action TEXT NOT NULL,
  fingerprint TEXT NOT NULL, payload_json TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS perp_decision_identity_idx ON perp_decision_journal(account_address, market_id, side, strategy_version, recorded_at DESC);
CREATE INDEX IF NOT EXISTS perp_decision_fingerprint_idx ON perp_decision_journal(account_address, market_id, side, strategy_version, fingerprint);
CREATE TABLE IF NOT EXISTS trade_review_candles (
  market_id TEXT NOT NULL, interval TEXT NOT NULL, started_at TEXT NOT NULL, closed_at TEXT NOT NULL,
  payload_json TEXT NOT NULL, imported_at TEXT NOT NULL, PRIMARY KEY(market_id, interval, started_at)
);
CREATE INDEX IF NOT EXISTS trade_review_candles_lookup_idx ON trade_review_candles(market_id, interval, closed_at);
CREATE TABLE IF NOT EXISTS trade_reviews_v2 (
  review_id TEXT PRIMARY KEY, campaign_id TEXT NOT NULL, reviewed_at TEXT NOT NULL, strategy_version TEXT,
  strategy_config_version TEXT, review_type TEXT NOT NULL, process_classification TEXT NOT NULL,
  process_grade TEXT NOT NULL, data_completeness TEXT NOT NULL, input_fingerprint TEXT NOT NULL, payload_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS trade_reviews_v2_campaign_idx ON trade_reviews_v2(campaign_id, strategy_version, reviewed_at DESC);
CREATE TABLE IF NOT EXISTS trade_review_event_links (
  trade_event_id TEXT PRIMARY KEY, recommendation_id TEXT NOT NULL, linked_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS trade_review_sync_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT, synced_at TEXT NOT NULL, source TEXT NOT NULL, fills_seen INTEGER NOT NULL, details_json TEXT NOT NULL
);`;

type Row = Record<string, unknown>;
export type TradeReviewStoredData = {
  fills: TradeReviewFill[]; campaigns: TradeReviewCampaign[]; recommendations: TradeReviewRecommendation[];
  candles: ReplayCandle[]; reviews: TradeReview[]; links: TradeEventDecisionLink[]; lastSyncedAt: string | null;
};
export type JournalWriteResult = { inserted: number; suppressed: number };
export interface TradeReviewStore {
  ensureSchema(): Promise<void>;
  upsertFills(fills: TradeReviewFill[]): Promise<void>;
  replaceCampaigns(campaigns: TradeReviewCampaign[]): Promise<void>;
  upsertCandles(candles: ReplayCandle[]): Promise<void>;
  insertRecommendations(recommendations: TradeReviewRecommendation[]): Promise<JournalWriteResult>;
  /** Compatibility name; records are still immutable. */
  upsertRecommendations(recommendations: TradeReviewRecommendation[]): Promise<void>;
  insertReviews(reviews: TradeReview[]): Promise<void>;
  replaceReviews(reviews: TradeReview[]): Promise<void>;
  insertLinks(links: TradeEventDecisionLink[]): Promise<void>;
  recordSync(input: { source: string; fillsSeen: number; details: Record<string, unknown> }): Promise<void>;
  readData(): Promise<TradeReviewStoredData>;
}

function nowIso() { return new Date().toISOString(); }
function parse<T>(value: unknown): T | null { if (typeof value !== "string") return null; try { return JSON.parse(value) as T; } catch { return null; } }
function payload<T>(rows: Row[], column: string): T[] { return rows.map((row) => parse<T>(row[column])).filter((item): item is T => item !== null); }
function fillParams(fill: TradeReviewFill) {
  return { fillId: fill.id, accountAddress: fill.accountAddress, marketId: fill.marketId, marketIdentityStatus: fill.marketIdentityStatus,
    coin: fill.coin, side: fill.side, direction: fill.direction, price: fill.price, size: fill.size, startPosition: fill.startPosition,
    closedPnl: fill.closedPnl, fee: fill.fee, feeToken: fill.feeToken, occurredAt: fill.occurredAt, source: fill.source,
    rawJson: JSON.stringify(fill), importedAt: nowIso() };
}
function campaignParams(item: TradeReviewCampaign) {
  return { campaignId: item.id, accountAddress: item.accountAddress, marketId: item.marketId, side: item.side, openedAt: item.openedAt,
    closedAt: item.closedAt, reviewType: item.reviewType, dataCompleteness: item.dataCompleteness, payloadJson: JSON.stringify(item), sourceUpdatedAt: nowIso() };
}
function decisionParams(item: TradeReviewRecommendation) {
  return { decisionId: item.id, accountAddress: item.accountAddress, marketId: item.marketId, side: item.side, campaignId: item.campaignId,
    recordedAt: item.recordedAt, validFrom: item.validFrom, expiresAt: item.expiresAt, strategyVersion: item.strategyVersion,
    strategyConfigVersion: item.strategyConfigVersion, action: item.action, fingerprint: item.fingerprint, payloadJson: JSON.stringify(item), createdAt: nowIso() };
}
function shouldSuppress(previous: TradeReviewRecommendation | null, next: TradeReviewRecommendation): boolean {
  if (!previous || previous.fingerprint !== next.fingerprint) return false;
  return !previous.expiresAt || Date.parse(previous.expiresAt) >= Date.parse(next.recordedAt);
}
function legacyReview(row: Row): TradeReview | null {
  const item = parse<TradeReview>(row.payload_json);
  if (!item) return null;
  return item.id ? { reviewEngineVersion: "trade-review-v1-legacy", ...item } : { ...item, id: `legacy:${item.campaignId}`, reviewEngineVersion: "trade-review-v1-legacy", strategyConfigVersion: null, coverage: [], gradedApplicableRules: 0,
    applicableRules: 0, eventReplays: [], inputFingerprint: "legacy" };
}

export function createSqliteTradeReviewStore(): TradeReviewStore {
  const ensureSchema = async () => { getSqliteDatabase().exec(ENSURE_SCHEMA_SQL); };
  const store: TradeReviewStore = {
    ensureSchema,
    async upsertFills(fills) {
      await ensureSchema(); if (!fills.length) return; const db = getSqliteDatabase();
      const write = db.prepare(`INSERT INTO trade_review_fills (fill_id,account_address,market_id,market_identity_status,coin,side,direction,price,size,start_position,closed_pnl,fee,fee_token,occurred_at,source,raw_json,imported_at)
        VALUES (@fillId,@accountAddress,@marketId,@marketIdentityStatus,@coin,@side,@direction,@price,@size,@startPosition,@closedPnl,@fee,@feeToken,@occurredAt,@source,@rawJson,@importedAt)
        ON CONFLICT(fill_id) DO UPDATE SET account_address=excluded.account_address,market_id=excluded.market_id,market_identity_status=excluded.market_identity_status,
        coin=excluded.coin,side=excluded.side,direction=excluded.direction,price=excluded.price,size=excluded.size,start_position=excluded.start_position,
        closed_pnl=excluded.closed_pnl,fee=excluded.fee,fee_token=excluded.fee_token,occurred_at=excluded.occurred_at,source=excluded.source,raw_json=excluded.raw_json,imported_at=excluded.imported_at`);
      db.transaction(() => fills.forEach((item) => write.run(fillParams(item))))();
    },
    async replaceCampaigns(campaigns) {
      await ensureSchema(); const db = getSqliteDatabase();
      const write = db.prepare("INSERT INTO trade_review_campaigns (campaign_id,account_address,market_id,side,opened_at,closed_at,review_type,data_completeness,payload_json,source_updated_at) VALUES (@campaignId,@accountAddress,@marketId,@side,@openedAt,@closedAt,@reviewType,@dataCompleteness,@payloadJson,@sourceUpdatedAt)");
      db.transaction(() => { db.prepare("DELETE FROM trade_review_campaigns").run(); campaigns.forEach((item) => write.run(campaignParams(item))); })();
    },
    async upsertCandles(candles) {
      await ensureSchema(); if (!candles.length) return; const db = getSqliteDatabase();
      const write = db.prepare(`INSERT INTO trade_review_candles (market_id,interval,started_at,closed_at,payload_json,imported_at)
        VALUES (@marketId,@interval,@startedAt,@closedAt,@payloadJson,@importedAt)
        ON CONFLICT(market_id,interval,started_at) DO UPDATE SET closed_at=excluded.closed_at,payload_json=excluded.payload_json,imported_at=excluded.imported_at`);
      db.transaction(() => candles.forEach((item) => write.run({ ...item, payloadJson: JSON.stringify(item), importedAt: nowIso() })))();
    },
    async insertRecommendations(recommendations) {
      await ensureSchema(); const db = getSqliteDatabase(); let inserted = 0; let suppressed = 0;
      const byId = db.prepare("SELECT payload_json FROM perp_decision_journal WHERE decision_id=?");
      const latest = db.prepare("SELECT payload_json FROM perp_decision_journal WHERE account_address=? AND market_id=? AND side=? AND strategy_version=? ORDER BY recorded_at DESC LIMIT 1");
      const write = db.prepare("INSERT INTO perp_decision_journal (decision_id,account_address,market_id,side,campaign_id,recorded_at,valid_from,expires_at,strategy_version,strategy_config_version,action,fingerprint,payload_json,created_at) VALUES (@decisionId,@accountAddress,@marketId,@side,@campaignId,@recordedAt,@validFrom,@expiresAt,@strategyVersion,@strategyConfigVersion,@action,@fingerprint,@payloadJson,@createdAt)");
      db.transaction(() => {
        for (const item of recommendations) {
          const existing = parse<TradeReviewRecommendation>((byId.get(item.id) as Row | undefined)?.payload_json);
          if (existing) {
            if (JSON.stringify(existing) !== JSON.stringify(item)) throw new Error(`Immutable recommendation conflict for ${item.id}.`);
            suppressed += 1; continue;
          }
          const prior = parse<TradeReviewRecommendation>((latest.get(item.accountAddress, item.marketId, item.side, item.strategyVersion) as Row | undefined)?.payload_json);
          if (shouldSuppress(prior, item)) { suppressed += 1; continue; }
          write.run(decisionParams(item)); inserted += 1;
        }
      })();
      return { inserted, suppressed };
    },
    async upsertRecommendations(recommendations) { await store.insertRecommendations(recommendations); },
    async insertReviews(reviews) {
      await ensureSchema(); if (!reviews.length) return; const db = getSqliteDatabase();
      const write = db.prepare(`INSERT OR IGNORE INTO trade_reviews_v2 (review_id,campaign_id,reviewed_at,strategy_version,strategy_config_version,review_type,process_classification,process_grade,data_completeness,input_fingerprint,payload_json)
        VALUES (@id,@campaignId,@reviewedAt,@strategyVersion,@strategyConfigVersion,@reviewType,@processClassification,@processGrade,@dataCompleteness,@inputFingerprint,@payloadJson)`);
      db.transaction(() => reviews.forEach((item) => write.run({ ...item, payloadJson: JSON.stringify(item) })))();
    },
    async replaceReviews(reviews) { await store.insertReviews(reviews); },
    async insertLinks(links) {
      await ensureSchema(); if (!links.length) return; const db = getSqliteDatabase();
      const write = db.prepare("INSERT OR IGNORE INTO trade_review_event_links (trade_event_id,recommendation_id,linked_at) VALUES (@tradeEventId,@recommendationId,@linkedAt)");
      db.transaction(() => links.forEach((item) => write.run(item)))();
    },
    async recordSync(input) { await ensureSchema(); getSqliteDatabase().prepare("INSERT INTO trade_review_sync_log (synced_at,source,fills_seen,details_json) VALUES (?,?,?,?)").run(nowIso(), input.source, input.fillsSeen, JSON.stringify(input.details)); },
    async readData() {
      await ensureSchema(); const db = getSqliteDatabase();
      const v2 = payload<TradeReview>(db.prepare("SELECT payload_json FROM trade_reviews_v2 ORDER BY reviewed_at DESC").all() as Row[], "payload_json");
      const legacy = v2.length ? [] : (db.prepare("SELECT payload_json FROM trade_reviews ORDER BY reviewed_at DESC").all() as Row[]).map(legacyReview).filter((item): item is TradeReview => item !== null);
      return {
        fills: payload(db.prepare("SELECT raw_json FROM trade_review_fills ORDER BY occurred_at,fill_id").all() as Row[], "raw_json"),
        campaigns: payload(db.prepare("SELECT payload_json FROM trade_review_campaigns ORDER BY opened_at DESC").all() as Row[], "payload_json"),
        recommendations: payload(db.prepare("SELECT payload_json FROM perp_decision_journal ORDER BY recorded_at").all() as Row[], "payload_json"),
        candles: payload(db.prepare("SELECT payload_json FROM trade_review_candles ORDER BY market_id,interval,started_at").all() as Row[], "payload_json"),
        reviews: [...v2, ...legacy],
        links: (db.prepare("SELECT trade_event_id,recommendation_id,linked_at FROM trade_review_event_links").all() as Row[]).map((row) => ({ tradeEventId: String(row.trade_event_id), recommendationId: String(row.recommendation_id), linkedAt: String(row.linked_at) })),
        lastSyncedAt: String((db.prepare("SELECT synced_at FROM trade_review_sync_log ORDER BY id DESC LIMIT 1").get() as Row | undefined)?.synced_at ?? "") || null,
      };
    },
  };
  return store;
}

async function getD1() { const workers = await import("cloudflare:workers"); if (!workers.env.DB) throw new Error("Trade Review database unavailable"); return workers.env.DB; }
async function d1Payload<T>(db: Awaited<ReturnType<typeof getD1>>, sql: string): Promise<T[]> {
  const rows = await db.prepare(sql).all(); return payload<T>(rows.results as Row[], "payload_json");
}
export function createD1TradeReviewStore(): TradeReviewStore {
  const ensureSchema = async () => { await (await getD1()).exec(ENSURE_SCHEMA_SQL); };
  const store: TradeReviewStore = {
    ensureSchema,
    async upsertFills(fills) {
      await ensureSchema(); const db = await getD1();
      for (const item of fills) { const p = fillParams(item); await db.prepare(`INSERT INTO trade_review_fills (fill_id,account_address,market_id,market_identity_status,coin,side,direction,price,size,start_position,closed_pnl,fee,fee_token,occurred_at,source,raw_json,imported_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(fill_id) DO UPDATE SET raw_json=excluded.raw_json,imported_at=excluded.imported_at`)
        .bind(p.fillId,p.accountAddress,p.marketId,p.marketIdentityStatus,p.coin,p.side,p.direction,p.price,p.size,p.startPosition,p.closedPnl,p.fee,p.feeToken,p.occurredAt,p.source,p.rawJson,p.importedAt).run(); }
    },
    async replaceCampaigns(campaigns) {
      await ensureSchema(); const db = await getD1(); await db.prepare("DELETE FROM trade_review_campaigns").run();
      for (const item of campaigns) { const p = campaignParams(item); await db.prepare("INSERT INTO trade_review_campaigns (campaign_id,account_address,market_id,side,opened_at,closed_at,review_type,data_completeness,payload_json,source_updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)").bind(p.campaignId,p.accountAddress,p.marketId,p.side,p.openedAt,p.closedAt,p.reviewType,p.dataCompleteness,p.payloadJson,p.sourceUpdatedAt).run(); }
    },
    async upsertCandles(candles) {
      await ensureSchema(); const db = await getD1();
      for (const item of candles) await db.prepare("INSERT INTO trade_review_candles (market_id,interval,started_at,closed_at,payload_json,imported_at) VALUES (?,?,?,?,?,?) ON CONFLICT(market_id,interval,started_at) DO UPDATE SET closed_at=excluded.closed_at,payload_json=excluded.payload_json,imported_at=excluded.imported_at").bind(item.marketId,item.interval,item.startedAt,item.closedAt,JSON.stringify(item),nowIso()).run();
    },
    async insertRecommendations(recommendations) {
      await ensureSchema(); const db = await getD1(); let inserted = 0; let suppressed = 0;
      for (const item of recommendations) {
        const existing = parse<TradeReviewRecommendation>((await db.prepare("SELECT payload_json FROM perp_decision_journal WHERE decision_id=?").bind(item.id).first() as Row | null)?.payload_json);
        if (existing) { if (JSON.stringify(existing) !== JSON.stringify(item)) throw new Error(`Immutable recommendation conflict for ${item.id}.`); suppressed += 1; continue; }
        const prior = parse<TradeReviewRecommendation>((await db.prepare("SELECT payload_json FROM perp_decision_journal WHERE account_address=? AND market_id=? AND side=? AND strategy_version=? ORDER BY recorded_at DESC LIMIT 1").bind(item.accountAddress,item.marketId,item.side,item.strategyVersion).first() as Row | null)?.payload_json);
        if (shouldSuppress(prior, item)) { suppressed += 1; continue; }
        const p = decisionParams(item); await db.prepare("INSERT INTO perp_decision_journal (decision_id,account_address,market_id,side,campaign_id,recorded_at,valid_from,expires_at,strategy_version,strategy_config_version,action,fingerprint,payload_json,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)").bind(p.decisionId,p.accountAddress,p.marketId,p.side,p.campaignId,p.recordedAt,p.validFrom,p.expiresAt,p.strategyVersion,p.strategyConfigVersion,p.action,p.fingerprint,p.payloadJson,p.createdAt).run(); inserted += 1;
      }
      return { inserted, suppressed };
    },
    async upsertRecommendations(items) { await store.insertRecommendations(items); },
    async insertReviews(reviews) {
      await ensureSchema(); const db = await getD1();
      for (const item of reviews) await db.prepare("INSERT OR IGNORE INTO trade_reviews_v2 (review_id,campaign_id,reviewed_at,strategy_version,strategy_config_version,review_type,process_classification,process_grade,data_completeness,input_fingerprint,payload_json) VALUES (?,?,?,?,?,?,?,?,?,?,?)").bind(item.id,item.campaignId,item.reviewedAt,item.strategyVersion,item.strategyConfigVersion,item.reviewType,item.processClassification,item.processGrade,item.dataCompleteness,item.inputFingerprint,JSON.stringify(item)).run();
    },
    async replaceReviews(items) { await store.insertReviews(items); },
    async insertLinks(links) { await ensureSchema(); const db = await getD1(); for (const item of links) await db.prepare("INSERT OR IGNORE INTO trade_review_event_links (trade_event_id,recommendation_id,linked_at) VALUES (?,?,?)").bind(item.tradeEventId,item.recommendationId,item.linkedAt).run(); },
    async recordSync(input) { await ensureSchema(); await (await getD1()).prepare("INSERT INTO trade_review_sync_log (synced_at,source,fills_seen,details_json) VALUES (?,?,?,?)").bind(nowIso(),input.source,input.fillsSeen,JSON.stringify(input.details)).run(); },
    async readData() {
      await ensureSchema(); const db = await getD1(); const reviews = await d1Payload<TradeReview>(db,"SELECT payload_json FROM trade_reviews_v2 ORDER BY reviewed_at DESC");
      const sync = await db.prepare("SELECT synced_at FROM trade_review_sync_log ORDER BY id DESC LIMIT 1").first();
      const links = await db.prepare("SELECT trade_event_id,recommendation_id,linked_at FROM trade_review_event_links").all();
      return { fills: await d1Payload(db,"SELECT raw_json AS payload_json FROM trade_review_fills ORDER BY occurred_at,fill_id"),
        campaigns: await d1Payload(db,"SELECT payload_json FROM trade_review_campaigns ORDER BY opened_at DESC"),
        recommendations: await d1Payload(db,"SELECT payload_json FROM perp_decision_journal ORDER BY recorded_at"),
        candles: await d1Payload(db,"SELECT payload_json FROM trade_review_candles ORDER BY market_id,interval,started_at"), reviews,
        links: (links.results as Row[]).map((row) => ({ tradeEventId:String(row.trade_event_id),recommendationId:String(row.recommendation_id),linkedAt:String(row.linked_at) })),
        lastSyncedAt: sync ? String((sync as Row).synced_at) : null };
    },
  };
  return store;
}

let activeStore: TradeReviewStore | null = null;
export async function getTradeReviewStore(): Promise<TradeReviewStore> {
  if (!activeStore) activeStore = getPersistenceMode() === "d1" ? createD1TradeReviewStore() : createSqliteTradeReviewStore();
  return activeStore;
}
export function resetTradeReviewStore() { activeStore = null; }
