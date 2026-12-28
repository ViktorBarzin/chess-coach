"""Writes contract/fixtures/games/*.json and contract/fixtures/evals/*.json (contract/README.md,
"Fixtures"): short legal Games and the worker's output for them at 20,000 nodes, one thread.

    cd engine && uv run python scripts/make_fixtures.py

The Bun tests and the fake engine replay the evals; engine/tests/test_analyse.py checks that
Stockfish still produces them exactly. Rerun this after changing the Stockfish release or the
analysis, and commit the result.

`moves` holds every legal move of each ply where the side that moved lost 10 or more points of
win chance, for either colour, so the fixtures cover any Player (bench/winchance.py). That
formula only picks plies for the fixture; the worker never applies thresholds.
"""

from __future__ import annotations

import json
import sys
import uuid
from dataclasses import asdict
from pathlib import Path

import chess

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from bench.winchance import mistake_plies  # noqa: E402
from chess_coach_engine.analyse import (  # noqa: E402
    analyse_game,
    analyse_moves,
    engine_version,
    fen_before,
    open_engine,
)

NODES = 20_000
ROOT = Path(__file__).resolve().parents[2] / "contract" / "fixtures"
NAMESPACE = uuid.UUID("6f1c0d1e-6a43-4c63-9d1b-5f0a3c2b7e10")

# name -> SAN moves. Each id is a uuid5 of the name, shaped like a chess.com Game uuid.
GAMES = {
    # Morphy vs the Duke of Brunswick and Count Isouard, Paris 1858: blunders, ends in mate.
    "opera-game": "e4 e5 Nf3 d6 d4 Bg4 dxe5 Bxf3 Qxf3 dxe5 Bc4 Nf6 Qb3 Qe7 Nc3 c6 Bg5 b5 Nxb5 "
    "cxb5 Bxb5+ Nbd7 O-O-O Rd8 Rxd7 Rxd7 Rd1 Qe6 Bxd7+ Nxd7 Qb8+ Nxb8 Rd8#",
    # Legal's mate: Black takes the queen (a blunder) and is mated.
    "legals-mate": "e4 e5 Nf3 d6 Bc4 Bg4 Nc3 g6 Nxe5 Bxd1 Bxf7+ Ke7 Nd5#",
    # Scholar's mate: under 5 moves, Black blunders with Nf6 and is mated.
    "scholars-mate": "e4 e5 Bc4 Nc6 Qh5 Nf6 Qxf7#",
    # White misses mate in one (Qxf7#), a Missed Wins Mistake, then loses material.
    "missed-mate": "e4 e5 Qh5 Nc6 Bc4 Nf6 Qf3 Nd4 Qd3 d5 Bxd5 Nxd5 exd5 Bf5",
    # Sam Loyd's ten-move stalemate: the final position is stalemate.
    "loyd-stalemate": "e3 a5 Qh5 Ra6 Qxa5 h5 h4 Rah6 Qxc7 f6 Qxd7+ Kf7 Qxb7 Qd3 Qxb8 Qh7 "
    "Qxc8 Kg6 Qe6",
}


def to_uci(san: str) -> list[str]:
    board = chess.Board()
    return [board.push_san(m).uci() for m in san.split()]


def main() -> None:
    (ROOT / "games").mkdir(parents=True, exist_ok=True)
    (ROOT / "evals").mkdir(parents=True, exist_ok=True)
    with open_engine() as engine:
        for name, san in GAMES.items():
            game_id = str(uuid.uuid5(NAMESPACE, name))
            moves = to_uci(san)
            evals = analyse_game(engine, moves, NODES)
            move_evals = {
                str(ply): [
                    {**asdict(m), "nodes": NODES}
                    for m in analyse_moves(engine, fen_before(moves, ply), NODES)
                ]
                for ply in mistake_plies(evals)
            }
            write(ROOT / "games" / f"{game_id}.json", {"id": game_id, "name": name, "moves": moves})
            write(
                ROOT / "evals" / f"{game_id}.json",
                {
                    "gameId": game_id,
                    "nodes": NODES,
                    "engineVersion": engine_version(engine),
                    "positions": [asdict(e) for e in evals],
                    "moves": move_evals,
                },
            )
            print(f"{name} {game_id}: {len(evals)} positions, mistake plies {list(move_evals)}")


def write(path: Path, data: object) -> None:
    path.write_text(json.dumps(data, indent="\t") + "\n")


if __name__ == "__main__":
    main()
