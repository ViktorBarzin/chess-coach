"""The engine queue against a real Postgres: claim order, liveness and atomic results
(contract/README.md; spec 001 queue.*, US3.1 to US3.4)."""

from __future__ import annotations

import json
import logging
import os
import signal
import subprocess
import sys
import time
from pathlib import Path

import psycopg
import pytest
from conftest import (
    NODES,
    add_game,
    add_job,
    add_player,
    add_player_game,
    analysis_progress,
    analysis_row,
    fixture_evals,
    fixture_game,
    job_row,
    player_game_seq,
    position_rows,
    set_budgets,
)
from psycopg.conninfo import conninfo_to_dict, make_conninfo

from chess_coach_engine import queue
from chess_coach_engine.db import Conn, connect
from chess_coach_engine.worker import run_one

ENGINE_DIR = Path(__file__).resolve().parents[1]
SHORT = ["e2e4", "e7e5"]


def claim_order(conn: Conn, sql: str) -> list[str]:
    """The order one worker thread takes the jobs in, finishing each before the next claim."""
    out = []
    while (job := queue.claim(conn, sql)) is not None:
        out.append(job.target)
        conn.execute("UPDATE engine_job SET status = 'done' WHERE id = %s", (job.id,))
    return out


def test_001_us3_1_queue_new_games_first_new_game_of_an_active_player_goes_before_backfill(
    conn: Conn, sql: str
) -> None:
    for p in ("backfiller-1", "backfiller-2", "active"):
        add_player(conn, p)
    for i in range(3):
        add_game(conn, f"bf1-{i}", SHORT, end_days_ago=10 + i)
        add_job(conn, "game", f"bf1-{i}", "backfiller-1", 2, created_s_ago=600)
        add_game(conn, f"bf2-{i}", SHORT, end_days_ago=10 + i)
        add_job(conn, "game", f"bf2-{i}", "backfiller-2", 2, created_s_ago=600)
    add_job(conn, "moves", "bf1-0:1", "backfiller-1", 2, created_s_ago=900)
    # Two new Games of the active Player arrive after the Backfills were queued, the second
    # first in end time but later in arrival: oldest arrival first.
    add_game(conn, "new-a", SHORT, end_days_ago=0.2)
    add_game(conn, "new-b", SHORT, end_days_ago=0.1)
    add_job(conn, "game", "new-a", "active", 0, created_s_ago=20)
    add_job(conn, "game", "new-b", "active", 0, created_s_ago=10)
    add_job(conn, "moves", "new-a:1", "active", 1, created_s_ago=5)

    order = claim_order(conn, sql)

    assert order[:3] == ["new-a", "new-b", "new-a:1"]
    assert set(order[3:]) == {f"bf{p}-{i}" for p in (1, 2) for i in range(3)} | {"bf1-0:1"}


def test_001_us3_2_queue_round_robin_one_game_per_player_in_turn_newest_first(
    conn: Conn, sql: str
) -> None:
    # Player b also has a set-aside account: it must not count twice in the turn order.
    add_player(conn, "a")
    add_player(conn, "b", set_aside="b-old")
    add_player(conn, "c")
    for p in ("a", "b", "c"):
        # Queued oldest Game first, as a Backfill walking archives might: order comes from
        # game.end_time, not arrival.
        for days in (30, 20, 10):
            game_id = f"{p}-{days}"
            add_game(conn, game_id, SHORT, end_days_ago=days)
            add_job(conn, "game", game_id, p, 2, created_s_ago=days)

    order = claim_order(conn, sql)

    assert order == [
        "a-10", "b-10", "c-10",
        "a-20", "b-20", "c-20",
        "a-30", "b-30", "c-30",
    ]  # fmt: skip
    turns = conn.execute(
        "SELECT count(*) FROM linked_account WHERE active AND engine_turn_at IS NOT NULL"
    ).fetchone()
    assert turns == (3,)
    assert conn.execute(
        "SELECT engine_turn_at FROM linked_account WHERE username = 'b-old'"
    ).fetchone() == (None,)


