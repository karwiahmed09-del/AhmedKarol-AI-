const HAICOP_ORIGIN = "https://www.marchespublics.gov.tn";
const RESULTS_PATH = "/fr/resultats";
const RESULT_COLUMNS = [
  "id", "tender_id", "organization_name", "objet",
  "objet_lot_article", "award_category", "publication_date",
] as const;
const RETRYABLE_HAICOP_STATUSES = new Set([408, 425, 429, 500, 502, 503, 504, 520, 521, 522, 523, 524]);

type ResultListRow = {
  id?: unknown;
  award_category?: unknown;
  publication_date?: unknown;
  lot?: {
    TenderID?: unknown;
    title_fr?: unknown;
    tender?: {
      title_fr?: unknown;
      organization?: { name_fr?: unknown } | null;
    } | null;
  } | null;
};

type ResultsPayload = {
  authorized?: boolean;
  recordsTotal?: number;
  recordsFiltered?: number;
  data?: ResultListRow[];
};

type Bound = {
  run(): Promise<{ meta?: { changes?: number } }>;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
};
type Statement = { bind(...values: (string | number | null)[]): Bound };
export interface HaicopResultsDatabase {
  prepare(sql: string): Statement;
  batch(statements: Bound[]): Promise<Array<{ meta?: { changes?: number } }>>;
}

export type HaicopOutcome = "awarded" | "unsuccessful" | "cancelled" | "unknown";
export interface HaicopAwardResult {
  result_id: string;
  tender_source_id: string;
  lot_title: string;
  tender_title: string;
  buyer: string;
  result_category: string;
  outcome: HaicopOutcome;
  publication_date: string;
  amount_ht: string | null;
  amount_ttc: string | null;
  currency: string | null;
  awardee: string | null;
  reason: string | null;
  source_url: string;
  verified_at: string;
}

function decodeHtmlEntity(entity: string): string {
  const named: Record<string, string> = {
    "&amp;": "&",
    "&apos;": "'",
    "&gt;": ">",
    "&lt;": "<",
    "&nbsp;": " ",
    "&quot;": '"',
    "&#160;": " ",
  };
  const normalized = entity.toLowerCase();
  if (Object.prototype.hasOwnProperty.call(named, normalized)) return named[normalized];

  const codePoint = normalized.startsWith("&#x")
    ? Number.parseInt(normalized.slice(3, -1), 16)
    : Number.parseInt(normalized.slice(2, -1), 10);
  if (!Number.isInteger(codePoint) || codePoint <= 0 || codePoint > 0x10ffff ||
      (codePoint >= 0xd800 && codePoint <= 0xdfff)) {
    return "\uFFFD";
  }
  return String.fromCodePoint(codePoint);
}

