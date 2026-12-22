import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from app import db
from app.sources import ted


class TEDConnectorTests(unittest.TestCase):
    @patch("app.sources.ted.urlopen")
    def test_search_maps_notice_fields(self, mocked_urlopen):
        payload = {
            "totalNoticeCount": 1,
            "notices": [{
                "publication-number": "123456-2026",
                "publication-date": "2026-12-20",
                "notice-title": {"eng": "Road maintenance"},
                "buyer-name": ["City Council"],
                "buyer-country": "TN",
                "classification-cpv": ["45000000"],
                "deadline-receipt-tender-date-lot": ["2027-01-15"],
                "estimated-value-proc": "100000",
                "estimated-value-cur-proc": "EUR"
            }]
        }

        class Response:
            def __enter__(self):
                return self
            def __exit__(self, *args):
                return False
            def read(self):
                return json.dumps(payload).encode("utf-8")

        mocked_urlopen.return_value = Response()
        result = ted.search_ted(limit=1)

        self.assertEqual(result["fetched"], 1)
        item = result["opportunities"][0]
        self.assertEqual(item["source_id"], "123456-2026")
        self.assertEqual(item["title"], "Road maintenance")
        self.assertEqual(item["region"], "TN")
        self.assertEqual(item["estimated_value"], "100000 EUR")

    @patch("app.sources.ted.urlopen")
    def test_skips_notice_without_publication_number(self, mocked_urlopen):
        class Response:
            def __enter__(self):
                return self
            def __exit__(self, *args):
                return False
            def read(self):
                return b'{"notices":[{"notice-title":"Missing identifier"}]}'

        mocked_urlopen.return_value = Response()
        result = ted.search_ted(limit=1)
        self.assertEqual(result["fetched"], 0)


class OpportunityStorageTests(unittest.TestCase):
    def test_upsert_deduplicates_by_source_and_source_id(self):
        with tempfile.TemporaryDirectory() as tmp:
            with patch.object(db, "DB_PATH", Path(tmp) / "test.sqlite"):
                item = {
                    "source": "TED", "source_id": "123456-2026",
                    "title": "Original title", "url": "https://ted.europa.eu/en/notice/123456-2026",
                    "buyer": "Buyer", "status": "open"
                }
                db.save_opportunity(item)
                item["title"] = "Updated title"
                db.save_opportunity(item)
                rows = db.list_opportunities()
                self.assertEqual(len(rows), 1)
                self.assertEqual(rows[0]["title"], "Updated title")


if __name__ == "__main__":
    unittest.main()
