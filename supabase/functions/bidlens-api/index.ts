import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { buildHaicopDataTablesParams, mapHaicopTender } from "./haicop.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Content-Type": "application/json; charset=utf-8",
};
const supabase = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false, autoRefreshToken: false } },
);

function first(v: unknown): string {
  if (v == null) return "";
  if (Array.isArray(v)) return first(v[0]);
  if (typeof v === "object") {
    const o = v as Record<string, unknown>;
    for (const k of ["eng", "en", "fra", "fre", "deu", "English"]) if (o[k]) return first(o[k]);
    const vals = Object.values(o);
    return vals.length ? first(vals[0]) : "";
  }
  return String(v).trim();
}
function deadlineTimestamp(value: string): number {
  const trimmed = value.trim();
  if (!trimmed) return Number.NaN;
  const dateWithOptionalZone = /^\d{4}-\d{2}-\d{2}(?:[+-]\d{2}:\d{2})?$/.test(trimmed);
  const normalized = dateWithOptionalZone ? trimmed.slice(0, 10) + "T23:59:59Z" : trimmed;
  const parsed = Date.parse(normalized);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}
function bestDeadline(...values: unknown[]): string {
  const strings = values.flatMap(v => Array.isArray(v) ? v : [v]).map(first).filter(Boolean);
  const valid = strings.map(value => ({ value, time: deadlineTimestamp(value) })).filter(x => Number.isFinite(x.time));
  const future = valid.filter(x => x.time >= Date.now()).sort((a, b) => a.time - b.time);
  const chosen = future[0] ?? valid.sort((a, b) => a.time - b.time)[0];
  return chosen?.value ?? strings[0] ?? "";
}
function deadlinePassed(value: string): boolean {
  const parsed = deadlineTimestamp(value);
  return Number.isFinite(parsed) && parsed < Date.now();
}
function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: cors });
}

async function pause(ms: number) {
  await new Promise(resolve => setTimeout(resolve, ms));
}
async function fetchWithRetry(url: string, init: RequestInit, label: string, timeoutMs = 40000): Promise<Response> {
  const retryable = new Set([429, 500, 502, 503, 504]);
  for (let attempt = 0; attempt < 4; attempt++) {
    let response: Response;
    try {
      response = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
    } catch (error) {
      if (attempt === 3) throw new Error(label + " network error after retries: " + String(error));
      await pause(Math.min(8000, 1000 * (2 ** attempt)));
      continue;
    }
    if (response.ok) return response;
    const body = await response.text();
    if (!retryable.has(response.status) || attempt === 3) {
      throw new Error(label + " API HTTP " + response.status + ": " + body.slice(0, 700));
    }
    const retryAfter = Number(response.headers.get("retry-after") || 0);
    const delayMs = retryAfter > 0 ? Math.min(30000, retryAfter * 1000) : Math.min(8000, 1000 * (2 ** attempt));
    await pause(delayMs);
  }
  throw new Error(label + " API request failed after retries");
}

async function tedPage(query: string, page: number) {
  const fields = [
    "publication-number", "publication-date", "notice-title", "buyer-name", "buyer-country",
    "classification-cpv", "deadline-receipt-tender-date-lot", "deadline", "deadline-date-lot",
    "deadline-date-part", "estimated-value-proc", "estimated-value-cur-proc", "notice-type",
    "form-type", "BT-02-notice",
  ];
  const res = await fetchWithRetry("https://api.ted.europa.eu/v3/notices/search", {
    method: "POST",
    headers: { "Content-Type": "application/json", "Accept": "application/json", "User-Agent": "BidLensAI/1.0" },
    body: JSON.stringify({
      query, fields, page, limit: 250, scope: "ACTIVE", checkQuerySyntax: false,
      paginationMode: "PAGE_NUMBER", onlyLatestVersions: true,
    }),
  }, "TED", 45000);
  const payload = await res.json();
  if (payload.timedOut) throw new Error("TED search timed out");
  const items = (payload.notices ?? []).flatMap((item: Record<string, unknown>) => {
    const id = first(item["publication-number"]);
    if (!id) return [];
    const deadline = bestDeadline(item["deadline-receipt-tender-date-lot"], item["deadline"], item["deadline-date-lot"], item["deadline-date-part"]);
    const noticeType = first(item["notice-type"] || item["BT-02-notice"] || item["form-type"]);
    return [{
      source: "TED", source_id: id,
      title: first(item["notice-title"]) || "TED notice " + id,
      url: "https://ted.europa.eu/en/notice/" + encodeURIComponent(id),
      buyer: first(item["buyer-name"]), category: first(item["classification-cpv"]),
      region: first(item["buyer-country"]), published_at: first(item["publication-date"]),
      deadline,
      estimated_value: [first(item["estimated-value-proc"]), first(item["estimated-value-cur-proc"])].filter(Boolean).join(" "),
      summary: "TED competition notice (" + (noticeType || "type not supplied") + ") from the official Search API v3. Verify the source notice and all lot deadlines before bidding.",
      status: !deadline || !Number.isFinite(deadlineTimestamp(deadline)) ? "review_required" : deadlinePassed(deadline) ? "closed" : "open",
    }];
  });
  return { items, total: Number(payload.totalNoticeCount || 0) };
}

