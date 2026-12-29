const WORLD_BANK_API = "https://datacatalogapi.worldbank.org/dexapps/fone/api/apiservice";
const DATASET_ID = "DS00979";
const RESOURCE_ID = "RS00909";
const PAGE_SIZE = 100;

type WorldBankStatus = "open" | "closed" | "review_required";

interface WorldBankNotice {
  id?: string | number;
  url?: string;
  notice_type?: string;
  publication_date?: string;
  project_id?: string;
  project_name?: string;
  bid_description?: string;
  procurement_category?: string;
  procurement_method?: string;
  deadline_date?: string;
  country_code?: string;
  country_name?: string;
}

export interface NormalizedWorldBankNotice {
  source: "WORLDBANK";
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
  status: WorldBankStatus;
}

function text(value: unknown): string {
  return value == null ? "" : String(value).trim();
}

export function normalizeWorldBankDate(value: unknown): string {
  const raw = text(value);
  if (!raw) return "";
  const iso = raw.match(/^(\d{4}-\d{2}-\d{2})/);
  if (iso) return iso[1];
  const monthNames: Record<string, string> = {
    jan: "01", feb: "02", mar: "03", apr: "04", may: "05", jun: "06",
    jul: "07", aug: "08", sep: "09", oct: "10", nov: "11", dec: "12",
  };
  const worldBank = raw.match(/^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/);
  if (worldBank) {
    const month = monthNames[worldBank[2].toLowerCase()];
    if (!month) return "";
    return worldBank[3] + "-" + month + "-" + worldBank[1].padStart(2, "0");
  }
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString().slice(0, 10) : "";
}

export function normalizeWorldBankNotice(
  item: WorldBankNotice,
  now = new Date(),
): NormalizedWorldBankNotice | null {
  const id = text(item.id);
  if (!/^\d+$/.test(id)) return null;

  const publishedAt = normalizeWorldBankDate(item.publication_date);
  const deadline = normalizeWorldBankDate(item.deadline_date);
  const noticeType = text(item.notice_type);
  const lowerType = noticeType.toLowerCase();
  const isAwardOrCancelled = /award|cancel|withdraw|contract signed/.test(lowerType);
  const isGeneralNotice = /general procurement notice/.test(lowerType);
  const today = now.toISOString().slice(0, 10);
  const status: WorldBankStatus = isAwardOrCancelled
    ? "closed"
    : isGeneralNotice || !deadline
      ? "review_required"
      : deadline < today
        ? "closed"
        : "open";

  const suppliedUrl = text(item.url);
  let url = "https://projects.worldbank.org/en/projects-operations/procurement-detail/OP" + id.padStart(8, "0");
  if (suppliedUrl) {
    try {
      const parsed = new URL(suppliedUrl);
      if (parsed.protocol === "https:" && parsed.hostname === "projects.worldbank.org") url = parsed.toString();
    } catch {
      // Keep the canonical World Bank URL when a source URL is malformed.
    }
  }

  const project = text(item.project_name);
  const projectId = text(item.project_id);
  const description = text(item.bid_description);
  const title = description || project || "World Bank procurement notice " + id;
  const summaryParts = [
    "World Bank Group procurement dataset (CC BY 4.0).",
    noticeType ? "Notice type: " + noticeType + "." : "",
    project ? "Project: " + project + "." : "",
    projectId ? "Project ID: " + projectId + "." : "",
    text(item.procurement_method) ? "Method: " + text(item.procurement_method) + "." : "",
  ].filter(Boolean);

  return {
    source: "WORLDBANK",
    source_id: id,
    title: title.slice(0, 500),
    buyer: "",
    category: text(item.procurement_category),
    region: text(item.country_code) || text(item.country_name),
    published_at: publishedAt,
    deadline,
    estimated_value: "",
    url,
    summary: summaryParts.join(" ").slice(0, 2000),
    status,
  };
}

function worldBankDateParameter(isoDate: string): string {
  const date = new Date(isoDate + "T00:00:00.000Z");
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return String(date.getUTCDate()).padStart(2, "0") + "-" + months[date.getUTCMonth()] + "-" + date.getUTCFullYear();
}

