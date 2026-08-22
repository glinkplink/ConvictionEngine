CREATE TABLE IF NOT EXISTS trade_review_candles (
  market_id TEXT NOT NULL,
  interval TEXT NOT NULL,
  started_at TEXT NOT NULL,
  closed_at TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  imported_at TEXT NOT NULL,
  PRIMARY KEY (market_id, interval, started_at)
);
CREATE INDEX IF NOT EXISTS trade_review_candles_lookup_idx
  ON trade_review_candles(market_id, interval, closed_at);

CREATE TABLE IF NOT EXISTS perp_decision_journal (
  decision_id TEXT PRIMARY KEY NOT NULL,
  account_address TEXT NOT NULL,
  market_id TEXT NOT NULL,
  side TEXT NOT NULL,
  campaign_id TEXT,
  recorded_at TEXT NOT NULL,
  valid_from TEXT NOT NULL,
  expires_at TEXT,
  strategy_version TEXT NOT NULL,
  strategy_config_version TEXT NOT NULL,
  action TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS perp_decision_identity_idx
  ON perp_decision_journal(account_address, market_id, side, strategy_version, recorded_at DESC);
CREATE INDEX IF NOT EXISTS perp_decision_fingerprint_idx
  ON perp_decision_journal(account_address, market_id, side, strategy_version, fingerprint);

CREATE TABLE IF NOT EXISTS trade_reviews_v2 (
  review_id TEXT PRIMARY KEY NOT NULL,
  campaign_id TEXT NOT NULL,
  reviewed_at TEXT NOT NULL,
  strategy_version TEXT,
  strategy_config_version TEXT,
  review_type TEXT NOT NULL,
  process_classification TEXT NOT NULL,
  process_grade TEXT NOT NULL,
  data_completeness TEXT NOT NULL,
  input_fingerprint TEXT NOT NULL,
  payload_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS trade_reviews_v2_campaign_idx
  ON trade_reviews_v2(campaign_id, strategy_version, reviewed_at DESC);

CREATE TABLE IF NOT EXISTS trade_review_event_links (
  trade_event_id TEXT PRIMARY KEY NOT NULL,
  recommendation_id TEXT NOT NULL,
  linked_at TEXT NOT NULL
);
