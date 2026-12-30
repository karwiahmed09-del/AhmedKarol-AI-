type SessionLookup = (headers: Headers) => Promise<{ user?: { id?: string; name?: string; email?: string } } | null>;

const json = (body: unknown, status = 200) => Response.json(body, {
  status,
  headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
});

function text(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

async function readJson(request: Request): Promise<Record<string, unknown> | null> {
  const length = Number(request.headers.get("content-length") || "0");
  if (length > 16_384) return null;
  try {
    const raw = await request.text();
    if (new TextEncoder().encode(raw).byteLength > 16_384) return null;
    const value = JSON.parse(raw);
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

async function currentUser(request: Request, getSession: SessionLookup): Promise<string | null> {
  const session = await getSession(request.headers);
  const id = session?.user?.id;
  return typeof id === "string" && id.length > 0 && id.length <= 128 ? id : null;
}

export async function handleOrganizations(
  request: Request,
  db: D1Database,
  getSession: SessionLookup,
): Promise<Response> {
  if (request.method !== "GET" && request.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const userId = await currentUser(request, getSession);
  if (!userId) return json({ error: "Authentication required" }, 401);

  if (request.method === "GET") {
    const rows = await db.prepare(
      `SELECT o.id, o.name, o.created_at, om.role
       FROM organizations o INNER JOIN organization_members om ON om.organization_id = o.id
       WHERE om.user_id = ? ORDER BY o.created_at ASC LIMIT 100`,
    ).bind(userId).all();
    return json({ data: rows.results });
  }

  const body = await readJson(request);
  if (!body) return json({ error: "Invalid JSON request" }, 400);
  const name = text(body.name, 160);
  if (name.length < 2) return json({ error: "Organization name must contain 2 to 160 characters" }, 400);

  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  // D1 batch executes the organization and owner membership as one transaction.
  await db.batch([
    db.prepare("INSERT INTO organizations (id, name, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?)")
      .bind(id, name, userId, now, now),
    db.prepare("INSERT INTO organization_members (id, organization_id, user_id, role, created_at) VALUES (?, ?, ?, 'owner', ?)")
      .bind(crypto.randomUUID(), id, userId, now),
    db.prepare("INSERT INTO subscriptions (organization_id, plan_code, status) VALUES (?, 'free', 'active')")
      .bind(id),
  ]);
  return json({ data: { id, name, role: "owner", created_at: now } }, 201);
}

export async function handleCompanyCapabilityProfile(
  request: Request,
  db: D1Database,
  organizationId: string,
  getSession: SessionLookup,
): Promise<Response> {
  if (request.method !== "GET" && request.method !== "PUT") return json({ error: "Method not allowed" }, 405);
  const userId = await currentUser(request, getSession);
  if (!userId) return json({ error: "Authentication required" }, 401);
  if (!organizationId || organizationId.length > 160) return json({ error: "Not found" }, 404);

  const membership = await db.prepare(
    "SELECT role FROM organization_members WHERE organization_id = ? AND user_id = ? LIMIT 1",
  ).bind(organizationId, userId).first<{ role: string }>();
  if (!membership) return json({ error: "Not found" }, 404);

  if (request.method === "GET") {
    const profile = await db.prepare(
      `SELECT company_name, sectors, operating_regions, keywords, capabilities,
              certifications, annual_turnover, turnover_currency, updated_at
       FROM bidlens_company_capabilities WHERE organization_id = ? LIMIT 1`,
    ).bind(organizationId).first();
    return json({ data: profile ?? null });
  }

  if (membership.role !== "owner" && membership.role !== "admin") {
    return json({ error: "Organization administrator permission required" }, 403);
  }
  const body = await readJson(request);
  if (!body) return json({ error: "Invalid JSON request" }, 400);
  const companyName = text(body.company_name, 180);
  if (companyName.length < 2) return json({ error: "Company name must contain 2 to 180 characters" }, 400);

  const values = [
    text(body.sectors, 4_000),
    text(body.operating_regions, 4_000),
    text(body.keywords, 8_000),
    text(body.capabilities, 8_000),
    text(body.certifications, 8_000),
    text(body.annual_turnover, 80) || null,
    text(body.turnover_currency, 3).toUpperCase() || "USD",
  ];
  if (!/^[A-Z]{3}$/.test(values[6] as string)) return json({ error: "Currency must be a three-letter ISO code" }, 400);
  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  await db.prepare(
    `INSERT INTO bidlens_company_capabilities
      (id, organization_id, created_by, company_name, sectors, operating_regions, keywords,
       capabilities, certifications, annual_turnover, turnover_currency, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(organization_id) DO UPDATE SET
       company_name = excluded.company_name, sectors = excluded.sectors,
       operating_regions = excluded.operating_regions, keywords = excluded.keywords,
       capabilities = excluded.capabilities, certifications = excluded.certifications,
       annual_turnover = excluded.annual_turnover, turnover_currency = excluded.turnover_currency,
       updated_at = excluded.updated_at`,
  ).bind(id, organizationId, userId, companyName, ...values, now, now).run();

  return json({ data: { company_name: companyName, sectors: values[0], operating_regions: values[1],
    keywords: values[2], capabilities: values[3], certifications: values[4],
    annual_turnover: values[5], turnover_currency: values[6], updated_at: now } });
}
