interface HaicopTender {
  id: string;
  title_ar?: string | null;
  tenderPeriod_endDate?: string | null;
  publication_date?: string | null;
  organization?: { name_ar?: string | null } | null;
  plan?: { reservedSME?: boolean | null } | null;
}

interface HaicopPayload {
  authorized?: boolean;
  recordsTotal?: number;
  recordsFiltered?: number;
  data?: HaicopTender[];
}

const HAICOP_ORIGIN = "https://www.marchespublics.gov.tn";
const HAICOP_LIST_PATH = "/ar/طلبات-العروض";
const PAGE_SIZE = 100;

function normalizeHaicopDate(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) return "";
  const trimmed = value.trim();
  const localDateTime = trimmed.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})$/);
  if (localDateTime) return localDateTime[1] + "T" + localDateTime[2] + "+01:00";
  const dateOnly = trimmed.match(/^(\d{4}-\d{2}-\d{2})$/);
  if (dateOnly) return dateOnly[1];
  const parsed = Date.parse(trimmed);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : "";
}

export function normalizeHaicopTender(
  item: HaicopTender,
  now = new Date(),
): {
  source: "HAICOP";
  source_id: string;
  title: string;
  buyer: string;
  category: string;
  region: "TUN";
  published_at: string;
  deadline: string;
  estimated_value: string;
  url: string;
  summary: string;
  status: "open" | "closed" | "review_required";
} | null {
  const id = typeof item.id === "string" ? item.id.trim() : "";
  if (!/^Tender-[A-Za-z0-9-]+$/.test(id)) return null;

  const deadline = normalizeHaicopDate(item.tenderPeriod_endDate);
  const deadlineTime = deadline ? Date.parse(deadline.length === 10 ? deadline + "T23:59:59.999+01:00" : deadline) : Number.NaN;
  const status = !Number.isFinite(deadlineTime)
    ? "review_required"
    : deadlineTime < now.getTime()
      ? "closed"
      : "open";
  const reservedForSme = item.plan?.reservedSME === true;

  return {
    source: "HAICOP",
    source_id: id,
    title: typeof item.title_ar === "string" && item.title_ar.trim()
      ? item.title_ar.trim()
      : "طلب عروض تونسي " + id,
    buyer: typeof item.organization?.name_ar === "string" ? item.organization.name_ar.trim() : "",
    category: reservedForSme ? "SME-reserved public tender" : "Public procurement",
    region: "TUN",
    published_at: normalizeHaicopDate(item.publication_date),
    deadline,
    estimated_value: "",
    url: HAICOP_ORIGIN + HAICOP_LIST_PATH + "/" + encodeURIComponent(id),
    summary: "إعلان عمومي منشور على بوابة HAICOP. " +
      (reservedForSme ? "مخصص للمؤسسات الصغرى حسب بيانات البوابة. " : "") +
      "يجب مراجعة الإعلان الأصلي وكراس الشروط والوثائق والآجال قبل اتخاذ قرار المشاركة.",
    status,
  };
}

function haicopDataTablesUrl(start: number, draw: number): URL {
  const url = new URL(HAICOP_LIST_PATH, HAICOP_ORIGIN);
  const params = url.searchParams;
  params.set("draw", String(draw));
  params.set("start", String(start));
  params.set("length", String(PAGE_SIZE));
  params.set("search[value]", "");
  params.set("search[regex]", "false");

  const fields = [
    "id",
    "organization.name_ar",
    "title_ar",
    "tenderPeriod_endDate",
    "publication_date",
    "reservedSME",
  ];
  fields.forEach((field, index) => {
    params.set(`columns[${index}][data]`, field);
    params.set(`columns[${index}][name]`, index === 1 || index === 2 ? field : "");
    params.set(`columns[${index}][searchable]`, "true");
    params.set(`columns[${index}][orderable]`, "true");
    params.set(`columns[${index}][search][value]`, "");
    params.set(`columns[${index}][search][regex]`, "false");
  });
  params.set("order[0][column]", "4");
  params.set("order[0][dir]", "desc");
  return url;
}

