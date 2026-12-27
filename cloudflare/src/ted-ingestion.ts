interface TedWindow {
  region: string;
  total: number | null;
}

interface TedSyncState {
  windows_json: string | null;
  window_index: number;
  page_number: number;
  window_total: number | null;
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

function first(value: unknown): string {
  if (value == null) return "";
  if (Array.isArray(value)) return first(value[0]);
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    for (const key of ["eng", "en", "fra", "fre", "deu", "English"]) {
      if (record[key]) return first(record[key]);
    }
    const values = Object.values(record);
    return values.length ? first(values[0]) : "";
  }
  return String(value).trim();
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

function normalizeSupabaseOpportunity(item: Record<string, unknown>): TedNotice | null {
  const id = first(item.source_id);
  if (!id) return null;
  const deadline = normalizeTedDeadline(first(item.deadline));
  const suppliedStatus = first(item.status);
  const status = ["open", "closed", "review_required"].includes(suppliedStatus)
    ? suppliedStatus as TedNotice["status"]
    : !deadline || !Number.isFinite(tedDeadlineTimestamp(deadline))
      ? "review_required"
      : "open";

  return {
    source: "TED",
    source_id: id,
    title: first(item.title) || "TED notice " + id,
    buyer: first(item.buyer),
    category: first(item.category),
    region: first(item.region),
    published_at: first(item.published_at),
    deadline,
    estimated_value: first(item.estimated_value),
    url: first(item.url) || "https://ted.europa.eu/en/notice/" + encodeURIComponent(id),
    summary: first(item.summary) || "Public TED notice. Verify the official notice and all lot deadlines before bidding.",
    status,
  };
}

async function createWindows(db: D1Database): Promise<TedWindow[]> {
  const result = await db.prepare(
    "SELECT DISTINCT region FROM opportunities WHERE source = 'TED' " +
    "AND region IS NOT NULL AND trim(region) <> '' ORDER BY region"
  ).all<{ region: string }>();
  const regions = Array.from(new Set((result.results ?? [])
    .map((row) => String(row.region || "").trim())
    .filter(Boolean)));
  // The unfiltered first page captures newly appearing regions; existing regions
  // are then paged independently so the public search endpoint's 10k offset cap
  // does not truncate the complete current mirror.
  return [{ region: "", total: null }, ...regions.map((region) => ({ region, total: null }))];
}

async function fetchSupabaseTedPage(
  fetcher: typeof fetch,
  supabaseUrl: string,
  publishableKey: string,
  region: string,
  page: number,
): Promise<{ notices: Record<string, unknown>[]; total: number }> {
  const endpoint = new URL("/functions/v1/bidlens-api", supabaseUrl);
  endpoint.searchParams.set("action", "search");
  endpoint.searchParams.set("source", "TED");
  endpoint.searchParams.set("limit", "100");
  endpoint.searchParams.set("offset", String((page - 1) * 100));
  if (region) endpoint.searchParams.set("region", region);

  let lastError: unknown;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      const response = await fetcher(endpoint.toString(), {
        method: "GET",
        headers: {
          "Accept": "application/json",
          "apikey": publishableKey,
          "User-Agent": "BidLensAI/1.0",
        },
        signal: AbortSignal.timeout(30_000),
      });
      if (response.ok) {
        const payload = await response.json() as Record<string, unknown>;
        if (payload.status !== "ok") throw new Error("Supabase public TED search returned a non-ok status.");
        const notices = Array.isArray(payload.opportunities)
          ? payload.opportunities.filter((value): value is Record<string, unknown> => Boolean(value) && typeof value === "object")
          : [];
        return { notices, total: Math.max(0, Number(payload.count || 0)) };
      }

      const body = (await response.text()).slice(0, 500);
      const retryable = [429, 500, 502, 503, 504].includes(response.status);
      const retryAfter = response.headers.get("retry-after") || "";
      if (!retryable || attempt === 3) {
        lastError = new Error("Supabase TED mirror HTTP " + response.status +
          (retryAfter ? " (retry-after=" + retryAfter + ")" : "") + ": " + body);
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
  throw new Error("Supabase TED mirror request failed: " + String(lastError).slice(0, 700));
}

export async function syncTedOpportunities(
  db: D1Database,
  supabaseUrl: string,
  publishableKey: string,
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
  const lockUntil = new Date(now.getTime() + 12 * 60 * 1000).toISOString();
  const lock = await db.prepare(
    "UPDATE ted_sync_state SET lock_until = ?, last_started_at = ? " +
    "WHERE id = 1 AND (lock_until IS NULL OR lock_until < ?)"
  ).bind(lockUntil, startedAt, startedAt).run();
  if (Number(lock.meta?.changes ?? 0) !== 1) {
    return { status: "locked", pages_processed: 0, notices_processed: 0, cycle_completed: false, expected_notices: 0 };
  }

  let pagesProcessed = 0;
  let noticesProcessed = 0;
  let cycleCompleted = false;

  try {
    let state = await db.prepare(
      "SELECT windows_json, window_index, page_number, window_total, cycle_started_at, " +
      "pages_processed, notices_processed, expected_notices FROM ted_sync_state WHERE id = 1"
    ).first<TedSyncState>();

    let windows: TedWindow[];
    if (!state?.windows_json) {
      windows = await createWindows(db);
      state = {
        windows_json: JSON.stringify(windows),
        window_index: 1,
        page_number: 1,
        window_total: null,
        cycle_started_at: startedAt,
        pages_processed: 0,
        notices_processed: 0,
        expected_notices: 0,
      };
    } else {
      windows = JSON.parse(state.windows_json) as TedWindow[];
    }

    let windowIndex = Number(state.window_index || 1);
    let pageNumber = Number(state.page_number || 1);
    let windowTotal = state.window_total === null ? null : Number(state.window_total);
    let cyclePages = Number(state.pages_processed || 0);
    let cycleNotices = Number(state.notices_processed || 0);
    let expectedNotices = Number(state.expected_notices || 0);

    for (let count = 0; count < Math.max(1, Math.min(maxPagesPerRun, 5)); count += 1) {
      const currentWindow = windows[windowIndex - 1];
      if (!currentWindow) throw new Error("TED sync cursor is invalid.");

      const pageResult = await fetchSupabaseTedPage(
        fetcher, supabaseUrl, publishableKey, currentWindow.region, pageNumber,
      );
      if (currentWindow.total === null) {
        currentWindow.total = Math.min(pageResult.total, 10_000);
        windowTotal = currentWindow.total;
        expectedNotices += currentWindow.total;
      } else {
        windowTotal = currentWindow.total;
      }

      const normalized = pageResult.notices
        .map(normalizeSupabaseOpportunity)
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
      const maxPage = Math.max(1, Math.ceil(Number(windowTotal || 0) / 100));
      if (pageNumber < maxPage) {
        pageNumber += 1;
      } else if (windowIndex < windows.length) {
        windowIndex += 1;
        pageNumber = 1;
        windowTotal = null;
      } else {
        cycleCompleted = true;
        windows = [];
        windowIndex = 1;
        pageNumber = 1;
        windowTotal = null;
        break;
      }

      await db.prepare(
        "UPDATE ted_sync_state SET windows_json = ?, window_index = ?, page_number = ?, window_total = ?, " +
        "cycle_started_at = ?, pages_processed = ?, notices_processed = ?, expected_notices = ?, " +
        "last_status = 'running', last_error = NULL WHERE id = 1"
      ).bind(
        JSON.stringify(windows), windowIndex, pageNumber, windowTotal,
        state.cycle_started_at || startedAt, cyclePages, cycleNotices, expectedNotices,
      ).run();
    }

    await db.prepare(
      "UPDATE ted_sync_state SET windows_json = ?, window_index = ?, page_number = ?, window_total = ?, " +
      "cycle_started_at = ?, pages_processed = ?, notices_processed = ?, expected_notices = ?, " +
      "last_finished_at = ?, last_cycle_completed_at = COALESCE(?, last_cycle_completed_at), " +
      "last_status = 'success', last_error = NULL, lock_until = NULL WHERE id = 1"
    ).bind(
      cycleCompleted ? null : JSON.stringify(windows),
      windowIndex,
      pageNumber,
      windowTotal,
      cycleCompleted ? null : (state.cycle_started_at || startedAt),
      cyclePages,
      cycleNotices,
      expectedNotices,
      startedAt,
      cycleCompleted ? startedAt : null,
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
      "last_error = ?, lock_until = NULL WHERE id = 1"
    ).bind(startedAt, String(error).slice(0, 1000)).run();
    throw error;
  }
}
