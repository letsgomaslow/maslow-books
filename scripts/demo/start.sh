#!/usr/bin/env bash
# Starts the investor demo and opens it in the browser. Run ./scripts/demo/setup.sh once first.
# Uses its own data folder (~/maslow-demo-data), never a real books folder. Ctrl+C stops it.
#
#   ./scripts/demo/start.sh         port 5191
#   ./scripts/demo/start.sh 5195    another port (never 5180, the real app's)
set -euo pipefail

cd "$(dirname "$0")/../.."
PORT="${1:-5191}"
DATA="$HOME/maslow-demo-data"
URL="http://127.0.0.1:${PORT}"

[[ "$PORT" == "5180" ]] && { echo "5180 is the real app's port. Pick another, like 5191." >&2; exit 1; }
[[ -f apps/books-local/dist/index.html ]] || { echo "Run ./scripts/demo/setup.sh first." >&2; exit 1; }
if curl -fsS --max-time 2 "$URL" >/dev/null 2>&1; then
  echo "Something is already running on port ${PORT}. Open ${URL}, or pick another port: ./scripts/demo/start.sh 5195" >&2
  exit 1
fi

mkdir -p "$DATA"
touch "$DATA/no-env"
if ! curl -fsS --max-time 2 http://127.0.0.1:11434/api/version >/dev/null 2>&1; then
  echo "Note: Ollama isn't running, so the local model will say it can't connect. Open the Ollama app to fix that."
fi

# Open the browser once the server answers (DEMO_NO_BROWSER=1 skips it).
[[ -n "${DEMO_NO_BROWSER:-}" ]] || (
  for _ in $(seq 1 60); do
    if curl -fsS --max-time 1 "$URL" >/dev/null 2>&1; then
      if command -v open >/dev/null; then open "$URL"; elif command -v xdg-open >/dev/null; then xdg-open "$URL"; fi
      exit 0
    fi
    sleep 1
  done
) &

echo "Starting the demo at ${URL}  (Ctrl+C stops it)"
[[ -f "$DATA/model.txt" ]] && echo "In Settings › Connections › AI providers, pick the model: $(cat "$DATA/model.txt")"
cd apps/books-local
NODE_ENV=production BOOKS_PORT="$PORT" BOOKS_DATA_DIR="$DATA/books.db" BOOKS_SECRET_STORE=memory \
  BOOKS_MERCURY_ENV_FILE="$DATA/no-env" BOOKS_MERCURY_SCHEDULER=off BOOKS_AI_PROVIDERS=fake BOOKS_AI_LOCAL=on \
  exec node server/main.ts
