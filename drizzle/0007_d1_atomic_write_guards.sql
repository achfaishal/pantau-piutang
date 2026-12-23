CREATE TRIGGER `erp_snapshots_prepared_baseline_guard`
BEFORE INSERT ON `erp_snapshots`
WHEN NEW.`status` = 'PREPARED'
  AND EXISTS (
    SELECT 1 FROM `import_attempts` a
    WHERE a.`id` = NEW.`import_attempt_id`
      AND a.`snapshot_classification` IN ('FIRST_SNAPSHOT', 'NEWER_SNAPSHOT', 'REVISED_SAME_DATE')
      AND a.`content_fingerprint_version` IS NOT NULL
  )
  AND NOT EXISTS (
    SELECT 1 FROM `import_attempts` a
    WHERE a.`id` = NEW.`import_attempt_id`
      AND (
        (a.`expected_active_state_exists` = 0
          AND a.`expected_active_snapshot_id` IS NULL
          AND a.`expected_active_revision` = 0
          AND NOT EXISTS (
            SELECT 1 FROM `active_snapshot_state` s WHERE s.`state_key` = 'PRIMARY'
          ))
        OR
        (a.`expected_active_state_exists` = 1
          AND EXISTS (
            SELECT 1 FROM `active_snapshot_state` s
            WHERE s.`state_key` = 'PRIMARY'
              AND s.`active_snapshot_id` IS a.`expected_active_snapshot_id`
              AND s.`revision` = a.`expected_active_revision`
          ))
      )
  )
BEGIN
	SELECT RAISE(ABORT, 'prepared snapshot baseline guard failed');
END;--> statement-breakpoint
CREATE TRIGGER `erp_snapshots_prepared_identity_immutable`
BEFORE UPDATE OF `id`, `import_attempt_id`, `snapshot_date`, `version`, `content_fingerprint`,
  `predecessor_snapshot_id`, `revised_from_snapshot_id`, `created_by_user_id`, `prepared_at`
ON `erp_snapshots`
WHEN OLD.`status` IN ('PREPARED', 'ACCEPTED')
BEGIN
	SELECT RAISE(ABORT, 'prepared snapshot identity is immutable');
END;--> statement-breakpoint
CREATE TRIGGER `erp_snapshots_durable_delete_guard`
BEFORE DELETE ON `erp_snapshots`
WHEN OLD.`status` IN ('PREPARED', 'ACCEPTED')
BEGIN
	SELECT RAISE(ABORT, 'prepared or accepted snapshot cannot be deleted');
END;--> statement-breakpoint
CREATE TRIGGER `snapshot_invoices_durable_update_guard`
BEFORE UPDATE ON `snapshot_invoices`
WHEN EXISTS (
  SELECT 1 FROM `erp_snapshots` s
  WHERE s.`id` = OLD.`snapshot_id` AND s.`status` IN ('PREPARED', 'ACCEPTED')
)
BEGIN
	SELECT RAISE(ABORT, 'prepared financial rows are immutable');
END;--> statement-breakpoint
CREATE TRIGGER `snapshot_invoices_durable_delete_guard`
BEFORE DELETE ON `snapshot_invoices`
WHEN EXISTS (
  SELECT 1 FROM `erp_snapshots` s
  WHERE s.`id` = OLD.`snapshot_id` AND s.`status` IN ('PREPARED', 'ACCEPTED')
)
BEGIN
	SELECT RAISE(ABORT, 'prepared financial rows cannot be deleted');
END;--> statement-breakpoint
CREATE TRIGGER `reconciliation_results_durable_update_guard`
BEFORE UPDATE ON `reconciliation_results`
WHEN EXISTS (
  SELECT 1 FROM `erp_snapshots` s
  WHERE s.`id` = OLD.`to_snapshot_id` AND s.`status` IN ('PREPARED', 'ACCEPTED')
)
BEGIN
	SELECT RAISE(ABORT, 'prepared reconciliation is immutable');
END;--> statement-breakpoint
CREATE TRIGGER `reconciliation_results_durable_delete_guard`
BEFORE DELETE ON `reconciliation_results`
WHEN EXISTS (
  SELECT 1 FROM `erp_snapshots` s
  WHERE s.`id` = OLD.`to_snapshot_id` AND s.`status` IN ('PREPARED', 'ACCEPTED')
)
BEGIN
	SELECT RAISE(ABORT, 'prepared reconciliation cannot be deleted');
END;--> statement-breakpoint
CREATE TRIGGER `follow_up_result_current_context_guard`
BEFORE INSERT ON `follow_up_invoice_results`
WHEN EXISTS (
  SELECT 1 FROM `follow_up_activities` a
  WHERE a.`id` = NEW.`activity_id` AND a.`business_date` IS NOT NULL
)
AND NOT EXISTS (
  SELECT 1
  FROM `follow_up_activities` a
  JOIN `active_snapshot_state` active ON active.`state_key` = 'PRIMARY'
  JOIN `erp_snapshots` s ON s.`id` = active.`active_snapshot_id` AND s.`status` = 'ACCEPTED'
  JOIN `snapshot_invoices` si ON si.`id` = NEW.`snapshot_invoice_id`
  JOIN `invoice_identities` identity ON identity.`id` = NEW.`invoice_identity_id`
  JOIN `ar_customers` customer ON customer.`id` = a.`customer_id`
  WHERE a.`id` = NEW.`activity_id`
    AND a.`snapshot_id` = active.`active_snapshot_id`
    AND si.`snapshot_id` = a.`snapshot_id`
    AND si.`invoice_identity_id` = NEW.`invoice_identity_id`
    AND si.`fcnoinv` = identity.`fcnoinv`
    AND si.`fckdcust` = identity.`fckdcust`
    AND si.`fckdcust` = customer.`fckdcust`
)
BEGIN
	SELECT RAISE(ABORT, 'follow-up active financial context guard failed');
