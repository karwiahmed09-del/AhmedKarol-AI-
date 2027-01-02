type CanadaBuysStatus = "open" | "closed" | "completed" | "review_required";

interface CanadaBuysNotice {
  source: "CanadaBuys";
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
  status: CanadaBuysStatus;
}

type CanadaStatement = {
  bind(...values: (string | number | null)[]): {
    run(): Promise<{ meta?: { changes?: number } }>;
    first<T = Record<string, unknown>>(): Promise<T | null>;
  };
  first<T = Record<string, unknown>>(): Promise<T | null>;
};
type CanadaDatabase = {
  prepare(sql: string): CanadaStatement;
  batch(statements: Array<ReturnType<CanadaStatement["bind"]>>): Promise<unknown[]>;
};

const CANADABUYS_OPEN_CSV = "https://canadabuys.canada.ca/opendata/pub/openTenderNotice-ouvertAvisAppelOffres.csv";
const CANADABUYS_MAX_ROWS = 1_200;
const CANADABUYS_BATCH_SIZE = 80;

function csvCell(row: string[], field: string): void {
  row.push(field);
}

/** RFC 4180 parser: handles escaped quotes, commas and embedded CR/LF in quoted cells. */
export function parseCanadaBuysCsv(input: string): Record<string, string>[] {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (quoted) {
      if (character === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        field += character;
      }
      continue;
    }
    if (character === '"' && field.length === 0) {
      quoted = true;
    } else if (character === ",") {
      csvCell(row, field);
      field = "";
    } else if (character === "\n" || character === "\r") {
      csvCell(row, field);
      field = "";
      if (row.some((value) => value.length > 0)) rows.push(row);
      row = [];
      if (character === "\r" && text[index + 1] === "\n") index += 1;
    } else {
      field += character;
    }
  }
  if (quoted) throw new Error("CanadaBuys CSV contains an unterminated quoted field");
  if (field.length || row.length) {
    csvCell(row, field);
    if (row.some((value) => value.length > 0)) rows.push(row);
  }
  if (!rows.length) return [];

  const headers = rows.shift()!.map((header) => header.trim());
  const hasClosingDateHeader =
    headers.includes("tenderClosingDate-appelOffresDateCloture") ||
    headers.includes("tenderClosingDate-appelOffresdateCloture");
  if (!headers.includes("referenceNumber-numeroReference") ||
      !headers.includes("title-titre-eng") ||
      !hasClosingDateHeader) {
    throw new Error("CanadaBuys CSV is missing required official columns");
  }

  return rows.map((values) => {
    const record: Record<string, string> = {};
    headers.forEach((header, index) => {
      if (header) record[header] = values[index] ?? "";
    });
    return record;
  });
}

function canadaValue(record: Record<string, string>, ...keys: string[]): string {
  for (const key of keys) {
    const value = (record[key] ?? "").trim();
    if (value) return value;
  }
  return "";
}

function normalizeCanadaDeadline(value: string): string {
  if (!value) return "";
  const normalized = value.trim().replace(/^(\d{4})\/(\d{2})\/(\d{2})/, "$1-$2-$3");
  if (/^\d{4}-\d{2}-\d{2}$/.test(normalized)) {
    return normalized + "T23:59:59.999-05:00";
  }
  if (/[zZ]$|[+-]\d{2}:?\d{2}$/.test(normalized)) return normalized;
  return normalized + "-05:00";
}

function canadaDeadlineTimestamp(value: string): number {
  const normalized = normalizeCanadaDeadline(value);
  if (!normalized) return Number.NaN;
  const timestamp = Date.parse(normalized);
  return Number.isFinite(timestamp) ? timestamp : Number.NaN;
}

