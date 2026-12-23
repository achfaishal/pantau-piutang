import { describe, expect, it } from "vitest";

import { parseExactDecimal } from "../../src/domain/shared/exact-decimal.js";

function decimal(input) {
  const result = parseExactDecimal(input);
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error(result.error.code);
  return result.value;
}

describe("exact decimal", () => {
  it.each([
    ["0", "0"],
    ["1", "1"],
    ["-1", "-1"],
    ["1000000000", "1000000000"],
    ["0.1", "0.1"],
    ["0.01", "0.01"],
    ["1234567890.12", "1234567890.12"],
  ])("parses %s exactly", (input, expected) => {
    expect(decimal(input).toString()).toBe(expected);
  });

  it("canonicalizes harmless decimal formatting", () => {
    const value = decimal("+000123.4500");

    expect(value.toString()).toBe("123.45");
    expect(value.unscaledValue).toBe(12345n);
    expect(value.scale).toBe(2);
    expect(decimal("-0.000").toString()).toBe("0");
  });

  it("rejects whitespace, exponent, separators, and Number input", () => {
    expect(parseExactDecimal(" 1.2").ok).toBe(false);
    expect(parseExactDecimal("1e3").ok).toBe(false);
    expect(parseExactDecimal("1,000").ok).toBe(false);
    expect(parseExactDecimal(0.1).ok).toBe(false);
  });

  it("compares equivalent values across input scales", () => {
    expect(decimal("1.00").equals(decimal("1"))).toBe(true);
    expect(decimal("0.099").compare(decimal("0.1"))).toBe(-1);
    expect(decimal("-2").compare(decimal("-1.99"))).toBe(-1);
  });

  it("adds 0.1 and 0.2 without precision drift", () => {
    expect(decimal("0.1").add(decimal("0.2")).toString()).toBe("0.3");
  });

  it("adds values with different scales exactly", () => {
    expect(decimal("1234567890.12").add(decimal("0.008")).toString()).toBe(
      "1234567890.128",
    );
  });

  it("subtracts values with different scales exactly", () => {
    expect(decimal("1").subtract(decimal("0.01")).toString()).toBe("0.99");
  });
});
