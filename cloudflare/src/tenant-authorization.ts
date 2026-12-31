type SessionLookup = (headers: Headers) => Promise<{ user?: { id?: string } } | null>;

export async function findOrganizationMembership(
  db: Pick<D1Database, "prepare">,
  organizationId: string,
  userId: string,
): Promise<{ role: string } | null> {
  return db.prepare(
    `SELECT om.role
     FROM organization_members om
     INNER JOIN organizations o ON o.id = om.organization_id
     WHERE om.organization_id = ? AND om.user_id = ?
     LIMIT 1`,
  ).bind(organizationId, userId).first<{ role: string }>();
}

export async function resolveOrganizationAccess(
  db: Pick<D1Database, "prepare">,
  headers: Headers,
  organizationId: string,
  getSession: SessionLookup,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const session = await getSession(headers);
  const userId = session?.user?.id;
  if (!userId) return { status: 401, body: { error: "Authentication required" } };

  if (!organizationId || organizationId.length > 160) {
    return { status: 404, body: { error: "Not found" } };
  }

  const membership = await findOrganizationMembership(db, organizationId, userId);
  if (!membership) return { status: 404, body: { error: "Not found" } };

  return {
    status: 200,
    body: { authorized: true, organization_id: organizationId, role: membership.role },
  };
}


export async function listUserOrganizations(
  db: Pick<D1Database, "prepare">,
  headers: Headers,
  getSession: SessionLookup,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const session = await getSession(headers);
  const userId = session?.user?.id;
  if (!userId) return { status: 401, body: { error: "Authentication required" } };

  const organizations = await db.prepare(
    `SELECT o.id, o.name, om.role
     FROM organization_members om
     INNER JOIN organizations o ON o.id = om.organization_id
     WHERE om.user_id = ?
     ORDER BY o.name COLLATE NOCASE ASC, o.id ASC`,
  ).bind(userId).all<{ id: string; name: string; role: string }>();

  return {
    status: 200,
    body: { organizations: (organizations.results ?? []).map((organization) => ({ ...organization })) },
  };
}
