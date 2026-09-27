CREATE TABLE `lab1000x_operator_reports` (
  `id` text PRIMARY KEY,
  `scope_id` text NOT NULL,
  `campaign_id` text NOT NULL,
  `report_id` text NOT NULL,
  `terms_hash` text NOT NULL,
  `result_json` text NOT NULL,
  `created_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `lab1000x_operator_report_identity` ON `lab1000x_operator_reports` (`scope_id`, `report_id`);
