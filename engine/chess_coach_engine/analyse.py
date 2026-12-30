"""Stockfish searches. Scores are raw and from White's side (contract/README.md, "Scores"); the
worker never applies thresholds or computes win chance."""

from __future__ import annotations

import os
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

import chess
import chess.engine

# analysis.best-line: every position keeps at least this many half-moves of continuation.
BEST_LINE_PLIES = 8
# research R2: one thread makes a node-limited search give the same result every run. Only the
# new-Game search runs on more, engine.deep_threads (docs/adr/0005), and goes back to this after.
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
    engine: chess.engine.SimpleEngine,
    moves: list[str],
    nodes: int,
    on_position: Callable[[int], None] = lambda done: None,
) -> list[PositionEval]:
    """Every position of a Game from the standard start, plies 0..len(moves), each searched for
    `nodes` nodes in a new engine game. Terminal positions are not searched. After each position,
    terminal ones included, `on_position` gets the count so far, len(moves) + 1 at the end."""
    game = object()  # a new object makes python-chess send ucinewgame: no hash from another Game
    board = chess.Board()
    out = [_evaluate(engine, board, 0, nodes, game)]
    on_position(len(out))
    for ply, uci in enumerate(moves, start=1):
        board.push_uci(uci)
        out.append(_evaluate(engine, board, ply, nodes, game))
        on_position(len(out))
    return out


def analyse_ply(
    engine: chess.engine.SimpleEngine, moves: list[str], ply: int, nodes: int
) -> PositionEval:
    """The position before move `ply` of a Game, with the moves before it as history, searched
    alone in a new engine game, so no hash from other positions helps it (engine/bench/recall.py,
    docs/adr/0005)."""
    board = chess.Board()
    for uci in moves[:ply]:
        board.push_uci(uci)
    return _evaluate(engine, board, ply, nodes, object())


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


def engine_key(move: MoveEval, white: bool) -> float:
    """Engine order from the mover's side, as `engineKey` in src/domain/solve.ts: mates for the
    mover first, the fastest first, then centipawns, then mates against, the slowest first. Scores
    are from White's side; `mate = 0` means the side to move after the move is mated."""
    sign = 1 if white else -1
    if move.mate is not None:
        if move.mate == 0:
            return 1e9
        for_us = (move.mate > 0) == (sign > 0)
        return 1e9 - abs(move.mate) if for_us else -1e9 + abs(move.mate)
    return float(sign * (move.cp or 0))


def best_move(moves: list[MoveEval], white: bool) -> MoveEval:
    """The top of `moves` in engine order, the first of equals in list order (UCI order for stored
    rows), as `bestMoveScore` in src/domain/solve.ts picks a Drill's best move. The shared fixture
    contract/fixtures/best-move-order.json checks both."""
    if not moves:
        raise ValueError("best_move needs at least one move score")
    best = moves[0]
    for move in moves[1:]:
        if engine_key(move, white) > engine_key(best, white):
            best = move
    return best


@dataclass(frozen=True)
class ComboStep:
    """A later Player move of a Combination (step 2 or 3): the opponent's reply into it, the
    position after the reply, the line's move and every legal move's score there."""

    step: int
    reply: str
    fen: str
    line_move: str
    moves: list[MoveEval]


@dataclass(frozen=True)
class Combination:
    """The Combination check of one Mistake (spec 001 analysis.combination-checks)."""

    length: int  # Player moves the line asks for, the first included: 1 to 3
    steps: list[ComboStep]
    tail_pv: list[str]  # the engine's line after the line's last Player move


# 002 combo.after-first-move: a Combination asks for at most this many Player moves.
COMBO_MAX_MOVES = 3


def analyse_combination(
    engine: chess.engine.SimpleEngine,
    fen: str,
    first_moves: list[MoveEval],
    nodes: int,
    move_nodes: int,
) -> Combination:
    """The engine line from a Mistake position `fen`, the Player to move. The line starts with the
    best of the stored `first_moves` (the `moves` job's rows, UCI order); for steps 2 and 3 it
    plays the opponent's reply, a search at `nodes`, scores every legal move of the new position
    at `move_nodes` as a `moves` job does and plays the best of them. It stops early when a move
    ends the game. The tail is the line of a `nodes` search after the last Player move, extended
    to 8 half-moves unless the game ends."""
    game = object()
    board = chess.Board(fen)
    white = board.turn == chess.WHITE
    board.push_uci(best_move(first_moves, white).uci)
    steps: list[ComboStep] = []
    for step in range(2, COMBO_MAX_MOVES + 1):
        if board.is_game_over():
            break
        line = list(_search(engine, board, nodes, game).get("pv", []))
        if not line:
            raise RuntimeError(f"Stockfish gave no reply at Combination step {step}")
        reply = line[0]
        board.push(reply)
        if board.is_game_over():
            break
        moves = analyse_moves(engine, board.fen(), move_nodes)
        line_move = best_move(moves, white).uci
        steps.append(ComboStep(step, reply.uci(), board.fen(), line_move, moves))
        board.push_uci(line_move)
    tail = _evaluate(engine, board, 0, nodes, game).pv
    return Combination(1 + len(steps), steps, tail)


def fen_before(moves: list[str], ply: int) -> str:
    """The position before move `ply` of a Game from the standard start."""
    board = chess.Board()
    for uci in moves[:ply]:
        board.push_uci(uci)
    return board.fen()
