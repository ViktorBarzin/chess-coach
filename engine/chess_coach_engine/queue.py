"""The engine_job table: claim, heartbeat, sweep and complete. Semantics: contract/README.md."""

from __future__ import annotations

import logging
import os
import threading
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Literal

from psycopg import RawCursor
from psycopg.rows import dict_row

from .analyse import Combination, MoveEval, PositionEval
from .db import Conn

log = logging.getLogger("chess_coach_engine.queue")

STALE_AFTER = "2 minutes"
MAX_ATTEMPTS = 2
REPO_CONTRACT_SQL = Path(__file__).resolve().parents[2] / "contract" / "sql"


@dataclass(frozen=True)
class Job:
    id: str
    kind: str
    target: str
    player_id: str | None
    priority: int
    attempts: int  # claims so far: with status = 'running', the fence results are written under
    handbacks: int  # claims a stopping worker handed back, which do not count toward giving up

    @property
    def tries(self) -> int:
        return self.attempts - self.handbacks


# queue.new-games-first: a new Game of an active Player; its `game` job gets the new-Game budget.
NEW_GAME_PRIORITY = 0

GameBudget = Literal["deep", "fast"]


@dataclass(frozen=True)
class Budgets:
    nodes: int  # the fast budget: Backfill and other Games, Repertoire positions
    move_nodes: int  # per legal move of a Mistake position
    deep_nodes: int  # the new-Game budget (analysis.new-game-search)
    deep_threads: int  # search threads of the new-Game budget (docs/adr/0005)

    def game_budget(self, job: Job) -> GameBudget:
        """Which budget a `game` job gets, from the priority the claim ordered it by, so the
        new-Game rule lives only where the job is queued (docs/adr/0003, 0005). analysis.budget
        stores it; 005 report.quick-note reads it."""
        return "deep" if job.priority == NEW_GAME_PRIORITY else "fast"

    def game_nodes(self, job: Job) -> int:
        return self.deep_nodes if self.game_budget(job) == "deep" else self.nodes


@dataclass(frozen=True)
class Swept:
    job: Job
    status: str  # 'queued' or 'failed'


class LostJob(Exception):
    """The job stopped being ours (the sweep gave it back) before its results were written."""


def claim_sql(directory: str | None = None) -> str:
    """contract/sql/claim.sql, from CONTRACT_SQL_DIR (the image sets /app/contract/sql)."""
    base = Path(directory or os.environ.get("CONTRACT_SQL_DIR") or REPO_CONTRACT_SQL)
    return (base / "claim.sql").read_text()


def next_class(conn: Conn) -> int | None:
    """The lowest priority that has queued work. New Games run one at a time: while a
    priority-0 job runs, class 0 is skipped and the other processes take the Backfill, so one
    deep search holds engine.deep_threads (docs/adr/0005, 005 report.eta's serial estimate)."""
    row = conn.execute(
        """SELECT min(priority) FROM engine_job
           WHERE status = 'queued' AND (priority <> %(new)s OR NOT EXISTS (
               SELECT 1 FROM engine_job WHERE status = 'running' AND priority = %(new)s))""",
        {"new": NEW_GAME_PRIORITY},
    ).fetchone()
    return None if row is None or row[0] is None else int(row[0])


# Claims of this process's job threads run one at a time, so a thread's next_class sees the
# priority-0 job another thread just claimed (each claim commits before the lock is released).
_claim_lock = threading.Lock()


def claim(conn: Conn, sql: str) -> Job | None:
    """Claim the next job of the lowest priority class with queued work, or None."""
    with _claim_lock:
        return _claim(conn, sql)


def _claim(conn: Conn, sql: str) -> Job | None:
    while (cls := next_class(conn)) is not None:
        with RawCursor(conn, row_factory=dict_row) as cur:
            cur.execute(sql, (cls,))
            row = cur.fetchone()
        if row is not None:
            return _job(row)
        # Every queued job of that class was being claimed by another worker: look again.
        if next_class(conn) == cls:
            return None
    return None


BUDGET_KEYS = ("engine.nodes", "engine.move_nodes", "engine.deep_nodes", "engine.deep_threads")


