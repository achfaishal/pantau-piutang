import { readFileSync, readdirSync } from "node:fs";
import { basename, resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { V2_TABLES, migrationFiles } from "./migration-test-utils.js";

const metadataDirectory = resolve("drizzle/meta");

describe("Drizzle migration metadata integrity", () => {
  it("keeps SQL migrations 0000 through 0008 aligned with the journal", () => {
    const migrations = migrationFiles().map((file) => basename(file, ".sql"));
    const journal = JSON.parse(readFileSync(resolve(metadataDirectory, "_journal.json"), "utf8"));

    expect(migrations).toEqual([
      "0000_tidy_stark_industries",
      "0001_persistence_v2",
      "0002_auth_sessions",
      "0003_reconciliation_invoice_date",
      "0004_import_preparation_metadata",
      "0005_snapshot_activation_evidence",
      "0006_follow_up_business_date",
      "0007_d1_atomic_write_guards",
      "0008_chunked_import_staging",
    ]);
    expect(journal.dialect).toBe("sqlite");
    expect(journal.entries.map((entry) => entry.idx)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    expect(journal.entries.map((entry) => entry.tag)).toEqual(migrations);
  });

  it("keeps an unbroken snapshot ancestry ending in the application schema", () => {
    const names = readdirSync(metadataDirectory)
      .filter((name) => /^\d{4}_snapshot\.json$/.test(name))
      .sort();
    expect(names).toEqual(Array.from({ length: 9 }, (_, index) => `${String(index).padStart(4, "0")}_snapshot.json`));

    const snapshots = names.map((name) => JSON.parse(readFileSync(resolve(metadataDirectory, name), "utf8")));
    expect(new Set(snapshots.map((snapshot) => snapshot.id)).size).toBe(snapshots.length);
    expect(snapshots[0].prevId).toBe("00000000-0000-0000-0000-000000000000");
    for (let index = 1; index < snapshots.length; index += 1) {
      expect(snapshots[index].prevId).toBe(snapshots[index - 1].id);
    }
    expect(snapshots.every((snapshot) => snapshot.dialect === "sqlite")).toBe(true);
    for (const table of V2_TABLES) expect(snapshots.at(-1).tables).toHaveProperty(table);
    expect(snapshots.at(-1).tables.follow_up_activities.columns).toHaveProperty("business_date");
  });
});
