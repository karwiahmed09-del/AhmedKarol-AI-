const TUNEPS_API = "https://www.tuneps.tn/api2/portail/bid/master/data";
const PAGE_SIZE = 50;
const MAX_PAGES_PER_RUN = 3;
const SYNC_LOCK_MS = 8 * 60_000;
const LOOKBACK_DAYS = 7;

interface TunepsNotice {
  epBidMasterId?: unknown;
  bidNo?: unknown;
  bidModSeq?: unknown;
  bidNmFr?: unknown;
  bidNmEn?: unknown;
  bidNmAr?: unknown;
  bidInstNm?: unknown;
  publicDt?: unknown;
  bdRecvEndDt?: unknown;
  publicYn?: unknown;
  pbkStrFr?: unknown;
  pbkStrEn?: unknown;
  executionPlaceStrFr?: unknown;
  executionPlaceStrEn?: unknown;
}

interface TunepsPayload {
  code?: unknown;
  payload?: {
    total?: unknown;
    data?: unknown;
  };
}

export interface NormalizedTunepsOpportunity {
  source: "TUNEPS";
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

function text(value: unknown): string {
  return value == null ? "" : String(value).trim();
}

function decodeHtml(value: string): string {
  const entities: Record<string, string> = {
    "&amp;": "&",
    "&quot;": '"',
    "&#39;": "'",
    "&lt;": "<",
    "&gt;": ">",
    "&nbsp;": " ",
  };
  // Decode exactly one entity layer; do not recursively interpret escaped text.
  return value.replace(/&(?:amp|quot|#39|lt|gt|nbsp);/g, (entity) => entities[entity]).trim();
}

function tunisDate(value: Date): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Africa/Tunis",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(value);
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? "";
  return part("year") + "-" + part("month") + "-" + part("day");
}

function tunisTimestamp(value: unknown): string {
  const raw = text(value);
  if (!raw) return "";
  const match = raw.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(?:\.(\d+))?$/);
  if (match) {
    const millis = (match[3] ?? "").slice(0, 3).padEnd(3, "0");
    const parsed = new Date(match[1] + "T" + match[2] + "." + millis + "+01:00");
    return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : "";
  }
  const parsed = new Date(raw);
  return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : "";
}

export function normalizeTunepsOpportunity(
  item: TunepsNotice,
  now = new Date(),
): NormalizedTunepsOpportunity | null {
  const sourceId = text(item.epBidMasterId);
  const bidNo = text(item.bidNo);
  if (!/^\d+$/.test(sourceId) || !/^\d{8,20}$/.test(bidNo)) return null;

  const publishedAt = tunisTimestamp(item.publicDt);
  const deadline = tunisTimestamp(item.bdRecvEndDt);
  const publicFlag = text(item.publicYn).toUpperCase();
  const status: NormalizedTunepsOpportunity["status"] =
    publicFlag !== "Y" || !publishedAt || !deadline
      ? "review_required"
      : new Date(deadline).getTime() < now.getTime()
        ? "closed"
        : "open";

  const title = decodeHtml(
    text(item.bidNmFr) || text(item.bidNmEn) || text(item.bidNmAr) || "TUNEPS tender " + bidNo,
  );
  const buyer = decodeHtml(text(item.bidInstNm));
  const category = decodeHtml(text(item.pbkStrFr) || text(item.pbkStrEn));
  const region = decodeHtml(text(item.executionPlaceStrFr) || text(item.executionPlaceStrEn));
  const modification = text(item.bidModSeq) || "00";
  const url = "https://www.tuneps.tn/portail/offres/details/" +
    encodeURIComponent(sourceId) + "/" + encodeURIComponent(bidNo);

  const summary = [
    "Official TUNEPS public procurement notice.",
    "Tender number: " + bidNo + ".",
    "Modification sequence: " + modification + ".",
    publishedAt ? "Published: " + publishedAt + "." : "",
    deadline ? "Submission deadline: " + deadline + "." : "",
    "Public flag: " + (publicFlag || "unknown") + ".",
  ].filter(Boolean).join(" ").slice(0, 4000);

  return {
    source: "TUNEPS",
    source_id: sourceId,
    title: title.slice(0, 500),
    buyer,
    category,
    region,
    published_at: publishedAt,
    deadline,
    estimated_value: "",
    url,
    summary,
    status,
  };
}

async function fetchPage(
  fetcher: typeof fetch,
  offset: number,
  fromDate: string,
  toDate: string,
): Promise<{ total: number; data: TunepsNotice[] }> {
  const payload = {
    dataSearch: [
      { key: "publicDt", value: fromDate, specificSearch: ">" },
      { key: "publicDt", value: toDate, specificSearch: "<" },
    ],
    pagination: { offSet: offset, limit: PAGE_SIZE },
    sort: { nameCol: "publicDt", direction: "DESC nulls last" },
  };

  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await fetcher(TUNEPS_API, {
        method: "POST",
        headers: {
          Accept: "application/json, text/plain, */*",
          "Content-Type": "application/json",
          Origin: "https://www.tuneps.tn",
          Referer: "https://www.tuneps.tn/portail/offres",
          "User-Agent": "BidLensAI/1.0",
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(15_000),
      });

      if (!response.ok) {
        const body = (await response.text()).slice(0, 300);
        lastError = new Error("TUNEPS API HTTP " + response.status + (body ? ": " + body : ""));
        if (![408, 425, 429, 500, 502, 503, 504].includes(response.status)) break;
      } else {
        const result = await response.json() as TunepsPayload;
        const total = Number(result.payload?.total);
        const data = result.payload?.data;
        if (String(result.code) !== "200" || !Number.isSafeInteger(total) ||
            total < 0 || !Array.isArray(data)) {
          throw new Error("TUNEPS API returned an invalid listing payload");
        }
        return { total, data: data as TunepsNotice[] };
      }
    } catch (error) {
      lastError = error;
    }

    if (attempt < 2) {
      const delay = 500 * (2 ** attempt);
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
  throw new Error("TUNEPS API request failed: " + String(lastError).slice(0, 500));
}

/**
 * Imports a rolling seven-day window from the public TUNEPS listing API.
 * The API sorts newest-first; only three 50-record pages are fetched per run
 * to keep the Cloudflare free-tier subrequest budget bounded.
 */
export async function syncTunepsOpportunities(
  db: D1Database,
  now = new Date(),
  fetcher: typeof fetch = fetch,
): Promise<{
  status: "success" | "partial" | "locked";
  pages_processed: number;
  notices_processed: number;
  latest_window_complete: boolean;
}> {
  const source = "TUNEPS";
  const startedAt = now.toISOString();
  const initialLockUntil = new Date(now.getTime() + SYNC_LOCK_MS).toISOString();

  await db.prepare(
    "INSERT OR IGNORE INTO global_source_sync_state (source) VALUES (?)",
  ).bind(source).run();

  const lock = await db.prepare(
    "UPDATE global_source_sync_state SET lock_until = ?, last_started_at = ? " +
    "WHERE source = ? AND (lock_until IS NULL OR lock_until < ?)",
  ).bind(initialLockUntil, startedAt, source, startedAt).run();

  if (Number(lock.meta?.changes ?? 0) !== 1) {
    return {
      status: "locked",
      pages_processed: 0,
      notices_processed: 0,
      latest_window_complete: false,
    };
  }

  let pagesProcessed = 0;
  let noticesProcessed = 0;
  let windowStart = "";
  let windowEnd = "";
  let nextOffset = 0;
  let pageNumber = 1;
  let complete = false;

  try {
    const state = await db.prepare(
      "SELECT cursor, page_number, window_start, window_end " +
      "FROM global_source_sync_state WHERE source = ?",
    ).bind(source).first<{
      cursor: string | null;
      page_number: number;
      window_start: string | null;
      window_end: string | null;
    }>();

    if (state?.cursor !== null && state?.cursor !== undefined) {
      const parsedOffset = Number(state.cursor);
      if (!Number.isSafeInteger(parsedOffset) || parsedOffset < 0 ||
          !state.window_start || !state.window_end) {
        throw new Error("TUNEPS saved pagination state is invalid; refusing to skip notices.");
      }
      nextOffset = parsedOffset;
      pageNumber = Math.max(1, Number(state.page_number || 1));
      windowStart = state.window_start;
      windowEnd = state.window_end;
    } else {
      const fromDateValue = new Date(now.getTime());
      fromDateValue.setUTCDate(fromDateValue.getUTCDate() - LOOKBACK_DAYS);
      windowStart = tunisDate(fromDateValue);
      windowEnd = tunisDate(now);
    }

    for (let pageIndex = 0; pageIndex < MAX_PAGES_PER_RUN; pageIndex += 1) {
      let page = await fetchPage(fetcher, nextOffset, windowStart, windowEnd);

      // Une diminution du total sous le curseur invalide l'ancien décalage.
      // Reprendre depuis zéro évite de déclarer la fenêtre terminée trop tôt.
      if (nextOffset > 0 && page.total < nextOffset) {
        nextOffset = 0;
        pageNumber = 1;
        page = await fetchPage(fetcher, nextOffset, windowStart, windowEnd);
      }

      // Certaines réponses TUNEPS peuvent être temporairement vides.
      // Réessayer le même décalage sans avancer le curseur.
      for (let emptyAttempt = 0;
        page.data.length === 0 && page.total > nextOffset && emptyAttempt < 2;
        emptyAttempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 500 * (emptyAttempt + 1)));
        page = await fetchPage(fetcher, nextOffset, windowStart, windowEnd);
      }

      if (page.data.length === 0 && page.total > nextOffset) {
        throw new Error("TUNEPS returned an empty page after retries before the saved offset reached the advertised total.");
      }

      const unique = new Map<string, TunepsNotice>();
      for (const item of page.data) {
        const id = text(item.epBidMasterId);
        if (id) unique.set(id, item);
      }

      const normalized = Array.from(unique.values())
        .map((item) => normalizeTunepsOpportunity(item, now))
        .filter((item): item is NormalizedTunepsOpportunity => item !== null);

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
        noticesProcessed += normalized.length;
      }

      pagesProcessed += 1;
      nextOffset += page.data.length;
      pageNumber += 1;
      complete = nextOffset >= page.total;

      if (complete) break;

      // Persist the offset only after this page's notices have been committed.
      // A later failed request therefore resumes without losing earlier pages.
      const checkpointLockUntil = new Date(Date.now() + SYNC_LOCK_MS).toISOString();
      await db.prepare(
        "UPDATE global_source_sync_state SET cursor = ?, page_number = ?, " +
        "window_start = ?, window_end = ?, lock_until = ?, last_status = 'running', " +
        "last_error = NULL WHERE source = ? AND last_started_at = ?",
      ).bind(
        String(nextOffset), pageNumber, windowStart, windowEnd,
        checkpointLockUntil, source, startedAt,
      ).run();
    }

