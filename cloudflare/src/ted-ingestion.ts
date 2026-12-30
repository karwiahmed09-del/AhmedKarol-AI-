interface TedSyncState {
  windows_json: string | null;
  page_number: number;
  cycle_started_at: string | null;
  pages_processed: number;
  notices_processed: number;
  expected_notices: number;
}

interface TedNotice {
  source: "TED";
  source_id: string;
  title: string;
  buyer: string;
  category: string;
  region: string;
  published_at: string;
  deadline: string;
  estimated_value: string;
  url: string;
  summary: string;
  status: "open" | "closed" | "review_required";
}

interface TedPage {
  notices: Record<string, unknown>[];
  totalNoticeCount: number;
  iterationNextToken: string | null;
}

const TED_SEARCH_URL = "https://api.ted.europa.eu/v3/notices/search";
const TED_QUERY = "publication-date>=20161001 SORT BY publication-date DESC";
const TED_RECENT_QUERY = "publication-date>=today(-2) SORT BY publication-date DESC";
const TED_PAGE_SIZE = 250;
const TED_FIELDS = [
  "publication-number",
  "notice-title",
  "buyer-name",
  "buyer-country",
  "place-performance-country-proc",
  "publication-date",
  "deadline-receipt-tender-date-lot",
  "estimated-value-proc",
  "estimated-value-cur-proc",
  "classification-cpv",
  "description-proc",
  "additional-information",
];

function first(value: unknown): string {
  if (value == null) return "";
  if (Array.isArray(value)) return first(value[0]);
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    for (const key of ["eng", "en", "fra", "fre", "deu", "ita", "spa", "ara", "English"]) {
      if (record[key]) return first(record[key]);
    }
    const values = Object.values(record);
    return values.length ? first(values[0]) : "";
  }
  return String(value).trim();
}

function values(value: unknown): string[] {
  if (value == null) return [];
  if (Array.isArray(value)) return value.flatMap(values);
  if (typeof value === "object") return Object.values(value as Record<string, unknown>).flatMap(values);
  const text = String(value).trim();
  return text ? [text] : [];
}

export function normalizeTedDeadline(value: string): string {
  const trimmed = value.trim();
  const dateOnly = trimmed.match(/^(\d{4}-\d{2}-\d{2})(?:Z|[+-]\d{2}:?\d{2})?$/);
  return dateOnly ? dateOnly[1] : trimmed;
}

export function tedDeadlineTimestamp(value: string): number {
  const trimmed = value.trim();
  if (!trimmed) return Number.NaN;
  const dateOnly = trimmed.match(/^(\d{4}-\d{2}-\d{2})(?:Z|[+-]\d{2}:?\d{2})?$/);
  const normalized = dateOnly ? dateOnly[1] + "T23:59:59.999Z" : trimmed;
  const parsed = Date.parse(normalized);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

function selectTenderDeadline(value: unknown, now: Date): string {
  const candidates = values(value)
    .map(normalizeTedDeadline)
    .filter((candidate) => Number.isFinite(tedDeadlineTimestamp(candidate)));
  if (!candidates.length) return "";
  const future = candidates
    .filter((candidate) => tedDeadlineTimestamp(candidate) >= now.getTime())
    .sort((a, b) => tedDeadlineTimestamp(a) - tedDeadlineTimestamp(b));
  if (future.length) return future[0];
  return candidates.sort((a, b) => tedDeadlineTimestamp(b) - tedDeadlineTimestamp(a))[0];
}

function normalizeTedNotice(item: Record<string, unknown>, now: Date): TedNotice | null {
  const id = first(item["publication-number"]);
  if (!id) return null;

  const deadline = selectTenderDeadline(
    item["deadline-receipt-tender-date-lot"] ?? item.deadline,
    now,
  );
  const deadlineTimestamp = deadline ? tedDeadlineTimestamp(deadline) : Number.NaN;
  const status: TedNotice["status"] = !deadline || !Number.isFinite(deadlineTimestamp)
    ? "review_required"
    : deadlineTimestamp >= now.getTime()
      ? "open"
      : "closed";

  const estimatedValue = first(item["estimated-value-proc"]);
  const currency = first(item["estimated-value-cur-proc"]);
  const value = estimatedValue
    ? estimatedValue + (currency ? " " + currency : "")
    : "";

  const cpv = Array.from(new Set(values(item["classification-cpv"]))).join(", ");
  const description = first(item["description-proc"]) || first(item["additional-information"]);

  return {
    source: "TED",
    source_id: id,
    title: first(item["notice-title"]) || "TED notice " + id,
    buyer: first(item["buyer-name"]),
    category: cpv.slice(0, 500),
    region: first(item["place-performance-country-proc"]) || first(item["buyer-country"]),
    published_at: first(item["publication-date"]),
    deadline,
    estimated_value: value.slice(0, 120),
    url: "https://ted.europa.eu/en/notice/" + encodeURIComponent(id),
    summary: (description || "Public TED notice. Verify the official notice and all lot deadlines before bidding.").slice(0, 2000),
    status,
  };
}

function parseTedCursor(value: string | null, query: string): string | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const cursor = parsed as Record<string, unknown>;
    if (cursor.query !== query) return null;
    const token = cursor.iterationNextToken;
    return typeof token === "string" && token.length > 0 ? token : null;
  } catch {
    return null;
  }
}

