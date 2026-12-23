import { SqlAuditRepository } from "../audit/persistence/sql-audit-repository.js";
import { D1GuardConflictError } from "../persistence/d1-batch-executor.js";
import type {
  CollectionContactRepository,
  CollectionContactVersion,
  ContactVersionWrite,
  ContactWriteTransaction,
} from "./types.js";
import { ContactWriteConflictError } from "./types.js";

export type ContactSqlValue = string | number | null;
export interface ContactSqlExecutor {
  first<T>(sql: string, parameters: readonly ContactSqlValue[]): Promise<T | undefined>;
  all<T>(sql: string, parameters: readonly ContactSqlValue[]): Promise<readonly T[]>;
  run(sql: string, parameters: readonly ContactSqlValue[]): Promise<Readonly<{ changes: number }>>;
}
export interface TransactionalContactSqlExecutor extends ContactSqlExecutor {
  transaction<T>(work: (executor: ContactSqlExecutor) => Promise<T>): Promise<T>;
}

type ContactRow = Readonly<{
  id: string;
  fckdcust: string;
  version: number;
  phone_e164: string;
  pic_name: string | null;
  valid_from: string;
  valid_to: string | null;
  created_by_user_id: string | null;
  change_reason: string | null;
}>;

function mapRow(row: ContactRow): CollectionContactVersion {
  return Object.freeze({
    id: row.id,
    customerId: row.fckdcust,
    version: row.version,
    phoneE164: row.phone_e164,
    picName: row.pic_name,
    validFrom: row.valid_from,
    validTo: row.valid_to,
    createdByUserId: row.created_by_user_id,
    changeReason: row.change_reason,
  });
}

async function loadActive(executor: ContactSqlExecutor, customerId: string): Promise<CollectionContactVersion | null> {
  const row = await executor.first<ContactRow>(`
    SELECT contact.id, customer.fckdcust, contact.version, contact.phone_e164,
           contact.pic_name, contact.valid_from, contact.valid_to,
           contact.created_by_user_id, contact.change_reason
    FROM ar_customers customer
    JOIN collection_contact_versions contact ON contact.customer_id = customer.id
    WHERE customer.fckdcust = ? AND contact.is_active = 1
  `, [customerId]);
  return row ? mapRow(row) : null;
}

class SqlContactWriteTransaction implements ContactWriteTransaction {
  readonly auditRepository;

  constructor(private readonly executor: ContactSqlExecutor) {
    this.auditRepository = new SqlAuditRepository(executor);
  }

  async loadCustomerRecordId(customerId: string): Promise<string | null> {
    const row = await this.executor.first<{ id: string }>(
      "SELECT id FROM ar_customers WHERE fckdcust = ?",
      [customerId],
    );
    return row?.id ?? null;
  }

  async loadActiveByCustomerRecordId(customerRecordId: string): Promise<CollectionContactVersion | null> {
    const row = await this.executor.first<ContactRow>(`
      SELECT contact.id, customer.fckdcust, contact.version, contact.phone_e164,
             contact.pic_name, contact.valid_from, contact.valid_to,
             contact.created_by_user_id, contact.change_reason
      FROM collection_contact_versions contact
      JOIN ar_customers customer ON customer.id = contact.customer_id
      WHERE contact.customer_id = ? AND contact.is_active = 1
    `, [customerRecordId]);
    return row ? mapRow(row) : null;
  }

  async nextVersion(customerRecordId: string): Promise<number> {
    const row = await this.executor.first<{ next_version: number }>(`
      SELECT COALESCE(MAX(version), 0) + 1 AS next_version
      FROM collection_contact_versions WHERE customer_id = ?
    `, [customerRecordId]);
    if (!row || !Number.isSafeInteger(row.next_version) || row.next_version <= 0) {
      throw new Error("Contact version could not be allocated.");
    }
    return row.next_version;
  }

  async deactivate(id: string, validTo: string): Promise<void> {
    const result = await this.executor.run(`
      UPDATE collection_contact_versions
      SET is_active = 0, valid_to = ?
      WHERE id = ? AND is_active = 1
    `, [validTo, id]);
    if (result.changes !== 1) throw new Error("Active contact changed concurrently.");
  }

  async insert(contact: ContactVersionWrite): Promise<void> {
    const result = await this.executor.run(`
      INSERT INTO collection_contact_versions
        (id, customer_id, version, phone_e164, pic_name, is_active,
         valid_from, valid_to, created_by_user_id, change_reason)
      VALUES (?, ?, ?, ?, ?, 1, ?, NULL, ?, ?)
    `, [contact.id, contact.customerRecordId, contact.version, contact.phoneE164,
      contact.picName, contact.validFrom, contact.createdByUserId, contact.changeReason]);
    if (result.changes !== 1) throw new Error("Contact version was not inserted.");
  }
}

export class SqlCollectionContactRepository implements CollectionContactRepository {
  constructor(private readonly executor: TransactionalContactSqlExecutor) {}

  loadActiveContact(customerId: string): Promise<CollectionContactVersion | null> {
    return loadActive(this.executor, customerId);
  }

  transaction<T>(work: (transaction: ContactWriteTransaction) => Promise<T>): Promise<T> {
    return this.executor
      .transaction((executor) => work(new SqlContactWriteTransaction(executor)))
      .catch((error: unknown) => {
        if (error instanceof D1GuardConflictError && error.guard === "CONTACT_CURRENT_VERSION") {
          throw new ContactWriteConflictError("The active contact changed concurrently.");
        }
        throw error;
      });
  }
}
