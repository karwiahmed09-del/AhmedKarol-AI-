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

function boundedInteger(value: string | null, fallback: number, max: number): number {
  if (value === null || value.trim() === "") return fallback;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0) return fallback;
  return Math.min(parsed, max);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === "GET" && url.pathname === "/health") {
      try {
        await env.DB.prepare("SELECT 1").first();
        return json({
          status: "ok",
          service: "bidlens-ai-cloudflare-dev",
          database: "connected",
          runtime: "cloudflare-workers",
        });
      } catch {
        return json({ status: "degraded", database: "unavailable" }, 503);
      }
    }

    // Procurement notices are public records. Only this public dataset is exposed here;
    // all account, document, assessment, and organization routes remain closed.
    if (request.method === "GET" && url.pathname === "/api/opportunities") {
      try {
        const query = (url.searchParams.get("q") ?? "").trim().slice(0, 120);
        const region = (url.searchParams.get("region") ?? "").trim().slice(0, 80);
        const source = (url.searchParams.get("source") ?? "").trim().slice(0, 60);
        const limit = Math.max(1, boundedInteger(url.searchParams.get("limit"), 20, 50));
        const offset = boundedInteger(url.searchParams.get("offset"), 0, 10000);

        const where = `(? = '' OR instr(lower(title), lower(?)) > 0
          OR instr(lower(coalesce(buyer, '')), lower(?)) > 0
          OR instr(lower(coalesce(summary, '')), lower(?)) > 0)
          AND (? = '' OR lower(coalesce(region, '')) = lower(?))
          AND (? = '' OR source = ?)
          AND status IN ('open', 'review_required')`;
        const params = [query, query, query, query, region, region, source, source];

        const count = await env.DB.prepare(
          `SELECT COUNT(*) AS total FROM opportunities WHERE ${where}`,
        ).bind(...params).first<{ total: number }>();

        const rows = await env.DB.prepare(
          `SELECT id, source, source_id, title, buyer, category, region,
                  published_at, deadline, estimated_value, url, summary, status
           FROM opportunities WHERE ${where}
           ORDER BY published_at DESC, id DESC LIMIT ? OFFSET ?`,
        ).bind(...params, limit, offset).all();

        const total = Number(count?.total ?? 0);
        return json({
          data: rows.results,
          pagination: {
            total,
            limit,
            offset,
            has_more: offset + rows.results.length < total,
          },
          filters: { q: query, region, source },
        });
      } catch {
        return json({ error: "Unable to query public opportunities" }, 503);
      }
    }

    // Private business routes remain closed until authentication and tenant
    // authorization tests pass. Never expose user, organization or document rows.
    return json({ error: "Not found" }, 404);
  },
};
