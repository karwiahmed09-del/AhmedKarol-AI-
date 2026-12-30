type SessionLookup = (headers: Headers) => Promise<{ user?: { id?: string } } | null>;
const json = (data: unknown, status = 200) => Response.json(data, {
  status, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
});
const stringValue = (value: unknown, max: number) => typeof value === "string" ? value.trim().slice(0, max) : "";

export async function handleAlertEvents(request: Request, db: D1Database, session: SessionLookup): Promise<Response> {
  if (request.method !== "GET" && request.method !== "PATCH") return json({ error: "Method not allowed" }, 405);
  const current = await session(request.headers);
  const uid = current?.user?.id;
  if (typeof uid !== "string" || !uid) return json({ error: "Authentication required" }, 401);

  const url = new URL(request.url);
  const organizationId = stringValue(url.searchParams.get("organization_id"), 160);
  if (!organizationId) return json({ error: "organization_id is required" }, 400);
  const member = await db.prepare(
    "SELECT 1 AS allowed FROM organization_members WHERE organization_id = ? AND user_id = ? LIMIT 1",
  ).bind(organizationId, uid).first();
  if (!member) return json({ error: "Not found" }, 404);

  if (request.method === "GET") {
    const unreadOnly = url.searchParams.get("unread") === "true";
    const limitRaw = Number(url.searchParams.get("limit") || "30");
    const limit = Number.isSafeInteger(limitRaw) ? Math.max(1, Math.min(limitRaw, 100)) : 30;
    const rows = await db.prepare(
      `SELECT id, opportunity_id, title, body, source_url, read_at, created_at
       FROM alert_events WHERE organization_id = ? AND user_id = ?
       ${unreadOnly ? "AND read_at IS NULL" : ""}
       ORDER BY created_at DESC LIMIT ?`,
    ).bind(organizationId, uid, limit).all();
    return json({ data: rows.results });
  }

  let body: Record<string, unknown>;
  try {
    const raw = await request.text();
    if (new TextEncoder().encode(raw).byteLength > 4_096) return json({ error: "Request too large" }, 413);
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return json({ error: "Invalid JSON request" }, 400);
    body = parsed as Record<string, unknown>;
  } catch { return json({ error: "Invalid JSON request" }, 400); }

  const id = stringValue(body.id, 160);
  const markAll = body.mark_all_read === true;
  if (!id && !markAll) return json({ error: "An alert id or mark_all_read is required" }, 400);
  const readAt = new Date().toISOString();
  const result = markAll
    ? await db.prepare("UPDATE alert_events SET read_at = ? WHERE organization_id = ? AND user_id = ? AND read_at IS NULL")
        .bind(readAt, organizationId, uid).run()
    : await db.prepare("UPDATE alert_events SET read_at = ? WHERE id = ? AND organization_id = ? AND user_id = ?")
        .bind(readAt, id, organizationId, uid).run();
  return json({ success: (result.meta?.changes ?? 0) > 0, read_at: readAt });
}
