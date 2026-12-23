import { describe, expect, it } from "vitest";

import worker from "../../server/worker.js";
import {
  RuntimeConfigurationError,
  createD1ApplicationWorker,
  validateProductionRuntimeConfig,
} from "../../src/server/index.js";

const database = Object.freeze({
  prepare() {
    throw new Error("The health endpoint must not query D1.");
  },
});

function validEnvironment(overrides = {}) {
  return {
    DB: database,
    APP_ORIGIN: "https://pantau.example.internal",
    BUSINESS_TIMEZONE: "Asia/Jakarta",
    ...overrides,
  };
}

describe("production runtime configuration", () => {
  it("accepts an explicit D1 binding, canonical HTTPS origin, IANA timezone, and byte limit", () => {
    expect(validateProductionRuntimeConfig(validEnvironment({ MAX_XLSX_BYTES: "8388608" }))).toEqual({
      database,
      appOrigin: "https://pantau.example.internal",
      businessTimeZone: "Asia/Jakarta",
      maxXlsxBytes: 8388608,
    });
  });

  it.each([
    { DB: undefined },
    { DB: null },
    { DB: {} },
  ])("rejects a missing or malformed D1 binding", (binding) => {
    expect(() => validateProductionRuntimeConfig(validEnvironment(binding))).toThrow(RuntimeConfigurationError);
  });

  it.each([
    undefined,
    "",
    "*",
    "http://pantau.example.internal",
    "https://pantau.example.internal/route",
    "https://pantau.example.internal?mode=unsafe",
    " https://pantau.example.internal",
  ])("rejects an absent or non-canonical production origin: %s", (APP_ORIGIN) => {
    expect(() => validateProductionRuntimeConfig(validEnvironment({ APP_ORIGIN }))).toThrow(RuntimeConfigurationError);
  });

  it.each([undefined, "", "Not/A_Timezone", " Asia/Jakarta"])(
    "rejects an absent or invalid business timezone: %s",
    (BUSINESS_TIMEZONE) => {
      expect(() => validateProductionRuntimeConfig(validEnvironment({ BUSINESS_TIMEZONE }))).toThrow(RuntimeConfigurationError);
    },
  );

  it.each(["0", "-1", "1.5", "NaN", " 1024", 1024])(
    "rejects an invalid optional XLSX limit: %s",
    (MAX_XLSX_BYTES) => {
      expect(() => validateProductionRuntimeConfig(validEnvironment({ MAX_XLSX_BYTES }))).toThrow(RuntimeConfigurationError);
    },
  );

  it("reports configured readiness without touching D1", async () => {
    const response = await createD1ApplicationWorker(validEnvironment()).fetch(
      new Request("https://pantau.example.internal/api/health"),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      ok: true,
      data: { status: "ok", readiness: "configured" },
    });
  });

  it("fails closed with a safe 503 response when required runtime configuration is absent", async () => {
    const response = await worker.fetch(
      new Request("https://pantau.example.internal/api/health"),
      {},
    );
    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toMatchObject({
      ok: false,
      error: { code: "RUNTIME_CONFIGURATION_ERROR" },
    });
  });
});
