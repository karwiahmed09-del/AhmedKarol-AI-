const ORIGIN = "https://ahmedkarol-ai-mcp.onrender.com";
const SUPABASE_URL = "https://kqnlpbqmlxwcjvaqujic.supabase.co";
const CACHEABLE_PATHS = new Set(["/health", "/api/opportunities"]);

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
