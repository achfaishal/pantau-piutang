import { describe, expect, it } from "vitest";

import {
  addCalendarDays,
  compareDateOnly,
  dateOnlyEquals,
  differenceInCalendarDays,
  parseDateOnly,
} from "../../src/domain/shared/date-only.js";

function valueOf(result) {
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error(result.error.code);
  return result.value;
}

describe("date-only", () => {
  it("accepts a valid leap date", () => {
    expect(valueOf(parseDateOnly("2024-02-29"))).toBe("2024-02-29");
  });

  it("rejects an invalid calendar date", () => {
    const result = parseDateOnly("2023-02-29");

    expect(result).toMatchObject({
      ok: false,
      error: { category: "INVALID_INPUT", code: "INVALID_DATE_ONLY" },
    });
  });

  it("rejects non-canonical or timestamp input", () => {
    expect(parseDateOnly("2026-9-1").ok).toBe(false);
    expect(parseDateOnly("2026-09-01T00:00:00Z").ok).toBe(false);
  });

  it("compares and equates canonical dates", () => {
    const earlier = valueOf(parseDateOnly("2026-08-31"));
    const later = valueOf(parseDateOnly("2026-09-01"));

    expect(compareDateOnly(earlier, later)).toBe(-1);
    expect(compareDateOnly(later, earlier)).toBe(1);
    expect(compareDateOnly(earlier, earlier)).toBe(0);
    expect(dateOnlyEquals(earlier, earlier)).toBe(true);
    expect(dateOnlyEquals(earlier, later)).toBe(false);
  });

  it("calculates day difference across a month boundary", () => {
    const earlier = valueOf(parseDateOnly("2026-08-31"));
    const later = valueOf(parseDateOnly("2026-09-02"));

    expect(differenceInCalendarDays(later, earlier)).toBe(2);
  });

  it("calculates day difference across a year boundary", () => {
    const earlier = valueOf(parseDateOnly("2025-12-31"));
    const later = valueOf(parseDateOnly("2026-01-02"));

    expect(differenceInCalendarDays(later, earlier)).toBe(2);
  });

  it("adds calendar days without timestamp or timezone drift", () => {
    const date = valueOf(parseDateOnly("2026-03-28"));

    expect(valueOf(addCalendarDays(date, 1))).toBe("2026-03-29");
    expect(valueOf(addCalendarDays(date, 2))).toBe("2026-03-30");
  });
});
