type UkSource = "UK Find a Tender" | "UK Contracts Finder";
type OpportunityStatus = "open" | "closed" | "completed" | "review_required";

interface OcdsRelease {
  id?: unknown;
  ocid?: unknown;
  date?: unknown;
  tag?: unknown;
  tender?: Record<string, unknown>;
  buyer?: Record<string, unknown>;
  parties?: unknown;
}

interface NormalizedOcdsNotice {
  source: UkSource;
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
  status: OpportunityStatus;
}

interface SyncState {
  cursor: string | null;
  page_number: number;
  window_start: string | null;
  window_end: string | null;
}

type DbStatement = {
  bind(...values: (string | number | null)[]): {
    run(): Promise<{ meta?: { changes?: number } }>;
    first<T = Record<string, unknown>>(): Promise<T | null>;
  };
  first<T = Record<string, unknown>>(): Promise<T | null>;
};
type SyncDatabase = {
  prepare(sql: string): DbStatement;
  batch(statements: Array<ReturnType<DbStatement["bind"]>>): Promise<unknown[]>;
};

const FIND_TENDER_API = "https://www.find-tender.service.gov.uk/api/1.0/ocdsReleasePackages";
const CONTRACTS_FINDER_API = "https://www.contractsfinder.service.gov.uk/Published/Notices/OCDS/Search";
const PAGE_SIZE = 100;

function stringValue(value: unknown): string {
  if (value == null) return "";
  if (typeof value === "string" || typeof value === "number") return String(value).trim();
  return "";
}

function nestedReleases(payload: Record<string, unknown>): OcdsRelease[] {
  const source = Array.isArray(payload.releases) ? payload.releases : [];
  const result: OcdsRelease[] = [];
  for (const item of source) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const record = item as Record<string, unknown>;
    if (Array.isArray(record.releases)) {
      for (const nested of record.releases) {
        if (nested && typeof nested === "object" && !Array.isArray(nested)) {
          result.push({ ...(nested as OcdsRelease), ocid: (nested as OcdsRelease).ocid ?? record.ocid });
        }
      }
    } else {
      result.push(record as OcdsRelease);
    }
  }
  return result;
}

function buyerName(release: OcdsRelease): string {
  const direct = stringValue(release.buyer?.name);
  if (direct) return direct;
  if (!Array.isArray(release.parties)) return "";
  const buyer = release.parties.find((party) => {
    if (!party || typeof party !== "object" || Array.isArray(party)) return false;
    const roles = (party as Record<string, unknown>).roles;
    return Array.isArray(roles) && roles.includes("buyer");
  }) as Record<string, unknown> | undefined;
  return stringValue(buyer?.name);
}

export function normalizeOcdsNotice(
  release: OcdsRelease,
  source: UkSource,
  now = new Date(),
): NormalizedOcdsNotice | null {
  const tender = release.tender && typeof release.tender === "object" ? release.tender : {};
  const id = source === "UK Find a Tender"
    ? stringValue(release.ocid) || stringValue(tender.id) || stringValue(release.id)
    : stringValue(tender.id) || stringValue(release.id) || stringValue(release.ocid);
  const title = stringValue(tender.title);
  if (!id || !title) return null;

  const tags = Array.isArray(release.tag) ? release.tag.map(stringValue).map((tag) => tag.toLowerCase()) : [];
  const tenderStatus = stringValue(tender.status).toLowerCase();
  const tenderPeriod = tender.tenderPeriod && typeof tender.tenderPeriod === "object"
    ? tender.tenderPeriod as Record<string, unknown>
    : {};
  const deadline = stringValue(tenderPeriod.endDate);
  const deadlineMs = deadline
    ? Date.parse(/^\\d{4}-\\d{2}-\\d{2}$/.test(deadline) ? deadline + "T23:59:59.999Z" : deadline)
    : Number.NaN;
  const cancelled = /cancel|withdraw/.test(tenderStatus) || tags.some((tag) => /cancel|withdraw/.test(tag));
  const awarded = tags.includes("award") || Boolean(tender.awardPeriod);
  const completed = tenderStatus === "complete" || tenderStatus === "completed";
  const status: OpportunityStatus = cancelled
    ? "closed"
    : awarded || completed
      ? "completed"
      : !deadline || !Number.isFinite(deadlineMs)
        ? "review_required"
        : deadlineMs < now.getTime()
          ? "closed"
          : "open";

  const value = tender.value && typeof tender.value === "object"
    ? tender.value as Record<string, unknown>
    : {};
  const amount = stringValue(value.amount);
  const currency = stringValue(value.currency);
  const classification = tender.classification && typeof tender.classification === "object"
    ? tender.classification as Record<string, unknown>
    : {};
  const items = Array.isArray(tender.items) ? tender.items : [];
  const firstItem = items[0] && typeof items[0] === "object" ? items[0] as Record<string, unknown> : {};
  const delivery = Array.isArray(firstItem.deliveryAddresses) ? firstItem.deliveryAddresses[0] as Record<string, unknown> : {};
  const region = stringValue(delivery?.countryName) || "United Kingdom";
  const noticeId = stringValue(release.id) || id;
  const url = source === "UK Find a Tender"
    ? "https://www.find-tender.service.gov.uk/Notice/" + encodeURIComponent(noticeId)
    : "https://www.contractsfinder.service.gov.uk/Published/Notice/releases/" + encodeURIComponent(noticeId) + ".json";

  return {
    source,
    source_id: id.slice(0, 240),
    title: title.slice(0, 500),
    buyer: buyerName(release).slice(0, 500),
    category: (stringValue(classification.description) || stringValue(tender.mainProcurementCategory)).slice(0, 500),
    region,
    published_at: stringValue(release.date),
    deadline,
    estimated_value: amount ? (currency ? amount + " " + currency : amount).slice(0, 120) : "",
    url,
    summary: (stringValue(tender.description) || "Official UK public procurement notice. Verify the source notice and lot-level deadlines before bidding.").slice(0, 2000),
    status,
  };
}

