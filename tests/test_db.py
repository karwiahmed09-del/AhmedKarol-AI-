import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from app import db


class DatabaseTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.path = Path(self.temp.name) / "test.sqlite3"
        self.db_path_patch = patch.object(db, "DB_PATH", self.path)
        self.pg_patch = patch.object(db, "DATABASE_URL", "")
        self.db_path_patch.start()
        self.pg_patch.start()
        db.connect().close()

    def tearDown(self):
        self.db_path_patch.stop()
        self.pg_patch.stop()
        self.temp.cleanup()

    def test_opportunity_upsert_is_idempotent(self):
        item = {"source":"TED","source_id":"123-2026","title":"Road works",
                "url":"https://ted.europa.eu/en/notice/123-2026","region":"DE",
                "status":"open"}
        first = db.save_opportunity(item)
        second = db.save_opportunity({**item, "title":"Road works updated"})
        self.assertEqual(first["id"], second["id"])
        self.assertEqual(db.database_stats()["opportunities"], 1)
        self.assertEqual(db.list_opportunities("updated")[0]["title"], "Road works updated")

    def test_company_matching_ranks_relevant_opportunity(self):
        profile_id = db.save_company_profile("Acme", "construction", "Germany", "road")
        db.save_opportunity({"source":"TED","source_id":"1","title":"Road construction",
                             "url":"https://example.com/1","region":"Germany","status":"open"})
        db.save_opportunity({"source":"TED","source_id":"2","title":"Catering services",
                             "url":"https://example.com/2","region":"France","status":"open"})
        ranked = db.match_opportunities_for_company(profile_id)
        self.assertEqual(ranked[0]["source_id"], "1")
        self.assertGreater(ranked[0]["match_score"], ranked[1]["match_score"])

    def test_content_queue_roundtrip(self):
        item_id = db.enqueue("Tender explainer", "long", "Explain public procurement")
        self.assertEqual(db.list_queue()[0]["id"], item_id)
        self.assertEqual(db.database_stats()["queued_content"], 1)


if __name__ == "__main__":
    unittest.main()
