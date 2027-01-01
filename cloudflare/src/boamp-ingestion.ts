type BoampStatus = "open" | "closed" | "completed" | "review_required";

interface BoampRecord {
  idweb?: unknown;
  id?: unknown;
  objet?: unknown;
  nomacheteur?: unknown;
  famille_libelle?: unknown;
  code_departement?: unknown;
  code_departement_prestation?: unknown;
  dateparution?: unknown;
  datelimitereponse?: unknown;
  nature?: unknown;
  nature_libelle?: unknown;
  sousnature_libelle?: unknown;
  descripteur_libelle?: unknown;
  type_marche_facette?: unknown;
  titulaire?: unknown;
  url_avis?: unknown;
  donnees?: unknown;
}

interface BoampNotice {
  source: "BOAMP";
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
  status: BoampStatus;
}

interface BoampState {
  cursor: string | null;
  page_number: number;
  window_start: string | null;
  window_end: string | null;
}

type BoampStatement = {
  bind(...values: (string | number | null)[]): {
    run(): Promise<{ meta?: { changes?: number } }>;
    first<T = Record<string, unknown>>(): Promise<T | null>;
  };
  first<T = Record<string, unknown>>(): Promise<T | null>;
};
type BoampDatabase = {
  prepare(sql: string): BoampStatement;
  batch(statements: Array<ReturnType<BoampStatement["bind"]>>): Promise<unknown[]>;
};

const BOAMP_API = "https://boamp-datadila.opendatasoft.com/api/explore/v2.1/catalog/datasets/boamp/records";
const BOAMP_PAGE_SIZE = 100;
const BOAMP_MAX_PAGES_PER_RUN = 10;

function valueOf(value: unknown): string {
  if (value == null) return "";
  if (Array.isArray(value)) return value.map(valueOf).filter(Boolean).join(", ");
  if (typeof value === "string" || typeof value === "number") return String(value).trim();
  return "";
}

function boampDeadlineTimestamp(value: string): number {
  if (!value) return Number.NaN;
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(value);
  const timestamp = Date.parse(dateOnly ? value + "T23:59:59.999Z" : value);
  return Number.isFinite(timestamp) ? timestamp : Number.NaN;
}

export function normalizeBoampNotice(record: BoampRecord, now = new Date()): BoampNotice | null {
  const sourceId = valueOf(record.idweb) || valueOf(record.id);
  const title = valueOf(record.objet);
  if (!sourceId || !title) return null;

  const nature = valueOf(record.nature).toLowerCase();
  const natureLabel = valueOf(record.nature_libelle).toLowerCase();
  const subtype = valueOf(record.sousnature_libelle).toLowerCase();
  const cancelled = /annul|sans suite|abandon/.test(nature + " " + natureLabel + " " + subtype);
  const awarded = /attribution|résultat de marché|resultat de marche/.test(nature + " " + natureLabel + " " + subtype);
  const deadline = valueOf(record.datelimitereponse);
  const deadlineTimestamp = boampDeadlineTimestamp(deadline);
  const status: BoampStatus = cancelled
    ? "closed"
    : awarded
      ? "completed"
      : !deadline || !Number.isFinite(deadlineTimestamp)
        ? "review_required"
        : deadlineTimestamp < now.getTime()
          ? "closed"
          : "open";

  const region = valueOf(record.code_departement_prestation) || valueOf(record.code_departement);
  const categories = [
    valueOf(record.type_marche_facette),
    valueOf(record.descripteur_libelle),
    valueOf(record.famille_libelle),
  ].filter(Boolean);
  const winner = valueOf(record.titulaire);
  const rawData = valueOf(record.donnees);
  const summaryParts = [
    "Avis officiel BOAMP.",
    winner ? "Titulaire publié : " + winner + "." : "",
    rawData ? "Les détails contractuels et pièces complémentaires sont disponibles sur l'avis officiel." : "",
  ].filter(Boolean);

  const suppliedUrl = valueOf(record.url_avis);
  const officialUrl = suppliedUrl.startsWith("https://www.boamp.fr/")
    ? suppliedUrl
    : "https://www.boamp.fr/pages/avis/?q=idweb:" + encodeURIComponent(sourceId);

  return {
    source: "BOAMP",
    source_id: sourceId.slice(0, 240),
    title: title.slice(0, 500),
    buyer: valueOf(record.nomacheteur).slice(0, 500),
    category: Array.from(new Set(categories)).join(", ").slice(0, 500),
    region: region ? "France — département " + region : "France",
    published_at: valueOf(record.dateparution),
    deadline,
    estimated_value: "",
    url: officialUrl,
    summary: summaryParts.join(" ").slice(0, 2000),
    status,
  };
}

function boampWindow(now: Date): { from: string; to: string } {
  return {
    from: new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
    to: now.toISOString().slice(0, 10),
  };
}

