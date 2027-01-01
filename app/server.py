import os
from urllib.parse import urlsplit

from mcp.server.fastmcp import FastMCP
from mcp.server.transport_security import TransportSecuritySettings
from starlette.requests import Request
from starlette.responses import HTMLResponse, JSONResponse, RedirectResponse

from app.remote import remote_health, remote_search


DEFAULT_WORKER_ORIGIN = "https://bidlens-ai-cloudflare-dev.bidlens-ai.workers.dev"


def worker_origin() -> str:
    origin = os.getenv("BIDLENS_CLOUDFLARE_API_URL", DEFAULT_WORKER_ORIGIN).strip().rstrip("/")
    parsed = urlsplit(origin)
    if parsed.scheme != "https" or not parsed.netloc or parsed.query or parsed.fragment:
        raise RuntimeError("BIDLENS_CLOUDFLARE_API_URL must be an HTTPS Worker origin")
    return origin


mcp = FastMCP(
    "BidLens AI",
    transport_security=TransportSecuritySettings(
        enable_dns_rebinding_protection=True,
        allowed_hosts=[
            "bidlens-ai-cloudflare-dev.bidlens-ai.workers.dev",
            "localhost",
            "localhost:*",
            "127.0.0.1",
            "127.0.0.1:*",
        ],
    ),
)


@mcp.tool()
def project_status() -> dict:
    """Return the current Cloudflare-native BidLens architecture."""
    return {
        "project": "BidLens AI",
        "runtime": "Cloudflare Workers",
        "database": "Cloudflare D1",
        "authentication": "Better Auth",
        "ai": "Cloudflare Workers AI (quota-limited)",
        "source_of_truth": "GitHub main",
        "deployment_target": "Cloudflare development Worker",
        "production_deployment_enabled_by_this_server": False,
    }


@mcp.tool()
def list_supported_sources() -> list[dict]:
    """List procurement sources implemented in the Cloudflare Worker."""
    return [
        {
            "name": "TED",
            "coverage": "European Union",
            "integration_status": "Cloudflare Worker connector",
            "url": "https://ted.europa.eu/",
        },
        {
            "name": "HAICOP",
            "coverage": "Tunisia",
            "integration_status": "Cloudflare Worker connector; source access limitations apply",
            "url": "https://www.marchespublics.gov.tn/",
        },
        {
            "name": "World Bank Procurement Notices",
            "coverage": "World Bank-financed procurement",
            "integration_status": "Cloudflare Worker connector",
            "url": "https://search.worldbank.org/api/v2/procnotices",
        },
    ]


@mcp.tool()
def search_opportunities(
    query: str = "",
    region: str = "",
    limit: int = 50,
    source: str = "",
    offset: int = 0,
) -> dict:
    """Search the Cloudflare D1 procurement index through the Worker API."""
    return remote_search(query, region, limit, source, offset)


@mcp.tool()
def database_health() -> dict:
    """Check Cloudflare Worker and D1 health without exposing credentials."""
    return remote_health()


@mcp.tool()
def database_overview() -> dict:
    """Return the Cloudflare procurement index health and synchronization status."""
    return remote_health()


@mcp.custom_route("/", methods=["GET"])
async def landing_page(request: Request) -> RedirectResponse:
    """Send browser visitors to the Cloudflare-hosted BidLens application."""
    return RedirectResponse(worker_origin() + "/", status_code=307)


@mcp.custom_route("/health", methods=["GET"])
async def health_endpoint(request: Request) -> JSONResponse:
    """Return local MCP adapter health."""
    return JSONResponse(
        {
            "status": "ok",
            "service": "bidlens-cloudflare-mcp-adapter",
            "runtime": "Cloudflare Workers",
            "database": "Cloudflare D1",
        },
        headers={"Cache-Control": "no-store"},
    )


if __name__ == "__main__":
    mcp.run(transport="streamable-http")