async function readSyncState(db: SyncDatabase, source: UkSource): Promise<SyncState> {
  await db.prepare("INSERT OR IGNORE INTO global_source_sync_state (source) VALUES (?)").bind(source).run();
  const state = await db.prepare(
    "SELECT cursor,page_number,window_start,window_end FROM global_source_sync_state WHERE source=?",
  ).bind(source).first<SyncState>();
  return {
    cursor: state?.cursor ?? null,
    page_number: Math.max(1, Number(state?.page_number || 1)),
    window_start: state?.window_start ?? null,
    window_end: state?.window_end ?? null,
  };
}

function dateWindow(now: Date): { from: string; to: string } {
  const to = now.toISOString().slice(0, 10);
  const from = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  return { from, to };
}

async function fetchJson(fetcher: typeof fetch, url: string): Promise<Record<string, unknown>> {
  const response = await fetcher(url, {
    headers: { Accept: "application/json", "User-Agent": "BidLensAI/1.0" },
    signal: AbortSignal.timeout(25_000),
  });
  if (!response.ok) throw new Error("UK procurement source HTTP " + response.status);
  const payload = await response.json() as unknown;
  if (!payload || typeof payload !== "object" || Array.isArray(payload) ||
      !Array.isArray((payload as Record<string, unknown>).releases)) {
    throw new Error("UK procurement source returned an invalid releases collection");
  }
  return payload as Record<string, unknown>;
}