END;--> statement-breakpoint
CREATE TRIGGER `follow_up_correction_branch_guard`
BEFORE INSERT ON `follow_up_invoice_results`
WHEN EXISTS (
  SELECT 1
  FROM `follow_up_activities` correction
  WHERE correction.`id` = NEW.`activity_id`
    AND correction.`business_date` IS NOT NULL
    AND correction.`supersedes_activity_id` IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM `follow_up_activities` sibling
      JOIN `follow_up_invoice_results` sibling_result ON sibling_result.`activity_id` = sibling.`id`
      WHERE sibling.`supersedes_activity_id` = correction.`supersedes_activity_id`
        AND sibling_result.`invoice_identity_id` = NEW.`invoice_identity_id`
    )
)
BEGIN
	SELECT RAISE(ABORT, 'follow-up correction branch already exists');
END;--> statement-breakpoint
CREATE TRIGGER `audit_import_accepted_final_state_guard`
BEFORE INSERT ON `audit_events`
WHEN NEW.`event_type` = 'IMPORT_ACCEPTED'
  AND NEW.`entity_type` = 'ERP_SNAPSHOT'
  AND EXISTS (SELECT 1 FROM `erp_snapshots` candidate WHERE candidate.`id` = NEW.`entity_id`)
  AND NOT EXISTS (
    SELECT 1
    FROM `erp_snapshots` s
    JOIN `import_attempts` a ON a.`id` = s.`import_attempt_id`
    JOIN `active_snapshot_state` active ON active.`state_key` = 'PRIMARY'
    WHERE s.`id` = NEW.`entity_id`
      AND a.`id` = NEW.`correlation_id`
      AND s.`status` = 'ACCEPTED'
      AND a.`status` = 'ACCEPTED'
      AND active.`active_snapshot_id` = s.`id`
  )
BEGIN
	SELECT RAISE(ABORT, 'import acceptance audit final-state guard failed');
END;--> statement-breakpoint
CREATE TRIGGER `audit_follow_up_final_state_guard`
BEFORE INSERT ON `audit_events`
WHEN NEW.`event_type` IN ('FOLLOW_UP_RECORDED', 'FOLLOW_UP_CORRECTED')
  AND NEW.`entity_type` = 'FOLLOW_UP_ACTIVITY'
  AND EXISTS (SELECT 1 FROM `follow_up_activities` candidate WHERE candidate.`id` = NEW.`entity_id`)
  AND NOT EXISTS (
    SELECT 1
    FROM `follow_up_activities` a
    JOIN `active_snapshot_state` active ON active.`state_key` = 'PRIMARY'
    WHERE a.`id` = NEW.`entity_id`
      AND a.`id` = NEW.`correlation_id`
      AND a.`performed_by_user_id` = NEW.`actor_user_id`
      AND a.`snapshot_id` = active.`active_snapshot_id`
      AND EXISTS (
        SELECT 1 FROM `follow_up_invoice_results` r WHERE r.`activity_id` = a.`id`
      )
      AND ((NEW.`event_type` = 'FOLLOW_UP_RECORDED' AND a.`supersedes_activity_id` IS NULL)
        OR (NEW.`event_type` = 'FOLLOW_UP_CORRECTED' AND a.`supersedes_activity_id` IS NOT NULL))
  )
BEGIN
	SELECT RAISE(ABORT, 'follow-up audit final-state guard failed');
END;--> statement-breakpoint
CREATE TRIGGER `audit_contact_final_state_guard`
BEFORE INSERT ON `audit_events`
WHEN NEW.`event_type` = 'COLLECTION_CONTACT_CHANGED'
  AND NEW.`entity_type` = 'COLLECTION_CONTACT'
  AND EXISTS (SELECT 1 FROM `collection_contact_versions` candidate WHERE candidate.`id` = NEW.`entity_id`)
  AND NOT EXISTS (
    SELECT 1
    FROM `collection_contact_versions` current
    WHERE current.`id` = NEW.`entity_id`
      AND current.`is_active` = 1
      AND current.`valid_to` IS NULL
      AND current.`created_by_user_id` = NEW.`actor_user_id`
      AND json_extract(NEW.`metadata_json`, '$.newContactVersionId') = current.`id`
      AND (
        json_extract(NEW.`metadata_json`, '$.previousContactVersionId') IS NULL
        OR EXISTS (
          SELECT 1 FROM `collection_contact_versions` previous
          WHERE previous.`id` = json_extract(NEW.`metadata_json`, '$.previousContactVersionId')
            AND previous.`customer_id` = current.`customer_id`
            AND previous.`is_active` = 0
            AND previous.`valid_to` = current.`valid_from`
        )
      )
  )
BEGIN
	SELECT RAISE(ABORT, 'contact audit final-state guard failed');
END;
