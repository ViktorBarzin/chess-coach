"""Stockfish searches. Scores are raw and from White's side (contract/README.md, "Scores"); the
worker never applies thresholds or computes win chance."""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

import chess
import chess.engine

# analysis.best-line: every position keeps at least this many half-moves of continuation.
BEST_LINE_PLIES = 8
# research R2: one thread makes a node-limited search give the same result every run.
ENGINE_OPTIONS = {"Threads": 1, "Hash": 64}
# How long Stockfish may take to answer each UCI command outside a search (start, configure,
# quit). python-chess defaults to 10 s; loading the 100 MB binary and its network takes 0.5 s on
# an idle machine but over 10 s on a loaded, swapping one or a CPU-throttled pod.
ENGINE_TIMEOUT_S = 60.0
REPO_STOCKFISH = Path(__file__).resolve().parents[1] / ".stockfish" / "stockfish"


@dataclass(frozen=True)
class PositionEval:
    """The position before move `ply`; row n of a Game of n moves is the final position."""

    ply: int
    cp: int | None
    mate: int | None
    best: str | None
    pv: list[str]


@dataclass(frozen=True)
class MoveEval:
    """One legal move of a position, searched on its own."""

    uci: str
    cp: int | None
    mate: int | None


def stockfish_path() -> str:
    """STOCKFISH_PATH, else the binary engine/scripts/fetch-stockfish.sh put in engine/.stockfish,
    else `stockfish` on PATH."""
    if path := os.environ.get("STOCKFISH_PATH"):
        return path
    return str(REPO_STOCKFISH) if REPO_STOCKFISH.exists() else "stockfish"


def open_engine(path: str | None = None) -> chess.engine.SimpleEngine:
    engine = chess.engine.SimpleEngine.popen_uci(path or stockfish_path(), timeout=ENGINE_TIMEOUT_S)
    engine.configure(ENGINE_OPTIONS)
    return engine


def engine_version(engine: chess.engine.SimpleEngine) -> str:
    return engine.id.get("name", "unknown")


def _white(info: chess.engine.InfoDict) -> tuple[int | None, int | None]:
    score = info["score"].white()
    return score.score(), score.mate()


def _search(
    engine: chess.engine.SimpleEngine, board: chess.Board, nodes: int, game: object
) -> chess.engine.InfoDict:
    return engine.analyse(board, chess.engine.Limit(nodes=nodes), game=game)


def _evaluate(
    engine: chess.engine.SimpleEngine, board: chess.Board, ply: int, nodes: int, game: object
) -> PositionEval:
    if board.is_checkmate():
        return PositionEval(ply, None, 0, None, [])
    if board.is_game_over():
        return PositionEval(ply, 0, None, None, [])
    info = _search(engine, board, nodes, game)
    cp, mate = _white(info)
    line: list[chess.Move] = list(info.get("pv", []))
    if not line:
        raise RuntimeError(f"Stockfish gave no best move at ply {ply}")
    # analysis.best-line: a short line is extended by searching from its end at the same budget.
    end = board.copy()
    for move in line:
        end.push(move)
    while len(line) < BEST_LINE_PLIES and not end.is_game_over():
        more = list(_search(engine, end, nodes, game).get("pv", []))
        if not more:
            break
        for move in more:
            end.push(move)
        line.extend(more)
    return PositionEval(ply, cp, mate, line[0].uci(), [m.uci() for m in line])


def analyse_game(
    engine: chess.engine.SimpleEngine, moves: list[str], nodes: int
) -> list[PositionEval]:
    """Every position of a Game from the standard start, plies 0..len(moves), each searched for
    `nodes` nodes in a new engine game. Terminal positions are not searched."""
    game = object()  # a new object makes python-chess send ucinewgame: no hash from another Game
    board = chess.Board()
    out = [_evaluate(engine, board, 0, nodes, game)]
    for ply, uci in enumerate(moves, start=1):
        board.push_uci(uci)
        out.append(_evaluate(engine, board, ply, nodes, game))
    return out


def analyse_moves(engine: chess.engine.SimpleEngine, fen: str, nodes: int) -> list[MoveEval]:
    """Every legal move of the position, in UCI order, each searched on its own for `nodes`."""
    game = object()
    board = chess.Board(fen)
    out: list[MoveEval] = []
    for move in sorted(board.legal_moves, key=lambda m: m.uci()):
        info = engine.analyse(board, chess.engine.Limit(nodes=nodes), game=game, root_moves=[move])
        cp, mate = _white(info)
        out.append(MoveEval(move.uci(), cp, mate))
    return out


def analyse_position(engine: chess.engine.SimpleEngine, fen: str, nodes: int) -> PositionEval:
    """One position no Game reached (spec 003, kind `position`), searched by the same rules as a
    Game ply in a new engine game with no move history. `ply` is 0: the row has no Game."""
    return _evaluate(engine, chess.Board(fen), 0, nodes, object())


def fen_before(moves: list[str], ply: int) -> str:
    """The position before move `ply` of a Game from the standard start."""
    board = chess.Board()
    for uci in moves[:ply]:
        board.push_uci(uci)
    return board.fen()
