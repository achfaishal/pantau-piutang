import { sql } from "drizzle-orm";
import {
  type AnySQLiteColumn,
  check,
  foreignKey,
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

const createdAt = () => text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`);
const updatedAt = () => text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`);

export const usersV2 = sqliteTable(
  "users",
  {
    id: text("id").primaryKey(),
    authProvider: text("auth_provider"),
    authSubject: text("auth_subject"),
    displayName: text("display_name").notNull(),
    role: text("role", { enum: ["AR_ADMIN", "AR_SUPERVISOR"] }).notNull(),
    isActive: integer("is_active", { mode: "boolean" }).notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex("users_auth_identity_unique").on(table.authProvider, table.authSubject),
    index("users_active_role_idx").on(table.isActive, table.role),
    check("users_role_check", sql`${table.role} IN ('AR_ADMIN', 'AR_SUPERVISOR')`),
    check(
      "users_auth_identity_pair_check",
      sql`(${table.authProvider} IS NULL AND ${table.authSubject} IS NULL) OR (${table.authProvider} IS NOT NULL AND ${table.authSubject} IS NOT NULL)`,
    ),
  ],
);

export const authSessions = sqliteTable(
  "auth_sessions",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull().references(() => usersV2.id, { onDelete: "restrict" }),
    tokenHash: text("token_hash").notNull(),
    createdAt: text("created_at").notNull(),
    expiresAt: text("expires_at").notNull(),
    revokedAt: text("revoked_at"),
  },
  (table) => [
    uniqueIndex("auth_sessions_token_hash_unique").on(table.tokenHash),
    index("auth_sessions_user_idx").on(table.userId),
    index("auth_sessions_expires_idx").on(table.expiresAt),
    check(
      "auth_sessions_token_hash_check",
      sql`length(${table.tokenHash}) = 64 AND ${table.tokenHash} NOT GLOB '*[^0-9a-f]*'`,
    ),
    check("auth_sessions_expiry_check", sql`${table.createdAt} < ${table.expiresAt}`),
    check(
      "auth_sessions_revocation_check",
      sql`${table.revokedAt} IS NULL OR ${table.revokedAt} >= ${table.createdAt}`,
    ),
  ],
);

export const arCustomers = sqliteTable(
  "ar_customers",
  {
    id: text("id").primaryKey(),
    fckdcust: text("fckdcust").notNull(),
    displayName: text("display_name"),
    isActive: integer("is_active", { mode: "boolean" }).notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex("ar_customers_fckdcust_unique").on(table.fckdcust),
    check(
      "ar_customers_fckdcust_text_check",
      sql`typeof(${table.fckdcust}) = 'text' AND length(${table.fckdcust}) > 0 AND ${table.fckdcust} = trim(${table.fckdcust})`,
    ),
  ],
);

export const collectionContactVersions = sqliteTable(
  "collection_contact_versions",
  {
    id: text("id").primaryKey(),
    customerId: text("customer_id").notNull().references(() => arCustomers.id, { onDelete: "restrict" }),
    version: integer("version").notNull(),
    phoneE164: text("phone_e164").notNull(),
    picName: text("pic_name"),
    isActive: integer("is_active", { mode: "boolean" }).notNull().default(true),
    validFrom: text("valid_from").notNull().default(sql`CURRENT_TIMESTAMP`),
    validTo: text("valid_to"),
    createdByUserId: text("created_by_user_id").references(() => usersV2.id, { onDelete: "restrict" }),
    changeReason: text("change_reason"),
  },
  (table) => [
    uniqueIndex("collection_contact_versions_customer_version_unique").on(table.customerId, table.version),
    uniqueIndex("collection_contact_versions_one_active_unique")
      .on(table.customerId)
      .where(sql`${table.isActive} = 1`),
    index("collection_contact_versions_customer_history_idx").on(table.customerId, table.version),
    check("collection_contact_versions_version_check", sql`${table.version} > 0`),
    check(
      "collection_contact_versions_active_period_check",
      sql`(${table.isActive} = 1 AND ${table.validTo} IS NULL) OR ${table.isActive} = 0`,
    ),
  ],
);

