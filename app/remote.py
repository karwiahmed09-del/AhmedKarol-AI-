"""Read-only clients for the Cloudflare-native BidLens public API."""
from __future__ import annotations

import json
import os
from urllib.parse import urlencode, urlsplit
from urllib.request import Request, urlopen

WORKER_ORIGIN = os.getenv(
    "BIDLENS_CLOUDFLARE_API_URL",
    "https://bidlens-ai-cloudflare-dev.bidlens-ai.workers.dev",
).strip().rstrip("/")


def _worker_url(path: str, params: dict | None = None) -> str:
    parsed = urlsplit(WORKER_ORIGIN)
    if parsed.scheme != "https" or not parsed.netloc or parsed.query or parsed.fragment:
        raise RuntimeError("BIDLENS_CLOUDFLARE_API_URL must be an HTTPS Worker origin")
    return WORKER_ORIGIN + path + (("?" + urlencode(params)) if params else "")


def _request(path: str, params: dict | None = None) -> dict:
    req = Request(
        _worker_url(path, params),
        headers={"Accept": "application/json", "User-Agent": "BidLensAI/1.0"},
        method="GET",
    )
    try:
        with urlopen(req, timeout=25) as response:
            payload = json.loads(response.read().decode("utf-8"))
    except Exception as exc:
        raise RuntimeError(f"Cloudflare BidLens API unavailable: {type(exc).__name__}") from exc
    if not isinstance(payload, dict):
        raise RuntimeError("Cloudflare BidLens API returned an invalid response")
    if payload.get("status") == "degraded" or payload.get("error"):
        raise RuntimeError("Cloudflare BidLens API reported an unavailable service")
    return payload


def remote_health() -> dict:
    return _request("/health")


def remote_search(
    query: str = "",
    region: str = "",
    limit: int = 50,
    source: str = "",
    offset: int = 0,
) -> dict:
    safe_limit = max(1, min(int(limit), 50))
    safe_offset = max(0, min(int(offset), 10000))
    payload = _request("/api/opportunities", {
        "q": query[:120],
        "region": region[:80],
        "source": source[:60],
        "status": "open",
        "limit": safe_limit,
        "offset": safe_offset,
    })
    rows = payload.get("data")
    pagination = payload.get("pagination")
    if not isinstance(rows, list) or not isinstance(pagination, dict):
        raise RuntimeError("Cloudflare BidLens API returned an invalid opportunities response")
    return {
        "status": "ok",
        "count": len(rows),
        "opportunities": rows,
        "limit": safe_limit,
        "offset": safe_offset,
        "has_more": bool(pagination.get("has_more")),
        "source": source or "all",
    }
