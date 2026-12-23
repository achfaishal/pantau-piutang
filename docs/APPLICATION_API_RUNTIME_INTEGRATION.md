# Application API / Runtime Integration

Status: `IMPLEMENTED RUNTIME INTEGRATION FOUNDATION WITH D1 CUTOVER CONDITIONS`

Task: CODEX-024  
Business authority: [IMPLEMENTATION_HANDOFF_V1.md](IMPLEMENTATION_HANDOFF_V1.md)

## Runtime architecture

The authoritative server path is now:

```text
HTTP Request
→ application router and request-shape validation
→ opaque cookie-session authentication
→ existing application service and centralized capability policy
→ repository boundary
→ stable sanitized HTTP response
```

`server/worker.js` is a thin composition entry point. `src/server/application-api.ts` owns routing, transport validation, same-origin protection, envelopes, status mapping, correlation IDs, safe logging metadata, and exact serialization. `src/server/d1-runtime.ts` composes the existing authentication, import, aging, dashboard, follow-up, contact, and WhatsApp application services with their SQL repositories. It contains no route-specific financial, scheduling, phone, or authorization rule.

The build now bundles the Worker and its TypeScript application dependencies into `dist/server/index.js`; it no longer copies a disconnected standalone legacy Worker file.

## Protected route model

All business routes require the CODEX-009 opaque session cookie. Production uses `__Host-pantau-piutang-session` (`Secure`, `HttpOnly`, `SameSite=Lax`, `Path=/`). The raw cookie value is authenticated server-side against the persisted session/user; request bodies cannot supply actor, role, or capabilities.

`GET /api/health` is the only public API route. It exposes no database or customer information.

Application services remain authoritative for capability checks. In particular, contact replacement calls centralized `CONTACT_EDIT`, so `AR_ADMIN` is forbidden and `AR_SUPERVISOR` is allowed. Import preparation/confirmation and follow-up writes retain their existing centralized capability enforcement.

## CSRF and CORS

Cookie-authenticated mutation routes require an `Origin` header exactly equal to the configured canonical `APP_ORIGIN`. A missing or different origin is rejected before body parsing/application invocation. If `APP_ORIGIN` is absent or unsafe, mutation routes fail closed.

The private API emits no `Access-Control-Allow-Origin` header and never emits wildcard credential CORS. The intended policy is same-origin only.

## Trusted runtime business clock

`RuntimeBusinessClock` converts one trusted runtime instant into:

```text
businessDate: YYYY-MM-DD in configured IANA timezone
occurredAt: the same instant as canonical ISO timestamp
```

The D1 composition requires the `BUSINESS_TIMEZONE` environment binding. No repository value currently supplies an authoritative deployment timezone, so `TF-024-001` remains a deployment condition. Missing/invalid configuration fails closed with `503 RUNTIME_CONFIGURATION_ERROR`; there is no UTC, laptop, or browser fallback.

Queue, dashboard freshness, follow-up recording/correction, and WhatsApp preview/link derive current Business Date from this boundary. HTTP follow-up routes do not accept `businessDate`; they model live operational recording and reject unexpected fields, preventing unapproved historical backdating. Canonical persisted `business_date` remains separate from `activity_at`.

## Endpoints

| Method | Path | Authentication | Authoritative service |
|---|---|---|---|
| `GET` | `/api/health` | public, non-sensitive | runtime liveness |
| `GET` | `/api/session` | cookie | trusted authenticated role + centrally derived capability metadata |
| `POST` | `/api/imports/prepare` | cookie + `ERP_UPLOAD` | CODEX-017 prepare workflow |
| `POST` | `/api/imports/{attemptId}/confirm` | cookie + import/confirmation capabilities | CODEX-018 activation workflow |
| `GET` | `/api/monitoring/dashboard` | cookie | CODEX-020 dashboard service |
| `GET` | `/api/monitoring/customers/{customerId}` | cookie | CODEX-020 customer drill-down |
| `GET` | `/api/follow-ups/queue` | cookie | CODEX-021/021A queue service |
| `POST` | `/api/follow-ups` | cookie + `FOLLOW_UP_RECORD` | CODEX-022/022B record workflow |
| `POST` | `/api/follow-ups/{activityId}/corrections` | cookie + `FOLLOW_UP_CORRECT` | CODEX-022 correction workflow |
| `GET` | `/api/customers/{customerId}/collection-contact` | cookie | CODEX-023 contact repository |
| `PUT` | `/api/customers/{customerId}/collection-contact` | cookie + `CONTACT_EDIT` | CODEX-023/023A replacement service |
| `POST` | `/api/whatsapp/preview` | cookie | CODEX-023 trusted preview service |
| `POST` | `/api/whatsapp/link` | cookie | CODEX-023 stale-safe link service |

