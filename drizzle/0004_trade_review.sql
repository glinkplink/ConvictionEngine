CREATE TABLE IF NOT EXISTS trade_review_fills (
  fill_id TEXT PRIMARY KEY NOT NULL,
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
  campaign_id TEXT PRIMARY KEY NOT NULL,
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
  recommendation_id TEXT PRIMARY KEY NOT NULL,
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
  campaign_id TEXT PRIMARY KEY NOT NULL,
  reviewed_at TEXT NOT NULL,
  strategy_version TEXT,
  review_type TEXT NOT NULL,
  process_classification TEXT NOT NULL,
  process_grade TEXT NOT NULL,
  data_completeness TEXT NOT NULL,
  payload_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS trade_review_sync_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
  synced_at TEXT NOT NULL,
  source TEXT NOT NULL,
  fills_seen INTEGER NOT NULL,
  details_json TEXT NOT NULL
);
