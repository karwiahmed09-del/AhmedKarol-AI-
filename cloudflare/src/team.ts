type SessionLookup = (headers: Headers) => Promise<{ user?: { id?: string; email?: string } } | null>;

const json = (data: unknown, status = 200) => Response.json(data, {
  status, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
});

async function readBody(request: Request): Promise<Record<string, unknown> | null> {
  const declared = request.headers.get("content-length");
  if (declared !== null && (!/^\\d+$/.test(declared) || Number(declared) > 4_096)) return null;
  if (!request.body) return null;
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > 4_096) {
        try { await reader.cancel(); } catch { /* size bound remains enforced */ }
        return null;
      }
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

function isAdmin(role: string): boolean {
  return ["owner", "admin", "organization_admin"].includes(role.toLowerCase());
}

async function sha256(value: string): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function inviteToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

async function access(
  request: Request,
  db: D1Database,
  organizationId: string,
  session: SessionLookup,
): Promise<{ userId: string; email: string; role: string } | Response> {
  const current = await session(request.headers);
  const userId = current?.user?.id;
  const email = current?.user?.email;
  if (!userId || !email) return json({ error: "Authentication required" }, 401);
  if (!/^[A-Za-z0-9_-]{1,160}$/.test(organizationId)) return json({ error: "Not found" }, 404);
  const membership = await db.prepare(
    "SELECT role FROM organization_members WHERE organization_id = ? AND user_id = ? LIMIT 1",
  ).bind(organizationId, userId).first<{ role: string }>();
  if (!membership) return json({ error: "Not found" }, 404);
  return { userId, email: email.trim().toLowerCase(), role: membership.role };
}

export async function handleOrganizationTeam(
  request: Request,
  db: D1Database,
  organizationId: string,
  invitationId: string | null,
  memberUserId: string | null,
  session: SessionLookup,
  appUrl?: string,
): Promise<Response> {
  const current = await access(request, db, organizationId, session);
  if (current instanceof Response) return current;

  if (!invitationId && !memberUserId && request.method === "GET") {
    const [members, invitations] = await Promise.all([
      db.prepare(
        `SELECT om.user_id, om.role, om.created_at, u.email, u.name
         FROM organization_members om INNER JOIN "user" u ON u.id = om.user_id
         WHERE om.organization_id = ? ORDER BY om.created_at ASC LIMIT 100`,
      ).bind(organizationId).all(),
      db.prepare(
        "SELECT id, email, role, expires_at, created_at FROM organization_invitations " +
        "WHERE organization_id = ? AND accepted_at IS NULL AND expires_at > ? ORDER BY created_at DESC LIMIT 100",
      ).bind(organizationId, new Date().toISOString()).all(),
    ]);
    return json({ data: { members: members.results, invitations: invitations.results } });
  }

  if (!isAdmin(current.role)) return json({ error: "Organization administrator permission required" }, 403);

  if (!invitationId && !memberUserId && request.method === "POST") {
    const body = await readBody(request);
    if (!body) return json({ error: "Invalid JSON request" }, 400);
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    const role = typeof body.role === "string" ? body.role.trim().toLowerCase() : "member";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 320) {
      return json({ error: "A valid email address is required" }, 400);
    }
    if (role !== "member" && role !== "admin") return json({ error: "Invited role must be member or admin" }, 400);
    const existing = await db.prepare(
      'SELECT 1 AS present FROM organization_members om INNER JOIN "user" u ON u.id = om.user_id WHERE om.organization_id = ? AND lower(u.email) = ? LIMIT 1',
    ).bind(organizationId, email).first();
    if (existing) return json({ error: "This user is already a member" }, 409);
    const active = await db.prepare(
      "SELECT 1 AS present FROM organization_invitations WHERE organization_id = ? AND lower(email) = ? AND accepted_at IS NULL AND expires_at > ? LIMIT 1",
    ).bind(organizationId, email, new Date().toISOString()).first();
    if (active) return json({ error: "An active invitation already exists for this email" }, 409);

    const token = inviteToken();
    const tokenHash = await sha256(token);
    const id = crypto.randomUUID();
    const createdAt = new Date().toISOString();
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
    await db.prepare(
      "INSERT INTO organization_invitations (id, organization_id, email, role, token_hash, invited_by, expires_at, created_at) " +
      "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    ).bind(id, organizationId, email, role, tokenHash, current.userId, expiresAt, createdAt).run();
    let inviteUrl: string | null = null;
    try { if (appUrl) inviteUrl = new URL("/app?invite=" + encodeURIComponent(token), appUrl).toString(); } catch { /* omit invalid configured URL */ }
    return json({ data: { id, email, role, expires_at: expiresAt, invite_url: inviteUrl } }, 201);
  }

  if (invitationId && request.method === "DELETE") {
    const result = await db.prepare(
      "DELETE FROM organization_invitations WHERE id = ? AND organization_id = ? AND accepted_at IS NULL",
    ).bind(invitationId, organizationId).run();
    return json({ success: (result.meta?.changes ?? 0) > 0 });
  }

  if (memberUserId && request.method === "DELETE") {
    if (memberUserId === current.userId) return json({ error: "Use workspace ownership transfer before leaving as an administrator" }, 409);
    const target = await db.prepare(
      "SELECT role FROM organization_members WHERE organization_id = ? AND user_id = ? LIMIT 1",
    ).bind(organizationId, memberUserId).first<{ role: string }>();
    if (!target) return json({ success: false });
    if (target.role.toLowerCase() === "owner") return json({ error: "The workspace owner cannot be removed" }, 409);
    const result = await db.prepare(
      "DELETE FROM organization_members WHERE organization_id = ? AND user_id = ? AND role <> 'owner'",
    ).bind(organizationId, memberUserId).run();
    return json({ success: (result.meta?.changes ?? 0) > 0 });
  }

  return json({ error: "Method not allowed" }, 405);
}