def budgets(conn: Conn) -> Budgets:
    """The engine.* budgets from app_setting, read before each claim. The defaults are seeded by
    drizzle/0001_seed_app_settings.sql, 0008_seed_deep_nodes_setting.sql and 0011_game_reports.sql;
    a missing row is a
    broken deployment, so this raises rather than falling back, as
    src/server/app-settings.server.ts does."""
    rows = dict(
        conn.execute(
            "SELECT key, value FROM app_setting WHERE key = ANY(%s)", (list(BUDGET_KEYS),)
        ).fetchall()
    )
    for key in BUDGET_KEYS:
        if key not in rows:
            raise LookupError(f"app_setting {key} is missing")
    return Budgets(
        int(rows["engine.nodes"]),
        int(rows["engine.move_nodes"]),
        int(rows["engine.deep_nodes"]),
        int(rows["engine.deep_threads"]),
    )


def game_moves(conn: Conn, game_id: str) -> list[str]:
    row = conn.execute("SELECT moves FROM game WHERE id = %s", (game_id,)).fetchone()
    if row is None:
        raise LookupError(f"game {game_id} does not exist")
    return list(row[0])


def beat(conn: Conn, job_ids: list[str]) -> None:
    if job_ids:
        conn.execute(
            "UPDATE engine_job SET heartbeat_at = now() "
            "WHERE id = ANY(%s::uuid[]) AND status = 'running'",
            (job_ids,),
        )


def record_progress(conn: Conn, plies_done: dict[str, int]) -> None:
    """Positions searched so far per Game being analysed, for the minutes-left estimate (005
    report.eta). Only a running analysis is written: a beat that lands after complete_game leaves
    the final count. Migration 0011 keeps this write from moving player_game.seq."""
    with conn.cursor() as cur:
        cur.executemany(
            "UPDATE analysis SET plies_done = %s WHERE game_id = %s AND state = 'running'",
            [(done, game_id) for game_id, done in plies_done.items()],
        )


def sweep(conn: Conn) -> list[Swept]:
    """Running jobs with no beat for 2 minutes go back to queued, or to failed after 2 attempts
    (queue.survives-restart, queue.gives-up)."""
    with conn.transaction(), conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            f"""SELECT {_JOB_COLUMNS} FROM engine_job WHERE status = 'running'
                AND (heartbeat_at IS NULL OR heartbeat_at < now() - interval '{STALE_AFTER}')
                FOR UPDATE SKIP LOCKED"""
        )
        rows = cur.fetchall()
        return [_give_back(conn, _job(row), "no heartbeat for 2 minutes") for row in rows]


def give_back(conn: Conn, job: Job, reason: str) -> Swept | None:
    """What the sweep does to one job, at once: after the analysis raised an error."""
    with conn.transaction():
        row = conn.execute(
            "SELECT 1 FROM engine_job WHERE id = %s AND status = 'running' AND attempts = %s "
            "FOR UPDATE",
            (job.id, job.attempts),
        ).fetchone()
        return _give_back(conn, job, reason) if row else None


def _give_back(conn: Conn, job: Job, reason: str) -> Swept:
    queued_twin = conn.execute(
        "SELECT 1 FROM engine_job WHERE kind = %s AND target = %s AND status = 'queued'",
        (job.kind, job.target),
    ).fetchone()
    if job.tries < MAX_ATTEMPTS and queued_twin is None:
        conn.execute(
            "UPDATE engine_job SET status = 'queued', heartbeat_at = NULL WHERE id = %s", (job.id,)
        )
        _set_analysis_state(conn, job, "queued")
        log.warning("engine job requeued", extra=_fields(job, reason))
        return Swept(job, "queued")
    conn.execute(
        "UPDATE engine_job SET status = 'failed', finished_at = now() WHERE id = %s", (job.id,)
    )
    if queued_twin is None:
        _set_analysis_state(conn, job, "failed")
        log.error("engine job failed twice, giving up", extra=_fields(job, reason))
    else:
        # A queued job for the same target does the work; this one is only a leftover.
        _set_analysis_state(conn, job, "queued")
        log.warning("engine job replaced by a queued one", extra=_fields(job, reason))
    return Swept(job, "failed")


