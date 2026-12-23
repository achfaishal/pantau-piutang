CREATE TABLE `active_snapshot_state` (
	`state_key` text PRIMARY KEY NOT NULL,
	`active_snapshot_id` text,
	`revision` integer DEFAULT 0 NOT NULL,
	`updated_by_user_id` text,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`active_snapshot_id`) REFERENCES `erp_snapshots`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`updated_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "active_snapshot_state_singleton_check" CHECK("active_snapshot_state"."state_key" = 'PRIMARY'),
	CONSTRAINT "active_snapshot_state_revision_check" CHECK("active_snapshot_state"."revision" >= 0)
);
--> statement-breakpoint
CREATE TABLE `ar_customers` (
	`id` text PRIMARY KEY NOT NULL,
	`fckdcust` text NOT NULL,
	`display_name` text,
	`is_active` integer DEFAULT true NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	CONSTRAINT "ar_customers_fckdcust_text_check" CHECK(typeof("ar_customers"."fckdcust") = 'text' AND length("ar_customers"."fckdcust") > 0 AND "ar_customers"."fckdcust" = trim("ar_customers"."fckdcust"))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ar_customers_fckdcust_unique` ON `ar_customers` (`fckdcust`);--> statement-breakpoint
CREATE TABLE `audit_events` (
	`id` text PRIMARY KEY NOT NULL,
	`event_type` text NOT NULL,
	`actor_user_id` text,
	`actor_role` text,
	`occurred_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`outcome` text NOT NULL,
	`correlation_id` text NOT NULL,
	`entity_type` text,
	`entity_id` text,
	`metadata_json` text,
	FOREIGN KEY (`actor_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "audit_events_actor_role_check" CHECK("audit_events"."actor_role" IS NULL OR "audit_events"."actor_role" IN ('AR_ADMIN', 'AR_SUPERVISOR'))
);
--> statement-breakpoint
CREATE INDEX `audit_events_occurred_idx` ON `audit_events` (`occurred_at`);--> statement-breakpoint
CREATE INDEX `audit_events_actor_time_idx` ON `audit_events` (`actor_user_id`,`occurred_at`);--> statement-breakpoint
CREATE INDEX `audit_events_type_time_idx` ON `audit_events` (`event_type`,`occurred_at`);--> statement-breakpoint
CREATE INDEX `audit_events_correlation_idx` ON `audit_events` (`correlation_id`);--> statement-breakpoint
CREATE TABLE `collection_contact_versions` (
	`id` text PRIMARY KEY NOT NULL,
	`customer_id` text NOT NULL,
	`version` integer NOT NULL,
	`phone_e164` text NOT NULL,
	`pic_name` text,
	`is_active` integer DEFAULT true NOT NULL,
	`valid_from` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`valid_to` text,
	`created_by_user_id` text,
	`change_reason` text,
	FOREIGN KEY (`customer_id`) REFERENCES `ar_customers`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`created_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "collection_contact_versions_version_check" CHECK("collection_contact_versions"."version" > 0),
	CONSTRAINT "collection_contact_versions_active_period_check" CHECK(("collection_contact_versions"."is_active" = 1 AND "collection_contact_versions"."valid_to" IS NULL) OR "collection_contact_versions"."is_active" = 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `collection_contact_versions_customer_version_unique` ON `collection_contact_versions` (`customer_id`,`version`);--> statement-breakpoint
CREATE UNIQUE INDEX `collection_contact_versions_one_active_unique` ON `collection_contact_versions` (`customer_id`) WHERE "collection_contact_versions"."is_active" = 1;--> statement-breakpoint
CREATE INDEX `collection_contact_versions_customer_history_idx` ON `collection_contact_versions` (`customer_id`,`version`);--> statement-breakpoint
CREATE TABLE `erp_snapshots` (
	`id` text PRIMARY KEY NOT NULL,
	`import_attempt_id` text NOT NULL,
	`snapshot_date` text NOT NULL,
	`version` integer NOT NULL,
	`status` text NOT NULL,
	`content_fingerprint` text NOT NULL,
	`predecessor_snapshot_id` text,
	`revised_from_snapshot_id` text,
	`created_by_user_id` text NOT NULL,
	`prepared_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`accepted_at` text,
	`activated_at` text,
	FOREIGN KEY (`import_attempt_id`) REFERENCES `import_attempts`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`predecessor_snapshot_id`) REFERENCES `erp_snapshots`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`revised_from_snapshot_id`) REFERENCES `erp_snapshots`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`created_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "erp_snapshots_version_check" CHECK("erp_snapshots"."version" > 0),
	CONSTRAINT "erp_snapshots_status_check" CHECK("erp_snapshots"."status" IN ('PREPARED', 'ACCEPTED', 'ABANDONED')),
	CONSTRAINT "erp_snapshots_date_shape_check" CHECK(length("erp_snapshots"."snapshot_date") = 10 AND substr("erp_snapshots"."snapshot_date", 5, 1) = '-' AND substr("erp_snapshots"."snapshot_date", 8, 1) = '-'),
	CONSTRAINT "erp_snapshots_accepted_timestamps_check" CHECK("erp_snapshots"."status" <> 'ACCEPTED' OR ("erp_snapshots"."accepted_at" IS NOT NULL AND "erp_snapshots"."activated_at" IS NOT NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `erp_snapshots_import_attempt_unique` ON `erp_snapshots` (`import_attempt_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `erp_snapshots_date_version_unique` ON `erp_snapshots` (`snapshot_date`,`version`);--> statement-breakpoint
