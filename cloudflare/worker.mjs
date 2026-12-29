const ORIGIN = "https://ahmedkarol-ai-mcp.onrender.com";
const SUPABASE_URL = "https://kqnlpbqmlxwcjvaqujic.supabase.co";
const CACHEABLE_PATHS = new Set(["/health", "/api/opportunities"]);
const HAICOP_LIST_URL = "https://www.marchespublics.gov.tn/fr/appels-doffres";

function parseHaicopDate(value) {
  const match = /^([0-9]{2})-([0-9]{2})-([0-9]{4})$/.exec(String(value || ""));
  if (!match) return null;
  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return date;
}

export function buildHaicopProxyParams(url) {
  const from = url.searchParams.get("from") || "";
  const to = url.searchParams.get("to") || "";
  const fromDate = parseHaicopDate(from);
  const toDate = parseHaicopDate(to);
  if (!fromDate || !toDate || fromDate > toDate || toDate.getTime() - fromDate.getTime() > 31 * 24 * 60 * 60 * 1000) {
    throw new Error("HAICOP date range must be valid and no longer than 31 days");
  }
  const start = Number(url.searchParams.get("start") || 0);
  const draw = Number(url.searchParams.get("draw") || 1);
  if (!Number.isInteger(start) || start < 0 || start > 1900 || start % 100 !== 0) {
    throw new Error("HAICOP page offset must be a multiple of 100 between 0 and 1900");
  }
  if (!Number.isInteger(draw) || draw < 1 || draw > 20) {
    throw new Error("HAICOP draw must be an integer between 1 and 20");
  }

  const params = new URLSearchParams({
    publication_date_from: from,
    publication_date_to: to,
    draw: String(draw),
    start: String(start),
    length: "100",
    "search[value]": "",
    "search[regex]": "false",
  });
  const columns = [
    ["id", ""],
    ["organization.name_fr", "organization.name_fr"],
    ["title_fr", "title_fr"],
    ["tenderPeriod_endDate", ""],
    ["publication_date", ""],
    ["reservedSME", ""],
  ];
  columns.forEach(([data, name], index) => {
    params.set(`columns[${index}][data]`, data);
    params.set(`columns[${index}][name]`, name);
    params.set(`columns[${index}][searchable]`, "true");
    params.set(`columns[${index}][orderable]`, "true");
    params.set(`columns[${index}][search][value]`, "");
    params.set(`columns[${index}][search][regex]`, "false");
  });
  return params;
}

async function handleHaicopProxy(request) {
  if (request.method !== "GET") return Response.json({ error: "GET required" }, { status: 405, headers: { Allow: "GET" } });
  let params;
  try {
    params = buildHaicopProxyParams(new URL(request.url));
  } catch (error) {
    return Response.json({ error: String(error).replace(/^Error: /, "") }, { status: 400 });
  }
  try {
    const upstream = await fetch(HAICOP_LIST_URL + "?" + params.toString(), {
      headers: {
        "Accept": "application/json, text/javascript, */*; q=0.01",
        "X-Requested-With": "XMLHttpRequest",
        "User-Agent": "BidLensAI/1.0",
        "Referer": HAICOP_LIST_URL,
      },
    });
    if (!upstream.ok || !(upstream.headers.get("content-type") || "").toLowerCase().includes("application/json")) {
      console.error(JSON.stringify({ message: "HAICOP upstream response rejected", status: upstream.status }));
      return Response.json({ error: "HAICOP upstream returned an invalid response" }, { status: 502 });
    }
    const payload = await upstream.json();
    if (payload.authorized !== true || !Array.isArray(payload.data)) {
      return Response.json({ error: "HAICOP upstream response schema was unexpected" }, { status: 502 });
    }
    console.log(JSON.stringify({
      message: "HAICOP public feed page retrieved",
      records: payload.data.length,
      total: Number(payload.recordsFiltered ?? payload.recordsTotal ?? 0),
      offset: Number(params.get("start") || 0),
    }));
    return Response.json(payload, {
      headers: {
        "Access-Control-Allow-Origin": "*",
        "X-BidLens-HAICOP-Proxy": "Cloudflare Workers",
      },
    });
  } catch (error) {
    console.error(JSON.stringify({
      message: "HAICOP upstream request failed",
      error: error instanceof Error ? error.message : String(error),
    }));
    return Response.json({ error: "HAICOP upstream is temporarily unavailable" }, { status: 502 });
  }
}