def test_001_us3_2_queue_round_robin_a_player_joining_later_gets_the_next_turn(
    conn: Conn, sql: str
) -> None:
    add_player(conn, "a")
    for days in (3, 2, 1):
        add_game(conn, f"a-{days}", SHORT, end_days_ago=days)
        add_job(conn, "game", f"a-{days}", "a", 2)
    assert queue.claim(conn, sql).target == "a-1"  # type: ignore[union-attr]
    add_player(conn, "late")
    add_game(conn, "late-1", SHORT, end_days_ago=5)
    add_job(conn, "game", "late-1", "late", 2)
    assert claim_order(conn, sql) == ["late-1", "a-2", "a-3"]


def test_001_us3_2_queue_round_robin_a_job_with_no_player_waits_for_every_players_turn(
    conn: Conn, sql: str
) -> None:
    """A job whose Player left and whose Game no other Player holds has no turn to wait for: it
    must not go ahead of the Players who are backfilling."""
    add_player(conn, "a")
    for g, player, days in (("orphan", None, 0.5), ("a-1", "a", 1), ("a-2", "a", 2)):
        add_game(conn, g, SHORT, end_days_ago=days)
        add_job(conn, "game", g, player, 2, created_s_ago=10 if player is None else 0)
    add_job(conn, "moves", "orphan:1", None, 2, created_s_ago=10)
    add_job(conn, "moves", "a-1:1", "a", 2)

    assert claim_order(conn, sql) == ["a-1:1", "a-1", "a-2", "orphan:1", "orphan"]


def test_001_us3_4_queue_mistakes_before_next_game_checks_take_the_players_next_turns(
    conn: Conn, sql: str
) -> None:
    """A Backfilling Player's queued Mistake checks go before their next Game, newest Game
    first, each on one of that Player's turns; a new Game and its checks still go first."""
    for p in ("a", "b", "active"):
        add_player(conn, p)
    for g, days in (("a-10", 10), ("a-20", 20), ("a-30", 30), ("a-40", 40)):
        add_game(conn, g, SHORT, end_days_ago=days)
    for g, days in (("b-10", 10), ("b-20", 20)):
        add_game(conn, g, SHORT, end_days_ago=days)
        add_job(conn, "game", g, "b", 2, created_s_ago=600)
    add_job(conn, "game", "a-20", "a", 2, created_s_ago=600)
    add_job(conn, "game", "a-30", "a", 2, created_s_ago=600)
    # a-10 is analysed and found two Mistakes; a-40, analysed long ago, gained a Mistake of
    # a side linked since. Both are checked before a's next Game, newest Game first.
    add_job(conn, "moves", "a-40:1", "a", 2, created_s_ago=60)
    add_job(conn, "moves", "a-10:3", "a", 2, created_s_ago=30)
    add_job(conn, "moves", "a-10:1", "a", 2, created_s_ago=31)
    add_game(conn, "new-1", SHORT, end_days_ago=0.1)
    add_job(conn, "game", "new-1", "active", 0)
    add_job(conn, "moves", "new-1:1", "active", 1)

    assert claim_order(conn, sql) == [
        "new-1", "new-1:1",
        "a-10:1", "b-10",
        "a-10:3", "b-20",
        "a-40:1", "a-20", "a-30",
    ]  # fmt: skip


def test_001_us3_6_queue_combination_backlog_runs_only_when_no_other_job_is_queued_newest_first(
    conn: Conn, sql: str
) -> None:
    """Combination checks of Mistakes stored before the checks existed are class 5: every other
    class goes first, then the checks, newest Game first."""
    add_player(conn, "p")
    for g, days in (("old-30", 30), ("old-10", 10), ("old-20", 20)):
        add_game(conn, g, SHORT, end_days_ago=days)
        add_job(conn, "combination", f"{g}:1", "p", 5, created_s_ago=900)
    add_game(conn, "bf", SHORT, end_days_ago=40)
    add_job(conn, "game", "bf", "p", 2)
    add_job(conn, "moves", "bf:1", "p", 2)
    add_job(conn, "position", "8/8/8/8/8/8/8/K6k w - -", "p", 4)
    add_game(conn, "new", SHORT, end_days_ago=0.1)
    add_job(conn, "game", "new", "p", 0)

    assert claim_order(conn, sql) == [
        "new", "bf:1", "bf", "8/8/8/8/8/8/8/K6k w - -",
        "old-10:1", "old-20:1", "old-30:1",
    ]  # fmt: skip


