ALTER TABLE `import_attempts` ADD `content_fingerprint_version` text;--> statement-breakpoint
ALTER TABLE `import_attempts` ADD `content_fingerprint_algorithm` text;--> statement-breakpoint
ALTER TABLE `import_attempts` ADD `snapshot_classification` text CHECK (`snapshot_classification` IS NULL OR `snapshot_classification` IN ('FIRST_SNAPSHOT', 'NEWER_SNAPSHOT', 'IDEMPOTENT_SAME_DATE', 'REVISED_SAME_DATE'));--> statement-breakpoint
ALTER TABLE `import_attempts` ADD `expected_active_state_exists` integer CHECK (`expected_active_state_exists` IS NULL OR `expected_active_state_exists` IN (0, 1));--> statement-breakpoint
ALTER TABLE `import_attempts` ADD `declared_export_range_start` text CHECK (`declared_export_range_start` IS NULL OR (length(`declared_export_range_start`) = 10 AND substr(`declared_export_range_start`, 5, 1) = '-' AND substr(`declared_export_range_start`, 8, 1) = '-'));--> statement-breakpoint
ALTER TABLE `import_attempts` ADD `declared_export_range_end` text CHECK (`declared_export_range_end` IS NULL OR (length(`declared_export_range_end`) = 10 AND substr(`declared_export_range_end`, 5, 1) = '-' AND substr(`declared_export_range_end`, 8, 1) = '-'));--> statement-breakpoint
ALTER TABLE `import_attempts` ADD `export_range_confirmation_required` integer CHECK (`export_range_confirmation_required` IS NULL OR `export_range_confirmation_required` IN (0, 1));--> statement-breakpoint
ALTER TABLE `import_attempts` ADD `failure_details_json` text;
