import { authenticateCookieSession, type SessionAuthenticator } from "../auth/request-authentication.js";
import type { AuthResult } from "../auth/auth-result.js";
import type { SessionCookiePolicy } from "../auth/session-config.js";
import type { AuthenticatedUser } from "../auth/types.js";
import { ExactDecimal } from "../domain/shared/exact-decimal.js";
import type { RuntimeBusinessClock } from "./runtime-clock.js";
import { buildTrustedSessionInfo } from "./session-info.js";

const JSON_BODY_LIMIT = 64 * 1024;
const DEFAULT_XLSX_BODY_LIMIT = 10 * 1024 * 1024;
const CORRELATION_PATTERN = /^[A-Za-z0-9._-]{1,100}$/;

type ApplicationResult = Readonly<{
  ok: boolean;
  value?: unknown;
  error?: Readonly<{ code: string; message: string; [key: string]: unknown }>;
}>;

export type ApplicationApiServices = Readonly<{
  authenticator: SessionAuthenticator;
  prepareImport(input: Readonly<Record<string, unknown>>): Promise<ApplicationResult>;
  confirmImport(input: Readonly<Record<string, unknown>>): Promise<ApplicationResult>;
  getDashboard(input: Readonly<Record<string, unknown>>): Promise<ApplicationResult>;
  getCustomerInvoices(input: Readonly<Record<string, unknown>>): Promise<ApplicationResult>;
  getFollowUpQueue(input: Readonly<Record<string, unknown>>): Promise<ApplicationResult>;
  recordFollowUp(input: Readonly<Record<string, unknown>>): Promise<ApplicationResult>;
  correctFollowUp(input: Readonly<Record<string, unknown>>): Promise<ApplicationResult>;
  getActiveContact(customerId: string): Promise<unknown>;
  replaceContact(input: Readonly<Record<string, unknown>>): Promise<ApplicationResult>;
  createWhatsAppPreview(input: Readonly<Record<string, unknown>>): Promise<ApplicationResult>;
  createWhatsAppLink(input: Readonly<Record<string, unknown>>): Promise<ApplicationResult>;
}>;

export type ApplicationApiOptions = Readonly<{
  services: ApplicationApiServices;
  clock: RuntimeBusinessClock;
  cookiePolicy: SessionCookiePolicy;
  appOrigin: string | null;
  maxXlsxBytes?: number;
  idGenerator?: () => string;
  assetFetch?: (request: Request) => Promise<Response>;
  logger?: Pick<Console, "info" | "error">;
}>;

type JsonObject = Record<string, unknown>;
const CONFLICT_CODES = new Set(["RECENT_FOLLOW_UP_WARNING", "REVISED_CONFIRMATION_REQUIRED",
  "EXPORT_RANGE_CONFIRMATION_REQUIRED", "STALE_IMPORT_BASELINE", "ACTIVATION_CONFLICT",
  "PREPARED_IMPORT_ALREADY_FINALIZED", "STALE_FINANCIAL_CONTEXT", "STALE_WHATSAPP_CONTEXT",
  "STALE_CONTACT_CONTEXT"]);
const NOT_FOUND_CODES = new Set(["PREPARED_IMPORT_NOT_FOUND", "CUSTOMER_NOT_FOUND"]);
const INVALID_CODES = new Set(["XLSX_INGESTION_FAILED", "IMPORT_VALIDATION_REJECTED", "INVALID_INPUT",
  "INVALID_RESULT", "INVALID_PHONE", "INVALID_SELECTION", "INVOICE_NOT_CURRENT",
  "CROSS_CUSTOMER_SELECTION", "CONTACT_MISSING", "CONTACT_PHONE_INVALID",
  "INVALID_CURRENT_BUSINESS_DATE", "INVALID_CUSTOMER_ID"]);
