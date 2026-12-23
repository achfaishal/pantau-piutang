import { describe, expect, it } from "vitest";

import {
  createCustomerId,
  createInvoiceId,
} from "../../src/domain/shared/identifiers.js";

function valueOf(result) {
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error(result.error.code);
  return result.value;
}

describe("domain identifiers", () => {
  it("preserves leading zeroes and textual identity", () => {
    expect(valueOf(createCustomerId("00042"))).toBe("00042");
    expect(valueOf(createInvoiceId("000000123"))).toBe("000000123");
  });

  it("preserves case, punctuation, and internal spaces", () => {
    expect(valueOf(createCustomerId("Cust-01 A"))).toBe("Cust-01 A");
    expect(valueOf(createInvoiceId("INV/26-A"))).toBe("INV/26-A");
  });

  it("does not make distinct textual identifiers equivalent", () => {
    expect(valueOf(createCustomerId("CUST-1"))).not.toBe(
      valueOf(createCustomerId("cust1")),
    );
  });

  it("rejects empty and whitespace-only identifiers", () => {
    expect(createCustomerId("").ok).toBe(false);
    expect(createInvoiceId("   ").ok).toBe(false);
  });

  it("rejects surrounding whitespace instead of silently trimming", () => {
    expect(createCustomerId(" C001").ok).toBe(false);
    expect(createInvoiceId("INV001 ").ok).toBe(false);
  });

  it("rejects numeric input instead of coercing it", () => {
    expect(createCustomerId(42).ok).toBe(false);
    expect(createInvoiceId(123).ok).toBe(false);
  });
});
