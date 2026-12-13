#!/usr/bin/env bash
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
URL="http://127.0.0.1:4200"

cd "$APP_DIR"
node scripts/check-env.mjs

if [ ! -f "$APP_DIR/app/dist/bundle.js" ]; then
  npm run build
fi

if ! curl -sf "$URL/" >/dev/null 2>&1; then
  nohup node "$APP_DIR/studio.mjs" >/tmp/qps-studio.log 2>&1 &
  for _ in $(seq 1 30); do
    curl -sf "$URL/" >/dev/null 2>&1 && break
    sleep 0.2
  done
fi

xdg-open "$URL" >/dev/null 2>&1 &
