import json
import unittest
from unittest.mock import patch

from app.sources import world_bank


class FakeResponse:
    def __init__(self, payload):
        self.payload = payload
    def __enter__(self):
        return self
    def __exit__(self, *args):
        return False
    def read(self):
        return json.dumps(self.payload).encode()


class WorldBankTests(unittest.TestCase):
    @patch("app.sources.world_bank.urlopen")
    def test_search_normalizes_notice_and_attribution_fields(self, mocked):
        mocked.return_value = FakeResponse({
            "total":"1",
            "procnotices":[{
                "id":"OP00467118",
                "notice_type":"Request for Expression of Interest",
                "noticedate":"08-Sep-2026",
                "submission_deadline_date":"2026-10-01T00:00:00Z",
                "bid_description":"Consulting services for water project",
                "project_ctry_name":"Kenya",
                "borrower":"Ministry of Water",
                "notice_status":"Published"
            }]
        })
        result = world_bank.search_world_bank_notices(rows=10)
        self.assertEqual(result["fetched"],1)
        item = result["opportunities"][0]
        self.assertEqual(item["source_id"],"OP00467118")
        self.assertEqual(item["region"],"Kenya")
        self.assertEqual(item["status"],"open")
        self.assertIn("OP00467118",item["url"])
        self.assertEqual(item["estimated_value"],"")

    @patch("app.sources.world_bank.urlopen")
    def test_supports_list_or_object_envelope(self, mocked):
        mocked.return_value = FakeResponse({"total":"0","procnotices":[]})
        self.assertEqual(world_bank.search_world_bank_notices()["fetched"],0)


if __name__ == "__main__":
    unittest.main()