export function normalizeCanadaBuysNotice(
  record: Record<string, string>,
  now = new Date(),
): CanadaBuysNotice | null {
  const reference = canadaValue(record, "referenceNumber-numeroReference");
  const title = canadaValue(record, "title-titre-eng", "title-titre-fra");
  if (!reference || !title) return null;

  const rawDeadline = canadaValue(
    record,
    "tenderClosingDate-appelOffresDateCloture",
    "tenderClosingDate-appelOffresdateCloture",
  );
  const deadline = normalizeCanadaDeadline(rawDeadline);
  const deadlineTimestamp = canadaDeadlineTimestamp(rawDeadline);
  const sourceStatus = canadaValue(
    record,
    "tenderStatus-appelOffresStatut-eng",
    "tenderStatus-tenderStatut-eng",
  ).toLowerCase();
  const cancelled = /cancel|annul|withdraw/.test(sourceStatus);
  const awarded = /award|attribu|active award/.test(sourceStatus);
  const status: CanadaBuysStatus = cancelled
    ? "closed"
    : awarded
      ? "completed"
      : !deadline || !Number.isFinite(deadlineTimestamp)
        ? "review_required"
        : deadlineTimestamp < now.getTime()
          ? "closed"
          : "open";

  const category = canadaValue(record, "procurementCategory-categorieApprovisionnement");
  const gsin = canadaValue(record, "gsinDescription-nibsDescription-eng", "unspscDescription-eng");
  const region = canadaValue(
    record,
    "regionsOfDelivery-regionsLivraison-eng",
    "regionsOfOpportunity-regionAppelOffres-eng",
  );
  const buyer = canadaValue(
    record,
    "contractingEntityName-nomEntitContractante-eng",
    "contractingEntityName-nomEntitContractante-fra",
  );
  const publicationDate = canadaValue(record, "publicationDate-datePublication");
  const solicitation = canadaValue(record, "solicitationNumber-numeroSollicitation");
  const description = canadaValue(
    record,
    "tenderDescription-descriptionAppelOffres-eng",
    "tenderDescription-descriptionAppelOffres-fra",
  );
  const externalUrl = canadaValue(record, "noticeURL-URLavis-eng", "noticeURL-URLavis-fra");
  const url = /^https:\/\//i.test(externalUrl)
    ? externalUrl
    : "https://canadabuys.canada.ca/en/tender-opportunities/tender-notice/" + encodeURIComponent(reference);
  const categoryText = [category.replace(/^\*+/, ""), gsin].filter(Boolean).join(" · ");

  return {
    source: "CanadaBuys",
    source_id: reference.slice(0, 240),
    title: title.slice(0, 500),
    buyer: buyer.slice(0, 500),
    category: categoryText.slice(0, 500),
    region: region ? "Canada · " + region : "Canada",
    published_at: publicationDate,
    deadline,
    estimated_value: "",
    url,
    summary: [
      "Official Government of Canada procurement notice. Source: CanadaBuys, Government of Canada (Open Government Licence — Canada).",
      solicitation ? "Solicitation number: " + solicitation + "." : "",
      description || "Consult the official notice for specifications and submission instructions.",
    ].filter(Boolean).join(" ").slice(0, 2000),
    status,
  };
}