async function worldBankPage(offset: number) {
  const p = new URLSearchParams({ format: "json", apilang: "en", rows: "100", os: String(offset), srt: "noticedate desc,id asc" });
  const res = await fetchWithRetry("https://search.worldbank.org/api/v2/procnotices?" + p.toString(), {
    headers: { "Accept": "application/json", "User-Agent": "BidLensAI/1.0" },
  }, "World Bank", 40000);
  const payload = await res.json();
  const raw = payload.procnotices ?? [];
  const values = Array.isArray(raw) ? raw : Object.values(raw);
  return values.flatMap((v: unknown) => {
    if (!v || typeof v !== "object") return [];
    const item = v as Record<string, unknown>;
    const id = first(item.id);
    if (!id) return [];
    const title = first(item.bid_description || item.notice_text || item.project_name) || "World Bank notice " + id;
    const status = first(item.notice_status).toLowerCase();
    const deadline = first(item.submission_deadline_date || item.deadline_date);
    return [{
      source: "World Bank", source_id: id, title,
      url: "https://projects.worldbank.org/en/projects-operations/procurement-detail/" + encodeURIComponent(id),
      buyer: first(item.borrower || item.project_name) || "World Bank-financed project",
      category: first(item.notice_type || item.procurement_category),
      region: first(item.project_ctry_name || item.country_name),
      published_at: first(item.noticedate || item.publication_date),
      deadline,
      estimated_value: "",
      summary: "Public notice from the World Bank Procurement Notices API. " + (!deadline ? "No structured deadline was supplied; manual verification is required. " : "") + "Verify the official notice before bidding.",
      status: ["cancelled", "canceled", "closed"].includes(status) || deadlinePassed(deadline) ? "closed" : !deadline ? "review_required" : "open",
    }];
  });
}


async function boampPage(offset: number, fromDate: string, toDate: string) {
  const where = 'dateparution >= "' + fromDate + '" AND datelimitereponse >= "' + toDate + '" AND nature = "APPEL_OFFRE"';
  const params = new URLSearchParams({
    limit: "100",
    offset: String(offset),
    where,
    order_by: "dateparution desc",
  });
  const response = await fetchWithRetry(
    "https://boamp-datadila.opendatasoft.com/api/explore/v2.1/catalog/datasets/boamp/records?" + params.toString(),
    { headers: { "Accept": "application/json", "User-Agent": "BidLensAI/1.0" } },
    "BOAMP",
    30000,
  );
  const payload = await response.json();
  const records = Array.isArray(payload.results) ? payload.results : [];
  const items = records.flatMap((row: Record<string, unknown>) => {
    const id = first(row.idweb || row.id);
    const title = first(row.objet);
    if (!id || !title) return [];
    const deadline = first(row.datelimitereponse);
    const departments = Array.isArray(row.code_departement)
      ? row.code_departement.map(first).filter(Boolean).join(", ")
      : first(row.code_departement);
    const category = first(row.descripteur_libelle || row.type_marche_facette || row.type_marche);
    const officialUrl = first(row.url_avis) || "https://www.boamp.fr/pages/avis/?q=idweb:" + encodeURIComponent(id);
    const status = !deadline || !Number.isFinite(deadlineTimestamp(deadline))
      ? "review_required"
      : deadlinePassed(deadline) ? "closed" : "open";
    return [{
      source: "BOAMP",
      source_id: id,
      title,
      buyer: first(row.nomacheteur),
      category,
      region: departments ? "France · Département " + departments : "France",
      published_at: first(row.dateparution),
      deadline,
      estimated_value: "",
      url: officialUrl,
      summary: [
        first(row.nature_libelle),
        first(row.procedure_libelle),
        first(row.famille_libelle),
        first(row.type_marche_facette),
        "Official BOAMP notice. Verify the original notice and all lot deadlines before bidding.",
      ].filter(Boolean).join(" · "),
      status,
    }];
  });
  return { items, total: Number(payload.total_count || 0) };
}


