import os
from mcp.server.fastmcp import FastMCP
from mcp.server.transport_security import TransportSecuritySettings
from app.db import enqueue, list_queue

mcp = FastMCP(
    "AhmedKarol AI",
    transport_security=TransportSecuritySettings(
        enable_dns_rebinding_protection=True,
        allowed_hosts=[
            "ahmedkarol-ai-mcp.onrender.com",
            "ahmedkarol-ai-mcp.onrender.com:*",
        ],
    ),
)

@mcp.tool()
def project_status() -> dict:
    """Show current project stage and integrations still required."""
    return {
        "project": "AhmedKarol AI",
        "stage": "foundation",
        "implemented": ["remote MCP server", "SQLite content queue", "Arabic production brief template"],
        "pending_integrations": [
            "YouTube OAuth and upload",
            "Arabic male text-to-speech provider",
            "licensed stock footage or video generation",
            "FFmpeg rendering worker",
            "YouTube Analytics and comments",
        ],
        "automatic_publication_enabled": False,
    }

@mcp.tool()
def create_content_brief(topic: str, fmt: str = "long", audience: str = "الجمهور العربي") -> dict:
    """Create a production brief for an Arabic faceless long video or Short."""
    if not topic.strip():
        raise ValueError("topic is required")
    if fmt not in ("long", "short"):
        raise ValueError("fmt must be 'long' or 'short'")
    return {
        "channel": "AhmedKarol",
        "topic": topic.strip(),
        "format": fmt,
        "audience": audience,
        "language": "Arabic",
        "visual_style": "مشاهد واقعية دون ظهور إنسان",
        "voice": "تعليق صوتي عربي رجالي احترافي",
        "deliverables": [
            "hook", "script", "scene-by-scene plan", "voiceover text",
            "title", "description", "tags", "thumbnail brief"
        ],
    }

@mcp.tool()
def enqueue_content(title: str, brief: str, fmt: str = "long") -> dict:
    """Add a content item to the production queue; does not publish it."""
    if not title.strip() or not brief.strip():
        raise ValueError("title and brief are required")
    if fmt not in ("long", "short"):
        raise ValueError("fmt must be 'long' or 'short'")
    return {"id": enqueue(title.strip(), fmt, brief.strip()), "status": "queued"}

@mcp.tool()
def list_content_queue(limit: int = 50) -> list:
    """List queued content items."""
    return list_queue(limit)

if __name__ == "__main__":
    mcp.settings.host = "0.0.0.0"
    mcp.settings.port = int(os.getenv("PORT", "10000"))
    mcp.settings.streamable_http_path = "/mcp"
    mcp.run(transport="streamable-http")