export const importAttempts = sqliteTable(
  "import_attempts",
  {
    id: text("id").primaryKey(),
    snapshotDate: text("snapshot_date").notNull(),
    uploadedByUserId: text("uploaded_by_user_id").notNull().references(() => usersV2.id, { onDelete: "restrict" }),
    receivedAt: text("received_at").notNull().default(sql`CURRENT_TIMESTAMP`),
    status: text("status", {
      enum: ["RECEIVED", "VALIDATING", "REJECTED", "FAILED", "NO_OP", "PREPARED", "ACCEPTED"],
    }).notNull(),
    sourceFileName: text("source_file_name").notNull(),
    sourceChecksum: text("source_checksum"),
    contentFingerprint: text("content_fingerprint"),
    contentFingerprintVersion: text("content_fingerprint_version"),
    contentFingerprintAlgorithm: text("content_fingerprint_algorithm"),
    snapshotClassification: text("snapshot_classification", {
      enum: ["FIRST_SNAPSHOT", "NEWER_SNAPSHOT", "IDEMPOTENT_SAME_DATE", "REVISED_SAME_DATE"],
    }),
    expectedActiveStateExists: integer("expected_active_state_exists", { mode: "boolean" }),
    expectedActiveSnapshotId: text("expected_active_snapshot_id"),
    expectedActiveRevision: integer("expected_active_revision"),
    declaredExportRangeStart: text("declared_export_range_start"),
    declaredExportRangeEnd: text("declared_export_range_end"),
    exportRangeConfirmationRequired: integer("export_range_confirmation_required", { mode: "boolean" }),
    exportRangeConfirmedAt: text("export_range_confirmed_at"),
    exportRangeConfirmedByUserId: text("export_range_confirmed_by_user_id")
      .references(() => usersV2.id, { onDelete: "restrict" }),
    failureCode: text("failure_code"),
    failureSummary: text("failure_summary"),
    failureDetailsJson: text("failure_details_json"),
    updatedAt: updatedAt(),
  },
  (table) => [
    index("import_attempts_status_received_idx").on(table.status, table.receivedAt),
    index("import_attempts_uploader_received_idx").on(table.uploadedByUserId, table.receivedAt),
    index("import_attempts_snapshot_date_idx").on(table.snapshotDate),
    check(
      "import_attempts_status_check",
      sql`${table.status} IN ('RECEIVED', 'VALIDATING', 'REJECTED', 'FAILED', 'NO_OP', 'PREPARED', 'ACCEPTED')`,
    ),
    check(
      "import_attempts_snapshot_date_shape_check",
      sql`length(${table.snapshotDate}) = 10 AND substr(${table.snapshotDate}, 5, 1) = '-' AND substr(${table.snapshotDate}, 8, 1) = '-'`,
    ),
    check(
      "import_attempts_expected_revision_check",
      sql`${table.expectedActiveRevision} IS NULL OR ${table.expectedActiveRevision} >= 0`,
    ),
    check(
      "import_attempts_classification_check",
      sql`${table.snapshotClassification} IS NULL OR ${table.snapshotClassification} IN ('FIRST_SNAPSHOT', 'NEWER_SNAPSHOT', 'IDEMPOTENT_SAME_DATE', 'REVISED_SAME_DATE')`,
    ),
    check(
      "import_attempts_expected_state_exists_check",
      sql`${table.expectedActiveStateExists} IS NULL OR ${table.expectedActiveStateExists} IN (0, 1)`,
    ),
    check(
      "import_attempts_export_confirmation_check",
      sql`${table.exportRangeConfirmationRequired} IS NULL OR ${table.exportRangeConfirmationRequired} IN (0, 1)`,
    ),
    check(
      "import_attempts_export_confirmation_pair_check",
      sql`(${table.exportRangeConfirmedAt} IS NULL AND ${table.exportRangeConfirmedByUserId} IS NULL) OR (${table.exportRangeConfirmedAt} IS NOT NULL AND ${table.exportRangeConfirmedByUserId} IS NOT NULL)`,
    ),
    check(
      "import_attempts_declared_range_start_shape_check",
      sql`${table.declaredExportRangeStart} IS NULL OR (length(${table.declaredExportRangeStart}) = 10 AND substr(${table.declaredExportRangeStart}, 5, 1) = '-' AND substr(${table.declaredExportRangeStart}, 8, 1) = '-')`,
    ),
    check(
      "import_attempts_declared_range_end_shape_check",
      sql`${table.declaredExportRangeEnd} IS NULL OR (length(${table.declaredExportRangeEnd}) = 10 AND substr(${table.declaredExportRangeEnd}, 5, 1) = '-' AND substr(${table.declaredExportRangeEnd}, 8, 1) = '-')`,
    ),
  ],
);