function cleanHtml(value: string): string {
  return value
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<\/p\s*>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    // Decode entities in one pass. Recursive decoding can turn escaped text
    // into markup and was flagged by CodeQL as double unescaping.
    .replace(/&(?:nbsp|amp|quot|apos|lt|gt);|&#(?:\d+|x[0-9a-f]+);/gi, decodeHtmlEntity)
    .replace(/\s+/g, " ")
    .trim();
}

function outcomeFromCategory(category: string): HaicopOutcome {
  const normalized = category.normalize("NFKC").toLocaleLowerCase().trim();
  if (normalized === "attribué" || normalized === "attribue" || normalized === "awarded") return "awarded";
  if (normalized === "infructueux" || normalized === "unsuccessful") return "unsuccessful";
  if (normalized === "annulé" || normalized === "annule" || normalized === "cancelled" || normalized === "canceled") return "cancelled";
  return "unknown";
}

// HAICOP's public result catalogue currently exposes these category identifiers.
// They were cross-checked against the corresponding official detail-page labels.
const OUTCOME_BY_CATEGORY_ID: Record<number, {label:string;outcome:HaicopOutcome}> = {
  156: {label:"Annulé",outcome:"cancelled"},
  157: {label:"Attribué",outcome:"awarded"},
  158: {label:"Infructueux",outcome:"unsuccessful"},
};

function normalizeListedResult(row: ResultListRow, verifiedAt: string): HaicopAwardResult | null {
  const resultId = typeof row.id === "string" ? row.id : "";
  const tenderId = typeof row.lot?.TenderID === "string" ? row.lot.TenderID : "";
  if (!/^Award-[A-Za-z0-9-]+$/.test(resultId) || !/^Tender-[A-Za-z0-9-]+$/.test(tenderId)) {
    return null;
  }
  const categoryId = Number(row.award_category);
  const category = OUTCOME_BY_CATEGORY_ID[categoryId] || {
    label: "Unknown category " + String(row.award_category ?? "missing"),
    outcome: "unknown" as const,
  };
  return {
    result_id: resultId,
    tender_source_id: tenderId,
    lot_title: typeof row.lot?.title_fr === "string" ? row.lot.title_fr : "",
    tender_title: typeof row.lot?.tender?.title_fr === "string" ? row.lot.tender.title_fr : "",
    buyer: typeof row.lot?.tender?.organization?.name_fr === "string" ? row.lot.tender.organization.name_fr : "",
    result_category: category.label,
    outcome: category.outcome,
    publication_date: typeof row.publication_date === "string" ? row.publication_date : "",
    amount_ht: null,
    amount_ttc: null,
    currency: null,
    awardee: null,
    reason: null,
    source_url: HAICOP_ORIGIN + RESULTS_PATH + "/" + resultId,
    verified_at: verifiedAt,
  };
}

function amountCurrency(amount: string | null): string | null {
  if (!amount) return null;
  const match = amount.match(/\b(TND|DT|USD|EUR|GBP|MAD|DZD)\b/i);
  return match ? match[1].toUpperCase() : null;
}

export function parseHaicopAwardDetail(
  html: string,
  resultId: string,
  expectedTenderId: string,
  verifiedAt = new Date().toISOString(),
): HaicopAwardResult | null {
  if (!/^Award-[A-Za-z0-9-]+$/.test(resultId) || !/^Tender-[A-Za-z0-9-]+$/.test(expectedTenderId)) return null;
  const fields = new Map<string, string>();
  // HAICOP templates can render the label cell as either <th> or <td>.
  const rowPattern = /<tr\b[^>]*>\s*<(?:th|td)\b[^>]*>([\s\S]*?)<\/(?:th|td)>\s*<(?:th|td)\b[^>]*>([\s\S]*?)<\/(?:th|td)>\s*<\/tr>/gi;
  for (const match of html.matchAll(rowPattern)) fields.set(cleanHtml(match[1]), cleanHtml(match[2]));
  const tenderId = fields.get("Id") || "";
  const category = fields.get("Catégorie de résultat") || "";
  if (tenderId !== expectedTenderId || !category) return null;

  const amountHt = fields.get("Montant HT") || null;
  const amountTtc = fields.get("Montant TTC") || null;
  const awardee = fields.get("Raison sociale fr") || fields.get("Nom et prénom") || null;
  const sourceUrl = HAICOP_ORIGIN + RESULTS_PATH + "/" + resultId;
  return {
    result_id: resultId,
    tender_source_id: tenderId,
    lot_title: fields.get("Objet Lot/Article") || "",
    tender_title: fields.get("Objet") || "",
    buyer: fields.get("Acheteur public") || "",
    result_category: category,
    outcome: outcomeFromCategory(category),
    publication_date: fields.get("Date de publication") || "",
    amount_ht: amountHt,
    amount_ttc: amountTtc,
    currency: amountCurrency(amountHt) || amountCurrency(amountTtc),
    awardee: outcomeFromCategory(category) === "awarded" ? awardee : null,
    reason: outcomeFromCategory(category) === "awarded" ? null : (fields.get("Motif") || null),
    source_url: sourceUrl,
    verified_at: verifiedAt,
  };
}

function resultsListUrl(start: number, length: number, draw: number): string {
  const url = new URL(RESULTS_PATH, HAICOP_ORIGIN);
  const params = url.searchParams;
  params.set("draw", String(draw));
  params.set("start", String(start));
  params.set("length", String(length));
  params.set("search[value]", "");
  params.set("search[regex]", "false");
  RESULT_COLUMNS.forEach((field, index) => {
    params.set(`columns[${index}][data]`, field);
    params.set(`columns[${index}][name]`, "");
    params.set(`columns[${index}][searchable]`, "true");
    params.set(`columns[${index}][orderable]`, index === 0 ? "true" : "false");
    params.set(`columns[${index}][search][value]`, "");
    params.set(`columns[${index}][search][regex]`, "false");
  });
  // HAICOP currently returns its own newest-first ordering even when an ascending
  // DataTables order is requested. The cursor therefore advances by page rows;
  // Award IDs are unique and previously imported rows are skipped on overlap.
  params.set("_", String(Date.now()));
  return url.toString();
}

async function fetchResultsPage(fetcher: typeof fetch, start: number, length: number): Promise<ResultsPayload> {
  const url = resultsListUrl(start, length, Math.floor(start / length) + 1);
  let response: Response | undefined;
  let lastError: unknown;

  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      response = await fetcher(url, {
        method: "GET",
        headers: { Accept: "application/json", "X-Requested-With": "XMLHttpRequest" },
        signal: AbortSignal.timeout(30_000),
      });
    } catch (error) {
      lastError = error;
      if (attempt === 3) {
        throw new Error("HAICOP results listing request failed after retries: " + String(lastError).slice(0, 500));
      }
      await new Promise((resolve) => setTimeout(resolve, Math.min(8_000, 500 * (2 ** attempt))));
      continue;
    }

    if (response.ok) break;

    const status = response.status;
    const responseBody = (await response.text()).slice(0, 300);
    const retryAfter = response.headers.get("retry-after") || "";
    if (!RETRYABLE_HAICOP_STATUSES.has(status) || attempt === 3) {
      throw new Error("HAICOP results listing HTTP " + status +
        (retryAfter ? " (retry-after=" + retryAfter + ")" : "") +
        (responseBody ? ": " + responseBody : ""));
    }

    const retrySeconds = Number(retryAfter);
    const retryDate = Date.parse(retryAfter);
    const retryDelay = Number.isFinite(retrySeconds) && retrySeconds > 0
      ? retrySeconds * 1000
      : Number.isFinite(retryDate) && retryDate > Date.now()
        ? retryDate - Date.now()
        : Math.min(8_000, 500 * (2 ** attempt));
    await new Promise((resolve) => setTimeout(resolve, Math.min(15_000, retryDelay)));
  }

  if (!response?.ok) {
    throw lastError instanceof Error
      ? lastError
      : new Error("HAICOP results listing failed after retries");
  }

  const payload = await response.json() as ResultsPayload;
  if (payload.authorized !== true || !Array.isArray(payload.data) ||
      !Number.isFinite(Number(payload.recordsFiltered))) {
    throw new Error("HAICOP results listing returned an invalid or unauthorized response");
  }
  return payload;
}
async function fetchAwardResult(
  fetcher: typeof fetch,
  row: ResultListRow,
  verifiedAt: string,
): Promise<HaicopAwardResult> {
  const resultId = typeof row.id === "string" ? row.id : "";
  const tenderId = typeof row.lot?.TenderID === "string" ? row.lot.TenderID : "";
  if (!/^Award-[A-Za-z0-9-]+$/.test(resultId) || !/^Tender-[A-Za-z0-9-]+$/.test(tenderId)) {
    throw new Error("HAICOP results listing contained an invalid award or tender identifier");
  }
  const url = HAICOP_ORIGIN + RESULTS_PATH + "/" + resultId;
  for (let attempt = 0; attempt < 2; attempt++) {
    let response: Response;
    try {
      response = await fetcher(url, {
        headers: {
          Accept: "text/html",
          "User-Agent": "BidLensAI/1.0",
          Referer: HAICOP_ORIGIN + RESULTS_PATH,
        },
        signal: AbortSignal.timeout(12_000),
      });
    } catch (error) {
      if (attempt === 1) {
        throw new Error("HAICOP award detail request failed after retry for " + resultId + ": " + String(error).slice(0, 300));
      }
      await new Promise((resolve) => setTimeout(resolve, 500));
      continue;
    }
    if (!response.ok) {
      const responseBody = (await response.text()).slice(0, 200);
      if (!RETRYABLE_HAICOP_STATUSES.has(response.status) || attempt === 1) {
        throw new Error("HAICOP award detail HTTP " + response.status + " for " + resultId +
          (responseBody ? ": " + responseBody : ""));
      }
      await new Promise((resolve) => setTimeout(resolve, 500));
      continue;
    }
    const parsed = parseHaicopAwardDetail(await response.text(), resultId, tenderId, verifiedAt);
    if (!parsed) throw new Error("HAICOP award detail did not match listing record " + resultId);
    return parsed;
  }
  throw new Error("HAICOP award detail request exhausted retries for " + resultId);
}

