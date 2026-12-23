CREATE TABLE `import_candidate_staging` (
	`id` text PRIMARY KEY NOT NULL,
	`import_attempt_id` text NOT NULL,
	`snapshot_id` text NOT NULL,
	`snapshot_date` text NOT NULL,
	`version` integer NOT NULL,
	`content_fingerprint` text NOT NULL,
	`predecessor_snapshot_id` text,
	`revised_from_snapshot_id` text,
	`created_by_user_id` text NOT NULL,
	`expected_candidate_row_count` integer NOT NULL,
	`expected_reconciliation_row_count` integer NOT NULL,
	`status` text NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`import_attempt_id`) REFERENCES `import_attempts`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`created_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT `import_candidate_staging_status_check` CHECK(`status` IN ('STAGING', 'FINALIZED', 'FAILED')),
	CONSTRAINT `import_candidate_staging_version_check` CHECK(`version` > 0),
	CONSTRAINT `import_candidate_staging_candidate_count_check` CHECK(`expected_candidate_row_count` >= 0),
	CONSTRAINT `import_candidate_staging_reconciliation_count_check` CHECK(`expected_reconciliation_row_count` >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `import_candidate_staging_attempt_unique` ON `import_candidate_staging` (`import_attempt_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `import_candidate_staging_snapshot_unique` ON `import_candidate_staging` (`snapshot_id`);--> statement-breakpoint
