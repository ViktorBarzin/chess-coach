"""Shared fixtures. Database tests need TEST_DATABASE_URL, a Postgres server the tests may create
databases on; each test gets a fresh database with ../drizzle migrations applied in
_journal.json order. Without it they are skipped. Engine tests run the real Stockfish
(engine/scripts/fetch-stockfish.sh, or STOCKFISH_PATH)."""

from __future__ import annotations

import json
import os
import uuid
from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from pathlib import Path

import chess.engine
import psycopg
import pytest
from psycopg.conninfo import make_conninfo

from chess_coach_engine.analyse import open_engine
from chess_coach_engine.db import Conn
from chess_coach_engine.queue import claim_sql

REPO = Path(__file__).resolve().parents[2]
DRIZZLE = REPO / "drizzle"
FIXTURES = REPO / "contract" / "fixtures"
NODES = 20_000  # the fixture budget (contract/README.md, "Fixtures")


def migrations() -> list[Path]:
    journal = json.loads((DRIZZLE / "meta" / "_journal.json").read_text())
    entries = sorted(journal["entries"], key=lambda e: e["idx"])
    return [DRIZZLE / f"{e['tag']}.sql" for e in entries]


@pytest.fixture
def db_url() -> Iterator[str]:
    server = os.environ.get("TEST_DATABASE_URL")
    if not server:
        pytest.skip("TEST_DATABASE_URL is not set")
    name = f"chess_coach_engine_test_{uuid.uuid4().hex[:10]}"
    with psycopg.connect(server, autocommit=True) as admin:
        admin.execute(f'CREATE DATABASE "{name}"')
    url = make_conninfo(server, dbname=name)
    try:
        with psycopg.connect(url, autocommit=True) as c:
            for migration in migrations():
                for stmt in migration.read_text().split("--> statement-breakpoint"):
                    if stmt.strip():
                        c.execute(stmt.encode())
        yield url
    finally:
        with psycopg.connect(server, autocommit=True) as admin:
            admin.execute(f'DROP DATABASE "{name}" WITH (FORCE)')


@pytest.fixture
def conn(db_url: str) -> Iterator[Conn]:
    c = psycopg.connect(db_url, autocommit=True)
    set_budgets(c, NODES, NODES)
    yield c
    c.close()


@pytest.fixture(scope="session")
def engine() -> Iterator[chess.engine.SimpleEngine]:
    e = open_engine()
    yield e
    e.quit()


@pytest.fixture(scope="session")
def sql() -> str:
    return claim_sql()


def fixture_games() -> list[dict]:
    return [json.loads(p.read_text()) for p in sorted((FIXTURES / "games").glob("*.json"))]


def fixture_game(name: str) -> dict:
    return next(g for g in fixture_games() if g["name"] == name)


def fixture_evals(game_id: str) -> dict:
    return json.loads((FIXTURES / "evals" / f"{game_id}.json").read_text())


def set_budgets(
    conn: Conn,
    nodes: int,
    move_nodes: int,
    deep_nodes: int | None = None,
    deep_threads: int = 1,
) -> None:
    """The fast, `moves` and new-Game budgets; the new-Game budget is `nodes` unless given. The
    new-Game search runs on one thread unless `deep_threads` says otherwise, so a test that
    compares a priority-0 Game with the contract fixtures gets the same evals every run."""
    for key, value in (
        ("engine.nodes", nodes),
        ("engine.move_nodes", move_nodes),
        ("engine.deep_nodes", nodes if deep_nodes is None else deep_nodes),
        ("engine.deep_threads", deep_threads),
    ):
        conn.execute(
            "UPDATE app_setting SET value = to_jsonb(%s::int) WHERE key = %s", (value, key)
        )


def add_player(
    conn: Conn, player_id: str, username: str | None = None, set_aside: str | None = None
) -> None:
    """A Player with an active Linked Account `username`, and optionally a set-aside one."""
    conn.execute("INSERT INTO player (id) VALUES (%s)", (player_id,))
    conn.execute(
        "INSERT INTO linked_account (player_id, username, active) VALUES (%s, %s, true)",
        (player_id, username or player_id),
    )
    if set_aside:
        conn.execute(
            """INSERT INTO linked_account (player_id, username, active, set_aside_at)
               VALUES (%s, %s, false, now())""",
            (player_id, set_aside),
        )


def add_game(
    conn: Conn,
    game_id: str,
    moves: list[str],
    end_days_ago: float = 1,
    white: str = "white",
    black: str = "black",
) -> None:
    """A Game and its queued analysis row."""
    end = datetime.now(UTC) - timedelta(days=end_days_ago)
    conn.execute(
        """INSERT INTO game (id, url, white, black, white_rating, black_rating, time_class,
             time_control, end_time, white_result, black_result, moves, clocks_cs, pgn)
           VALUES (%s, %s, %s, %s, 1500, 1500, 'blitz', '180+2', %s, 'win', 'checkmated', %s,
             NULL, '')""",
        (game_id, f"https://www.chess.com/game/live/{game_id}", white, black, end, moves),
    )
    conn.execute("INSERT INTO analysis (game_id) VALUES (%s)", (game_id,))


def add_job(
    conn: Conn,
    kind: str,
    target: str,
    player_id: str | None,
    priority: int,
    created_s_ago: float = 0,
) -> str:
    row = conn.execute(
        """INSERT INTO engine_job (kind, target, player_id, priority, created_at)
           VALUES (%s, %s, %s, %s, now() - make_interval(secs => %s)) RETURNING id::text""",
        (kind, target, player_id, priority, created_s_ago),
    ).fetchone()
    assert row is not None
    return str(row[0])


def job_row(conn: Conn, job_id: str) -> tuple[str, int]:
    row = conn.execute(
        "SELECT status, attempts FROM engine_job WHERE id = %s", (job_id,)
    ).fetchone()
    assert row is not None
    return str(row[0]), int(row[1])


def analysis_row(conn: Conn, game_id: str) -> tuple[str, int | None, str | None]:
    row = conn.execute(
        "SELECT state, nodes, engine_version FROM analysis WHERE game_id = %s", (game_id,)
    ).fetchone()
    assert row is not None
    return str(row[0]), row[1], row[2]


def analysis_progress(conn: Conn, game_id: str) -> tuple[str, bool, int, str | None]:
    """state, whether started_at is set, plies_done and budget of the Game's analysis row."""
    row = conn.execute(
        "SELECT state, started_at IS NOT NULL, plies_done, budget FROM analysis WHERE game_id = %s",
        (game_id,),
    ).fetchone()
    assert row is not None
    return str(row[0]), bool(row[1]), int(row[2]), row[3]


def add_player_game(conn: Conn, player_id: str, game_id: str, source: str = "new") -> None:
    conn.execute(
        """INSERT INTO player_game (player_id, game_id, username, colour, source)
           VALUES (%s, %s, %s, 'white', %s)""",
        (player_id, game_id, player_id, source),
    )


def player_game_seq(conn: Conn, game_id: str) -> int:
    row = conn.execute("SELECT max(seq) FROM player_game WHERE game_id = %s", (game_id,)).fetchone()
    assert row is not None and row[0] is not None
    return int(row[0])


def position_rows(conn: Conn, game_id: str) -> list[dict]:
    rows = conn.execute(
        "SELECT ply, cp, mate, best, pv FROM position_eval WHERE game_id = %s ORDER BY ply",
        (game_id,),
    ).fetchall()
    return [{"ply": r[0], "cp": r[1], "mate": r[2], "best": r[3], "pv": list(r[4])} for r in rows]