async function enrichExistingAwardDetails(
  db: HaicopResultsDatabase,
  fetcher: typeof fetch,
  verifiedAt: string,
  limit = 4,
): Promise<{ processed: number; errors: number }> {
  const pending = await db.prepare(`
    SELECT result_id, tender_source_id, detail_attempt_count
    FROM haicop_award_results
    WHERE detail_checked_at IS NULL
      AND (
        (outcome = 'awarded' AND (awardee IS NULL OR amount_ht IS NULL OR amount_ttc IS NULL))
        OR (outcome IN ('unsuccessful','cancelled') AND reason IS NULL)
      )
    ORDER BY
      CASE WHEN detail_attempted_at IS NULL THEN 0 ELSE 1 END ASC,
      detail_attempted_at ASC,
      publication_date DESC,
      result_id DESC
    LIMIT ?
  `).bind(limit).all<{
    result_id: string;
    tender_source_id: string;
    detail_attempt_count: number;
  }>();

  const updates: Bound[] = [];
  let errors = 0;
  let processed = 0;
  for (let offset = 0; offset < pending.results.length; offset += 4) {
    const group = pending.results.slice(offset, offset + 4);
    const enriched = await Promise.allSettled(group.map((row) =>
      fetchAwardResult(fetcher, {
        id: row.result_id,
        lot: { TenderID: row.tender_source_id },
      }, verifiedAt),
    ));
    for (const [index, item] of enriched.entries()) {
      const row = group[index];
      if (item.status === "rejected") {
        errors++;
        const attempt = Number(row?.detail_attempt_count || 0) + 1;
        const reason = item.reason instanceof Error ? item.reason.message : String(item.reason);
        console.warn(JSON.stringify({
          event: "haicop_award_detail_backfill_failed",
          result_id: row?.result_id ?? "unknown",
          attempt,
          error: reason.slice(0, 240),
        }));
        if (row) {
          updates.push(db.prepare(`
            UPDATE haicop_award_results
            SET detail_attempted_at=?, detail_attempt_count=detail_attempt_count+1
            WHERE result_id=?
          `).bind(verifiedAt, row.result_id));
        }
        continue;
      }
      const result = item.value;
      processed++;
      updates.push(db.prepare(`
        UPDATE haicop_award_results
        SET amount_ht=COALESCE(?,amount_ht),
            amount_ttc=COALESCE(?,amount_ttc),
            currency=COALESCE(?,currency),
            awardee=COALESCE(?,awardee),
            reason=COALESCE(?,reason),
            detail_checked_at=?,
            detail_attempted_at=?,
            detail_attempt_count=detail_attempt_count+1
        WHERE result_id=?
      `).bind(
        result.amount_ht, result.amount_ttc, result.currency,
        result.awardee, result.reason, verifiedAt, verifiedAt, result.result_id,
      ));
    }
  }
  if (updates.length) await db.batch(updates);
  return { processed, errors };
}