async function haicopPage(offset: number, fromDate: string, toDate: string, draw: number) {
  const params = buildHaicopDataTablesParams({
    publicationDateFrom: fromDate,
    publicationDateTo: toDate,
    start: offset,
    length: 100,
    draw,
  });
  const response = await fetchWithRetry(
    "https://www.marchespublics.gov.tn/fr/appels-doffres?" + params.toString(),
    {
      headers: {
        "Accept": "application/json, text/javascript, */*; q=0.01",
        "X-Requested-With": "XMLHttpRequest",
        "User-Agent": "BidLensAI/1.0",
        "Referer": "https://www.marchespublics.gov.tn/fr/appels-doffres",
      },
    },
    "HAICOP",
    30000,
  );
  const payload = await response.json();
  if (payload.authorized !== true || !Array.isArray(payload.data)) {
    throw new Error("HAICOP returned an unexpected public DataTables response");
  }
  const items = payload.data.flatMap((row: unknown) => {
    const mapped = mapHaicopTender(row);
    return mapped ? [mapped] : [];
  });
  return { items, total: Number(payload.recordsFiltered ?? payload.recordsTotal ?? 0) };
}


function parseCsvRecords(input: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (quoted) {
      if (ch === '"') {
        if (input[i + 1] === '"') { field += '"'; i++; }
        else quoted = false;
      } else field += ch;
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ",") {
      row.push(field); field = "";
    } else if (ch === "\n") {
      row.push(field); rows.push(row); row = []; field = "";
    } else if (ch !== "\r") {
      field += ch;
    }
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  return rows;
}

async function canadaBuysItems() {
  const response = await fetchWithRetry(
    "https://canadabuys.canada.ca/opendata/pub/newTenderNotice-nouvelAvisAppelOffres.csv",
    { headers: { "Accept": "text/csv", "User-Agent": "BidLensAI/1.0" } },
    "CanadaBuys",
    60000,
  );
  const csv = (await response.text()).replace(/^\uFEFF/, "");
  const rows = parseCsvRecords(csv);
  if (rows.length < 2) return [];
  const headers = rows[0].map(value => value.trim().replace(/^\uFEFF/, ""));
  const indexes = new Map(headers.map((name, index) => [name, index]));
  const today = new Date().toISOString().slice(0, 10);
  const get = (row: string[], name: string) => {
    const index = indexes.get(name);
    return index === undefined ? "" : String(row[index] ?? "").trim();
  };
  const mapped = rows.slice(1).flatMap((row) => {
    const id = get(row, "referenceNumber-numeroReference");
    const title = get(row, "title-titre-eng") || get(row, "title-titre-fra");
    if (!id || !title) return [];
    const deadline = get(row, "tenderClosingDate-appelOffresDateCloture");
    const deadlineDate = deadline.match(/^\d{4}-\d{2}-\d{2}/)?.[0] || "";
    const sourceStatus = (get(row, "tenderStatus-appelOffresStatut-eng") || get(row, "tenderStatus-appelOffresStatut-fra")).toLowerCase();
    const status = /cancel|cancell|closed|expired|annul|ferme/.test(sourceStatus) || (deadlineDate && deadlineDate < today)
      ? "closed"
      : !deadlineDate || deadlineDate === today || !/open|ouvert/.test(sourceStatus)
        ? "review_required"
        : "open";
    const category = get(row, "procurementCategory-categorieApprovisionnement").replace(/^\*/, "");
    const rawRegion = (get(row, "regionsOfOpportunity-regionAppelOffres-eng") || get(row, "regionsOfDelivery-regionsLivraison-eng") || "Canada").replace(/^\*/, "").trim();
    const region = rawRegion.toLowerCase() === "canada" ? "Canada" : "Canada · " + rawRegion;
    const description = get(row, "tenderDescription-descriptionAppelOffres-eng") || get(row, "tenderDescription-descriptionAppelOffres-fra");
    const method = get(row, "procurementMethod-methodeApprovisionnement-eng") || get(row, "procurementMethod-methodeApprovisionnement-fra");
    const agreements = get(row, "tradeAgreements-accordsCommerciaux-eng");
    const noticeUrl = get(row, "noticeURL-URLavis-eng") || get(row, "noticeURL-URLavis-fra") ||
      (/^(cb-|MX-|WS)/i.test(id) ? "https://canadabuys.canada.ca/en/tender-opportunities/tender-notice/" + encodeURIComponent(id) : "https://canadabuys.canada.ca/en/tender-opportunities");
    return [{
      source: "CanadaBuys",
      source_id: id,
      title,
      buyer: get(row, "contractingEntityName-nomEntitContractante-eng") || get(row, "contractingEntityName-nomEntitContractante-fra"),
      category,
      region,
      published_at: get(row, "publicationDate-datePublication"),
      deadline,
      estimated_value: "",
      url: noticeUrl,
      summary: [
        method,
        agreements,
        description.slice(0, 1400),
        "Official Government of Canada daily new tender notice feed. Closing times without a timezone require confirmation on the official notice.",
      ].filter(Boolean).join(" · "),
      status,
    }];
  });
  const unique = new Map<string, (typeof mapped)[number]>();
  for (const item of mapped) unique.set(item.source_id, item);
  return Array.from(unique.values());
}


