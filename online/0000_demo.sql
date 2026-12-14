CREATE TABLE `spent` (
	`digest` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	FOREIGN KEY (`name`) REFERENCES `trials`(`name`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `spent_name` ON `spent` (`name`);--> statement-breakpoint
CREATE TABLE `trials` (
	`name` text PRIMARY KEY NOT NULL,
	`salt` text,
	`verifier` text,
	`until` integer NOT NULL,
	`access` text,
	`access_until` integer,
	`refresh` text,
	`rotations` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `trials_access_unique` ON `trials` (`access`);--> statement-breakpoint
CREATE UNIQUE INDEX `trials_refresh_unique` ON `trials` (`refresh`);--> statement-breakpoint
CREATE INDEX `trials_until` ON `trials` (`until`);