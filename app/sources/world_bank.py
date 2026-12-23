"""Read-only connector for the official World Bank Procurement Notices API."""
from __future__ import annotations
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen
from urllib.parse import urlencode
import json

WORLD_BANK_URL = "https://search.worldbank.org/api/v2/procnotices"

def _text(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, list):
        return _text(value[0]) if value else ""
    if isinstance(value, dict):
        for key in ("en", "eng", "English"):
            if value.get(key):
                return _text(value[key])
        return _text(next(iter(value.values()))) if value else ""
    return str(value).strip()

def search_world_bank_notices(query: str = "", country: str = "", rows: int = 50, offset: int = 0) -> dict:
    """Fetch one bounded page of public World Bank procurement notices; no API key is required."""
    rows = max(1, min(int(rows), 100))
    offset = max(0, int(offset))
    params = {"format":"json", "apilang":"en", "rows":rows, "os":offset, "srt":"noticedate desc,id asc"}
    if query.strip():
        params["qterm"] = query.strip()
    if country.strip():
        params["project_ctry_name"] = country.strip()
    request = Request(WORLD_BANK_URL + "?" + urlencode(params),
        headers={"Accept":"application/json","User-Agent":"BidLensAI/0.1"})
    try:
        with urlopen(request, timeout=40) as response:
            payload = json.loads(response.read().decode("utf-8"))
    except HTTPError as exc:
        detail = exc.read(1000).decode("utf-8", errors="replace")
        raise RuntimeError(f"World Bank API returned HTTP {exc.code}: {detail}") from exc
    except (URLError, TimeoutError) as exc:
        raise RuntimeError(f"Could not reach World Bank Procurement API: {exc}") from exc
    raw = payload.get("procnotices") or []
    if isinstance(raw, dict):
        raw = list(raw.values())
    notices = []
    for item in raw:
        if not isinstance(item, dict):
            continue
        notice_id = _text(item.get("id"))
        if not notice_id:
            continue
        title = _text(item.get("bid_description") or item.get("notice_text") or item.get("project_name"))
        if not title:
            title = f"World Bank procurement notice {notice_id}"
        country_name = _text(item.get("project_ctry_name") or item.get("country_name"))
        deadline = _text(item.get("submission_deadline_date") or item.get("deadline_date"))
        publication = _text(item.get("noticedate") or item.get("publication_date"))
        notice_type = _text(item.get("notice_type"))
        buyer = _text(item.get("borrower") or item.get("project_name") or "World Bank-financed project")
        notices.append({
            "source":"World Bank", "source_id":notice_id, "title":title,
            "url":f"https://projects.worldbank.org/en/projects-operations/procurement-detail/{notice_id}",
            "buyer":buyer, "category":notice_type or _text(item.get("procurement_category")),
            "region":country_name, "published_at":publication, "deadline":deadline,
            "estimated_value":"", "summary":"Public notice from the World Bank Procurement Notices API. Verify the official notice before bidding.",
            "status":"open" if _text(item.get("notice_status")).casefold() not in ("cancelled","canceled","closed") else "closed"
        })
    return {"source":"World Bank","total_notice_count":int(payload.get("total") or 0),
            "offset":offset,"fetched":len(notices),"opportunities":notices}