export interface HaicopResultsSyncResult {
  status: "success" | "locked";
  records_processed: number;
  total_available: number;
  next_offset: number;
  invalid_rows_skipped?: number;
  detail_errors?: number;
  detail_backfill_processed?: number;
  detail_backfill_errors?: number;
}

export async function syncHaicopAwardResults(
  db: HaicopResultsDatabase,
  now = new Date(),
  fetcher: typeof fetch = fetch,
  batchSize = 100,
): Promise<HaicopResultsSyncResult> {
  const limit = Math.max(1, Math.min(500, Math.trunc(batchSize) || 100));
  await db.prepare("INSERT OR IGNORE INTO haicop_results_sync_state(id) VALUES (1)").bind().run();
  const startedAt = now.toISOString();
  const lockUntil = new Date(now.getTime() + 10 * 60 * 1000).toISOString();
  const lock = await db.prepare(
    "UPDATE haicop_results_sync_state SET lock_until = ? WHERE id = 1 AND (lock_until IS NULL OR lock_until < ?)",
  ).bind(lockUntil, startedAt).run();
  if (Number(lock.meta?.changes ?? 0) !== 1) {
    const state = await db.prepare("SELECT next_offset,total_available FROM haicop_results_sync_state WHERE id=1")
      .bind().first<{ next_offset: number; total_available: number }>();
    return { status: "locked", records_processed: 0, total_available: Number(state?.total_available || 0), next_offset: Number(state?.next_offset || 0) };
  }

  try {
    const state = await db.prepare("SELECT next_offset FROM haicop_results_sync_state WHERE id=1")
      .bind().first<{ next_offset: number }>();
    const start = Math.max(0, Number(state?.next_offset || 0));
    // Continue enriching already-imported public results even when the catalogue
    // endpoint is temporarily unavailable. Keep each hourly run to four details.
    const detailBackfill = await enrichExistingAwardDetails(db, fetcher, startedAt, 4);
    const listing = await fetchResultsPage(fetcher, start, limit);
    const total = Math.max(0, Number(listing.recordsFiltered || 0));
    const verifiedAt = now.toISOString();
    const validRows = listing.data!.filter((row) => normalizeListedResult(row, verifiedAt) !== null);
    const invalidRowsSkipped = listing.data!.length - validRows.length;
    const resultIds = validRows.map((row) => row.id as string);
    // D1 limits the number of bound variables per statement. A full
    // 500-row catalogue page must therefore be checked in smaller chunks.
    const knownIds = new Set<string>();
    for (let offset = 0; offset < resultIds.length; offset += 80) {
      const idChunk = resultIds.slice(offset, offset + 80);
      const known = await db.prepare(
        "SELECT result_id FROM haicop_award_results WHERE result_id IN (" +
        idChunk.map(() => "?").join(",") + ")",
      ).bind(...idChunk).all<{result_id:string}>();
      for (const row of known.results) knownIds.add(row.result_id);
    }
    const newRows = validRows.filter((row) => !knownIds.has(row.id as string));
    const baseResults = newRows
      .map((row) => normalizeListedResult(row, verifiedAt))
      .filter((result): result is HaicopAwardResult => result !== null);
    // Store the outcome for every lot from the verified catalogue code. Enrich a
    // balanced sample of each outcome with the official detail page's reason,
    // awardee and price fields, keeping subrequests below the Workers free limit.
    const sampleRows: ResultListRow[] = [];
    for (const outcome of ["awarded","unsuccessful","cancelled","unknown"] as const) {
      const matching = newRows.filter((row) =>
        normalizeListedResult(row, verifiedAt)?.outcome === outcome,
      );
      sampleRows.push(...matching.slice(0, outcome === "unknown" ? 1 : 4));
    }
    const details = new Map<string, HaicopAwardResult>();
    let detailErrors = 0;
    for (let index = 0; index < sampleRows.length; index += 4) {
      const group = sampleRows.slice(index, index + 4);
      const enriched = await Promise.allSettled(group.map((row) => fetchAwardResult(fetcher, row, verifiedAt)));
      for (const item of enriched) {
        if (item.status === "fulfilled") details.set(item.value.result_id, item.value);
        else detailErrors++;
      }
    }
    const results = baseResults.map((base) => ({
      ...base,
      ...(details.get(base.result_id) || {}),
    }));

    const reachedEnd = listing.data!.length === 0 || start + listing.data!.length >= total;
    const nextOffset = reachedEnd ? 0 : start + listing.data!.length;
    const statements: Bound[] = results.map((result) => db.prepare(`
      INSERT INTO haicop_award_results
        (result_id,tender_source_id,lot_title,tender_title,buyer,result_category,outcome,publication_date,
         amount_ht,amount_ttc,currency,awardee,reason,source_url,verified_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(result_id) DO UPDATE SET
        tender_source_id=excluded.tender_source_id, lot_title=excluded.lot_title,
        tender_title=excluded.tender_title, buyer=excluded.buyer,
        result_category=excluded.result_category, outcome=excluded.outcome,
        publication_date=excluded.publication_date, amount_ht=excluded.amount_ht,
        amount_ttc=excluded.amount_ttc, currency=excluded.currency, awardee=excluded.awardee,
        reason=excluded.reason, source_url=excluded.source_url, verified_at=excluded.verified_at
    `).bind(
      result.result_id,result.tender_source_id,result.lot_title,result.tender_title,result.buyer,
      result.result_category,result.outcome,result.publication_date,result.amount_ht,result.amount_ttc,
      result.currency,result.awardee,result.reason,result.source_url,result.verified_at,
    ));
    statements.push(db.prepare(`
      UPDATE haicop_results_sync_state
      SET next_offset=?,total_available=?,last_run_at=?,last_status='success',last_error=NULL,lock_until=NULL
      WHERE id=1
    `).bind(nextOffset,total,verifiedAt));
    await db.batch(statements);
    return {
      status: "success",
      records_processed: results.length,
      total_available: total,
      next_offset: nextOffset,
      ...(invalidRowsSkipped ? { invalid_rows_skipped: invalidRowsSkipped } : {}),
      ...(detailErrors ? { detail_errors: detailErrors } : {}),
      ...(detailBackfill.processed ? { detail_backfill_processed: detailBackfill.processed } : {}),
      ...(detailBackfill.errors ? { detail_backfill_errors: detailBackfill.errors } : {}),
    };
  } catch (error) {
    const message = String(error).slice(0, 1000);
    console.error(JSON.stringify({
      event: "haicop_results_sync_failed",
      at: startedAt,
      error: message.slice(0, 500),
    }));
    await db.prepare(`
      UPDATE haicop_results_sync_state
      SET last_run_at=?,last_status='error',last_error=?,lock_until=NULL
      WHERE id=1
    `).bind(startedAt,message).run();
    throw error;
  }
}

