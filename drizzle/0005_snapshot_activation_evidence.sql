ALTER TABLE `import_attempts` ADD `export_range_confirmed_at` text;--> statement-breakpoint
ALTER TABLE `import_attempts` ADD `export_range_confirmed_by_user_id` text REFERENCES `users`(`id`) ON DELETE restrict;--> statement-breakpoint
CREATE TRIGGER `import_attempts_export_confirmation_pair_insert`
BEFORE INSERT ON `import_attempts`
WHEN (NEW.`export_range_confirmed_at` IS NULL) <> (NEW.`export_range_confirmed_by_user_id` IS NULL)
BEGIN
	SELECT RAISE(ABORT, 'export range confirmation evidence must be a complete pair');
END;--> statement-breakpoint
CREATE TRIGGER `import_attempts_export_confirmation_pair_update`
BEFORE UPDATE OF `export_range_confirmed_at`, `export_range_confirmed_by_user_id` ON `import_attempts`
WHEN (NEW.`export_range_confirmed_at` IS NULL) <> (NEW.`export_range_confirmed_by_user_id` IS NULL)
BEGIN
	SELECT RAISE(ABORT, 'export range confirmation evidence must be a complete pair');
END;--> statement-breakpoint
CREATE TRIGGER `import_attempts_accepted_confirmation_immutable`
BEFORE UPDATE OF `export_range_confirmed_at`, `export_range_confirmed_by_user_id` ON `import_attempts`
WHEN OLD.`status` = 'ACCEPTED'
BEGIN
	SELECT RAISE(ABORT, 'accepted import confirmation evidence is immutable');
END;--> statement-breakpoint
CREATE TRIGGER `erp_snapshots_acceptance_guard`
BEFORE UPDATE OF `status` ON `erp_snapshots`
WHEN NEW.`status` = 'ACCEPTED' AND NOT (
	OLD.`status` = 'PREPARED'
	AND NEW.`id` = OLD.`id`
	AND NEW.`import_attempt_id` = OLD.`import_attempt_id`
	AND NEW.`snapshot_date` = OLD.`snapshot_date`
	AND NEW.`version` = OLD.`version`
	AND NEW.`content_fingerprint` = OLD.`content_fingerprint`
	AND NEW.`predecessor_snapshot_id` IS OLD.`predecessor_snapshot_id`
	AND NEW.`revised_from_snapshot_id` IS OLD.`revised_from_snapshot_id`
	AND NEW.`created_by_user_id` = OLD.`created_by_user_id`
	AND NEW.`prepared_at` = OLD.`prepared_at`
	AND EXISTS (
		SELECT 1
		FROM `import_attempts` a
		WHERE a.`id` = OLD.`import_attempt_id`
			AND a.`status` = 'PREPARED'
			AND a.`snapshot_classification` IN ('FIRST_SNAPSHOT', 'NEWER_SNAPSHOT', 'REVISED_SAME_DATE')
			AND a.`content_fingerprint` = OLD.`content_fingerprint`
			AND a.`content_fingerprint_version` IS NOT NULL
			AND a.`content_fingerprint_algorithm` IS NOT NULL
			AND a.`expected_active_state_exists` IN (0, 1)
			AND a.`expected_active_revision` IS NOT NULL
			AND (
				a.`export_range_confirmation_required` = 0
				OR (
					a.`export_range_confirmation_required` = 1
					AND a.`export_range_confirmed_at` IS NOT NULL
					AND a.`export_range_confirmed_by_user_id` IS NOT NULL
				)
			)
			AND (
				(
					a.`expected_active_state_exists` = 0
					AND a.`expected_active_snapshot_id` IS NULL
					AND a.`expected_active_revision` = 0
					AND NOT EXISTS (
						SELECT 1 FROM `active_snapshot_state` s
						WHERE s.`state_key` = 'PRIMARY'
					)
				)
				OR (
					a.`expected_active_state_exists` = 1
					AND EXISTS (
						SELECT 1 FROM `active_snapshot_state` s
						WHERE s.`state_key` = 'PRIMARY'
							AND s.`active_snapshot_id` IS a.`expected_active_snapshot_id`
							AND s.`revision` = a.`expected_active_revision`
					)
				)
			)
	)
)
BEGIN
	SELECT RAISE(ABORT, 'snapshot acceptance guard failed');
END;
