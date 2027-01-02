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

const TED_SEARCH_URLS = [
  "https://api.ted.europa.eu/v3/notices/search",
  "https://tedweb.api.ted.europa.eu/v3/notices/search",
] as const;
const TED_QUERY = "publication-date>=20161001";
const TED_PAGE_SIZE = 100;
const TED_FIELDS = [
  "publication-number",
  "notice-title",
  "buyer-name",
  "buyer-country",
  "place-of-performance-country-proc",
  "publication-date",
  "deadline-receipt-tender-date-lot",
  "deadline-receipt-request-date-lot",
  "estimated-value-proc",
  "estimated-value-cur-proc",
  "classification-cpv",
  "description-proc",
  "additional-information",
];

function unsupportedTedProjectionFields(responseBody: string): string[] | null {
  let message = "";
  try {
    const payload = JSON.parse(responseBody) as Record<string, unknown>;
    message = typeof payload.message === "string" ? payload.message : "";
  } catch {
    return null;
  }

  const marker = "supported values are:";
  const markerIndex = message.indexOf(marker);
  if (markerIndex < 0) return null;

  const rawSupportedText = message.slice(markerIndex + marker.length).trim();
  const supportedText = rawSupportedText.endsWith(")") ? rawSupportedText.slice(0, -1) : rawSupportedText;
  const supported = new Set(supportedText.split(",").map((field) => field.trim()).filter(Boolean));
  return TED_FIELDS.filter((field) => !supported.has(field));
}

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

function isRealTedDeadline(value: string): boolean {
  const year = Number(value.slice(0, 4));
  // TED uses far-future sentinel dates (notably 2099/2100) for open-ended
  // procedures. They are not actionable submission deadlines.
  return Number.isFinite(year) && year >= 1900 && year < 2090;
}

function selectTenderDeadline(tenderValue: unknown, requestValue: unknown, now: Date): string {
  const realTenderDeadlines = values(tenderValue)
    .map(normalizeTedDeadline)
    .filter((candidate) => isRealTedDeadline(candidate) &&
      Number.isFinite(tedDeadlineTimestamp(candidate)));
  // A request-to-participate deadline is a fallback for two-stage procedures
  // that do not publish a tender-submission deadline yet. Do not mix the two:
  // an expired request deadline must not be hidden by a later tender deadline.
  const candidates = realTenderDeadlines.length
    ? realTenderDeadlines
    : values(requestValue)
      .map(normalizeTedDeadline)
      .filter((candidate) => isRealTedDeadline(candidate) &&
        Number.isFinite(tedDeadlineTimestamp(candidate)));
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
    item["deadline-receipt-request-date-lot"],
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
    region: first(item["place-of-performance-country-proc"]) || first(item["buyer-country"]),
    published_at: first(item["publication-date"]),
    deadline,
    estimated_value: value.slice(0, 120),
    url: "https://ted.europa.eu/en/notice/" + encodeURIComponent(id),
    summary: (description || "Public TED notice. Verify the official notice and all lot deadlines before bidding.").slice(0, 2000),
    status,
  };
}

function parseTedCursor(value: string | null): string | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const token = (parsed as Record<string, unknown>).iterationNextToken;
    return typeof token === "string" && token.length > 0 ? token : null;
  } catch {
    return null;
  }
}

async function fetchTedPage(
  fetcher: typeof fetch,
  iterationNextToken: string | null,
): Promise<TedPage> {
  const body: Record<string, unknown> = {
    query: TED_QUERY,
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
    let shouldRetry = false;
    let retryDelay = Math.min(8_000, 1_000 * (2 ** attempt));

    // TED publishes a secondary hostname for the same Search API. Try it
    // immediately when the primary gateway is rate-limited or unavailable.
    for (const endpoint of TED_SEARCH_URLS) {
      try {
        const response = await fetcher(endpoint, {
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

        const responseBody = await response.text();
        const retryable = [408, 425, 429, 500, 502, 503, 504, 520, 521, 522, 523, 524].includes(response.status);
        const retryAfter = response.headers.get("retry-after") || "";
        const unsupportedFields = unsupportedTedProjectionFields(responseBody);
        const diagnostic = unsupportedFields?.length
          ? " Unsupported requested TED fields: " + unsupportedFields.join(", ")
          : ": " + responseBody.slice(0, 3_000);
        lastError = new Error("TED Search API HTTP " + response.status +
          (retryAfter ? " (retry-after=" + retryAfter + ")" : "") + diagnostic);
        if (!retryable) {
          shouldRetry = false;
          break;
        }

        shouldRetry = true;
        const retrySeconds = Number(retryAfter);
        const retryDate = Date.parse(retryAfter);
        retryDelay = Number.isFinite(retrySeconds) && retrySeconds > 0
          ? retrySeconds * 1000
          : Number.isFinite(retryDate) && retryDate > Date.now()
            ? retryDate - Date.now()
            : response.status === 429 ? 5_000 * (2 ** attempt) : 1_000 * (2 ** attempt);
      } catch (error) {
        lastError = error;
        shouldRetry = true;
      }
    }

    if (!shouldRetry || attempt === 3) break;
    await new Promise((resolve) => setTimeout(resolve, Math.min(60_000, retryDelay)));
  }

  throw new Error("TED Search API request failed: " + String(lastError).slice(0, 3_500));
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

    const storedCursor = parseTedCursor(state?.windows_json ?? null);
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
        await db.batch(statements);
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
        JSON.stringify({ iterationNextToken }),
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
      cycleCompleted ? null : JSON.stringify({ iterationNextToken }),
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
    ).bind(new Date().toISOString(), String(error).slice(0, 4_000), startedAt).run();
    throw error;
  }
}
