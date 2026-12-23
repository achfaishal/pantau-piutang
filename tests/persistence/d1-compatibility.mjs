import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

import { LEGACY_TABLES, V2_TABLES } from "./migration-test-utils.js";

const persistenceDirectory = mkdtempSync(join(tmpdir(), "pantau-piutang-d1-local-"));
const wranglerEntry = resolve("node_modules/wrangler/bin/wrangler.js");
const configPath = resolve("wrangler.test.jsonc");

function runWrangler(arguments_, { expectFailure = false, json = false } = {}) {
  const result = spawnSync(process.execPath, [wranglerEntry, ...arguments_], {
    cwd: process.cwd(),
    encoding: "utf8",
    env: {
      ...process.env,
      CI: "true",
      WRANGLER_LOG_PATH: join(persistenceDirectory, "wrangler.log"),
      WRANGLER_WRITE_LOGS: "false",
    },
  });

  if (expectFailure) {
    assert.notEqual(result.status, 0, `Expected local D1 command to fail:\n${result.stdout}\n${result.stderr}`);
    return null;
  }

  assert.equal(result.status, 0, `Local D1 command failed:\n${result.stdout}\n${result.stderr}`);
  if (!json) return result.stdout;
  return JSON.parse(result.stdout);
}

const localDatabaseArguments = [
  "DB",
  "--config",
  configPath,
  "--local",
  "--persist-to",
  persistenceDirectory,
];

function execute(sql, options = {}) {
  return runWrangler(
    ["d1", "execute", ...localDatabaseArguments, "--command", sql, "--json"],
    { ...options, json: !options.expectFailure },
  );
}

function firstResult(payload) {
  assert.ok(Array.isArray(payload) && payload.length > 0, "Expected a D1 result array");
  return payload[0];
}

