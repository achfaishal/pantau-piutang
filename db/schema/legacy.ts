import { sql } from "drizzle-orm";
import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

// Prototype schema. These definitions intentionally remain unchanged so the
// v2 migration is additive and the current Worker can keep using legacy SQL.
export const customers = sqliteTable(
  "customers",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    customerKey: text("customer_key").notNull(),
    customerCode: text("customer_code"),
    customerName: text("customer_name").notNull(),
    needsReview: integer("needs_review", { mode: "boolean" }).notNull().default(false),
    createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    uniqueIndex("customers_key_unique").on(table.customerKey),
    index("customers_code_idx").on(table.customerCode),
  ],
);

export const customerContacts = sqliteTable(
  "customer_contacts",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    customerId: integer("customer_id").notNull().references(() => customers.id, { onDelete: "cascade" }),
    phoneE164: text("phone_e164").notNull(),
    isPreferred: integer("is_preferred", { mode: "boolean" }).notNull().default(false),
    isActive: integer("is_active", { mode: "boolean" }).notNull().default(true),
    source: text("source").notNull().default("monitoring_po"),
    createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    uniqueIndex("customer_contacts_customer_phone_unique").on(table.customerId, table.phoneE164),
    index("customer_contacts_customer_idx").on(table.customerId),
  ],
);

export const importBatches = sqliteTable(
  "import_batches",
  {
    id: text("id").primaryKey(),
    fileName: text("file_name").notNull(),
    importedAt: text("imported_at").notNull(),
    rowCount: integer("row_count").notNull(),
    totalBalance: integer("total_balance").notNull(),
    status: text("status", { enum: ["processing", "completed", "failed"] }).notNull(),
    errorMessage: text("error_message"),
  },
  (table) => [index("import_batches_status_date_idx").on(table.status, table.importedAt)],
);

export const invoices = sqliteTable(
  "invoices",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    batchId: text("batch_id").notNull().references(() => importBatches.id, { onDelete: "cascade" }),
    sourceRow: integer("source_row").notNull(),
    invoiceNumber: text("invoice_number").notNull(),
    customerId: integer("customer_id").notNull().references(() => customers.id),
    customerCode: text("customer_code"),
    customerName: text("customer_name").notNull(),
    dueDate: text("due_date"),
    balance: integer("balance").notNull(),
  },
  (table) => [
    uniqueIndex("invoices_batch_row_unique").on(table.batchId, table.sourceRow),
    index("invoices_batch_idx").on(table.batchId),
    index("invoices_due_date_idx").on(table.dueDate),
    index("invoices_customer_idx").on(table.customerId),
  ],
);

export const appMeta = sqliteTable("app_meta", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
});
