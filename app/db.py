import os
import sqlite3
from pathlib import Path

DATABASE_URL = os.getenv("DATABASE_URL", "").strip()
DB_PATH = Path(os.getenv("DATABASE_PATH", "./data/ahmedkarol.db"))

def connect():
    if DATABASE_URL:
        import psycopg
        from psycopg.rows import dict_row
        conn = psycopg.connect(DATABASE_URL, row_factory=dict_row)
        class ConnectionAdapter:
            def __init__(self, raw):
                self.raw = raw
            def __enter__(self):
                self.raw.__enter__()
                return self
            def __exit__(self, *args):
                return self.raw.__exit__(*args)
            def execute(self, sql, params=()):
                return self.raw.execute(sql.replace("?", "%s"), params)
        return ConnectionAdapter(conn)
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("""
        CREATE TABLE IF NOT EXISTS content_queue (
            id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL,
            format TEXT NOT NULL CHECK(format IN ('long', 'short')),
            brief TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'queued',
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)
    """)
    conn.execute("""
        CREATE TABLE IF NOT EXISTS opportunities (
            id INTEGER PRIMARY KEY AUTOINCREMENT, source TEXT NOT NULL,
            source_id TEXT NOT NULL, title TEXT NOT NULL, buyer TEXT,
            category TEXT, region TEXT, published_at TEXT, deadline TEXT,
            estimated_value TEXT, url TEXT NOT NULL, summary TEXT,
            status TEXT NOT NULL DEFAULT 'open',
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            UNIQUE(source, source_id))
    """)
    conn.execute("""
        CREATE TABLE IF NOT EXISTS company_profiles (
            id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL,
            sectors TEXT NOT NULL, regions TEXT NOT NULL DEFAULT '',
            keywords TEXT NOT NULL DEFAULT '', email TEXT,
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)
    """)
    conn.commit()
    return conn

def _postgres():
    return bool(DATABASE_URL)

def enqueue(title: str, fmt: str, brief: str) -> int:
    with connect() as conn:
        if _postgres():
            row = conn.execute("INSERT INTO content_queue(title, format, brief) VALUES (?, ?, ?) RETURNING id", (title, fmt, brief)).fetchone()
            return int(row["id"])
        cur = conn.execute("INSERT INTO content_queue(title, format, brief) VALUES (?, ?, ?)", (title, fmt, brief))
        return int(cur.lastrowid)

def list_queue(limit: int = 50):
    with connect() as conn:
        rows = conn.execute("SELECT id, title, format, brief, status, created_at FROM content_queue ORDER BY id DESC LIMIT ?", (max(1, min(limit, 200)),)).fetchall()
        return [dict(row) for row in rows]

def save_opportunity(item: dict) -> dict:
    required = ["source", "source_id", "title", "url"]
    if any(not str(item.get(k, "")).strip() for k in required):
        raise ValueError("source, source_id, title and url are required")
    with connect() as conn:
        conn.execute("""
            INSERT INTO opportunities
            (source, source_id, title, buyer, category, region, published_at, deadline,
             estimated_value, url, summary, status)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(source, source_id) DO UPDATE SET
              title=excluded.title, buyer=excluded.buyer, category=excluded.category,
              region=excluded.region, published_at=excluded.published_at,
              deadline=excluded.deadline, estimated_value=excluded.estimated_value,
              url=excluded.url, summary=excluded.summary, status=excluded.status
        """, tuple(item.get(k) for k in ["source","source_id","title","buyer","category","region","published_at","deadline","estimated_value","url","summary","status"]))
        row = conn.execute("SELECT * FROM opportunities WHERE source=? AND source_id=?", (item["source"], item["source_id"])).fetchone()
        return dict(row)

def list_opportunities(query: str = "", region: str = "", limit: int = 50):
    sql = "SELECT * FROM opportunities WHERE status='open'"
    args = []
    if query:
        sql += " AND (title LIKE ? OR buyer LIKE ? OR category LIKE ? OR summary LIKE ?)"
        args += [f"%{query}%"] * 4
    if region:
        sql += " AND region LIKE ?"
        args.append(f"%{region}%")
    sql += " ORDER BY COALESCE(deadline, '9999-12-31') ASC, id DESC LIMIT ?"
    args.append(max(1, min(limit, 100)))
    with connect() as conn:
        return [dict(r) for r in conn.execute(sql, args).fetchall()]

def save_company_profile(name: str, sectors: str, regions: str = "", keywords: str = "", email: str = "") -> int:
    if not name.strip() or not sectors.strip():
        raise ValueError("company name and sectors are required")
    with connect() as conn:
        if _postgres():
            row = conn.execute("INSERT INTO company_profiles(name,sectors,regions,keywords,email) VALUES(?,?,?,?,?) RETURNING id", (name.strip(), sectors.strip(), regions.strip(), keywords.strip(), email.strip() or None)).fetchone()
            return int(row["id"])
        cur = conn.execute("INSERT INTO company_profiles(name,sectors,regions,keywords,email) VALUES(?,?,?,?,?)", (name.strip(), sectors.strip(), regions.strip(), keywords.strip(), email.strip() or None))
        return int(cur.lastrowid)

def list_company_profiles():
    with connect() as conn:
        return [dict(r) for r in conn.execute("SELECT * FROM company_profiles ORDER BY id DESC").fetchall()]

def match_opportunities_for_company(profile_id: int, limit: int = 100):
    with connect() as conn:
        profile = conn.execute("SELECT * FROM company_profiles WHERE id=?", (profile_id,)).fetchone()
        if not profile:
            raise ValueError("Company profile not found")
        rows = conn.execute("SELECT * FROM opportunities WHERE status='open' ORDER BY COALESCE(deadline, '9999-12-31') ASC LIMIT ?", (max(1, min(int(limit), 500)),)).fetchall()
    terms = []
    for field in ("sectors", "regions", "keywords"):
        terms.extend(part.strip().casefold() for part in (profile[field] or "").replace(";", ",").split(",") if part.strip())
    ranked = []
    for row in rows:
        item = dict(row)
        haystack = " ".join(str(item.get(k) or "") for k in ("title", "buyer", "category", "region", "summary")).casefold()
        matched = sorted({term for term in terms if term in haystack})
        item["match_score"] = round(100 * len(matched) / max(1, len(set(terms)))) if terms else 0
        item["matched_terms"] = matched
        ranked.append(item)
    return sorted(ranked, key=lambda x: (-x["match_score"], x.get("deadline") or "9999"))

def database_stats() -> dict:
    with connect() as conn:
        opportunities = conn.execute("SELECT COUNT(*) AS n FROM opportunities").fetchone()["n"] if _postgres() else conn.execute("SELECT COUNT(*) FROM opportunities").fetchone()[0]
        profiles = conn.execute("SELECT COUNT(*) AS n FROM company_profiles").fetchone()["n"] if _postgres() else conn.execute("SELECT COUNT(*) FROM company_profiles").fetchone()[0]
        queued = conn.execute("SELECT COUNT(*) AS n FROM content_queue WHERE status='queued'").fetchone()["n"] if _postgres() else conn.execute("SELECT COUNT(*) FROM content_queue WHERE status='queued'").fetchone()[0]
    return {"opportunities": opportunities, "company_profiles": profiles, "queued_content": queued}
