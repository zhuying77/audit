CREATE TABLE `import_batch` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`file_name` text NOT NULL,
	`file_hash` text NOT NULL,
	`version_code` text NOT NULL,
	`importer` text DEFAULT '演示账号' NOT NULL,
	`import_time` text NOT NULL,
	`status` text DEFAULT 'parsed' NOT NULL,
	`upload_path` text NOT NULL,
	`stats_json` text DEFAULT '{}' NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `import_batch_file_hash_unique` ON `import_batch` (`file_hash`);--> statement-breakpoint
CREATE TABLE `import_item_result` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`batch_id` integer NOT NULL,
	`code` text NOT NULL,
	`subsection_code` text NOT NULL,
	`confidence` text DEFAULT 'ok' NOT NULL,
	`parsed_json` text NOT NULL,
	`review_status` text DEFAULT 'pending' NOT NULL,
	`reviewer` text,
	`reviewed_at` text
);
