import { createAuditService } from "../audit/audit-service.js";
import { AUDIT_ENTITY_TYPES, AUDIT_EVENT_TYPES } from "../audit/taxonomy.js";
import type { AuditClock } from "../audit/types.js";
import { requireCapability } from "../authorization/require-capability.js";
import { AUTHORIZATION_ERROR_CODES } from "../authorization/authorization-result.js";
import { CAPABILITIES } from "../domain/authorization/policy.js";
import { deriveFollowUpSchedule } from "../domain/follow-up/scheduling.js";
import { parseDateOnly, type DateOnly } from "../domain/shared/date-only.js";
import { createInvoiceId } from "../domain/shared/identifiers.js";
import type { InvoiceId } from "../domain/shared/identifiers.js";
import { resolveEffectiveFollowUpHistory } from "./effective-history.js";
import type { ActiveAgingReader, FollowUpHistoryRecord } from "./types.js";
import type {
  CorrectFollowUpInput,
  CurrentFollowUpTarget,
  FollowUpResultInput,
  FollowUpResultWrite,
  FollowUpWriteFailure,
  FollowUpWriteRepository,
  FollowUpWriteResult,
  FollowUpWriteSuccess,
  FollowUpWriteWarning,
  PerInvoiceFollowUpInput,
  RecentFollowUpWarning,
  RecordFollowUpInput,
} from "./write-types.js";
import { FOLLOW_UP_WRITE_ERROR_CODES, FOLLOW_UP_WRITE_STATUSES } from "./write-types.js";

export type FollowUpWriteWorkflowOptions = Readonly<{
  repository: FollowUpWriteRepository;
  getActiveAgingState: ActiveAgingReader;
  idGenerator?: () => string;
  auditClock?: AuditClock;
  auditCryptoApi?: Crypto;
}>;

function failure(code: string, message: string): FollowUpWriteFailure {
  return Object.freeze({ ok: false, error: Object.freeze({ code, message }) });
}

function isoTimestamp(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString() === value ? value : null;
}

function authorizeWrite(input: RecordFollowUpInput | CorrectFollowUpInput, capability: string) {
  const authorization = requireCapability(input.authentication, capability);
  if (!authorization.ok) {
    return authorization.error.code === AUTHORIZATION_ERROR_CODES.UNAUTHENTICATED
      ? failure(FOLLOW_UP_WRITE_ERROR_CODES.UNAUTHENTICATED, "A trusted authenticated user is required.")
      : failure(FOLLOW_UP_WRITE_ERROR_CODES.FORBIDDEN, "The required follow-up capability is missing.");
  }
  if (!input.authentication?.ok) return failure(FOLLOW_UP_WRITE_ERROR_CODES.UNAUTHENTICATED, "A trusted authenticated user is required.");
  return input.authentication.value;
}

function resultForInvoice(
  invoiceId: string,
  defaultResult: FollowUpResultInput | undefined,
  overrides: readonly PerInvoiceFollowUpInput[],
): FollowUpResultInput | null {
  const override = overrides.find((row) => row.invoiceId === invoiceId);
  if (override) return override;
  return defaultResult ?? null;
}

function resolveActiveTargets(source: Awaited<ReturnType<ActiveAgingReader>>, invoiceIds: readonly string[]) {
  if (!source.ok || source.value.status !== "ACTIVE_SNAPSHOT") return null;
  const byId = new Map<string, typeof source.value.outstanding[number]>(
    source.value.outstanding.map((row) => [row.invoiceId, row]),
  );
  const targets: CurrentFollowUpTarget[] = [];
  for (const invoiceId of invoiceIds) {
    const invoice = byId.get(invoiceId);
    if (!invoice) return null;
    targets.push(Object.freeze({
      invoiceId,
      customerId: invoice.customerId,
      outstanding: invoice.outstanding.toString(),
      dueDate: invoice.dueDate,
    }));
  }
  return Object.freeze({ source: source.value, targets: Object.freeze(targets) });
}

function buildAudit(options: FollowUpWriteWorkflowOptions, repository: Parameters<typeof createAuditService>[0]["repository"]) {
  return createAuditService({
    repository,
    ...(options.auditClock === undefined ? {} : { clock: options.auditClock }),
    ...(options.auditCryptoApi === undefined ? {} : { cryptoApi: options.auditCryptoApi }),
  });
}

