"""Stockfish analysis with the real binary at 20,000 nodes, one thread (spec 001 analysis.*;
contract/README.md, "Scores" and "Fixtures")."""

from __future__ import annotations

import json

import chess
import chess.engine
import pytest
from conftest import (
    FIXTURES,
    NODES,
    add_game,
    add_job,
    add_player,
    analysis_progress,
    analysis_row,
    fixture_evals,
    fixture_game,
    fixture_games,
    job_row,
    position_rows,
    set_budgets,
)

from chess_coach_engine.analyse import (
    BEST_LINE_PLIES,
    ENGINE_OPTIONS,
    MoveEval,
    analyse_combination,
    analyse_game,
    analyse_moves,
    best_move,
    fen_before,
)
from chess_coach_engine.worker import run_one


def test_analysis_every_position_one_row_per_ply_0_to_n_with_the_final_mate_as_mate_0(
    engine,
) -> None:
    game = fixture_game("scholars-mate")
    evals = analyse_game(engine, game["moves"], NODES)
    assert [e.ply for e in evals] == list(range(len(game["moves"]) + 1))
    final = evals[-1]
    assert (final.cp, final.mate, final.best, final.pv) == (None, 0, None, [])
    # White mates in one before the last move: positive mate is White's.
    assert (evals[-2].mate, evals[-2].best) == (1, "h5f7")
    assert all(e.best is not None for e in evals[:-1])


def test_analysis_every_position_a_stalemate_final_position_is_cp_0(engine) -> None:
    game = fixture_game("loyd-stalemate")
    final = analyse_game(engine, game["moves"], NODES)[-1]
    assert (final.cp, final.mate, final.best, final.pv) == (0, None, None, [])


def test_analysis_every_position_scores_are_from_whites_side(engine) -> None:
    # 1. f3 e5 2. g4: Black to move mates with Qh4. The score is negative: Black mates.
    evals = analyse_game(engine, ["f2f3", "e7e5", "g2g4", "d8h4"], NODES)
    assert (evals[3].mate, evals[3].best) == (-1, "d8h4")
    assert evals[4].mate == 0  # White, to move, is checkmated


def test_analysis_best_line_keeps_at_least_8_half_moves_unless_the_game_ends(engine) -> None:
    for game in fixture_games():
        evals = analyse_game(engine, game["moves"], NODES)
        board = chess.Board()
        for e, played in zip(evals, [*game["moves"], None], strict=True):
            if e.best is not None:
                assert e.pv[0] == e.best
                end = board.copy()
                for uci in e.pv:
                    end.push_uci(uci)  # every line is legal from its position
                assert len(e.pv) >= BEST_LINE_PLIES or end.is_game_over(), (game["name"], e)
            if played:
                board.push_uci(played)


def test_analysis_all_moves_in_mistakes_every_legal_move_from_whites_side(engine) -> None:
    # 1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6: White to move, Qxf7 mates.
    fen = fen_before(["e2e4", "e7e5", "d1h5", "b8c6", "f1c4", "g8f6"], 6)
    evals = analyse_moves(engine, fen, NODES)
    assert [m.uci for m in evals] == sorted(m.uci() for m in chess.Board(fen).legal_moves)
    by_uci = {m.uci: m for m in evals}
    assert by_uci["h5f7"].mate == 1
    # Black to move after 1. f3 e5 2. g4: Qh4 mates, which from White's side is mate -1.
    black = analyse_moves(engine, fen_before(["f2f3", "e7e5", "g2g4"], 3), NODES)
    assert {m.uci: m for m in black}["d8h4"].mate == -1


@pytest.mark.parametrize("name", [g["name"] for g in fixture_games()])
def test_contract_fixtures_reproduce_exactly(engine, name: str) -> None:
    """Stockfish at 20,000 nodes, one thread, gives the committed evals exactly. A failure here
    means the engine or the analysis changed: rerun engine/scripts/make_fixtures.py."""
    game = fixture_game(name)
    expected = fixture_evals(game["id"])
    assert expected["nodes"] == NODES
    got = [vars(e) for e in analyse_game(engine, game["moves"], NODES)]
    assert got == expected["positions"]
    # Every legal move of the first Mistake ply (all of them would take minutes).
    if expected["moves"]:
        ply = min(expected["moves"], key=int)
        moves = analyse_moves(engine, fen_before(game["moves"], int(ply)), NODES)
        assert [{**vars(m), "nodes": NODES} for m in moves] == expected["moves"][ply]


