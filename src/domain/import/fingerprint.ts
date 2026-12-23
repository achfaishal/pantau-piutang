import {
  domainFailure,
  domainSuccess,
  type DomainResult,
} from "../shared/domain-result.js";
import type { ImportCandidate, NormalizedErpRow } from "./contracts.js";
import { validateImportCandidate } from "./validation.js";

export const BUSINESS_CONTENT_FINGERPRINT_VERSION = "v1" as const;
export const BUSINESS_CONTENT_FINGERPRINT_ALGORITHM = "SHA-256" as const;

export const BUSINESS_CONTENT_V1_FIELDS = Object.freeze([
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
] as const);

export const FINGERPRINT_ERROR_CODES = {
  CANDIDATE_NOT_ELIGIBLE: "CANDIDATE_NOT_ELIGIBLE",
  INVALID_FINGERPRINT_INPUT: "INVALID_FINGERPRINT_INPUT",
  FINGERPRINT_HASH_FAILED: "FINGERPRINT_HASH_FAILED",
  UNSUPPORTED_FINGERPRINT_VERSION: "UNSUPPORTED_FINGERPRINT_VERSION",
} as const;

export type BusinessContentFingerprint = Readonly<{
  version: typeof BUSINESS_CONTENT_FINGERPRINT_VERSION;
  algorithm: typeof BUSINESS_CONTENT_FINGERPRINT_ALGORITHM;
  digest: string;
}>;

export type Sha256Hasher = Readonly<{
  digest(input: Uint8Array): Promise<Uint8Array>;
}>;

const LOWERCASE_SHA256_HEX_PATTERN = /^[0-9a-f]{64}$/;

function compareCodeUnits(left: string, right: string): -1 | 0 | 1 {
  if (left === right) return 0;
  return left < right ? -1 : 1;
}

function canonicalRowV1(row: NormalizedErpRow): readonly string[] {
  return Object.freeze([
    row.fcnoinv,
    row.fckdcust,
    row.fdtgl,
    row.fdjt,
    row.fnthrg.toString(),
    row.fnongkir.toString(),
    row.fnpisau.toString(),
    row.fndp.toString(),
    row.fntbyr.toString(),
    row.fnsaldo.toString(),
  ]);
}

function canonicalDocumentV1(candidate: ImportCandidate): string {
  const rows = [...candidate.rows]
    .sort((left, right) => compareCodeUnits(left.fcnoinv, right.fcnoinv))
    .map(canonicalRowV1);
  return JSON.stringify([BUSINESS_CONTENT_FINGERPRINT_VERSION, rows]);
}

function bytesToLowercaseHex(bytes: Uint8Array): string {
  return Array.from(bytes, (value) => value.toString(16).padStart(2, "0")).join("");
}

export function parseBusinessContentFingerprint(input: unknown): DomainResult<BusinessContentFingerprint> {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return domainFailure(
      "INVALID_INPUT",
      FINGERPRINT_ERROR_CODES.INVALID_FINGERPRINT_INPUT,
      "Business-content fingerprint must be a structured value.",
    );
  }
  const value = input as Record<string, unknown>;
  if (value.version !== BUSINESS_CONTENT_FINGERPRINT_VERSION) {
    return domainFailure(
      "INVALID_INPUT",
      FINGERPRINT_ERROR_CODES.UNSUPPORTED_FINGERPRINT_VERSION,
      "Business-content fingerprint version is not supported.",
    );
  }
  if (
    value.algorithm !== BUSINESS_CONTENT_FINGERPRINT_ALGORITHM ||
    typeof value.digest !== "string" ||
    !LOWERCASE_SHA256_HEX_PATTERN.test(value.digest)
  ) {
    return domainFailure(
      "INVALID_INPUT",
      FINGERPRINT_ERROR_CODES.INVALID_FINGERPRINT_INPUT,
      "Business-content fingerprint algorithm or digest is invalid.",
    );
  }
  return domainSuccess(Object.freeze({
    version: BUSINESS_CONTENT_FINGERPRINT_VERSION,
    algorithm: BUSINESS_CONTENT_FINGERPRINT_ALGORITHM,
    digest: value.digest,
  }));
}

export function businessContentFingerprintsEqual(
  left: BusinessContentFingerprint,
  right: BusinessContentFingerprint,
): boolean {
  return (
    left.version === right.version &&
    left.algorithm === right.algorithm &&
    left.digest === right.digest
  );
}

export async function fingerprintValidatedCandidate(
  candidate: ImportCandidate,
  hasher: Sha256Hasher,
): Promise<DomainResult<BusinessContentFingerprint>> {
  const validation = validateImportCandidate(candidate);
  if (!validation.candidateEligible) {
    return domainFailure(
      "BUSINESS_RULE_VIOLATION",
      FINGERPRINT_ERROR_CODES.CANDIDATE_NOT_ELIGIBLE,
      "Rejected or confirmation-blocked candidate cannot receive an authoritative business-content fingerprint.",
      { validationStatus: validation.status, fatalCount: validation.summary.fatalCount },
    );
  }

  const canonicalBytes = new TextEncoder().encode(canonicalDocumentV1(candidate));
  let digestBytes: Uint8Array;
  try {
    digestBytes = await hasher.digest(canonicalBytes);
  } catch {
    return domainFailure(
      "INVALID_INPUT",
      FINGERPRINT_ERROR_CODES.FINGERPRINT_HASH_FAILED,
      "Business-content fingerprint could not be calculated.",
    );
  }
  if (!(digestBytes instanceof Uint8Array) || digestBytes.byteLength !== 32) {
    return domainFailure(
      "INVALID_INPUT",
      FINGERPRINT_ERROR_CODES.FINGERPRINT_HASH_FAILED,
      "SHA-256 hashing boundary returned an invalid digest.",
    );
  }

  return domainSuccess(Object.freeze({
    version: BUSINESS_CONTENT_FINGERPRINT_VERSION,
    algorithm: BUSINESS_CONTENT_FINGERPRINT_ALGORITHM,
    digest: bytesToLowercaseHex(digestBytes),
  }));
}