async function syncCanadaBuys() {
  const started = new Date().toISOString();
  const { data: previous, error: previousError } = await supabase.from("sync_control")
    .select("canadabuys_last_started_at,canadabuys_last_status")
    .eq("id", true).maybeSingle();
  if (previousError) throw previousError;
  const previousStart = previous?.canadabuys_last_started_at ? Date.parse(previous.canadabuys_last_started_at) : 0;
  if (previous?.canadabuys_last_status === "running" && previousStart && Date.now() - previousStart < 30 * 60 * 1000) {
    return { status: "already_running", last_started_at: previous.canadabuys_last_started_at };
  }
  const { error: startError } = await supabase.from("sync_control").update({
    canadabuys_last_started_at: started,
    canadabuys_last_status: "running",
    canadabuys_last_error: null,
    updated_at: started,
  }).eq("id", true);
  if (startError) throw startError;
  try {
    const items = await canadaBuysItems();
    for (let offset = 0; offset < items.length; offset += 250) {
      const batch = items.slice(offset, offset + 250);
      const { error } = await supabase.from("opportunities").upsert(batch, { onConflict: "source,source_id" });
      if (error) throw new Error("CanadaBuys database upsert failed: " + error.message);
    }
    const finished = new Date().toISOString();
    const { error: finishError } = await supabase.from("sync_control").update({
      canadabuys_last_finished_at: finished,
      canadabuys_last_status: "success",
      canadabuys_last_error: null,
      canadabuys_last_imported: items.length,
      updated_at: finished,
    }).eq("id", true);
    if (finishError) throw finishError;
    return { status: "success", source: "CanadaBuys", imported: items.length, started_at: started, finished_at: finished };
  } catch (e) {
    const finished = new Date().toISOString();
    await supabase.from("sync_control").update({
      canadabuys_last_finished_at: finished,
      canadabuys_last_status: "error",
      canadabuys_last_error: String(e).slice(0, 1000),
      updated_at: finished,
    }).eq("id", true);
    throw e;
  }
}



async function generateAlerts() {
  const { data: searches, error: searchError } = await supabase
    .from("saved_searches")
    .select("id,organization_id,name,query,region")
    .eq("is_active", true)
    .limit(500);
  if (searchError) throw new Error("Saved search lookup failed: " + searchError.message);
  if (!searches?.length) return { created: 0, matched: 0 };

  const orgIds = [...new Set(searches.map((s: any) => s.organization_id))];
  const [{ data: members, error: memberError }, { data: opportunities, error: opportunityError }] = await Promise.all([
    supabase.from("organization_members").select("organization_id,user_id").in("organization_id", orgIds).limit(2000),
    supabase.from("opportunities")
      .select("id,source,title,buyer,category,region,deadline,url,summary")
      .eq("status", "open")
      .order("published_at", { ascending: false })
      .limit(500),
  ]);
  if (memberError) throw new Error("Workspace member lookup failed: " + memberError.message);
  if (opportunityError) throw new Error("Opportunity lookup failed: " + opportunityError.message);

  const membersByOrg = new Map<string, string[]>();
  for (const member of members ?? []) {
    const list = membersByOrg.get(member.organization_id) ?? [];
    list.push(member.user_id);
    membersByOrg.set(member.organization_id, list);
  }

  const rows: Record<string, unknown>[] = [];
  let matched = 0;
  for (const search of searches) {
    const keywords = String(search.query ?? "").toLowerCase()
      .split(/[^\p{L}\p{N}]+/u).filter((word: string) => word.length >= 3).slice(0, 12);
    const region = String(search.region ?? "").trim().toLowerCase();
    if (!keywords.length && !region) continue;
    const recipients = membersByOrg.get(search.organization_id) ?? [];
    if (!recipients.length) continue;

    for (const opportunity of opportunities ?? []) {
      const haystack = [opportunity.title, opportunity.buyer, opportunity.category, opportunity.summary]
        .filter(Boolean).join(" ").toLowerCase();
      const keywordMatch = !keywords.length || keywords.some((word: string) => haystack.includes(word));
      const regionMatch = !region || String(opportunity.region ?? "").toLowerCase().includes(region);
      if (!keywordMatch || !regionMatch) continue;
      matched++;
      for (const userId of recipients) {
        rows.push({
          organization_id: search.organization_id,
          user_id: userId,
          opportunity_id: opportunity.id,
          match_key: String(search.id) + ":" + String(opportunity.id),
          title: "New tender match: " + String(opportunity.title ?? "Procurement notice"),
          body: [String(search.name ?? "Saved search"), String(opportunity.source ?? ""), String(opportunity.region ?? ""), opportunity.deadline ? "Deadline: " + String(opportunity.deadline) : ""].filter(Boolean).join(" · "),
          source_url: opportunity.url ?? null,
        });
      }
      if (rows.length >= 1000) break;
    }
    if (rows.length >= 1000) break;
  }

  let created = 0;
  for (let i = 0; i < rows.length; i += 250) {
    const batch = rows.slice(i, i + 250);
    const { data, error } = await supabase.from("alert_events")
      .upsert(batch, { onConflict: "user_id,match_key", ignoreDuplicates: true })
      .select("id");
    if (error) throw new Error("Alert creation failed: " + error.message);
    created += data?.length ?? 0;
  }
  return { created, matched };
}

