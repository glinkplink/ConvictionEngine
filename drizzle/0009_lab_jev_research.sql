CREATE TABLE `lab1000x_assessments` (
  `id` text PRIMARY KEY,
  `analysis_id` text NOT NULL,
  `scope_id` text NOT NULL,
  `snapshot_id` text NOT NULL,
  `network` text NOT NULL,
  `market_id` text NOT NULL,
  `dex` text NOT NULL,
  `coin` text NOT NULL,
  `analysis_state` text NOT NULL,
  `episode_bar_open` text,
  `market_evidence_hash` text NOT NULL,
  `assessment_json` text NOT NULL,
  `policy_id` text NOT NULL,
  `schema_version` text NOT NULL,
  `created_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `lab1000x_assessment_identity` ON `lab1000x_assessments` (`analysis_id`);
--> statement-breakpoint
CREATE TABLE `lab1000x_jev_observations` (
  `id` text PRIMARY KEY,
  `observation_key` text NOT NULL,
  `assessment_id` text NOT NULL,
  `analysis_id` text NOT NULL,
  `snapshot_id` text NOT NULL,
  `scope_id` text NOT NULL,
  `network` text NOT NULL,
  `market_id` text NOT NULL,
  `dex` text NOT NULL,
  `coin` text NOT NULL,
  `episode_bar_open` text,
  `market_evidence_hash` text NOT NULL,
  `request_hash` text NOT NULL,
  `snapshot_digest` text NOT NULL,
  `policy_id` text NOT NULL,
  `policy_digest` text NOT NULL,
  `schema_version` text NOT NULL,
  `rubric_version` text NOT NULL,
  `requested_model` text NOT NULL,
  `resolved_model` text,
  `analysis_state` text NOT NULL,
  `candidate_setup` text,
  `candidate_side` text,
  `campaign_id` text,
  `outcome_json` text,
  `answers_json` text NOT NULL,
  `availability_json` text NOT NULL,
  `collection_status` text NOT NULL,
  `evidence_as_of` text,
  `collected_at` text NOT NULL,
  `error` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `lab1000x_jev_observation_key` ON `lab1000x_jev_observations` (`observation_key`);
--> statement-breakpoint
CREATE TABLE `lab1000x_jev_attempts` (
  `id` text PRIMARY KEY,
  `scope_id` text NOT NULL,
  `snapshot_id` text,
  `analysis_id` text,
  `status` text NOT NULL,
  `request_hash` text,
  `error` text,
  `collected_at` text NOT NULL
);
