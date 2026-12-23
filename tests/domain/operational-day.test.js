import { describe, expect, it } from "vitest";

import { nextOperationalDay } from "../../src/domain/follow-up/operational-day.js";
import { parseDateOnly } from "../../src/domain/shared/date-only.js";

function valueOf(result) {
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error(result.error.code);
  return result.value;
}

describe("Monday-Saturday operational calendar", () => {
  it.each([
    { label: "Monday to Tuesday", input: "2026-09-21", expected: "2026-09-22" },
    { label: "Tuesday to Wednesday", input: "2026-09-22", expected: "2026-09-23" },
    { label: "Wednesday to Thursday", input: "2026-09-23", expected: "2026-09-24" },
    { label: "Thursday to Friday", input: "2026-09-24", expected: "2026-09-25" },
    { label: "Friday to Saturday", input: "2026-09-25", expected: "2026-09-26" },
    { label: "Saturday to Monday", input: "2026-09-26", expected: "2026-09-28" },
  ])("$label", ({ input, expected }) => {
    const date = valueOf(parseDateOnly(input));

    expect(valueOf(nextOperationalDay(date))).toBe(expected);
  });
});
