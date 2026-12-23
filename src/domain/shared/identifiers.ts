import {
  domainFailure,
  domainSuccess,
  type DomainResult,
} from "./domain-result.js";

declare const customerIdBrand: unique symbol;
declare const invoiceIdBrand: unique symbol;

export type CustomerId = string & { readonly [customerIdBrand]: true };
export type InvoiceId = string & { readonly [invoiceIdBrand]: true };

function validateIdentifier<T extends string>(
  input: unknown,
  kind: "customer" | "invoice",
): DomainResult<T> {
  const codePrefix = kind === "customer" ? "CUSTOMER_ID" : "INVOICE_ID";
  if (typeof input !== "string" || input.length === 0 || input.trim().length === 0) {
    return domainFailure(
      "INVALID_INPUT",
      `INVALID_${codePrefix}`,
      `${kind === "customer" ? "Customer" : "Invoice"} ID must be a non-empty string.`,
    );
  }

  if (input.trim() !== input) {
    return domainFailure(
      "INVALID_INPUT",
      `${codePrefix}_SURROUNDING_WHITESPACE`,
      `${kind === "customer" ? "Customer" : "Invoice"} ID must not contain surrounding whitespace.`,
    );
  }

  return domainSuccess(input as T);
}

export function createCustomerId(input: unknown): DomainResult<CustomerId> {
  return validateIdentifier<CustomerId>(input, "customer");
}

export function createInvoiceId(input: unknown): DomainResult<InvoiceId> {
  return validateIdentifier<InvoiceId>(input, "invoice");
}
