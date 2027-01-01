import os
from urllib.parse import urlsplit

from mcp.server.fastmcp import FastMCP
from mcp.server.transport_security import TransportSecuritySettings
from starlette.requests import Request
from starlette.responses import JSONResponse, RedirectResponse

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
        "intelligence_agent": "Historical procurement intelligence only",
        "source_of_truth": "GitHub main",
        "deployment_target": "Cloudflare development Worker",
        "production_deployment_enabled_by_this_server": False,
    }


@mcp.tool()
def list_supported_sources() -> list[dict]:
    """List official procurement connectors implemented in the Cloudflare Worker."""
    return [
        {"name": "TED", "coverage": "European Union and participating TED publication jurisdictions", "integration_status": "Cloudflare Worker connector", "url": "https://ted.europa.eu/"},
        {"name": "HAICOP", "coverage": "Tunisia", "integration_status": "Cloudflare Worker connector; source access limitations apply", "url": "https://www.marchespublics.gov.tn/"},
        {"name": "TUNEPS", "coverage": "Tunisia", "integration_status": "Cloudflare Worker connector", "url": "https://www.tuneps.tn/portail/offres"},
        {"name": "World Bank Procurement", "coverage": "World Bank-financed projects across participating countries", "integration_status": "Cloudflare Worker connector", "url": "https://projects.worldbank.org/en/projects-operations/procurement"},
        {"name": "PNCP", "coverage": "Brazil", "integration_status": "Cloudflare Worker connector", "url": "https://pncp.gov.br/"},
        {"name": "BOAMP", "coverage": "France", "integration_status": "Cloudflare Worker connector", "url": "https://www.boamp.fr/"},
        {"name": "CanadaBuys", "coverage": "Canadian federal tender notices", "integration_status": "Cloudflare Worker connector", "url": "https://canadabuys.canada.ca/en/tender-opportunities"},
        {"name": "CanadaBuys Awards", "coverage": "Published Canadian federal award notices", "integration_status": "Cloudflare Worker connector", "url": "https://canadabuys.canada.ca/en/tender-opportunities/award-notice/"},
        {"name": "UK Find a Tender", "coverage": "United Kingdom", "integration_status": "Cloudflare Worker connector", "url": "https://www.find-tender.service.gov.uk/"},
        {"name": "UK Contracts Finder", "coverage": "United Kingdom", "integration_status": "Cloudflare Worker connector", "url": "https://www.contractsfinder.service.gov.uk/"},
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
    """Return Cloudflare health together with the configured official source registry."""
    overview = remote_health()
    overview["supported_sources"] = list_supported_sources()
    return overview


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
