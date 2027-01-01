type AwardStatus = "completed" | "closed";

export interface CanadaBuysAward {
  source_id: string;
  title: string;
  buyer: string;
  category: string;
  region: string;
  published_at: string;
  url: string;
  summary: string;
  status: AwardStatus;
  awardee: string;
  award_amount: string;
  award_currency: string;
}

type Bound = {
  run(): Promise<{ meta?: { changes?: number } }>;
};
type Statement = { bind(...values: (string | number | null)[]): Bound };
type Database = {
  prepare(sql: string): Statement;
  batch(statements: Bound[]): Promise<unknown[]>;
};

const BASE_URL = "https://canadabuys.canada.ca/opendata/pub/";
const MAX_ROWS = 8_000;
const MAX_BYTES = 25_000_000;
const BATCH_SIZE = 80;

function value(record: Record<string, string>, ...keys: string[]): string {
  for (const key of keys) {
    const found = (record[key] ?? "").trim();
    if (found) return found;
  }
  return "";
}

/** RFC 4180 CSV reader for the official bilingual CanadaBuys award feed. */
export function parseCanadaBuysAwardCsv(input: string): Record<string, string>[] {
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
        } else quoted = false;
      } else field += character;
      continue;
    }
    if (character === '"' && field.length === 0) quoted = true;
    else if (character === ",") {
      row.push(field);
      field = "";
    } else if (character === "\n" || character === "\r") {
      row.push(field);
      field = "";
      if (row.some((cell) => cell.length > 0)) rows.push(row);
      row = [];
      if (character === "\r" && text[index + 1] === "\n") index += 1;
    } else field += character;
  }
  if (quoted) throw new Error("CanadaBuys award CSV contains an unterminated quoted field");
  if (field.length || row.length) {
    row.push(field);
    if (row.some((cell) => cell.length > 0)) rows.push(row);
  }
  if (!rows.length) return [];
  const headers = rows.shift()!.map((header) => header.trim());
  const required = [
    "referenceNumber-numeroReference",
    "title-titre-eng",
    "awardStatus-attributionStatut-eng",
    "contractAwardDate-dateAttributionContrat",
  ];
  if (required.some((header) => !headers.includes(header))) {
    throw new Error("CanadaBuys award CSV is missing required official columns");
  }
  return rows.map((cells) => {
    const record: Record<string, string> = {};
    headers.forEach((header, index) => {
      if (header) record[header] = cells[index] ?? "";
    });
    return record;
  });
}

export function canadaBuysFiscalYear(now = new Date()): string {
  const year = now.getUTCFullYear() - (now.getUTCMonth() < 3 ? 1 : 0);
  return year + "-" + (year + 1);
}

