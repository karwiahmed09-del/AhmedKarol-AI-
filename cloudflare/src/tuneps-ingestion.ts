const TUNEPS_API = "https://www.tuneps.tn/api2/portail/bid/master/data";
const PAGE_SIZE = 50;
const MAX_PAGES_PER_RUN = 3;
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
      { key: "publicDt", value: fromDate, specificSearch: ">=" },
      { key: "publicDt", value: toDate, specificSearch: "<=" },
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
  status: "success" | "partial";
  pages_processed: number;
  notices_processed: number;
  latest_window_complete: boolean;
}> {
  const fromDateValue = new Date(now.getTime());
  fromDateValue.setUTCDate(fromDateValue.getUTCDate() - LOOKBACK_DAYS);
  const fromDate = tunisDate(fromDateValue);
  const toDate = tunisDate(now);

  const first = await fetchPage(fetcher, 0, fromDate, toDate);
  const pages = [first];
  let nextOffset = first.data.length;

  for (let page = 1; page < MAX_PAGES_PER_RUN && nextOffset < first.total; page++) {
    if (nextOffset <= 0) break;
    await new Promise((resolve) => setTimeout(resolve, 200));
    const nextPage = await fetchPage(fetcher, nextOffset, fromDate, toDate);
    pages.push(nextPage);
    nextOffset += nextPage.data.length;
    if (nextPage.data.length === 0) break;
  }

  const unique = new Map<string, TunepsNotice>();
  for (const page of pages) {
    for (const item of page.data) {
      const id = text(item.epBidMasterId);
      if (id) unique.set(id, item);
    }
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
  }

  const fetchedCount = pages.reduce((sum, page) => sum + page.data.length, 0);
  const complete = fetchedCount >= first.total;
  return {
    status: complete ? "success" : "partial",
    pages_processed: pages.length,
    notices_processed: normalized.length,
    latest_window_complete: complete,
  };
}