function samDate(value: Date): string {
  return String(value.getUTCMonth() + 1).padStart(2, "0") + "/" +
    String(value.getUTCDate()).padStart(2, "0") + "/" + value.getUTCFullYear();
}
async function samGovPage(offset: number) {
  const apiKey = Deno.env.get("SAM_GOV_API_KEY") || "";
  if (!apiKey) return [];
  const end = new Date();
  const start = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  const params = new URLSearchParams({
    api_key: apiKey, postedFrom: samDate(start), postedTo: samDate(end),
    limit: "100", offset: String(offset),
  });
  const response = await fetchWithRetry("https://api.sam.gov/opportunities/v2/search?" + params.toString(), {
    headers: { "Accept": "application/json", "User-Agent": "BidLensAI/1.0" },
  }, "SAM.gov", 30000);
  const payload = await response.json();
  const rows = Array.isArray(payload.opportunitiesData) ? payload.opportunitiesData : [];
  return rows.flatMap((row: any) => {
    const id = first(row.noticeId);
    const title = first(row.title);
    if (!id || !title) return [];
    const deadline = bestDeadline(row.responseDeadLine, row.reponseDeadLine);
    const active = String(row.active || "").toLowerCase() === "yes";
    const status = !active || deadlinePassed(deadline) ? "closed" : deadline ? "open" : "review_required";
    const place = row.placeOfPerformance || {};
    const state = first(place.state?.name || row.officeAddress?.state);
    const country = first(place.country?.name || "United States");
    const uiLink = first(row.uiLink);
    const url = uiLink && uiLink !== "null" ? uiLink :
      "https://sam.gov/search/?index=opp&keywords=" + encodeURIComponent(title);
    return [{
      source: "SAM.gov", source_id: id, title,
      buyer: first(row.fullParentPathName || [row.department, row.subTier, row.office].filter(Boolean).join(" · ")),
      category: first(row.naicsCode || row.classificationCode || row.type),
      region: [state, country].filter(Boolean).join(", "),
      published_at: first(row.postedDate), deadline,
      estimated_value: first(row.award?.amount),
      url,
      summary: [first(row.solicitationNumber), first(row.type), first(row.typeOfSetAsideDescription)].filter(Boolean).join(" · "),
      status,
    }];
  });
}

