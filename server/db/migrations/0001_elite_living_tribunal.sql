CREATE TABLE `audit_item` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`code` text NOT NULL,
	`version_code` text NOT NULL,
	`discipline_code` text NOT NULL,
	`subsection_code` text NOT NULL,
	`text_en` text NOT NULL,
	`text_zh` text,
	`translation_status` text DEFAULT 'pending' NOT NULL,
	`nature` text NOT NULL,
	`markers_json` text DEFAULT '[]' NOT NULL,
	`actions_json` text DEFAULT '[]' NOT NULL,
	`guidance` text,
	`maturity_desired` text,
	`maturity_suitability` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_audit_item_code_version` ON `audit_item` (`code`,`version_code`);--> statement-breakpoint
CREATE TABLE `maturity_criteria` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`item_code` text NOT NULL,
	`version_code` text NOT NULL,
	`tier_level` text NOT NULL,
	`seq` text NOT NULL,
	`text` text NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE `standard_discipline` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`code` text NOT NULL,
	`name` text NOT NULL,
	`not_applicable` integer DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `standard_discipline_code_unique` ON `standard_discipline` (`code`);--> statement-breakpoint
CREATE TABLE `standard_subsection` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`discipline_code` text NOT NULL,
	`version_code` text NOT NULL,
	`code` text NOT NULL,
	`title` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `standard_version` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`code` text NOT NULL,
	`name` text NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `standard_version_code_unique` ON `standard_version` (`code`);