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
