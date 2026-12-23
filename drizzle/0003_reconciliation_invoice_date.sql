CREATE TABLE `__new_reconciliation_results` (
	`id` text PRIMARY KEY NOT NULL,
	`from_snapshot_id` text NOT NULL,
	`to_snapshot_id` text NOT NULL,
	`invoice_identity_id` text NOT NULL,
	`finding_type` text NOT NULL,
	`before_snapshot_invoice_id` text,
	`after_snapshot_invoice_id` text,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`from_snapshot_id`) REFERENCES `erp_snapshots`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`to_snapshot_id`) REFERENCES `erp_snapshots`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`invoice_identity_id`) REFERENCES `invoice_identities`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`before_snapshot_invoice_id`) REFERENCES `snapshot_invoices`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`after_snapshot_invoice_id`) REFERENCES `snapshot_invoices`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "reconciliation_results_type_check" CHECK("__new_reconciliation_results"."finding_type" IN ('FINANCIAL_CHANGED', 'INVOICE_DATE_CHANGED', 'DUE_DATE_CHANGED', 'NO_LONGER_OUTSTANDING', 'OUTSTANDING_REOPENED', 'MISSING_FROM_IMPORT'))
);
--> statement-breakpoint
INSERT INTO `__new_reconciliation_results`(
	`id`,
	`from_snapshot_id`,
	`to_snapshot_id`,
	`invoice_identity_id`,
	`finding_type`,
	`before_snapshot_invoice_id`,
	`after_snapshot_invoice_id`,
	`created_at`
)
SELECT
	`id`,
	`from_snapshot_id`,
	`to_snapshot_id`,
	`invoice_identity_id`,
	`finding_type`,
	`before_snapshot_invoice_id`,
	`after_snapshot_invoice_id`,
	`created_at`
FROM `reconciliation_results`;
--> statement-breakpoint
DROP TABLE `reconciliation_results`;
--> statement-breakpoint
ALTER TABLE `__new_reconciliation_results` RENAME TO `reconciliation_results`;
--> statement-breakpoint
CREATE UNIQUE INDEX `reconciliation_results_finding_unique` ON `reconciliation_results` (`from_snapshot_id`,`to_snapshot_id`,`invoice_identity_id`,`finding_type`);
--> statement-breakpoint
CREATE INDEX `reconciliation_results_invoice_idx` ON `reconciliation_results` (`invoice_identity_id`);
--> statement-breakpoint
CREATE INDEX `reconciliation_results_transition_idx` ON `reconciliation_results` (`from_snapshot_id`,`to_snapshot_id`);
