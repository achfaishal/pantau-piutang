import {
  parseDateOnly,
  type DateOnly,
} from "../shared/date-only.js";
import {
  domainFailure,
  domainSuccess,
  type DomainResult,
} from "../shared/domain-result.js";
import {
  parseExactDecimal,
  type ExactDecimal,
} from "../shared/exact-decimal.js";
import {
  createCustomerId,
  createInvoiceId,
  type CustomerId,
  type InvoiceId,
} from "../shared/identifiers.js";

export const REQUIRED_ERP_COLUMNS = [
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
] as const;

export type RequiredErpColumn = (typeof REQUIRED_ERP_COLUMNS)[number];

export type NormalizedErpRow = Readonly<{
  fcnoinv: InvoiceId;
  fckdcust: CustomerId;
  fdtgl: DateOnly;
  fdjt: DateOnly;
  fnthrg: ExactDecimal;
  fnongkir: ExactDecimal;
  fnpisau: ExactDecimal;
  fndp: ExactDecimal;
  fntbyr: ExactDecimal;
  fnsaldo: ExactDecimal;
  fcnmcust?: string;
  sourceRowNumber?: number;
}>;

export type NormalizedErpRowInput = Readonly<{
  fcnoinv: unknown;
  fckdcust: unknown;
  fdtgl: unknown;
  fdjt: unknown;
  fnthrg: unknown;
  fnongkir: unknown;
  fnpisau: unknown;
  fndp: unknown;
  fntbyr: unknown;
  fnsaldo: unknown;
  fcnmcust?: unknown;
  sourceRowNumber?: unknown;
}>;

export type ExistingInvoiceCustomerBinding = Readonly<{
  fcnoinv: InvoiceId;
  fckdcust: CustomerId;
}>;

export type ExistingInvoiceCustomerBindingInput = Readonly<{
  fcnoinv: unknown;
  fckdcust: unknown;
}>;

export type ImportCandidate = Readonly<{
  snapshotDate: DateOnly;
  providedColumns: readonly string[];
  rows: readonly NormalizedErpRow[];
  latestAcceptedSnapshotDate: DateOnly | null;
  existingInvoiceCustomerBindings: readonly ExistingInvoiceCustomerBinding[];
}>;

export type ImportCandidateInput = Readonly<{
  snapshotDate: unknown;
  providedColumns: readonly unknown[];
  rows: readonly NormalizedErpRow[];
  latestAcceptedSnapshotDate?: unknown;
  existingInvoiceCustomerBindings?: readonly ExistingInvoiceCustomerBindingInput[];
}>;

const normalizedRows = new WeakSet<object>();

function invalidRowField(
  field: RequiredErpColumn | "fcnmcust" | "sourceRowNumber",
  cause: string,
): DomainResult<never> {
  return domainFailure(
    "INVALID_INPUT",
    "INVALID_NORMALIZED_ERP_ROW_FIELD",
    `Normalized ERP row field ${field} is invalid.`,
    { field, cause },
  );
}

export function createNormalizedErpRow(input: NormalizedErpRowInput): DomainResult<NormalizedErpRow> {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return domainFailure(
      "INVALID_INPUT",
      "INVALID_NORMALIZED_ERP_ROW",
      "Normalized ERP row must be an object containing canonical values.",
    );
  }
  if (
    input.sourceRowNumber !== undefined &&
    (!Number.isSafeInteger(input.sourceRowNumber) || (input.sourceRowNumber as number) <= 0)
  ) {
    return invalidRowField("sourceRowNumber", "INVALID_SOURCE_ROW_NUMBER");
  }
  if (input.fcnmcust !== undefined && typeof input.fcnmcust !== "string") {
    return invalidRowField("fcnmcust", "INVALID_DISPLAY_VALUE");
  }

  const invoiceId = createInvoiceId(input.fcnoinv);
  if (!invoiceId.ok) return invalidRowField("fcnoinv", invoiceId.error.code);
  const customerId = createCustomerId(input.fckdcust);
  if (!customerId.ok) return invalidRowField("fckdcust", customerId.error.code);
  const invoiceDate = parseDateOnly(input.fdtgl);
  if (!invoiceDate.ok) return invalidRowField("fdtgl", invoiceDate.error.code);
  const dueDate = parseDateOnly(input.fdjt);
  if (!dueDate.ok) return invalidRowField("fdjt", dueDate.error.code);

  const monetaryInputs = {
    fnthrg: input.fnthrg,
    fnongkir: input.fnongkir,
    fnpisau: input.fnpisau,
    fndp: input.fndp,
    fntbyr: input.fntbyr,
    fnsaldo: input.fnsaldo,
  } as const;
  const monetaryValues = {} as Record<keyof typeof monetaryInputs, ExactDecimal>;
  for (const [field, value] of Object.entries(monetaryInputs) as Array<
    [keyof typeof monetaryInputs, unknown]
  >) {
    const decimal = parseExactDecimal(value);
    if (!decimal.ok) return invalidRowField(field, decimal.error.code);
    monetaryValues[field] = decimal.value;
  }

  const row = Object.freeze({
    fcnoinv: invoiceId.value,
    fckdcust: customerId.value,
    fdtgl: invoiceDate.value,
    fdjt: dueDate.value,
    fnthrg: monetaryValues.fnthrg,
    fnongkir: monetaryValues.fnongkir,
    fnpisau: monetaryValues.fnpisau,
    fndp: monetaryValues.fndp,
    fntbyr: monetaryValues.fntbyr,
    fnsaldo: monetaryValues.fnsaldo,
    ...(input.fcnmcust === undefined ? {} : { fcnmcust: input.fcnmcust }),
    ...(input.sourceRowNumber === undefined
      ? {}
      : { sourceRowNumber: input.sourceRowNumber as number }),
  });
  normalizedRows.add(row);
  return domainSuccess(row);
}

