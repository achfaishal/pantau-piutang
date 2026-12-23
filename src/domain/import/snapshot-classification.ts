import { compareDateOnly, parseDateOnly } from "../shared/date-only.js";
import {
  domainFailure,
  domainSuccess,
  type DomainResult,
} from "../shared/domain-result.js";
import {
  businessContentFingerprintsEqual,
  parseBusinessContentFingerprint,
  type BusinessContentFingerprint,
} from "./fingerprint.js";

export const SNAPSHOT_CLASSIFICATIONS = {
  FIRST_SNAPSHOT: "FIRST_SNAPSHOT",
  NEWER_SNAPSHOT: "NEWER_SNAPSHOT",
  IDEMPOTENT_SAME_DATE: "IDEMPOTENT_SAME_DATE",
  REVISED_SAME_DATE: "REVISED_SAME_DATE",
} as const;

export type SnapshotClassification = Readonly<{
  classification:
    (typeof SNAPSHOT_CLASSIFICATIONS)[keyof typeof SNAPSHOT_CLASSIFICATIONS];
  confirmationRequired: boolean;
}>;

export const SNAPSHOT_CLASSIFICATION_ERROR_CODES = {
  INVALID_CLASSIFICATION_INPUT: "INVALID_CLASSIFICATION_INPUT",
  MISSING_BASELINE_FINGERPRINT: "MISSING_BASELINE_FINGERPRINT",
  BACKDATED_SNAPSHOT_CLASSIFICATION: "BACKDATED_SNAPSHOT_CLASSIFICATION",
} as const;

export type SnapshotClassificationInput = Readonly<{
  candidateSnapshotDate: unknown;
  candidateFingerprint: unknown;
  latestAcceptedSnapshotDate: unknown | null;
  latestAcceptedFingerprint: unknown | null;
}>;

function classification(
  value: SnapshotClassification["classification"],
  confirmationRequired: boolean,
): DomainResult<SnapshotClassification> {
  return domainSuccess(Object.freeze({ classification: value, confirmationRequired }));
}

export function classifySnapshotCandidate(
  input: SnapshotClassificationInput,
): DomainResult<SnapshotClassification> {
  const candidateDate = parseDateOnly(input.candidateSnapshotDate);
  const candidateFingerprint = parseBusinessContentFingerprint(input.candidateFingerprint);
  if (!candidateDate.ok) {
    return domainFailure(
      "INVALID_INPUT",
      SNAPSHOT_CLASSIFICATION_ERROR_CODES.INVALID_CLASSIFICATION_INPUT,
      "Candidate snapshot classification input is invalid.",
      { cause: candidateDate.error.code },
    );
  }
  if (!candidateFingerprint.ok) {
    return domainFailure(
      "INVALID_INPUT",
      SNAPSHOT_CLASSIFICATION_ERROR_CODES.INVALID_CLASSIFICATION_INPUT,
      "Candidate snapshot classification input is invalid.",
      { cause: candidateFingerprint.error.code },
    );
  }

  if (input.latestAcceptedSnapshotDate === null) {
    if (input.latestAcceptedFingerprint !== null) {
      return domainFailure(
        "INVALID_INPUT",
        SNAPSHOT_CLASSIFICATION_ERROR_CODES.INVALID_CLASSIFICATION_INPUT,
        "Baseline fingerprint cannot exist without a latest accepted Snapshot Date.",
      );
    }
    return classification(SNAPSHOT_CLASSIFICATIONS.FIRST_SNAPSHOT, false);
  }

  const latestDate = parseDateOnly(input.latestAcceptedSnapshotDate);
  if (!latestDate.ok) {
    return domainFailure(
      "INVALID_INPUT",
      SNAPSHOT_CLASSIFICATION_ERROR_CODES.INVALID_CLASSIFICATION_INPUT,
      "Latest accepted Snapshot Date is invalid.",
    );
  }
  if (input.latestAcceptedFingerprint === null) {
    return domainFailure(
      "INVALID_INPUT",
      SNAPSHOT_CLASSIFICATION_ERROR_CODES.MISSING_BASELINE_FINGERPRINT,
      "Latest accepted snapshot exists but its business-content fingerprint is missing.",
    );
  }
  const latestFingerprint = parseBusinessContentFingerprint(input.latestAcceptedFingerprint);
  if (!latestFingerprint.ok) {
    return domainFailure(
      "INVALID_INPUT",
      SNAPSHOT_CLASSIFICATION_ERROR_CODES.INVALID_CLASSIFICATION_INPUT,
      "Latest accepted business-content fingerprint is invalid.",
      { cause: latestFingerprint.error.code },
    );
  }

  const dateOrder = compareDateOnly(candidateDate.value, latestDate.value);
  if (dateOrder < 0) {
    return domainFailure(
      "BUSINESS_RULE_VIOLATION",
      SNAPSHOT_CLASSIFICATION_ERROR_CODES.BACKDATED_SNAPSHOT_CLASSIFICATION,
      "Backdated candidate cannot be classified as a new or revised snapshot.",
      {
        candidateSnapshotDate: candidateDate.value,
        latestAcceptedSnapshotDate: latestDate.value,
      },
    );
  }
  if (dateOrder > 0) {
    return classification(SNAPSHOT_CLASSIFICATIONS.NEWER_SNAPSHOT, false);
  }
  if (businessContentFingerprintsEqual(candidateFingerprint.value, latestFingerprint.value)) {
    return classification(SNAPSHOT_CLASSIFICATIONS.IDEMPOTENT_SAME_DATE, false);
  }
  return classification(SNAPSHOT_CLASSIFICATIONS.REVISED_SAME_DATE, true);
}