CREATE UNIQUE INDEX `erp_snapshots_accepted_content_unique` ON `erp_snapshots` (`snapshot_date`,`content_fingerprint`) WHERE "erp_snapshots"."status" = 'ACCEPTED';--> statement-breakpoint
CREATE INDEX `erp_snapshots_predecessor_idx` ON `erp_snapshots` (`predecessor_snapshot_id`);--> statement-breakpoint
CREATE INDEX `erp_snapshots_revised_from_idx` ON `erp_snapshots` (`revised_from_snapshot_id`);--> statement-breakpoint
CREATE TABLE `follow_up_activities` (
	`id` text PRIMARY KEY NOT NULL,
	`performed_by_user_id` text NOT NULL,
	`customer_id` text NOT NULL,
	`activity_at` text NOT NULL,
	`snapshot_id` text,
	`contact_version_id` text,
	`supersedes_activity_id` text,
	`contact_phone_context` text,
	`contact_pic_context` text,
	`note` text,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`performed_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`customer_id`) REFERENCES `ar_customers`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`snapshot_id`) REFERENCES `erp_snapshots`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`contact_version_id`) REFERENCES `collection_contact_versions`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`supersedes_activity_id`) REFERENCES `follow_up_activities`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE INDEX `follow_up_activities_customer_time_idx` ON `follow_up_activities` (`customer_id`,`activity_at`);--> statement-breakpoint
CREATE INDEX `follow_up_activities_user_time_idx` ON `follow_up_activities` (`performed_by_user_id`,`activity_at`);--> statement-breakpoint
CREATE INDEX `follow_up_activities_supersedes_idx` ON `follow_up_activities` (`supersedes_activity_id`);--> statement-breakpoint
CREATE TABLE `follow_up_invoice_results` (
	`id` text PRIMARY KEY NOT NULL,
	`activity_id` text NOT NULL,
	`invoice_identity_id` text NOT NULL,
	`snapshot_invoice_id` text,
	`outcome` text NOT NULL,
	`note` text,
	`promise_date` text,
	`next_follow_up_date` text,
	`outstanding_at_contact` text,
	`due_date_at_contact` text,
	FOREIGN KEY (`activity_id`) REFERENCES `follow_up_activities`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`invoice_identity_id`) REFERENCES `invoice_identities`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`snapshot_invoice_id`) REFERENCES `snapshot_invoices`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "follow_up_invoice_results_outcome_check" CHECK("follow_up_invoice_results"."outcome" IN ('NO_RESPONSE', 'NO_CLEAR_RESPONSE', 'PROMISE_TO_PAY', 'CLAIMED_PAID', 'DISPUTE_ISSUE', 'OTHER')),
	CONSTRAINT "follow_up_invoice_results_promise_date_shape_check" CHECK("follow_up_invoice_results"."promise_date" IS NULL OR (length("follow_up_invoice_results"."promise_date") = 10 AND substr("follow_up_invoice_results"."promise_date", 5, 1) = '-' AND substr("follow_up_invoice_results"."promise_date", 8, 1) = '-')),
	CONSTRAINT "follow_up_invoice_results_next_date_shape_check" CHECK("follow_up_invoice_results"."next_follow_up_date" IS NULL OR (length("follow_up_invoice_results"."next_follow_up_date") = 10 AND substr("follow_up_invoice_results"."next_follow_up_date", 5, 1) = '-' AND substr("follow_up_invoice_results"."next_follow_up_date", 8, 1) = '-')),
	CONSTRAINT "follow_up_invoice_results_outstanding_text_check" CHECK("follow_up_invoice_results"."outstanding_at_contact" IS NULL OR (length("follow_up_invoice_results"."outstanding_at_contact") > 0 AND "follow_up_invoice_results"."outstanding_at_contact" = trim("follow_up_invoice_results"."outstanding_at_contact")))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `follow_up_invoice_results_activity_invoice_unique` ON `follow_up_invoice_results` (`activity_id`,`invoice_identity_id`);--> statement-breakpoint
CREATE INDEX `follow_up_invoice_results_invoice_idx` ON `follow_up_invoice_results` (`invoice_identity_id`);--> statement-breakpoint
CREATE INDEX `follow_up_invoice_results_next_follow_up_idx` ON `follow_up_invoice_results` (`next_follow_up_date`);--> statement-breakpoint
CREATE TABLE `import_attempts` (
	`id` text PRIMARY KEY NOT NULL,
	`snapshot_date` text NOT NULL,
	`uploaded_by_user_id` text NOT NULL,
	`received_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`status` text NOT NULL,
	`source_file_name` text NOT NULL,
	`source_checksum` text,
	`content_fingerprint` text,
	`expected_active_snapshot_id` text,
	`expected_active_revision` integer,
	`failure_code` text,
	`failure_summary` text,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`uploaded_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "import_attempts_status_check" CHECK("import_attempts"."status" IN ('RECEIVED', 'VALIDATING', 'REJECTED', 'FAILED', 'NO_OP', 'PREPARED', 'ACCEPTED')),
	CONSTRAINT "import_attempts_snapshot_date_shape_check" CHECK(length("import_attempts"."snapshot_date") = 10 AND substr("import_attempts"."snapshot_date", 5, 1) = '-' AND substr("import_attempts"."snapshot_date", 8, 1) = '-'),
	CONSTRAINT "import_attempts_expected_revision_check" CHECK("import_attempts"."expected_active_revision" IS NULL OR "import_attempts"."expected_active_revision" >= 0)
);
--> statement-breakpoint
CREATE INDEX `import_attempts_status_received_idx` ON `import_attempts` (`status`,`received_at`);--> statement-breakpoint
CREATE INDEX `import_attempts_uploader_received_idx` ON `import_attempts` (`uploaded_by_user_id`,`received_at`);--> statement-breakpoint
CREATE INDEX `import_attempts_snapshot_date_idx` ON `import_attempts` (`snapshot_date`);--> statement-breakpoint
CREATE TABLE `invoice_identities` (
	`id` text PRIMARY KEY NOT NULL,
	`fcnoinv` text NOT NULL,
	`fckdcust` text NOT NULL,
	`first_seen_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`fckdcust`) REFERENCES `ar_customers`(`fckdcust`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "invoice_identities_fcnoinv_text_check" CHECK(typeof("invoice_identities"."fcnoinv") = 'text' AND length("invoice_identities"."fcnoinv") > 0 AND "invoice_identities"."fcnoinv" = trim("invoice_identities"."fcnoinv"))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `invoice_identities_fcnoinv_unique` ON `invoice_identities` (`fcnoinv`);--> statement-breakpoint
CREATE UNIQUE INDEX `invoice_identities_invoice_customer_unique` ON `invoice_identities` (`fcnoinv`,`fckdcust`);--> statement-breakpoint
CREATE INDEX `invoice_identities_customer_idx` ON `invoice_identities` (`fckdcust`);--> statement-breakpoint
CREATE TABLE `reconciliation_results` (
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
	CONSTRAINT "reconciliation_results_type_check" CHECK("reconciliation_results"."finding_type" IN ('FINANCIAL_CHANGED', 'DUE_DATE_CHANGED', 'NO_LONGER_OUTSTANDING', 'OUTSTANDING_REOPENED', 'MISSING_FROM_IMPORT'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `reconciliation_results_finding_unique` ON `reconciliation_results` (`from_snapshot_id`,`to_snapshot_id`,`invoice_identity_id`,`finding_type`);--> statement-breakpoint
CREATE INDEX `reconciliation_results_invoice_idx` ON `reconciliation_results` (`invoice_identity_id`);--> statement-breakpoint
CREATE INDEX `reconciliation_results_transition_idx` ON `reconciliation_results` (`from_snapshot_id`,`to_snapshot_id`);--> statement-breakpoint
CREATE TABLE `snapshot_invoices` (
	`id` text PRIMARY KEY NOT NULL,
	`snapshot_id` text NOT NULL,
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
	FOREIGN KEY (`snapshot_id`) REFERENCES `erp_snapshots`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`invoice_identity_id`) REFERENCES `invoice_identities`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`fcnoinv`,`fckdcust`) REFERENCES `invoice_identities`(`fcnoinv`,`fckdcust`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "snapshot_invoices_fdtgl_shape_check" CHECK(length("snapshot_invoices"."fdtgl") = 10 AND substr("snapshot_invoices"."fdtgl", 5, 1) = '-' AND substr("snapshot_invoices"."fdtgl", 8, 1) = '-'),
	CONSTRAINT "snapshot_invoices_fdjt_shape_check" CHECK(length("snapshot_invoices"."fdjt") = 10 AND substr("snapshot_invoices"."fdjt", 5, 1) = '-' AND substr("snapshot_invoices"."fdjt", 8, 1) = '-'),
	CONSTRAINT "snapshot_invoices_fnthrg_text_check" CHECK(length("snapshot_invoices"."fnthrg") > 0 AND "snapshot_invoices"."fnthrg" = trim("snapshot_invoices"."fnthrg")),
	CONSTRAINT "snapshot_invoices_fnongkir_text_check" CHECK(length("snapshot_invoices"."fnongkir") > 0 AND "snapshot_invoices"."fnongkir" = trim("snapshot_invoices"."fnongkir")),
	CONSTRAINT "snapshot_invoices_fnpisau_text_check" CHECK(length("snapshot_invoices"."fnpisau") > 0 AND "snapshot_invoices"."fnpisau" = trim("snapshot_invoices"."fnpisau")),
	CONSTRAINT "snapshot_invoices_fndp_text_check" CHECK(length("snapshot_invoices"."fndp") > 0 AND "snapshot_invoices"."fndp" = trim("snapshot_invoices"."fndp")),
	CONSTRAINT "snapshot_invoices_fntbyr_text_check" CHECK(length("snapshot_invoices"."fntbyr") > 0 AND "snapshot_invoices"."fntbyr" = trim("snapshot_invoices"."fntbyr")),
	CONSTRAINT "snapshot_invoices_fnsaldo_text_check" CHECK(length("snapshot_invoices"."fnsaldo") > 0 AND "snapshot_invoices"."fnsaldo" = trim("snapshot_invoices"."fnsaldo")),
	CONSTRAINT "snapshot_invoices_source_row_check" CHECK("snapshot_invoices"."source_row" > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `snapshot_invoices_snapshot_invoice_unique` ON `snapshot_invoices` (`snapshot_id`,`fcnoinv`);--> statement-breakpoint
CREATE UNIQUE INDEX `snapshot_invoices_snapshot_identity_unique` ON `snapshot_invoices` (`snapshot_id`,`invoice_identity_id`);--> statement-breakpoint
CREATE INDEX `snapshot_invoices_snapshot_customer_idx` ON `snapshot_invoices` (`snapshot_id`,`fckdcust`);--> statement-breakpoint
CREATE INDEX `snapshot_invoices_invoice_identity_idx` ON `snapshot_invoices` (`invoice_identity_id`);--> statement-breakpoint
CREATE TABLE `users` (
	`id` text PRIMARY KEY NOT NULL,
	`auth_provider` text,
	`auth_subject` text,
	`display_name` text NOT NULL,
	`role` text NOT NULL,
	`is_active` integer DEFAULT true NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	CONSTRAINT "users_role_check" CHECK("users"."role" IN ('AR_ADMIN', 'AR_SUPERVISOR')),
	CONSTRAINT "users_auth_identity_pair_check" CHECK(("users"."auth_provider" IS NULL AND "users"."auth_subject" IS NULL) OR ("users"."auth_provider" IS NOT NULL AND "users"."auth_subject" IS NOT NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `users_auth_identity_unique` ON `users` (`auth_provider`,`auth_subject`);--> statement-breakpoint
CREATE INDEX `users_active_role_idx` ON `users` (`is_active`,`role`);--> statement-breakpoint
CREATE TRIGGER `active_snapshot_state_accepted_insert`
BEFORE INSERT ON `active_snapshot_state`
WHEN NEW.`active_snapshot_id` IS NOT NULL AND NOT EXISTS (
	SELECT 1 FROM `erp_snapshots`
	WHERE `id` = NEW.`active_snapshot_id` AND `status` = 'ACCEPTED'
)
BEGIN
	SELECT RAISE(ABORT, 'active snapshot must be accepted');
END;--> statement-breakpoint
CREATE TRIGGER `active_snapshot_state_accepted_update`
BEFORE UPDATE OF `active_snapshot_id` ON `active_snapshot_state`
WHEN NEW.`active_snapshot_id` IS NOT NULL AND NOT EXISTS (
	SELECT 1 FROM `erp_snapshots`
	WHERE `id` = NEW.`active_snapshot_id` AND `status` = 'ACCEPTED'
)
BEGIN
	SELECT RAISE(ABORT, 'active snapshot must be accepted');
END;--> statement-breakpoint
CREATE TRIGGER `active_snapshot_state_revision_monotonic`
BEFORE UPDATE ON `active_snapshot_state`
WHEN NEW.`revision` <> OLD.`revision` + 1
BEGIN
	SELECT RAISE(ABORT, 'active snapshot revision must increment by one');
END;--> statement-breakpoint
CREATE TRIGGER `erp_snapshots_accepted_no_update`
BEFORE UPDATE ON `erp_snapshots`
WHEN OLD.`status` = 'ACCEPTED'
BEGIN
	SELECT RAISE(ABORT, 'accepted snapshot is immutable');
END;--> statement-breakpoint
CREATE TRIGGER `erp_snapshots_accepted_no_delete`
BEFORE DELETE ON `erp_snapshots`
WHEN OLD.`status` = 'ACCEPTED'
BEGIN
	SELECT RAISE(ABORT, 'accepted snapshot is immutable');
END;--> statement-breakpoint
CREATE TRIGGER `snapshot_invoices_accepted_no_insert`
BEFORE INSERT ON `snapshot_invoices`
WHEN EXISTS (
	SELECT 1 FROM `erp_snapshots`
	WHERE `id` = NEW.`snapshot_id` AND `status` = 'ACCEPTED'
)
BEGIN
	SELECT RAISE(ABORT, 'accepted snapshot invoices are immutable');
END;--> statement-breakpoint
CREATE TRIGGER `snapshot_invoices_accepted_no_update`
BEFORE UPDATE ON `snapshot_invoices`
WHEN EXISTS (
	SELECT 1 FROM `erp_snapshots`
	WHERE `id` = OLD.`snapshot_id` AND `status` = 'ACCEPTED'
)
BEGIN
	SELECT RAISE(ABORT, 'accepted snapshot invoices are immutable');
END;--> statement-breakpoint
CREATE TRIGGER `snapshot_invoices_accepted_no_delete`
BEFORE DELETE ON `snapshot_invoices`
WHEN EXISTS (
	SELECT 1 FROM `erp_snapshots`
	WHERE `id` = OLD.`snapshot_id` AND `status` = 'ACCEPTED'
)
BEGIN
	SELECT RAISE(ABORT, 'accepted snapshot invoices are immutable');
END;--> statement-breakpoint
CREATE TRIGGER `reconciliation_accepted_no_insert`
BEFORE INSERT ON `reconciliation_results`
WHEN EXISTS (
	SELECT 1 FROM `erp_snapshots`
	WHERE `id` = NEW.`to_snapshot_id` AND `status` = 'ACCEPTED'
)
BEGIN
	SELECT RAISE(ABORT, 'accepted reconciliation is immutable');
END;--> statement-breakpoint
CREATE TRIGGER `reconciliation_accepted_no_update`
BEFORE UPDATE ON `reconciliation_results`
WHEN EXISTS (
	SELECT 1 FROM `erp_snapshots`
	WHERE `id` = OLD.`to_snapshot_id` AND `status` = 'ACCEPTED'
)
BEGIN
	SELECT RAISE(ABORT, 'accepted reconciliation is immutable');
END;--> statement-breakpoint
CREATE TRIGGER `reconciliation_accepted_no_delete`
BEFORE DELETE ON `reconciliation_results`
WHEN EXISTS (
	SELECT 1 FROM `erp_snapshots`
	WHERE `id` = OLD.`to_snapshot_id` AND `status` = 'ACCEPTED'
)
BEGIN
	SELECT RAISE(ABORT, 'accepted reconciliation is immutable');
END;--> statement-breakpoint
CREATE TRIGGER `audit_events_append_only_no_update`
BEFORE UPDATE ON `audit_events`
BEGIN
	SELECT RAISE(ABORT, 'audit events are append-only');
END;--> statement-breakpoint
CREATE TRIGGER `audit_events_append_only_no_delete`
BEFORE DELETE ON `audit_events`
BEGIN
	SELECT RAISE(ABORT, 'audit events are append-only');
END;