async function sync(force = false) {
  const now = new Date().toISOString();
  const cutoff = new Date(Date.now() - 5 * 60 * 60 * 1000 + 50 * 60 * 1000).toISOString();
  const staleRunningCutoff = new Date(Date.now() - 30 * 60 * 1000).toISOString();
  let lockQuery = supabase
    .from("sync_control")
    .update({ last_started_at: now, last_status: "running", last_error: null, updated_at: now })
    .eq("id", true);
  // Scheduled runs retain the six-hour cooldown. An authenticated platform owner may
  // bypass that cooldown, but never a currently running job (except a stale one >30m).
  if (force) lockQuery = lockQuery.or(`last_status.neq.running,last_started_at.lt.${staleRunningCutoff}`);
  else lockQuery = lockQuery.lt("last_started_at", cutoff);
  const { data: lock, error: lockError } = await lockQuery.select("id").maybeSingle();
  if (lockError) throw lockError;
  if (!lock) return { status: "rate_limited", message: "A sync has already started within the last six hours." };

  let tedCount = 0, wbCount = 0, samCount = 0, boampCount = 0, haicopCount = 0, haicopPages = 0, haicopTotal = 0, tedPagesThisRun = 0;
  let boampPageOffset = 0, boampTotalCount = 0;
  let boampWindowFrom = "", boampWindowTo = "";
  let tedPagesProcessed = 0, tedCycleProcessed = 0, tedCycleExpected = 0;
  let tedWindowIndex = 1, tedPageNumber = 1, tedWindowTotal: number | null = null;
  let tedWindows: Array<{ query: string; total: number | null }> = [];
  let tedCycleStartedAt = now;
  try {
    const { data: cursorState, error: cursorStateError } = await supabase.from("sync_control")
      .select("ted_page_windows,ted_page_window_index,ted_page_number,ted_page_window_total,ted_page_pages_processed,ted_page_cycle_processed,ted_page_cycle_expected,ted_page_cycle_started_at,boamp_page_offset,boamp_window_from,boamp_window_to,boamp_total_count")
      .eq("id", true).maybeSingle();
    if (cursorStateError) throw cursorStateError;
    tedWindows = Array.isArray(cursorState?.ted_page_windows) ? cursorState.ted_page_windows : [];
    tedWindowIndex = Number(cursorState?.ted_page_window_index || 1);
    tedPageNumber = Number(cursorState?.ted_page_number || 1);
    tedWindowTotal = cursorState?.ted_page_window_total ? Number(cursorState.ted_page_window_total) : null;
    tedPagesProcessed = Number(cursorState?.ted_page_pages_processed || 0);
    tedCycleProcessed = Number(cursorState?.ted_page_cycle_processed || 0);
    tedCycleExpected = Number(cursorState?.ted_page_cycle_expected || 0);
    tedCycleStartedAt = cursorState?.ted_page_cycle_started_at || now;
    boampPageOffset = Number(cursorState?.boamp_page_offset || 0);
    boampTotalCount = Number(cursorState?.boamp_total_count || 0);
    boampWindowFrom = cursorState?.boamp_window_from || new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    boampWindowTo = cursorState?.boamp_window_to || new Date().toISOString().slice(0, 10);

    if (!tedWindows.length) {
      const end = new Date();
      const start = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
      const addDays = (date: Date, days: number) => new Date(date.getTime() + days * 24 * 60 * 60 * 1000);
      const fmt = (date: Date) => date.toISOString().slice(0, 10).replace(/-/g, "");
      const deadlineCutoff = fmt(end);
      const ranges = [
        [start, addDays(start, 9)],
        [addDays(start, 10), addDays(start, 19)],
        [addDays(start, 20), end],
      ];
      tedWindows = ranges.map(([from, to]) => ({
        query: "publication-date>=" + fmt(from) + " AND publication-date<=" + fmt(to) +
          " AND form-type=competition AND (deadline-receipt-tender-date-lot>=" + deadlineCutoff +
          " OR deadline-date-lot>=" + deadlineCutoff + " OR deadline-date-part>=" + deadlineCutoff + ") SORT BY publication-date DESC",
        total: null,
      }));
      tedWindowIndex = 1;
      tedPageNumber = 1;
      tedWindowTotal = null;
      tedPagesProcessed = 0;
      tedCycleProcessed = 0;
      tedCycleExpected = 0;
      tedCycleStartedAt = now;
    }

    for (let page = 0; page < 30; page++) {
      const currentWindow = tedWindows[tedWindowIndex - 1];
      if (!currentWindow) throw new Error("TED page-window cursor is invalid");
      const pageResult = await tedPage(currentWindow.query, tedPageNumber);
      if (!currentWindow.total) {
        currentWindow.total = pageResult.total;
        tedWindowTotal = pageResult.total;
        tedCycleExpected += pageResult.total;
      } else {
        tedWindowTotal = Number(currentWindow.total);
      }
      if (tedWindowTotal > 15000) throw new Error("TED date window exceeds the 15,000-notice pagination limit");
      if (pageResult.items.length) {
        const { error } = await supabase.from("opportunities").upsert(pageResult.items, { onConflict: "source,source_id" });
        if (error) throw new Error("TED database upsert failed: " + error.message);
        tedCount += pageResult.items.length;
        tedCycleProcessed += pageResult.items.length;
      }
      tedPagesProcessed++;
      tedPagesThisRun++;
      const maxPage = Math.max(1, Math.ceil(tedWindowTotal / 250));
      if (tedPageNumber < maxPage) {
        tedPageNumber++;
      } else if (tedWindowIndex < tedWindows.length) {
        tedWindowIndex++;
        tedPageNumber = 1;
        tedWindowTotal = null;
      } else {
        tedWindows = [];
        tedWindowIndex = 1;
        tedPageNumber = 1;
        tedWindowTotal = null;
      }
      const progressTime = new Date().toISOString();
      const { error: progressError } = await supabase.from("sync_control").update({
        ted_page_windows: tedWindows.length ? tedWindows : null,
        ted_page_window_index: tedWindowIndex,
        ted_page_number: tedPageNumber,
        ted_page_window_total: tedWindowTotal,
        ted_page_pages_processed: tedPagesProcessed,
        ted_page_cycle_processed: tedCycleProcessed,
        ted_page_cycle_expected: tedCycleExpected,
        ted_page_cycle_started_at: tedCycleStartedAt,
        updated_at: progressTime,
      }).eq("id", true);
      if (progressError) throw new Error("TED page cursor update failed: " + progressError.message);
      if (!tedWindows.length) break;
    }
    for (let offset = 0; offset < 2000; offset += 100) {
      const items = await worldBankPage(offset);
      if (items.length) {
        const { error } = await supabase.from("opportunities").upsert(items, { onConflict: "source,source_id" });
        if (error) throw new Error("World Bank database upsert failed: " + error.message);
        wbCount += items.length;
      }
      if (items.length < 100) break;
    }

    const samKey = Deno.env.get("SAM_GOV_API_KEY") || "";
    if (samKey) {
      for (let offset = 0; offset < 300; offset += 100) {
        const items = await samGovPage(offset);
        if (items.length) {
          const { error } = await supabase.from("opportunities").upsert(items, { onConflict: "source,source_id" });
          if (error) throw new Error("SAM.gov database upsert failed: " + error.message);
          samCount += items.length;
        }
        if (items.length < 100) break;
      }
    }

    // BOAMP is a free official French procurement API. Persist its pagination cursor
    // so a 7-day open-notice window can be backfilled across multiple scheduled runs.
    for (let page = 0; page < 10; page++) {
      const result = await boampPage(boampPageOffset, boampWindowFrom, boampWindowTo);
      if (!boampTotalCount) boampTotalCount = result.total;
      if (result.items.length) {
        const { error } = await supabase.from("opportunities").upsert(result.items, { onConflict: "source,source_id" });
        if (error) throw new Error("BOAMP database upsert failed: " + error.message);
        boampCount += result.items.length;
      }
      boampPageOffset += 100;
      const completed = boampPageOffset >= boampTotalCount;
      if (completed) {
        const nextEnd = new Date();
        boampWindowFrom = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
        boampWindowTo = nextEnd.toISOString().slice(0, 10);
        boampPageOffset = 0;
        boampTotalCount = 0;
      }
      const { error: boampCursorError } = await supabase.from("sync_control").update({
        boamp_page_offset: boampPageOffset,
        boamp_window_from: boampWindowFrom,
        boamp_window_to: boampWindowTo,
        boamp_total_count: boampTotalCount,
        updated_at: new Date().toISOString(),
      }).eq("id", true);
      if (boampCursorError) throw new Error("BOAMP cursor update failed: " + boampCursorError.message);
      if (completed) break;
    }

    // HAICOP exposes a public JSON DataTables feed. Re-read a 14-day window on
    // each scheduled run so late updates are picked up and duplicate notices are
    // safely reconciled by the source/source_id unique key.
    const haicopTo = new Date();
    const haicopFrom = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000);
    const formatHaicopDate = (date: Date) => date.toISOString().slice(0, 10).split("-").reverse().join("-");
    const haicopFromDate = formatHaicopDate(haicopFrom);
    const haicopToDate = formatHaicopDate(haicopTo);
    for (let page = 0; page < 20; page++) {
      const result = await haicopPage(page * 100, haicopFromDate, haicopToDate, page + 1);
      haicopTotal = result.total;
      if (result.items.length) {
        const { error } = await supabase.from("opportunities").upsert(result.items, { onConflict: "source,source_id" });
        if (error) throw new Error("HAICOP database upsert failed: " + error.message);
        haicopCount += result.items.length;
      }
      haicopPages++;
      if (result.items.length < 100) break;
    }
    if (haicopTotal > 2000 && haicopPages >= 20) {
      throw new Error("HAICOP recent-notice window exceeded the 2,000-record safety limit");
    }

    const alertStats = await generateAlerts();
    const finished = new Date().toISOString();
    await supabase.from("sync_control").update({
      last_finished_at: finished, last_status: "success", last_error: null, updated_at: finished,
    }).eq("id", true);
    return { status: "success", ted_imported: tedCount, ted_pages_processed: tedPagesThisRun, ted_backfill: { pages_processed: tedPagesProcessed, notices_processed: tedCycleProcessed, expected_notices: tedCycleExpected, window_index: tedWindowIndex, page_number: tedPageNumber, in_progress: Boolean(tedWindows.length) }, world_bank_imported: wbCount, sam_gov_imported: samCount, boamp_imported: boampCount, haicop_imported: haicopCount, haicop_pages_processed: haicopPages, haicop_window: { from: haicopFromDate, to: haicopToDate, records_available: haicopTotal }, alerts_created: alertStats.created, matches_found: alertStats.matched, finished_at: finished };
  } catch (e) {
    const finished = new Date().toISOString();
    await supabase.from("sync_control").update({
      last_finished_at: finished, last_status: "error",
      last_error: String(e).slice(0, 1000), updated_at: finished,
    }).eq("id", true);
    throw e;
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const url = new URL(req.url);
  const action = url.searchParams.get("action") || (req.method === "POST" ? "sync" : "health");
  try {
    if (action === "health" && req.method === "GET") {
      const [{ data: aggregate, error: aggregateError }, { data: state, error: stateError }] = await Promise.all([
        supabase.rpc("bidlens_health_summary"),
        supabase.from("sync_control").select("last_started_at,last_finished_at,last_status,last_error,ted_page_windows,ted_page_window_index,ted_page_number,ted_page_window_total,ted_page_pages_processed,ted_page_cycle_processed,ted_page_cycle_expected,ted_page_cycle_started_at,boamp_page_offset,boamp_window_from,boamp_window_to,boamp_total_count,canadabuys_last_started_at,canadabuys_last_finished_at,canadabuys_last_status,canadabuys_last_error,canadabuys_last_imported").eq("id", true).maybeSingle(),
      ]);
      if (aggregateError) throw aggregateError;
      if (stateError) throw stateError;
      const summary = aggregate ?? {};
      return json({
        status: "ok", service: "BidLens AI Data API", opportunities: summary.opportunities ?? 0,
        integrations: {
          boamp_france: { configured: true, access: "official_free_open_data_api" },
          canadabuys: { configured: true, access: "official_daily_new_tender_csv" },
          sam_gov: { configured: Boolean(Deno.env.get("SAM_GOV_API_KEY")) },
          ungm: { configured: Boolean(Deno.env.get("UNGM_CLIENT_ID") && Deno.env.get("UNGM_CLIENT_SECRET") && Deno.env.get("UNGM_REFRESH_TOKEN")) },
          tunisia_haicop: { configured: true, access: "official_public_json_datatables", authentication: "none" },
          tunisia_tuneps: { configured: Boolean(Deno.env.get("TUNEPS_API_URL") && Deno.env.get("TUNEPS_API_TOKEN")) },
          email: { configured: Boolean(Deno.env.get("RESEND_API_KEY") && Deno.env.get("RESEND_FROM_EMAIL")) },
          billing: { provider: "Paddle", configured: Boolean(Deno.env.get("PADDLE_API_KEY") && Deno.env.get("PADDLE_WEBHOOK_SECRET") && Deno.env.get("PADDLE_PRICE_ID")) },
        },
        distinct_region_values: summary.distinct_region_values ?? 0,
        status_totals: summary.status_totals ?? { open: 0, review_required: 0, closed: 0 },
        sources: summary.sources ?? [], sync: state ?? null,
      });
    }
    if (action === "search" && req.method === "GET") {
      const q = (url.searchParams.get("q") || "").trim().slice(0, 120).replace(/[\\\\%_(),.*]/g, " ").replace(/\\s+/g, " ").trim();
      const region = (url.searchParams.get("region") || "").trim().slice(0, 80).replace(/[\\\\%_(),.*]/g, " ").trim();
      const source = (url.searchParams.get("source") || "").trim().slice(0, 80);
      const offset = Math.max(0, Math.min(Number(url.searchParams.get("offset") || 0), 10000));
      const limit = Math.max(1, Math.min(Number(url.searchParams.get("limit") || 50), 100));
      let query = supabase.from("opportunities")
        .select("id,source,source_id,title,buyer,category,region,published_at,deadline,estimated_value,url,summary,status", { count: "exact" })
        .in("status", ["open", "review_required"]).order("published_at", { ascending: false }).range(offset, offset + limit - 1);
      if (q) query = query.or("title.ilike.%"+q+"%,buyer.ilike.%"+q+"%,category.ilike.%"+q+"%,summary.ilike.%"+q+"%");
      if (region) query = query.ilike("region", "%"+region+"%");
      if (source) query = query.eq("source", source);
      const { data, error, count } = await query;
      if (error) throw error;
      return json({ status: "ok", count: count ?? 0, limit, offset, opportunities: data ?? [] });
    }
    if ((action === "sync" || action === "canadabuys-sync") && req.method === "POST") {
      const supplied = req.headers.get("x-bidlens-sync-secret") || "";
      const { data: storedSecret, error: secretError } = await supabase.rpc("get_bid_lens_sync_secret");
      if (secretError || !storedSecret || supplied.length !== storedSecret.length) {
        return json({ error: "Unauthorized sync request" }, 401);
      }
      let diff = 0;
      for (let i = 0; i < supplied.length; i++) diff |= supplied.charCodeAt(i) ^ storedSecret.charCodeAt(i);
      if (diff !== 0) return json({ error: "Unauthorized sync request" }, 401);
      if (action === "canadabuys-sync") return json(await syncCanadaBuys());
      return json(await sync(url.searchParams.get("force") === "true"));
    }
    return json({ error: "Not found" }, 404);
  } catch (e) {
    return json({ status: "error", error: String(e).slice(0, 1000) }, 500);
  }
});