const INTEGRITY_CODES = new Set(["ACTIVE_SNAPSHOT_INTEGRITY_ERROR", "ACTIVE_SNAPSHOT_NOT_FOUND",
  "ACTIVE_SNAPSHOT_NOT_ACCEPTED", "ACTIVE_SNAPSHOT_DATA_INVALID", "PREPARED_CONTENT_FINGERPRINT_MISMATCH",
  "OPERATIONAL_INTEGRITY_ERROR", "FOLLOW_UP_OPERATIONAL_INTEGRITY_ERROR"]);

function response(status: number, body: unknown, correlationId: string): Response {
  return new Response(JSON.stringify(body, (_key, value) => {
    if (value instanceof ExactDecimal) return value.toString();
    if (typeof value === "bigint") return value.toString();
    return value;
  }), { status, headers: {
    "content-type": "application/json; charset=utf-8", "cache-control": "no-store",
    "x-correlation-id": correlationId,
  } });
}

function success(data: unknown, correlationId: string, status = 200): Response {
  return response(status, { ok: true, data, correlationId }, correlationId);
}

function errorResponse(status: number, code: string, message: string, correlationId: string, details?: unknown): Response {
  return response(status, { ok: false, error: { code, message, ...(details === undefined ? {} : { details }) },
    correlationId }, correlationId);
}

function statusFor(code: string): number {
  if (code === "UNAUTHENTICATED" || code.startsWith("AUTH_")) return 401;
  if (code === "FORBIDDEN") return 403;
  if (NOT_FOUND_CODES.has(code)) return 404;
  if (CONFLICT_CODES.has(code)) return 409;
  if (INVALID_CODES.has(code)) return 422;
  return 500;
}

function domainResponse(result: ApplicationResult, correlationId: string, successStatus = 200): Response {
  if (result.ok) return success(result.value, correlationId, successStatus);
  const code = result.error?.code ?? "INTERNAL_ERROR";
  const status = statusFor(code);
  const message = status === 500 || INTEGRITY_CODES.has(code)
    ? "The request could not be completed safely."
    : result.error?.message ?? "The request could not be completed.";
  const details = status === 500 ? undefined : Object.fromEntries(
    Object.entries(result.error ?? {}).filter(([key]) => key !== "code" && key !== "message"),
  );
  return errorResponse(status, code, message, correlationId,
    details && Object.keys(details).length > 0 ? details : undefined);
}

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function exactFields(body: JsonObject, allowed: readonly string[]): boolean {
  const set = new Set(allowed);
  return Object.keys(body).every((key) => set.has(key));
}

async function readJson(request: Request, correlationId: string): Promise<JsonObject | Response> {
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    return errorResponse(415, "UNSUPPORTED_MEDIA_TYPE", "Content-Type must be application/json.", correlationId);
  }
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (Number.isFinite(declared) && declared > JSON_BODY_LIMIT) {
    return errorResponse(413, "REQUEST_BODY_TOO_LARGE", "The JSON request body is too large.", correlationId);
  }
  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > JSON_BODY_LIMIT) {
    return errorResponse(413, "REQUEST_BODY_TOO_LARGE", "The JSON request body is too large.", correlationId);
  }
  try {
    const value: unknown = JSON.parse(text);
    return isObject(value) ? value : errorResponse(400, "INVALID_JSON_BODY", "A JSON object is required.", correlationId);
  } catch {
    return errorResponse(400, "INVALID_JSON_BODY", "The JSON request body is malformed.", correlationId);
  }
}

function pathValue(value: string): string | null {
  try {
    const decoded = decodeURIComponent(value);
    return decoded.length > 0 && decoded.length <= 255 && decoded === decoded.trim() ? decoded : null;
  } catch { return null; }
}

