# CODEX-027B — Healthy Isolated D1 Runtime Execution Proof

Status: `COMPLETED — HEALTHY D1 RUNTIME STILL UNAVAILABLE`

Date: 2026-10-02

This is a runtime-evidence report only. No production deployment, production/remote D1 access, resource creation, migration, or production-data access occurred.

## Outcome

CODEX-027B could not execute the actual D1 proof matrix because no healthy authorized D1-compatible runtime exists on the current host or in repository evidence. Compatibility-harness results from CODEX-027/027A remain useful engineering evidence but are not substituted for actual D1/workerd execution.

```text
healthy local Linux/WSL workerd: UNAVAILABLE
authorized Linux container: UNAVAILABLE
authorized CI Linux runner: UNAVAILABLE
authorized non-production D1 test resource: UNAVAILABLE

result: HEALTHY_ISOLATED_D1_RUNTIME_REQUIRED
```

## Runtime inventory

The required selection order was checked read-only:

1. `wsl.exe` exists, but `wsl --status` reports that Windows Subsystem for Linux is not installed. No distribution/runtime can execute workerd.
2. Docker, Podman, and nerdctl commands are absent.
3. No `.github` Linux workflow, local `act`, GitHub CLI, or active CI-runner environment is present. No workflow was created, pushed, or triggered.
4. `wrangler.test.jsonc` contains only the all-zero local placeholder database ID. It does not identify an authorized remote D1 test resource. `.openai/hosting.json` names a binding but does not establish that it is isolated/non-production or authorize access, so it was not contacted.

No software/runtime was installed and no Cloudflare resource was created.

## Windows workerd retest

The one permitted CODEX-027B retest used:

```text
OS: Microsoft Windows NT 10.0.26200.0
Node: v24.20.0
pnpm: 11.19.0
Wrangler: 4.34.0
workerd package: 1.20250902.0
command: pnpm test:d1:runtime
result: FAIL before migration/query execution
signature: structured exception 0xc0000005 (access violation)
```

No further Windows retry was attempted.

## Actual D1 evidence matrix

Because the runtime failed before execution and no alternative was available:

| Required evidence | Result |
|---|---|
| fresh migration `0000`–`0008` | NOT EXECUTED |
| table/FK/CHECK/trigger/index integrity | NOT EXECUTED |
| canonical 683-row chunked preparation | NOT EXECUTED |
| actual query/batch/bind footprint | NOT CAPTURED |
| middle-chunk failure | NOT EXECUTED |
| PREPARED finalization failure | NOT EXECUTED |
| activation success | NOT EXECUTED |
| stale CAS / concurrent activation | NOT EXECUTED |
| activation mid-batch/audit rollback | NOT EXECUTED |
| follow-up record/audit rollback | NOT EXECUTED |
| correction success/failure/race | NOT EXECUTED |
| contact replacement/failure/concurrency | NOT EXECUTED |
| same-day soft-warning confirmation | NOT EXECUTED |
| exact money/identifier/phone/date roundtrip | NOT EXECUTED |
| API semantic parity | NOT EXECUTED |
| actual `D1Result` metadata shape | NOT EXECUTED |
| Sessions/primary consistency behavior | NOT EXECUTED |

No adapter patch is justified without actual runtime evidence.

## Finding status

- `TF-008-001`: `OPEN — WINDOWS` — Windows workerd still crashes before D1 execution. No healthy alternative exists, so it remains project-blocking as well as environment-specific.
- `TF-018-001`: `OPEN` — actual activation/CAS/concurrency/mid-batch/audit rollback evidence was not obtained.
- `TF-026-001`: `OPEN / NARROWED` — production mutation implementations and compatibility proofs exist, but none executed on actual D1.
- `TF-027A-001`: `OPEN` — production Workers plan remains unestablished; no actual query footprint was captured and CODEX-027A's measured 137-query compatibility footprint remains the available estimate.

```text
Business OPEN: NONE
new IF-027B: NONE
```

## Required prerequisite

One of the following must be explicitly provided/authorized before rerunning this proof:

- a healthy local WSL/Linux workerd environment;
- an existing authorized Linux container/CI runner capable of executing the repository unchanged; or
- an explicitly identified isolated non-production D1 test resource with permission to apply disposable migrations and data.

The next execution must use the exact production repositories, batch executor, migrations, and guard SQL. Merely preparing a workflow or another mock does not resolve any finding.

## Local regression gates

```text
pnpm check: PASS
pnpm test: PASS — 30 files / 489 tests
pnpm test:db: PASS — 2 files / 23 tests
pnpm verify: PASS
pnpm build: PASS
pnpm test:bundle: PASS
pnpm test:d1:adapter: PASS — 2 files / 16 tests
pnpm test:d1:runtime: FAIL — Windows workerd 0xc0000005 before D1 execution
git diff --check: PASS (line-ending warnings only)
```

The passing compatibility lane remains explicitly distinct from the failing actual-runtime lane.

## Next task

Exactly one environment-remediation task is recommended and is not executed here:

```text
CODEX-027C — Healthy Isolated D1 Environment Provisioning / Authorization
```

Its scope is limited to making one approved Linux/workerd runner or explicitly isolated non-production D1 resource available. It must not perform production deployment or use production data.

## Repository safety

```text
Application source modified: NONE
Database schema/migration modified: NONE
Production deployment: NONE
Production D1 access: NONE
Remote D1 resource created: NONE
Production migration: NONE
Production data: NONE
Automatic WhatsApp: NONE
Commit: NONE
Push: NONE
```
