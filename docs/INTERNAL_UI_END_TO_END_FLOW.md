# Internal UI End-to-End Flow

Status: `COMPLETED — INTERNAL UI INTEGRATED; PRODUCTION CUTOVER CONDITIONS REMAIN`

Task: CODEX-025  
Business authority: [IMPLEMENTATION_HANDOFF_V1.md](IMPLEMENTATION_HANDOFF_V1.md)  
Runtime contract: [APPLICATION_API_RUNTIME_INTEGRATION.md](APPLICATION_API_RUNTIME_INTEGRATION.md)

## Authoritative browser boundary

The internal vanilla-JavaScript UI now uses only the CODEX-024 application API. The browser renders trusted response data and collects explicit user input; it does not parse ERP rows, calculate aging/current dates, derive follow-up schedules, normalize phones, calculate financial totals, classify imports, or generate WhatsApp targets.

All financial amounts cross the API as canonical decimal strings and are grouped for Indonesian display with string operations only. Date-only values remain `YYYY-MM-DD` strings and are formatted without constructing a JavaScript `Date`. No business state is stored in `localStorage`, `sessionStorage`, or IndexedDB.

The reachable frontend path is:

```text
index.html
→ public/app.js
→ public/js/api-client.js
→ authenticated /api/* routes
→ existing application/domain services
```

The former browser JSZip parser, sample-data fallback, browser-current-date aging, direct `wa.me` builder, and legacy `/api/import`, `/api/invoices`, and `/api/admin/contacts` calls are not loaded or reachable. The old static vendor/sample artifacts remain inert and are not referenced by the application entry point.

## Session and authorization UX

`GET /api/session` returns the trusted authenticated user role and centrally derived capability names. It never returns the cookie/session token or provider credential. This endpoint is the minimal resolution of `TF-025-001`.

The UI models:

- unauthenticated: application content is hidden and the organizational identity-provider boundary is explained;
- authenticated: role, navigation, server data, and permitted controls are displayed;
- session expired: any `401` hides authenticated content and requires an explicit session check after signing in again.

No fake login, hardcoded user, password system, or client-supplied role exists. UI capability checks improve usability only; server authorization remains mandatory. Collection Contact editing is shown only when trusted metadata contains `CONTACT_EDIT`, while direct unauthorized API mutation still returns `403`.

## Import flow

```text
select .xlsx + explicit Snapshot Date
→ POST multipart /api/imports/prepare
→ server parse/normalize/validate/fingerprint/reconcile/persist
→ browser preview
→ explicit required acknowledgements
→ POST /api/imports/{attemptId}/confirm
→ atomic activation service
→ reload dashboard and queues from server
```

UI states include `IDLE`, `UPLOADING`, `VALIDATING`, `PREPARED`, `CONFIRMATION_REQUIRED`, `ACTIVATING`, `ACCEPTED`, `NO_OP`, `REJECTED`, and `ERROR`.

- `IDEMPOTENT_NO_OP` is shown as no change and is not activated again.
- Revised same-date content requires its explicit acknowledgement before the confirmation control is enabled.
- Required export-range confirmation displays the locked `01 May 2025 → Snapshot Date` expectation and requires an explicit acknowledgement.
- A rejected workbook shows sanitized structured issues and explicitly states that active financial data was not changed. It does not refresh or replace the current dashboard.
- A successful activation reloads dashboard and follow-up projections exclusively from the new active snapshot response path.

## Dashboard and customer monitoring

The dashboard renders only CODEX-020 output:

- explicit `NO_ACTIVE_SNAPSHOT` state;
- Snapshot Date, version, active revision, and `FRESH`/`STALE` context;
- exact total/not-yet-due/due-today/overdue amounts and locked aging buckets;
- server-provided customer priority order;
- current customer invoice drill-down.

The browser performs no regrouping, reprioritization, aging, or financial aggregation. A stale label explains that financial aging remains tied to Snapshot Date.

## Follow-up and verification queues

