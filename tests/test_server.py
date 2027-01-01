import unittest
from unittest.mock import patch

from app.server import mcp, worker_origin


class ServerTests(unittest.TestCase):
    def test_public_routes_are_registered(self):
        routes = getattr(mcp, "_custom_starlette_routes", [])
        paths = {route.path for route in routes}
        self.assertIn("/", paths)
        self.assertIn("/health", paths)
        self.assertNotIn("/api/bid-analysis/analyze", paths)
        self.assertNotIn("/api/bid-analysis/compare", paths)

    def test_procurement_tools_are_registered(self):
        tools = mcp._tool_manager.list_tools()
        names = {tool.name for tool in tools}
        self.assertIn("search_opportunities", names)
        self.assertIn("database_health", names)
        self.assertIn("database_overview", names)
        self.assertIn("list_supported_sources", names)
        self.assertEqual(len(mcp._tool_manager.get_tool("list_supported_sources").fn()), 10)

    @patch.dict("os.environ", {"BIDLENS_CLOUDFLARE_API_URL": "http://unsafe.example"})
    def test_worker_origin_rejects_non_https_urls(self):
        with self.assertRaisesRegex(RuntimeError, "HTTPS Worker origin"):
            worker_origin()

    def test_public_mcp_does_not_expose_privileged_writes(self):
        names = {tool.name for tool in mcp._tool_manager.list_tools()}
        forbidden = {
            "sync_ted_opportunities",
            "sync_world_bank_opportunities",
            "sync_global_opportunities",
            "add_opportunity",
            "create_company_profile",
            "enqueue_content",
        }
        self.assertTrue(forbidden.isdisjoint(names))


if __name__ == "__main__":
    unittest.main()
