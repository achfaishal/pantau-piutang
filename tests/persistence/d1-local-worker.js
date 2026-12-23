export default {
  async fetch(_request, env) {
    const result = await env.DB.prepare("SELECT 1 AS ok").first();
    return Response.json(result);
  },
};