async function fetchHaicopPage(
  fetcher: typeof fetch,
  start: number,
  draw: number,
): Promise<{ items: HaicopTender[]; total: number }> {
  const url = haicopDataTablesUrl(start, draw);
  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const response = await fetcher(url.toString(), {
        method: "GET",
        headers: {
          Accept: "application/json",
          "X-Requested-With": "XMLHttpRequest",
          "User-Agent": "BidLensAI/1.0 (+https://www.marchespublics.gov.tn)",
        },
        signal: AbortSignal.timeout(20_000),
      });
      if (response.ok) {
        const payload = await response.json() as HaicopPayload;
        if (!Array.isArray(payload.data) || !Number.isFinite(Number(payload.recordsFiltered))) {
          throw new Error("HAICOP returned an unexpected public listing response.");
        }
        return {
          items: payload.data.filter((item): item is HaicopTender =>
            Boolean(item) && typeof item === "object" && typeof item.id === "string"),
          total: Math.max(0, Number(payload.recordsFiltered)),
        };
      }
      const body = (await response.text()).slice(0, 400);
      const retryable = [429, 500, 502, 503, 504, 520, 521, 522, 523, 524].includes(response.status);
      if (!retryable || attempt === 2) {
        lastError = new Error("HAICOP listing HTTP " + response.status + ": " + body);
        break;
      }
      const retryAfter = response.headers.get("retry-after") || "";
      const retrySeconds = Number(retryAfter);
      const retryDate = Date.parse(retryAfter);
      const retryDelay = Number.isFinite(retrySeconds) && retrySeconds > 0
        ? retrySeconds * 1000
        : Number.isFinite(retryDate) && retryDate > Date.now()
          ? retryDate - Date.now()
          : Math.min(15_000, (response.status === 429 ? 2_000 : 1_000) * (2 ** attempt));
      await new Promise((resolve) => setTimeout(resolve, Math.min(30_000, retryDelay)));
    } catch (error) {
      lastError = error;
      if (attempt === 2) break;
      await new Promise((resolve) => setTimeout(resolve, Math.min(8_000, 500 * (2 ** attempt))));
    }
  }
  throw new Error("HAICOP public listing request failed: " + String(lastError).slice(0, 600));
}

