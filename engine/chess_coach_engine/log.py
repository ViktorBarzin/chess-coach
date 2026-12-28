"""JSON log lines on stdout with the stack's OpenTelemetry field names (app-stack docs/stack.md,
"Logs, metrics and telemetry"). When SENTRY_DSN is set, each ERROR line is also sent to GlitchTip
as an event, as the Bun pods send theirs (queue.gives-up)."""

from __future__ import annotations

import json
import logging
import os
import sys
import traceback
from datetime import UTC, datetime

import sentry_sdk
from sentry_sdk.integrations.logging import LoggingIntegration

SEVERITY_NUMBER = {"DEBUG": 5, "INFO": 9, "WARN": 13, "ERROR": 17, "FATAL": 21}
# The attributes every LogRecord has; anything else came in through `extra=`.
_STANDARD = set(vars(logging.LogRecord("", 0, "", 0, "", None, None))) | {"message", "asctime"}


class JsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        severity = {"WARNING": "WARN", "CRITICAL": "FATAL"}.get(record.levelname, record.levelname)
        payload: dict[str, object] = {
            "timestamp": datetime.fromtimestamp(record.created, UTC).isoformat(
                timespec="milliseconds"
            ),
            "severity_text": severity,
            "severity_number": SEVERITY_NUMBER.get(severity, 9),
            "body": record.getMessage(),
            "logger.name": record.name,
            "service.name": "chess-coach-engine",
            "service.version": os.environ.get("SERVICE_VERSION", "dev"),
        }
        payload.update({k: v for k, v in vars(record).items() if k not in _STANDARD})
        if record.exc_info and record.exc_info[1] is not None:
            exc = record.exc_info[1]
            payload["exception.type"] = type(exc).__name__
            payload["exception.message"] = str(exc)
            payload["exception.stacktrace"] = "".join(traceback.format_exception(exc))
        return json.dumps(payload, default=str)


def setup(level: int = logging.INFO) -> None:
    handler = logging.StreamHandler(sys.stdout)
    handler.setFormatter(JsonFormatter())
    root = logging.getLogger()
    root.handlers[:] = [handler]
    root.setLevel(level)
    dsn = os.environ.get("SENTRY_DSN")
    if dsn:
        sentry_sdk.init(
            dsn=dsn,
            release=os.environ.get("SERVICE_VERSION", "dev"),
            # ERROR records become GlitchTip events; nothing else is sent.
            integrations=[LoggingIntegration(level=None, event_level=logging.ERROR)],
        )
