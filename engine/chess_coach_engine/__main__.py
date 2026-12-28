"""python -m chess_coach_engine: the Stockfish worker.

Environment: DATABASE_URL (no password on the infra path), DATABASE_PASSWORD_FILE (read on every
new connection), ENGINE_PROCESSES (default 4: one Stockfish and one connection each, plus one
connection for heartbeat and sweep), STOCKFISH_PATH, CONTRACT_SQL_DIR, and SENTRY_DSN (optional:
ERROR lines go to GlitchTip).

SIGTERM finishes nothing: the process exits at once and the sweep of the next worker requeues
the jobs it held (queue.survives-restart). Results are written in one transaction, so a job cut
off part-way leaves no rows behind.
"""

from __future__ import annotations

import logging
import os
import signal
import sys
import threading
from pathlib import Path
from types import FrameType

from . import log as json_log
from .queue import claim_sql
from .worker import Worker

log = logging.getLogger("chess_coach_engine")


def main() -> int:
    json_log.setup()
    url = os.environ.get("DATABASE_URL")
    if not url:
        log.error("DATABASE_URL is not set")
        return 2
    password_file = os.environ.get("DATABASE_PASSWORD_FILE")
    worker = Worker(
        database_url=url,
        password_file=Path(password_file) if password_file else None,
        processes=int(os.environ.get("ENGINE_PROCESSES", "4")),
        sql=claim_sql(),
    )
    stopped = threading.Event()

    def on_signal(signum: int, frame: FrameType | None) -> None:
        stopped.set()

    signal.signal(signal.SIGTERM, on_signal)
    signal.signal(signal.SIGINT, on_signal)
    worker.start()
    log.info("engine worker started", extra={"engine.processes": worker.processes})
    while not stopped.wait(1.0):
        pass
    log.info("engine worker stopping; running jobs are left for the sweep")
    sys.stdout.flush()
    # Exit without waiting for searches in flight. Each Stockfish reads end-of-file on its
    # input once its search ends, and quits.
    os._exit(0)


if __name__ == "__main__":
    sys.exit(main())
