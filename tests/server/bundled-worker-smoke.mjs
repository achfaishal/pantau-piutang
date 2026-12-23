import worker from "../../dist/server/index.js";

const origin = "https://pantau.example.internal";
const environment = Object.freeze({
  DB: Object.freeze({ prepare() { throw new Error("Unauthenticated smoke paths must not query D1."); } }),
  APP_ORIGIN: origin,
  BUSINESS_TIMEZONE: "Asia/Jakarta",
});

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const health = await worker.fetch(new Request(`${origin}/api/health`), environment);
assert(health.status === 200, `Expected configured health 200, received ${health.status}.`);
assert((await health.json()).data?.readiness === "configured", "Health did not report configured readiness.");

for (const path of ["/api/session", "/api/monitoring/dashboard", "/api/follow-ups/queue"]) {
  const response = await worker.fetch(new Request(`${origin}${path}`), environment);
  assert(response.status === 401, `Expected ${path} to require authentication; received ${response.status}.`);
}

const mutation = await worker.fetch(new Request(`${origin}/api/follow-ups`, {
  method: "POST",
  headers: { "content-type": "application/json", origin },
  body: "{}",
}), environment);
assert(mutation.status === 401, `Expected mutation to require authentication; received ${mutation.status}.`);

const unconfigured = await worker.fetch(new Request(`${origin}/api/health`), {});
assert(unconfigured.status === 503, `Expected unconfigured health 503, received ${unconfigured.status}.`);

console.log("Bundled Worker smoke PASS: configured health, protected routes, and fail-closed configuration.");