def test_analysis_budget_config_reads_engine_nodes_at_each_claim_and_records_it(
    conn, sql: str, engine
) -> None:
    add_player(conn, "p")
    first, second = fixture_game("scholars-mate"), fixture_game("legals-mate")
    for g in (first, second):
        add_game(conn, g["id"], g["moves"])
        add_job(conn, "game", g["id"], "p", 0)

    set_budgets(conn, NODES, NODES)
    assert run_one(conn, engine, sql) is not None
    set_budgets(conn, 30_000, NODES)  # changed between claims, no restart
    assert run_one(conn, engine, sql) is not None

    assert analysis_row(conn, first["id"]) == ("done", NODES, "Stockfish 19")
    assert analysis_row(conn, second["id"]) == ("done", 30_000, "Stockfish 19")
    # The worker writes what the contract fixture says.
    assert position_rows(conn, first["id"]) == fixture_evals(first["id"])["positions"]
    assert len(position_rows(conn, second["id"])) == len(second["moves"]) + 1


class ThreadsSpy:
    """The real engine, recording the Threads option each search ran with."""

    def __init__(self, engine: chess.engine.SimpleEngine) -> None:
        self._engine = engine
        self.threads = ENGINE_OPTIONS["Threads"]
        self.searched_with: set[int] = set()

    def configure(self, options: dict) -> None:
        self._engine.configure(options)
        self.threads = options.get("Threads", self.threads)

    def analyse(self, *args, **kwargs):
        self.searched_with.add(self.threads)
        return self._engine.analyse(*args, **kwargs)

    def __getattr__(self, name: str):
        return getattr(self._engine, name)


def test_001_us2_8_analysis_new_game_search_a_new_game_is_searched_deep_on_4_threads_and_a_backfill_game_fast_on_one(  # noqa: E501
    conn, sql: str, engine
) -> None:
    add_player(conn, "p")
    new, backfill = fixture_game("legals-mate"), fixture_game("scholars-mate")
    for g in (new, backfill):
        add_game(conn, g["id"], g["moves"])
    add_job(conn, "game", new["id"], "p", 0)
    add_job(conn, "game", backfill["id"], "p", 2)
    set_budgets(conn, NODES, NODES, deep_nodes=30_000, deep_threads=4)
    spy = ThreadsSpy(engine)

    assert run_one(conn, spy, sql) is not None
    assert (spy.searched_with, spy.threads) == ({4}, 1)
    spy.searched_with.clear()
    assert run_one(conn, spy, sql) is not None
    assert (spy.searched_with, spy.threads) == ({1}, 1)

    # Each Analysis records the budget it used: the nodes and whether it was the deep search.
    assert analysis_row(conn, new["id"]) == ("done", 30_000, "Stockfish 19")
    assert analysis_row(conn, backfill["id"]) == ("done", NODES, "Stockfish 19")
    assert analysis_progress(conn, new["id"])[3] == "deep"
    assert analysis_progress(conn, backfill["id"])[3] == "fast"
    # Back on one thread, the fast search gives the contract fixture exactly.
    assert position_rows(conn, backfill["id"]) == fixture_evals(backfill["id"])["positions"]


def test_001_us2_8_analysis_new_game_search_threads_go_back_to_one_when_the_search_raises(
    conn, sql: str, engine
) -> None:
    add_player(conn, "p")
    add_game(conn, "bad", ["e2e4", "e2e4"])  # illegal second move: the analysis raises
    add_job(conn, "game", "bad", "p", 0)
    set_budgets(conn, NODES, NODES, deep_threads=4)
    spy = ThreadsSpy(engine)

    assert run_one(conn, spy, sql) is not None

    assert (spy.searched_with, spy.threads) == ({4}, 1)


class BrokenThreads(ThreadsSpy):
    """An engine that dies when asked for more than one thread."""

    def configure(self, options: dict) -> None:
        if options.get("Threads", 1) > 1:
            raise chess.engine.EngineTerminatedError("engine process died")
        super().configure(options)


def test_001_us2_8_analysis_new_game_search_a_failed_switch_to_4_threads_gives_the_job_back(
    conn, sql: str, engine
) -> None:
    add_player(conn, "p")
    game = fixture_game("legals-mate")
    add_game(conn, game["id"], game["moves"])
    job = add_job(conn, "game", game["id"], "p", 0)
    set_budgets(conn, NODES, NODES, deep_threads=4)

    with pytest.raises(chess.engine.EngineError):
        run_one(conn, BrokenThreads(engine), sql)

    assert job_row(conn, job)[0] == "queued"


def test_005_us2_2_report_eta_analyse_game_reports_each_position_it_has_searched(engine) -> None:
    game = fixture_game("scholars-mate")
    counts: list[int] = []
    evals = analyse_game(engine, game["moves"], NODES, on_position=counts.append)
    # Terminal positions count too: the last count is every row of the Game.
    assert counts == list(range(1, len(game["moves"]) + 2))
    assert counts[-1] == len(evals)


BEST_MOVE_ORDER = json.loads((FIXTURES / "best-move-order.json").read_text())["cases"]


