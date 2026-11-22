ALTER TABLE `import_item_result` ADD `revised_json` text;--> statement-breakpoint
ALTER TABLE `import_item_result` ADD `source_json` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `import_item_result` ADD `residual_dispositions_json` text DEFAULT '[]' NOT NULL;