async function fetchTedPage(
  fetcher: typeof fetch,
  iterationNextToken: string | null,
  query = TED_QUERY,
): Promise<TedPage> {
  const body: Record<string, unknown> = {
    query,
    fields: TED_FIELDS,
    limit: TED_PAGE_SIZE,
    scope: "ACTIVE",
    checkQuerySyntax: false,
    paginationMode: "ITERATION",
    onlyLatestVersions: true,
  };
  if (iterationNextToken) body.iterationNextToken = iterationNextToken;

  let lastError: unknown;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      const response = await fetcher(TED_SEARCH_URL, {
        method: "POST",
        headers: {
          "Accept": "application/json",
          "Content-Type": "application/json",
          "User-Agent": "BidLensAI/1.0",
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(30_000),
      });

      if (response.ok) {
        const payload = await response.json() as Record<string, unknown>;
        if (payload.timedOut === true) throw new Error("TED Search API timed out the query.");
        if (!Array.isArray(payload.notices)) throw new Error("TED Search API returned an invalid notices collection.");
        const notices = payload.notices.filter(
          (value): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value),
        );
        const totalNoticeCount = Math.max(0, Number(payload.totalNoticeCount || 0));
        const nextToken = typeof payload.iterationNextToken === "string" && payload.iterationNextToken.length > 0
          ? payload.iterationNextToken
          : null;
        return { notices, totalNoticeCount, iterationNextToken: nextToken };
      }

      const responseBody = (await response.text()).slice(0, 500);
      const retryable = [429, 500, 502, 503, 504].includes(response.status);
      const retryAfter = response.headers.get("retry-after") || "";
      if (!retryable || attempt === 3) {
        lastError = new Error("TED Search API HTTP " + response.status +
          (retryAfter ? " (retry-after=" + retryAfter + ")" : "") + ": " + responseBody);
        break;
      }

      const retrySeconds = Number(retryAfter);
      const retryDate = Date.parse(retryAfter);
      const retryDelay = Number.isFinite(retrySeconds) && retrySeconds > 0
        ? retrySeconds * 1000
        : Number.isFinite(retryDate) && retryDate > Date.now()
          ? retryDate - Date.now()
          : response.status === 429 ? 5_000 * (2 ** attempt) : 1_000 * (2 ** attempt);
      await new Promise((resolve) => setTimeout(resolve, Math.min(60_000, retryDelay)));
    } catch (error) {
      lastError = error;
      if (attempt === 3) break;
      await new Promise((resolve) => setTimeout(resolve, Math.min(8_000, 1_000 * (2 ** attempt))));
    }
  }

  throw new Error("TED Search API request failed: " + String(lastError).slice(0, 700));
}

