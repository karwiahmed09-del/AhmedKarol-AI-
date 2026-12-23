import unittest

from app.server import mcp


class ServerTests(unittest.TestCase):
    def test_public_routes_are_registered(self):
        routes = getattr(mcp, "_custom_starlette_routes", [])
        paths = {route.path for route in routes}
        self.assertIn("/", paths)
        self.assertIn("/health", paths)

    def test_procurement_tools_are_registered(self):
        tools = mcp._tool_manager.list_tools()
        names = {tool.name for tool in tools}
        self.assertIn("sync_ted_opportunities", names)
        self.assertIn("sync_world_bank_opportunities", names)
        self.assertIn("database_health", names)


if __name__ == "__main__":
    unittest.main()
