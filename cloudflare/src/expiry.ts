export interface ExpiryDatabase {
  prepare(sql: string): {
    bind(...values: string[]): {
      run(): Promise<{ meta?: { changes?: number } }>;
    };
  };
}

/**
 * Close only open notices whose valid deadline has passed.
 * Date-only deadlines remain open through the stated calendar day.
 * ISO timestamps are compared as instants, including their UTC offsets.
 * Missing or malformed deadlines are left untouched for manual review.
 */
export async function closeExpiredOpportunities(
  db: ExpiryDatabase,
  now = new Date(),
  source?: string,
): Promise<number> {
  const timestamp = now.toISOString();
  const sourceClause = source ? " AND source = ?" : "";
  const result = await db.prepare(`
    UPDATE opportunities
    SET status = 'closed'
    WHERE status = 'open'
      AND deadline IS NOT NULL
      AND trim(deadline) <> ''
      AND (
        (
          length(trim(deadline)) = 10
          AND date(trim(deadline)) IS NOT NULL
          AND date(trim(deadline)) < date(?)
        )
        OR
        (
          length(trim(deadline)) > 10
          AND datetime(trim(deadline)) IS NOT NULL
          AND datetime(trim(deadline)) < datetime(?)
        )
      )
  ` + sourceClause).bind(...(source ? [timestamp, timestamp, source] : [timestamp, timestamp])).run();

  return Number(result.meta?.changes ?? 0);
}
