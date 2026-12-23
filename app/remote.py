"""Read-only client for the public, rate-limited Supabase Edge API."""
from __future__ import annotations
import json
import os
from urllib.parse import urlencode
from urllib.request import Request, urlopen

API_BASE = os.getenv("BIDLENS_DATA_API_URL", "https://kqnlpbqmlxwcjvaqujic.supabase.co/functions/v1/bidlens-api").rstrip("/")

def _request(action: str, params: dict | None = None, method: str = "GET") -> dict:
    query = {"action": action, **(params or {})}
    url = API_BASE + "?" + urlencode(query)
    req = Request(url, data=b"{}" if method == "POST" else None,
                  headers={"Accept":"application/json","Content-Type":"application/json"},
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

def remote_health() -> dict:
    return _request("health")

def remote_search(query: str = "", region: str = "", limit: int = 50, source: str = "", offset: int = 0) -> dict:
    return _request("search", {
        "q": query[:120],
        "region": region[:80],
        "source": source[:80],
        "limit": max(1, min(int(limit), 100)),
        "offset": max(0, min(int(offset), 10000)),
    })
