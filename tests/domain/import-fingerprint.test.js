import { describe, expect, it } from "vitest";

import {
  BUSINESS_CONTENT_FINGERPRINT_ALGORITHM,
  BUSINESS_CONTENT_FINGERPRINT_VERSION,
  BUSINESS_CONTENT_V1_FIELDS,
  FINGERPRINT_ERROR_CODES,
  REQUIRED_ERP_COLUMNS,
  SNAPSHOT_CLASSIFICATIONS,
  SNAPSHOT_CLASSIFICATION_ERROR_CODES,
  businessContentFingerprintsEqual,
  classifySnapshotCandidate,
  createImportCandidate,
  createNormalizedErpRow,
  fingerprintValidatedCandidate,
  parseBusinessContentFingerprint,
} from "../../src/domain/import/index.js";
import { createWebCryptoSha256Hasher } from "../../src/import/web-crypto-sha256.js";

function valueOf(result) {
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error(result.error.code);
  return result.value;
}

function row(overrides = {}) {
  return valueOf(createNormalizedErpRow({
    fcnoinv: "INV-001",
    fckdcust: "CUST-001",
    fdtgl: "2026-09-01",
    fdjt: "2026-09-30",
    fnthrg: "100",
    fnongkir: "10",
    fnpisau: "5",
    fndp: "20",
    fntbyr: "30",
    fnsaldo: "65",
    sourceRowNumber: 2,
    ...overrides,
  }));
}

function candidate(overrides = {}) {
  return valueOf(createImportCandidate({
    snapshotDate: "2026-09-17",
    providedColumns: REQUIRED_ERP_COLUMNS,
    rows: [row()],
    ...overrides,
  }));
}

async function fingerprint(value) {
  return valueOf(await fingerprintValidatedCandidate(value, createWebCryptoSha256Hasher()));
}

function candidateView(value) {
  return {
    snapshotDate: value.snapshotDate,
    providedColumns: [...value.providedColumns],
    rows: value.rows.map((entry) => ({
      fcnoinv: entry.fcnoinv,
      fckdcust: entry.fckdcust,
      fdtgl: entry.fdtgl,
      fdjt: entry.fdjt,
      fnthrg: entry.fnthrg.toString(),
      fnongkir: entry.fnongkir.toString(),
      fnpisau: entry.fnpisau.toString(),
      fndp: entry.fndp.toString(),
      fntbyr: entry.fntbyr.toString(),
      fnsaldo: entry.fnsaldo.toString(),
      fcnmcust: entry.fcnmcust,
      sourceRowNumber: entry.sourceRowNumber,
    })),
    latestAcceptedSnapshotDate: value.latestAcceptedSnapshotDate,
    existingInvoiceCustomerBindings: value.existingInvoiceCustomerBindings.map((entry) => ({ ...entry })),
  };
}