def test_001_us3_7_queue_combination_after_backfill_a_backfill_mistakes_checks_wait_for_every_game(
    conn: Conn, sql: str
) -> None:
    """A Backfilling Player's analysed Game has a Mistake whose first-move check is done: the
    engine takes the Player's next Game, and the Combination check waits until no Game,
    first-move check or Repertoire position is queued."""
    add_player(conn, "a")
    add_game(conn, "a-10", SHORT, end_days_ago=10)
    add_game(conn, "a-20", SHORT, end_days_ago=20)
    add_game(conn, "a-30", SHORT, end_days_ago=30)
    add_job(conn, "combination", "a-10:1", "a", 5, created_s_ago=600)
    add_job(conn, "game", "a-20", "a", 2, created_s_ago=60)
    add_job(conn, "game", "a-30", "a", 2, created_s_ago=60)
    add_job(conn, "moves", "a-20:3", "a", 2, created_s_ago=30)
    add_job(conn, "position", "8/8/8/8/8/8/8/K6k w - -", "a", 4)

    assert claim_order(conn, sql) == [
        "a-20:3", "a-20", "a-30", "8/8/8/8/8/8/8/K6k w - -", "a-10:1",
    ]  # fmt: skip


def test_001_us3_8_queue_combination_after_backfill_a_new_games_checks_run_before_any_backfill_game(
    conn: Conn, sql: str
) -> None:
    """A new Game's Combination check is class 1, queued once its first-move check is done: it
    runs next, before any Backfill Game or Backfill Mistake check."""
    for p in ("active", "backfiller"):
        add_player(conn, p)
    for i in range(3):
        add_game(conn, f"bf-{i}", SHORT, end_days_ago=10 + i)
        add_job(conn, "game", f"bf-{i}", "backfiller", 2, created_s_ago=600)
    add_job(conn, "moves", "bf-0:1", "backfiller", 2, created_s_ago=600)
    add_game(conn, "new", SHORT, end_days_ago=0.1)
    add_job(conn, "moves", "new:3", "active", 1, created_s_ago=20)
    add_job(conn, "combination", "new:1", "active", 1, created_s_ago=10)

    order = claim_order(conn, sql)

    assert order[:2] == ["new:3", "new:1"]
    assert set(order[2:]) == {"bf-0", "bf-1", "bf-2", "bf-0:1"}


def test_001_us3_9_queue_combination_after_backfill_checks_take_player_turns_newest_game_first(
    conn: Conn, sql: str
) -> None:
    """Two Players whose Backfills are done: their Combination checks alternate, one per Player
    in turn, newest Game first within each Player; the turn is stamped as in class 2."""
    add_player(conn, "a")
    add_player(conn, "b")
    for p in ("a", "b"):
        for days in (30, 10, 20):
            add_game(conn, f"{p}-{days}", SHORT, end_days_ago=days)
            add_job(conn, "combination", f"{p}-{days}:1", p, 5, created_s_ago=days)
    # Two Mistakes of one Game stay together in the Player's newest-first order.
    add_job(conn, "combination", "a-10:3", "a", 5, created_s_ago=1)

    order = claim_order(conn, sql)

    assert order == [
        "a-10:1", "b-10:1",
        "a-10:3", "b-20:1",
        "a-20:1", "b-30:1",
        "a-30:1",
    ]  # fmt: skip
    turns = conn.execute(
        "SELECT count(*) FROM linked_account WHERE active AND engine_turn_at IS NOT NULL"
    ).fetchone()
    assert turns == (2,)