export async function syncTedOpportunities(
  db: D1Database,
  now = new Date(),
  fetcher: typeof fetch = fetch,
  maxPagesPerRun = 5,
): Promise<{
  status: "success" | "locked";
  pages_processed: number;
  notices_processed: number;
  cycle_completed: boolean;
  expected_notices: number;
}> {
  await db.prepare("INSERT OR IGNORE INTO ted_sync_state (id) VALUES (1)").run();
  const startedAt = now.toISOString();
  const initialLockUntil = new Date(now.getTime() + 12 * 60 * 1000).toISOString();
  const lock = await db.prepare(
    "UPDATE ted_sync_state SET lock_until = ?, last_started_at = ? " +
    "WHERE id = 1 AND (lock_until IS NULL OR lock_until < ?)"
  ).bind(initialLockUntil, startedAt, startedAt).run();

  if (Number(lock.meta?.changes ?? 0) !== 1) {
    return { status: "locked", pages_processed: 0, notices_processed: 0, cycle_completed: false, expected_notices: 0 };
  }

  let pagesProcessed = 0;
  let noticesProcessed = 0;
  let cycleCompleted = false;

  try {
    const state = await db.prepare(
      "SELECT windows_json, page_number, cycle_started_at, pages_processed, notices_processed, expected_notices " +
      "FROM ted_sync_state WHERE id = 1"
    ).first<TedSyncState>();

    const storedCursor = parseTedCursor(state?.windows_json ?? null, TED_QUERY);
    const hasStoredCursor = storedCursor !== null;
    let iterationNextToken = storedCursor;
    let cycleStartedAt = hasStoredCursor ? (state?.cycle_started_at || startedAt) : startedAt;
    let cyclePages = hasStoredCursor ? Number(state?.pages_processed || 0) : 0;
    let cycleNotices = hasStoredCursor ? Number(state?.notices_processed || 0) : 0;
    let expectedNotices = hasStoredCursor ? Number(state?.expected_notices || 0) : 0;
    let pageNumber = hasStoredCursor ? Math.max(1, Number(state?.page_number || 1)) : 1;
    const seenTokens = new Set<string>();

    const pageLimit = Math.max(1, Math.min(Number.isFinite(maxPagesPerRun) ? Math.floor(maxPagesPerRun) : 5, 20));
    for (let count = 0; count < pageLimit; count += 1) {
      const extendedLock = await db.prepare(
        "UPDATE ted_sync_state SET lock_until = ? WHERE id = 1 AND last_started_at = ?"
      ).bind(new Date(Date.now() + 12 * 60 * 1000).toISOString(), startedAt).run();
      if (Number(extendedLock.meta?.changes ?? 0) !== 1) {
        throw new Error("TED sync lease was lost before the next page.");
      }

      const page = await fetchTedPage(fetcher, iterationNextToken);
      const nextToken = page.iterationNextToken;
      if (nextToken && (nextToken === iterationNextToken || seenTokens.has(nextToken))) {
        throw new Error("TED Search API returned a repeated iteration token.");
      }
      if (cyclePages === 0) expectedNotices = page.totalNoticeCount;

      const normalized = page.notices
        .map((item) => normalizeTedNotice(item, now))
        .filter((item): item is TedNotice => item !== null);

      if (normalized.length) {
        const statements = normalized.map((item) => db.prepare(
          "INSERT INTO opportunities " +
          "(source, source_id, title, buyer, category, region, published_at, deadline, " +
          "estimated_value, url, summary, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) " +
          "ON CONFLICT(source, source_id) DO UPDATE SET " +
          "title = excluded.title, buyer = excluded.buyer, category = excluded.category, " +
          "region = excluded.region, published_at = excluded.published_at, deadline = excluded.deadline, " +
          "estimated_value = excluded.estimated_value, url = excluded.url, summary = excluded.summary, " +
          "status = excluded.status " +
          "WHERE opportunities.title IS NOT excluded.title OR opportunities.buyer IS NOT excluded.buyer " +
          "OR opportunities.category IS NOT excluded.category OR opportunities.region IS NOT excluded.region " +
          "OR opportunities.published_at IS NOT excluded.published_at OR opportunities.deadline IS NOT excluded.deadline " +
          "OR opportunities.estimated_value IS NOT excluded.estimated_value OR opportunities.url IS NOT excluded.url " +
          "OR opportunities.summary IS NOT excluded.summary OR opportunities.status IS NOT excluded.status"
        ).bind(
          item.source, item.source_id, item.title, item.buyer, item.category, item.region,
          item.published_at, item.deadline, item.estimated_value, item.url, item.summary, item.status,
        ));
        for (let offset = 0; offset < statements.length; offset += 100) {
          await db.batch(statements.slice(offset, offset + 100));
        }
        noticesProcessed += normalized.length;
        cycleNotices += normalized.length;
      }

      pagesProcessed += 1;
      cyclePages += 1;
      if (page.notices.length === 0 || !nextToken) {
        cycleCompleted = true;
        iterationNextToken = null;
        break;
      }

      seenTokens.add(nextToken);
      iterationNextToken = nextToken;
      pageNumber += 1;
      await db.prepare(
        "UPDATE ted_sync_state SET windows_json = ?, page_number = ?, cycle_started_at = ?, " +
        "pages_processed = ?, notices_processed = ?, expected_notices = ?, last_status = 'running', " +
        "last_error = NULL WHERE id = 1 AND last_started_at = ?"
      ).bind(
        JSON.stringify({ iterationNextToken, query: TED_QUERY }),
        pageNumber,
        cycleStartedAt,
        cyclePages,
        cycleNotices,
        expectedNotices,
        startedAt,
      ).run();
    }

    const finishedAt = new Date().toISOString();
    await db.prepare(
      "UPDATE ted_sync_state SET windows_json = ?, page_number = ?, cycle_started_at = ?, " +
      "pages_processed = ?, notices_processed = ?, expected_notices = ?, last_finished_at = ?, " +
      "last_cycle_completed_at = COALESCE(?, last_cycle_completed_at), last_status = 'success', " +
      "last_error = NULL, lock_until = NULL WHERE id = 1 AND last_started_at = ?"
    ).bind(
      cycleCompleted ? null : JSON.stringify({ iterationNextToken, query: TED_QUERY }),
      pageNumber,
      cycleCompleted ? null : cycleStartedAt,
      cyclePages,
      cycleNotices,
      expectedNotices,
      finishedAt,
      cycleCompleted ? finishedAt : null,
      startedAt,
    ).run();

    return {
      status: "success",
      pages_processed: pagesProcessed,
      notices_processed: noticesProcessed,
      cycle_completed: cycleCompleted,
      expected_notices: expectedNotices,
    };
  } catch (error) {
    await db.prepare(
      "UPDATE ted_sync_state SET last_finished_at = ?, last_status = 'error', " +
      "last_error = ?, lock_until = NULL WHERE id = 1 AND last_started_at = ?"
    ).bind(new Date().toISOString(), String(error).slice(0, 1000), startedAt).run();
    throw error;
  }
}


