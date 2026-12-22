import os
import sqlite3
from pathlib import Path

DB_PATH = Path(os.getenv("DATABASE_PATH", "./data/ahmedkarol.db"))

def connect():
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("""
        CREATE TABLE IF NOT EXISTS content_queue (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            title TEXT NOT NULL,
            format TEXT NOT NULL CHECK(format IN ('long', 'short')),
            brief TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'queued',
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        )
    """)
    conn.execute("""
        CREATE TABLE IF NOT EXISTS opportunities (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            source TEXT NOT NULL,
            source_id TEXT NOT NULL,
            title TEXT NOT NULL,
            buyer TEXT,
            category TEXT,
            region TEXT,
            published_at TEXT,
            deadline TEXT,
            estimated_value TEXT,
            url TEXT NOT NULL,
            summary TEXT,
            status TEXT NOT NULL DEFAULT 'open',
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            UNIQUE(source, source_id)
        )
    """)
    conn.execute("""
        CREATE TABLE IF NOT EXISTS company_profiles (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            sectors TEXT NOT NULL,
            regions TEXT NOT NULL DEFAULT '',
            keywords TEXT NOT NULL DEFAULT '',
            email TEXT,
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        )
    """)
    conn.commit()
    return conn

def enqueue(title: str, fmt: str, brief: str) -> int:
    with connect() as conn:
        cur = conn.execute(
            "INSERT INTO content_queue(title, format, brief) VALUES (?, ?, ?)",
            (title, fmt, brief),
        )
        return int(cur.lastrowid)

def list_queue(limit: int = 50):
    with connect() as conn:
        rows = conn.execute(
            "SELECT id, title, format, brief, status, created_at FROM content_queue ORDER BY id DESC LIMIT ?",
            (max(1, min(limit, 200)),),
        ).fetchall()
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
        """, tuple(item.get(k) for k in [
            "source","source_id","title","buyer","category","region","published_at",
            "deadline","estimated_value","url","summary","status"
        ]))
        row=conn.execute("SELECT * FROM opportunities WHERE source=? AND source_id=?",
                         (item["source"], item["source_id"])).fetchone()
        return dict(row)

def list_opportunities(query: str = "", region: str = "", limit: int = 50):
    sql="SELECT * FROM opportunities WHERE status='open'"
    args=[]
    if query:
        sql += " AND (title LIKE ? OR buyer LIKE ? OR category LIKE ? OR summary LIKE ?)"
        args += [f"%{query}%"]*4
    if region:
        sql += " AND region LIKE ?"
        args.append(f"%{region}%")
    sql += " ORDER BY COALESCE(deadline, '9999-12-31') ASC, id DESC LIMIT ?"
    args.append(max(1,min(limit,100)))
    with connect() as conn:
        return [dict(r) for r in conn.execute(sql,args).fetchall()]

def save_company_profile(name: str, sectors: str, regions: str = "", keywords: str = "", email: str = "") -> int:
    if not name.strip() or not sectors.strip():
        raise ValueError("company name and sectors are required")
    with connect() as conn:
        cur=conn.execute(
            "INSERT INTO company_profiles(name,sectors,regions,keywords,email) VALUES(?,?,?,?,?)",
            (name.strip(),sectors.strip(),regions.strip(),keywords.strip(),email.strip() or None)
        )
        return int(cur.lastrowid)

def list_company_profiles():
    with connect() as conn:
        return [dict(r) for r in conn.execute("SELECT * FROM company_profiles ORDER BY id DESC").fetchall()]