export async function syncBoampOpportunities(
  db: D1Database,
  now = new Date(),
  fetcher: typeof fetch = fetch,
  maxPages = BOAMP_MAX_PAGES_PER_RUN,
): Promise<{ status: "success" | "partial" | "locked"; pages_processed: number; notices_processed: number; cycle_completed: boolean }> {
  const database = db as unknown as BoampDatabase;
  const source = "BOAMP";
  const startedAt = now.toISOString();
  const lockUntil = new Date(now.getTime() + 8 * 60 * 1000).toISOString();
  await database.prepare("INSERT OR IGNORE INTO global_source_sync_state (source) VALUES (?)").bind(source).run();
  const lock = await database.prepare(
    "UPDATE global_source_sync_state SET lock_until=?,last_started_at=? WHERE source=? AND (lock_until IS NULL OR lock_until<?)",
  ).bind(lockUntil, startedAt, source, startedAt).run();
  if (Number(lock.meta?.changes ?? 0) !== 1) {
    return { status: "locked", pages_processed: 0, notices_processed: 0, cycle_completed: false };
  }

  let pages = 0;
  let imported = 0;
  let completed = false;
  try {
    const state = await database.prepare(
      "SELECT cursor,page_number,window_start,window_end FROM global_source_sync_state WHERE source=?",
    ).bind(source).first<BoampState>();
    const window = state?.window_start && state?.window_end
      ? { from: state.window_start, to: state.window_end }
      : boampWindow(now);
    let offset = Math.max(0, Number(state?.cursor || 0));

    for (let page = 0; page < Math.max(1, Math.min(BOAMP_MAX_PAGES_PER_RUN, Math.floor(maxPages) || BOAMP_MAX_PAGES_PER_RUN)); page += 1) {
      const url = new URL(BOAMP_API);
      url.searchParams.set("limit", String(BOAMP_PAGE_SIZE));
      url.searchParams.set("offset", String(offset));
      url.searchParams.set("order_by", "dateparution,id");
      url.searchParams.set("where", 'dateparution >= "' + window.from + '" AND dateparution <= "' + window.to + '"');

      const response = await fetcher(url.toString(), {
        headers: { Accept: "application/json", "User-Agent": "BidLensAI/1.0" },
        signal: AbortSignal.timeout(25_000),
      });
      if (!response.ok) throw new Error("BOAMP API HTTP " + response.status);
      const payload = await response.json() as unknown;
      if (!payload || typeof payload !== "object" || Array.isArray(payload) ||
          !Array.isArray((payload as Record<string, unknown>).results)) {
        throw new Error("BOAMP API returned an invalid records collection");
      }
      const body = payload as { results: unknown[]; total_count?: unknown };
      const records = body.results.filter((item): item is BoampRecord =>
        Boolean(item) && typeof item === "object" && !Array.isArray(item));
      const notices = records
        .map((record) => normalizeBoampNotice(record, now))
        .filter((notice): notice is BoampNotice => notice !== null);

      if (notices.length) {
        await database.batch(notices.map((notice) => database.prepare(
          "INSERT INTO opportunities (source,source_id,title,buyer,category,region,published_at,deadline,estimated_value,url,summary,status) " +
          "VALUES (?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(source,source_id) DO UPDATE SET " +
          "title=excluded.title," +
          "buyer=CASE WHEN excluded.buyer<>'' THEN excluded.buyer ELSE opportunities.buyer END," +
          "category=CASE WHEN excluded.category<>'' THEN excluded.category ELSE opportunities.category END," +
          "region=CASE WHEN excluded.region<>'' AND excluded.region<>'France' THEN excluded.region " +
          "WHEN opportunities.region IS NULL OR opportunities.region='' THEN excluded.region ELSE opportunities.region END," +
          "published_at=COALESCE(NULLIF(excluded.published_at,''),opportunities.published_at)," +
          "deadline=COALESCE(NULLIF(excluded.deadline,''),opportunities.deadline)," +
          "estimated_value=COALESCE(NULLIF(excluded.estimated_value,''),opportunities.estimated_value)," +
          "url=CASE WHEN excluded.url LIKE 'https://www.boamp.fr/%' THEN excluded.url ELSE opportunities.url END," +
          "summary=CASE WHEN opportunities.summary IS NULL OR opportunities.summary='' THEN excluded.summary ELSE opportunities.summary END," +
          "status=excluded.status " +
          "WHERE opportunities.title IS NOT excluded.title OR opportunities.buyer IS NOT excluded.buyer " +
          "OR opportunities.category IS NOT excluded.category OR opportunities.region IS NOT excluded.region " +
          "OR opportunities.published_at IS NOT excluded.published_at OR opportunities.deadline IS NOT excluded.deadline " +
          "OR opportunities.url IS NOT excluded.url OR opportunities.summary IS NOT excluded.summary OR opportunities.status IS NOT excluded.status",
        ).bind(notice.source,notice.source_id,notice.title,notice.buyer,notice.category,notice.region,notice.published_at,notice.deadline,notice.estimated_value,notice.url,notice.summary,notice.status)));
      }
      pages += 1;
      imported += notices.length;
      offset += records.length;
      completed = records.length < BOAMP_PAGE_SIZE;

      await database.prepare(
        "UPDATE global_source_sync_state SET cursor=?,page_number=?,window_start=?,window_end=?,last_finished_at=?,last_status=?,last_error=NULL,last_imported=?,updated_at=CURRENT_TIMESTAMP WHERE source=?",
      ).bind(completed ? null : String(offset),completed ? 1 : Math.floor(offset / BOAMP_PAGE_SIZE) + 1,completed ? null : window.from,completed ? null : window.to,now.toISOString(),completed ? "success" : "partial",imported,source).run();
      if (completed) break;
    }
    return { status: completed ? "success" : "partial", pages_processed: pages, notices_processed: imported, cycle_completed: completed };
  } catch (error) {
    const message = (error instanceof Error ? error.message : String(error)).slice(0, 700);
    await database.prepare(
      "UPDATE global_source_sync_state SET last_finished_at=?,last_status='error',last_error=?,last_imported=?,updated_at=CURRENT_TIMESTAMP WHERE source=?",
    ).bind(now.toISOString(),message,imported,source).run();
    throw error;
  } finally {
    await database.prepare("UPDATE global_source_sync_state SET lock_until=NULL WHERE source=? AND last_started_at=?")
      .bind(source,startedAt).run();
  }
}
