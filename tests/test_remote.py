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


    @patch.dict("os.environ", {}, clear=True)
    @patch("app.remote.urlopen")
    def test_haicop_search_uses_deployed_worker_when_no_override_is_set(self, mocked):
        mocked.return_value = Response({
            "data": [{"source": "HAICOP", "source_id": "Tender-105378", "title": "اقتناء معدات"}],
            "pagination": {"total": 1, "limit": 20, "offset": 0, "has_more": False},
        })
        result = remote.remote_search("معدات", "TUN", 20, "HAICOP", 0)
        self.assertEqual(result["count"], 1)
        request = mocked.call_args.args[0]
        self.assertEqual(request.full_url.split("/api/opportunities?", 1)[0],
                         "https://bidlens-ai-cloudflare-dev.bidlens-ai.workers.dev")

    @patch.dict("os.environ", {"BIDLENS_CLOUDFLARE_API_URL": "https://bidlens-preview.example.workers.dev"})
    @patch("app.remote.urlopen")
    def test_haicop_search_uses_cloudflare_worker_and_adapts_response(self, mocked):
        mocked.return_value = Response({
            "data": [{"source": "HAICOP", "source_id": "Tender-105378", "title": "اقتناء معدات"}],
            "pagination": {"total": 100, "limit": 20, "offset": 40, "has_more": True},
        })
        result = remote.remote_search("معدات", "TUN", 20, "HAICOP", 40)
        self.assertEqual(result["status"], "ok")
        self.assertEqual(result["count"], 100)
        self.assertEqual(result["opportunities"][0]["source_id"], "Tender-105378")
        request = mocked.call_args.args[0]
        self.assertIn("/api/opportunities?", request.full_url)
        self.assertIn("source=HAICOP", request.full_url)
        self.assertNotIn("region=TUN", request.full_url)
        self.assertIn("offset=40", request.full_url)

    @patch.dict("os.environ", {"BIDLENS_CLOUDFLARE_API_URL": "http://insecure.example.workers.dev"})
    def test_haicop_search_rejects_non_https_worker_origin(self):
        with self.assertRaisesRegex(RuntimeError, "HTTPS Worker origin"):
            remote.remote_search("معدات", "TUN", 20, "HAICOP", 0)


if __name__ == "__main__":
    unittest.main()
