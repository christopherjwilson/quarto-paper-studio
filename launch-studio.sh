#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TARGET_QMD="${1:-$SCRIPT_DIR/paper-template.qmd}"
LOG_FILE="$SCRIPT_DIR/studio.log"
PID_FILE="$SCRIPT_DIR/.studio.pid"

cd "$SCRIPT_DIR"

nohup node "$SCRIPT_DIR/studio.mjs" "$TARGET_QMD" > "$LOG_FILE" 2>&1 </dev/null &
STUDIO_PID=$!
echo "$STUDIO_PID" > "$PID_FILE"
disown "$STUDIO_PID" 2>/dev/null || true

echo "Starting Paper Studio (PID $STUDIO_PID). Logs: $LOG_FILE"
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
