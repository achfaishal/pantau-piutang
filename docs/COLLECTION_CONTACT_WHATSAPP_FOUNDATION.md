# Collection Contact Master & WhatsApp Shortcut Foundation

Status:

```text
IMPLEMENTED OPERATIONAL FOUNDATION
WITH D1 RUNTIME CUTOVER CONDITION
```

## Boundary

CODEX-023 owns curated Pantau Piutang operational contact data and manual WhatsApp shortcut preparation. It does not source phone data from ERP, update financial truth, send a message, infer delivery, or record follow-up completion. Worker routes and UI remain unchanged.

The canonical contact key is exact `fckdcust`. Customer display name, normalized name, partial match, and ERP phone fields are never lookup or migration keys.

## Contact Versioning and Ownership

`collection_contact_versions` is used without schema or migration changes:

- zero active contact is valid;
- the existing partial unique index enforces at most one active row per internal customer record;
- the application resolves that record only through exact `ar_customers.fckdcust`;
- replacement deactivates the previous version, retains its facts and period, allocates the next customer-local version, and inserts a new active row;
- ERP prepare/activation does not read or mutate contact versions;
- no legacy name/fuzzy/first-phone migration is performed.

Explicit deactivation was not added because the canonical contract does not define a deactivation workflow. A customer can still have zero active contact before curation; shortcut preview then returns `CONTACT_MISSING`.

## Authorization and Audit

Contact replacement calls the centralized `CONTACT_EDIT` capability:

| Operation | `AR_ADMIN` | `AR_SUPERVISOR` |
|---|---:|---:|
| Edit/replace active contact | FORBIDDEN | ALLOWED |
| Read trusted preview/use shortcut | ALLOWED | ALLOWED |

Shortcut read/use requires a genuine authenticated internal context. It introduces no new business capability because the LOCKED flow explicitly permits authenticated AR users and the operation has no business mutation. Forged look-alike context fails as unauthenticated.

One local transaction covers old-version deactivation, new-version insert, and `COLLECTION_CONTACT_CHANGED`. Audit stores only version references; phone/PIC payload is excluded. Audit or insert failure rolls back the complete replacement and leaves the previous active contact unchanged.

## Phone Normalization Contract

One isolated boundary returns raw/display text, normalized target, validity, and unusable reason. Phone numbers remain strings.

Implemented deterministic rule:

- normalize Indonesian local mobile `08...` by removing its domestic trunk `0` and prefixing `62`;
- accept explicit international country digits with or without leading `+`;
- remove display-only spaces, parentheses, dots, and hyphens;
- require 8–15 digits total with a non-zero first country digit;
- store canonical display form `+<digits>`;
- produce WhatsApp target `<digits>` without `+`;
- never infer a non-Indonesian country from local-looking data.

Canonical examples:

```text
081234567890     → 6281234567890
+6281234567890   → 6281234567890
6281234567890    → 6281234567890
(+62) 812-3456-7890 → 6281234567890
```

An explicit non-Indonesian international value such as `+65...`, `65...`, `+1...`, or `1...` may pass the same syntactic international-digits contract. This does not establish that the country code, subscriber, ownership, or WhatsApp registration is real.

Missing and invalid numbers block only the shortcut. Customer and invoice monitoring remain visible and unchanged.

### RESOLVED / LOCKED — IF-023-001

Indonesia is the authoritative default country only for `08...` local mobile input. Canonical target is `62...`. The application does not guess any other country.

### RESOLVED / LOCKED — IF-023-002

Missing or invalid phone input returns `INVALID_PHONE` before entering the persistence transaction. It cannot create or replace an active contact and cannot append `COLLECTION_CONTACT_CHANGED`.

Normalization for new input and validation of persisted data remain separate operations inside the same module. This permits new Indonesian local input to be normalized forward-safely while preventing historical local/invalid stored text from being silently rewritten or reinterpreted during reads. Existing invalid data remains readable as `CONTACT_PHONE_INVALID` and shortcut-ineligible.

## Trusted Preview and Stale Context

Preview accepts only context expectations and selected invoice IDs. It rebuilds customer, ownership, outstanding, due date, Snapshot Date, active revision, and freshness from the trusted CODEX-019 active projection. Client-supplied money, name, customer ownership, dates, or freshness are not inputs.

Every selected invoice must be in current positive outstanding and all selections must share one exact `fckdcust`. One invoice supplies invoice-level context; multiple same-customer invoices supply customer-level context. Due Today and Not Yet Due invoices remain permitted because the canonical shortcut is not limited to the overdue follow-up queue.

The preview exposes:

- exact customer identity and trusted display name when present;
- contact version, PIC, canonical display phone, and masked phone;
- selected current invoices and ExactDecimal outstanding values;
- total selected ExactDecimal outstanding;
- Snapshot Date, active revision, and FRESH/STALE status;
- structured eligibility plus `CONTACT_MISSING` or `CONTACT_PHONE_INVALID`.

A mismatched expected snapshot/revision returns `STALE_WHATSAPP_CONTEXT`. STALE freshness is visible but is not a hard block because no such business rule is LOCKED. The final link call reruns the financial preview and requires the same active `contactVersionId`; a replacement after preview returns `STALE_CONTACT_CONTEXT`.

## Manual Click-to-Chat Adapter

The focused builder follows the official WhatsApp Click to Chat format documented by the [WhatsApp Help Center](https://faq.whatsapp.com/5913398998672934/):

```text
https://wa.me/<international digits>
https://wa.me/<international digits>?text=<URL-encoded explicit draft>
```

The builder accepts only an already validated digit target. Draft text is caller-provided or empty; no default customer-facing copy, AI generation, network request, background send, bot, delivery tracking, or payment inference is implemented.

## Hard Non-Effect Invariant

```text
preview generation
link generation
opening WhatsApp
≠ FOLLOW_UP_RECORDED
```

The service has no follow-up write or audit dependency. Tests prove link generation leaves `follow_up_activities`, `follow_up_invoice_results`, and `FOLLOW_UP_RECORDED` counts unchanged. Results continue to be recorded only through the separate CODEX-022 workflow.

Historical follow-up `contact_version_id`, phone context, and PIC context are not updated when the active contact changes.

## Verification Evidence

Disposable local tests cover:

- Indonesian `08...`, `+62...`, and canonical `62...` normalization;
- supported cosmetic formatting and explicit non-Indonesian international context;
- missing/malformed/extension rejection;
- invalid creation and replacement with zero mutation/audit;
- deterministic URL encoding;
- supervisor edit/admin denial and forged-context denial;
- zero/one active constraint and non-destructive replacement;
- contact/audit atomic commit and forced-audit rollback;
- current multi-invoice preview for both roles;
- cross-customer, stale snapshot/revision, and historical/zero-state rejection;
- missing/invalid contact blocked state;
- stale contact-version recheck;
- link-generation non-effect on follow-up state;
- preserved point-in-time follow-up contact context;
- synthetic ERP prepare/activate cycles leaving contact rows unchanged.

## Deferred and Runtime Condition

- explicit contact deactivation workflow;
- legacy contact mapping (fuzzy/name-based mapping remains forbidden);
- Worker/API/UI integration;
- `TF-008-001` and `TF-018-001` D1 runtime/transaction cutover evidence.

No new D1-specific finding was discovered. No remote D1, production database, messaging endpoint, or real customer contact was accessed.
