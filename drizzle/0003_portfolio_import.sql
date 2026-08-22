CREATE TABLE IF NOT EXISTS portfolio_imports (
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
  portfolio_nav REAL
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
CREATE INDEX IF NOT EXISTS portfolio_imports_hash_idx ON portfolio_imports(source_file_hash);
