type SessionLookup = (headers: Headers) => Promise<{ user?: { id?: string } } | null>;
const json = (data: unknown, status = 200) => Response.json(data, {
  status, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
});
const str = (value: unknown, max: number) => typeof value === "string" ? value.trim().slice(0, max) : "";
async function bodyOf(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const raw = await request.text();
    if (new TextEncoder().encode(raw).byteLength > 16_384) return null;
    const value = JSON.parse(raw);
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch { return null; }
}
async function userId(request: Request, session: SessionLookup): Promise<string | null> {
  const result = await session(request.headers);
  return typeof result?.user?.id === "string" && result.user.id ? result.user.id : null;
}

export async function handleSavedSearches(request: Request, db: D1Database, session: SessionLookup): Promise<Response> {
  const uid = await userId(request, session);
  if (!uid) return json({ error: "Authentication required" }, 401);
  const url = new URL(request.url);
  const organizationId = str(url.searchParams.get("organization_id"), 160);
  if (!organizationId) return json({ error: "organization_id is required" }, 400);
  const membership = await db.prepare(
    "SELECT role FROM organization_members WHERE organization_id = ? AND user_id = ? LIMIT 1",
  ).bind(organizationId, uid).first<{ role: string }>();
  if (!membership) return json({ error: "Not found" }, 404);

  if (request.method === "GET") {
    const rows = await db.prepare(
      `SELECT id, created_by, name, query, region, filters, is_active, created_at, updated_at
       FROM saved_searches WHERE organization_id = ? ORDER BY updated_at DESC LIMIT 100`,
    ).bind(organizationId).all();
    return json({ data: rows.results });
  }
  if (request.method === "POST") {
    const body = await bodyOf(request);
    if (!body) return json({ error: "Invalid JSON request" }, 400);
    const name = str(body.name, 120), query = str(body.query, 500), region = str(body.region, 160);
    if (name.length < 2) return json({ error: "Search name must contain 2 to 120 characters" }, 400);
    const filters = body.filters ?? {};
    if (!filters || typeof filters !== "object" || Array.isArray(filters)) return json({ error: "filters must be an object" }, 400);
    const serialized = JSON.stringify(filters);
    if (serialized.length > 8_000) return json({ error: "Search filters are too large" }, 413);
    const id = crypto.randomUUID(), now = new Date().toISOString();
    await db.prepare(
      `INSERT INTO saved_searches (id, organization_id, created_by, name, query, region, filters, is_active, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
    ).bind(id, organizationId, uid, name, query, region, serialized, now, now).run();
    return json({ data: { id, organization_id: organizationId, name, query, region, filters, is_active: 1, created_at: now, updated_at: now } }, 201);
  }
  if (request.method === "PUT") {
    const id = str(url.searchParams.get("id"), 160);
    if (!id) return json({ error: "id is required" }, 400);
    const body = await bodyOf(request);
    if (!body) return json({ error: "Invalid JSON request" }, 400);
    const name = str(body.name, 120), query = str(body.query, 500), region = str(body.region, 160);
    if (name.length < 2) return json({ error: "Search name must contain 2 to 120 characters" }, 400);
    const filters = body.filters ?? {};
    if (!filters || typeof filters !== "object" || Array.isArray(filters)) return json({ error: "filters must be an object" }, 400);
    const serialized = JSON.stringify(filters);
    if (serialized.length > 8_000) return json({ error: "Search filters are too large" }, 413);
    const isAdmin = ["owner", "admin", "organization_admin"].includes(membership.role.toLowerCase());
    const now = new Date().toISOString();
    const result = await db.prepare(
      "UPDATE saved_searches SET name = ?, query = ?, region = ?, filters = ?, updated_at = ? " +
      "WHERE id = ? AND organization_id = ? AND (created_by = ? OR ? = 1)",
    ).bind(name, query, region, serialized, now, id, organizationId, uid, isAdmin ? 1 : 0).run();
    return json({ success: (result.meta?.changes ?? 0) > 0 });
  }
  if (request.method === "DELETE") {
    const id = str(url.searchParams.get("id"), 160);
    if (!id) return json({ error: "id is required" }, 400);
    const isAdmin = ["owner", "admin", "organization_admin"].includes(membership.role.toLowerCase());
    const result = await db.prepare(
      "DELETE FROM saved_searches WHERE id = ? AND organization_id = ? AND (created_by = ? OR ? = 1)",
    ).bind(id, organizationId, uid, isAdmin ? 1 : 0).run();
    return json({ success: (result.meta?.changes ?? 0) > 0 });
  }
  return json({ error: "Method not allowed" }, 405);
}

export async function handleNotificationPreferences(request: Request, db: D1Database, session: SessionLookup): Promise<Response> {
  if (request.method !== "GET" && request.method !== "PUT") return json({ error: "Method not allowed" }, 405);
  const uid = await userId(request, session);
  if (!uid) return json({ error: "Authentication required" }, 401);
  if (request.method === "GET") {
    const value = await db.prepare(
      "SELECT email_enabled, frequency, updated_at FROM notification_preferences WHERE user_id = ? LIMIT 1",
    ).bind(uid).first();
    return json({ data: value ?? { email_enabled: 1, frequency: "daily" } });
  }
  const body = await bodyOf(request);
  if (!body) return json({ error: "Invalid JSON request" }, 400);
  const emailEnabled = body.email_enabled === true || body.email_enabled === 1 ? 1 :
    body.email_enabled === false || body.email_enabled === 0 ? 0 : null;
  const frequency = str(body.frequency, 20);
  if (emailEnabled === null || !["instant", "daily", "weekly", "never"].includes(frequency)) {
    return json({ error: "Invalid notification preferences" }, 400);
  }
  const now = new Date().toISOString();
  await db.prepare(
    `INSERT INTO notification_preferences (user_id, email_enabled, frequency, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET email_enabled = excluded.email_enabled,
       frequency = excluded.frequency, updated_at = excluded.updated_at`,
  ).bind(uid, emailEnabled, frequency, now, now).run();
  return json({ data: { email_enabled: emailEnabled, frequency, updated_at: now } });
}
