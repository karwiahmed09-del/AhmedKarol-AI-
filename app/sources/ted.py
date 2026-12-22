"""Read-only connector for the public TED Search API v3."""
from __future__ import annotations
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen
import json

TED_SEARCH_URL = "https://api.ted.europa.eu/v3/notices/search"
TED_FIELDS = ["publication-number", "publication-date", "notice-title", "buyer-name",
              "buyer-country", "classification-cpv", "deadline-receipt-tender-date-lot",
              "estimated-value-proc", "estimated-value-cur-proc", "notice-type"]

def _first(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, list):
        return _first(value[0]) if value else ""
    if isinstance(value, dict):
        for key in ("eng", "en", "fra", "fre", "deu"):
            if value.get(key):
                return _first(value[key])
        return _first(next(iter(value.values()))) if value else ""
    return str(value)

def search_ted(query: str = "publication-date>=today(-7) SORT BY publication-date DESC",
               limit: int = 50, page: int = 1) -> dict:
    """Fetch one bounded page of public TED notices; no API key is required."""
    limit, page = max(1, min(int(limit), 100)), max(1, int(page))
    body = {"query": query, "fields": TED_FIELDS, "page": page, "limit": limit,
            "scope": "ACTIVE", "checkQuerySyntax": False,
            "paginationMode": "PAGE_NUMBER", "onlyLatestVersions": True}
    request = Request(TED_SEARCH_URL, data=json.dumps(body).encode("utf-8"),
        headers={"Content-Type": "application/json", "Accept": "application/json",
                 "User-Agent": "BidLensAI/0.1"}, method="POST")
    try:
        with urlopen(request, timeout=45) as response:
            payload = json.loads(response.read().decode("utf-8"))
    except HTTPError as exc:
        detail = exc.read(1000).decode("utf-8", errors="replace")
        raise RuntimeError(f"TED API returned HTTP {exc.code}: {detail}") from exc
    except (URLError, TimeoutError) as exc:
        raise RuntimeError(f"Could not reach TED Search API: {exc}") from exc
    if payload.get("timedOut"):
        raise RuntimeError("TED reported a search timeout; partial results were not imported.")
    normalized = []
    for item in payload.get("notices") or []:
        number = _first(item.get("publication-number"))
        if not number:
            continue
        normalized.append({
            "source": "TED", "source_id": number,
            "title": _first(item.get("notice-title")) or f"TED notice {number}",
            "url": f"https://ted.europa.eu/en/notice/{number}",
            "buyer": _first(item.get("buyer-name")),
            "category": _first(item.get("classification-cpv")),
            "region": _first(item.get("buyer-country")),
            "published_at": _first(item.get("publication-date")),
            "deadline": _first(item.get("deadline-receipt-tender-date-lot")),
            "estimated_value": " ".join(filter(None, [
                _first(item.get("estimated-value-proc")),
                _first(item.get("estimated-value-cur-proc"))])),
            "summary": "Imported from the official TED Search API v3.",
            "status": "open"})
    return {"source": "TED", "total_notice_count": payload.get("totalNoticeCount"),
            "page": page, "fetched": len(normalized), "opportunities": normalized}