The old `/api/import`, `/api/invoices`, and `/api/admin/contacts` handlers are no longer reachable. No parallel legacy authoritative write path remains. CODEX-025 integrates the browser exclusively through the routes above; see [INTERNAL_UI_END_TO_END_FLOW.md](INTERNAL_UI_END_TO_END_FLOW.md).

## Import transport

Preparation accepts `multipart/form-data` with `.xlsx` `file`, `snapshotDate`, and optional declared export-range fields. The router validates only transport shape and passes workbook bytes to CODEX-017; it never interprets ERP rows. The default configurable technical memory guard is 10 MiB (`MAX_XLSX_BYTES` may supply another positive byte limit). This is a runtime safety limit, not a business row limit, and bytes are never silently truncated or stored as raw workbook data.

Confirmation accepts only `preparedSnapshotId`, `revisedSnapshotConfirmed`, and `exportRangeConfirmed`. Attempt identity comes from the path. Fingerprint, classification, rows, revision, actor, financial values, and capabilities are not accepted; CODEX-018 re-reads durable state.

## Follow-up, contact, and WhatsApp behavior

`RECENT_FOLLOW_UP_WARNING` is returned as `409` with structured warning details. No write occurs until the same request is repeated with `proceedAfterRecentWarning: true`. Correction appends through the existing immutable workflow.

Contact phone text is passed raw to CODEX-023A normalization. No route normalization exists. The final WhatsApp link call rechecks both active financial context and contact version. Preview/link routes have no follow-up repository dependency and create no follow-up activity/result/audit. They only return `https://wa.me/...`; there is no send, delivery tracking, or reply integration.

## Request and response contracts

JSON bodies are limited to 64 KiB and must be JSON objects. Each route uses an explicit allowlist; unexpected fields such as client role, actor, capability, money, fingerprint, or arbitrary Business Date are rejected rather than mass-assigned.

Success:

```json
{ "ok": true, "data": {}, "correlationId": "..." }
```

Failure:

```json
{ "ok": false, "error": { "code": "...", "message": "..." }, "correlationId": "..." }
```

Authenticated API responses use `Cache-Control: no-store`. Correlation IDs are accepted only through a bounded safe-character format or generated server-side. Logs contain only correlation ID, route, method, result code, status, and duration; request bodies, workbook bytes, financial rows, phones, notes, cookies, tokens, SQL, exceptions, and stacks are excluded.

## Status mapping

| HTTP | Meaning |
|---:|---|
| `200` | successful read/completed operation |
| `201` | prepared/recorded/replaced resource |
| `400` | malformed request or unexpected transport field |
| `401` | missing/invalid/expired/revoked session or inactive user |
| `403` | authenticated but forbidden, or mutation Origin rejected |
| `404` | route/application resource absent |
| `409` | confirmation required, stale state, replay/finalization conflict |
| `413` | configured technical body safety limit exceeded |
| `415` | unsupported media type |
| `422` | semantically invalid workbook/domain input |
| `500` | sanitized unexpected/integrity/persistence failure |
| `503` | required runtime origin/timezone configuration unavailable |

Integrity failures never become empty monitoring state. `NO_ACTIVE_SNAPSHOT` remains an explicit successful state distinct from active zero outstanding.

## Exact serialization

`ExactDecimal` instances are serialized through `toString()` and never through JavaScript floating point. `DateOnly` remains canonical `YYYY-MM-DD` text with no timezone conversion. Customer and invoice identifiers remain strings, preserving leading zeroes and punctuation.

## D1 cutover conditions

The D1 adapter structurally supports authenticated reads and composes every route with the v2 repositories. Its transaction callback intentionally throws for mutation repositories. This is fail-closed: current D1 APIs do not prove an equivalent no-gap callback transaction for CODEX-017/018/022/023 application-side reads, verification, mutation, and audit.

- `TF-008-001` remains open: local `workerd` crashes on the current Windows host.
- `TF-018-001` remains open: D1 activation/application transaction equivalence is unproven.
- `TF-024-001`: deployment must configure and verify an authoritative IANA `BUSINESS_TIMEZONE`.
- `TF-024-002`: deployment must configure canonical HTTPS `APP_ORIGIN`; mutation routes otherwise fail closed.

Disposable SQLite API tests prove the complete local path, including real XLSX parsing/candidate persistence, activation/audit, monitoring, queue, warning/proceed, correction, contact authorization/normalization, stale conflict, exact serialization, and side-effect-free WhatsApp link. This evidence does not claim D1 transaction safety.

## UI and production safety

CODEX-025 replaced the reachable prototype browser flow with a v2 API client and server-authoritative UI. The minimal authenticated `/api/session` read endpoint supplies safe role/capability metadata without exposing session secrets. No remote D1, production data, production migration, deployment, message send, commit, or push occurred in CODEX-024 or CODEX-025.
