import unittest
from unittest.mock import patch
from app.db import match_opportunities_for_company

class MatchTests(unittest.TestCase):
    @patch("app.db.connect")
    def test_profile_match_scores_matching_terms(self, mock_connect):
        class Cursor:
            def __init__(self, row=None, rows=None): self.row, self.rows = row, rows or []
            def fetchone(self): return self.row
            def fetchall(self): return self.rows
        class Conn:
            def __enter__(self): return self
            def __exit__(self, *args): return False
            def execute(self, sql, args=()):
                if "FROM company_profiles" in sql:
                    return Cursor({"id": 7, "sectors": "construction", "regions": "France", "keywords": "road"})
                return Cursor(rows=[{"id": 1, "title": "Road construction contract", "buyer": "City",
                    "category": "works", "region": "France", "summary": "", "deadline": "2027-01-01"}])
        mock_connect.return_value = Conn()
        result = match_opportunities_for_company(7)
        self.assertEqual(result[0]["match_score"], 100)
        self.assertEqual(set(result[0]["matched_terms"]), {"construction", "france", "road"})

if __name__ == "__main__":
    unittest.main()