export function isNormalizedErpRow(value: unknown): value is NormalizedErpRow {
  return typeof value === "object" && value !== null && normalizedRows.has(value);
}

export function createImportCandidate(input: ImportCandidateInput): DomainResult<ImportCandidate> {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return domainFailure(
      "INVALID_INPUT",
      "INVALID_IMPORT_CANDIDATE",
      "Import candidate must be an object containing normalized context.",
    );
  }

  const snapshotDate = parseDateOnly(input.snapshotDate);
  if (!snapshotDate.ok) {
    return domainFailure(
      "INVALID_INPUT",
      "INVALID_IMPORT_SNAPSHOT_DATE",
      "Snapshot Date must be an explicit canonical YYYY-MM-DD value.",
    );
  }
  if (!Array.isArray(input.providedColumns) || input.providedColumns.some((column) => typeof column !== "string")) {
    return domainFailure(
      "INVALID_INPUT",
      "INVALID_PROVIDED_COLUMN_CONTEXT",
      "Provided column context must contain strings supplied by the parser boundary.",
    );
  }
  if (!Array.isArray(input.rows) || input.rows.some((row) => !isNormalizedErpRow(row))) {
    return domainFailure(
      "INVALID_INPUT",
      "INVALID_IMPORT_CANDIDATE_ROW",
      "Every candidate row must be created through the normalized ERP row boundary.",
    );
  }

  let latestAcceptedSnapshotDate: DateOnly | null = null;
  if (input.latestAcceptedSnapshotDate !== undefined && input.latestAcceptedSnapshotDate !== null) {
    const latest = parseDateOnly(input.latestAcceptedSnapshotDate);
    if (!latest.ok) {
      return domainFailure(
        "INVALID_INPUT",
        "INVALID_LATEST_ACCEPTED_SNAPSHOT_DATE",
        "Latest accepted Snapshot Date must be canonical when supplied.",
      );
    }
    latestAcceptedSnapshotDate = latest.value;
  }

  const bindings: ExistingInvoiceCustomerBinding[] = [];
  const observedBindings = new Map<string, string>();
  for (const binding of input.existingInvoiceCustomerBindings ?? []) {
    const invoiceId = createInvoiceId(binding.fcnoinv);
    const customerId = createCustomerId(binding.fckdcust);
    if (!invoiceId.ok || !customerId.ok) {
      return domainFailure(
        "INVALID_INPUT",
        "INVALID_EXISTING_INVOICE_BINDING",
        "Existing invoice/customer binding context must use canonical textual identifiers.",
      );
    }
    const existingCustomerId = observedBindings.get(invoiceId.value);
    if (existingCustomerId !== undefined && existingCustomerId !== customerId.value) {
      return domainFailure(
        "CONFLICT",
        "CONFLICTING_EXISTING_INVOICE_BINDING_CONTEXT",
        "Existing invoice/customer binding context is internally inconsistent.",
      );
    }
    if (existingCustomerId === undefined) {
      observedBindings.set(invoiceId.value, customerId.value);
      bindings.push(Object.freeze({
        fcnoinv: invoiceId.value,
        fckdcust: customerId.value,
      }));
    }
  }

  return domainSuccess(Object.freeze({
    snapshotDate: snapshotDate.value,
    providedColumns: Object.freeze([...input.providedColumns] as string[]),
    rows: Object.freeze([...input.rows]),
    latestAcceptedSnapshotDate,
    existingInvoiceCustomerBindings: Object.freeze(bindings),
  }));
}