try {
  runWrangler(["d1", "migrations", "apply", ...localDatabaseArguments]);

  const tablePayload = execute(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
  );
  const tableNames = firstResult(tablePayload).results.map((row) => row.name);
  for (const table of [...LEGACY_TABLES, ...V2_TABLES]) assert.ok(tableNames.includes(table), `Missing table ${table}`);

  execute(`
    INSERT INTO users (id, display_name, role, is_active)
      VALUES ('user-d1', 'Synthetic User', 'AR_SUPERVISOR', 1);
    INSERT INTO ar_customers (id, fckdcust, display_name, is_active)
      VALUES ('customer-d1', '0007', 'Synthetic Customer', 1);
    INSERT INTO import_attempts (id, snapshot_date, uploaded_by_user_id, status, source_file_name)
      VALUES ('attempt-a', '2026-09-17', 'user-d1', 'ACCEPTED', 'synthetic-a.xlsx');
    INSERT INTO erp_snapshots
      (id, import_attempt_id, snapshot_date, version, status, content_fingerprint,
       created_by_user_id, accepted_at, activated_at)
      VALUES ('snapshot-a', 'attempt-a', '2026-09-17', 1, 'ACCEPTED', 'fingerprint-a',
              'user-d1', '2026-09-17T01:00:00.000Z', '2026-09-17T01:00:00.000Z');
    INSERT INTO import_attempts (id, snapshot_date, uploaded_by_user_id, status, source_file_name)
      VALUES ('attempt-b', '2026-09-18', 'user-d1', 'ACCEPTED', 'synthetic-b.xlsx');
    INSERT INTO erp_snapshots
      (id, import_attempt_id, snapshot_date, version, status, content_fingerprint,
       predecessor_snapshot_id, created_by_user_id, accepted_at, activated_at)
      VALUES ('snapshot-b', 'attempt-b', '2026-09-18', 1, 'ACCEPTED', 'fingerprint-b',
              'snapshot-a', 'user-d1', '2026-09-18T01:00:00.000Z', '2026-09-18T01:00:00.000Z');
    INSERT INTO import_attempts (id, snapshot_date, uploaded_by_user_id, status, source_file_name)
      VALUES ('attempt-c', '2026-09-19', 'user-d1', 'PREPARED', 'synthetic-c.xlsx');
    INSERT INTO erp_snapshots
      (id, import_attempt_id, snapshot_date, version, status, content_fingerprint, created_by_user_id)
      VALUES ('snapshot-c', 'attempt-c', '2026-09-19', 1, 'PREPARED', 'fingerprint-c', 'user-d1');
    INSERT INTO invoice_identities (id, fcnoinv, fckdcust)
      VALUES ('invoice-d1', '00/INV-001', '0007');
    INSERT INTO snapshot_invoices
      (id, snapshot_id, invoice_identity_id, fcnoinv, fckdcust, fdtgl, fdjt,
       fnthrg, fnongkir, fnpisau, fndp, fntbyr, fnsaldo, source_row)
      VALUES ('snapshot-invoice-d1', 'snapshot-c', 'invoice-d1', '00/INV-001', '0007',
              '2026-09-01', '2026-09-30', '1234567890.12', '0.1', '0.01', '0', '-1',
              '1234567889.23', 1);
    INSERT INTO collection_contact_versions
      (id, customer_id, version, phone_e164, is_active)
      VALUES ('contact-d1-v1', 'customer-d1', 1, '6280000000001', 1);
    INSERT INTO active_snapshot_state
      (state_key, active_snapshot_id, revision, updated_by_user_id)
      VALUES ('PRIMARY', 'snapshot-a', 1, 'user-d1');
  `);

  const exactPayload = execute(`
    SELECT c.fckdcust, i.fcnoinv, s.fnthrg, s.fnongkir, s.fnpisau, s.fndp, s.fntbyr,
           s.fnsaldo, typeof(s.fnsaldo) AS storage_type
    FROM snapshot_invoices s
    JOIN invoice_identities i ON i.id = s.invoice_identity_id
    JOIN ar_customers c ON c.fckdcust = s.fckdcust
  `);
  assert.deepEqual(firstResult(exactPayload).results[0], {
    fckdcust: "0007",
    fcnoinv: "00/INV-001",
    fnthrg: "1234567890.12",
    fnongkir: "0.1",
    fnpisau: "0.01",
    fndp: "0",
    fntbyr: "-1",
    fnsaldo: "1234567889.23",
    storage_type: "text",
  });

  execute(
    "INSERT INTO collection_contact_versions (id, customer_id, version, phone_e164, is_active) VALUES ('contact-d1-conflict', 'customer-d1', 2, '6280000000002', 1)",
    { expectFailure: true },
  );
  execute(
    "INSERT INTO collection_contact_versions (id, customer_id, version, phone_e164, is_active, valid_to) VALUES ('contact-d1-history', 'customer-d1', 2, '6280000000002', 0, '2026-09-18T00:00:00.000Z')",
  );

  const winnerPayload = execute(`
    UPDATE active_snapshot_state
    SET active_snapshot_id = 'snapshot-b', revision = revision + 1
    WHERE state_key = 'PRIMARY' AND active_snapshot_id = 'snapshot-a' AND revision = 1
  `);
  const stalePayload = execute(`
    UPDATE active_snapshot_state
    SET active_snapshot_id = 'snapshot-a', revision = revision + 1
    WHERE state_key = 'PRIMARY' AND active_snapshot_id = 'snapshot-a' AND revision = 1
  `);
  assert.equal(firstResult(winnerPayload).meta.changes, 1);
  assert.equal(firstResult(stalePayload).meta.changes, 0);

  execute(`
    INSERT INTO import_attempts (id, snapshot_date, uploaded_by_user_id, status, source_file_name)
      VALUES ('attempt-duplicate', '2026-09-18', 'user-d1', 'PREPARED', 'duplicate.xlsx')
  `);
  execute(
    "INSERT INTO erp_snapshots (id, import_attempt_id, snapshot_date, version, status, content_fingerprint, created_by_user_id) VALUES ('snapshot-duplicate', 'attempt-duplicate', '2026-09-18', 1, 'PREPARED', 'duplicate', 'user-d1')",
    { expectFailure: true },
  );

  execute(
    "INSERT INTO audit_events (id, event_type, actor_user_id, actor_role, outcome, correlation_id) VALUES ('rollback-probe', 'TEST', 'user-d1', 'AR_SUPERVISOR', 'SUCCESS', 'rollback'); INSERT INTO active_snapshot_state (state_key, revision) VALUES ('SECONDARY', 0)",
    { expectFailure: true },
  );
  const rollbackPayload = execute("SELECT COUNT(*) AS count FROM audit_events WHERE id = 'rollback-probe'");
  assert.equal(firstResult(rollbackPayload).results[0].count, 0);

  process.stdout.write(
    [
      "local_d1_migrations=PASS",
      "local_d1_legacy_preservation=PASS",
      "local_d1_exact_text_round_trip=PASS",
      "local_d1_contact_constraint=PASS",
      "local_d1_cas_winner_changes=1",
      "local_d1_cas_stale_changes=0",
      "local_d1_atomic_failure_rollback=PASS",
    ].join("\n") + "\n",
  );
} finally {
  const expectedPrefix = join(tmpdir(), "pantau-piutang-d1-local-");
  assert.ok(persistenceDirectory.startsWith(expectedPrefix), "Refusing to clean an unexpected path");
  rmSync(persistenceDirectory, { recursive: true, force: true });
}
