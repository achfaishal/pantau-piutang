import { createAuditService } from "../audit/audit-service.js";
import { AUDIT_ENTITY_TYPES, AUDIT_EVENT_TYPES } from "../audit/taxonomy.js";
import type { AuditClock } from "../audit/types.js";
import { AUTHORIZATION_ERROR_CODES } from "../authorization/authorization-result.js";
import { requireCapability } from "../authorization/require-capability.js";
import { CAPABILITIES } from "../domain/authorization/policy.js";
import { createCustomerId } from "../domain/shared/identifiers.js";
import { normalizeWhatsAppPhone } from "./phone-normalization.js";
import {
  CONTACT_ERROR_CODES,
  type CollectionContactRepository,
  type CollectionContactVersion,
  ContactWriteConflictError,
  type ContactFailure,
  type ContactMutationInput,
  type ContactMutationResult,
} from "./types.js";

export type ContactServiceOptions = Readonly<{
  repository: CollectionContactRepository;
  idGenerator?: () => string;
  clock?: AuditClock;
  auditCryptoApi?: Crypto;
}>;

const SYSTEM_CLOCK: AuditClock = Object.freeze({ now: () => new Date() });

function failure(code: string, message: string): ContactFailure {
  return Object.freeze({ ok: false, error: Object.freeze({ code, message }) });
}

function optionalText(input: unknown, maxLength: number): string | null | undefined {
  if (input === undefined || input === null) return null;
  if (typeof input !== "string") return undefined;
  const trimmed = input.trim();
  if (trimmed.length === 0) return null;
  return trimmed.length <= maxLength ? trimmed : undefined;
}

export function createReplaceCollectionContact(options: ContactServiceOptions) {
  const createId = options.idGenerator ?? (() => globalThis.crypto.randomUUID());
  const clock = options.clock ?? SYSTEM_CLOCK;

  return async function replaceCollectionContact(input: ContactMutationInput): Promise<ContactMutationResult> {
    const authorization = requireCapability(input.authentication, CAPABILITIES.CONTACT_EDIT);
    if (!authorization.ok) {
      return authorization.error.code === AUTHORIZATION_ERROR_CODES.UNAUTHENTICATED
        ? failure(CONTACT_ERROR_CODES.UNAUTHENTICATED, "A trusted authenticated user is required.")
        : failure(CONTACT_ERROR_CODES.FORBIDDEN, "The contact-edit capability is required.");
    }
    if (!input.authentication?.ok) {
      return failure(CONTACT_ERROR_CODES.UNAUTHENTICATED, "A trusted authenticated user is required.");
    }

    const customerId = createCustomerId(input.customerId);
    const picName = optionalText(input.picName, 200);
    const changeReason = optionalText(input.changeReason, 500);
    if (!customerId.ok || picName === undefined || changeReason === undefined) {
      return failure(CONTACT_ERROR_CODES.INVALID_INPUT, "Contact customer, PIC, or change reason is invalid.");
    }

    const phone = normalizeWhatsAppPhone(input.rawPhone);
    if (!phone.valid) {
      return failure(
        CONTACT_ERROR_CODES.INVALID_PHONE,
        "A valid Indonesian local or explicit international phone is required.",
      );
    }

    const occurredAt = clock.now();
    if (!Number.isFinite(occurredAt.getTime())) {
      return failure(CONTACT_ERROR_CODES.INVALID_INPUT, "Contact change timestamp is invalid.");
    }
    const validFrom = occurredAt.toISOString();
    const contactId = createId();
    const actor = input.authentication.value;

    try {
      return await options.repository.transaction(async (transaction) => {
        const customerRecordId = await transaction.loadCustomerRecordId(customerId.value);
        if (customerRecordId === null) {
          return failure(CONTACT_ERROR_CODES.CUSTOMER_NOT_FOUND, "The exact ERP customer identifier was not found.");
        }
        const previous = await transaction.loadActiveByCustomerRecordId(customerRecordId);
        const version = await transaction.nextVersion(customerRecordId);
        if (previous) await transaction.deactivate(previous.id, validFrom);
        await transaction.insert({
          id: contactId,
          customerRecordId,
          version,
          phoneE164: phone.displayPhone,
          picName,
          validFrom,
          createdByUserId: actor.userId,
          changeReason,
        });

        const audit = createAuditService({
          repository: transaction.auditRepository,
          clock: { now: () => occurredAt },
          ...(options.auditCryptoApi === undefined ? {} : { cryptoApi: options.auditCryptoApi }),
        });
        const audited = await audit.recordAuditEvent({
          actor,
          eventType: AUDIT_EVENT_TYPES.COLLECTION_CONTACT_CHANGED,
          entityType: AUDIT_ENTITY_TYPES.COLLECTION_CONTACT,
          entityId: contactId,
          context: {
            previousContactVersionId: previous?.id ?? null,
            newContactVersionId: contactId,
          },
        });
        if (!audited.ok) throw new Error("Contact audit append failed.");

        const contact: CollectionContactVersion = Object.freeze({
          id: contactId,
          customerId: customerId.value,
          version,
          phoneE164: phone.displayPhone,
          picName,
          validFrom,
          validTo: null,
          createdByUserId: actor.userId,
          changeReason,
        });
        return Object.freeze({
          ok: true as const,
          value: Object.freeze({ contact, previousContactVersionId: previous?.id ?? null }),
        });
      });
    } catch (error) {
      if (error instanceof ContactWriteConflictError) {
        return failure(CONTACT_ERROR_CODES.STALE_CONTACT_CONTEXT, "The active contact changed concurrently.");
      }
      return failure(CONTACT_ERROR_CODES.PERSISTENCE_FAILED, "Contact change could not be persisted atomically.");
    }
  };
}
