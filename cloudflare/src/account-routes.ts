type SessionLookup = (headers: Headers) => Promise<{ user?: { id?: string; email?: string; name?: string } } | null>;

const json = (data: unknown, status = 200) => Response.json(data, {
  status, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
});

async function currentUser(request: Request, session: SessionLookup): Promise<{ id: string; email: string } | Response> {
  const result = await session(request.headers);
  const id = result?.user?.id;
  const email = result?.user?.email;
  if (!id || !email) return json({ error: "Authentication required" }, 401);
  return { id, email };
}

async function bodyOf(request: Request): Promise<Record<string, unknown> | null> {
  const declared = request.headers.get("content-length");
  if (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > 4_096)) return null;
  if (!request.body) return null;
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > 4_096) { try { await reader.cancel(); } catch { /* bounded */ } return null; }
      chunks.push(value);
    }
  } catch { return null; }
  finally { reader.releaseLock(); }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  try {
    const value = JSON.parse(new TextDecoder().decode(bytes));
    return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
  } catch { return null; }
}

export async function handleUserProfile(request: Request, db: D1Database, session: SessionLookup): Promise<Response> {
  if (request.method !== "GET" && request.method !== "PUT") return json({ error: "Method not allowed" }, 405);
  const user = await currentUser(request, session);
  if (user instanceof Response) return user;
  if (request.method === "GET") {
    const row = await db.prepare(
      'SELECT u.id, u.name, u.email, u.emailVerified, p.full_name FROM "user" u ' +
      "LEFT JOIN user_profiles p ON p.id = u.id WHERE u.id = ? LIMIT 1",
    ).bind(user.id).first();
    return json({ data: row ?? null });
  }
  const body = await bodyOf(request);
  const name = typeof body?.name === "string" ? body.name.trim().slice(0, 120) : "";
  if (name.length < 2) return json({ error: "Name must contain 2 to 120 characters" }, 400);
  const now = new Date().toISOString();
  await db.batch([
    db.prepare('UPDATE "user" SET name = ?, updatedAt = ? WHERE id = ?').bind(name, Date.now(), user.id),
    db.prepare(
      "INSERT INTO user_profiles (id, full_name, created_at, updated_at) VALUES (?, ?, ?, ?) " +
      "ON CONFLICT(id) DO UPDATE SET full_name = excluded.full_name, updated_at = excluded.updated_at",
    ).bind(user.id, name, now, now),
  ]);
  return json({ data: { id: user.id, email: user.email, name, full_name: name } });
}

export async function handlePublicPlans(request: Request, db: D1Database): Promise<Response> {
  if (request.method !== "GET") return json({ error: "Method not allowed" }, 405);
  const result = await db.prepare(
    "SELECT code, display_name, monthly_price_usd, features FROM plan_catalog WHERE is_public = 1 ORDER BY monthly_price_usd ASC, code ASC LIMIT 20",
  ).bind().all<{ code: string; display_name: string; monthly_price_usd: string | null; features: string }>();
  const plans = result.results.map((plan) => {
    let features: unknown = [];
    try { features = JSON.parse(plan.features || "[]"); } catch { features = []; }
    return { ...plan, features: Array.isArray(features) ? features : [] };
  });
  return json({ data: plans });
}

export async function handleOrganizationSubscription(
  request: Request,
  db: D1Database,
  organizationId: string,
  session: SessionLookup,
): Promise<Response> {
  if (request.method !== "GET") return json({ error: "Method not allowed" }, 405);
  const user = await currentUser(request, session);
  if (user instanceof Response) return user;
  const member = await db.prepare(
    "SELECT 1 AS allowed FROM organization_members WHERE organization_id = ? AND user_id = ? LIMIT 1",
  ).bind(organizationId, user.id).first();
  if (!member) return json({ error: "Not found" }, 404);
  const row = await db.prepare(
    "SELECT s.plan_code, s.status, s.current_period_end, p.display_name, p.monthly_price_usd, p.features " +
    "FROM subscriptions s INNER JOIN plan_catalog p ON p.code = s.plan_code " +
    "WHERE s.organization_id = ? LIMIT 1",
  ).bind(organizationId).first<{ plan_code: string; status: string; current_period_end: string | null; display_name: string; monthly_price_usd: string | null; features: string }>();
  if (!row) return json({ data: { plan_code: "free", status: "active", current_period_end: null, display_name: "Free", monthly_price_usd: "0", features: [] } });
  let features: unknown = [];
  try { features = JSON.parse(row.features || "[]"); } catch { features = []; }
  return json({ data: { ...row, features: Array.isArray(features) ? features : [] } });
}