Customer Follow-Up Queue and Needs Verification Queue are separate visible worklists. Future/not-currently-due items remain in a separate expandable area. Each item renders server-provided due/verification state, relevant date, latest effective outcome, current outstanding, and operational labels including:

- `Janji Bayar Hari Ini`;
- `PTP Date Passed — Outstanding Remains`;
- late follow-up;
- verification due/late.

The UI never derives the next operational date. It supports all six canonical outcomes, one customer with multiple selected invoices, a default outcome, and per-invoice overrides. Outcome-specific dates and flags are sent as user input; the server validates and derives authoritative scheduling.

For `RECENT_FOLLOW_UP_WARNING`, the modal displays exact affected invoices, Business Date, and prior effective outcome. The first request writes nothing. Only the explicit continue action repeats the request with `proceedAfterRecentWarning: true`.

## Correction and history boundary

After recording, the UI exposes append-only correction for the just-created activity and clearly states that the correction creates a new historical record. It requires an invoice, correction reason, corrected outcome, and applicable fields. The original activity is not edited.

`TF-025-002` remains open: CODEX-024 exposes the current effective queue but no bounded activity-history/timeline endpoint for selecting older correction targets after page refresh. The UI therefore does not fabricate history from queue data. Full history/timeline and correction entry from older records require a future authorized read-model/API task.

## Contact and manual WhatsApp flow

Customer detail reads the active Collection Contact by exact customer ID. A supervisor can submit raw PIC/phone/reason; normalization and valid-active-contact enforcement remain server-side. An admin can read but cannot see the edit control, and the server independently denies direct edits.

```text
select current invoices
→ trusted /api/whatsapp/preview
→ inspect customer/PIC/contact/current balances/snapshot freshness
→ optional manual draft
→ /api/whatsapp/link revalidates snapshot revision and contact version
→ browser opens the returned link
→ user returns and separately records the actual result
```

Preview/link calls never record a follow-up, mark an invoice complete, verify payment, or send a message automatically. Stale financial/contact context clears the preview and requires a reload.

## Errors and stale state

The client distinguishes:

| HTTP | UI behavior |
|---:|---|
| `401` | transition to session-expired/auth-required state; no automatic retry loop |
| `403` | explain missing permission; contact edit has a specific message |
| `409` | explicit recent-warning flow or stale/conflict reload guidance |
| `413` | explain runtime request/file safety limit |
| `415` | explain unsupported request/file format |
| `422` | show safe domain/validation message and structured import issues where available |
| `500` | generic safe server failure |
| `503` | explain incomplete/unsafe runtime configuration |

Safe correlation IDs are shown with errors for support tracing. Raw stacks, SQL, credentials, cookies, workbook rows, and internal exception details are not rendered.

## Verification evidence

The local suite covers exact string money/date formatting, all six follow-up form outcomes, per-invoice overrides, no browser schedule derivation, session expiry callback, conflict detail propagation, multipart workbook pass-through, and a source guard against reachable legacy parsing/storage/endpoints. Existing integration suites cover synthetic prepare/activate/dashboard, invalid import preservation, no-op/revised confirmation services, warning/no-write/proceed, PTP/claimed-paid queue semantics, append-only correction, role enforcement, WhatsApp zero-side-effect behavior, and stale snapshot/contact guards.

Verified commands:

```text
pnpm check
pnpm test
pnpm test:db
pnpm verify
pnpm build
git diff --check
```

## Remaining production conditions

- `TF-008-001`: local Wrangler/workerd D1 execution still crashes on this Windows host.
- `TF-015-001`: specialized ERP workbook variants remain intentionally rejected for missing canonical required headers.
- `TF-018-001`: D1 mutation transaction equivalence remains unproven; D1 writes fail closed.
- `TF-024-001`: authoritative production `BUSINESS_TIMEZONE` must be configured and verified.
- `TF-024-002`: canonical HTTPS `APP_ORIGIN` must be configured and verified.
- `TF-025-002`: a bounded durable follow-up history endpoint is required for older correction navigation.

No production D1, identity provider, migration, deployment, WhatsApp send, commit, or push occurred.
