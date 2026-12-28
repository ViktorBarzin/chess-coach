"""Log lines: an ERROR line reaches GlitchTip when SENTRY_DSN is set (queue.gives-up)."""

from __future__ import annotations

import logging

import pytest
import sentry_sdk

from chess_coach_engine import log as json_log


def test_queue_gives_up_error_lines_are_sent_to_glitchtip(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("SENTRY_DSN", "https://key@glitchtip.example.test/1")
    json_log.setup()
    sent: list[object] = []
    client = sentry_sdk.get_client()
    monkeypatch.setattr(client.transport, "capture_envelope", sent.append)
    try:
        logging.getLogger("chess_coach_engine.queue").info("claimed")
        assert sent == []
        logging.getLogger("chess_coach_engine.queue").error("engine job failed")
        events = [
            item.payload.json
            for envelope in sent
            for item in envelope.items
            if item.type == "event"
        ]
        assert [e["logentry"]["message"] for e in events] == ["engine job failed"]
    finally:
        client.close()
        sentry_sdk.init()
