import type { Role } from "../domain/authorization/policy.js";
import type { AuditContext } from "./audit-context.js";
import type { AuditEntityType, AuditEventType } from "./taxonomy.js";

export type AuditEvent = Readonly<{
  id: string;
  eventType: AuditEventType;
  actorUserId: string;
  actorRole: Role;
  occurredAt: string;
  outcome: "RECORDED";
  correlationId: string;
  entityType: AuditEntityType | null;
  entityId: string | null;
  context: AuditContext | null;
}>;

export type NewAuditEvent = AuditEvent;

export type AuditQuery = Readonly<{
  actorUserId?: string;
  eventType?: AuditEventType;
  entityType?: AuditEntityType;
  entityId?: string;
  correlationId?: string;
  occurredFrom?: string;
  occurredTo?: string;
  limit: number;
  offset: number;
}>;

export type AuditPage = Readonly<{
  items: readonly AuditEvent[];
  limit: number;
  offset: number;
}>;

export interface AuditRepository {
  append(event: NewAuditEvent): Promise<void>;
  list(query: AuditQuery): Promise<readonly AuditEvent[]>;
}

export interface AuditClock {
  now(): Date;
}
