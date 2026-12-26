export interface Env {
  DB: D1Database;
  AI: Ai;
}

const json = (data: unknown, status = 200) =>
  Response.json(data, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "strict-origin-when-cross-origin",
    },
  });

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/health") {
      try {
        const result = await env.DB.prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name"
        ).all<{ name: string }>();
        return json({
          status: "ok",
          service: "bidlens-ai-cloudflare-dev",
          database: "connected",
          tables: result.results.length,
          runtime: "cloudflare-workers",
        });
      } catch {
        return json({ status: "degraded", database: "unavailable" }, 503);
      }
    }

    if (url.pathname === "/api/opportunities" && request.method === "GET") {
      const limit = Math.min(Math.max(Number(url.searchParams.get("limit") || 25), 1), 100);
      const cursor = Math.max(Number(url.searchParams.get("cursor") || 0), 0);
      try {
        const result = await env.DB.prepare(
          "SELECT id, source, source_id, title, buyer, category, region, published_at, deadline, estimated_value, url, summary, status, created_at FROM opportunities WHERE id > ? ORDER BY id ASC LIMIT ?"
        ).bind(cursor, limit).all();
        return json({ data: result.results, next_cursor: result.results.length === limit ? result.results[result.results.length - 1].id : null });
      } catch {
        return json({ error: "Opportunity query unavailable during migration bootstrap" }, 503);
      }
    }

    return json({ error: "Not found" }, 404);
  },
};