def test_queue_new_games_run_one_at_a_time_other_processes_take_the_backfill(
    conn: Conn, sql: str
) -> None:
    """docs/adr/0005: one deep search holds engine.deep_threads; 005 report.eta counts the
    queued new Games one after another."""
    add_player(conn, "p")
    for g in ("new-1", "new-2", "old"):
        add_game(conn, g, SHORT)
    first = add_job(conn, "game", "new-1", "p", 0, created_s_ago=2)
    add_job(conn, "game", "new-2", "p", 0, created_s_ago=1)
    add_job(conn, "game", "old", "p", 2)

    assert queue.claim(conn, sql).target == "new-1"  # type: ignore[union-attr]
    assert queue.claim(conn, sql).target == "old"  # type: ignore[union-attr]
    assert queue.claim(conn, sql) is None
    conn.execute("UPDATE engine_job SET status = 'done' WHERE id = %s", (first,))
    assert queue.claim(conn, sql).target == "new-2"  # type: ignore[union-attr]


def test_queue_claim_sets_running_attempts_heartbeat_and_analysis_state(
    conn: Conn, sql: str
) -> None:
    add_player(conn, "p")
    add_game(conn, "g", SHORT)
    job_id = add_job(conn, "game", "g", "p", 0)
    job = queue.claim(conn, sql)
    assert job is not None and job.id == job_id and job.attempts == 1
    assert job_row(conn, job_id) == ("running", 1)
    assert conn.execute(
        "SELECT heartbeat_at IS NOT NULL FROM engine_job WHERE id = %s", (job_id,)
    ).fetchone() == (True,)
    assert analysis_row(conn, "g")[0] == "running"
    assert queue.claim(conn, sql) is None


def test_001_us3_3_queue_survives_restart_killed_mid_game_writes_nothing_and_is_reanalysed_in_full(
    conn: Conn, db_url: str, sql: str, tmp_path: Path
) -> None:
    game = fixture_game("opera-game")
    add_player(conn, "p")
    add_game(conn, game["id"], game["moves"])
    job_id = add_job(conn, "game", game["id"], "p", 0)
    set_budgets(conn, 1_000_000, NODES)  # long enough to be stopped part-way

    # The worker as the pod runs it: password from a file, not in DATABASE_URL.
    parts = conninfo_to_dict(db_url)
    password_file = tmp_path / "password"
    password_file.write_text(str(parts.pop("password", "")))
    env = {
        **os.environ,
        "DATABASE_URL": make_conninfo(**parts),
        "DATABASE_PASSWORD_FILE": str(password_file),
        "ENGINE_PROCESSES": "1",
    }
    proc = subprocess.Popen(
        [sys.executable, "-m", "chess_coach_engine"],
        cwd=ENGINE_DIR,
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
    )
    try:
        deadline = time.monotonic() + 90  # Stockfish loads slowly on a busy machine
        while job_row(conn, job_id)[0] != "running":
            if proc.poll() is not None or time.monotonic() > deadline:
                proc.kill()
                pytest.fail(f"the worker never claimed the job:\n{proc.communicate()[0]}")
            time.sleep(0.1)
        time.sleep(1.0)
        proc.send_signal(signal.SIGTERM)
        out, _ = proc.communicate(timeout=15)
    finally:
        proc.kill()
    assert proc.returncode == 0
    lines = [json.loads(line) for line in out.splitlines() if line.strip()]
    stopping = [ln["body"] for ln in lines if ln["body"].startswith("engine worker stopping")]
    assert stopping == ["engine worker stopping; running jobs handed back"]

    # Stopped mid-Game: nothing written, and the job is queued again at once with its claim
    # counted as a handback, so a rollout costs no attempt and no wait for the sweep.
    assert position_rows(conn, game["id"]) == []
    assert job_row(conn, job_id) == ("queued", 1)
    assert conn.execute("SELECT handbacks FROM engine_job WHERE id = %s", (job_id,)).fetchone() == (
        1,
    )
    assert analysis_row(conn, game["id"])[0] == "queued"

    set_budgets(conn, NODES, NODES)
    from chess_coach_engine.analyse import open_engine

    with open_engine() as engine:
        assert run_one(conn, engine, sql) is not None
    assert job_row(conn, job_id) == ("done", 2)
    assert analysis_row(conn, game["id"]) == ("done", NODES, "Stockfish 19")
    assert position_rows(conn, game["id"]) == fixture_evals(game["id"])["positions"]


