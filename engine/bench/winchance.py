"""The lichess win chance and the Mistake rule, for the fixture and benchmark scripts only. The
app's copy, src/domain/win-chance.ts and src/domain/mistakes.ts, is the one that counts; the
worker never applies thresholds."""

from __future__ import annotations

import math

from chess_coach_engine.analyse import PositionEval

MISTAKE_LOSS = 10


def win(e: PositionEval, pov_white: bool) -> float:
    """Win chance of `pov` in points; cp clamped to 1000, a mate as 1000, mate 0 as mated."""
    white_to_move = e.ply % 2 == 0
    if e.mate is not None:
        if e.mate == 0:
            white = -1000 if white_to_move else 1000
        else:
            white = 1000 if e.mate > 0 else -1000
    else:
        white = max(-1000, min(1000, e.cp or 0))
    cp = white if pov_white else -white
    return 50 + 50 * (2 / (1 + math.exp(-0.00368208 * cp)) - 1)


def loss(before: PositionEval, after: PositionEval) -> float:
    """Points of win chance the move at `before.ply` lost for the side that played it."""
    mover_white = before.ply % 2 == 0
    return win(before, mover_white) - win(after, mover_white)


def mistake_plies(
    evals: list[PositionEval], colour: str | None = None, at_least: float = MISTAKE_LOSS
) -> list[int]:
    """Plies whose move lost `at_least` (MISTAKE_LOSS) or more points for the side that played
    it; only `colour`'s moves ('white' or 'black') when given."""
    out = []
    for ply in range(len(evals) - 1):
        mover_white = ply % 2 == 0
        if colour is not None and mover_white != (colour == "white"):
            continue
        if loss(evals[ply], evals[ply + 1]) >= at_least:
            out.append(ply)
    return out
