#!/usr/bin/env bash
set -euo pipefail

# Resolve symlink so SCRIPT_DIR always points to the app directory
SOURCE="${BASH_SOURCE[0]}"
while [ -L "$SOURCE" ]; do
  DIR="$(cd -P "$(dirname "$SOURCE")" && pwd)"
  SOURCE="$(readlink "$SOURCE")"
  [[ "$SOURCE" != /* ]] && SOURCE="$DIR/$SOURCE"
done
SCRIPT_DIR="$(cd -P "$(dirname "$SOURCE")" && pwd)"

if [ $# -lt 1 ]; then
  echo "Usage: paper-studio <path/to/document.qmd>"
  exit 1
fi

# Resolve target path relative to the caller's current working directory
TARGET_QMD="$(realpath -m "$1")"
LOG_FILE="$SCRIPT_DIR/studio.log"
PID_FILE="$SCRIPT_DIR/.studio.pid"

fuser -k 4200/tcp 4201/tcp 4202/tcp >/dev/null 2>&1 || true
sleep 0.3

nohup node "$SCRIPT_DIR/studio.mjs" "$TARGET_QMD" > "$LOG_FILE" 2>&1 </dev/null &
STUDIO_PID=$!
echo "$STUDIO_PID" > "$PID_FILE"
disown "$STUDIO_PID" 2>/dev/null || true

echo "Starting Paper Studio for $TARGET_QMD (PID $STUDIO_PID). Logs: $LOG_FILE"
for _ in $(seq 1 40); do
  if curl -s -o /dev/null http://127.0.0.1:4200/__studio_render_mtime; then
    break
  fi
  sleep 0.5
done

if command -v xdg-open >/dev/null 2>&1; then
  nohup xdg-open "http://127.0.0.1:4200" >/dev/null 2>&1 </dev/null &
fi

echo "Running at http://127.0.0.1:4200 (use the toolbar Stop button or 'curl -X POST http://127.0.0.1:4201/shutdown' to stop)."