@pytest.mark.parametrize("key", queue.BUDGET_KEYS)
def test_analysis_budget_config_a_missing_budget_stops_the_worker_before_any_claim(
    conn: Conn, sql: str, engine, key: str
) -> None:
    """The budgets are seeded with the schema; a missing row is a broken deployment, not a cue to
    analyse with a value nobody set."""
    add_player(conn, "p")
    add_game(conn, "g", SHORT)
    job_id = add_job(conn, "game", "g", "p", 0)
    conn.execute("DELETE FROM app_setting WHERE key = %s", (key,))

    with pytest.raises(LookupError, match=key):
        run_one(conn, engine, sql)
    assert job_row(conn, job_id) == ("queued", 0)


def test_queue_survives_restart_hand_back_requeues_running_jobs_and_drops_a_leftover(
    conn: Conn, sql: str
) -> None:
    add_player(conn, "p")
    # Backfill Games: several run at once, where new Games run one at a time.
    for i, g in enumerate(("mine", "twin", "other")):
        add_game(conn, g, SHORT, end_days_ago=i)  # newest first: claimed in this order
        add_job(conn, "game", g, "p", 2)
    mine, twin, other = (queue.claim(conn, sql) for _ in range(3))
    assert mine is not None and twin is not None and other is not None
    add_job(conn, "game", "twin", "p", 2)  # queued again while the first one runs

    assert queue.hand_back(conn, [mine.id, twin.id]) == 2

    assert job_row(conn, mine.id) == ("queued", 1)
    assert job_row(conn, twin.id) == ("failed", 1)
    assert job_row(conn, other.id) == ("running", 1)  # another worker's job is not touched
    assert analysis_row(conn, "mine")[0] == "queued"
    assert analysis_row(conn, "twin")[0] == "queued"
    assert queue.hand_back(conn, [mine.id]) == 0  # no longer running: nothing to do


def test_queue_survives_restart_a_handed_back_claim_can_no_longer_write_and_costs_no_attempt(
    conn: Conn, sql: str, engine
) -> None:
    """The stopping worker may still finish its search after the hand-back: the next claim must
    get a new fence, so only that claim's results are written. Hand-backs do not count toward
    giving up."""
    add_player(conn, "p")
    add_game(conn, "g", SHORT)
    add_job(conn, "game", "g", "p", 0)
    stopping = queue.claim(conn, sql)
    assert stopping is not None
    assert queue.hand_back(conn, [stopping.id]) == 1
    again = queue.claim(conn, sql)
    assert again is not None and again.attempts != stopping.attempts

    from chess_coach_engine.analyse import analyse_game

    evals = analyse_game(engine, SHORT, NODES)
    with pytest.raises(queue.LostJob):
        queue.complete_game(conn, stopping, evals, NODES, "Stockfish 19", "deep")
    assert position_rows(conn, "g") == []

    # Two hand-backs, then one failed try: the job is still queued for its second try.
    assert queue.hand_back(conn, [again.id]) == 1
    third = queue.claim(conn, sql)
    assert third is not None
    assert queue.give_back(conn, third, "boom") == queue.Swept(third, "queued")


def test_queue_survives_restart_sweep_requeues_only_jobs_with_no_beat_for_2_minutes(
    conn: Conn, sql: str
) -> None:
    add_player(conn, "p")
    for g in ("fresh", "stale"):
        add_game(conn, g, SHORT)
        add_job(conn, "game", g, "p", 2)  # Backfill Games: two run at once
    fresh, stale = queue.claim(conn, sql), queue.claim(conn, sql)
    assert fresh is not None and stale is not None
    conn.execute(
        "UPDATE engine_job SET heartbeat_at = now() - interval '90 seconds' WHERE id = %s",
        (fresh.id,),
    )
    conn.execute(
        "UPDATE engine_job SET heartbeat_at = now() - interval '121 seconds' WHERE id = %s",
        (stale.id,),
    )
    assert [(s.job.id, s.status) for s in queue.sweep(conn)] == [(stale.id, "queued")]
    assert job_row(conn, fresh.id) == ("running", 1)
    assert job_row(conn, stale.id) == ("queued", 1)


