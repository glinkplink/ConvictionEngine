CREATE TABLE `lab1000x_scopes` (
  `id` text PRIMARY KEY,
  `mode` text NOT NULL,
  `network` text NOT NULL,
  `account_address` text,
  `policy_id` text NOT NULL,
  `policy_digest` text NOT NULL,
  `config_digest` text NOT NULL,
  `adoption_status` text NOT NULL,
  `revision` integer NOT NULL,
  `created_at` text NOT NULL,
  `updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `lab1000x_account_state` (
  `scope_id` text PRIMARY KEY,
  `high_water_nav` real,
  `locked_milestone` real,
  `day_latch_day` text,
  `day_latch_fraction` real,
  `day_latch_dollar_ceiling` real,
  `week_id` text,
  `week_open_trading_equity` real,
  `weekly_lock_until` text,
  `weekly_breach_week` text,
  `protection_ack_milestone` real,
  `human_recovery` integer NOT NULL DEFAULT 0,
  `paper_trading_equity` real NOT NULL,
  `revision` integer NOT NULL,
  `updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `lab1000x_snapshots` (
  `id` text PRIMARY KEY,
  `scope_id` text NOT NULL,
  `network` text NOT NULL,
  `market_id` text NOT NULL,
  `dex` text NOT NULL,
  `coin` text NOT NULL,
  `display_symbol` text NOT NULL,
  `as_of` text,
  `account_as_of` text,
  `payload_json` text NOT NULL,
  `coverage_json` text NOT NULL,
  `digest` text NOT NULL,
  `created_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `lab1000x_campaigns` (
  `id` text PRIMARY KEY,
  `scope_id` text NOT NULL,
  `state` text NOT NULL,
  `symbol` text NOT NULL,
  `market_id` text NOT NULL,
  `dex` text NOT NULL,
  `coin` text NOT NULL,
  `display_symbol` text NOT NULL,
  `side` text NOT NULL,
  `setup` text NOT NULL,
  `thesis_id` text NOT NULL,
  `thesis` text NOT NULL,
  `theme` text NOT NULL,
  `provider` text,
  `revision` integer NOT NULL,
  `created_at` text NOT NULL,
  `armed_at` text,
  `closed_at` text,
  `plan_id` text,
  `authorized_r0` real,
  `stop_price` real,
  `quantity` real,
  `exit_reason` text,
  `signal_candle_ms` integer,
  `actual_net_pnl` real,
  `applied_net_pnl` real,
  `reserved` integer NOT NULL DEFAULT 0,
  `paper` integer NOT NULL,
  `operator_reported_stop` real
);
--> statement-breakpoint
CREATE TABLE `lab1000x_plans` (
  `id` text PRIMARY KEY,
  `campaign_id` text NOT NULL,
  `scope_id` text NOT NULL,
  `revision` integer NOT NULL,
  `proposal_json` text NOT NULL,
  `proposal_hash` text NOT NULL,
  `created_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `lab1000x_checks` (
  `id` text PRIMARY KEY,
  `plan_id` text NOT NULL,
  `campaign_id` text NOT NULL,
  `scope_id` text NOT NULL,
  `snapshot_id` text NOT NULL,
  `plan_revision` integer NOT NULL,
  `assessment_json` text NOT NULL,
  `ticket_preview_json` text NOT NULL,
  `ticket_digest` text NOT NULL,
  `policy_digest` text NOT NULL,
  `config_digest` text NOT NULL,
  `snapshot_digest` text NOT NULL,
  `allowed` integer NOT NULL,
  `persisted_account` integer NOT NULL,
  `valid` integer NOT NULL,
  `created_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `lab1000x_arm_receipts` (
  `id` text PRIMARY KEY,
  `plan_id` text NOT NULL,
  `check_id` text NOT NULL,
  `campaign_id` text NOT NULL,
  `scope_id` text NOT NULL,
  `snapshot_id` text NOT NULL,
  `proposal_hash` text NOT NULL,
  `receipt_hash` text NOT NULL,
  `canonical_bytes` text NOT NULL,
  `serializer_version` text NOT NULL,
  `ticket_json` text NOT NULL,
  `ticket_text` text NOT NULL,
  `confirmation` text NOT NULL,
  `idempotency_key` text NOT NULL,
  `created_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `lab1000x_events` (
  `id` text PRIMARY KEY,
  `scope_id` text NOT NULL,
  `campaign_id` text,
  `kind` text NOT NULL,
  `payload_json` text NOT NULL,
  `created_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `lab1000x_violations` (
  `id` text PRIMARY KEY,
  `scope_id` text NOT NULL,
  `campaign_id` text,
  `rule` text NOT NULL,
  `command` text NOT NULL,
  `detail` text NOT NULL,
  `created_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `lab1000x_cashflows` (
  `id` text PRIMARY KEY,
  `scope_id` text NOT NULL,
  `kind` text NOT NULL,
  `amount` real NOT NULL,
  `note` text NOT NULL,
  `created_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `lab1000x_milestones` (
  `id` text PRIMARY KEY,
  `scope_id` text NOT NULL,
  `milestone` real NOT NULL,
  `locked_at` text NOT NULL,
  `protected_floor` real NOT NULL,
  `milestone_basis` real NOT NULL,
  `campaign_nav` real NOT NULL
);
--> statement-breakpoint
CREATE TABLE `lab1000x_oi_samples` (
  `id` text PRIMARY KEY,
  `scope_id` text NOT NULL,
  `network` text NOT NULL,
  `market_id` text NOT NULL,
  `dex` text NOT NULL,
  `oi` real NOT NULL,
  `sampled_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `lab1000x_jev_collections` (
  `id` text PRIMARY KEY,
  `scope_id` text NOT NULL,
  `snapshot_id` text,
  `network` text NOT NULL,
  `market_id` text NOT NULL,
  `dex` text NOT NULL,
  `coin` text NOT NULL,
  `status` text NOT NULL,
  `request_hash` text NOT NULL,
  `request_json` text NOT NULL,
  `provider_version` text,
  `response_json` text,
  `error` text,
  `collected_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `lab1000x_arm_idempotency` ON `lab1000x_arm_receipts` (`scope_id`, `idempotency_key`);
--> statement-breakpoint
CREATE UNIQUE INDEX `lab1000x_milestone_lock` ON `lab1000x_milestones` (`scope_id`, `milestone`);
--> statement-breakpoint
CREATE INDEX `lab1000x_campaigns_scope` ON `lab1000x_campaigns` (`scope_id`, `state`);
--> statement-breakpoint
CREATE INDEX `lab1000x_oi_market` ON `lab1000x_oi_samples` (`network`, `market_id`, `sampled_at`);