export async function getHaicopOutcomeSummary(db: HaicopResultsDatabase): Promise<{
  total_results: number;
  source_total: number;
  import_progress_percent: number;
  awarded: number;
  unsuccessful: number;
  cancelled: number;
  unknown: number;
  learned_records: number;
  learned_patterns: number;
  pending_learning: number;
  last_run_at: string | null;
  patterns: Array<{ kind: string; label: string; outcome: string; sample_count: number }>;
}> {
  const [counts, state, learning, patternCount, patternRows, pending] = await Promise.all([
    db.prepare("SELECT outcome,COUNT(*) AS total FROM haicop_award_results GROUP BY outcome")
      .bind().all<{ outcome: HaicopOutcome; total: number }>(),
    db.prepare("SELECT last_run_at,total_available FROM haicop_results_sync_state WHERE id=1")
      .bind().first<{ last_run_at: string | null; total_available: number | null }>(),
    db.prepare("SELECT processed_count FROM intelligence_outcome_learning_state WHERE id=1")
      .bind().first<{ processed_count: number }>(),
    db.prepare("SELECT COUNT(*) AS total FROM intelligence_outcome_patterns")
      .bind().first<{ total: number }>(),
    db.prepare(`
      SELECT kind,label,outcome,sample_count
      FROM intelligence_outcome_patterns
      ORDER BY sample_count DESC,last_seen_at DESC
      LIMIT 12
    `).bind().all<{kind:string;label:string;outcome:string;sample_count:number}>(),
    db.prepare(`
      SELECT COUNT(*) AS total
      FROM haicop_award_results r
      LEFT JOIN intelligence_outcome_observations io ON io.result_id = r.result_id
      WHERE r.outcome IN ('awarded','unsuccessful','cancelled')
        AND io.result_id IS NULL
    `).bind().first<{total:number}>(),
  ]);
  const totals: Record<string, number> = { awarded: 0, unsuccessful: 0, cancelled: 0, unknown: 0 };
  for (const row of counts.results) totals[row.outcome] = Number(row.total);
  const totalResults = Object.values(totals).reduce((sum, value) => sum + value, 0);
  const sourceTotal = Math.max(0, Number(state?.total_available || 0));
  return {
    total_results: totalResults,
    source_total: sourceTotal,
    import_progress_percent: sourceTotal > 0 ? Math.min(100, Math.round((totalResults / sourceTotal) * 1000) / 10) : 0,
    awarded: totals.awarded,
    unsuccessful: totals.unsuccessful,
    cancelled: totals.cancelled,
    unknown: totals.unknown,
    learned_records: Number(learning?.processed_count || 0),
    learned_patterns: Number(patternCount?.total || 0),
    pending_learning: Number(pending?.total || 0),
    last_run_at: state?.last_run_at || null,
    patterns: patternRows.results.map((row) => ({...row,sample_count:Number(row.sample_count)})),
  };
}