function recentWarnings(
  records: readonly FollowUpHistoryRecord[],
  invoiceIds: readonly InvoiceId[],
  businessDate: DateOnly,
): readonly RecentFollowUpWarning[] {
  const requested = new Set<string>(invoiceIds);
  const grouped = new Map<InvoiceId, FollowUpHistoryRecord[]>();
  for (const record of records) {
    if (!requested.has(record.invoiceId)) throw new Error("INTEGRITY");
    const current = grouped.get(record.invoiceId) ?? [];
    current.push(record);
    grouped.set(record.invoiceId, current);
  }
  const warnings: RecentFollowUpWarning[] = [];
  for (const invoiceId of invoiceIds) {
    const effective = resolveEffectiveFollowUpHistory(grouped.get(invoiceId) ?? []);
    if (!effective.ok) throw new Error("INTEGRITY");
    if (effective.value === null) continue;
    if (effective.value.businessDate !== businessDate) throw new Error("INTEGRITY");
    warnings.push(Object.freeze({
      code: FOLLOW_UP_WRITE_STATUSES.RECENT_FOLLOW_UP_WARNING,
      invoiceId,
      businessDate,
      previousCommunicationActivityId: effective.value.rootActivityId,
      effectiveActivityId: effective.value.activityId,
      effectiveResultId: effective.value.resultId,
      effectiveOutcome: effective.value.outcome,
      correctionApplied: effective.value.correctionApplied,
    }));
  }
  return Object.freeze(warnings);
}