def hand_back(conn: Conn, job_ids: list[str]) -> int:
    """On SIGTERM: the stopping worker's running jobs go back to queued at once, with the claim
    counted as a handback, so a rollout costs no attempt and no 2-minute wait
    (queue.survives-restart). attempts still grows with every claim, so the next claim gets a new
    fence and the stopping worker can no longer write results for this one.
    A job whose (kind, target) is queued again already is a leftover and ends failed, as in the
    sweep. Returns how many jobs were handed back."""
    if not job_ids:
        return 0
    with conn.transaction(), conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            f"""SELECT {_JOB_COLUMNS} FROM engine_job
                WHERE id = ANY(%s::uuid[]) AND status = 'running' FOR UPDATE""",
            (job_ids,),
        )
        jobs = [_job(row) for row in cur.fetchall()]
        for job in jobs:
            queued_twin = conn.execute(
                "SELECT 1 FROM engine_job WHERE kind = %s AND target = %s AND status = 'queued'",
                (job.kind, job.target),
            ).fetchone()
            if queued_twin is None:
                conn.execute(
                    "UPDATE engine_job SET status = 'queued', heartbeat_at = NULL, "
                    "handbacks = handbacks + 1 WHERE id = %s",
                    (job.id,),
                )
            else:
                conn.execute(
                    "UPDATE engine_job SET status = 'failed', finished_at = now() WHERE id = %s",
                    (job.id,),
                )
            _set_analysis_state(conn, job, "queued")
            log.info("engine job handed back", extra=_fields(job, "worker stopping"))
    return len(jobs)


def complete_game(
    conn: Conn,
    job: Job,
    evals: list[PositionEval],
    nodes: int,
    engine_version: str,
    budget: GameBudget,
) -> None:
    """Every position_eval row, the analysis row and the job's status in one transaction."""
    with conn.transaction():
        _finish(conn, job)
        with conn.cursor() as cur:
            cur.executemany(
                """INSERT INTO position_eval (game_id, ply, cp, mate, best, pv)
                   VALUES (%s, %s, %s, %s, %s, %s)
                   ON CONFLICT (game_id, ply) DO UPDATE SET cp = EXCLUDED.cp,
                     mate = EXCLUDED.mate, best = EXCLUDED.best, pv = EXCLUDED.pv""",
                [(job.target, e.ply, e.cp, e.mate, e.best, e.pv) for e in evals],
            )
        conn.execute(
            """INSERT INTO analysis
                 (game_id, state, nodes, engine_version, finished_at, budget, plies_done)
               VALUES (%s, 'done', %s, %s, now(), %s, %s)
               ON CONFLICT (game_id) DO UPDATE SET state = 'done', nodes = EXCLUDED.nodes,
                 engine_version = EXCLUDED.engine_version, finished_at = now(),
                 budget = EXCLUDED.budget, plies_done = EXCLUDED.plies_done""",
            (job.target, nodes, engine_version, budget, len(evals)),
        )
        conn.execute("SELECT pg_notify('engine_done', %s)", (job.id,))


def complete_moves(conn: Conn, job: Job, evals: list[MoveEval], nodes: int) -> None:
    """Every move_eval row of the position and the job's status in one transaction."""
    game_id, ply = parse_moves_target(job.target)
    with conn.transaction():
        _finish(conn, job)
        with conn.cursor() as cur:
            cur.executemany(
                """INSERT INTO move_eval (game_id, ply, uci, cp, mate, nodes)
                   VALUES (%s, %s, %s, %s, %s, %s)
                   ON CONFLICT (game_id, ply, uci) DO UPDATE SET cp = EXCLUDED.cp,
                     mate = EXCLUDED.mate, nodes = EXCLUDED.nodes""",
                [(game_id, ply, e.uci, e.cp, e.mate, nodes) for e in evals],
            )
        conn.execute("SELECT pg_notify('engine_done', %s)", (job.id,))


def complete_position(conn: Conn, job: Job, result: PositionEval, nodes: int) -> None:
    """The repertoire_eval row of the position and the job's status in one transaction."""
    with conn.transaction():
        _finish(conn, job)
        conn.execute(
            """INSERT INTO repertoire_eval (position_key, cp, mate, best, pv, nodes)
               VALUES (%s, %s, %s, %s, %s, %s)
               ON CONFLICT (position_key) DO UPDATE SET cp = EXCLUDED.cp,
                 mate = EXCLUDED.mate, best = EXCLUDED.best, pv = EXCLUDED.pv,
                 nodes = EXCLUDED.nodes""",
            (job.target, result.cp, result.mate, result.best, result.pv, nodes),
        )
        conn.execute("SELECT pg_notify('engine_done', %s)", (job.id,))


def mistake_move_evals(conn: Conn, game_id: str, ply: int) -> list[MoveEval]:
    """The `moves` job's rows of a Mistake position, in UCI order, where a Combination starts."""
    rows = conn.execute(
        "SELECT uci, cp, mate FROM move_eval WHERE game_id = %s AND ply = %s ORDER BY uci",
        (game_id, ply),
    ).fetchall()
    if not rows:
        raise LookupError(f"no move_eval rows for {game_id}:{ply}")
    return [MoveEval(str(r[0]), r[1], r[2]) for r in rows]