export const importCandidateStaging = sqliteTable(
  "import_candidate_staging",
  {
    id: text("id").primaryKey(),
    importAttemptId: text("import_attempt_id").notNull().references(() => importAttempts.id, { onDelete: "restrict" }),
    snapshotId: text("snapshot_id").notNull(),
    snapshotDate: text("snapshot_date").notNull(),
    version: integer("version").notNull(),
    contentFingerprint: text("content_fingerprint").notNull(),
    predecessorSnapshotId: text("predecessor_snapshot_id"),
    revisedFromSnapshotId: text("revised_from_snapshot_id"),
    createdByUserId: text("created_by_user_id").notNull().references(() => usersV2.id, { onDelete: "restrict" }),
    expectedCandidateRowCount: integer("expected_candidate_row_count").notNull(),
    expectedReconciliationRowCount: integer("expected_reconciliation_row_count").notNull(),
    status: text("status", { enum: ["STAGING", "FINALIZED", "FAILED"] }).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex("import_candidate_staging_attempt_unique").on(table.importAttemptId),
    uniqueIndex("import_candidate_staging_snapshot_unique").on(table.snapshotId),
    index("import_candidate_staging_status_idx").on(table.status, table.createdAt),
    check("import_candidate_staging_status_check", sql`${table.status} IN ('STAGING', 'FINALIZED', 'FAILED')`),
    check("import_candidate_staging_version_check", sql`${table.version} > 0`),
    check("import_candidate_staging_candidate_count_check", sql`${table.expectedCandidateRowCount} >= 0`),
    check("import_candidate_staging_reconciliation_count_check", sql`${table.expectedReconciliationRowCount} >= 0`),
  ],
);

export const importCandidateInvoiceRows = sqliteTable(
  "import_candidate_invoice_rows",
  {
    id: text("id").primaryKey(),
    stagingId: text("staging_id").notNull().references(() => importCandidateStaging.id, { onDelete: "restrict" }),
    customerRecordId: text("customer_record_id").notNull(),
    invoiceIdentityId: text("invoice_identity_id").notNull(),
    fcnoinv: text("fcnoinv").notNull(),
    fckdcust: text("fckdcust").notNull(),
    customerDisplayName: text("customer_display_name"),
    fdtgl: text("fdtgl").notNull(),
    fdjt: text("fdjt").notNull(),
    fnthrg: text("fnthrg").notNull(),
    fnongkir: text("fnongkir").notNull(),
    fnpisau: text("fnpisau").notNull(),
    fndp: text("fndp").notNull(),
    fntbyr: text("fntbyr").notNull(),
    fnsaldo: text("fnsaldo").notNull(),
    sourceRow: integer("source_row").notNull(),
  },
  (table) => [
    uniqueIndex("import_candidate_invoice_rows_invoice_unique").on(table.stagingId, table.fcnoinv),
    uniqueIndex("import_candidate_invoice_rows_identity_unique").on(table.stagingId, table.invoiceIdentityId),
    index("import_candidate_invoice_rows_staging_idx").on(table.stagingId),
    check("import_candidate_invoice_rows_source_check", sql`${table.sourceRow} > 0`),
  ],
);