export function createRecordFollowUp(options: FollowUpWriteWorkflowOptions) {
  const createId = options.idGenerator ?? (() => globalThis.crypto.randomUUID());
  return async function recordFollowUp(input: RecordFollowUpInput): Promise<FollowUpWriteResult> {
    const actor = authorizeWrite(input, CAPABILITIES.FOLLOW_UP_RECORD);
    if ("ok" in actor) return actor;
    const businessDate = parseDateOnly(input.businessDate);
    const occurredAt = isoTimestamp(input.occurredAt);
    if (!businessDate.ok || occurredAt === null || !Array.isArray(input.invoiceIds) || input.invoiceIds.length === 0) {
      return failure(FOLLOW_UP_WRITE_ERROR_CODES.INVALID_INPUT, "Follow-up business date, timestamp, and invoice selection are required.");
    }
    const invoiceIds: InvoiceId[] = [];
    for (const value of input.invoiceIds) {
      const parsed = createInvoiceId(value);
      if (!parsed.ok || invoiceIds.includes(parsed.value)) return failure(FOLLOW_UP_WRITE_ERROR_CODES.INVALID_INPUT, "Invoice selection is invalid or duplicated.");
      invoiceIds.push(parsed.value);
    }
    const overrides = input.perInvoiceResults ?? [];
    const overrideIds = new Set<string>();
    for (const override of overrides) {
      const parsed = createInvoiceId(override.invoiceId);
      if (!parsed.ok || !invoiceIds.includes(parsed.value) || overrideIds.has(parsed.value)) return failure(FOLLOW_UP_WRITE_ERROR_CODES.INVALID_INPUT, "Per-invoice override is invalid.");
      overrideIds.add(parsed.value);
    }
    const schedules = new Map<string, ReturnType<typeof deriveFollowUpSchedule> & { ok: true }>();
    for (const invoiceId of invoiceIds) {
      const raw = resultForInvoice(invoiceId, input.defaultResult, overrides);
      if (!raw) return failure(FOLLOW_UP_WRITE_ERROR_CODES.INVALID_RESULT, "Every selected invoice requires a result.");
      const derived = deriveFollowUpSchedule({ ...raw, businessDate: businessDate.value });
      if (!derived.ok) return failure(FOLLOW_UP_WRITE_ERROR_CODES.INVALID_RESULT, derived.error.message);
      schedules.set(invoiceId, derived);
    }
    const active = await options.getActiveAgingState({ currentBusinessDate: businessDate.value });
    const context = resolveActiveTargets(active, invoiceIds);
    if (!context) return failure(FOLLOW_UP_WRITE_ERROR_CODES.INVOICE_NOT_CURRENT, "Every invoice must be current and outstanding.");
    if (new Set(context.targets.map((row) => row.customerId)).size !== 1) return failure(FOLLOW_UP_WRITE_ERROR_CODES.CUSTOMER_CONTEXT_MISMATCH, "One follow-up activity must belong to one customer.");

    try {
      const result = await options.repository.transaction<
        FollowUpWriteSuccess["value"] | FollowUpWriteWarning["value"]
      >(async (transaction) => {
        if (!await transaction.activeSnapshotMatches(context.source.snapshot.snapshotId, context.source.snapshot.activeRevision)) throw new Error("STALE");
        const refs = await transaction.loadCurrentReferences(context.source.snapshot.snapshotId, invoiceIds);
        if (refs.length !== invoiceIds.length) throw new Error("MISSING");
        const recentHistory = await transaction.loadSameBusinessDateHistory(invoiceIds, businessDate.value);
        if (!recentHistory.ok) throw new Error("INTEGRITY");
        const warnings = recentWarnings(recentHistory.value, invoiceIds, businessDate.value);
        if (warnings.length > 0 && input.proceedAfterRecentWarning !== true) {
          return Object.freeze({
            status: FOLLOW_UP_WRITE_STATUSES.RECENT_FOLLOW_UP_WARNING,
            businessDate: businessDate.value,
            warnedInvoiceIds: Object.freeze(warnings.map((warning) => warning.invoiceId)),
            warnings,
          });
        }
        const activityId = createId();
        const resultIds = invoiceIds.map(() => createId());
        await transaction.insertActivity({
          id: activityId, performedByUserId: actor.userId,
          customerRecordId: refs[0]!.customerRecordId, activityAt: occurredAt,
          businessDate: businessDate.value, snapshotId: context.source.snapshot.snapshotId,
          supersedesActivityId: null, note: null,
        });
        const results: FollowUpResultWrite[] = invoiceIds.map((invoiceId, index) => {
          const ref = refs.find((row) => row.invoiceId === invoiceId)!;
          const target = context.targets.find((row) => row.invoiceId === invoiceId)!;
          const schedule = schedules.get(invoiceId)!.value;
          return Object.freeze({
            id: resultIds[index]!, activityId, invoiceIdentityId: ref.invoiceIdentityId,
            snapshotInvoiceId: ref.snapshotInvoiceId, outcome: schedule.outcome, note: schedule.note,
            promiseDate: schedule.promiseDate, nextFollowUpDate: schedule.nextFollowUpDate,
            outstandingAtContact: target.outstanding, dueDateAtContact: target.dueDate,
          });
        });
        await transaction.insertResults(results);
        const audit = buildAudit(options, transaction.auditRepository);
        const recorded = await audit.recordAuditEvent({ actor, eventType: AUDIT_EVENT_TYPES.FOLLOW_UP_RECORDED,
          entityType: AUDIT_ENTITY_TYPES.FOLLOW_UP_ACTIVITY, entityId: activityId, correlationId: activityId });
        if (!recorded.ok) throw new Error("AUDIT");
        return Object.freeze({
          status: FOLLOW_UP_WRITE_STATUSES.RECORDED,
          activityId,
          resultIds: Object.freeze(resultIds),
          invoiceIds: Object.freeze(invoiceIds),
          warnings,
        });
      });
      if (result.status === FOLLOW_UP_WRITE_STATUSES.RECENT_FOLLOW_UP_WARNING) {
        return Object.freeze({ ok: true, value: result });
      }
      return Object.freeze({ ok: true, value: result });
    } catch (error) {
      const code = error instanceof Error && error.message === "STALE"
        ? FOLLOW_UP_WRITE_ERROR_CODES.STALE_FINANCIAL_CONTEXT
        : error instanceof Error && error.message === "INTEGRITY"
          ? FOLLOW_UP_WRITE_ERROR_CODES.OPERATIONAL_INTEGRITY_ERROR
          : FOLLOW_UP_WRITE_ERROR_CODES.PERSISTENCE_FAILED;
      return failure(code,
        "Follow-up activity, results, and audit could not be persisted atomically.");
    }
  };
}

