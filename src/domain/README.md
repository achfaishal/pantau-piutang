# Pure Domain Foundation

This directory contains deterministic business primitives and policies that can run in plain Node/Vitest. Domain code must not import UI, Worker, database, XLSX, network, or external-service modules.

Implemented boundaries:

- `shared/domain-result.ts`: structured success/failure representation with stable error categories and codes;
- `shared/date-only.ts`: canonical Gregorian `YYYY-MM-DD` values and calendar-only operations;
- `shared/exact-decimal.ts`: exact decimal values backed by `BigInt` plus scale;
- `shared/identifiers.ts`: textual `fckdcust` and `fcnoinv` identity without coercion or fuzzy matching;
- `authorization/policy.ts`: centralized, deny-by-default LOCKED AUTH-01 capability policy;
- `follow-up/operational-day.ts`: Monday–Saturday next-operational-day rule.
- `import/contracts.ts`: canonical normalized ERP row and candidate construction boundaries;
- `import/validation.ts`: pure all-or-nothing candidate validation for currently evaluable LOCKED import rules.
- `import/fingerprint.ts`: versioned, row-order-independent canonical business content plus an injected SHA-256 hashing port;
- `import/snapshot-classification.ts`: pure first/newer/idempotent/revised Snapshot Date classification.
- `reconciliation/`: pure, fail-closed comparison of an accepted normalized snapshot and an eligible candidate, producing the six LOCKED reconciliation finding types.

External boundaries:

- The implemented external `src/import/xlsx/` adapter converts evidenced raw `DD-Mon-YY`, Excel date cells, and controlled monetary cell values into canonical domain-constructor input.
- Transport/application adapters must convert raw numeric cells into strict decimal strings; domain code deliberately rejects JavaScript `number` input.
- Surrounding identifier whitespace is rejected, not silently trimmed. Case, punctuation, internal spaces, and leading zeroes are preserved.
- Authentication, snapshot version allocation/activation, and complete follow-up workflows remain outside the pure domain. XLSX parsing/normalization is implemented in an external adapter, reconciliation is implemented here, and the pure aging/read-model foundation is implemented under `src/aging/`; none is connected to runtime routes.
