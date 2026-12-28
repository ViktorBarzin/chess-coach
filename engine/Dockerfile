# The Stockfish worker: python -m chess_coach_engine. Build context: the repository root, so the
# image can carry contract/sql (engine/Dockerfile.dockerignore keeps the context small).
#
#   docker build -f engine/Dockerfile -t chess-coach-engine:local .

# --- stockfish: the official release binary, checked against the sha256 pinned in the script
FROM python:3.13-slim@sha256:8ecf205d1da0963036b80808e1d91b2a92c6eb305ecf9e663b5b4934e33d0f1f AS stockfish
RUN apt-get update \
 && apt-get install -y --no-install-recommends curl ca-certificates \
 && rm -rf /var/lib/apt/lists/*
COPY engine/scripts/fetch-stockfish.sh /fetch-stockfish.sh
RUN /fetch-stockfish.sh /opt/stockfish

# --- runtime
FROM python:3.13-slim@sha256:8ecf205d1da0963036b80808e1d91b2a92c6eb305ecf9e663b5b4934e33d0f1f

COPY --from=ghcr.io/astral-sh/uv:0.11.19@sha256:b46b03ddfcfbf8f547af7e9eaefdf8a39c8cebcba7c98858d3162bd28cf536f6 /uv /usr/local/bin/uv

# SERVICE_VERSION: the commit the image is built from; logs carry it as service.version.
ARG SERVICE_VERSION=dev
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy UV_PYTHON_DOWNLOADS=never \
    VIRTUAL_ENV=/app/.venv PATH=/app/.venv/bin:$PATH PYTHONUNBUFFERED=1 HOME=/tmp \
    STOCKFISH_PATH=/opt/stockfish/stockfish CONTRACT_SQL_DIR=/app/contract/sql \
    SERVICE_VERSION=${SERVICE_VERSION}

WORKDIR /app
COPY engine/pyproject.toml engine/uv.lock engine/.python-version ./
RUN uv sync --frozen --no-dev --no-install-project
COPY engine/chess_coach_engine ./chess_coach_engine
RUN uv sync --frozen --no-dev --no-editable

# Stockfish is GPL v3: the binary ships with its licence and where its source is.
COPY --from=stockfish /opt/stockfish/stockfish /opt/stockfish/Copying.txt /opt/stockfish/SOURCE.txt /opt/stockfish/
COPY contract/sql ./contract/sql

RUN groupadd -g 10001 engine && useradd -u 10001 -g 10001 -M -d /tmp -s /usr/sbin/nologin engine
USER 10001:10001
CMD ["python", "-m", "chess_coach_engine"]
