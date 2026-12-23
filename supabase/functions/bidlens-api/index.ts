import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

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
function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: cors });
}

async function tedPage(page: number) {
  const fields = [
    "publication-number", "publication-date", "notice-title", "buyer-name",
    "buyer-country", "classification-cpv", "deadline-receipt-tender-date-lot",
    "estimated-value-proc", "estimated-value-cur-proc", "notice-type",
  ];
  const res = await fetch("https://api.ted.europa.eu/v3/notices/search", {
    method: "POST",
    headers: { "Content-Type": "application/json", "Accept": "application/json", "User-Agent": "BidLensAI/1.0" },
    body: JSON.stringify({
      query: "publication-date>=today(-30) SORT BY publication-date DESC",
      fields, page, limit: 100, scope: "ACTIVE", checkQuerySyntax: false,
      paginationMode: "PAGE_NUMBER", onlyLatestVersions: true,
    }),
    signal: AbortSignal.timeout(45000),
  });
  if (!res.ok) throw new Error("TED API HTTP " + res.status);
  const payload = await res.json();
  if (payload.timedOut) throw new Error("TED search timed out");
  return (payload.notices ?? []).flatMap((item: Record<string, unknown>) => {
    const id = first(item["publication-number"]);
    if (!id) return [];
    return [{
      source: "TED", source_id: id,
      title: first(item["notice-title"]) || "TED notice " + id,
      url: "https://ted.europa.eu/en/notice/" + encodeURIComponent(id),
      buyer: first(item["buyer-name"]), category: first(item["classification-cpv"]),
      region: first(item["buyer-country"]), published_at: first(item["publication-date"]),
      deadline: first(item["deadline-receipt-tender-date-lot"]),
      estimated_value: [first(item["estimated-value-proc"]), first(item["estimated-value-cur-proc"])].filter(Boolean).join(" "),
      summary: "Imported from the official TED Search API v3.", status: "open",
    }];
  });
}

async function worldBankPage(offset: number) {
  const p = new URLSearchParams({ format: "json", apilang: "en", rows: "100", os: String(offset), srt: "noticedate desc,id asc" });
  const res = await fetch("https://search.worldbank.org/api/v2/procnotices?" + p.toString(), {
    headers: { "Accept": "application/json", "User-Agent": "BidLensAI/1.0" },
    signal: AbortSignal.timeout(40000),
  });
  if (!res.ok) throw new Error("World Bank API HTTP " + res.status);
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
    return [{
      source: "World Bank", source_id: id, title,
      url: "https://projects.worldbank.org/en/projects-operations/procurement-detail/" + encodeURIComponent(id),
      buyer: first(item.borrower || item.project_name) || "World Bank-financed project",
      category: first(item.notice_type || item.procurement_category),
      region: first(item.project_ctry_name || item.country_name),
      published_at: first(item.noticedate || item.publication_date),
      deadline: first(item.submission_deadline_date || item.deadline_date),
      estimated_value: "",
      summary: "Public notice from the World Bank Procurement Notices API. Verify the official notice before bidding.",
      status: ["cancelled", "canceled", "closed"].includes(status) ? "closed" : "open",
    }];
  });
}

async function sync() {
  const now = new Date().toISOString();
  const cutoff = new Date(Date.now() - 5 * 60 * 60 * 1000 + 50 * 60 * 1000).toISOString();
  const { data: lock, error: lockError } = await supabase
    .from("sync_control")
    .update({ last_started_at: now, last_status: "running", last_error: null, updated_at: now })
    .eq("id", true).lt("last_started_at", cutoff).select("id").maybeSingle();
  if (lockError) throw lockError;
  if (!lock) return { status: "rate_limited", message: "A sync has already started within the last six hours." };

  let tedCount = 0, wbCount = 0;
  try {
    for (let page = 1; page <= 3; page++) {
      const items = await tedPage(page);
      if (items.length) {
        const { error } = await supabase.from("opportunities").upsert(items, { onConflict: "source,source_id" });
        if (error) throw new Error("TED database upsert failed: " + error.message);
        tedCount += items.length;
      }
      if (items.length < 100) break;
    }
    for (let offset = 0; offset < 200; offset += 100) {
      const items = await worldBankPage(offset);
      if (items.length) {
        const { error } = await supabase.from("opportunities").upsert(items, { onConflict: "source,source_id" });
        if (error) throw new Error("World Bank database upsert failed: " + error.message);
        wbCount += items.length;
      }
      if (items.length < 100) break;
    }
    const finished = new Date().toISOString();
    await supabase.from("sync_control").update({
      last_finished_at: finished, last_status: "success", last_error: null, updated_at: finished,
    }).eq("id", true);
    return { status: "success", ted_imported: tedCount, world_bank_imported: wbCount, finished_at: finished };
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
      const [{ count: opportunities }, { data: state }] = await Promise.all([
        supabase.from("opportunities").select("*", { count: "exact", head: true }),
        supabase.from("sync_control").select("last_started_at,last_finished_at,last_status,last_error").eq("id", true).maybeSingle(),
      ]);
      return json({ status: "ok", service: "BidLens AI Data API", opportunities: opportunities ?? 0, sync: state ?? null });
    }
    if (action === "search" && req.method === "GET") {
      const q = (url.searchParams.get("q") || "").trim().slice(0, 120).replace(/[(),.%]/g, " ").replace(/\\s+/g, " ").trim();
      const region = (url.searchParams.get("region") || "").trim().slice(0, 80).replace(/[(),.%]/g, " ").trim();
      const limit = Math.max(1, Math.min(Number(url.searchParams.get("limit") || 50), 100));
      let query = supabase.from("opportunities")
        .select("id,source,source_id,title,buyer,category,region,published_at,deadline,estimated_value,url,summary,status")
        .eq("status", "open").order("published_at", { ascending: false }).limit(limit);
      if (q) query = query.or("title.ilike.%"+q+"%,buyer.ilike.%"+q+"%,category.ilike.%"+q+"%,summary.ilike.%"+q+"%");
      if (region) query = query.ilike("region", "%"+region+"%");
      const { data, error } = await query;
      if (error) throw error;
      return json({ status: "ok", count: data?.length ?? 0, opportunities: data ?? [] });
    }
    if (action === "sync" && req.method === "POST") return json(await sync());
    return json({ error: "Not found" }, 404);
  } catch (e) {
    return json({ status: "error", error: String(e).slice(0, 1000) }, 500);
  }
});
