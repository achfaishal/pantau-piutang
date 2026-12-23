import { readFile } from "node:fs/promises";

import { describe, expect, it, vi } from "vitest";

import { ApiError, createApiClient } from "../../public/js/api-client.js";
import { buildRecordPayload, buildResultInput } from "../../public/js/follow-up-form.js";
import { formatDateOnly, formatMoney, stateLabel } from "../../public/js/formatters.js";

function jsonResponse(data, { status = 200, correlationId = "correlation-ui" } = {}) {
  return new Response(JSON.stringify(status < 400
    ? { ok: true, data, correlationId }
    : { ok: false, error: data, correlationId }), {
    status,
    headers: { "content-type": "application/json", "x-correlation-id": correlationId },
  });
}

describe("internal UI exact-value formatting", () => {
  it("formats canonical decimal strings without IEEE-754 conversion", () => {
    expect(formatMoney("0.1")).toBe("Rp 0,1");
    expect(formatMoney("0.30000000000000000001")).toBe("Rp 0,30000000000000000001");
    expect(formatMoney("123456789012345678901234567890.12"))
      .toBe("Rp 123.456.789.012.345.678.901.234.567.890,12");
    expect(formatMoney("-1000.50")).toBe("-Rp 1.000,50");
    expect(formatMoney("1e+21")).toBe("—");
  });

  it("formats date-only values without constructing a browser Date", () => {
    expect(formatDateOnly("2026-10-01")).toBe("1 Okt 2026");
    expect(formatDateOnly("2026-13-01")).toBe("—");
    expect(formatDateOnly("01/10/2026")).toBe("—");
  });

  it("renders the server-provided PTP and verification distinctions", () => {
    expect(stateLabel({ operationalFlags: ["JANJI_BAYAR_HARI_INI"] })).toBe("Janji Bayar Hari Ini");
    expect(stateLabel({ operationalFlags: ["PTP_DATE_PASSED_OUTSTANDING"] }))
      .toBe("PTP Date Passed — Outstanding Remains");
    expect(stateLabel({ operationalFlags: [], verificationLate: true })).toBe("Verifikasi ERP terlambat");
    expect(stateLabel({ operationalFlags: [], verificationDue: true, nextCheckDate: null }))
      .toBe("Perlu verifikasi ERP sekarang");
  });
});

describe("follow-up form boundary", () => {
  it.each([
    ["NO_RESPONSE", {}],
    ["NO_CLEAR_RESPONSE", {}],
    ["PROMISE_TO_PAY", { promiseDate: "2026-10-05" }],
    ["CLAIMED_PAID", { nextCheckDate: "2026-10-02" }],
    ["DISPUTE_ISSUE", { continuedActionRequired: true, nextFollowUpDate: "2026-10-03" }],
    ["OTHER", { continuedActionRequired: false }],
  ])("preserves the six canonical outcomes and only applicable fields: %s", (outcome, fields) => {
    const result = buildResultInput({
      outcome,
      note: "  catatan aktual  ",
      promiseDate: "2026-10-05",
      nextCheckDate: "2026-10-02",
      continuedActionRequired: fields.continuedActionRequired,
      nextFollowUpDate: "2026-10-03",
    });
    expect(result).toEqual({ outcome, note: "catatan aktual", ...fields });
  });

  it("builds explicit per-invoice overrides and same-date proceed confirmation", () => {
    expect(buildRecordPayload({
      selectedInvoiceIds: ["INV-001", "INV-002"],
      defaultResult: { outcome: "NO_RESPONSE" },
      overrides: [{ invoiceId: "INV-002", outcome: "PROMISE_TO_PAY", promiseDate: "2026-10-07" }],
      proceed: true,
    })).toEqual({
      selectedInvoiceIds: ["INV-001", "INV-002"],
      defaultResult: { outcome: "NO_RESPONSE" },
      perInvoiceOverrides: [{ invoiceId: "INV-002", outcome: "PROMISE_TO_PAY", promiseDate: "2026-10-07" }],
      proceedAfterRecentWarning: true,
    });
  });

  it("does not derive next operational dates in the browser", () => {
    expect(buildResultInput({ outcome: "NO_RESPONSE" })).toEqual({ outcome: "NO_RESPONSE" });
    expect(buildResultInput({ outcome: "CLAIMED_PAID" })).toEqual({ outcome: "CLAIMED_PAID" });
  });
});