CREATE INDEX `import_candidate_staging_status_idx` ON `import_candidate_staging` (`status`,`created_at`);--> statement-breakpoint
CREATE TABLE `import_candidate_invoice_rows` (
	`id` text PRIMARY KEY NOT NULL,
	`staging_id` text NOT NULL,
	`customer_record_id` text NOT NULL,
	`invoice_identity_id` text NOT NULL,
	`fcnoinv` text NOT NULL,
	`fckdcust` text NOT NULL,
	`customer_display_name` text,
	`fdtgl` text NOT NULL,
	`fdjt` text NOT NULL,
	`fnthrg` text NOT NULL,
	`fnongkir` text NOT NULL,
	`fnpisau` text NOT NULL,
	`fndp` text NOT NULL,
	`fntbyr` text NOT NULL,
	`fnsaldo` text NOT NULL,
	`source_row` integer NOT NULL,
	FOREIGN KEY (`staging_id`) REFERENCES `import_candidate_staging`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT `import_candidate_invoice_rows_source_check` CHECK(`source_row` > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `import_candidate_invoice_rows_invoice_unique` ON `import_candidate_invoice_rows` (`staging_id`,`fcnoinv`);--> statement-breakpoint
CREATE UNIQUE INDEX `import_candidate_invoice_rows_identity_unique` ON `import_candidate_invoice_rows` (`staging_id`,`invoice_identity_id`);--> statement-breakpoint
CREATE INDEX `import_candidate_invoice_rows_staging_idx` ON `import_candidate_invoice_rows` (`staging_id`);--> statement-breakpoint
CREATE TABLE `import_candidate_reconciliation_rows` (
	`id` text PRIMARY KEY NOT NULL,
	`staging_id` text NOT NULL,
	`from_snapshot_id` text NOT NULL,
	`invoice_identity_id` text NOT NULL,
	`finding_type` text NOT NULL,
	`before_snapshot_invoice_id` text,
	`after_snapshot_invoice_id` text,
	FOREIGN KEY (`staging_id`) REFERENCES `import_candidate_staging`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT `import_candidate_reconciliation_rows_type_check` CHECK(`finding_type` IN ('FINANCIAL_CHANGED', 'INVOICE_DATE_CHANGED', 'DUE_DATE_CHANGED', 'NO_LONGER_OUTSTANDING', 'OUTSTANDING_REOPENED', 'MISSING_FROM_IMPORT'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `import_candidate_reconciliation_rows_finding_unique` ON `import_candidate_reconciliation_rows` (`staging_id`,`invoice_identity_id`,`finding_type`);--> statement-breakpoint
CREATE INDEX `import_candidate_reconciliation_rows_staging_idx` ON `import_candidate_reconciliation_rows` (`staging_id`);--> statement-breakpoint
CREATE TRIGGER `import_candidate_staging_identity_immutable`
BEFORE UPDATE OF `id`, `import_attempt_id`, `snapshot_id`, `snapshot_date`, `version`,
  `content_fingerprint`, `predecessor_snapshot_id`, `revised_from_snapshot_id`,
  `created_by_user_id`, `expected_candidate_row_count`, `expected_reconciliation_row_count`
ON `import_candidate_staging`
BEGIN
	SELECT RAISE(ABORT, 'candidate staging identity is immutable');
END;--> statement-breakpoint
CREATE TRIGGER `import_candidate_staging_status_transition_guard`
BEFORE UPDATE OF `status` ON `import_candidate_staging`
WHEN OLD.`status` <> 'STAGING' OR NEW.`status` NOT IN ('FINALIZED', 'FAILED')
BEGIN
	SELECT RAISE(ABORT, 'candidate staging status transition is invalid');
END;--> statement-breakpoint
CREATE TRIGGER `import_candidate_invoice_rows_insert_guard`
BEFORE INSERT ON `import_candidate_invoice_rows`
WHEN NOT EXISTS (
  SELECT 1 FROM `import_candidate_staging` s
  WHERE s.`id` = NEW.`staging_id` AND s.`status` = 'STAGING'
)
BEGIN
	SELECT RAISE(ABORT, 'candidate invoice rows require STAGING state');
END;--> statement-breakpoint
CREATE TRIGGER `import_candidate_invoice_rows_immutable_update`
BEFORE UPDATE ON `import_candidate_invoice_rows`
BEGIN
	SELECT RAISE(ABORT, 'candidate invoice rows are immutable');
END;--> statement-breakpoint
CREATE TRIGGER `import_candidate_invoice_rows_immutable_delete`
BEFORE DELETE ON `import_candidate_invoice_rows`
BEGIN
	SELECT RAISE(ABORT, 'candidate invoice rows cannot be deleted');
END;--> statement-breakpoint
CREATE TRIGGER `import_candidate_reconciliation_rows_insert_guard`
BEFORE INSERT ON `import_candidate_reconciliation_rows`
WHEN NOT EXISTS (
  SELECT 1 FROM `import_candidate_staging` s
  WHERE s.`id` = NEW.`staging_id` AND s.`status` = 'STAGING'
)
BEGIN
	SELECT RAISE(ABORT, 'candidate reconciliation rows require STAGING state');
END;--> statement-breakpoint
CREATE TRIGGER `import_candidate_reconciliation_rows_immutable_update`
BEFORE UPDATE ON `import_candidate_reconciliation_rows`
BEGIN
	SELECT RAISE(ABORT, 'candidate reconciliation rows are immutable');
END;--> statement-breakpoint
CREATE TRIGGER `import_candidate_reconciliation_rows_immutable_delete`
BEFORE DELETE ON `import_candidate_reconciliation_rows`
BEGIN
	SELECT RAISE(ABORT, 'candidate reconciliation rows cannot be deleted');
END;--> statement-breakpoint
CREATE TRIGGER `import_candidate_staging_finalization_guard`
BEFORE UPDATE OF `status` ON `import_candidate_staging`
WHEN NEW.`status` = 'FINALIZED' AND NOT EXISTS (
  SELECT 1
  FROM `import_attempts` a
  JOIN `erp_snapshots` s ON s.`import_attempt_id` = a.`id`
  WHERE a.`id` = OLD.`import_attempt_id`
    AND a.`status` = 'PREPARED'
    AND a.`content_fingerprint` = OLD.`content_fingerprint`
    AND a.`content_fingerprint_version` IS NOT NULL
    AND a.`content_fingerprint_algorithm` IS NOT NULL
    AND s.`id` = OLD.`snapshot_id`
    AND s.`status` = 'PREPARED'
    AND s.`snapshot_date` = OLD.`snapshot_date`
    AND s.`version` = OLD.`version`
    AND s.`content_fingerprint` = OLD.`content_fingerprint`
    AND (SELECT COUNT(*) FROM `import_candidate_invoice_rows` staged WHERE staged.`staging_id` = OLD.`id`) = OLD.`expected_candidate_row_count`
    AND (SELECT COUNT(*) FROM `snapshot_invoices` durable WHERE durable.`snapshot_id` = OLD.`snapshot_id`) = OLD.`expected_candidate_row_count`
    AND (SELECT COUNT(*) FROM `import_candidate_reconciliation_rows` staged WHERE staged.`staging_id` = OLD.`id`) = OLD.`expected_reconciliation_row_count`
    AND (SELECT COUNT(*) FROM `reconciliation_results` durable WHERE durable.`to_snapshot_id` = OLD.`snapshot_id`) = OLD.`expected_reconciliation_row_count`
)
BEGIN
	SELECT RAISE(ABORT, 'candidate staging finalization guard failed');
END;--> statement-breakpoint
CREATE TRIGGER `snapshot_invoices_finalized_staging_insert_guard`
BEFORE INSERT ON `snapshot_invoices`
WHEN EXISTS (
  SELECT 1 FROM `import_candidate_staging` s
  WHERE s.`snapshot_id` = NEW.`snapshot_id` AND s.`status` <> 'STAGING'
)
BEGIN
	SELECT RAISE(ABORT, 'finalized staged financial rows cannot be extended');
END;--> statement-breakpoint
CREATE TRIGGER `reconciliation_results_finalized_staging_insert_guard`
BEFORE INSERT ON `reconciliation_results`
WHEN EXISTS (
  SELECT 1 FROM `import_candidate_staging` s
  WHERE s.`snapshot_id` = NEW.`to_snapshot_id` AND s.`status` <> 'STAGING'
)
BEGIN
	SELECT RAISE(ABORT, 'finalized staged reconciliation cannot be extended');
END;
