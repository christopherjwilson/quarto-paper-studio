// app/src/table-editor.js
// Visual editor for Markdown (Pandoc) pipe tables in Quarto (.qmd) documents.
//
// Pure parse/serialize helpers (splitTableRow, parsePipeTable,
// serializePipeTable, findTableBlockAtPos) are DOM-free so they can be unit
// checked in Node. openTableEditorModal is the DOM modal, modelled on
// mermaid-designer.js: the caller captures {from, to} / insertion point and
// applies the serialized Markdown via a single CodeMirror dispatch on save.

const ALIGN_VALUES = ["default", "left", "center", "right"];

// Split one pipe-table line into trimmed cell values. Respects escaped pipes
// (\| becomes a literal | in the cell value) and pipes inside code spans
// (`a|b` stays one cell). Leading/trailing border pipes are optional.
export function splitTableRow(lineText) {
  let s = String(lineText ?? "").trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|")) {
    let backslashes = 0;
    for (let i = s.length - 2; i >= 0 && s[i] === "\\"; i--) backslashes++;
    if (backslashes % 2 === 0) s = s.slice(0, -1);
  }

  const cells = [];
  let cur = "";
  let codeTicks = 0; // 0 = not in a code span, otherwise the opening run length
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (ch === "\\" && i + 1 < s.length && s[i + 1] === "|") {
      cur += "|";
      i += 2;
      continue;
    }
    if (ch === "`") {
      let j = i;
      while (j < s.length && s[j] === "`") j++;
      const run = j - i;
      if (codeTicks === 0) codeTicks = run;
      else if (run === codeTicks) codeTicks = 0;
      cur += s.slice(i, j);
      i = j;
      continue;
    }
    if (ch === "|" && codeTicks === 0) {
      cells.push(cur.trim());
      cur = "";
      i++;
      continue;
    }
    cur += ch;
    i++;
  }
  cells.push(cur.trim());
  return cells;
}

export function isTableSeparatorLine(lineText) {
  const t = String(lineText ?? "").trim();
  if (!t.includes("-") || !t.includes("|")) return false;
  const cells = splitTableRow(t);
  return cells.length > 0 && cells.every((c) => /^:?-+:?$/.test(c));
}

export function parseTableAlignCell(cell) {
  const c = String(cell ?? "").trim();
  const left = c.startsWith(":");
  const right = c.endsWith(":");
  if (left && right && c.length > 1) return "center";
  if (right) return "right";
  if (left) return "left";
  return "default";
}

function formatAlignCell(align, width) {
  const w = Math.max(3, width);
  switch (align) {
    case "left": return ":" + "-".repeat(w - 1);
    case "center": return ":" + "-".repeat(w - 2) + ":";
    case "right": return "-".repeat(w - 1) + ":";
    default: return "-".repeat(w);
  }
}

function escapeCellValue(value) {
  return String(value ?? "").replace(/\s*\n\s*/g, " ").replace(/\|/g, "\\|").trim();
}

function splitCaption(content, state) {
  const m = content.match(/^(.*?)\s*(\{[^{}]*\})\s*$/);
  if (m) {
    state.caption = m[1].trim();
    state.captionAttrs = m[2].trim();
  } else {
    state.caption = content.trim();
    state.captionAttrs = "";
  }
}

