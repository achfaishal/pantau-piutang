import type { SnapshotFreshness } from "../aging/types.js";
import type { AuthResult } from "../auth/auth-result.js";
import type { AuthenticatedUser } from "../auth/types.js";
import type { AuditRepository } from "../audit/types.js";
import type { DateOnly } from "../domain/shared/date-only.js";
import type { ExactDecimal } from "../domain/shared/exact-decimal.js";

export type CollectionContactVersion = Readonly<{
  id: string;
  customerId: string;
  version: number;
  phoneE164: string;
  picName: string | null;
  validFrom: string;
  validTo: string | null;
  createdByUserId: string | null;
  changeReason: string | null;
}>;

export type ContactMutationInput = Readonly<{
  authentication: AuthResult<AuthenticatedUser> | null | undefined;
  customerId: unknown;
  picName?: unknown;
  rawPhone: unknown;
  changeReason?: unknown;
}>;

export type ContactVersionWrite = Readonly<{
  id: string;
  customerRecordId: string;
  version: number;
  phoneE164: string;
  picName: string | null;
  validFrom: string;
  createdByUserId: string;
  changeReason: string | null;
}>;

export interface ContactWriteTransaction {
  readonly auditRepository: AuditRepository;
  loadCustomerRecordId(customerId: string): Promise<string | null>;
  loadActiveByCustomerRecordId(customerRecordId: string): Promise<CollectionContactVersion | null>;
  nextVersion(customerRecordId: string): Promise<number>;
  deactivate(id: string, validTo: string): Promise<void>;
  insert(contact: ContactVersionWrite): Promise<void>;
}

export interface CollectionContactRepository {
  loadActiveContact(customerId: string): Promise<CollectionContactVersion | null>;
  transaction<T>(work: (transaction: ContactWriteTransaction) => Promise<T>): Promise<T>;
}

export class ContactWriteConflictError extends Error {}

export const CONTACT_ERROR_CODES = Object.freeze({
  UNAUTHENTICATED: "UNAUTHENTICATED",
  FORBIDDEN: "FORBIDDEN",
  INVALID_INPUT: "INVALID_INPUT",
  INVALID_PHONE: "INVALID_PHONE",
  CUSTOMER_NOT_FOUND: "CUSTOMER_NOT_FOUND",
  PERSISTENCE_FAILED: "PERSISTENCE_FAILED",
  INVALID_SELECTION: "INVALID_SELECTION",
  INVOICE_NOT_CURRENT: "INVOICE_NOT_CURRENT",
  CROSS_CUSTOMER_SELECTION: "CROSS_CUSTOMER_SELECTION",
  STALE_WHATSAPP_CONTEXT: "STALE_WHATSAPP_CONTEXT",
  STALE_CONTACT_CONTEXT: "STALE_CONTACT_CONTEXT",
  CONTACT_MISSING: "CONTACT_MISSING",
  CONTACT_PHONE_INVALID: "CONTACT_PHONE_INVALID",
});

export type ContactFailure = Readonly<{
  ok: false;
  error: Readonly<{ code: string; message: string }>;
}>;

export type ContactMutationResult =
  | Readonly<{ ok: true; value: Readonly<{ contact: CollectionContactVersion; previousContactVersionId: string | null }> }>
  | ContactFailure;

export type WhatsAppPreviewInvoice = Readonly<{
  invoiceId: string;
  dueDate: DateOnly;
  outstanding: ExactDecimal;
}>;

export type WhatsAppShortcutPreview = Readonly<{
  customerId: string;
  customerDisplayName: string | null;
  contactVersionId: string | null;
  picName: string | null;
  displayPhone: string | null;
  maskedPhone: string | null;
  normalizedTarget: string | null;
  snapshotId: string;
  snapshotDate: DateOnly;
  activeRevision: number;
  freshness: SnapshotFreshness;
  invoices: readonly WhatsAppPreviewInvoice[];
  totalSelectedOutstanding: ExactDecimal;
  shortcutEligible: boolean;
  blockingReason: "CONTACT_MISSING" | "CONTACT_PHONE_INVALID" | null;
}>;

export type WhatsAppPreviewInput = Readonly<{
  authentication: AuthResult<AuthenticatedUser> | null | undefined;
  currentBusinessDate: unknown;
  expectedSnapshotId: unknown;
  expectedActiveRevision: unknown;
  selectedInvoiceIds: readonly unknown[];
}>;

export type WhatsAppLinkRequest = WhatsAppPreviewInput & Readonly<{
  expectedContactVersionId: unknown;
  draft?: unknown;
}>;

export type WhatsAppPreviewResult =
  | Readonly<{ ok: true; value: WhatsAppShortcutPreview }>
  | ContactFailure;

export type WhatsAppLinkResult =
  | Readonly<{ ok: true; value: Readonly<{ url: string; preview: WhatsAppShortcutPreview }> }>
  | ContactFailure;
