"""Engine jobs of kind `position` (spec 003): positions no Game reached, such as an explorer
reply's answer or a Player's edit, each written as one repertoire_eval row (contract/README.md)."""

from __future__ import annotations

import chess
import psycopg
import pytest
from conftest import NODES, add_job, add_player, job_row, set_budgets

from chess_coach_engine import queue
from chess_coach_engine.analyse import BEST_LINE_PLIES, analyse_position
from chess_coach_engine.db import Conn
from chess_coach_engine.worker import run_one

# 1.e4 c5: White to move, a position an explorer reply leads to.
SICILIAN = "rnbqkbnr/pp1ppppp/8/2p5/4P3/8/PPPP1PPP/RNBQKBNR w KQkq -"
# White has no queen; Black to move.
BLACK_UP_A_QUEEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNB1KBNR b KQkq -"
# Fool's mate: White is checkmated.
FOOLS_MATE = "rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq -"


def eval_row(conn: Conn, key: str) -> tuple | None:
    return conn.execute(
        "SELECT cp, mate, best, pv, nodes FROM repertoire_eval WHERE position_key = %s", (key,)
    ).fetchone()


def test_003_us1_5_repertoire_reply_answer_a_position_job_writes_one_repertoire_eval_row(
    conn: Conn, db_url: str, sql: str, engine
) -> None:
    add_player(conn, "p")
    set_budgets(conn, NODES, 5_000)
    job_id = add_job(conn, "position", SICILIAN, "p", 4)
    with psycopg.connect(db_url, autocommit=True) as listener:
        listener.execute("LISTEN engine_done")
        assert run_one(conn, engine, sql) is not None
        notes = list(listener.notifies(timeout=5, stop_after=1))

    assert [(n.channel, n.payload) for n in notes] == [("engine_done", job_id)]
    assert job_row(conn, job_id) == ("done", 1)
    row = eval_row(conn, SICILIAN)
    assert row is not None
    cp, mate, best, pv, nodes = row
    assert nodes == NODES  # engine.nodes, the Game ply budget
    assert (cp is None) != (mate is None)
    assert best == pv[0]
    # The same search rules as a Game ply: the line is extended to 8 half-moves.
    assert len(pv) >= BEST_LINE_PLIES
    board = chess.Board(f"{SICILIAN} 0 1")
    for uci in pv:
        move = chess.Move.from_uci(uci)
        assert move in board.legal_moves
        board.push(move)
    # The row is exactly what the search gives for this position.
    expected = analyse_position(engine, f"{SICILIAN} 0 1", NODES)
    assert (cp, mate, best, list(pv)) == (expected.cp, expected.mate, expected.best, expected.pv)


def test_003_us1_5_repertoire_reply_answer_position_scores_are_from_whites_side(
    conn: Conn, sql: str, engine
) -> None:
    add_job(conn, "position", BLACK_UP_A_QUEEN, None, 4)
    assert run_one(conn, engine, sql) is not None
    row = eval_row(conn, BLACK_UP_A_QUEEN)
    assert row is not None
    cp, mate = row[0], row[1]
    assert (cp is not None and cp < -500) or (mate is not None and mate < 0)


def test_003_us1_5_repertoire_reply_answer_a_checkmated_position_is_mate_0_with_no_best(
    conn: Conn, sql: str, engine
) -> None:
    job_id = add_job(conn, "position", FOOLS_MATE, None, 4)
    assert run_one(conn, engine, sql) is not None
    assert job_row(conn, job_id) == ("done", 1)
    assert eval_row(conn, FOOLS_MATE) == (None, 0, None, [], NODES)


def test_003_queue_a_position_job_waits_for_every_game_job(conn: Conn, sql: str) -> None:
    add_player(conn, "p")
    add_job(conn, "position", SICILIAN, "p", 4, created_s_ago=600)
    add_job(conn, "moves", "g:1", "p", 3, created_s_ago=10)
    first = queue.claim(conn, sql)
    second = queue.claim(conn, sql)
    assert first is not None and first.kind == "moves"
    assert second is not None and second.kind == "position"


def test_003_queue_survives_restart_a_given_back_position_job_writes_nothing(
    conn: Conn, sql: str, engine
) -> None:
    job_id = add_job(conn, "position", SICILIAN, None, 4)
    job = queue.claim(conn, sql)
    assert job is not None
    queue.give_back(conn, job, "test")  # the sweep took it back
    result = analyse_position(engine, f"{SICILIAN} 0 1", NODES)
    with pytest.raises(queue.LostJob):
        queue.complete_position(conn, job, result, NODES)
    assert eval_row(conn, SICILIAN) is None
    assert job_row(conn, job_id) == ("queued", 1)
