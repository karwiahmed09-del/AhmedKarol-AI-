import os
import logging
from mcp.server.fastmcp import FastMCP
from mcp.server.transport_security import TransportSecuritySettings
from app.sources.ted import search_ted
from app.sources.world_bank import search_world_bank_notices
from app.db import (
    enqueue, list_queue, save_opportunity, list_opportunities,
    save_company_profile, list_company_profiles as get_company_profiles,
    match_opportunities_for_company, database_stats
)

mcp = FastMCP(
    "BidLens AI",
    transport_security=TransportSecuritySettings(
        enable_dns_rebinding_protection=True,
        allowed_hosts=["ahmedkarol-ai-mcp.onrender.com", "ahmedkarol-ai-mcp.onrender.com:*"],
    ),
)

@mcp.tool()
def project_status() -> dict:
    """Show BidLens AI project stage and enabled capabilities."""
    return {
        "project": "BidLens AI",
        "stage": "MVP foundation",
        "implemented": ["remote MCP server", "SQLite local storage with optional Supabase PostgreSQL backend", "opportunity registry", "company profiles", "keyword-based company matching", "database metrics", "TED Search API connector", "World Bank Procurement Notices API connector", "best-effort six-hour TED sync while the web process is awake"],
        "official_sources_to_integrate": [
            {"name":"TED EU","country_scope":"European Union","url":"https://docs.ted.europa.eu/api/latest/search.html","access":"public search API; no key for published notices"},
            {"name":"SAM.gov","country_scope":"United States","url":"https://open.gsa.gov/api/get-opportunities-public-api/","access":"public API key required"},
            {"name":"UNGM","country_scope":"United Nations procurement","url":"https://developer.ungm.org/Article/GetNotices","access":"OAuth access token required"},
            {"name":"World Bank Procurement Notices","country_scope":"Global projects","url":"https://financesone.worldbank.org/d/DS00979","access":"public dataset/API; check dataset terms"},
            {"name":"HAICOP","country_scope":"Tunisia","url":"https://www.marchespublics.gov.tn/fr/appels-doffres","access":"integration pending; verify reuse terms"},
            {"name":"TUNEPS","country_scope":"Tunisia","url":"https://www.tuneps.tn/","access":"integration pending; verify access and reuse terms"}
        ],
        "important_limit": "TED notices can be imported on demand through sync_ted_opportunities. A best-effort in-process sync runs every six hours while the Render free web process remains awake; sleeping or restarts interrupt it. Render free storage is ephemeral unless DATABASE_URL points to Supabase PostgreSQL. Alerts, authentication, billing and bid submission are not implemented.",
    }

@mcp.tool()
def list_supported_sources() -> list:
    """List global procurement sources and their current integration status."""
    return [
        {"name":"TED EU","coverage":"European Union","url":"https://docs.ted.europa.eu/api/latest/search.html","access":"Public search API; no key for published notices","integration_status":"implemented (manual MCP sync plus best-effort in-process schedule)"},
        {"name":"SAM.gov","coverage":"United States","url":"https://open.gsa.gov/api/get-opportunities-public-api/","access":"Public API key required","integration_status":"planned"},
        {"name":"UNGM","coverage":"United Nations procurement","url":"https://developer.ungm.org/Article/GetNotices","access":"OAuth access token required","integration_status":"planned"},
        {"name":"World Bank","coverage":"World Bank-financed projects in 100+ borrower countries","url":"https://search.worldbank.org/api/v2/procnotices","access":"Official public API; no key required","integration_status":"implemented"},
        {"name":"HAICOP / TUNEPS","coverage":"Tunisia","url":"https://www.tuneps.tn/","access":"Verify access and reuse terms","integration_status":"planned"}
    ]

@mcp.tool()
def sync_ted_opportunities(query: str = "publication-date>=today(-7) SORT BY publication-date DESC", limit: int = 100, page: int = 1, max_pages: int = 5) -> dict:
    """Fetch up to five pages of recent active TED notices and import them."""
    limit = max(1, min(int(limit), 100))
    max_pages = max(1, min(int(max_pages), 10))
    processed = fetched = pages = 0
    total = None
    for current_page in range(max(1, int(page)), max(1, int(page)) + max_pages):
        result = search_ted(query=query, limit=limit, page=current_page)
        pages += 1
        fetched += result["fetched"]
        total = result.get("total_notice_count", total)
        for opportunity in result["opportunities"]:
            save_opportunity(opportunity)
            processed += 1
        if result["fetched"] < limit:
            break
    return {"source": "TED", "total_notice_count": total, "pages_checked": pages,
            "fetched": fetched, "processed": processed, "status": "success"}