export async function acceptOrganizationInvitation(
  request: Request,
  db: D1Database,
  session: SessionLookup,
): Promise<Response> {
  if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const current = await session(request.headers);
  const userId = current?.user?.id;
  const email = current?.user?.email?.trim().toLowerCase();
  if (!userId || !email) return json({ error: "Authentication required" }, 401);
  const body = await readBody(request);
  const token = typeof body?.token === "string" ? body.token.trim() : "";
  if (!/^[A-Za-z0-9_-]{32,64}$/.test(token)) return json({ error: "Invalid invitation token" }, 400);
  const tokenHash = await sha256(token);
  const now = new Date().toISOString();
  const invitation = await db.prepare(
    "SELECT id, organization_id, role FROM organization_invitations " +
    "WHERE token_hash = ? AND lower(email) = ? AND accepted_at IS NULL AND expires_at > ? LIMIT 1",
  ).bind(tokenHash, email, now).first<{ id: string; organization_id: string; role: string }>();
  if (!invitation) return json({ error: "Invitation is invalid, expired, or addressed to another account" }, 404);

  await db.batch([
    db.prepare(
      "INSERT INTO organization_members (id, organization_id, user_id, role, created_at) " +
      "SELECT ?, organization_id, ?, role, ? FROM organization_invitations " +
      "WHERE id = ? AND token_hash = ? AND lower(email) = ? AND accepted_at IS NULL AND expires_at > ? " +
      "ON CONFLICT(organization_id, user_id) DO NOTHING",
    ).bind(crypto.randomUUID(), userId, now, invitation.id, tokenHash, email, now),
    db.prepare(
      "UPDATE organization_invitations SET accepted_at = ? " +
      "WHERE id = ? AND token_hash = ? AND lower(email) = ? AND accepted_at IS NULL AND expires_at > ?",
    ).bind(now, invitation.id, tokenHash, email, now),
  ]);
  const member = await db.prepare(
    "SELECT role FROM organization_members WHERE organization_id = ? AND user_id = ? LIMIT 1",
  ).bind(invitation.organization_id, userId).first<{ role: string }>();
  if (!member) return json({ error: "Invitation could not be accepted" }, 409);
  return json({ data: { organization_id: invitation.organization_id, role: member.role } });
}
