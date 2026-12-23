import { ROLES, type Role } from "../../domain/authorization/policy.js";
import { normalizeAuditContext } from "../audit-context.js";
import {
  isAuditEntityType,
  isAuditEventType,
} from "../taxonomy.js";
import type {
  AuditEvent,
  AuditQuery,
  AuditRepository,
  NewAuditEvent,
} from "../types.js";

export type AuditSqlValue = string | number | null;

export interface AuditSqlExecutor {
  all<T>(sql: string, parameters: readonly AuditSqlValue[]): Promise<readonly T[]>;
  run(sql: string, parameters: readonly AuditSqlValue[]): Promise<Readonly<{ changes: number }>>;
}

type AuditRow = {
  id: string;
  event_type: string;
  actor_user_id: string | null;
  actor_role: string | null;
  occurred_at: string;
  outcome: string;
  correlation_id: string;
  entity_type: string | null;
  entity_id: string | null;
  metadata_json: string | null;
};

function roleFromDatabase(value: string | null): Role {
  if (value === ROLES.AR_ADMIN || value === ROLES.AR_SUPERVISOR) return value;
  throw new Error("Persisted audit actor role is invalid.");
}

function mapAuditRow(row: AuditRow): AuditEvent {
  if (
    !isAuditEventType(row.event_type) ||
    row.actor_user_id === null ||
    row.outcome !== "RECORDED" ||
    (row.entity_type !== null && !isAuditEntityType(row.entity_type))
  ) {
    throw new Error("Persisted audit event is invalid.");
  }

  const parsedContext = row.metadata_json === null
    ? null
    : normalizeAuditContext(JSON.parse(row.metadata_json));

  return Object.freeze({
    id: row.id,
    eventType: row.event_type,
    actorUserId: row.actor_user_id,
    actorRole: roleFromDatabase(row.actor_role),
    occurredAt: row.occurred_at,
    outcome: "RECORDED",
    correlationId: row.correlation_id,
    entityType: row.entity_type,
    entityId: row.entity_id,
    context: parsedContext,
  });
}

export class SqlAuditRepository implements AuditRepository {
  constructor(private readonly executor: AuditSqlExecutor) {}

  async append(event: NewAuditEvent): Promise<void> {
    const result = await this.executor.run(`
      INSERT INTO audit_events
        (id, event_type, actor_user_id, actor_role, occurred_at, outcome,
         correlation_id, entity_type, entity_id, metadata_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `, [
      event.id,
      event.eventType,
      event.actorUserId,
      event.actorRole,
      event.occurredAt,
      event.outcome,
      event.correlationId,
      event.entityType,
      event.entityId,
      event.context === null ? null : JSON.stringify(event.context),
    ]);
    if (result.changes !== 1) throw new Error("Audit append did not insert exactly one row.");
  }

  async list(query: AuditQuery): Promise<readonly AuditEvent[]> {
    const conditions: string[] = [];
    const parameters: AuditSqlValue[] = [];
    if (query.actorUserId !== undefined) {
      conditions.push("actor_user_id = ?");
      parameters.push(query.actorUserId);
    }
    if (query.eventType !== undefined) {
      conditions.push("event_type = ?");
      parameters.push(query.eventType);
    }
    if (query.entityType !== undefined) {
      conditions.push("entity_type = ?");
      parameters.push(query.entityType);
    }
    if (query.entityId !== undefined) {
      conditions.push("entity_id = ?");
      parameters.push(query.entityId);
    }
    if (query.correlationId !== undefined) {
      conditions.push("correlation_id = ?");
      parameters.push(query.correlationId);
    }
    if (query.occurredFrom !== undefined) {
      conditions.push("occurred_at >= ?");
      parameters.push(query.occurredFrom);
    }
    if (query.occurredTo !== undefined) {
      conditions.push("occurred_at <= ?");
      parameters.push(query.occurredTo);
    }

    const where = conditions.length === 0 ? "" : `WHERE ${conditions.join(" AND ")}`;
    parameters.push(query.limit, query.offset);
    const rows = await this.executor.all<AuditRow>(`
      SELECT id, event_type, actor_user_id, actor_role, occurred_at, outcome,
             correlation_id, entity_type, entity_id, metadata_json
      FROM audit_events
      ${where}
      ORDER BY occurred_at DESC, id DESC
      LIMIT ? OFFSET ?
    `, parameters);
    return Object.freeze(rows.map(mapAuditRow));
  }
}
