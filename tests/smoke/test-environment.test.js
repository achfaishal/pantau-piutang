import { afterEach, describe, expect, it, vi } from "vitest";

describe("automated test foundation", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("runs ECMAScript-module tests in the Node environment", () => {
    expect(import.meta.url).toMatch(/^file:/);
    expect(process.release.name).toBe("node");
  });

  it("supports a deterministic clock for future pure-domain tests", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-25T00:00:00.000Z"));

    expect(new Date().toISOString()).toBe("2026-09-25T00:00:00.000Z");
  });
});
