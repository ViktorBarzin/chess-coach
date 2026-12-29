"""Stockfish analysis with the real binary at 20,000 nodes, one thread (spec 001 analysis.*;
contract/README.md, "Scores" and "Fixtures")."""

from __future__ import annotations

import chess
import pytest
from conftest import (
    NODES,
    add_game,
    add_job,
    add_player,
    analysis_row,
    fixture_evals,
    fixture_game,
    fixture_games,
    position_rows,
    set_budgets,
)

from chess_coach_engine.analyse import (
    BEST_LINE_PLIES,
    analyse_game,
    analyse_moves,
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


def test_001_us2_8_analysis_deep_new_games_a_new_game_is_searched_deep_and_a_backfill_game_fast(
    conn, sql: str, engine
) -> None:
    add_player(conn, "p")
    new, backfill = fixture_game("legals-mate"), fixture_game("scholars-mate")
    for g in (new, backfill):
        add_game(conn, g["id"], g["moves"])
    add_job(conn, "game", new["id"], "p", 0)
    add_job(conn, "game", backfill["id"], "p", 2)
    set_budgets(conn, NODES, NODES, deep_nodes=30_000)

    assert run_one(conn, engine, sql) is not None
    assert run_one(conn, engine, sql) is not None

    assert analysis_row(conn, new["id"]) == ("done", 30_000, "Stockfish 19")
    assert analysis_row(conn, backfill["id"]) == ("done", NODES, "Stockfish 19")
    assert position_rows(conn, backfill["id"]) == fixture_evals(backfill["id"])["positions"]