// Parse a complete pipe table (header + separator + rows + optional caption
// line). Returns null when the text is not a well-formed table so callers can
// fall back to editing the raw source instead of rewriting it lossily.
export function parsePipeTable(blockText) {
  const lines = String(blockText ?? "").replace(/\r\n/g, "\n").split("\n");
  // Drop trailing blank lines (findTableBlockAtPos does not include them,
  // but be liberal for direct callers).
  while (lines.length && lines[lines.length - 1].trim() === "") lines.pop();
  if (lines.length < 2) return null;

  const headers = splitTableRow(lines[0]);
  if (!headers.length || !isTableSeparatorLine(lines[1])) return null;
  const alignCells = splitTableRow(lines[1]);

  const rawRows = [];
  let idx = 2;
  for (; idx < lines.length; idx++) {
    const line = lines[idx];
    if (line.trim() === "" || !line.includes("|")) break;
    rawRows.push(splitTableRow(line));
  }

  const state = {
    headers: [...headers],
    aligns: alignCells.map(parseTableAlignCell),
    rows: rawRows,
    caption: "",
    captionAttrs: "",
    captionPrefix: ":",
    blankBeforeCaption: false
  };

  // Optional caption: first non-blank remaining line must be `-caption`
  // (`: text {#tbl-…}` or `Table: text {#tbl-…}`); anything else is bail-out.
  let rest = idx;
  let sawBlank = false;
  while (rest < lines.length && lines[rest].trim() === "") {
    sawBlank = true;
    rest++;
  }
  if (rest < lines.length) {
    const trimmed = lines[rest].trim();
    const colonCap = trimmed.match(/^:(?!:)\s*(.*)$/);
    const tableCap = trimmed.match(/^Table:\s*(.*)$/i);
    if (colonCap) {
      state.captionPrefix = ":";
      state.blankBeforeCaption = sawBlank;
      splitCaption(colonCap[1], state);
    } else if (tableCap) {
      state.captionPrefix = "Table:";
      state.blankBeforeCaption = sawBlank;
      splitCaption(tableCap[1], state);
    } else {
      return null;
    }
    // Anything after the caption line is not part of the table.
    if (lines.slice(rest + 1).some((l) => l.trim() !== "")) return null;
  }

  // Normalise widths: preserve extra cells from ragged rows by extending the
  // header instead of dropping data, and pad short rows with empty cells.
  const colCount = Math.max(1, state.headers.length, state.aligns.length, ...state.rows.map((r) => r.length));
  while (state.headers.length < colCount) state.headers.push(`Column ${state.headers.length + 1}`);
  while (state.aligns.length < colCount) state.aligns.push("default");
  state.rows = state.rows.map((r) => {
    const row = [...r];
    while (row.length < colCount) row.push("");
    return row;
  });
  return state;
}

export function defaultTableState() {
  return {
    headers: ["Column 1", "Column 2", "Column 3"],
    aligns: ["default", "default", "default"],
    rows: [["", "", ""], ["", "", ""]],
    caption: "",
    captionAttrs: "",
    captionPrefix: ":",
    blankBeforeCaption: false
  };
}

// Serialize editor state back to a pipe table, padding columns so the source
// stays readable. Literal pipes in cells are escaped as \|.
export function serializePipeTable(state) {
  const headers = [...(state.headers ?? [])];
  const aligns = [...(state.aligns ?? [])];
  const rows = (state.rows ?? []).map((r) => [...r]);
  const colCount = Math.max(1, headers.length, aligns.length, ...rows.map((r) => r.length));
  while (headers.length < colCount) headers.push("");
  while (aligns.length < colCount) aligns.push("default");
  const normRows = rows.map((r) => {
    const row = [...r];
    while (row.length < colCount) row.push("");
    return row.slice(0, colCount);
  });

  const escHeaders = headers.map(escapeCellValue);
  const escRows = normRows.map((r) => r.map(escapeCellValue));
  const widths = headers.map((_, c) =>
    Math.max(3, escHeaders[c].length, ...escRows.map((r) => r[c].length)));

  const formatRow = (cells) => `| ${cells.map((c, i) => c.padEnd(widths[i])).join(" | ")} |`;
  const lines = [
    formatRow(escHeaders),
    `| ${widths.map((w, i) => formatAlignCell(aligns[i], w)).join(" | ")} |`,
    ...escRows.map(formatRow)
  ];

  const caption = String(state.caption ?? "").trim();
  let attrs = String(state.captionAttrs ?? "").trim();
  if (attrs && !(/^\{[^{}]*\}$/.test(attrs))) attrs = `{${attrs.replace(/^\{|\}$/g, "")}}`;
  if (caption || attrs) {
    const prefix = state.captionPrefix === "Table:" ? "Table:" : ":";
    const capLine = `${prefix} ${caption}${caption && attrs ? " " : ""}${attrs}`.trimEnd();
    if (state.blankBeforeCaption) lines.push("");
    lines.push(capLine);
  }
  return lines.join("\n");
}

