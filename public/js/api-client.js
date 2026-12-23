export class ApiError extends Error {
  constructor({ status, code, message, details, correlationId }) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
    this.correlationId = correlationId;
  }
}

export function createApiClient({ fetchImpl = globalThis.fetch, onUnauthorized = () => {} } = {}) {
  async function request(path, options = {}) {
    const headers = new Headers(options.headers);
    headers.set("accept", "application/json");
    let body = options.body;
    if (options.json !== undefined) {
      headers.set("content-type", "application/json");
      body = JSON.stringify(options.json);
    }
    const response = await fetchImpl(path, {
      method: options.method ?? "GET",
      credentials: "same-origin",
      headers,
      ...(body === undefined ? {} : { body }),
    });
    let envelope;
    try {
      envelope = await response.json();
    } catch {
      envelope = null;
    }
    if (!response.ok || envelope?.ok !== true) {
      const error = new ApiError({
        status: response.status,
        code: envelope?.error?.code ?? "INVALID_API_RESPONSE",
        message: envelope?.error?.message ?? "Respons server tidak dapat diproses.",
        details: envelope?.error?.details,
        correlationId: envelope?.correlationId ?? response.headers.get("x-correlation-id"),
      });
      if (response.status === 401) onUnauthorized(error);
      throw error;
    }
    return envelope.data;
  }

  return Object.freeze({
    session: () => request("/api/session"),
    dashboard: () => request("/api/monitoring/dashboard"),
    customerInvoices: (customerId, overdueOnly = false) => request(
      `/api/monitoring/customers/${encodeURIComponent(customerId)}?overdueOnly=${overdueOnly}`,
    ),
    followUpQueue: () => request("/api/follow-ups/queue"),
    contact: (customerId) => request(`/api/customers/${encodeURIComponent(customerId)}/collection-contact`),
    replaceContact: (customerId, input) => request(`/api/customers/${encodeURIComponent(customerId)}/collection-contact`, {
      method: "PUT", json: input,
    }),
    prepareImport({ file, snapshotDate, rangeStart, rangeEnd, rangeVerified }) {
      const form = new FormData();
      form.set("file", file);
      form.set("snapshotDate", snapshotDate);
      if (rangeStart || rangeEnd || rangeVerified) {
        form.set("declaredExportRangeStart", rangeStart ?? "");
        form.set("declaredExportRangeEnd", rangeEnd ?? "");
        form.set("declaredExportRangeVerified", rangeVerified ? "true" : "false");
      }
      return request("/api/imports/prepare", { method: "POST", body: form });
    },
    confirmImport(attemptId, input) {
      return request(`/api/imports/${encodeURIComponent(attemptId)}/confirm`, { method: "POST", json: input });
    },
    recordFollowUp: (input) => request("/api/follow-ups", { method: "POST", json: input }),
    correctFollowUp: (activityId, input) => request(`/api/follow-ups/${encodeURIComponent(activityId)}/corrections`, {
      method: "POST", json: input,
    }),
    whatsappPreview: (input) => request("/api/whatsapp/preview", { method: "POST", json: input }),
    whatsappLink: (input) => request("/api/whatsapp/link", { method: "POST", json: input }),
  });
}
