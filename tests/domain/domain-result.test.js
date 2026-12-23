import { describe, expect, it } from "vitest";

import {
  domainFailure,
  domainSuccess,
} from "../../src/domain/shared/domain-result.js";

describe("domain result", () => {
  it("represents a successful value without throwing", () => {
    expect(domainSuccess("value")).toEqual({ ok: true, value: "value" });
  });

  it.each([
    "INVALID_INPUT",
    "BUSINESS_RULE_VIOLATION",
    "CONFLICT",
  ])("represents the %s category with a stable code", (category) => {
    expect(domainFailure(category, "STABLE_CODE", "Deterministic message")).toEqual({
      ok: false,
      error: {
        category,
        code: "STABLE_CODE",
        message: "Deterministic message",
      },
    });
  });

  it("can carry immutable structured details", () => {
    const result = domainFailure("CONFLICT", "STALE_CONTEXT", "Stale context", {
      expectedRevision: 2,
    });

    expect(result).toMatchObject({
      ok: false,
      error: { code: "STALE_CONTEXT", details: { expectedRevision: 2 } },
    });
    expect(Object.isFrozen(result)).toBe(true);
    expect(result.ok || Object.isFrozen(result.error)).toBe(true);
  });
});
