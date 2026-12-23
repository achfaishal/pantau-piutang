import { isAuthenticatedUserContext } from "../auth/authenticated-user-context.js";
import { parseExactDecimal } from "../domain/shared/exact-decimal.js";
import { createInvoiceId, type InvoiceId } from "../domain/shared/identifiers.js";
import type { ActiveAgingReader } from "../follow-up/types.js";
import { maskPhone, normalizeStoredWhatsAppPhone } from "./phone-normalization.js";
import {
  CONTACT_ERROR_CODES,
  type CollectionContactRepository,
  type ContactFailure,
  type WhatsAppLinkRequest,
  type WhatsAppLinkResult,
  type WhatsAppPreviewInput,
  type WhatsAppPreviewResult,
  type WhatsAppShortcutPreview,
} from "./types.js";
import { buildWhatsAppClickToChatUrl } from "./whatsapp-link.js";

export type WhatsAppShortcutServiceOptions = Readonly<{
  repository: Pick<CollectionContactRepository, "loadActiveContact">;
  getActiveAgingState: ActiveAgingReader;
}>;

function failure(code: string, message: string): ContactFailure {
  return Object.freeze({ ok: false, error: Object.freeze({ code, message }) });
}

function authenticated(input: WhatsAppPreviewInput): boolean {
  return input.authentication?.ok === true && isAuthenticatedUserContext(input.authentication.value);
}

function expectedContext(input: WhatsAppPreviewInput): { snapshotId: string; revision: number } | null {
  return typeof input.expectedSnapshotId === "string" && input.expectedSnapshotId.length > 0 && input.expectedSnapshotId === input.expectedSnapshotId.trim()
    && Number.isSafeInteger(input.expectedActiveRevision) && Number(input.expectedActiveRevision) >= 0
    ? { snapshotId: input.expectedSnapshotId, revision: Number(input.expectedActiveRevision) }
    : null;
}

function invoiceIds(input: WhatsAppPreviewInput): readonly InvoiceId[] | null {
  if (!Array.isArray(input.selectedInvoiceIds) || input.selectedInvoiceIds.length === 0) return null;
  const values: InvoiceId[] = [];
  for (const raw of input.selectedInvoiceIds) {
    const parsed = createInvoiceId(raw);
    if (!parsed.ok || values.includes(parsed.value)) return null;
    values.push(parsed.value);
  }
  return Object.freeze(values);
}