/**
 * Refreshes the newest two days from the first page on every scheduled run.
 * The historical backfill has its own resumable cursor in state row 1.
 * This pass uses state row 2 only for a lease and health telemetry; it never
 * resumes an old cursor, so newly published notices are not starved by backfill.
 */
export async function syncTedRecentOpportunities(
  db: D1Database,
  now = new Date(),
  fetcher: typeof fetch = fetch,
  maxPagesPerRun = 20,
): Promise<{
  status: "success" | "locked";
  pages_processed: number;
  notices_processed: number;
  cycle_completed: boolean;
  expected_notices: number;
}> {
  await db.prepare("INSERT OR IGNORE INTO ted_recent_sync_state (id) VALUES (1)").run();
  const startedAt = now.toISOString();
  const lockUntil = new Date(now.getTime() + 12 * 60 * 1000).toISOString();
  const lock = await db.prepare(
    "UPDATE ted_recent_sync_state SET lock_until = ?, last_started_at = ? " +
    "WHERE id = 1 AND (lock_until IS NULL OR lock_until < ?)",
  ).bind(lockUntil, startedAt, startedAt).run();
  if (Number(lock.meta?.changes ?? 0) !== 1) {
    return { status: "locked", pages_processed: 0, notices_processed: 0, cycle_completed: false, expected_notices: 0 };
  }

  let pagesProcessed = 0;
  let noticesProcessed = 0;
  let expectedNotices = 0;
  let nextToken: string | null = null;
  let cycleCompleted = false;
  const seenTokens = new Set<string>();
  const pageLimit = Math.max(1, Math.min(Number.isFinite(maxPagesPerRun) ? Math.floor(maxPagesPerRun) : 20, 20));

  try {
    for (let count = 0; count < pageLimit; count += 1) {
      const extended = await db.prepare(
        "UPDATE ted_recent_sync_state SET lock_until = ? WHERE id = 1 AND last_started_at = ?",
      ).bind(new Date(Date.now() + 12 * 60 * 1000).toISOString(), startedAt).run();
      if (Number(extended.meta?.changes ?? 0) !== 1) throw new Error("TED recent refresh lease was lost.");

      const page = await fetchTedPage(fetcher, nextToken, TED_RECENT_QUERY);
      if (pagesProcessed === 0) expectedNotices = page.totalNoticeCount;
      const next = page.iterationNextToken;
      if (next && (next === nextToken || seenTokens.has(next))) throw new Error("TED recent refresh returned a repeated iteration token.");

      const normalized = page.notices
        .map((item) => normalizeTedNotice(item, now))
        .filter((item): item is TedNotice => item !== null);
      if (normalized.length) {
        const statements = normalized.map((item) => db.prepare(
          "INSERT INTO opportunities " +
          "(source, source_id, title, buyer, category, region, published_at, deadline, estimated_value, url, summary, status) " +
          "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) " +
          "ON CONFLICT(source, source_id) DO UPDATE SET title = excluded.title, buyer = excluded.buyer, " +
          "category = excluded.category, region = excluded.region, published_at = excluded.published_at, " +
          "deadline = excluded.deadline, estimated_value = excluded.estimated_value, url = excluded.url, " +
          "summary = excluded.summary, status = excluded.status " +
          "WHERE opportunities.title IS NOT excluded.title OR opportunities.buyer IS NOT excluded.buyer " +
          "OR opportunities.category IS NOT excluded.category OR opportunities.region IS NOT excluded.region " +
          "OR opportunities.published_at IS NOT excluded.published_at OR opportunities.deadline IS NOT excluded.deadline " +
          "OR opportunities.estimated_value IS NOT excluded.estimated_value OR opportunities.url IS NOT excluded.url " +
          "OR opportunities.summary IS NOT excluded.summary OR opportunities.status IS NOT excluded.status",
        ).bind(
          item.source, item.source_id, item.title, item.buyer, item.category, item.region,
          item.published_at, item.deadline, item.estimated_value, item.url, item.summary, item.status,
        ));
        for (let offset = 0; offset < statements.length; offset += 100) {
          await db.batch(statements.slice(offset, offset + 100));
        }
        noticesProcessed += normalized.length;
      }

      pagesProcessed += 1;
      if (page.notices.length === 0 || !next) {
        cycleCompleted = true;
        nextToken = null;
        break;
      }
      seenTokens.add(next);
      nextToken = next;
    }

    const finishedAt = new Date().toISOString();
    await db.prepare(
      "UPDATE ted_recent_sync_state SET windows_json = ?, page_number = ?, cycle_started_at = ?, " +
      "pages_processed = ?, notices_processed = ?, expected_notices = ?, last_finished_at = ?, " +
      "last_cycle_completed_at = COALESCE(?, last_cycle_completed_at), last_status = ?, " +
      "last_error = NULL, lock_until = NULL WHERE id = 1 AND last_started_at = ?",
    ).bind(
      nextToken ? JSON.stringify({ iterationNextToken: nextToken, query: TED_RECENT_QUERY }) : null,
      pagesProcessed + 1,
      cycleCompleted ? null : startedAt,
      pagesProcessed,
      noticesProcessed,
      expectedNotices,
      finishedAt,
      cycleCompleted ? finishedAt : null,
      cycleCompleted ? "success" : "partial",
      startedAt,
    ).run();

    return { status: "success", pages_processed: pagesProcessed, notices_processed: noticesProcessed,
      cycle_completed: cycleCompleted, expected_notices: expectedNotices };
  } catch (error) {
    await db.prepare(
      "UPDATE ted_recent_sync_state SET last_finished_at = ?, last_status = 'error', " +
      "last_error = ?, lock_until = NULL WHERE id = 1 AND last_started_at = ?",
    ).bind(new Date().toISOString(), String(error).slice(0, 1000), startedAt).run();
    throw error;
  }
}
