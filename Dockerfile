FROM python:3.12-slim

COPY --from=ghcr.io/astral-sh/uv:0.12 /uv /usr/local/bin/uv

ENV UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_NO_CACHE=1 \
    PATH="/app/.venv/bin:$PATH" \
    PYTHONUNBUFFERED=1

WORKDIR /app

COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev

RUN useradd --create-home --uid 1000 --shell /usr/sbin/nologin app \
    && mkdir -p /app/web/maquette/tiles

COPY backend ./backend
COPY migrations ./migrations
COPY web ./web

USER app

EXPOSE 8000

# Au-delà de 200 requêtes simultanées, l'API répond 503 plutôt que de s'écrouler.
CMD ["uvicorn", "backend.main:app", "--host", "0.0.0.0", "--port", "8000", \
     "--limit-concurrency", "200", "--timeout-keep-alive", "75", "--no-server-header"]
