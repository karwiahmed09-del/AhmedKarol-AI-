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