export async function syncWorldBankOpportunities(
  db: D1Database,
  now = new Date(),
  fetcher: typeof fetch = fetch,
): Promise<{
  status: "success" | "locked";
  pages_processed: number;
  notices_processed: number;
  sync_date: string;
  next_offset: number;
  date_completed: boolean;
}> {
  const today = now.toISOString().slice(0, 10);
  const initialDate = new Date(Date.parse(today + "T00:00:00.000Z") - 86_400_000).toISOString().slice(0, 10);
  await db.prepare(
    "INSERT OR IGNORE INTO worldbank_sync_state (id, sync_date) VALUES (1, ?)",
  ).bind(initialDate).run();

  const startedAt = now.toISOString();
  const lockUntil = new Date(now.getTime() + 10 * 60 * 1000).toISOString();
  const lock = await db.prepare(
    "UPDATE worldbank_sync_state SET lock_until = ?, last_started_at = ? " +
    "WHERE id = 1 AND (lock_until IS NULL OR lock_until < ?)",
  ).bind(lockUntil, startedAt, startedAt).run();
  if (Number(lock.meta?.changes ?? 0) !== 1) {
    return { status: "locked", pages_processed: 0, notices_processed: 0, sync_date: today, next_offset: 0, date_completed: false };
  }

  try {
    const state = await db.prepare(
      "SELECT sync_date, next_offset FROM worldbank_sync_state WHERE id = 1",
    ).first<{ sync_date: string; next_offset: number }>();
    const syncDate = text(state?.sync_date) || today;
    const offset = Math.max(0, Number(state?.next_offset || 0));
    const endpoint = new URL(WORLD_BANK_API);
    endpoint.searchParams.set("datasetId", DATASET_ID);
    endpoint.searchParams.set("resourceId", RESOURCE_ID);
    endpoint.searchParams.set("type", "json");
    endpoint.searchParams.set("top", String(PAGE_SIZE));
    endpoint.searchParams.set("skip", String(offset));
    endpoint.searchParams.set("publication_date", worldBankDateParameter(syncDate));
    endpoint.searchParams.set(
      "select",
      "id|url|notice_type|publication_date|project_id|project_name|bid_description|procurement_category|procurement_method|deadline_date|country_code|country_name",
    );

    const response = await fetcher(endpoint.toString(), {
      method: "GET",
      headers: { Accept: "application/json", "User-Agent": "BidLensAI/1.0" },
      signal: AbortSignal.timeout(25_000),
    });
    if (!response.ok) throw new Error("World Bank API HTTP " + response.status);
    const payload = await response.json() as { data?: unknown; count?: unknown };
    if (!Array.isArray(payload.data)) throw new Error("World Bank API response has no data array.");

    const rawItems = payload.data.filter((value): value is WorldBankNotice =>
      Boolean(value) && typeof value === "object");
    const normalized = rawItems
      .map((item) => normalizeWorldBankNotice(item, now))
      .filter((item): item is NormalizedWorldBankNotice => item !== null);

    // A filter mismatch must fail closed; never ingest an unfiltered historic page as today's feed.
    if (normalized.some((item) => !item.published_at || item.published_at !== syncDate)) {
      throw new Error("World Bank API publication-date filter returned records outside the requested day.");
    }

    if (normalized.length) {
      const statements = normalized.map((item) => db.prepare(
        "INSERT INTO opportunities " +
        "(source, source_id, title, buyer, category, region, published_at, deadline, estimated_value, url, summary, status) " +
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) " +
        "ON CONFLICT(source, source_id) DO UPDATE SET " +
        "title = excluded.title, category = excluded.category, region = excluded.region, " +
        "published_at = excluded.published_at, deadline = excluded.deadline, url = excluded.url, " +
        "summary = excluded.summary, status = excluded.status " +
        "WHERE opportunities.title IS NOT excluded.title OR opportunities.category IS NOT excluded.category " +
        "OR opportunities.region IS NOT excluded.region OR opportunities.published_at IS NOT excluded.published_at " +
        "OR opportunities.deadline IS NOT excluded.deadline OR opportunities.url IS NOT excluded.url " +
        "OR opportunities.summary IS NOT excluded.summary OR opportunities.status IS NOT excluded.status",
      ).bind(
        item.source, item.source_id, item.title, item.buyer, item.category, item.region,
        item.published_at, item.deadline, item.estimated_value, item.url, item.summary, item.status,
      ));
      await db.batch(statements);
    }

    const dateCompleted = rawItems.length < PAGE_SIZE;
    const nextDate = dateCompleted
      ? new Date(Date.parse(syncDate + "T00:00:00.000Z") + 86_400_000).toISOString().slice(0, 10)
      : syncDate;
    const nextOffset = dateCompleted ? 0 : offset + PAGE_SIZE;
    await db.prepare(
      "UPDATE worldbank_sync_state SET sync_date = ?, next_offset = ?, lock_until = NULL, " +
      "last_finished_at = ?, last_status = 'success', last_error = NULL, " +
      "pages_processed = pages_processed + 1, notices_processed = notices_processed + ? WHERE id = 1",
    ).bind(nextDate, nextOffset, now.toISOString(), normalized.length).run();

    return {
      status: "success",
      pages_processed: 1,
      notices_processed: normalized.length,
      sync_date: syncDate,
      next_offset: nextOffset,
      date_completed: dateCompleted,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message.slice(0, 500) : "Unknown World Bank sync error";
    await db.prepare(
      "UPDATE worldbank_sync_state SET lock_until = NULL, last_finished_at = ?, last_status = 'error', last_error = ? WHERE id = 1",
    ).bind(now.toISOString(), message).run();
    throw error;
  }
}
