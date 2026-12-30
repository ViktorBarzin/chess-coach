"""outcome.new-game-confirmed-recall: does the new-Game search find the Mistakes a deep search
confirms?

Searches the same Games with a reference (default the 0003 search: 1,000,000 nodes, one thread)
and a candidate (default the new-Game search of docs/adr/0005: 2,000,000 nodes, 4 threads). Every
ply that either run put at a drop of --drop (8) or more points of win chance is searched again at
--confirm-nodes (5,000,000), both its positions, each alone in a new engine game with a fresh
hash, on one thread. The plies that lose 10 or more points there are the confirmed Mistakes (the
lichess rule). For each run it reports recall (share of confirmed Mistakes it finds) and extras
(its other Mistakes, as a share of the confirmed count). The target for the candidate is recall
>= 90% and extras <= 5% (spec 001). It also reports positions per second for each run, which
sets the minutes-left estimate's fallback and outcome.new-game-6min. Run it on a cluster node, not
in tests:

    cd engine && uv run python bench/recall.py --username <chess.com name> --games 16 \\
        --nodes 2000000 --threads 4 --confirm-nodes 5000000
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

from bench.winchance import MISTAKE_LOSS, loss, mistake_plies  # noqa: E402
from chess_coach_engine.analyse import (  # noqa: E402
    PositionEval,
    analyse_game,
    analyse_ply,
    engine_version,
    open_engine,
)
from chess_coach_engine.db import connect  # noqa: E402

Ply = tuple[str, int]  # (game id, ply)


@dataclass(frozen=True)
class BenchGame:
    id: str
    moves: list[str]
    colour: str | None  # the Player's colour; None scores both


@dataclass(frozen=True)
class Run:
    nodes: int
    threads: int
    mistakes: set[Ply]
    drops: set[Ply]  # plies at a drop of --drop or more: the ones to confirm
    rate: float  # positions per second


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


def search(games: list[BenchGame], nodes: int, threads: int, drop: float) -> Run:
    """Every Game at `nodes` on `threads`, as the worker searches it."""
    found: set[Ply] = set()
    dropped: set[Ply] = set()
    positions = 0
    start = time.monotonic()
    with open_engine() as engine:
        engine.configure({"Threads": threads})
        version = engine_version(engine)
        for g in games:
            evals = analyse_game(engine, g.moves, nodes)
            positions += len(evals)
            found |= {(g.id, ply) for ply in mistake_plies(evals, g.colour)}
            dropped |= {(g.id, ply) for ply in mistake_plies(evals, g.colour, at_least=drop)}
            print(f"  {nodes} nodes, {threads} threads: {g.id} done", file=sys.stderr)
    rate = positions / (time.monotonic() - start)
    print(
        f"{version}, {nodes} nodes, {threads} threads: {positions} positions at {rate:.1f}/s",
        file=sys.stderr,
    )
    return Run(nodes, threads, found, dropped, rate)


def confirm(games: list[BenchGame], plies: set[Ply], nodes: int) -> set[Ply]:
    """The plies of `plies` that lose MISTAKE_LOSS or more at `nodes`, each position searched
    alone with a fresh hash on one thread."""
    by_id = {g.id: g for g in games}
    cache: dict[Ply, PositionEval] = {}
    confirmed: set[Ply] = set()
    with open_engine() as engine:

        def at(game: BenchGame, ply: int) -> PositionEval:
            if (game.id, ply) not in cache:
                cache[(game.id, ply)] = analyse_ply(engine, game.moves, ply, nodes)
            return cache[(game.id, ply)]

        for game_id, ply in sorted(plies):
            g = by_id[game_id]
            if loss(at(g, ply), at(g, ply + 1)) >= MISTAKE_LOSS:
                confirmed.add((game_id, ply))
            print(f"  confirm {nodes} nodes: {game_id}:{ply}", file=sys.stderr)
    return confirmed


def score(run: Run, confirmed: set[Ply]) -> dict[str, object]:
    hits = run.mistakes & confirmed
    extras = run.mistakes - confirmed
    recall = len(hits) / len(confirmed) if confirmed else 1.0
    extra_share = len(extras) / len(confirmed) if confirmed else float(len(extras) > 0)
    return {
        "nodes": run.nodes,
        "threads": run.threads,
        "mistakes": len(run.mistakes),
        "recall": round(recall, 4),
        "extras": len(extras),
        "extra_share": round(extra_share, 4),
        "missed": sorted(f"{g}:{p}" for g, p in confirmed - run.mistakes),
        "extra": sorted(f"{g}:{p}" for g, p in extras),
        "positions_per_s": round(run.rate, 2),
        "meets_outcome": recall >= 0.90 and extra_share <= 0.05,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("files", nargs="*", help="Game files in contract fixture format")
    parser.add_argument("--username", help="read this username's newest Games from the database")
    parser.add_argument("--games", type=int, default=16)
    parser.add_argument("--reference-nodes", type=int, default=1_000_000)
    parser.add_argument("--reference-threads", type=int, default=1)
    parser.add_argument("--nodes", type=int, default=2_000_000)
    parser.add_argument("--threads", type=int, default=4)
    parser.add_argument("--confirm-nodes", type=int, default=5_000_000)
    parser.add_argument("--drop", type=float, default=8.0, help="points that send a ply to confirm")
    args = parser.parse_args()
    if bool(args.username) == bool(args.files):
        parser.error("give either --username or Game files")
    games = from_db(args.username, args.games) if args.username else from_files(args.files)

    reference = search(games, args.reference_nodes, args.reference_threads, args.drop)
    candidate = search(games, args.nodes, args.threads, args.drop)
    to_confirm = reference.drops | candidate.drops
    confirmed = confirm(games, to_confirm, args.confirm_nodes)
    print(
        json.dumps(
            {
                "games": len(games),
                "positions": sum(len(g.moves) + 1 for g in games),
                "confirm_nodes": args.confirm_nodes,
                "confirmed_plies_searched": len(to_confirm),
                "confirmed_mistakes": len(confirmed),
                "reference": score(reference, confirmed),
                "candidate": score(candidate, confirmed),
            },
            indent=2,
        )
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