def test_queue_survives_restart_results_of_a_given_back_job_are_dropped(
    conn: Conn, sql: str, engine
) -> None:
    """A worker that lost its job to the sweep (and maybe another worker) writes nothing, so no
    Game is counted twice."""
    add_player(conn, "p")
    add_game(conn, "g", SHORT)
    add_job(conn, "game", "g", "p", 0)
    job = queue.claim(conn, sql)
    assert job is not None
    conn.execute("UPDATE engine_job SET heartbeat_at = now() - interval '3 minutes'")
    queue.sweep(conn)
    again = queue.claim(conn, sql)
    assert again is not None and again.attempts == 2

    from chess_coach_engine.analyse import analyse_game

    evals = analyse_game(engine, SHORT, NODES)
    with pytest.raises(queue.LostJob):
        queue.complete_game(conn, job, evals, NODES, "Stockfish 19", "deep")
    assert position_rows(conn, "g") == []
    assert job_row(conn, again.id) == ("running", 2)


def test_queue_gives_up_outcome_no_lost_games_a_stuck_job_ends_failed_with_an_error_log_line(
    conn: Conn, sql: str, caplog: pytest.LogCaptureFixture
) -> None:
    add_player(conn, "p")
    add_game(conn, "g", SHORT)
    job_id = add_job(conn, "game", "g", "p", 2)
    for attempt in (1, 2):
        job = queue.claim(conn, sql)
        assert job is not None and job.attempts == attempt
        conn.execute("UPDATE engine_job SET heartbeat_at = now() - interval '3 minutes'")
        with caplog.at_level(logging.WARNING, logger="chess_coach_engine.queue"):
            queue.sweep(conn)

    assert job_row(conn, job_id) == ("failed", 2)
    assert analysis_row(conn, "g")[0] == "failed"
    assert conn.execute(
        "SELECT finished_at IS NOT NULL FROM engine_job WHERE id = %s", (job_id,)
    ).fetchone() == (True,)
    errors = [r for r in caplog.records if r.levelno == logging.ERROR]
    assert len(errors) == 1
    assert errors[0].__dict__["engine_job.id"] == job_id
    assert errors[0].__dict__["engine_job.target"] == "g"
    # The queue moves on.
    assert queue.claim(conn, sql) is None


def test_queue_gives_up_an_error_in_the_analysis_counts_as_an_attempt(
    conn: Conn, sql: str, engine
) -> None:
    add_player(conn, "p")
    add_game(conn, "bad", ["e2e4", "e2e4"])  # illegal second move: the analysis raises
    job_id = add_job(conn, "game", "bad", "p", 0)
    assert run_one(conn, engine, sql) is not None
    assert job_row(conn, job_id) == ("queued", 1)
    assert run_one(conn, engine, sql) is not None
    assert job_row(conn, job_id) == ("failed", 2)
    assert analysis_row(conn, "bad")[0] == "failed"


def test_queue_sweep_drops_a_stale_job_when_the_same_target_is_queued_again(
    conn: Conn, sql: str
) -> None:
    add_player(conn, "p")
    add_game(conn, "g", SHORT)
    first = add_job(conn, "game", "g", "p", 2)
    assert queue.claim(conn, sql) is not None
    second = add_job(conn, "game", "g", "p", 0)
    conn.execute("UPDATE engine_job SET heartbeat_at = now() - interval '3 minutes'")
    queue.sweep(conn)
    assert job_row(conn, first) == ("failed", 1)
    assert job_row(conn, second) == ("queued", 0)
    assert analysis_row(conn, "g")[0] == "queued"  # the queued job does the work