export async function syncCanadaBuysOpportunities(
  db: D1Database,
  now = new Date(),
  fetcher: typeof fetch = fetch,
): Promise<{ status: "success" | "locked"; pages_processed: number; notices_processed: number; cycle_completed: boolean }> {
  const database = db as unknown as CanadaDatabase;
  const source = "CanadaBuys";
  const startedAt = now.toISOString();
  const lockUntil = new Date(now.getTime() + 8 * 60 * 1000).toISOString();
  await database.prepare("INSERT OR IGNORE INTO global_source_sync_state (source) VALUES (?)").bind(source).run();
  const lock = await database.prepare(
    "UPDATE global_source_sync_state SET lock_until=?,last_started_at=? WHERE source=? AND (lock_until IS NULL OR lock_until<?)",
  ).bind(lockUntil,startedAt,source,startedAt).run();
  if (Number(lock.meta?.changes ?? 0) !== 1) {
    return { status: "locked", pages_processed: 0, notices_processed: 0, cycle_completed: false };
  }

  let imported = 0;
  try {
    const response = await fetcher(CANADABUYS_OPEN_CSV, {
      headers: { Accept: "text/csv", "User-Agent": "BidLensAI/1.0" },
      signal: AbortSignal.timeout(60_000),
    });
    if (!response.ok) throw new Error("CanadaBuys open CSV HTTP " + response.status);
    const csv = await response.text();
    if (!csv.trim()) throw new Error("CanadaBuys open CSV was empty");
    const records = parseCanadaBuysCsv(csv);
    if (records.length > CANADABUYS_MAX_ROWS) {
      throw new Error("CanadaBuys open CSV exceeded the safe row cap: " + records.length);
    }
    const notices = records
      .map((record) => normalizeCanadaBuysNotice(record, now))
      .filter((notice): notice is CanadaBuysNotice => notice !== null);
    if (!notices.length) throw new Error("CanadaBuys open CSV contained no valid tender notices");

    for (let start = 0; start < notices.length; start += CANADABUYS_BATCH_SIZE) {
      const chunk = notices.slice(start, start + CANADABUYS_BATCH_SIZE);
      await database.batch(chunk.map((notice) => database.prepare(
        "INSERT INTO opportunities (source,source_id,title,buyer,category,region,published_at,deadline,estimated_value,url,summary,status) " +
        "VALUES (?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(source,source_id) DO UPDATE SET " +
        "title=excluded.title," +
        "buyer=CASE WHEN excluded.buyer<>'' THEN excluded.buyer ELSE opportunities.buyer END," +
        "category=CASE WHEN excluded.category<>'' THEN excluded.category ELSE opportunities.category END," +
        "region=CASE WHEN excluded.region<>'Canada' THEN excluded.region ELSE opportunities.region END," +
        "published_at=COALESCE(NULLIF(excluded.published_at,''),opportunities.published_at)," +
        "deadline=COALESCE(NULLIF(excluded.deadline,''),opportunities.deadline)," +
        "url=CASE WHEN excluded.url LIKE 'https://%' THEN excluded.url ELSE opportunities.url END," +
        "summary=CASE WHEN excluded.summary<>'' THEN excluded.summary ELSE opportunities.summary END," +
        "status=excluded.status " +
        "WHERE opportunities.title IS NOT excluded.title OR opportunities.buyer IS NOT excluded.buyer " +
        "OR opportunities.category IS NOT excluded.category OR opportunities.region IS NOT excluded.region " +
        "OR opportunities.published_at IS NOT excluded.published_at OR opportunities.deadline IS NOT excluded.deadline " +
        "OR opportunities.url IS NOT excluded.url OR opportunities.summary IS NOT excluded.summary OR opportunities.status IS NOT excluded.status",
      ).bind(notice.source,notice.source_id,notice.title,notice.buyer,notice.category,notice.region,notice.published_at,notice.deadline,notice.estimated_value,notice.url,notice.summary,notice.status)));
      imported += chunk.length;
    }

    await database.prepare(
      "UPDATE global_source_sync_state SET cursor=NULL,page_number=1,window_start=NULL,window_end=NULL,last_finished_at=?,last_status='success',last_error=NULL,last_imported=?,updated_at=CURRENT_TIMESTAMP WHERE source=?",
    ).bind(new Date().toISOString(),imported,source).run();
    return { status: "success", pages_processed: 1, notices_processed: imported, cycle_completed: true };
  } catch (error) {
    const message = (error instanceof Error ? error.message : String(error)).slice(0, 700);
    await database.prepare(
      "UPDATE global_source_sync_state SET last_finished_at=?,last_status='error',last_error=?,last_imported=?,updated_at=CURRENT_TIMESTAMP WHERE source=?",
    ).bind(new Date().toISOString(),message,imported,source).run();
    throw error;
  } finally {
    await database.prepare("UPDATE global_source_sync_state SET lock_until=NULL WHERE source=? AND last_started_at=?")
      .bind(source,startedAt).run();
  }
}