export function createWhatsAppShortcutService(options: WhatsAppShortcutServiceOptions) {
  async function createPreview(input: WhatsAppPreviewInput): Promise<WhatsAppPreviewResult> {
    if (!authenticated(input)) {
      return failure(CONTACT_ERROR_CODES.UNAUTHENTICATED, "A trusted authenticated user is required.");
    }
    const expected = expectedContext(input);
    const selectedIds = invoiceIds(input);
    if (expected === null || selectedIds === null) {
      return failure(CONTACT_ERROR_CODES.INVALID_SELECTION, "Snapshot expectation and invoice selection are required.");
    }

    const active = await options.getActiveAgingState({ currentBusinessDate: input.currentBusinessDate });
    if (!active.ok) return failure(active.error.code, active.error.message);
    if (active.value.status !== "ACTIVE_SNAPSHOT") {
      return failure(CONTACT_ERROR_CODES.INVOICE_NOT_CURRENT, "No active financial state contains the selection.");
    }
    if (
      active.value.snapshot.snapshotId !== expected.snapshotId
      || active.value.snapshot.activeRevision !== expected.revision
    ) {
      return failure(CONTACT_ERROR_CODES.STALE_WHATSAPP_CONTEXT, "The active financial context changed; refresh before continuing.");
    }

    const currentById = new Map(active.value.outstanding.map((row) => [row.invoiceId, row]));
    const selected = selectedIds.map((id) => currentById.get(id));
    if (selected.some((row) => row === undefined)) {
      return failure(CONTACT_ERROR_CODES.INVOICE_NOT_CURRENT, "Every selected invoice must be current and outstanding.");
    }
    const invoices = selected.filter((row): row is NonNullable<typeof row> => row !== undefined);
    const customers = new Set(invoices.map((row) => row.customerId));
    if (customers.size !== 1) {
      return failure(CONTACT_ERROR_CODES.CROSS_CUSTOMER_SELECTION, "All selected invoices must belong to one ERP customer.");
    }

    const customerId = invoices[0]!.customerId;
    let contact;
    try {
      contact = await options.repository.loadActiveContact(customerId);
    } catch {
      return failure(CONTACT_ERROR_CODES.PERSISTENCE_FAILED, "Collection contact could not be read safely.");
    }
    const phone = contact === null ? null : normalizeStoredWhatsAppPhone(contact.phoneE164);
    const blockingReason = contact === null
      ? CONTACT_ERROR_CODES.CONTACT_MISSING
      : phone?.valid === true
        ? null
        : CONTACT_ERROR_CODES.CONTACT_PHONE_INVALID;
    const zero = parseExactDecimal("0");
    if (!zero.ok) throw new Error("Exact-decimal zero invariant failed.");
    const total = invoices.reduce((sum, row) => sum.add(row.outstanding), zero.value);
    const displayPhone = contact?.phoneE164 ?? null;
    const preview: WhatsAppShortcutPreview = Object.freeze({
      customerId,
      customerDisplayName: invoices.find((row) => row.customerDisplayName !== undefined)?.customerDisplayName ?? null,
      contactVersionId: contact?.id ?? null,
      picName: contact?.picName ?? null,
      displayPhone,
      maskedPhone: displayPhone === null ? null : maskPhone(displayPhone),
      normalizedTarget: phone?.valid === true ? phone.normalizedWhatsAppTarget : null,
      snapshotId: active.value.snapshot.snapshotId,
      snapshotDate: active.value.snapshot.snapshotDate,
      activeRevision: active.value.snapshot.activeRevision,
      freshness: active.value.freshness,
      invoices: Object.freeze(invoices.map((row) => Object.freeze({
        invoiceId: row.invoiceId,
        dueDate: row.dueDate,
        outstanding: row.outstanding,
      }))),
      totalSelectedOutstanding: total,
      shortcutEligible: blockingReason === null,
      blockingReason,
    });
    return Object.freeze({ ok: true, value: preview });
  }

  async function createLink(input: WhatsAppLinkRequest): Promise<WhatsAppLinkResult> {
    if (
      input.expectedContactVersionId !== null
      && (typeof input.expectedContactVersionId !== "string" || input.expectedContactVersionId.length === 0)
    ) {
      return failure(CONTACT_ERROR_CODES.INVALID_INPUT, "Expected contact version is invalid.");
    }
    if (input.draft !== undefined && typeof input.draft !== "string") {
      return failure(CONTACT_ERROR_CODES.INVALID_INPUT, "Draft text must be explicit text or omitted.");
    }
    const preview = await createPreview(input);
    if (!preview.ok) return preview;
    if (!preview.value.shortcutEligible || preview.value.normalizedTarget === null) {
      return failure(
        preview.value.blockingReason ?? CONTACT_ERROR_CODES.CONTACT_PHONE_INVALID,
        "The current collection contact cannot be used for a WhatsApp shortcut.",
      );
    }
    if (preview.value.contactVersionId !== input.expectedContactVersionId) {
      return failure(CONTACT_ERROR_CODES.STALE_CONTACT_CONTEXT, "The active collection contact changed; review the new contact first.");
    }
    return Object.freeze({
      ok: true,
      value: Object.freeze({
        url: buildWhatsAppClickToChatUrl({
          normalizedTarget: preview.value.normalizedTarget,
          ...(input.draft === undefined ? {} : { draft: input.draft }),
        }),
        preview: preview.value,
      }),
    });
  }

  return Object.freeze({ createPreview, createLink });
}
