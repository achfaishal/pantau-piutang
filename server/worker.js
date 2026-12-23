import { createD1ApplicationWorker } from "../src/server/d1-runtime.js";

export default {
  async fetch(request, env) {
    try {
      return await createD1ApplicationWorker(env).fetch(request);
    } catch {
      const correlationId = crypto.randomUUID();
      if (!new URL(request.url).pathname.startsWith("/api/") && env?.ASSETS?.fetch) {
        return env.ASSETS.fetch(request);
      }
      return new Response(JSON.stringify({ ok: false, error: {
        code: "RUNTIME_CONFIGURATION_ERROR",
        message: "The application runtime is not configured safely.",
      }, correlationId }), { status: 503, headers: {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
        "x-correlation-id": correlationId,
      } });
    }
  },
};
