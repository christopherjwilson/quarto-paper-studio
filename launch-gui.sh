#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TEMPLATE_DIR="$SCRIPT_DIR/templates"

if ! command -v zenity >/dev/null 2>&1; then
  echo "Error: zenity is required. Install it with: sudo apt install zenity" >&2
  exit 1
fi

CHOICE=$(zenity --list \
  --title="Quarto Paper Studio" \
  --text="Choose an action:" \
  --radiolist \
  --column="" --column="Action" \
  TRUE "Open Existing Document" \
  FALSE "Create Blank Document" \
  FALSE "Create from Template" \
  --width=360 --height=230 2>/dev/null) || exit 0

TARGET_FILE=""

if [ "$CHOICE" = "Open Existing Document" ]; then
  TARGET_FILE=$(zenity --file-selection \
    --title="Open Quarto Document" \
    --filename="$HOME/Documents/" \
    --file-filter="Quarto Documents (*.qmd) | *.qmd" \
    --file-filter="All Files | *" 2>/dev/null) || exit 0

elif [ "$CHOICE" = "Create Blank Document" ]; then
  TARGET_FILE=$(zenity --file-selection \
    --save \
    --confirm-overwrite \
    --title="Save New Blank Quarto Document" \
    --filename="$HOME/Documents/untitled.qmd" \
    --file-filter="Quarto Documents (*.qmd) | *.qmd" 2>/dev/null) || exit 0
  [[ "$TARGET_FILE" != *.qmd ]] && TARGET_FILE="${TARGET_FILE}.qmd"

  mkdir -p "$(dirname "$TARGET_FILE")"
  DOC_TITLE="$(basename "$TARGET_FILE" .qmd | tr '_-' ' ')"
  cat <<QMD > "$TARGET_FILE"
---
title: "${DOC_TITLE}"
format:
  html:
    theme: cosmo
    html-math-method: katex
---

QMD

elif [ "$CHOICE" = "Create from Template" ]; then
  mapfile -t TEMPLATES < <(find "$TEMPLATE_DIR" -maxdepth 1 -name '*.qmd' -printf '%f\n' | sort)
  if [ "${#TEMPLATES[@]}" -eq 0 ]; then
    zenity --error --text="No .qmd templates found in $TEMPLATE_DIR" 2>/dev/null
    exit 1
  fi

  SELECTED_TEMPLATE=$(zenity --list \
    --title="Select Template" \
    --text="Choose a template:" \
    --column="Template" \
    "${TEMPLATES[@]}" \
    --width=340 --height=240 2>/dev/null) || exit 0

  TARGET_FILE=$(zenity --file-selection \
    --save \
    --confirm-overwrite \
    --title="Save New Document From Template" \
    --filename="$HOME/Documents/${SELECTED_TEMPLATE}" \
    --file-filter="Quarto Documents (*.qmd) | *.qmd" 2>/dev/null) || exit 0
  [[ "$TARGET_FILE" != *.qmd ]] && TARGET_FILE="${TARGET_FILE}.qmd"

  mkdir -p "$(dirname "$TARGET_FILE")"
  cp "$TEMPLATE_DIR/$SELECTED_TEMPLATE" "$TARGET_FILE"
else
  exit 0
fi

[ -z "$TARGET_FILE" ] && exit 0

curl -s -X POST http://127.0.0.1:4201/shutdown >/dev/null 2>&1 || true
sleep 0.5

exec "$SCRIPT_DIR/launch-studio.sh" "$TARGET_FILE"