// Find the pipe table containing `pos` in docText. Fence-aware (tables inside
// fenced code are ignored) and includes the optional caption line in the
// returned range. Returns { from, to, blockText } or null.
export function findTableBlockAtPos(docText, pos) {
  const text = String(docText ?? "");
  const lines = text.split("\n");
  const starts = [];
  let offset = 0;
  for (const line of lines) {
    starts.push(offset);
    offset += line.length + 1;
  }

  // Skip YAML frontmatter.
  let startLine = 0;
  if (lines[0]?.trim() === "---") {
    for (let i = 1; i < lines.length; i++) {
      if (lines[i].trim() === "---" || lines[i].trim() === "...") {
        startLine = i + 1;
        break;
      }
    }
  }

  const captionOf = (idx) => {
    if (idx >= lines.length) return -1;
    const t = lines[idx].trim();
    return (/^:(?!:)\s*\S/.test(t) || /^Table:\s*\S/i.test(t)) ? idx : -1;
  };

  let inFence = false;
  let i = startLine;
  while (i < lines.length) {
    const line = lines[i];
    if (/^\s{0,3}(`{3,}|~{3,})/.test(line)) {
      inFence = !inFence;
      i++;
      continue;
    }
    if (
      !inFence &&
      line.includes("|") &&
      i + 1 < lines.length &&
      isTableSeparatorLine(lines[i + 1])
    ) {
      let endLine = i + 1;
      while (
        endLine + 1 < lines.length &&
        lines[endLine + 1].trim() !== "" &&
        lines[endLine + 1].includes("|")
      ) {
        endLine++;
      }
      let finalLine = endLine;
      const capNow = captionOf(endLine + 1);
      if (capNow !== -1) {
        finalLine = capNow;
      } else if (endLine + 1 < lines.length && lines[endLine + 1].trim() === "") {
        const capLater = captionOf(endLine + 2);
        if (capLater !== -1) finalLine = capLater;
      }

      const from = starts[i];
      const to = starts[finalLine] + lines[finalLine].length;
      if (pos >= from && pos <= to) {
        return { from, to, blockText: text.slice(from, to) };
      }
      i = finalLine + 1;
      continue;
    }
    i++;
  }
  return null;
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function makeIconButton(label, title, onClick, className = "qps-table-icon-btn") {
  const btn = el("button", className, label);
  btn.type = "button";
  btn.title = title;
  btn.setAttribute("aria-label", title);
  btn.addEventListener("click", onClick);
  return btn;
}

// Modal grid editor. `initialBlock` empty opens a blank starter table.
// Returns true when a table was opened, false when initialBlock could not be
// parsed (caller should surface a fallback message).
export function openTableEditorModal({ initialBlock = "", saveLabel = "Apply & Save", onSave } = {}) {
  const state = initialBlock ? parsePipeTable(initialBlock) : defaultTableState();
  if (!state) return false;

  document.getElementById("qps-table-modal")?.remove();

  const overlay = el("div", "qps-table-modal-overlay");
  overlay.id = "qps-table-modal";

  const dialog = el("div", "qps-table-modal-dialog");
  dialog.setAttribute("role", "dialog");
  dialog.setAttribute("aria-label", "Table editor");

  const topBar = el("div", "qps-table-modal-topbar");
  topBar.appendChild(el("strong", null, "Table Editor"));
  const topBtns = el("div", "qps-table-modal-topbtns");
  const cancelBtn = el("button", "qps-table-btn qps-table-btn-secondary", "Cancel");
  cancelBtn.type = "button";
  const saveBtn = el("button", "qps-table-btn qps-table-btn-primary", saveLabel);
  saveBtn.type = "button";
  topBtns.append(cancelBtn, saveBtn);
  topBar.appendChild(topBtns);

  const body = el("div", "qps-table-modal-body");

  const toolbar = el("div", "qps-table-modal-toolbar");
  const addRowBtn = el("button", "qps-table-btn qps-table-btn-success", "+ Add Row");
  addRowBtn.type = "button";
  const addColBtn = el("button", "qps-table-btn qps-table-btn-success", "+ Add Column");
  addColBtn.type = "button";
  const hint = el("span", "qps-table-modal-hint", "Tab moves between cells · literal | characters are escaped automatically");
  toolbar.append(addRowBtn, addColBtn, hint);

  const gridWrap = el("div", "qps-table-grid-wrap");

  const captionRow = el("div", "qps-table-caption-row");
  const captionLabel = el("label", "qps-table-caption-label", "Caption");
  const captionInput = el("input", "qps-table-input qps-table-caption-input");
  captionInput.type = "text";
  captionInput.value = state.caption || "";
  captionInput.placeholder = "Optional table caption";
  captionLabel.appendChild(captionInput);
  const attrsLabel = el("label", "qps-table-caption-label qps-table-attrs-label", "Label");
  const attrsInput = el("input", "qps-table-input qps-table-attrs-input");
  attrsInput.type = "text";
  attrsInput.value = state.captionAttrs || "";
  attrsInput.placeholder = "{#tbl-my-table}";
  attrsInput.title = "Optional trailing attributes, e.g. {#tbl-my-table}";
  attrsLabel.appendChild(attrsInput);
  captionRow.append(captionLabel, attrsLabel);

  const previewLabel = el("label", "qps-table-preview-label", "Markdown preview");
  const preview = el("textarea", "qps-table-preview");
  preview.readOnly = true;
  preview.rows = 6;
  previewLabel.appendChild(preview);

  body.append(toolbar, gridWrap, captionRow, previewLabel);
  dialog.append(topBar, body);
  overlay.appendChild(dialog);
  document.body.appendChild(overlay);

  let closed = false;
  const onKeydown = (e) => {
    if (e.key === "Escape") close();
  };
  function close() {
    if (closed) return;
    closed = true;
    document.removeEventListener("keydown", onKeydown, true);
    overlay.remove();
  }
  document.addEventListener("keydown", onKeydown, true);

  function refreshPreview() {
    state.caption = captionInput.value;
    state.captionAttrs = attrsInput.value;
    preview.value = serializePipeTable(state);
  }

  // Rebuilds the grid DOM from state. Structural edits (add/delete/move)
  // call this; cell typing updates state directly and only refreshes preview.
  function rebuild(focusTarget = null) {
    gridWrap.innerHTML = "";
    const colCount = state.headers.length;
    const table = el("table", "qps-table-grid");

    const thead = el("thead");
    const headRow = el("tr");
    state.headers.forEach((header, c) => {
      const th = el("th");
      const headInput = el("input", "qps-table-input qps-table-header-input");
      headInput.type = "text";
      headInput.value = header;
      headInput.placeholder = `Column ${c + 1}`;
      headInput.setAttribute("aria-label", `Column ${c + 1} header`);
      if (focusTarget?.kind === "header" && focusTarget.index === c) headInput.dataset.autofocus = "1";
      headInput.addEventListener("input", () => {
        state.headers[c] = headInput.value;
        refreshPreview();
      });

      const headControls = el("div", "qps-table-col-controls");
      const alignSel = el("select", "qps-table-select");
      alignSel.setAttribute("aria-label", `Column ${c + 1} alignment`);
      for (const value of ALIGN_VALUES) {
        const opt = el("option", null, value === "default" ? "Default" : value[0].toUpperCase() + value.slice(1));
        opt.value = value;
        if ((state.aligns[c] || "default") === value) opt.selected = true;
        alignSel.appendChild(opt);
      }
      alignSel.addEventListener("change", () => {
        state.aligns[c] = alignSel.value;
        refreshPreview();
      });
      const delColBtn = makeIconButton("×", `Delete column ${c + 1}`, () => {
        if (state.headers.length <= 1) return;
        state.headers.splice(c, 1);
        state.aligns.splice(c, 1);
        state.rows.forEach((r) => r.splice(c, 1));
        rebuild({ kind: "header", index: Math.max(0, c - 1) });
        refreshPreview();
      });
      headControls.append(alignSel, delColBtn);
      th.append(headInput, headControls);
      headRow.appendChild(th);
    });
    const headActionTh = el("th", "qps-table-actions-cell", "");
    headActionTh.setAttribute("aria-hidden", "true");
    headRow.appendChild(headActionTh);
    thead.appendChild(headRow);
    table.appendChild(thead);

    const tbody = el("tbody");
    state.rows.forEach((row, r) => {
      const tr = el("tr");
      row.forEach((cell, c) => {
        const td = el("td");
        const input = el("input", "qps-table-input qps-table-cell-input");
        input.type = "text";
        input.value = cell;
        input.setAttribute("aria-label", `Row ${r + 1}, column ${c + 1}`);
        if (focusTarget?.kind === "cell" && focusTarget.row === r && focusTarget.col === c) {
          input.dataset.autofocus = "1";
        }
        input.addEventListener("input", () => {
          state.rows[r][c] = input.value;
          refreshPreview();
        });
        td.appendChild(input);
        tr.appendChild(td);
      });

      const actionsTd = el("td", "qps-table-actions-cell");
      const upBtn = makeIconButton("↑", `Move row ${r + 1} up`, () => {
        if (r === 0) return;
        [state.rows[r - 1], state.rows[r]] = [state.rows[r], state.rows[r - 1]];
        rebuild({ kind: "cell", row: r - 1, col: 0 });
        refreshPreview();
      });
      const downBtn = makeIconButton("↓", `Move row ${r + 1} down`, () => {
        if (r >= state.rows.length - 1) return;
        [state.rows[r + 1], state.rows[r]] = [state.rows[r], state.rows[r + 1]];
        rebuild({ kind: "cell", row: r + 1, col: 0 });
        refreshPreview();
      });
      const delRowBtn = makeIconButton("×", `Delete row ${r + 1}`, () => {
        state.rows.splice(r, 1);
        rebuild({ kind: "cell", row: Math.min(r, Math.max(0, state.rows.length - 1)), col: 0 });
        refreshPreview();
      });
      actionsTd.append(upBtn, downBtn, delRowBtn);
      tr.appendChild(actionsTd);
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    gridWrap.appendChild(table);

    if (focusTarget) {
      const target = gridWrap.querySelector("[data-autofocus='1']");
      if (target) {
        target.focus();
        if (typeof target.select === "function") target.select();
      }
    }
  }

  addRowBtn.addEventListener("click", () => {
    state.rows.push(new Array(state.headers.length).fill(""));
    rebuild({ kind: "cell", row: state.rows.length - 1, col: 0 });
    refreshPreview();
  });
  addColBtn.addEventListener("click", () => {
    const c = state.headers.length;
    state.headers.push(`Column ${c + 1}`);
    state.aligns.push("default");
    state.rows.forEach((r) => r.push(""));
    rebuild({ kind: "header", index: c });
    refreshPreview();
  });
  captionInput.addEventListener("input", refreshPreview);
  attrsInput.addEventListener("input", refreshPreview);

  cancelBtn.addEventListener("click", close);
  overlay.addEventListener("mousedown", (e) => {
    if (e.target === overlay) close();
  });
  saveBtn.addEventListener("click", async () => {
    const markdown = serializePipeTable({ ...state, caption: captionInput.value, captionAttrs: attrsInput.value });
    close();
    if (onSave) await onSave(markdown);
  });

  rebuild();
  refreshPreview();
  const firstInput = gridWrap.querySelector(".qps-table-header-input");
  if (firstInput) firstInput.focus();
  return true;
}
