"""Postgres connections. DATABASE_URL carries no password on the infra path; the password is read
from DATABASE_PASSWORD_FILE on every new connection, because it rotates weekly."""

from __future__ import annotations

from pathlib import Path

import psycopg
from psycopg.conninfo import make_conninfo
from psycopg.rows import TupleRow

Conn = psycopg.Connection[TupleRow]


def connect(url: str, password_file: Path | None) -> Conn:
    if password_file is not None:
        url = make_conninfo(url, password=password_file.read_text().strip())
    return psycopg.connect(
        url, autocommit=True, application_name="chess-coach-engine", connect_timeout=10
    )
