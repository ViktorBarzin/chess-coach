"""The worker process: ENGINE_PROCESSES job threads, each with its own Stockfish and connection,
and one keeper thread that beats for every running job and sweeps stale ones."""

from __future__ import annotations

import logging
import threading
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path

import chess.engine
import psycopg

from . import queue
from .analyse import (
    analyse_combination,
    analyse_game,
    analyse_moves,
    analyse_position,
    engine_version,
    fen_before,
    open_engine,
)
from .db import Conn, connect
from .queue import Job

log = logging.getLogger("chess_coach_engine.worker")

HEARTBEAT_S = 15.0
SWEEP_S = 30.0
POLL_S = 2.0


def run_one(
    conn: Conn,
    engine: chess.engine.SimpleEngine,
    sql: str,
    on_claim: Callable[[Job], None] = lambda job: None,
) -> Job | None:
    """Claim one job, analyse it and write its results; None when the queue is empty.
    An error gives the job back at once, as the sweep would."""
    # Before the claim: a broken setting stops the worker without costing a job an attempt.
    budgets = queue.budgets(conn)
    job = queue.claim(conn, sql)
    if job is None:
        return None
    on_claim(job)
    try:
        if job.kind == "game":
            nodes = budgets.game_nodes(job)
            evals = analyse_game(engine, queue.game_moves(conn, job.target), nodes)
            queue.complete_game(conn, job, evals, nodes, engine_version(engine))
        elif job.kind == "moves":
            game_id, ply = queue.parse_moves_target(job.target)
            fen = fen_before(queue.game_moves(conn, game_id), ply)
            queue.complete_moves(
                conn, job, analyse_moves(engine, fen, budgets.move_nodes), budgets.move_nodes
            )
        elif job.kind == "combination":
            game_id, ply = queue.parse_moves_target(job.target)
            fen = fen_before(queue.game_moves(conn, game_id), ply)
            combo = analyse_combination(
                engine,
                fen,
                queue.mistake_move_evals(conn, game_id, ply),
                budgets.nodes,
                budgets.move_nodes,
            )
            queue.complete_combination(
                conn, job, combo, budgets.nodes, budgets.move_nodes, engine_version(engine)
            )
        elif job.kind == "position":
            fen = queue.position_fen(job.target)
            queue.complete_position(
                conn, job, analyse_position(engine, fen, budgets.nodes), budgets.nodes
            )
        else:
            queue.fail(conn, job, f"kind {job.kind} is not handled by this worker")
            return job
    except queue.LostJob:
        log.warning(
            "engine job was given back before it finished; results dropped",
            extra={"engine_job.id": job.id},
        )
        return job
    except chess.engine.EngineError:
        queue.give_back(conn, job, "Stockfish stopped")
        raise
    except Exception as e:
        log.exception("engine job raised", extra={"engine_job.id": job.id})
        queue.give_back(conn, job, f"{type(e).__name__}: {e}")
        return job
    log.info(
        "engine job done",
        extra={
            "engine_job.id": job.id,
            "engine_job.kind": job.kind,
            "engine_job.target": job.target,
        },
    )
    return job


@dataclass
class Worker:
    database_url: str
    password_file: Path | None
    processes: int
    sql: str
    stop: threading.Event = field(default_factory=threading.Event)
    _running: set[str] = field(default_factory=set)
    _lock: threading.Lock = field(default_factory=threading.Lock)

    def connect(self) -> Conn:
        return connect(self.database_url, self.password_file)

    def start(self) -> list[threading.Thread]:
        threads = [threading.Thread(target=self._keeper, name="keeper", daemon=True)]
        threads += [
            threading.Thread(target=self._jobs, name=f"engine-{i}", daemon=True)
            for i in range(self.processes)
        ]
        for t in threads:
            t.start()
        return threads

    def hand_back(self) -> int:
        """Stop claiming and give every running job back to the queue, on a new connection.
        The lock stays held, so a job claimed during the hand-back is not tracked and is left
        for the sweep; the caller exits right after."""
        self.stop.set()
        self._lock.acquire()
        running = list(self._running)
        if not running:
            return 0
        with self.connect() as conn:
            return queue.hand_back(conn, running)

    def _forever(self, name: str, body: Callable[[], None]) -> None:
        """Run body until stop is set; after an error, wait and start it again with a new
        connection and engine."""
        delay = 1.0
        while not self.stop.is_set():
            try:
                body()
                delay = 1.0
                continue
            except psycopg.OperationalError:
                # WARNING, not ERROR: a database outage restarts every thread once per backoff
                # step, and only ERROR reaches GlitchTip. Jobs it holds up still give up with an
                # ERROR line (queue.gives-up).
                log.warning(
                    f"{name} lost the database; restarting",
                    exc_info=True,
                    extra={"retry_in_s": delay},
                )
            except Exception:
                log.exception(f"{name} stopped; restarting", extra={"retry_in_s": delay})
            self.stop.wait(delay)
            delay = min(delay * 2, 60.0)

    def _jobs(self) -> None:
        def body() -> None:
            with self.connect() as conn, open_engine() as engine:
                while not self.stop.is_set():
                    claimed: list[Job] = []
                    try:
                        job = run_one(conn, engine, self.sql, on_claim=self._track(claimed))
                    finally:
                        with self._lock:
                            self._running.difference_update(j.id for j in claimed)
                    if job is None:
                        self.stop.wait(POLL_S)

        self._forever(threading.current_thread().name, body)

    def _track(self, claimed: list[Job]) -> Callable[[Job], None]:
        """Beat for a job from its claim until run_one returns or raises."""

        def on_claim(job: Job) -> None:
            claimed.append(job)
            with self._lock:
                self._running.add(job.id)

        return on_claim

    def _keeper(self) -> None:
        def body() -> None:
            with self.connect() as conn:
                since_sweep = SWEEP_S
                while not self.stop.is_set():
                    with self._lock:
                        running = list(self._running)
                    queue.beat(conn, running)
                    if since_sweep >= SWEEP_S:
                        queue.sweep(conn)
                        since_sweep = 0.0
                    self.stop.wait(HEARTBEAT_S)
                    since_sweep += HEARTBEAT_S

        self._forever("keeper", body)