export const importCandidateReconciliationRows = sqliteTable(
  "import_candidate_reconciliation_rows",
  {
    id: text("id").primaryKey(),
    stagingId: text("staging_id").notNull().references(() => importCandidateStaging.id, { onDelete: "restrict" }),
    fromSnapshotId: text("from_snapshot_id").notNull(),
    invoiceIdentityId: text("invoice_identity_id").notNull(),
    findingType: text("finding_type", {
      enum: ["FINANCIAL_CHANGED", "INVOICE_DATE_CHANGED", "DUE_DATE_CHANGED", "NO_LONGER_OUTSTANDING", "OUTSTANDING_REOPENED", "MISSING_FROM_IMPORT"],
    }).notNull(),
    beforeSnapshotInvoiceId: text("before_snapshot_invoice_id"),
    afterSnapshotInvoiceId: text("after_snapshot_invoice_id"),
  },
  (table) => [
    uniqueIndex("import_candidate_reconciliation_rows_finding_unique").on(
      table.stagingId,
      table.invoiceIdentityId,
      table.findingType,
    ),
    index("import_candidate_reconciliation_rows_staging_idx").on(table.stagingId),
    check(
      "import_candidate_reconciliation_rows_type_check",
      sql`${table.findingType} IN ('FINANCIAL_CHANGED', 'INVOICE_DATE_CHANGED', 'DUE_DATE_CHANGED', 'NO_LONGER_OUTSTANDING', 'OUTSTANDING_REOPENED', 'MISSING_FROM_IMPORT')`,
    ),
  ],
);

export const erpSnapshots = sqliteTable(
  "erp_snapshots",
  {
    id: text("id").primaryKey(),
    importAttemptId: text("import_attempt_id").notNull().references(() => importAttempts.id, { onDelete: "restrict" }),
    snapshotDate: text("snapshot_date").notNull(),
    version: integer("version").notNull(),
    status: text("status", { enum: ["PREPARED", "ACCEPTED", "ABANDONED"] }).notNull(),
    contentFingerprint: text("content_fingerprint").notNull(),
    predecessorSnapshotId: text("predecessor_snapshot_id").references(
      (): AnySQLiteColumn => erpSnapshots.id,
      { onDelete: "restrict" },
    ),
    revisedFromSnapshotId: text("revised_from_snapshot_id").references(
      (): AnySQLiteColumn => erpSnapshots.id,
      { onDelete: "restrict" },
    ),
    createdByUserId: text("created_by_user_id").notNull().references(() => usersV2.id, { onDelete: "restrict" }),
    preparedAt: text("prepared_at").notNull().default(sql`CURRENT_TIMESTAMP`),
    acceptedAt: text("accepted_at"),
    activatedAt: text("activated_at"),
  },
  (table) => [
    uniqueIndex("erp_snapshots_import_attempt_unique").on(table.importAttemptId),
    uniqueIndex("erp_snapshots_date_version_unique").on(table.snapshotDate, table.version),
    uniqueIndex("erp_snapshots_accepted_content_unique")
      .on(table.snapshotDate, table.contentFingerprint)
      .where(sql`${table.status} = 'ACCEPTED'`),
    index("erp_snapshots_predecessor_idx").on(table.predecessorSnapshotId),
    index("erp_snapshots_revised_from_idx").on(table.revisedFromSnapshotId),
    check("erp_snapshots_version_check", sql`${table.version} > 0`),
    check(
      "erp_snapshots_status_check",
      sql`${table.status} IN ('PREPARED', 'ACCEPTED', 'ABANDONED')`,
    ),
    check(
      "erp_snapshots_date_shape_check",
      sql`length(${table.snapshotDate}) = 10 AND substr(${table.snapshotDate}, 5, 1) = '-' AND substr(${table.snapshotDate}, 8, 1) = '-'`,
    ),
    check(
      "erp_snapshots_accepted_timestamps_check",
      sql`${table.status} <> 'ACCEPTED' OR (${table.acceptedAt} IS NOT NULL AND ${table.activatedAt} IS NOT NULL)`,
    ),
  ],
);

