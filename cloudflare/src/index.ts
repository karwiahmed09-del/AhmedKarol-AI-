export interface Env {
  DB: D1Database;
}

const json = (data: unknown, status = 200) =>
  Response.json(data, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "strict-origin-when-cross-origin",
      "X-Frame-Options": "DENY",
    },
  });

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/health") {
      try {
        await env.DB.prepare("SELECT 1").first();
        return json({ status: "ok", service: "bidlens-ai-cloudflare-dev", database: "connected", runtime: "cloudflare-workers" });
      } catch {
        return json({ status: "degraded", database: "unavailable" }, 503);
      }
    }
    // Business routes stay closed until authentication and tenant authorization tests pass.
    return json({ error: "Not found" }, 404);
  },
};
