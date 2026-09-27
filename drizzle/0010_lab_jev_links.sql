CREATE TABLE `lab1000x_jev_links` (
  `id` text PRIMARY KEY,
  `observation_id` text NOT NULL,
  `observation_key` text NOT NULL,
  `scope_id` text NOT NULL,
  `snapshot_id` text NOT NULL,
  `analysis_id` text NOT NULL,
  `assessment_id` text,
  `campaign_id` text,
  `request_hash` text,
  `collected_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `lab1000x_jev_link_request` ON `lab1000x_jev_links` (`observation_key`, `scope_id`, `snapshot_id`, `analysis_id`);
--> statement-breakpoint
INSERT INTO `lab1000x_jev_links` (`id`, `observation_id`, `observation_key`, `scope_id`, `snapshot_id`, `analysis_id`, `assessment_id`, `campaign_id`, `request_hash`, `collected_at`)
SELECT `id`, `id`, `observation_key`, `scope_id`, `snapshot_id`, `analysis_id`, `assessment_id`, `campaign_id`, `request_hash`, `collected_at`
FROM `lab1000x_jev_observations`
WHERE NOT EXISTS (
  SELECT 1 FROM `lab1000x_jev_links`
  WHERE `lab1000x_jev_links`.`observation_key` = `lab1000x_jev_observations`.`observation_key`
    AND `lab1000x_jev_links`.`scope_id` = `lab1000x_jev_observations`.`scope_id`
    AND `lab1000x_jev_links`.`snapshot_id` = `lab1000x_jev_observations`.`snapshot_id`
    AND `lab1000x_jev_links`.`analysis_id` = `lab1000x_jev_observations`.`analysis_id`
);
