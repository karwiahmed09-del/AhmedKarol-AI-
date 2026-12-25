const ORIGIN = "https://ahmedkarol-ai-mcp.onrender.com";
const CACHEABLE_PATHS = new Set(["/health", "/api/opportunities"]);

export default {
  async fetch(request) {
    const incoming = new URL(request.url);
    const target = new URL(incoming.pathname + incoming.search, ORIGIN);

    // Only public, unauthenticated GET endpoints are eligible for short caching.
    const cacheable = request.method === "GET"
      && CACHEABLE_PATHS.has(incoming.pathname)
      && !request.headers.has("authorization")
      && !request.headers.has("cookie");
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
      if (location && location.startsWith(ORIGIN)) {
        responseHeaders.set("Location", incoming.origin + location.slice(ORIGIN.length));
      }

      const response = new Response(upstream.body, {
        status: upstream.status,
        statusText: upstream.statusText,
        headers: responseHeaders
      });

      // Cache only successful public responses; never cache private or authenticated data.
      if (cacheKey && upstream.status === 200 && !responseHeaders.has("Set-Cookie")
          && !/no-store|private/i.test(responseHeaders.get("Cache-Control") || "")) {
        const ttl = incoming.pathname === "/health" ? 10 : 20;
        const cachedHeaders = new Headers(response.headers);
        cachedHeaders.set("Cache-Control", "public, max-age=" + ttl);
        cachedHeaders.delete("Set-Cookie");
        await caches.default.put(cacheKey, new Response(response.clone().body, {
          status: response.status,
          headers: cachedHeaders
        }));
      }
      return response;
    } catch {
      return Response.json({
        status: "edge_error",
        message: "Origin temporarily unavailable"
      }, { status: 502 });
    }
  }
};