export function createApplicationApi(options: ApplicationApiOptions) {
  const maxXlsxBytes = options.maxXlsxBytes ?? DEFAULT_XLSX_BODY_LIMIT;
  const createId = options.idGenerator ?? (() => globalThis.crypto.randomUUID());
  const logger = options.logger ?? console;

  async function fetch(request: Request): Promise<Response> {
    const startedAt = Date.now();
    const suppliedCorrelation = request.headers.get("x-correlation-id");
    const correlationId = suppliedCorrelation && CORRELATION_PATTERN.test(suppliedCorrelation) ? suppliedCorrelation : createId();
    const url = new URL(request.url);
    let resultCode = "OK";
    let resultStatus = 200;
    try {
      if (url.pathname === "/api/health" && request.method === "GET") {
        return success({ status: "ok", readiness: "configured" }, correlationId);
      }
      if (!url.pathname.startsWith("/api/")) {
        return options.assetFetch ? options.assetFetch(request) : new Response("Not found", { status: 404 });
      }
      const authentication = await authenticateCookieSession(request.headers.get("cookie"), options.cookiePolicy,
        options.services.authenticator);
      if (!authentication.ok) {
        resultCode = authentication.error.code; resultStatus = 401;
        return errorResponse(401, authentication.error.code, "Authentication is required.", correlationId);
      }
      if (!["GET", "HEAD", "OPTIONS"].includes(request.method)) {
        if (options.appOrigin === null) {
          resultCode = "RUNTIME_ORIGIN_NOT_CONFIGURED"; resultStatus = 503;
          return errorResponse(503, resultCode, "Mutation routes are unavailable until the application origin is configured.", correlationId);
        }
        const origin = request.headers.get("origin");
        if (origin === null || origin !== options.appOrigin) {
          resultCode = "ORIGIN_NOT_ALLOWED"; resultStatus = 403;
          return errorResponse(403, resultCode, "The mutation request origin is not allowed.", correlationId);
        }
      }
      const auth = authentication as AuthResult<AuthenticatedUser>;
      const currentTime = () => options.clock.read();
      let outgoing: Response;
      if (url.pathname === "/api/session" && request.method === "GET") {
        outgoing = success(buildTrustedSessionInfo(authentication.value), correlationId);
      } else if (url.pathname === "/api/imports/prepare" && request.method === "POST") {
        const declared = Number(request.headers.get("content-length") ?? 0);
        if (Number.isFinite(declared) && declared > maxXlsxBytes + JSON_BODY_LIMIT) {
          outgoing = errorResponse(413, "WORKBOOK_TOO_LARGE", "The workbook exceeds the configured runtime safety limit.", correlationId);
        } else if (!request.headers.get("content-type")?.toLowerCase().startsWith("multipart/form-data")) {
          outgoing = errorResponse(415, "UNSUPPORTED_MEDIA_TYPE", "Content-Type must be multipart/form-data.", correlationId);
        } else {
          const form = await request.formData();
          const allowed = new Set(["file", "snapshotDate", "declaredExportRangeStart", "declaredExportRangeEnd", "declaredExportRangeVerified"]);
          if ([...form.keys()].some((key) => !allowed.has(key))) {
            outgoing = errorResponse(400, "UNEXPECTED_REQUEST_FIELD", "The multipart request contains an unexpected field.", correlationId);
          } else {
            const file = form.get("file"); const snapshotDate = form.get("snapshotDate");
            if (!(file instanceof File) || typeof snapshotDate !== "string" || !file.name.toLowerCase().endsWith(".xlsx")) {
              outgoing = errorResponse(400, "INVALID_IMPORT_REQUEST", "An .xlsx file and Snapshot Date are required.", correlationId);
            } else if (file.size > maxXlsxBytes) {
              outgoing = errorResponse(413, "WORKBOOK_TOO_LARGE", "The workbook exceeds the configured runtime safety limit.", correlationId);
            } else {
              const start = form.get("declaredExportRangeStart"); const end = form.get("declaredExportRangeEnd");
              const verified = form.get("declaredExportRangeVerified");
              outgoing = domainResponse(await options.services.prepareImport({ authentication: auth, filename: file.name,
                workbookBytes: await file.arrayBuffer(), snapshotDate,
                ...(start === null && end === null && verified === null ? {} : { declaredExportRange: {
                  startDate: start, endDate: end, verified: verified === "true" } }), correlationId }), correlationId, 201);
            }
          }
        }
      } else {
        const confirm = /^\/api\/imports\/([^/]+)\/confirm$/.exec(url.pathname);
        const customer = /^\/api\/monitoring\/customers\/([^/]+)$/.exec(url.pathname);
        const correction = /^\/api\/follow-ups\/([^/]+)\/corrections$/.exec(url.pathname);
        const contact = /^\/api\/customers\/([^/]+)\/collection-contact$/.exec(url.pathname);
        if (confirm && request.method === "POST") {
          const body = await readJson(request, correlationId);
          if (body instanceof Response) outgoing = body;
          else if (!exactFields(body, ["preparedSnapshotId", "revisedSnapshotConfirmed", "exportRangeConfirmed"]) ||
            typeof body.preparedSnapshotId !== "string" || typeof body.revisedSnapshotConfirmed !== "boolean" || typeof body.exportRangeConfirmed !== "boolean") {
            outgoing = errorResponse(400, "INVALID_CONFIRMATION_REQUEST", "Prepared snapshot and explicit confirmation booleans are required.", correlationId);
          } else outgoing = domainResponse(await options.services.confirmImport({ authentication: auth,
            importAttemptId: pathValue(confirm[1]!) ?? "", preparedSnapshotId: body.preparedSnapshotId,
            revisedSnapshotConfirmed: body.revisedSnapshotConfirmed, exportRangeConfirmed: body.exportRangeConfirmed,
            correlationId }), correlationId);
        } else if (url.pathname === "/api/monitoring/dashboard" && request.method === "GET") {
          outgoing = domainResponse(await options.services.getDashboard({ currentBusinessDate: currentTime().businessDate }), correlationId);
        } else if (customer && request.method === "GET") {
          const customerId = pathValue(customer[1]!);
          outgoing = customerId === null ? errorResponse(400, "INVALID_CUSTOMER_ID", "Customer ID is invalid.", correlationId)
            : domainResponse(await options.services.getCustomerInvoices({ currentBusinessDate: currentTime().businessDate,
              customerId, overdueOnly: url.searchParams.get("overdueOnly") === "true" }), correlationId);
        } else if (url.pathname === "/api/follow-ups/queue" && request.method === "GET") {
          outgoing = domainResponse(await options.services.getFollowUpQueue({ currentBusinessDate: currentTime().businessDate }), correlationId);
        } else if (url.pathname === "/api/follow-ups" && request.method === "POST") {
          const body = await readJson(request, correlationId);
          if (body instanceof Response) outgoing = body;
          else if (!exactFields(body, ["selectedInvoiceIds", "defaultResult", "perInvoiceOverrides", "proceedAfterRecentWarning"]) || !Array.isArray(body.selectedInvoiceIds)) {
            outgoing = errorResponse(400, "INVALID_FOLLOW_UP_REQUEST", "The follow-up request shape is invalid.", correlationId);
          } else {
            const time = currentTime();
            const result = await options.services.recordFollowUp({ authentication: auth, invoiceIds: body.selectedInvoiceIds,
              businessDate: time.businessDate, occurredAt: time.occurredAt, defaultResult: body.defaultResult,
              perInvoiceResults: body.perInvoiceOverrides, proceedAfterRecentWarning: body.proceedAfterRecentWarning, correlationId });
            outgoing = result.ok && isObject(result.value) && result.value.status === "RECENT_FOLLOW_UP_WARNING"
              ? errorResponse(409, "RECENT_FOLLOW_UP_WARNING", "Confirmation is required before recording another same-date follow-up.", correlationId, result.value)
              : domainResponse(result, correlationId, 201);
          }
        } else if (correction && request.method === "POST") {
          const body = await readJson(request, correlationId);
          if (body instanceof Response) outgoing = body;
          else if (!exactFields(body, ["invoiceId", "reason", "correctedResult"]) || !isObject(body.correctedResult)) {
            outgoing = errorResponse(400, "INVALID_CORRECTION_REQUEST", "The correction request shape is invalid.", correlationId);
          } else {
            const time = currentTime();
            outgoing = domainResponse(await options.services.correctFollowUp({ authentication: auth,
              targetActivityId: pathValue(correction[1]!) ?? "", invoiceId: body.invoiceId, businessDate: time.businessDate,
              occurredAt: time.occurredAt, reason: body.reason, correctedResult: body.correctedResult, correlationId }), correlationId, 201);
          }
        } else if (contact && request.method === "GET") {
          const customerId = pathValue(contact[1]!);
          if (customerId === null) outgoing = errorResponse(400, "INVALID_CUSTOMER_ID", "Customer ID is invalid.", correlationId);
          else {
            const activeContact = await options.services.getActiveContact(customerId);
            outgoing = success(activeContact === null ? { status: "CONTACT_MISSING", contact: null }
              : { status: "CONTACT_FOUND", contact: activeContact }, correlationId);
          }
        } else if (contact && request.method === "PUT") {
          const body = await readJson(request, correlationId);
          if (body instanceof Response) outgoing = body;
          else if (!exactFields(body, ["phone", "picName", "changeReason"])) {
            outgoing = errorResponse(400, "INVALID_CONTACT_REQUEST", "The contact request contains unexpected fields.", correlationId);
          } else outgoing = domainResponse(await options.services.replaceContact({ authentication: auth,
            customerId: pathValue(contact[1]!) ?? "", rawPhone: body.phone, picName: body.picName,
            changeReason: body.changeReason, correlationId }), correlationId, 201);
        } else if ((url.pathname === "/api/whatsapp/preview" || url.pathname === "/api/whatsapp/link") && request.method === "POST") {
          const body = await readJson(request, correlationId); const link = url.pathname.endsWith("/link");
          const fields = link ? ["selectedInvoiceIds", "expectedSnapshotId", "expectedActiveRevision", "expectedContactVersionId", "draft"]
            : ["selectedInvoiceIds", "expectedSnapshotId", "expectedActiveRevision"];
          if (body instanceof Response) outgoing = body;
          else if (!exactFields(body, fields) || !Array.isArray(body.selectedInvoiceIds)) {
            outgoing = errorResponse(400, "INVALID_WHATSAPP_REQUEST", "The WhatsApp shortcut request shape is invalid.", correlationId);
          } else {
            const input = { authentication: auth, currentBusinessDate: currentTime().businessDate,
              selectedInvoiceIds: body.selectedInvoiceIds, expectedSnapshotId: body.expectedSnapshotId,
              expectedActiveRevision: body.expectedActiveRevision,
              ...(link ? { expectedContactVersionId: body.expectedContactVersionId, draft: body.draft } : {}), correlationId };
            outgoing = domainResponse(await (link ? options.services.createWhatsAppLink(input)
              : options.services.createWhatsAppPreview(input)), correlationId);
          }
        } else outgoing = errorResponse(404, "ROUTE_NOT_FOUND", "API route not found.", correlationId);
      }
      resultStatus = outgoing.status; resultCode = outgoing.status < 400 ? "OK" : "EXPECTED_ERROR";
      return outgoing;
    } catch {
      resultCode = "INTERNAL_ERROR"; resultStatus = 500;
      logger.error(JSON.stringify({ correlationId, route: url.pathname, resultCode, status: 500 }));
      return errorResponse(500, "INTERNAL_ERROR", "An unexpected server error occurred.", correlationId);
    } finally {
      logger.info(JSON.stringify({ correlationId, route: url.pathname, method: request.method,
        resultCode, status: resultStatus, durationMs: Date.now() - startedAt }));
    }
  }
  return Object.freeze({ fetch });
}