def complete_combination(
    conn: Conn,
    job: Job,
    combo: Combination,
    nodes: int,
    move_nodes: int,
    engine_version: str,
) -> None:
    """The combination row, its steps and their move scores, and the job's status in one
    transaction. Rows of an earlier check of the same Mistake are replaced. The Game's player_game
    rows take a new change seq, so the device pulls the Game bundle with its checks again (spec
    004 mirror.combination), as the mistake trigger does for a derive write."""
    game_id, ply = parse_moves_target(job.target)
    with conn.transaction():
        _finish(conn, job)
        conn.execute(
            "DELETE FROM combination_move_eval WHERE game_id = %s AND ply = %s", (game_id, ply)
        )
        conn.execute("DELETE FROM combination_step WHERE game_id = %s AND ply = %s", (game_id, ply))
        conn.execute(
            """INSERT INTO combination (game_id, ply, length, tail_pv, nodes, engine_version)
               VALUES (%s, %s, %s, %s, %s, %s)
               ON CONFLICT (game_id, ply) DO UPDATE SET length = EXCLUDED.length,
                 tail_pv = EXCLUDED.tail_pv, nodes = EXCLUDED.nodes,
                 engine_version = EXCLUDED.engine_version, created_at = now()""",
            (game_id, ply, combo.length, combo.tail_pv, nodes, engine_version),
        )
        with conn.cursor() as cur:
            cur.executemany(
                """INSERT INTO combination_step (game_id, ply, step, reply, fen, line_move)
                   VALUES (%s, %s, %s, %s, %s, %s)""",
                [(game_id, ply, s.step, s.reply, s.fen, s.line_move) for s in combo.steps],
            )
            cur.executemany(
                """INSERT INTO combination_move_eval (game_id, ply, step, uci, cp, mate, nodes)
                   VALUES (%s, %s, %s, %s, %s, %s, %s)""",
                [
                    (game_id, ply, s.step, m.uci, m.cp, m.mate, move_nodes)
                    for s in combo.steps
                    for m in s.moves
                ],
            )
        conn.execute(
            "UPDATE player_game SET seq = nextval('change_seq') WHERE game_id = %s", (game_id,)
        )
        conn.execute("SELECT pg_notify('engine_done', %s)", (job.id,))


def position_fen(target: str) -> str:
    """A `position` target is a position key, a FEN without the move counters."""
    return f"{target} 0 1"


def fail(conn: Conn, job: Job, reason: str) -> None:
    """A job the worker can never do, such as a kind it does not know."""
    conn.execute(
        "UPDATE engine_job SET status = 'failed', finished_at = now() "
        "WHERE id = %s AND status = 'running'",
        (job.id,),
    )
    log.error("engine job cannot be done", extra=_fields(job, reason))


def parse_moves_target(target: str) -> tuple[str, int]:
    """`<game.id>:<ply>`."""
    game_id, _, ply = target.rpartition(":")
    return game_id, int(ply)


def _finish(conn: Conn, job: Job) -> None:
    row = conn.execute(
        """UPDATE engine_job SET status = 'done', finished_at = now()
           WHERE id = %s AND status = 'running' AND attempts = %s RETURNING id""",
        (job.id, job.attempts),
    ).fetchone()
    if row is None:
        raise LostJob(job.id)


def _set_analysis_state(conn: Conn, job: Job, state: str) -> None:
    if job.kind == "game":
        conn.execute("UPDATE analysis SET state = %s WHERE game_id = %s", (state, job.target))


def _fields(job: Job, reason: str) -> dict[str, object]:
    return {
        "engine_job.id": job.id,
        "engine_job.kind": job.kind,
        "engine_job.target": job.target,
        "engine_job.attempts": job.attempts,
        "reason": reason,
    }


_JOB_COLUMNS = "id, kind, target, player_id, priority, attempts, handbacks"


def _job(row: dict[str, Any]) -> Job:
    """A row of engine_job: claim.sql returns every column, the sweep _JOB_COLUMNS."""
    return Job(
        str(row["id"]),
        str(row["kind"]),
        str(row["target"]),
        row["player_id"],
        int(row["priority"]),
        int(row["attempts"]),
        int(row["handbacks"]),
    )
