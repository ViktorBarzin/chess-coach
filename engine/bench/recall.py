"""outcome.new-game-mistake-recall: does a budget find the Mistakes a deeper search finds?

Analyses the same Games at a reference budget (default 1,000,000 nodes) and at the candidate
budget (default 200,000, the engine.nodes default; check a lower engine.deep_nodes with --nodes
before setting it), finds each Player's Mistakes with the lichess
rule, and reports recall (share of reference Mistakes the candidate also finds) and extras
(candidate Mistakes the reference does not have, as a share of the reference count). The target
is recall >= 95% and extras <= 5% (spec 001). It also reports positions per second at each
budget, which sets the Backfill estimate (research R1). Run it on a cluster node, not in tests:

    cd engine && uv run python bench/recall.py --username <chess.com name> --games 20
    cd engine && uv run python bench/recall.py ../contract/fixtures/games/*.json

With --username it reads the newest Games of that username from `game` (DATABASE_URL and
DATABASE_PASSWORD_FILE, as the worker) and scores only that username's moves; with files
(contract fixture format) it scores both colours.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import time
from dataclasses import dataclass
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from bench.winchance import mistake_plies  # noqa: E402
from chess_coach_engine.analyse import analyse_game, engine_version, open_engine  # noqa: E402
from chess_coach_engine.db import connect  # noqa: E402


@dataclass(frozen=True)
class BenchGame:
    id: str
    moves: list[str]
    colour: str | None  # the Player's colour; None scores both


def from_db(username: str, count: int) -> list[BenchGame]:
    password_file = os.environ.get("DATABASE_PASSWORD_FILE")
    with connect(os.environ["DATABASE_URL"], Path(password_file) if password_file else None) as c:
        rows = c.execute(
            """SELECT id, moves, CASE WHEN lower(white) = lower(%s) THEN 'white' ELSE 'black' END
               FROM game WHERE lower(white) = lower(%s) OR lower(black) = lower(%s)
               ORDER BY end_time DESC LIMIT %s""",
            (username, username, username, count),
        ).fetchall()
    return [BenchGame(r[0], list(r[1]), r[2]) for r in rows]


def from_files(paths: list[str]) -> list[BenchGame]:
    games = [json.loads(Path(p).read_text()) for p in paths]
    return [BenchGame(g["id"], g["moves"], None) for g in games]


def mistakes(games: list[BenchGame], nodes: int) -> tuple[set[tuple[str, int]], float]:
    """Every (game id, ply) Mistake at `nodes`, and positions searched per second."""
    found: set[tuple[str, int]] = set()
    positions = 0
    start = time.monotonic()
    with open_engine() as engine:
        version = engine_version(engine)
        for g in games:
            evals = analyse_game(engine, g.moves, nodes)
            positions += len(evals)
            found |= {(g.id, ply) for ply in mistake_plies(evals, g.colour)}
            print(f"  {nodes} nodes: {g.id} done", file=sys.stderr)
    rate = positions / (time.monotonic() - start)
    print(f"{version}, {nodes} nodes: {positions} positions at {rate:.1f}/s", file=sys.stderr)
    return found, rate


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("files", nargs="*", help="Game files in contract fixture format")
    parser.add_argument("--username", help="read this username's newest Games from the database")
    parser.add_argument("--games", type=int, default=20)
    parser.add_argument("--reference-nodes", type=int, default=1_000_000)
    parser.add_argument("--nodes", type=int, default=200_000)
    args = parser.parse_args()
    if bool(args.username) == bool(args.files):
        parser.error("give either --username or Game files")
    games = from_db(args.username, args.games) if args.username else from_files(args.files)

    reference, reference_rate = mistakes(games, args.reference_nodes)
    candidate, candidate_rate = mistakes(games, args.nodes)
    hits = reference & candidate
    extras = candidate - reference
    recall = len(hits) / len(reference) if reference else 1.0
    extra_share = len(extras) / len(reference) if reference else float(len(extras) > 0)
    print(
        json.dumps(
            {
                "games": len(games),
                "reference_nodes": args.reference_nodes,
                "nodes": args.nodes,
                "reference_mistakes": len(reference),
                "mistakes": len(candidate),
                "recall": round(recall, 4),
                "extras": len(extras),
                "extra_share": round(extra_share, 4),
                "missed": sorted(f"{g}:{p}" for g, p in reference - candidate),
                "extra": sorted(f"{g}:{p}" for g, p in extras),
                "positions_per_s": {
                    str(args.reference_nodes): round(reference_rate, 2),
                    str(args.nodes): round(candidate_rate, 2),
                },
                "meets_outcome": recall >= 0.95 and extra_share <= 0.05,
            },
            indent=2,
        )
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