export const invoiceIdentities = sqliteTable(
  "invoice_identities",
  {
    id: text("id").primaryKey(),
    fcnoinv: text("fcnoinv").notNull(),
    fckdcust: text("fckdcust").notNull().references(() => arCustomers.fckdcust, { onDelete: "restrict" }),
    firstSeenAt: text("first_seen_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    uniqueIndex("invoice_identities_fcnoinv_unique").on(table.fcnoinv),
    uniqueIndex("invoice_identities_invoice_customer_unique").on(table.fcnoinv, table.fckdcust),
    index("invoice_identities_customer_idx").on(table.fckdcust),
    check(
      "invoice_identities_fcnoinv_text_check",
      sql`typeof(${table.fcnoinv}) = 'text' AND length(${table.fcnoinv}) > 0 AND ${table.fcnoinv} = trim(${table.fcnoinv})`,
    ),
  ],
);

export const snapshotInvoices = sqliteTable(
  "snapshot_invoices",
  {
    id: text("id").primaryKey(),
    snapshotId: text("snapshot_id").notNull().references(() => erpSnapshots.id, { onDelete: "restrict" }),
    invoiceIdentityId: text("invoice_identity_id").notNull().references(() => invoiceIdentities.id, { onDelete: "restrict" }),
    fcnoinv: text("fcnoinv").notNull(),
    fckdcust: text("fckdcust").notNull(),
    customerDisplayName: text("customer_display_name"),
    fdtgl: text("fdtgl").notNull(),
    fdjt: text("fdjt").notNull(),
    fnthrg: text("fnthrg").notNull(),
    fnongkir: text("fnongkir").notNull(),
    fnpisau: text("fnpisau").notNull(),
    fndp: text("fndp").notNull(),
    fntbyr: text("fntbyr").notNull(),
    fnsaldo: text("fnsaldo").notNull(),
    sourceRow: integer("source_row").notNull(),
  },
  (table) => [
    uniqueIndex("snapshot_invoices_snapshot_invoice_unique").on(table.snapshotId, table.fcnoinv),
    uniqueIndex("snapshot_invoices_snapshot_identity_unique").on(table.snapshotId, table.invoiceIdentityId),
    index("snapshot_invoices_snapshot_customer_idx").on(table.snapshotId, table.fckdcust),
    index("snapshot_invoices_invoice_identity_idx").on(table.invoiceIdentityId),
    foreignKey({
      columns: [table.fcnoinv, table.fckdcust],
      foreignColumns: [invoiceIdentities.fcnoinv, invoiceIdentities.fckdcust],
      name: "snapshot_invoices_invoice_customer_fk",
    }).onDelete("restrict"),
    check(
      "snapshot_invoices_fdtgl_shape_check",
      sql`length(${table.fdtgl}) = 10 AND substr(${table.fdtgl}, 5, 1) = '-' AND substr(${table.fdtgl}, 8, 1) = '-'`,
    ),
    check(
      "snapshot_invoices_fdjt_shape_check",
      sql`length(${table.fdjt}) = 10 AND substr(${table.fdjt}, 5, 1) = '-' AND substr(${table.fdjt}, 8, 1) = '-'`,
    ),
    check("snapshot_invoices_fnthrg_text_check", sql`length(${table.fnthrg}) > 0 AND ${table.fnthrg} = trim(${table.fnthrg})`),
    check("snapshot_invoices_fnongkir_text_check", sql`length(${table.fnongkir}) > 0 AND ${table.fnongkir} = trim(${table.fnongkir})`),
    check("snapshot_invoices_fnpisau_text_check", sql`length(${table.fnpisau}) > 0 AND ${table.fnpisau} = trim(${table.fnpisau})`),
    check("snapshot_invoices_fndp_text_check", sql`length(${table.fndp}) > 0 AND ${table.fndp} = trim(${table.fndp})`),
    check("snapshot_invoices_fntbyr_text_check", sql`length(${table.fntbyr}) > 0 AND ${table.fntbyr} = trim(${table.fntbyr})`),
    check("snapshot_invoices_fnsaldo_text_check", sql`length(${table.fnsaldo}) > 0 AND ${table.fnsaldo} = trim(${table.fnsaldo})`),
    check("snapshot_invoices_source_row_check", sql`${table.sourceRow} > 0`),
  ],
);

export const activeSnapshotState = sqliteTable(
  "active_snapshot_state",
  {
    stateKey: text("state_key").primaryKey(),
    activeSnapshotId: text("active_snapshot_id").references(() => erpSnapshots.id, { onDelete: "restrict" }),
    revision: integer("revision").notNull().default(0),
    updatedByUserId: text("updated_by_user_id").references(() => usersV2.id, { onDelete: "restrict" }),
    updatedAt: updatedAt(),
  },
  (table) => [
    check("active_snapshot_state_singleton_check", sql`${table.stateKey} = 'PRIMARY'`),
    check("active_snapshot_state_revision_check", sql`${table.revision} >= 0`),
  ],
);

export const reconciliationResults = sqliteTable(
  "reconciliation_results",
  {
    id: text("id").primaryKey(),
    fromSnapshotId: text("from_snapshot_id").notNull().references(() => erpSnapshots.id, { onDelete: "restrict" }),
    toSnapshotId: text("to_snapshot_id").notNull().references(() => erpSnapshots.id, { onDelete: "restrict" }),
    invoiceIdentityId: text("invoice_identity_id").notNull().references(() => invoiceIdentities.id, { onDelete: "restrict" }),
    findingType: text("finding_type", {
      enum: ["FINANCIAL_CHANGED", "INVOICE_DATE_CHANGED", "DUE_DATE_CHANGED", "NO_LONGER_OUTSTANDING", "OUTSTANDING_REOPENED", "MISSING_FROM_IMPORT"],
    }).notNull(),
    beforeSnapshotInvoiceId: text("before_snapshot_invoice_id").references(() => snapshotInvoices.id, { onDelete: "restrict" }),
    afterSnapshotInvoiceId: text("after_snapshot_invoice_id").references(() => snapshotInvoices.id, { onDelete: "restrict" }),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex("reconciliation_results_finding_unique").on(
      table.fromSnapshotId,
      table.toSnapshotId,
      table.invoiceIdentityId,
      table.findingType,
    ),
    index("reconciliation_results_invoice_idx").on(table.invoiceIdentityId),
    index("reconciliation_results_transition_idx").on(table.fromSnapshotId, table.toSnapshotId),
    check(
      "reconciliation_results_type_check",
      sql`${table.findingType} IN ('FINANCIAL_CHANGED', 'INVOICE_DATE_CHANGED', 'DUE_DATE_CHANGED', 'NO_LONGER_OUTSTANDING', 'OUTSTANDING_REOPENED', 'MISSING_FROM_IMPORT')`,
    ),
  ],
);

export const followUpActivities = sqliteTable(
  "follow_up_activities",
  {
    id: text("id").primaryKey(),
    performedByUserId: text("performed_by_user_id").notNull().references(() => usersV2.id, { onDelete: "restrict" }),
    customerId: text("customer_id").notNull().references(() => arCustomers.id, { onDelete: "restrict" }),
    activityAt: text("activity_at").notNull(),
    businessDate: text("business_date"),
    snapshotId: text("snapshot_id").references(() => erpSnapshots.id, { onDelete: "restrict" }),
    contactVersionId: text("contact_version_id").references(() => collectionContactVersions.id, { onDelete: "restrict" }),
    supersedesActivityId: text("supersedes_activity_id").references(
      (): AnySQLiteColumn => followUpActivities.id,
      { onDelete: "restrict" },
    ),
    contactPhoneContext: text("contact_phone_context"),
    contactPicContext: text("contact_pic_context"),
    note: text("note"),
    createdAt: createdAt(),
  },
  (table) => [
    index("follow_up_activities_customer_time_idx").on(table.customerId, table.activityAt),
    index("follow_up_activities_user_time_idx").on(table.performedByUserId, table.activityAt),
    index("follow_up_activities_supersedes_idx").on(table.supersedesActivityId),
    index("follow_up_activities_business_date_root_idx").on(table.businessDate, table.supersedesActivityId),
    check(
      "follow_up_activities_business_date_shape_check",
      sql`${table.businessDate} IS NULL OR (length(${table.businessDate}) = 10 AND substr(${table.businessDate}, 5, 1) = '-' AND substr(${table.businessDate}, 8, 1) = '-')`,
    ),
  ],
);

export const followUpInvoiceResults = sqliteTable(
  "follow_up_invoice_results",
  {
    id: text("id").primaryKey(),
    activityId: text("activity_id").notNull().references(() => followUpActivities.id, { onDelete: "restrict" }),
    invoiceIdentityId: text("invoice_identity_id").notNull().references(() => invoiceIdentities.id, { onDelete: "restrict" }),
    snapshotInvoiceId: text("snapshot_invoice_id").references(() => snapshotInvoices.id, { onDelete: "restrict" }),
    outcome: text("outcome", {
      enum: ["NO_RESPONSE", "NO_CLEAR_RESPONSE", "PROMISE_TO_PAY", "CLAIMED_PAID", "DISPUTE_ISSUE", "OTHER"],
    }).notNull(),
    note: text("note"),
    promiseDate: text("promise_date"),
    nextFollowUpDate: text("next_follow_up_date"),
    outstandingAtContact: text("outstanding_at_contact"),
    dueDateAtContact: text("due_date_at_contact"),
  },
  (table) => [
    uniqueIndex("follow_up_invoice_results_activity_invoice_unique").on(table.activityId, table.invoiceIdentityId),
    index("follow_up_invoice_results_invoice_idx").on(table.invoiceIdentityId),
    index("follow_up_invoice_results_next_follow_up_idx").on(table.nextFollowUpDate),
    check(
      "follow_up_invoice_results_outcome_check",
      sql`${table.outcome} IN ('NO_RESPONSE', 'NO_CLEAR_RESPONSE', 'PROMISE_TO_PAY', 'CLAIMED_PAID', 'DISPUTE_ISSUE', 'OTHER')`,
    ),
    check(
      "follow_up_invoice_results_promise_date_shape_check",
      sql`${table.promiseDate} IS NULL OR (length(${table.promiseDate}) = 10 AND substr(${table.promiseDate}, 5, 1) = '-' AND substr(${table.promiseDate}, 8, 1) = '-')`,
    ),
    check(
      "follow_up_invoice_results_next_date_shape_check",
      sql`${table.nextFollowUpDate} IS NULL OR (length(${table.nextFollowUpDate}) = 10 AND substr(${table.nextFollowUpDate}, 5, 1) = '-' AND substr(${table.nextFollowUpDate}, 8, 1) = '-')`,
    ),
    check(
      "follow_up_invoice_results_outstanding_text_check",
      sql`${table.outstandingAtContact} IS NULL OR (length(${table.outstandingAtContact}) > 0 AND ${table.outstandingAtContact} = trim(${table.outstandingAtContact}))`,
    ),
  ],
);

export const auditEvents = sqliteTable(
  "audit_events",
  {
    id: text("id").primaryKey(),
    eventType: text("event_type").notNull(),
    actorUserId: text("actor_user_id").references(() => usersV2.id, { onDelete: "restrict" }),
    actorRole: text("actor_role", { enum: ["AR_ADMIN", "AR_SUPERVISOR"] }),
    occurredAt: text("occurred_at").notNull().default(sql`CURRENT_TIMESTAMP`),
    outcome: text("outcome").notNull(),
    correlationId: text("correlation_id").notNull(),
    entityType: text("entity_type"),
    entityId: text("entity_id"),
    metadataJson: text("metadata_json"),
  },
  (table) => [
    index("audit_events_occurred_idx").on(table.occurredAt),
    index("audit_events_actor_time_idx").on(table.actorUserId, table.occurredAt),
    index("audit_events_type_time_idx").on(table.eventType, table.occurredAt),
    index("audit_events_correlation_idx").on(table.correlationId),
    check(
      "audit_events_actor_role_check",
      sql`${table.actorRole} IS NULL OR ${table.actorRole} IN ('AR_ADMIN', 'AR_SUPERVISOR')`,
    ),
  ],
);
