import json
import unittest
from unittest.mock import patch

from app import remote


class Response:
    def __init__(self, payload):
        self.payload = payload
    def __enter__(self):
        return self
    def __exit__(self, *args):
        return False
    def read(self):
        return json.dumps(self.payload).encode()


class RemoteApiTests(unittest.TestCase):
    @patch("app.remote.urlopen")
    def test_health_reads_persistent_api(self, mocked):
        mocked.return_value = Response({"status":"ok","opportunities":455})
        result = remote.remote_health()
        self.assertEqual(result["opportunities"], 455)
        self.assertIn("action=health", mocked.call_args.args[0].full_url)

    @patch("app.remote.urlopen")
    def test_search_encodes_query_and_limits_results(self, mocked):
        mocked.return_value = Response({"status":"ok","count":1,"opportunities":[{"title":"Road works"}]})
        result = remote.remote_search("road & bridge", "DE", 500, "TED", 60)
        self.assertEqual(result["count"], 1)
        request = mocked.call_args.args[0]
        self.assertIn("road+%26+bridge", request.full_url)
        self.assertIn("limit=100", request.full_url)
        self.assertIn("source=TED", request.full_url)
        self.assertIn("offset=60", request.full_url)


if __name__ == "__main__":
    unittest.main()