export async function syncHaicopOpportunities(
  db: D1Database,
  now = new Date(),
  fetcher: typeof fetch = fetch,
  maxPagesPerRun = 10,
): Promise<{
  status: "success" | "locked";
  pages_processed: number;
  notices_processed: number;
  total_available: number;
  next_offset: number;
  latest_window_complete: boolean;
}> {
  await db.prepare("INSERT OR IGNORE INTO haicop_sync_state (id) VALUES (1)").run();
  const startedAt = now.toISOString();
  const lockUntil = new Date(now.getTime() + 12 * 60 * 1000).toISOString();
  const lock = await db.prepare(
    "UPDATE haicop_sync_state SET lock_until = ?, last_started_at = ? " +
    "WHERE id = 1 AND (lock_until IS NULL OR lock_until < ?)",
  ).bind(lockUntil, startedAt, startedAt).run();
  if (Number(lock.meta?.changes ?? 0) !== 1) {
    return {
      status: "locked",
      pages_processed: 0,
      notices_processed: 0,
      total_available: 0,
      next_offset: 0,
      latest_window_complete: false,
    };
  }

  let pagesProcessed = 0;
  let noticesProcessed = 0;
  let totalAvailable = 0;
  let nextOffset = 0;
  let cycleStartedAt = startedAt;
  let cyclePagesProcessed = 0;
  let cycleNoticesProcessed = 0;
  let cycleCompleted = false;

  try {
    const state = await db.prepare(
      "SELECT next_offset, cycle_started_at, cycle_pages_processed, cycle_notices_processed " +
      "FROM haicop_sync_state WHERE id = 1",
    ).first<{
      next_offset: number;
      cycle_started_at: string | null;
      cycle_pages_processed: number;
      cycle_notices_processed: number;
    }>();

    nextOffset = Math.max(0, Math.floor(Number(state?.next_offset || 0) / PAGE_SIZE) * PAGE_SIZE);
    cycleStartedAt = state?.cycle_started_at || startedAt;
    cyclePagesProcessed = Math.max(0, Number(state?.cycle_pages_processed || 0));
    cycleNoticesProcessed = Math.max(0, Number(state?.cycle_notices_processed || 0));

    // Continue from the saved offset on each scheduled run instead of repeatedly
    // importing only the first five pages of the public HAICOP catalogue.
    const pageLimit = Math.max(1, Math.min(10, Math.floor(maxPagesPerRun)));
    for (let page = 0; page < pageLimit; page += 1) {
      const draw = Math.floor(nextOffset / PAGE_SIZE) + 1;
      const result = await fetchHaicopPage(fetcher, nextOffset, draw);
      totalAvailable = result.total;

      if (result.items.length === 0) {
        cycleCompleted = true;
        break;
      }

      const normalized = result.items
        .map((item) => normalizeHaicopTender(item, now))
        .filter((item): item is NonNullable<ReturnType<typeof normalizeHaicopTender>> => item !== null);
      if (normalized.length) {
        await db.batch(normalized.map((item) => db.prepare(
          "INSERT INTO opportunities " +
          "(source, source_id, title, buyer, category, region, published_at, deadline, estimated_value, url, summary, status) " +
          "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) " +
          "ON CONFLICT(source, source_id) DO UPDATE SET " +
          "title = excluded.title, buyer = excluded.buyer, category = excluded.category, region = excluded.region, " +
          "published_at = excluded.published_at, deadline = excluded.deadline, estimated_value = excluded.estimated_value, " +
          "url = excluded.url, summary = excluded.summary, status = excluded.status " +
          "WHERE opportunities.title IS NOT excluded.title OR opportunities.buyer IS NOT excluded.buyer " +
          "OR opportunities.category IS NOT excluded.category OR opportunities.region IS NOT excluded.region " +
          "OR opportunities.published_at IS NOT excluded.published_at OR opportunities.deadline IS NOT excluded.deadline " +
          "OR opportunities.url IS NOT excluded.url OR opportunities.summary IS NOT excluded.summary " +
          "OR opportunities.status IS NOT excluded.status",
        ).bind(
          item.source, item.source_id, item.title, item.buyer, item.category, item.region,
          item.published_at, item.deadline, item.estimated_value, item.url, item.summary, item.status,
        )));
        noticesProcessed += normalized.length;
        cycleNoticesProcessed += normalized.length;
      }

      pagesProcessed += 1;
      cyclePagesProcessed += 1;
      nextOffset += PAGE_SIZE;

      // Persist the continuation cursor after every committed page. If a later
      // page fails (for example, HAICOP returns HTTP 522), the next scheduled
      // run resumes after the pages already stored instead of re-fetching them.
      const checkpointLockUntil = new Date(Date.now() + 12 * 60 * 1000).toISOString();
      await db.prepare(
        "UPDATE haicop_sync_state SET next_offset = ?, cycle_started_at = ?, " +
        "cycle_pages_processed = ?, cycle_notices_processed = ?, total_available = ?, " +
        "lock_until = ?, last_status = 'running', last_error = NULL WHERE id = 1",
      ).bind(
        nextOffset,
        cycleStartedAt,
        cyclePagesProcessed,
        cycleNoticesProcessed,
        totalAvailable,
        checkpointLockUntil,
      ).run();

      if (result.items.length < PAGE_SIZE || nextOffset >= totalAvailable) {
        cycleCompleted = true;
        break;
      }
    }

    const finishedAt = new Date().toISOString();
    const persistedOffset = cycleCompleted ? 0 : nextOffset;
    const persistedCycleStartedAt = cycleCompleted ? null : cycleStartedAt;
    const persistedCyclePages = cycleCompleted ? 0 : cyclePagesProcessed;
    const persistedCycleNotices = cycleCompleted ? 0 : cycleNoticesProcessed;
    await db.prepare(
      "UPDATE haicop_sync_state SET last_finished_at = ?, last_sync_at = ?, last_status = 'success', " +
      "last_error = NULL, lock_until = NULL, pages_processed = ?, notices_processed = ?, total_available = ?, " +
      "next_offset = ?, cycle_started_at = ?, cycle_pages_processed = ?, cycle_notices_processed = ?, " +
      "last_cycle_completed_at = COALESCE(?, last_cycle_completed_at) WHERE id = 1",
    ).bind(
      finishedAt, finishedAt, pagesProcessed, noticesProcessed, totalAvailable,
      persistedOffset, persistedCycleStartedAt, persistedCyclePages, persistedCycleNotices,
      cycleCompleted ? finishedAt : null,
    ).run();

    return {
      status: "success",
      pages_processed: pagesProcessed,
      notices_processed: noticesProcessed,
      total_available: totalAvailable,
      next_offset: persistedOffset,
      latest_window_complete: cycleCompleted,
    };
  } catch (error) {
    const finishedAt = new Date().toISOString();
    await db.prepare(
      "UPDATE haicop_sync_state SET last_finished_at = ?, last_status = 'error', last_error = ?, lock_until = NULL WHERE id = 1",
    ).bind(finishedAt, String(error).slice(0, 1000)).run();
    throw error;
  }
}