export function normalizeCanadaBuysAward(
  record: Record<string, string>,
): CanadaBuysAward | null {
  const reference = value(record, "referenceNumber-numeroReference");
  const title = value(record, "title-titre-eng", "title-titre-fra");
  const sourceStatus = value(
    record,
    "awardStatus-attributionStatut-eng",
    "awardStatus-attributionStatut-fra",
  ).toLowerCase();
  if (!reference || !title) return null;
  let status: AwardStatus;
  if (/cancel|annul/.test(sourceStatus)) status = "closed";
  else if (/^(active|expired|actif|expire|expiré)$/.test(sourceStatus)) status = "completed";
  else return null;

  const amendment = value(record, "amendmentNumber-numeroModification");
  const sourceId = (reference + (amendment ? "-amendment-" + amendment : "")).slice(0, 240);
  const buyer = value(
    record,
    "contractingEntityName-nomEntitContractante-eng",
    "contractingEntityName-nomEntitContractante-fra",
  );
  const category = value(record, "procurementCategory-categorieApprovisionnement");
  const goods = value(record, "gsinDescription-nibsDescription-eng", "unspscDescription-eng");
  const region = value(
    record,
    "regionsOfDelivery-regionsLivraison-eng",
    "regionsOfDelivery-regionsLivraison-fra",
  );
  const awardDate = value(record, "contractAwardDate-dateAttributionContrat");
  const publicationDate = value(record, "publicationDate-datePublication");
  const supplier = value(
    record,
    "supplierLegalName-nomLegalFournisseur-eng",
    "supplierLegalName-nomLegalFournisseur-fra",
  );
  const totalContractValue = value(record, "totalContractValue-valeurTotaleContrat");
  const contractAmount = value(record, "contractAmount-montantContrat");
  // Some official rows publish 0.00 for totalContractValue while contractAmount
  // contains the actual awarded amount. Prefer a positive total, otherwise fall
  // back to the contract amount rather than treating zero as a real award value.
  const amount = totalContractValue && Number(totalContractValue) > 0
    ? totalContractValue
    : contractAmount && Number(contractAmount) > 0
      ? contractAmount
      : "";
  const currency = value(record, "contractCurrency-contratMonnaie") || "CAD";
  const description = value(
    record,
    "awardDescription-descriptionAttribution-eng",
    "awardDescription-descriptionAttribution-fra",
  );
  const solicitation = value(record, "solicitationNumber-numeroSollicitation");
  const contract = value(record, "contractNumber-numeroContrat");
  const summary = [
    "Official Government of Canada award notice. Source: CanadaBuys, Government of Canada (Open Government Licence — Canada).",
    supplier ? "Awarded supplier: " + supplier + "." : "",
    amount ? "Published contract value: " + amount + " " + currency + " (award value, not an estimate)." : "",
    awardDate ? "Contract award date: " + awardDate + "." : "",
    contract ? "Contract number: " + contract + "." : "",
    solicitation ? "Related solicitation: " + solicitation + "." : "",
    description,
  ].filter(Boolean).join(" ").slice(0, 2_000);

  return {
    source_id: sourceId,
    title: title.slice(0, 500),
    buyer: buyer.slice(0, 500),
    category: [category.replace(/^\*+/, ""), goods].filter(Boolean).join(" · ").slice(0, 500),
    region: region ? "Canada · " + region.slice(0, 450) : "Canada",
    published_at: publicationDate || awardDate,
    url: "https://canadabuys.canada.ca/en/tender-opportunities/award-notice/" + encodeURIComponent(reference),
    summary,
    status,
    awardee: supplier.slice(0, 500),
    award_amount: amount,
    award_currency: amount ? currency : "",
  };
}