describe("API client integration boundary", () => {
  it("uses same-origin cookie credentials and reads the trusted session endpoint", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({
      state: "AUTHENTICATED", user: { userId: "u-1", role: "AR_ADMIN" }, capabilities: ["ERP_UPLOAD"],
    }));
    const api = createApiClient({ fetchImpl });
    await expect(api.session()).resolves.toMatchObject({ state: "AUTHENTICATED" });
    expect(fetchImpl).toHaveBeenCalledWith("/api/session", expect.objectContaining({
      method: "GET", credentials: "same-origin",
    }));
  });

  it("transitions through the unauthorized callback and preserves correlation ID", async () => {
    const onUnauthorized = vi.fn();
    const api = createApiClient({
      fetchImpl: async () => jsonResponse({ code: "AUTH_SESSION_REVOKED", message: "Authentication is required." }, {
        status: 401, correlationId: "expired-session",
      }),
      onUnauthorized,
    });
    await expect(api.dashboard()).rejects.toMatchObject({
      name: "ApiError", status: 401, code: "AUTH_SESSION_REVOKED", correlationId: "expired-session",
    });
    expect(onUnauthorized).toHaveBeenCalledOnce();
  });

  it("retains conflict details needed for explicit recent-follow-up confirmation", async () => {
    const api = createApiClient({ fetchImpl: async () => jsonResponse({
      code: "RECENT_FOLLOW_UP_WARNING",
      message: "Confirmation is required.",
      details: { businessDate: "2026-10-01", warnedInvoiceIds: ["INV-001"] },
    }, { status: 409 }) });
    await expect(api.recordFollowUp({})).rejects.toMatchObject({
      status: 409,
      code: "RECENT_FOLLOW_UP_WARNING",
      details: { businessDate: "2026-10-01", warnedInvoiceIds: ["INV-001"] },
    });
  });

  it("uploads the original File in multipart form and never parses XLSX in the client", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ candidateStatus: "PREPARED" }, { status: 201 }));
    const api = createApiClient({ fetchImpl });
    const file = new File([new Uint8Array([1, 2, 3])], "synthetic.xlsx");
    await api.prepareImport({
      file,
      snapshotDate: "2026-10-01",
      rangeStart: "2025-05-01",
      rangeEnd: "2026-10-01",
      rangeVerified: true,
    });
    const [, request] = fetchImpl.mock.calls[0];
    expect(request.body).toBeInstanceOf(FormData);
    expect(request.body.get("file")).toBe(file);
    expect(request.body.get("snapshotDate")).toBe("2026-10-01");
    expect(request.headers.get("content-type")).toBeNull();
  });

  it("raises a typed error for invalid non-envelope responses", async () => {
    const api = createApiClient({ fetchImpl: async () => new Response("not json", { status: 502 }) });
    await expect(api.dashboard()).rejects.toBeInstanceOf(ApiError);
  });
});

describe("reachable frontend authority guard", () => {
  it("does not load legacy browser parsing, sample fallback, storage, or direct WhatsApp paths", async () => {
    const paths = ["index.html", "public/app.js", "public/js/api-client.js", "public/js/follow-up-form.js"];
    const sources = (await Promise.all(paths.map((path) => readFile(path, "utf8")))).join("\n");
    expect(sources).not.toMatch(/JSZip|sample-data\.json|\/api\/import(?:[\"'`?]|$)|\/api\/invoices|\/api\/admin\/contacts/);
    expect(sources).not.toMatch(/localStorage|sessionStorage|IndexedDB|new Date\s*\(|Math\.round\s*\(|wa\.me/);
    expect(sources).not.toMatch(/vendor\/jszip/);
  });
});
