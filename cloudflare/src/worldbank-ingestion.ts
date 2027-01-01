const WORLD_BANK_API = "https://search.worldbank.org/api/v2/procnotices";
const PAGE_SIZE = 100;
const NOTICE_TYPES = [
  "Invitation for Bids",
  "Request for Expression of Interest",
  "Invitation for Prequalification",
  "General Procurement Notice",
  "Contract Award",
] as const;

type WorldBankStatus = "open" | "closed" | "completed" | "review_required";

interface WorldBankNotice {
  id?: string;
  notice_type?: string;
  noticedate?: string;
  notice_status?: string;
  project_ctry_code?: string;
  project_ctry_name?: string;
  project_id?: string;
  project_name?: string;
  agency_name?: string;
  bid_description?: string;
  procurement_group_desc?: string;
  procurement_group?: string;
  procurement_method_name?: string;
  submission_deadline_date?: string;
  bid_estimate_amount?: string | number;
  bid_currency_code?: string;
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
  if (!/^OP\d{6,12}$/.test(id)) return null;

  const publishedAt = normalizeWorldBankDate(item.noticedate);
  const deadline = normalizeWorldBankDate(item.submission_deadline_date);
  const noticeType = text(item.notice_type);
  const lowerType = noticeType.toLowerCase();
  const sourceStatus = text(item.notice_status).toLowerCase();
  const isAward = /award/.test(lowerType);
  const isCancelled = /cancel|withdraw|contract signed/.test(lowerType) || /cancel|withdraw|closed/.test(sourceStatus);
  const isGeneralNotice = /general procurement notice/.test(lowerType);
  const sourceStatusNeedsReview = Boolean(sourceStatus) && !["published", "active"].includes(sourceStatus);
  const today = now.toISOString().slice(0, 10);
  const status: WorldBankStatus = isCancelled
    ? "closed"
    : isAward
      ? "completed"
      : isGeneralNotice || !deadline || sourceStatusNeedsReview
        ? "review_required"
        : deadline < today
          ? "closed"
          : "open";

  const url = "https://projects.worldbank.org/en/projects-operations/procurement-detail/" + id;
  const project = text(item.project_name);
  const projectId = text(item.project_id);
  const description = text(item.bid_description);
  const title = description || project || "World Bank procurement notice " + id;
  const summaryParts = [
    "World Bank Group procurement notice (CC BY 4.0).",
    noticeType ? "Notice type: " + noticeType + "." : "",
    project ? "Project: " + project + "." : "",
    projectId ? "Project ID: " + projectId + "." : "",
    text(item.procurement_method_name) ? "Method: " + text(item.procurement_method_name) + "." : "",
  ].filter(Boolean);

  const amount = text(item.bid_estimate_amount);
  const currency = text(item.bid_currency_code);

  return {
    source: "WORLDBANK",
    source_id: id,
    title: title.slice(0, 500),
    buyer: text(item.agency_name),
    category: text(item.procurement_group_desc) || text(item.procurement_group),
    region: text(item.project_ctry_code) || text(item.project_ctry_name),
    published_at: publishedAt,
    deadline,
    estimated_value: amount ? (currency ? currency + " " : "") + amount : "",
    url,
    summary: summaryParts.join(" ").slice(0, 2000),
    status,
  };
}