export async function syncCanadaBuysAwards(
  db: D1Database,
  now = new Date(),
  fetcher: typeof fetch = fetch,
): Promise<{ status: "success" | "locked"; pages_processed: number; notices_processed: number; cycle_completed: boolean }> {
  const database = db as unknown as Database;
  const source = "CanadaBuys Awards";
  const startedAt = now.toISOString();
  const lockUntil = new Date(now.getTime() + 8 * 60_000).toISOString();
  await database.prepare("INSERT OR IGNORE INTO global_source_sync_state (source) VALUES (?)").bind(source).run();
  const lock = await database.prepare(
    "UPDATE global_source_sync_state SET lock_until=?,last_started_at=? WHERE source=? AND (lock_until IS NULL OR lock_until<?)",
  ).bind(lockUntil, startedAt, source, startedAt).run();
  if (Number(lock.meta?.changes ?? 0) !== 1) {
    return { status: "locked", pages_processed: 0, notices_processed: 0, cycle_completed: false };
  }

  let imported = 0;
  try {
    const fiscalYear = canadaBuysFiscalYear(now);
    const endpoint = BASE_URL + fiscalYear + "-awardNotice-avisAttribution.csv";
    const response = await fetcher(endpoint, {
      headers: { Accept: "text/csv", "User-Agent": "BidLensAI/1.0" },
      signal: AbortSignal.timeout(60_000),
    });
    if (!response.ok) throw new Error("CanadaBuys award CSV HTTP " + response.status);
    const csv = await response.text();
    if (new TextEncoder().encode(csv).byteLength > MAX_BYTES) {
      throw new Error("CanadaBuys award CSV exceeded the safe 25 MB response cap");
    }
    if (!csv.trim()) throw new Error("CanadaBuys award CSV was empty");
    const records = parseCanadaBuysAwardCsv(csv);
    if (records.length > MAX_ROWS) {
      throw new Error("CanadaBuys award CSV exceeded the safe row cap: " + records.length);
    }
    const byId = new Map<string, CanadaBuysAward>();
    for (const record of records) {
      const award = normalizeCanadaBuysAward(record);
      if (award) byId.set(award.source_id, award);
    }
    const awards = [...byId.values()];
    if (!awards.length) throw new Error("CanadaBuys award CSV contained no valid award notices");

    for (let start = 0; start < awards.length; start += BATCH_SIZE) {
      const chunk = awards.slice(start, start + BATCH_SIZE);
      await database.batch(chunk.map((award) => database.prepare(
        "INSERT INTO opportunities (source,source_id,title,buyer,category,region,published_at,deadline,estimated_value,url,summary,status,awardee,award_amount,award_currency) " +
        "VALUES (?,?,?,?,?,?,?,NULL,'',?,?,?,?,?,?) ON CONFLICT(source,source_id) DO UPDATE SET " +
        "title=excluded.title," +
        "buyer=CASE WHEN excluded.buyer<>'' THEN excluded.buyer ELSE opportunities.buyer END," +
        "category=CASE WHEN excluded.category<>'' THEN excluded.category ELSE opportunities.category END," +
        "region=CASE WHEN excluded.region<>'Canada' THEN excluded.region ELSE opportunities.region END," +
        "published_at=COALESCE(NULLIF(excluded.published_at,''),opportunities.published_at)," +
        "url=excluded.url,summary=excluded.summary,status=excluded.status," +
        "awardee=COALESCE(NULLIF(excluded.awardee,''),opportunities.awardee)," +
        "award_amount=COALESCE(NULLIF(excluded.award_amount,''),opportunities.award_amount)," +
        "award_currency=COALESCE(NULLIF(excluded.award_currency,''),opportunities.award_currency) " +
        "WHERE opportunities.title IS NOT excluded.title OR opportunities.buyer IS NOT excluded.buyer " +
        "OR opportunities.category IS NOT excluded.category OR opportunities.region IS NOT excluded.region " +
        "OR opportunities.published_at IS NOT excluded.published_at OR opportunities.url IS NOT excluded.url " +
        "OR opportunities.summary IS NOT excluded.summary OR opportunities.status IS NOT excluded.status " +
        "OR opportunities.awardee IS NOT COALESCE(NULLIF(excluded.awardee,''),opportunities.awardee) " +
        "OR opportunities.award_amount IS NOT COALESCE(NULLIF(excluded.award_amount,''),opportunities.award_amount) " +
        "OR opportunities.award_currency IS NOT COALESCE(NULLIF(excluded.award_currency,''),opportunities.award_currency)",
      ).bind(
        source, award.source_id, award.title, award.buyer, award.category, award.region,
        award.published_at, award.url, award.summary, award.status,
        award.awardee, award.award_amount, award.award_currency,
      )));
      imported += chunk.length;
    }

    await database.prepare(
      "UPDATE global_source_sync_state SET cursor=NULL,page_number=1,window_start=NULL,window_end=NULL,last_finished_at=?,last_status='success',last_error=NULL,last_imported=?,updated_at=CURRENT_TIMESTAMP WHERE source=?",
    ).bind(new Date().toISOString(), imported, source).run();
    return { status: "success", pages_processed: 1, notices_processed: imported, cycle_completed: true };
  } catch (error) {
    const message = (error instanceof Error ? error.message : String(error)).slice(0, 700);
    await database.prepare(
      "UPDATE global_source_sync_state SET last_finished_at=?,last_status='error',last_error=?,last_imported=?,updated_at=CURRENT_TIMESTAMP WHERE source=?",
    ).bind(new Date().toISOString(), message, imported, source).run();
    throw error;
  } finally {
    await database.prepare("UPDATE global_source_sync_state SET lock_until=NULL WHERE source=? AND last_started_at=?")
      .bind(source, startedAt).run();
  }
}