export function createCorrectFollowUp(options: FollowUpWriteWorkflowOptions) {
  const createId = options.idGenerator ?? (() => globalThis.crypto.randomUUID());
  return async function correctFollowUp(input: CorrectFollowUpInput): Promise<FollowUpWriteResult> {
    const actor = authorizeWrite(input, CAPABILITIES.FOLLOW_UP_CORRECT);
    if ("ok" in actor) return actor;
    const businessDate = parseDateOnly(input.businessDate);
    const occurredAt = isoTimestamp(input.occurredAt);
    const invoiceId = createInvoiceId(input.invoiceId);
    const reason = typeof input.reason === "string" ? input.reason.trim() : "";
    if (!businessDate.ok || occurredAt === null || !invoiceId.ok || typeof input.targetActivityId !== "string" || input.targetActivityId.trim() !== input.targetActivityId || input.targetActivityId.length === 0 || reason.length === 0 || reason.length > 4_000) {
      return failure(FOLLOW_UP_WRITE_ERROR_CODES.INVALID_INPUT, "Correction target, reason, date, and timestamp are required.");
    }
    const schedule = deriveFollowUpSchedule({ ...input.correctedResult, businessDate: businessDate.value });
    if (!schedule.ok) return failure(FOLLOW_UP_WRITE_ERROR_CODES.INVALID_RESULT, schedule.error.message);
    const active = await options.getActiveAgingState({ currentBusinessDate: businessDate.value });
    const context = resolveActiveTargets(active, [invoiceId.value]);
    if (!context) return failure(FOLLOW_UP_WRITE_ERROR_CODES.INVOICE_NOT_CURRENT, "Correction requires a current outstanding invoice.");
    const activityId = createId();
    const resultId = createId();
    try {
      await options.repository.transaction(async (transaction) => {
        if (!await transaction.activeSnapshotMatches(context.source.snapshot.snapshotId, context.source.snapshot.activeRevision)) throw new Error("STALE");
        const refs = await transaction.loadCurrentReferences(context.source.snapshot.snapshotId, [invoiceId.value]);
        const target = await transaction.loadCorrectionTarget(input.targetActivityId as string, invoiceId.value);
        if (!target || target.hasCorrectionBranch || refs.length !== 1 || target.customerId !== context.targets[0]!.customerId) throw new Error("TARGET");
        if (!target.lineageBusinessDateConsistent) throw new Error("INTEGRITY");
        const ref = refs[0]!;
        await transaction.insertActivity({ id: activityId, performedByUserId: actor.userId,
          customerRecordId: ref.customerRecordId, activityAt: occurredAt,
          businessDate: target.businessDate, snapshotId: context.source.snapshot.snapshotId,
          supersedesActivityId: target.activityId, note: reason });
        await transaction.insertResults([Object.freeze({ id: resultId, activityId,
          invoiceIdentityId: ref.invoiceIdentityId, snapshotInvoiceId: ref.snapshotInvoiceId,
          outcome: schedule.value.outcome, note: schedule.value.note,
          promiseDate: schedule.value.promiseDate, nextFollowUpDate: schedule.value.nextFollowUpDate,
          outstandingAtContact: context.targets[0]!.outstanding, dueDateAtContact: context.targets[0]!.dueDate })]);
        const audit = buildAudit(options, transaction.auditRepository);
        const corrected = await audit.recordAuditEvent({ actor, eventType: AUDIT_EVENT_TYPES.FOLLOW_UP_CORRECTED,
          entityType: AUDIT_ENTITY_TYPES.FOLLOW_UP_ACTIVITY, entityId: activityId, correlationId: activityId,
          context: { previousFollowUpResultId: target.resultId, correctedFollowUpResultId: resultId, reasonCode: "FOLLOW_UP_CORRECTION" } });
        if (!corrected.ok) throw new Error("AUDIT");
      });
    } catch (error) {
      const code = error instanceof Error && error.message === "STALE" ? FOLLOW_UP_WRITE_ERROR_CODES.STALE_FINANCIAL_CONTEXT
        : error instanceof Error && error.message === "TARGET" ? FOLLOW_UP_WRITE_ERROR_CODES.CORRECTION_TARGET_INVALID
          : error instanceof Error && error.message === "INTEGRITY" ? FOLLOW_UP_WRITE_ERROR_CODES.OPERATIONAL_INTEGRITY_ERROR
            : FOLLOW_UP_WRITE_ERROR_CODES.PERSISTENCE_FAILED;
      return failure(code, "Follow-up correction and audit could not be persisted atomically.");
    }
    return Object.freeze({ ok: true, value: Object.freeze({ status: FOLLOW_UP_WRITE_STATUSES.RECORDED, activityId, resultIds: Object.freeze([resultId]), invoiceIds: Object.freeze([invoiceId.value]), warnings: Object.freeze([]) }) });
  };
}
