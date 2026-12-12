#!/usr/bin/env bash
set -euo pipefail

cd /home/chris/projects/quarto-paper-studio

if ! curl -sf http://127.0.0.1:4200/ >/dev/null 2>&1; then
  node studio.mjs >/tmp/qps-studio.log 2>&1 &
  for _ in $(seq 1 40); do
    if curl -sf http://127.0.0.1:4200/ >/dev/null 2>&1; then
      break
    fi
    sleep 0.25
  done
fi

exec google-chrome \
  --app=http://127.0.0.1:4200 \
  --class="QuartoPaperStudio" \
  --user-data-dir=/tmp/qps-chrome-profile