async function syncOcdsSource(
  db: SyncDatabase,
  source: UkSource,
  now = new Date(),
  fetcher: typeof fetch = fetch,
  maxPages = 2,
): Promise<{ status: "success" | "partial"; pages_processed: number; notices_processed: number; cycle_completed: boolean }> {
  const startedAt = now.toISOString();
  const lockUntil = new Date(now.getTime() + 8 * 60 * 1000).toISOString();
  await db.prepare("INSERT OR IGNORE INTO global_source_sync_state (source) VALUES (?)").bind(source).run();
  const lock = await db.prepare(
    "UPDATE global_source_sync_state SET lock_until=?,last_started_at=? WHERE source=? AND (lock_until IS NULL OR lock_until<?)",
  ).bind(lockUntil, startedAt, source, startedAt).run();
  if (Number(lock.meta?.changes ?? 0) !== 1) {
    return { status: "partial", pages_processed: 0, notices_processed: 0, cycle_completed: false };
  }

  let pages = 0;
  let imported = 0;
  let completed = false;
  try {
    const state = await readSyncState(db, source);
    const window = state.window_start && state.window_end
      ? { from: state.window_start, to: state.window_end }
      : dateWindow(now);
    let cursor = state.cursor;
    let pageNumber = state.page_number;

    for (let page = 0; page < Math.max(1, Math.min(5, maxPages)); page += 1) {
      let requestUrl: URL;
      if (source === "UK Find a Tender") {
        requestUrl = new URL(cursor || FIND_TENDER_API, FIND_TENDER_API);
        if (!cursor) {
          requestUrl.searchParams.set("updatedFrom", window.from + "T00:00:00Z");
          requestUrl.searchParams.set("updatedTo", window.to + "T23:59:59Z");
          requestUrl.searchParams.set("stages", "tender");
          requestUrl.searchParams.set("limit", String(PAGE_SIZE));
        }
      } else {
        requestUrl = new URL(CONTRACTS_FINDER_API);
        requestUrl.searchParams.set("publishedFrom", window.from);
        requestUrl.searchParams.set("publishedTo", window.to);
        requestUrl.searchParams.set("stages", "tender");
        requestUrl.searchParams.set("orderBy", "publishedDate");
        requestUrl.searchParams.set("order", "DESC");
        requestUrl.searchParams.set("size", String(PAGE_SIZE));
        requestUrl.searchParams.set("page", String(pageNumber));
      }

      const payload = await fetchJson(fetcher, requestUrl.toString());
      const releases = nestedReleases(payload);
      const notices = releases
        .map((release) => normalizeOcdsNotice(release, source, now))
        .filter((notice): notice is NormalizedOcdsNotice => notice !== null);
      if (notices.length) {
        await db.batch(notices.map((notice) => db.prepare(
          "INSERT INTO opportunities (source,source_id,title,buyer,category,region,published_at,deadline,estimated_value,url,summary,status) " +
          "VALUES (?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(source,source_id) DO UPDATE SET " +
          "title=excluded.title,buyer=excluded.buyer,category=excluded.category,region=excluded.region," +
          "published_at=excluded.published_at,deadline=excluded.deadline,estimated_value=excluded.estimated_value," +
          "url=excluded.url,summary=excluded.summary,status=excluded.status",
        ).bind(notice.source,notice.source_id,notice.title,notice.buyer,notice.category,notice.region,notice.published_at,notice.deadline,notice.estimated_value,notice.url,notice.summary,notice.status)));
      }
      imported += notices.length;
      pages += 1;

      if (source === "UK Find a Tender") {
        const links = payload.links && typeof payload.links === "object" ? payload.links as Record<string, unknown> : {};
        const next = stringValue(links.next);
        cursor = next && next !== requestUrl.toString() ? next : null;
        completed = !cursor;
        if (completed) {
          pageNumber = 1;
          cursor = null;
        }
      } else {
        const hasMore = releases.length >= PAGE_SIZE;
        pageNumber = hasMore ? pageNumber + 1 : 1;
        completed = !hasMore;
      }

      await db.prepare(
        "UPDATE global_source_sync_state SET cursor=?,page_number=?,window_start=?,window_end=?,last_finished_at=?,last_status=?,last_error=NULL,last_imported=?,updated_at=CURRENT_TIMESTAMP WHERE source=?",
      ).bind(cursor,pageNumber,completed ? null : window.from,completed ? null : window.to,now.toISOString(),completed ? "success" : "partial",imported,source).run();

      if (completed) break;
    }

    return { status: completed ? "success" : "partial", pages_processed: pages, notices_processed: imported, cycle_completed: completed };
  } catch (error) {
    const message = (error instanceof Error ? error.message : String(error)).slice(0, 700);
    await db.prepare(
      "UPDATE global_source_sync_state SET last_finished_at=?,last_status='error',last_error=?,last_imported=?,updated_at=CURRENT_TIMESTAMP WHERE source=?",
    ).bind(now.toISOString(),message,imported,source).run();
    throw error;
  } finally {
    await db.prepare("UPDATE global_source_sync_state SET lock_until=NULL WHERE source=? AND last_started_at=?")
      .bind(source,startedAt).run();
  }
}

export function syncFindTenderOpportunities(db: D1Database, now = new Date(), fetcher: typeof fetch = fetch) {
  return syncOcdsSource(db as unknown as SyncDatabase,"UK Find a Tender",now,fetcher,2);
}

export function syncContractsFinderOpportunities(db: D1Database, now = new Date(), fetcher: typeof fetch = fetch) {
  return syncOcdsSource(db as unknown as SyncDatabase,"UK Contracts Finder",now,fetcher,2);
}