    if (complete) {
      await db.prepare(
        "UPDATE global_source_sync_state SET cursor = NULL, page_number = 1, " +
        "window_start = NULL, window_end = NULL, last_finished_at = ?, " +
        "last_status = 'success', last_error = NULL, last_imported = ?, " +
        "lock_until = NULL, updated_at = CURRENT_TIMESTAMP " +
        "WHERE source = ? AND last_started_at = ?",
      ).bind(new Date().toISOString(), noticesProcessed, source, startedAt).run();
    } else {
      await db.prepare(
        "UPDATE global_source_sync_state SET cursor = ?, page_number = ?, " +
        "window_start = ?, window_end = ?, last_finished_at = ?, " +
        "last_status = 'partial', last_error = NULL, last_imported = ?, " +
        "lock_until = NULL, updated_at = CURRENT_TIMESTAMP " +
        "WHERE source = ? AND last_started_at = ?",
      ).bind(
        String(nextOffset), pageNumber, windowStart, windowEnd,
        new Date().toISOString(), noticesProcessed, source, startedAt,
      ).run();
    }

    return {
      status: complete ? "success" : "partial",
      pages_processed: pagesProcessed,
      notices_processed: noticesProcessed,
      latest_window_complete: complete,
    };
  } catch (error) {
    await db.prepare(
      "UPDATE global_source_sync_state SET last_finished_at = ?, last_status = 'error', " +
      "last_error = ?, lock_until = NULL WHERE source = ? AND last_started_at = ?",
    ).bind(
      new Date().toISOString(),
      String(error).slice(0, 1000),
      source,
      startedAt,
    ).run();
    throw error;
  } finally {
    await db.prepare(
      "UPDATE global_source_sync_state SET lock_until = NULL " +
      "WHERE source = ? AND last_started_at = ?",
    ).bind(source, startedAt).run();
  }
}
