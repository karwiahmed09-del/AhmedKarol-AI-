"""Read-only clients for BidLens' public procurement APIs."""
from __future__ import annotations
import json
import os
from urllib.parse import urlencode, urlsplit
from urllib.request import Request, urlopen

API_BASE = os.getenv("BIDLENS_DATA_API_URL", "https://kqnlpbqmlxwcjvaqujic.supabase.co/functions/v1/bidlens-api").rstrip("/")


def _request(action: str, params: dict | None = None, method: str = "GET") -> dict:
    query = {"action": action, **(params or {})}
    url = API_BASE + "?" + urlencode(query)
    req = Request(url, data=b"{}" if method == "POST" else None,
                  headers={"Accept": "application/json", "Content-Type": "application/json"},
                  method=method)
    try:
        with urlopen(req, timeout=25) as response:
            payload = json.loads(response.read().decode("utf-8"))
    except Exception as exc:
        raise RuntimeError(f"BidLens persistent data API unavailable: {type(exc).__name__}") from exc
    if not isinstance(payload, dict):
        raise RuntimeError("BidLens data API returned an invalid response")
    if payload.get("status") == "error":
        raise RuntimeError(str(payload.get("error", "Data API error")))
    return payload


def _haicop_search(query: str, region: str, limit: int, offset: int) -> dict:
    base = os.getenv("BIDLENS_CLOUDFLARE_API_URL", "https://bidlens-ai-cloudflare-dev.bidlens-ai.workers.dev").strip().rstrip("/")
    parsed = urlsplit(base)
    if parsed.scheme != "https" or not parsed.netloc or parsed.query or parsed.fragment:
        raise RuntimeError("BIDLENS_CLOUDFLARE_API_URL must be an HTTPS Worker origin without a query or fragment")

    requested_region = region.strip()
    # The public HAICOP listing exposes country scope only. Treat Tunisia aliases
    # as an unfiltered country-wide search; it does not provide governorate codes.
    if requested_region.casefold() in {"", "tun", "tunisia", "tunisie", "تونس"}:
        requested_region = ""
    params = {
        "q": query[:120],
        "region": requested_region[:80],
        "source": "HAICOP",
        "limit": limit,
        "offset": offset,
    }
    req = Request(
        base + "/api/opportunities?" + urlencode(params),
        headers={"Accept": "application/json", "User-Agent": "BidLensAI/1.0"},
        method="GET",
    )
    try:
        with urlopen(req, timeout=20) as response:
            payload = json.loads(response.read().decode("utf-8"))
    except Exception as exc:
        raise RuntimeError(f"HAICOP search service unavailable: {type(exc).__name__}") from exc

    if not isinstance(payload, dict) or not isinstance(payload.get("data"), list):
        raise RuntimeError("HAICOP search service returned an invalid response")
    pagination = payload.get("pagination")
    if not isinstance(pagination, dict):
        raise RuntimeError("HAICOP search service returned invalid pagination")
    return {
        "status": "ok",
        "count": max(0, int(pagination.get("total", 0))),
        "opportunities": payload["data"],
        "limit": max(1, min(int(pagination.get("limit", limit)), 100)),
        "offset": max(0, int(pagination.get("offset", offset))),
        "source": "HAICOP",
    }


def remote_health() -> dict:
    return _request("health")


def remote_search(query: str = "", region: str = "", limit: int = 50, source: str = "", offset: int = 0) -> dict:
    safe_limit = max(1, min(int(limit), 100))
    safe_offset = max(0, min(int(offset), 10000))
    if source.strip().upper() == "HAICOP":
        worker_origin = os.getenv("BIDLENS_CLOUDFLARE_API_URL", "https://bidlens-ai-cloudflare-dev.bidlens-ai.workers.dev").strip()
        if worker_origin:
            return _haicop_search(query, region, safe_limit, safe_offset)
    return _request("search", {
        "q": query[:120],
        "region": region[:80],
        "source": source[:80],
        "limit": safe_limit,
        "offset": safe_offset,
    })