async function handleWorkersAI(request, env) {
  if (request.method !== "POST") return Response.json({ error: "POST required" }, { status: 405 });
  const authorization = request.headers.get("Authorization") || "";
  if (!/^Bearer\s+\S+/i.test(authorization)) return Response.json({ error: "Authentication required" }, { status: 401 });
  if (!env.SUPABASE_PUBLISHABLE_KEY || !env.AI) return Response.json({ error: "Workers AI is not configured" }, { status: 503 });

  let body;
  try { body = await request.json(); } catch { return Response.json({ error: "Invalid JSON body" }, { status: 400 }); }
  const organizationId = String(body.organization_id || "");
  const messages = Array.isArray(body.messages) ? body.messages.slice(-12).map(m => ({
    role: String(m?.role || "user"),
    content: String(m?.content || "")
  })) : [];
  if (!organizationId || !messages.length) return Response.json({ error: "Invalid AI request" }, { status: 400 });
  let totalChars = messages.reduce((n, m) => n + m.content.length, 0);
  // Keep system instructions and the latest user question; trim older history first.
  for (let i = 2; i < messages.length - 1 && totalChars > 28000; i++) {
    const excess = totalChars - 28000;
    const remove = Math.min(excess, messages[i].content.length);
    messages[i].content = messages[i].content.slice(0, messages[i].content.length - remove);
    totalChars -= remove;
  }
  if (totalChars > 28000 && messages.length > 1) {
    const excess = totalChars - 28000;
    const remove = Math.min(excess, messages[1].content.length);
    messages[1].content = messages[1].content.slice(0, messages[1].content.length - remove);
    totalChars -= remove;
  }
  if (totalChars > 28000) return Response.json({ error: "Latest question exceeds the AI request limit" }, { status: 413 });

  const membershipResponse = await fetch(SUPABASE_URL + "/functions/v1/customer-portal?action=bootstrap", {
    headers: { apikey: env.SUPABASE_PUBLISHABLE_KEY, Authorization: authorization }
  });
  if (!membershipResponse.ok) return Response.json({ error: "User session could not be verified" }, { status: membershipResponse.status === 401 ? 401 : 502 });
  const account = await membershipResponse.json();
  if (!(account.memberships || []).some(m => m.organization_id === organizationId)) return Response.json({ error: "Company workspace access denied" }, { status: 403 });

  try {
    const result = await env.AI.run("@cf/meta/llama-3.3-70b-instruct-fp8-fast", { messages, max_tokens: 1000, temperature: 0.2 });
    const answer = String(result?.response || result?.output_text || "").trim();
    if (!answer) return Response.json({ error: "Workers AI returned an empty answer" }, { status: 502 });
    return Response.json({ answer, provider: "Cloudflare Workers AI", model: "@cf/meta/llama-3.3-70b-instruct-fp8-fast" });
  } catch (error) {
    return Response.json({ error: "Workers AI inference failed", detail: String(error).slice(0, 300) }, { status: 502 });
  }
}

export default {
  async fetch(request, env) {
    const incoming = new URL(request.url);
    if (incoming.pathname === "/__bidlens-ai/haicop") return handleHaicopProxy(request);
    if (incoming.pathname === "/__bidlens-ai/chat") return handleWorkersAI(request, env);
    const target = new URL(incoming.pathname + incoming.search, ORIGIN);
    const cacheable = request.method === "GET" && CACHEABLE_PATHS.has(incoming.pathname)
      && !request.headers.has("authorization") && !request.headers.has("cookie");
    const cacheKey = cacheable ? new Request(target.toString(), { method: "GET" }) : null;

    if (cacheKey) {
      const cached = await caches.default.match(cacheKey);
      if (cached) {
        const headers = new Headers(cached.headers);
        headers.set("X-BidLens-Edge", "Cloudflare Workers");
        headers.set("X-BidLens-Cache", "HIT");
        return new Response(cached.body, { status: cached.status, headers });
      }
    }

    const headers = new Headers(request.headers);
    headers.set("X-Forwarded-Host", incoming.host);
    headers.set("X-Forwarded-Proto", "https");
    headers.delete("host");
    const init = { method: request.method, headers, redirect: "manual" };
    if (request.method !== "GET" && request.method !== "HEAD") init.body = request.body;

    try {
      const upstream = await fetch(new Request(target, init));
      const responseHeaders = new Headers(upstream.headers);
      responseHeaders.set("X-BidLens-Edge", "Cloudflare Workers");
      responseHeaders.set("X-BidLens-Cache", cacheKey ? "MISS" : "BYPASS");
      const location = responseHeaders.get("Location");
      if (location && location.startsWith(ORIGIN)) responseHeaders.set("Location", incoming.origin + location.slice(ORIGIN.length));
      const response = new Response(upstream.body, { status: upstream.status, statusText: upstream.statusText, headers: responseHeaders });
      if (cacheKey && upstream.status === 200 && !responseHeaders.has("Set-Cookie")
          && !/no-store|private/i.test(responseHeaders.get("Cache-Control") || "")) {
        const cachedHeaders = new Headers(response.headers);
        cachedHeaders.set("Cache-Control", "public, max-age=" + (incoming.pathname === "/health" ? 10 : 20));
        cachedHeaders.delete("Set-Cookie");
        await caches.default.put(cacheKey, new Response(response.clone().body, { status: response.status, headers: cachedHeaders }));
      }
      return response;
    } catch {
      return Response.json({ status: "edge_error", message: "Origin temporarily unavailable" }, { status: 502 });
    }
  }
};