def test_queue_beat_keeps_running_jobs_alive(conn: Conn, sql: str) -> None:
    add_player(conn, "p")
    add_game(conn, "g", SHORT)
    job = (add_job(conn, "game", "g", "p", 0), queue.claim(conn, sql))[1]
    assert job is not None
    conn.execute("UPDATE engine_job SET heartbeat_at = now() - interval '3 minutes'")
    queue.beat(conn, [job.id])
    assert queue.sweep(conn) == []
    assert job_row(conn, job.id) == ("running", 1)


def test_queue_complete_notifies_engine_done_with_the_job_id(
    conn: Conn, db_url: str, sql: str, engine
) -> None:
    add_player(conn, "p")
    add_game(conn, "g", SHORT)
    job_id = add_job(conn, "game", "g", "p", 0)
    with psycopg.connect(db_url, autocommit=True) as listener:
        listener.execute("LISTEN engine_done")
        assert run_one(conn, engine, sql) is not None
        notes = list(listener.notifies(timeout=5, stop_after=1))
    assert [(n.channel, n.payload) for n in notes] == [("engine_done", job_id)]


def test_analysis_all_moves_in_mistakes_moves_job_writes_every_legal_move(
    conn: Conn, sql: str, engine
) -> None:
    game = fixture_game("scholars-mate")
    add_player(conn, "p")
    add_game(conn, game["id"], game["moves"])
    set_budgets(conn, NODES, 15_000)
    job_id = add_job(conn, "moves", f"{game['id']}:5", "p", 1)
    assert run_one(conn, engine, sql) is not None
    assert job_row(conn, job_id) == ("done", 1)
    rows = conn.execute(
        "SELECT uci, nodes FROM move_eval WHERE game_id = %s AND ply = 5 ORDER BY uci",
        (game["id"],),
    ).fetchall()
    expected = sorted(m["uci"] for m in fixture_evals(game["id"])["moves"]["5"])
    assert [r[0] for r in rows] == expected
    assert {r[1] for r in rows} == {15_000}
    assert analysis_row(conn, game["id"])[0] == "queued"  # a moves job leaves analysis alone


def test_db_reads_the_password_file_on_every_new_connection(db_url: str, tmp_path: Path) -> None:
    parts = conninfo_to_dict(db_url)
    password = str(parts.pop("password", ""))
    if not password:
        pytest.skip("TEST_DATABASE_URL has no password to move into a file")
    url = make_conninfo(**parts)
    file = tmp_path / "password"
    file.write_text("wrong\n")
    with pytest.raises(psycopg.OperationalError):
        connect(url, file)
    file.write_text(password + "\n")  # rotated
    with connect(url, file) as c:
        assert c.execute("SELECT 1").fetchone() == (1,)


def test_queue_a_shared_game_is_still_analysed_after_the_player_who_queued_it_leaves(
    conn: Conn, sql: str, engine
) -> None:
    """Games are shared, but one job per Game names the Player who queued it first. That
    Player deleting their account must not drop the job the other Player waits on, queued
    or already running."""
    add_player(conn, "leaver", "hikaru")
    add_player(conn, "stayer", "hikaru")
    for g in ("queued", "running"):
        add_game(conn, g, SHORT, white="hikaru")
        add_job(conn, "game", g, "leaver", 2)
    running = queue.claim(conn, sql)
    assert running is not None
    conn.execute("DELETE FROM player WHERE id = 'leaver'")

    from chess_coach_engine.analyse import analyse_game

    evals = analyse_game(engine, SHORT, NODES)
    queue.complete_game(conn, running, evals, NODES, "Stockfish 19", "fast")
    assert run_one(conn, engine, sql) is not None
    assert {g: analysis_row(conn, g)[0] for g in ("queued", "running")} == {
        "queued": "done",
        "running": "done",
    }


