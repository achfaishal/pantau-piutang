import { isAuthenticatedUserContext } from "../auth/authenticated-user-context.js";
import type { AuthenticatedUser } from "../auth/types.js";
import { normalizeAuditContext } from "./audit-context.js";
import {
  AUDIT_ERROR_CODES,
  auditFailure,
  auditSuccess,
  type AuditResult,
} from "./audit-result.js";
import {
  isAuditEntityType,
  isAuditEventType,
  type AuditEntityType,
  type AuditEventType,
} from "./taxonomy.js";
import type {
  AuditClock,
  AuditEvent,
  AuditPage,
  AuditQuery,
  AuditRepository,
} from "./types.js";

export const DEFAULT_AUDIT_PAGE_SIZE = 25;
export const MAX_AUDIT_PAGE_SIZE = 100;

const SYSTEM_CLOCK: AuditClock = Object.freeze({ now: () => new Date() });
const CORRELATION_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;

function isNonBlank(value: unknown, maxLength = 200): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= maxLength && value === value.trim();
}

function isIsoTimestamp(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const milliseconds = Date.parse(value);
  return Number.isFinite(milliseconds) && new Date(milliseconds).toISOString() === value;
}

export type RecordAuditEventInput = Readonly<{
  actor: AuthenticatedUser;
  eventType: AuditEventType;
  entityType?: AuditEntityType;
  entityId?: string;
  correlationId?: string;
  context?: unknown;
}>;

export type ListAuditEventsInput = Readonly<{
  actorUserId?: string;
  eventType?: AuditEventType;
  entityType?: AuditEntityType;
  entityId?: string;
  correlationId?: string;
  occurredFrom?: string;
  occurredTo?: string;
  limit?: number;
  offset?: number;
}>;

export type AuditServiceOptions = Readonly<{
  repository: AuditRepository;
  clock?: AuditClock;
  cryptoApi?: Crypto;
}>;

export function createAuditService(options: AuditServiceOptions) {
  const repository = options.repository;
  const clock = options.clock ?? SYSTEM_CLOCK;
  const cryptoApi = options.cryptoApi ?? globalThis.crypto;

  async function recordAuditEvent(input: RecordAuditEventInput): Promise<AuditResult<AuditEvent>> {
    if (!isAuthenticatedUserContext(input?.actor)) {
      return auditFailure(AUDIT_ERROR_CODES.INVALID_ACTOR, "A trusted authenticated actor is required.");
    }
    if (!isAuditEventType(input.eventType)) {
      return auditFailure(AUDIT_ERROR_CODES.INVALID_EVENT, "Audit event type is not supported.");
    }

    const hasEntityType = input.entityType !== undefined;
    const hasEntityId = input.entityId !== undefined;
    if (
      hasEntityType !== hasEntityId ||
      (hasEntityType && !isAuditEntityType(input.entityType)) ||
      (hasEntityId && !isNonBlank(input.entityId))
    ) {
      return auditFailure(AUDIT_ERROR_CODES.INVALID_EVENT, "Audit entity reference is invalid.");
    }
    if (input.correlationId !== undefined && !CORRELATION_PATTERN.test(input.correlationId)) {
      return auditFailure(AUDIT_ERROR_CODES.INVALID_EVENT, "Audit correlation identifier is invalid.");
    }

    let context;
    try {
      context = normalizeAuditContext(input.context);
    } catch {
      return auditFailure(AUDIT_ERROR_CODES.INVALID_EVENT, "Audit context is invalid.");
    }

    const occurredAtDate = clock.now();
    if (!Number.isFinite(occurredAtDate.getTime())) {
      return auditFailure(AUDIT_ERROR_CODES.INVALID_EVENT, "Audit timestamp is invalid.");
    }

    const event: AuditEvent = Object.freeze({
      id: cryptoApi.randomUUID(),
      eventType: input.eventType,
      actorUserId: input.actor.userId,
      actorRole: input.actor.role,
      occurredAt: occurredAtDate.toISOString(),
      outcome: "RECORDED",
      correlationId: input.correlationId ?? cryptoApi.randomUUID(),
      entityType: input.entityType ?? null,
      entityId: input.entityId ?? null,
      context,
    });

    try {
      await repository.append(event);
      return auditSuccess(event);
    } catch {
      return auditFailure(AUDIT_ERROR_CODES.WRITE_FAILED, "Business audit event could not be persisted.");
    }
  }

  async function listAuditEvents(input: ListAuditEventsInput = {}): Promise<AuditResult<AuditPage>> {
    if (
      (input.actorUserId !== undefined && !isNonBlank(input.actorUserId)) ||
      (input.eventType !== undefined && !isAuditEventType(input.eventType)) ||
      (input.entityType !== undefined && !isAuditEntityType(input.entityType)) ||
      (input.entityId !== undefined && (!input.entityType || !isNonBlank(input.entityId))) ||
      (input.correlationId !== undefined && !CORRELATION_PATTERN.test(input.correlationId)) ||
      (input.occurredFrom !== undefined && !isIsoTimestamp(input.occurredFrom)) ||
      (input.occurredTo !== undefined && !isIsoTimestamp(input.occurredTo)) ||
      (input.occurredFrom !== undefined && input.occurredTo !== undefined && input.occurredFrom > input.occurredTo) ||
      (input.limit !== undefined && (!Number.isSafeInteger(input.limit) || input.limit <= 0)) ||
      (input.offset !== undefined && (!Number.isSafeInteger(input.offset) || input.offset < 0))
    ) {
      return auditFailure(AUDIT_ERROR_CODES.INVALID_QUERY, "Audit query is invalid.");
    }

    const query: AuditQuery = Object.freeze({
      ...(input.actorUserId === undefined ? {} : { actorUserId: input.actorUserId }),
      ...(input.eventType === undefined ? {} : { eventType: input.eventType }),
      ...(input.entityType === undefined ? {} : { entityType: input.entityType }),
      ...(input.entityId === undefined ? {} : { entityId: input.entityId }),
      ...(input.correlationId === undefined ? {} : { correlationId: input.correlationId }),
      ...(input.occurredFrom === undefined ? {} : { occurredFrom: input.occurredFrom }),
      ...(input.occurredTo === undefined ? {} : { occurredTo: input.occurredTo }),
      limit: Math.min(input.limit ?? DEFAULT_AUDIT_PAGE_SIZE, MAX_AUDIT_PAGE_SIZE),
      offset: input.offset ?? 0,
    });

    try {
      const items = await repository.list(query);
      return auditSuccess(Object.freeze({ items, limit: query.limit, offset: query.offset }));
    } catch {
      return auditFailure(AUDIT_ERROR_CODES.READ_FAILED, "Business audit events could not be read.");
    }
  }

  return Object.freeze({ listAuditEvents, recordAuditEvent });
}
