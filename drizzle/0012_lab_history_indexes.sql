CREATE INDEX `lab1000x_snapshots_scope` ON `lab1000x_snapshots` (`scope_id`, `created_at`);
--> statement-breakpoint
CREATE INDEX `lab1000x_events_scope` ON `lab1000x_events` (`scope_id`, `created_at`);
--> statement-breakpoint
CREATE INDEX `lab1000x_events_campaign` ON `lab1000x_events` (`campaign_id`);
--> statement-breakpoint
CREATE INDEX `lab1000x_checks_scope` ON `lab1000x_checks` (`scope_id`);
--> statement-breakpoint
CREATE INDEX `lab1000x_checks_campaign` ON `lab1000x_checks` (`campaign_id`, `created_at`);
--> statement-breakpoint
CREATE INDEX `lab1000x_plans_scope` ON `lab1000x_plans` (`scope_id`);
--> statement-breakpoint
CREATE INDEX `lab1000x_plans_campaign` ON `lab1000x_plans` (`campaign_id`, `revision`);
--> statement-breakpoint
CREATE INDEX `lab1000x_cashflows_scope` ON `lab1000x_cashflows` (`scope_id`, `created_at`);
--> statement-breakpoint
CREATE INDEX `lab1000x_violations_scope` ON `lab1000x_violations` (`scope_id`, `created_at`);
--> statement-breakpoint
CREATE INDEX `lab1000x_violations_campaign` ON `lab1000x_violations` (`campaign_id`);