@mcp.tool()
def sync_world_bank_opportunities(query: str = "", country: str = "", limit: int = 100, pages: int = 2, offset: int = 0) -> dict:
    """Fetch and import public World Bank procurement notices. The source is global in country coverage and requires no API key."""
    limit = max(1, min(int(limit), 100))
    pages = max(1, min(int(pages), 10))
    fetched = processed = checked = 0
    total = 0
    for page_index in range(pages):
        result = search_world_bank_notices(query=query, country=country, rows=limit, offset=max(0, int(offset)) + page_index * limit)
        checked += 1
        fetched += result["fetched"]
        total = result["total_notice_count"]
        for item in result["opportunities"]:
            save_opportunity(item)
            processed += 1
        if result["fetched"] < limit:
            break
    return {"source":"World Bank","total_notice_count":total,"pages_checked":checked,
            "fetched":fetched,"processed":processed,"status":"success",
            "attribution":"World Bank Procurement Notices API (CC BY 4.0; attribution required)."}

@mcp.tool()
def add_opportunity(source: str, source_id: str, title: str, url: str,
                    buyer: str = "", category: str = "", region: str = "",
                    published_at: str = "", deadline: str = "",
                    estimated_value: str = "", summary: str = "") -> dict:
    """Save a public procurement opportunity using its public source URL."""
    return save_opportunity({
        "source":source, "source_id":source_id, "title":title, "url":url,
        "buyer":buyer, "category":category, "region":region,
        "published_at":published_at, "deadline":deadline,
        "estimated_value":estimated_value, "summary":summary, "status":"open"
    })

@mcp.tool()
def search_opportunities(query: str = "", region: str = "", limit: int = 50) -> list:
    """Search saved opportunities by keyword and country, region or location."""
    return list_opportunities(query, region, limit)

@mcp.tool()
def create_company_profile(name: str, sectors: str, regions: str = "",
                           keywords: str = "", email: str = "") -> dict:
    """Create a buyer profile to match relevant opportunities."""
    profile_id=save_company_profile(name,sectors,regions,keywords,email)
    return {"id":profile_id,"status":"created"}

@mcp.tool()
def list_company_profiles() -> list:
    """List saved company profiles."""
    return get_company_profiles()


@mcp.tool()
def match_opportunities_for_company_profile(profile_id: int, limit: int = 100) -> list:
    """Rank open tenders against a saved company profile using transparent keyword overlap."""
    return match_opportunities_for_company(profile_id, limit)



@mcp.tool()
def database_health() -> dict:
    """Check database connectivity and report the active storage backend without exposing credentials."""
    from app.db import DATABASE_URL, connect
    with connect() as conn:
        row = conn.execute("SELECT 1 AS ok").fetchone()
    return {"status":"ok" if row else "error",
            "backend":"supabase_postgres" if DATABASE_URL else "sqlite_ephemeral_on_render_free",
            "persistent":bool(DATABASE_URL),
            "note":"Configure DATABASE_URL in Render to enable persistent Supabase PostgreSQL storage." if not DATABASE_URL else "Connected to PostgreSQL."}

@mcp.tool()
def database_overview() -> dict:
    """Return counts of stored tenders, company profiles and queued content."""
    return database_stats()

@mcp.tool()
def create_content_brief(topic: str, fmt: str = "long", audience: str = "الجمهور العربي") -> dict:
    """Create an Arabic faceless video production brief."""
    if not topic.strip() or fmt not in ("long", "short"):
        raise ValueError("topic is required; fmt must be long or short")
    return {"channel":"AhmedKarol","topic":topic.strip(),"format":fmt,"audience":audience,
            "language":"Arabic","visual_style":"مشاهد واقعية دون ظهور إنسان",
            "voice":"تعليق صوتي عربي رجالي احترافي"}

@mcp.tool()
def enqueue_content(title: str, brief: str, fmt: str = "long") -> dict:
    """Add a video brief to the legacy content queue; does not publish it."""
    if not title.strip() or not brief.strip() or fmt not in ("long","short"):
        raise ValueError("valid title, brief and format are required")
    return {"id":enqueue(title.strip(),fmt,brief.strip()),"status":"queued"}

@mcp.tool()
def list_content_queue(limit: int = 50) -> list:
    """List queued video content."""
    return list_queue(limit)

def run_scheduled_sync() -> dict:
    """Run a bounded refresh of both enabled public procurement sources."""
    ted_result = sync_ted_opportunities(limit=100, max_pages=5)
    world_bank_result = sync_world_bank_opportunities(limit=100, pages=2)
    return {"ted":ted_result, "world_bank":world_bank_result}


if __name__ == "__main__":
    from app.scheduler import start_scheduler
    start_scheduler(run_scheduled_sync)
    mcp.settings.host="0.0.0.0"
    mcp.settings.port=int(os.getenv("PORT","10000"))
    mcp.settings.streamable_http_path="/mcp"
    mcp.run(transport="streamable-http")