export async function syncWorldBankOpportunities(
  db: D1Database,
  now = new Date(),
  fetcher: typeof fetch = fetch,
): Promise<{
  status: "success" | "partial" | "locked";
  pages_processed: number;
  notices_processed: number;
  sync_date: string;
  date_completed: boolean;
}> {
  const today = now.toISOString().slice(0, 10);
  await db.prepare(
    "INSERT OR IGNORE INTO worldbank_sync_state (id, sync_date) VALUES (1, ?)",
  ).bind(today).run();

  const startedAt = now.toISOString();
  const lockUntil = new Date(now.getTime() + 10 * 60 * 1000).toISOString();
  const lock = await db.prepare(
    "UPDATE worldbank_sync_state SET lock_until = ?, last_started_at = ? " +
    "WHERE id = 1 AND (lock_until IS NULL OR lock_until < ?)",
  ).bind(lockUntil, startedAt, startedAt).run();
  if (Number(lock.meta?.changes ?? 0) !== 1) {
    return { status: "locked", pages_processed: 0, notices_processed: 0, sync_date: today, date_completed: false };
  }

  try {
    const state = await db.prepare(
      "SELECT next_offset FROM worldbank_sync_state WHERE id = 1",
    ).first<{ next_offset: number }>();
    const continuationOffset = Math.max(0, Number(state?.next_offset ?? 0));
    // Always refresh the newest page, then fetch one bounded continuation page
    // per notice type. This keeps recent notices fresh while steadily completing
    // older pages without an unbounded daily D1 write burst.
    const offsets = continuationOffset > 0
      ? [0, continuationOffset]
      : [0];
    const pageResults = await Promise.all(NOTICE_TYPES.flatMap((noticeType) =>
      offsets.map(async (offset) => {
        const endpoint = new URL(WORLD_BANK_API);
        endpoint.searchParams.set("format", "json");
        endpoint.searchParams.set("rows", String(PAGE_SIZE));
        endpoint.searchParams.set("os", String(offset));
        endpoint.searchParams.set("srt", "noticedate");
        endpoint.searchParams.set("order", "desc");
        endpoint.searchParams.set("notice_type_exact", noticeType);
        endpoint.searchParams.set(
          "fl",
          "id,notice_type,noticedate,notice_status,project_ctry_code,project_ctry_name,project_id,project_name,agency_name,bid_description,procurement_group_desc,procurement_group,procurement_method_name,submission_deadline_date,bid_estimate_amount,bid_currency_code",
        );
        const response = await fetcher(endpoint.toString(), {
          method: "GET",
          headers: { Accept: "application/json", "User-Agent": "BidLensAI/1.0" },
          signal: AbortSignal.timeout(25_000),
        });
        if (!response.ok) throw new Error("World Bank API HTTP " + response.status + " for " + noticeType);
        const payload = await response.json() as { procnotices?: unknown; total?: unknown };
        const hasNoticeCollection = Array.isArray(payload.procnotices) ||
          Boolean(payload.procnotices && typeof payload.procnotices === "object");
        if (!hasNoticeCollection) {
          throw new Error("World Bank API response missing procurement notices for " + noticeType);
        }
        const records = Array.isArray(payload.procnotices)
          ? payload.procnotices
          : Object.values(payload.procnotices as Record<string, unknown>);
        const notices = records.filter((value): value is WorldBankNotice => Boolean(value) && typeof value === "object");
        const rawTotal = payload.total;
        const totalValue = Number(rawTotal);
        const totalKnown = (
          typeof rawTotal === "number" ||
          (typeof rawTotal === "string" && rawTotal.trim().length > 0)
        ) && Number.isFinite(totalValue) && totalValue >= 0;
        const hasMore = totalKnown
          ? totalValue > offset + notices.length
          : notices.length === PAGE_SIZE;
        return { notices, offset, hasMore };
      }),
    ));
    const rawNotices = pageResults.flatMap((page) => page.notices);
    const continuationPages = pageResults.filter((page) => page.offset === continuationOffset);
    const hasMorePages = continuationPages.some((page) => page.hasMore);
    const nextOffset = hasMorePages ? continuationOffset + PAGE_SIZE : 0;
    const uniqueNotices = new Map<string, WorldBankNotice>();
    for (const item of rawNotices) {
      const id = text(item.id);
      if (id) uniqueNotices.set(id, item);
    }
    const normalized = Array.from(uniqueNotices.values())
      .map((item) => normalizeWorldBankNotice(item, now))
      .filter((item): item is NormalizedWorldBankNotice => item !== null);

    if (normalized.length) {
      const statements = normalized.map((item) => db.prepare(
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
        "OR opportunities.estimated_value IS NOT excluded.estimated_value OR opportunities.url IS NOT excluded.url " +
        "OR opportunities.summary IS NOT excluded.summary OR opportunities.status IS NOT excluded.status",
      ).bind(
        item.source, item.source_id, item.title, item.buyer, item.category, item.region,
        item.published_at, item.deadline, item.estimated_value, item.url, item.summary, item.status,
      ));
      await db.batch(statements);
    }

    const cycleCompleted = nextOffset === 0;
    await db.prepare(
      "UPDATE worldbank_sync_state SET sync_date = ?, next_offset = ?, lock_until = NULL, " +
      "last_finished_at = ?, last_status = ?, last_error = NULL, " +
      "pages_processed = pages_processed + ?, notices_processed = notices_processed + ? WHERE id = 1",
    ).bind(today, nextOffset, now.toISOString(), cycleCompleted ? "success" : "partial", pageResults.length, normalized.length).run();

    return {
      status: cycleCompleted ? "success" : "partial",
      pages_processed: pageResults.length,
      notices_processed: normalized.length,
      sync_date: today,
      date_completed: cycleCompleted,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message.slice(0, 500) : "Unknown World Bank sync error";
    await db.prepare(
      "UPDATE worldbank_sync_state SET lock_until = NULL, last_finished_at = ?, last_status = 'error', last_error = ? WHERE id = 1",
    ).bind(now.toISOString(), message).run();
    throw error;
  }
}