describe("business-content fingerprint V1 contract", () => {
  it("locks the exact ten authoritative business fields", () => {
    expect(BUSINESS_CONTENT_V1_FIELDS).toEqual([
      "fcnoinv",
      "fckdcust",
      "fdtgl",
      "fdjt",
      "fnthrg",
      "fnongkir",
      "fnpisau",
      "fndp",
      "fntbyr",
      "fnsaldo",
    ]);
    expect(Object.isFrozen(BUSINESS_CONTENT_V1_FIELDS)).toBe(true);
  });

  it("returns a typed, deterministic, lowercase SHA-256 fingerprint", async () => {
    const importCandidate = candidate();
    const first = await fingerprint(importCandidate);
    const second = await fingerprint(importCandidate);

    expect(first).toEqual(second);
    expect(first).toEqual({
      version: BUSINESS_CONTENT_FINGERPRINT_VERSION,
      algorithm: BUSINESS_CONTENT_FINGERPRINT_ALGORITHM,
      digest: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
    expect(Object.isFrozen(first)).toBe(true);
  });

  it("is independent of input row order and does not mutate the candidate", async () => {
    const rows = [
      row({ fcnoinv: "inv-lower", sourceRowNumber: 20 }),
      row({ fcnoinv: "INV-Upper", sourceRowNumber: 10 }),
      row({ fcnoinv: "001/INV", sourceRowNumber: 30 }),
    ];
    const firstCandidate = candidate({ rows });
    const secondCandidate = candidate({ rows: [rows[2], rows[0], rows[1]] });
    const before = candidateView(firstCandidate);

    expect(await fingerprint(firstCandidate)).toEqual(await fingerprint(secondCandidate));
    expect(candidateView(firstCandidate)).toEqual(before);
    expect(firstCandidate.rows.map((entry) => entry.fcnoinv)).toEqual([
      "inv-lower",
      "INV-Upper",
      "001/INV",
    ]);
  });

  it("excludes row provenance, display values, provided columns, and validation warnings", async () => {
    const first = candidate({
      providedColumns: REQUIRED_ERP_COLUMNS,
      rows: [row({ fcnmcust: "Display A", sourceRowNumber: 2, fnsaldo: "64" })],
    });
    const second = candidate({
      providedColumns: [
        "optional_metadata",
        ...[...REQUIRED_ERP_COLUMNS].reverse(),
      ],
      rows: [row({ fcnmcust: "Display B", sourceRowNumber: 999, fnsaldo: "64" })],
    });

    expect(await fingerprint(first)).toEqual(await fingerprint(second));
  });

  it("canonicalizes equivalent exact-decimal representations identically", async () => {
    const first = candidate({
      rows: [row({
        fnthrg: "1",
        fnongkir: "0.10",
        fnpisau: "0.010",
        fndp: "0",
        fntbyr: "0",
        fnsaldo: "1.11",
      })],
    });
    const second = candidate({
      rows: [row({
        fnthrg: "1.00",
        fnongkir: "0.1",
        fnpisau: "0.01",
        fndp: "0.00",
        fntbyr: "0.0",
        fnsaldo: "1.1100",
      })],
    });

    expect(await fingerprint(first)).toEqual(await fingerprint(second));
  });

  it("preserves deterministic decimal content without binary floating-point conversion", async () => {
    const value = candidate({
      rows: [row({
        fnthrg: "1234567890.12",
        fnongkir: "0.1",
        fnpisau: "0.01",
        fndp: "0",
        fntbyr: "0",
        fnsaldo: "1234567890.23",
      })],
    });

    expect(await fingerprint(value)).toEqual(await fingerprint(value));
  });

  it("excludes Snapshot Date while classification still treats a newer date as new", async () => {
    const first = candidate({ snapshotDate: "2026-09-17" });
    const next = candidate({ snapshotDate: "2026-09-18" });
    const firstFingerprint = await fingerprint(first);
    const nextFingerprint = await fingerprint(next);

    expect(nextFingerprint).toEqual(firstFingerprint);
    expect(classifySnapshotCandidate({
      candidateSnapshotDate: next.snapshotDate,
      candidateFingerprint: nextFingerprint,
      latestAcceptedSnapshotDate: first.snapshotDate,
      latestAcceptedFingerprint: firstFingerprint,
    })).toEqual({
      ok: true,
      value: {
        classification: SNAPSHOT_CLASSIFICATIONS.NEWER_SNAPSHOT,
        confirmationRequired: false,
      },
    });
  });

  it.each([
    ["fcnoinv", "INV-002"],
    ["fckdcust", "CUST-002"],
    ["fdtgl", "2026-09-02"],
    ["fdjt", "2026-10-01"],
    ["fnthrg", "101"],
    ["fnongkir", "11"],
    ["fnpisau", "6"],
    ["fndp", "21"],
    ["fntbyr", "31"],
    ["fnsaldo", "64.99"],
  ])("changes the digest when authoritative field %s changes", async (field, changedValue) => {
    const baseline = await fingerprint(candidate());
    const changed = await fingerprint(candidate({ rows: [row({ [field]: changedValue })] }));

    expect(changed.digest).not.toBe(baseline.digest);
  });

  it("keeps exact identifier case and punctuation significant", async () => {
    const baseline = await fingerprint(candidate({ rows: [row({ fcnoinv: "INV/001-A" })] }));
    const changed = await fingerprint(candidate({ rows: [row({ fcnoinv: "inv/001-A" })] }));

    expect(changed.digest).not.toBe(baseline.digest);
  });
});

describe("fingerprint eligibility and hashing boundary", () => {
  it("allows VALID_WITH_WARNINGS candidates", async () => {
    const warningCandidate = candidate({ rows: [row({ fnsaldo: "64" })] });

    await expect(fingerprintValidatedCandidate(
      warningCandidate,
      createWebCryptoSha256Hasher(),
    )).resolves.toEqual({
      ok: true,
      value: expect.objectContaining({ digest: expect.stringMatching(/^[0-9a-f]{64}$/) }),
    });
  });

  it("fails closed before hashing a rejected candidate", async () => {
    let hashCalls = 0;
    const rejected = candidate({ rows: [row({ fnsaldo: "-1" })] });
    const result = await fingerprintValidatedCandidate(rejected, {
      async digest() {
        hashCalls += 1;
        return new Uint8Array(32);
      },
    });

    expect(result.ok).toBe(false);
    expect(result.error.code).toBe(FINGERPRINT_ERROR_CODES.CANDIDATE_NOT_ELIGIBLE);
    expect(hashCalls).toBe(0);
  });

  it("fails closed when SHA-256 returns an invalid-length digest", async () => {
    const result = await fingerprintValidatedCandidate(candidate(), {
      async digest() {
        return new Uint8Array(31);
      },
    });

    expect(result.ok).toBe(false);
    expect(result.error.code).toBe(FINGERPRINT_ERROR_CODES.FINGERPRINT_HASH_FAILED);
  });

  it("maps a hashing exception to a structured failure", async () => {
    const result = await fingerprintValidatedCandidate(candidate(), {
      async digest() {
        throw new Error("synthetic boundary failure");
      },
    });

    expect(result.ok).toBe(false);
    expect(result.error.code).toBe(FINGERPRINT_ERROR_CODES.FINGERPRINT_HASH_FAILED);
  });

  it("validates typed fingerprints and compares all typed components", async () => {
    const first = await fingerprint(candidate());
    const parsed = parseBusinessContentFingerprint(first);
    const changedDigest = {
      ...first,
      digest: `${first.digest[0] === "0" ? "1" : "0"}${first.digest.slice(1)}`,
    };

    expect(parsed).toEqual({ ok: true, value: first });
    expect(businessContentFingerprintsEqual(first, first)).toBe(true);
    expect(businessContentFingerprintsEqual(first, changedDigest)).toBe(false);
    expect(parseBusinessContentFingerprint({ ...first, version: "v2" })).toEqual(
      expect.objectContaining({
        ok: false,
        error: expect.objectContaining({
          code: FINGERPRINT_ERROR_CODES.UNSUPPORTED_FINGERPRINT_VERSION,
        }),
      }),
    );
    expect(parseBusinessContentFingerprint({ ...first, digest: `A${first.digest.slice(1)}` })).toEqual(
      expect.objectContaining({
        ok: false,
        error: expect.objectContaining({ code: FINGERPRINT_ERROR_CODES.INVALID_FINGERPRINT_INPUT }),
      }),
    );
  });
});

describe("pure snapshot classification", () => {
  it("classifies the first accepted snapshot", async () => {
    const current = candidate();
    const result = classifySnapshotCandidate({
      candidateSnapshotDate: current.snapshotDate,
      candidateFingerprint: await fingerprint(current),
      latestAcceptedSnapshotDate: null,
      latestAcceptedFingerprint: null,
    });

    expect(result).toEqual({
      ok: true,
      value: {
        classification: SNAPSHOT_CLASSIFICATIONS.FIRST_SNAPSHOT,
        confirmationRequired: false,
      },
    });
  });

  it("classifies identical same-date content as an idempotent no-op", async () => {
    const current = candidate();
    const currentFingerprint = await fingerprint(current);
    const result = classifySnapshotCandidate({
      candidateSnapshotDate: current.snapshotDate,
      candidateFingerprint: currentFingerprint,
      latestAcceptedSnapshotDate: current.snapshotDate,
      latestAcceptedFingerprint: currentFingerprint,
    });

    expect(result).toEqual({
      ok: true,
      value: {
        classification: SNAPSHOT_CLASSIFICATIONS.IDEMPOTENT_SAME_DATE,
        confirmationRequired: false,
      },
    });
  });

  it("classifies different same-date content as a revision requiring confirmation", async () => {
    const baseline = candidate();
    const revised = candidate({ rows: [row({ fnsaldo: "64" })] });
    const result = classifySnapshotCandidate({
      candidateSnapshotDate: revised.snapshotDate,
      candidateFingerprint: await fingerprint(revised),
      latestAcceptedSnapshotDate: baseline.snapshotDate,
      latestAcceptedFingerprint: await fingerprint(baseline),
    });

    expect(result).toEqual({
      ok: true,
      value: {
        classification: SNAPSHOT_CLASSIFICATIONS.REVISED_SAME_DATE,
        confirmationRequired: true,
      },
    });
  });

  it("rejects backdated classification", async () => {
    const currentFingerprint = await fingerprint(candidate());
    const result = classifySnapshotCandidate({
      candidateSnapshotDate: "2026-09-16",
      candidateFingerprint: currentFingerprint,
      latestAcceptedSnapshotDate: "2026-09-17",
      latestAcceptedFingerprint: currentFingerprint,
    });

    expect(result.ok).toBe(false);
    expect(result.error.code).toBe(
      SNAPSHOT_CLASSIFICATION_ERROR_CODES.BACKDATED_SNAPSHOT_CLASSIFICATION,
    );
  });

  it("fails closed when an accepted baseline lacks its fingerprint", async () => {
    const result = classifySnapshotCandidate({
      candidateSnapshotDate: "2026-09-18",
      candidateFingerprint: await fingerprint(candidate()),
      latestAcceptedSnapshotDate: "2026-09-17",
      latestAcceptedFingerprint: null,
    });

    expect(result.ok).toBe(false);
    expect(result.error.code).toBe(
      SNAPSHOT_CLASSIFICATION_ERROR_CODES.MISSING_BASELINE_FINGERPRINT,
    );
  });

  it("rejects inconsistent or unsupported fingerprint context", async () => {
    const validFingerprint = await fingerprint(candidate());
    const baselineWithoutDate = classifySnapshotCandidate({
      candidateSnapshotDate: "2026-09-18",
      candidateFingerprint: validFingerprint,
      latestAcceptedSnapshotDate: null,
      latestAcceptedFingerprint: validFingerprint,
    });
    const unsupportedVersion = classifySnapshotCandidate({
      candidateSnapshotDate: "2026-09-18",
      candidateFingerprint: { ...validFingerprint, version: "v2" },
      latestAcceptedSnapshotDate: "2026-09-17",
      latestAcceptedFingerprint: validFingerprint,
    });

    expect(baselineWithoutDate.ok).toBe(false);
    expect(baselineWithoutDate.error.code).toBe(
      SNAPSHOT_CLASSIFICATION_ERROR_CODES.INVALID_CLASSIFICATION_INPUT,
    );
    expect(unsupportedVersion.ok).toBe(false);
    expect(unsupportedVersion.error.code).toBe(
      SNAPSHOT_CLASSIFICATION_ERROR_CODES.INVALID_CLASSIFICATION_INPUT,
    );
  });
});
