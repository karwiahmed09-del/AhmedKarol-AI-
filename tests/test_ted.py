import json
import unittest
from unittest.mock import patch

from app.sources import ted


class FakeResponse:
    def __init__(self, payload):
        self.payload = payload
    def __enter__(self):
        return self
    def __exit__(self, *args):
        return False
    def read(self):
        return json.dumps(self.payload).encode()


class TedTests(unittest.TestCase):
    @patch("app.sources.ted.urlopen")
    def test_search_normalizes_notice(self, mocked):
        mocked.return_value = FakeResponse({
            "totalNoticeCount": 1,
            "notices": [{
                "publication-number": ["12345-2026"],
                "notice-title": {"eng":"Road resurfacing"},
                "buyer-name": {"eng":"City Council"},
                "buyer-country": ["DE"],
                "publication-date": ["2026-12-20"],
                "classification-cpv": ["45233140"],
                "deadline-receipt-tender-date-lot": ["2027-01-20"]
            }]
        })
        result = ted.search_ted(limit=10)
        self.assertEqual(result["fetched"], 1)
        notice = result["opportunities"][0]
        self.assertEqual(notice["source_id"], "12345-2026")
        self.assertEqual(notice["region"], "DE")
        self.assertIn("12345-2026", notice["url"])

    @patch("app.sources.ted.urlopen")
    def test_timed_out_search_fails_without_partial_import(self, mocked):
        mocked.return_value = FakeResponse({"timedOut": True, "notices":[]})
        with self.assertRaises(RuntimeError):
            ted.search_ted()


if __name__ == "__main__":
    unittest.main()