@pytest.mark.parametrize("case", BEST_MOVE_ORDER, ids=[c["name"] for c in BEST_MOVE_ORDER])
def test_analysis_combination_checks_best_move_follows_the_shared_engine_order(case: dict) -> None:
    """The same fixture checks bestMoveScore in src/domain/solve.ts (contract.server.test.ts)."""
    moves = [MoveEval(m["uci"], m["cp"], m["mate"]) for m in case["moves"]]
    assert best_move(moves, case["colour"] == "white").uci == case["best"]


ITALIAN = ["e2e4", "e7e5", "g1f3", "b8c6", "f1c4", "g8f6"]


def check_line(fen: str, first_moves: list[MoveEval], combo) -> chess.Board:
    """Every step of `combo` follows the rules of analysis.combination-checks from `fen`; returns
    the board after the line's last Player move."""
    board = chess.Board(fen)
    white = board.turn == chess.WHITE
    board.push_uci(best_move(first_moves, white).uci)
    assert combo.length == 1 + len(combo.steps)
    assert [s.step for s in combo.steps] == list(range(2, combo.length + 1))
    for s in combo.steps:
        board.push_uci(s.reply)  # the reply is legal from the line's position
        assert s.fen == board.fen()
        assert [m.uci for m in s.moves] == sorted(m.uci() for m in board.legal_moves)
        assert s.line_move == best_move(s.moves, white).uci
        board.push_uci(s.line_move)
    return board


def test_001_us4_7_analysis_combination_checks_a_3_move_line_with_every_legal_move_scored(
    conn, sql: str, engine
) -> None:
    """The worker writes the line's replies, positions, line moves and every legal move's score
    for the 2nd and 3rd moves, the tail after the last move, and moves the Game's player_game
    seq so the device pulls the checks (004 mirror.combination)."""
    add_player(conn, "p")
    add_game(conn, "g", ITALIAN)
    conn.execute(
        """INSERT INTO player_game (player_id, game_id, username, colour, source)
           VALUES ('p', 'g', 'p', 'white', 'backfill')"""
    )
    seq_before = conn.execute("SELECT seq FROM player_game WHERE game_id = 'g'").fetchone()
    fen = fen_before(ITALIAN, 6)
    first = analyse_moves(engine, fen, NODES)
    conn.cursor().executemany(
        "INSERT INTO move_eval (game_id, ply, uci, cp, mate, nodes) "
        "VALUES ('g', 6, %s, %s, %s, %s)",
        [(m.uci, m.cp, m.mate, NODES) for m in first],
    )
    job_id = add_job(conn, "combination", "g:6", "p", 5)

    assert run_one(conn, engine, sql) is not None

    assert conn.execute("SELECT status FROM engine_job WHERE id = %s", (job_id,)).fetchone() == (
        "done",
    )
    combo = analyse_combination(engine, fen, first, NODES, NODES)
    assert combo.length == 3
    end = check_line(fen, first, combo)
    assert len(combo.tail_pv) >= BEST_LINE_PLIES
    for uci in combo.tail_pv:
        end.push_uci(uci)
    # The worker wrote what the same search gives.
    row = conn.execute(
        "SELECT length, tail_pv, nodes, engine_version FROM combination WHERE game_id = 'g'"
    ).fetchone()
    assert row == (3, combo.tail_pv, NODES, "Stockfish 19")
    steps = conn.execute(
        """SELECT step, reply, fen, line_move FROM combination_step
           WHERE game_id = 'g' AND ply = 6 ORDER BY step"""
    ).fetchall()
    assert steps == [(s.step, s.reply, s.fen, s.line_move) for s in combo.steps]
    for s in combo.steps:
        evals = conn.execute(
            """SELECT uci, cp, mate, nodes FROM combination_move_eval
               WHERE game_id = 'g' AND ply = 6 AND step = %s ORDER BY uci""",
            (s.step,),
        ).fetchall()
        assert evals == [(m.uci, m.cp, m.mate, NODES) for m in s.moves]
    seq_after = conn.execute("SELECT seq FROM player_game WHERE game_id = 'g'").fetchone()
    assert seq_before is not None and seq_after is not None and seq_after[0] > seq_before[0]


def test_001_us4_7_analysis_combination_checks_a_line_ending_in_mate_stops_early(engine) -> None:
    """White mates in 2 (Kb6, then Rh8 mate): the line asks for 2 moves, has one stored step and
    no tail, since the game is over."""
    fen = "k7/8/2K5/8/8/8/8/7R w - - 0 1"
    first = analyse_moves(engine, fen, NODES)
    combo = analyse_combination(engine, fen, first, NODES, NODES)
    end = check_line(fen, first, combo)
    assert combo.length == 2
    assert end.is_checkmate()
    assert combo.tail_pv == []


def test_analysis_combination_checks_a_first_move_that_mates_is_a_line_of_one(engine) -> None:
    fen = "k7/8/1K6/8/8/8/8/7R w - - 0 1"
    first = analyse_moves(engine, fen, NODES)
    combo = analyse_combination(engine, fen, first, NODES, NODES)
    assert (combo.length, combo.steps, combo.tail_pv) == (1, [], [])
