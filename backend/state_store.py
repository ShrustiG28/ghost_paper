import json
import sqlite3
from contextlib import closing
from pathlib import Path
from typing import Any


class ApplicationStateStore:
    def __init__(self, path: Path):
        self.path = path
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with closing(sqlite3.connect(self.path)) as connection:
            connection.execute(
                """CREATE TABLE IF NOT EXISTS application_state (
                    state_id INTEGER PRIMARY KEY CHECK (state_id = 1),
                    payload TEXT NOT NULL
                )"""
            )
            connection.commit()

    def load(self) -> dict[str, Any] | None:
        with closing(sqlite3.connect(self.path)) as connection:
            row = connection.execute(
                "SELECT payload FROM application_state WHERE state_id = 1"
            ).fetchone()
        return json.loads(row[0]) if row else None

    def save(self, state: dict[str, Any]) -> None:
        payload = json.dumps(state, separators=(",", ":"), sort_keys=True)
        with closing(sqlite3.connect(self.path)) as connection:
            try:
                connection.execute("BEGIN IMMEDIATE")
                connection.execute(
                    """INSERT INTO application_state (state_id, payload)
                       VALUES (1, ?)
                       ON CONFLICT(state_id) DO UPDATE SET payload = excluded.payload""",
                    (payload,),
                )
                connection.commit()
            except sqlite3.DatabaseError:
                connection.rollback()
                raise