def test_queue_gives_up_a_database_outage_restarts_threads_with_warnings_not_errors(
    caplog: pytest.LogCaptureFixture,
) -> None:
    """Only ERROR lines reach GlitchTip. An outage restarts every thread once per backoff step,
    so those restarts must not each become an event and bury the jobs that do give up."""
    from chess_coach_engine.worker import Worker

    worker = Worker("postgresql://nobody@127.0.0.1:1/none", None, processes=2, sql="")
    with caplog.at_level(logging.WARNING, logger="chess_coach_engine.worker"):
        threads = worker.start()
        deadline = time.monotonic() + 10
        while len(caplog.records) < 3 and time.monotonic() < deadline:
            time.sleep(0.05)
        worker.stop.set()
        for t in threads:
            t.join(5)
    restarts = [r for r in caplog.records if "restarting" in r.getMessage()]
    assert len(restarts) >= 3
    assert {r.levelno for r in restarts} == {logging.WARNING}
    assert all(r.exc_info for r in restarts)


def test_005_us2_3_list_live_a_game_claim_notifies_engine_claimed_and_starts_the_analysis(
    conn: Conn, db_url: str, sql: str
) -> None:
    """The jobs pod turns engine_claimed into a refresh of the Game's Players, so a row goes from
    Waiting to Analysing without waiting for the next pull. Only a `game` claim notifies."""
    add_player(conn, "p")
    add_game(conn, "g", SHORT)
    game_job = add_job(conn, "game", "g", "p", 0)
    add_job(conn, "moves", "g:1", "p", 1)
    # A hand-back left progress from an earlier claim: the new claim starts it again.
    conn.execute("UPDATE analysis SET plies_done = 2 WHERE game_id = 'g'")
    assert analysis_progress(conn, "g") == ("queued", False, 2, None)
    with psycopg.connect(db_url, autocommit=True) as listener:
        listener.execute("LISTEN engine_claimed")
        assert claim_order(conn, sql) == ["g", "g:1"]
        notes = list(listener.notifies(timeout=2))
    assert [(n.channel, n.payload) for n in notes] == [("engine_claimed", game_job)]
    assert analysis_progress(conn, "g") == ("running", True, 0, None)


def test_005_us2_2_report_eta_the_keeper_writes_positions_searched_without_resending_the_game(
    conn: Conn, db_url: str, sql: str, engine
) -> None:
    """The estimate reads analysis.plies_done. The keeper writes it every beat; that write must
    not move player_game.seq, or every device would pull the Game again every 15 s."""
    from chess_coach_engine.worker import Worker

    add_player(conn, "p")
    add_game(conn, "g", SHORT)
    add_player_game(conn, "p", "g")
    add_job(conn, "game", "g", "p", 0)
    worker = Worker(db_url, None, processes=0, sql=sql)
    claimed: list[queue.Job] = []
    progress: list[int] = []

    def on_position(job: queue.Job, done: int) -> None:
        worker._progress(job, done)
        if done == 2:  # the keeper beats mid-search
            worker._beat(conn)
            progress.append(analysis_progress(conn, "g")[2])

    seq_before = player_game_seq(conn, "g")
    job = run_one(conn, engine, sql, on_claim=worker._track(claimed), on_position=on_position)

    assert job is not None and progress == [2]
    assert player_game_seq(conn, "g") > seq_before  # the finished Analysis does move it
    assert analysis_progress(conn, "g") == ("done", True, len(SHORT) + 1, "deep")
    # A beat after the Game is done writes nothing over the final count.
    worker._progress(job, 1)
    worker._beat(conn)
    assert analysis_progress(conn, "g")[2] == len(SHORT) + 1


def test_005_us2_2_report_eta_a_progress_write_leaves_the_game_seq_alone(
    conn: Conn, sql: str
) -> None:
    add_player(conn, "p")
    add_game(conn, "g", SHORT)
    add_player_game(conn, "p", "g")
    add_job(conn, "game", "g", "p", 0)
    assert queue.claim(conn, sql) is not None
    seq = player_game_seq(conn, "g")

    queue.record_progress(conn, {"g": 2})

    assert analysis_progress(conn, "g")[2] == 2
    assert player_game_seq(conn, "g") == seq
