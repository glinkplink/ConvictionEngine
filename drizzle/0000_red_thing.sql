CREATE TABLE `snapshots` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`snapshot_at` text NOT NULL,
	`previous_snapshot_at` text,
	`trigger` text DEFAULT 'seed' NOT NULL,
	`payload_json` text NOT NULL,
	`created_at` text NOT NULL
);
