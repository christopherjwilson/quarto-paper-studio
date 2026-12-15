// app/src/rich-widgets.js
// Cursor-aware live rendering for citations, xrefs, headings, KaTeX math, code chunks, callouts, and tables.

import { Prec, RangeSetBuilder, StateEffect, StateField } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, WidgetType, keymap } from "@codemirror/view";
import katex from "katex";
import { isPlaceholderImage, unwrapMarkdownDest } from "./qmd-utils.js";
import { splitTableRow, isTableSeparatorLine as isTableSeparator, parseTableAlignCell } from "./table-editor.js";

export const setBibEntriesEffect = StateEffect.define();

export const bibEntriesField = StateField.define({
  create() {
    return new Map();
  },
  update(map, tr) {
    for (const effect of tr.effects) {
      if (effect.is(setBibEntriesEffect)) {
        const next = new Map();
        for (const entry of effect.value || []) {
          if (entry && entry.key) next.set(String(entry.key), entry);
        }
        return next;
      }
    }
    return map;
  }
});

// Map of chunk label -> rendered figure files (relative srcs like
// "doc_files/figure-html/fig-plot-1.png"), refreshed after each render.
export const setRenderedFiguresEffect = StateEffect.define();

export const renderedFiguresField = StateField.define({
  create() {
    return { figures: {}, stamp: 0 };
  },
  update(value, tr) {
    for (const effect of tr.effects) {
      if (effect.is(setRenderedFiguresEffect)) {
        return {
          figures: (effect.value && effect.value.figures) || {},
          stamp: (effect.value && effect.value.stamp) || 0
        };
      }
    }
    return value;
  }
});

function selectionOverlaps(selection, from, to) {
  for (const range of selection.ranges) {
    if (range.from <= to && range.to >= from) return true;
  }
  return false;
}

function getInnerEditPos(doc, from, to) {
  const firstLine = doc.lineAt(from);
  if (firstLine.to + 1 <= to) {
    return firstLine.to + 1;
  }
  return from;
}

function focusAndMeasure(view, anchor) {
  view.dispatch({ selection: { anchor }, scrollIntoView: true });
  view.focus();
  view.requestMeasure();
}

function getYamlEndLine(doc) {
  if (doc.lines < 2 || doc.line(1).text.trim() !== "---") return 0;
  for (let i = 2; i <= doc.lines; i++) {
    const t = doc.line(i).text.trim();
    if (t === "---" || t === "...") return i;
  }
  return 0;
}

function formatAuthorShort(authorStr) {
  if (!authorStr) return "Unknown";
  const authors = String(authorStr).split(/\s+and\s+/i).map((a) => a.trim()).filter(Boolean);
  const surname = (name) => {
    if (name.includes(",")) return name.split(",")[0].trim();
    const parts = name.split(/\s+/);
    return parts[parts.length - 1] || name;
  };
  if (authors.length === 1) return surname(authors[0]);
  if (authors.length === 2) return `${surname(authors[0])} & ${surname(authors[1])}`;
  return `${surname(authors[0])} et al.`;
}

function normalizeXrefId(rawId) {
  return String(rawId || "").replace(/^(sec|eq|fig|tbl)-/i, (_, p) => `${p.toLowerCase()}-`); }  function stripXrefPrefix(label) { return String(label || "").replace(/^(?:Section|Equation|Figure|Table)\s+/i, ""); }  function formatBracketRefOrCitation(raw, bibMap, xrefIndex) { const inner = raw.slice(1, -1).trim(); let matchedAny = false; const parts = inner.split(";").map((part) => { const m = part.trim().match(/^([^@]*?)(-?)@([a-zA-Z0-9_:-]+)(.*)$/); if (!m) return part.trim(); const prefix = m[1].trim(); const suppress = m[2] === "-"; const key = m[3]; const suffix = m[4].trim();  const xrefMatch = key.match(/^(sec|eq|fig|tbl)-([a-zA-Z0-9_-]+)$/i); if (xrefMatch) { const normKey = `${xrefMatch[1].toLowerCase()}-${xrefMatch[2]}`; const baseLabel = xrefIndex.get(normKey) || normKey; const core = suppress ? stripXrefPrefix(baseLabel) : baseLabel; matchedAny = true; const withPrefix = prefix ? `${prefix} ${core}` : core; return suffix ? `${withPrefix}${suffix.startsWith(",") ? "" : " "}${suffix}` : withPrefix;
    }

    const entry = bibMap.get(key);
    if (!entry) return part.trim();
    matchedAny = true;
    const yearStr = entry.year || "n.d.";
    const core = suppress ? yearStr : `${formatAuthorShort(entry.author)},${yearStr}`;
    const withPrefix = prefix ? `${prefix}${core}` : core;
    return suffix ? `${withPrefix}${suffix.startsWith(",") ? "" : " "}${suffix}` : withPrefix; }); return matchedAny ? `(${parts.join("; ")})` : null;
}

class CitationWidget extends WidgetType {
  constructor(text, pos) {
    super();
    this.text = text;
    this.pos = pos;
  }
  eq(other) {
    return other.text === this.text && other.pos === this.pos;
  }
  toDOM(view) {
    const span = document.createElement("span");
    span.className = "cm-rich-cite";
    span.textContent = this.text;
    span.title = "Click to edit citation";
    span.addEventListener("mousedown", (e) => {
      e.preventDefault();
      view.dispatch({ selection: { anchor: this.pos + 1 }, scrollIntoView: true });
      view.focus();
    });
    return span;
  }
  ignoreEvent() {
    return true;
  }
}

class SlideDivWidget extends WidgetType {
  constructor(variant, badge, body, pos) {
    super();
    this.variant = variant;
    this.badge = badge;
    this.body = body;
    this.pos = pos;
  }
  eq(other) {
    return (
      other.variant === this.variant &&
      other.badge === this.badge &&
      other.body === this.body &&
      other.pos === this.pos
    );
  }
  toDOM(view) {
    const wrap = document.createElement("div");
    wrap.className = `cm-rich-slidediv cm-rich-slidediv-${this.variant}`;
    wrap.title = "Click to edit fenced div";

    const hdr = document.createElement("div");
    hdr.className = "cm-rich-slidediv-hdr";
    const pill = document.createElement("span");
    pill.className = "cm-rich-slidediv-pill";
    pill.textContent = this.badge;
    hdr.appendChild(pill);
    wrap.appendChild(hdr);

    const content = document.createElement("div");
    content.className = "cm-rich-slidediv-body";
    content.textContent = this.body;
    wrap.appendChild(content);

    wrap.addEventListener("mousedown", (e) => {
      e.preventDefault();
      focusAndMeasure(view, this.pos);
    });
    return wrap;
  }
  ignoreEvent() {
    return true;
  }
}

class ImageBlockWidget extends WidgetType {
  constructor(alt, src, attrs, pos, end) {
    super();
    this.alt = alt;
    this.src = src;
    this.attrs = attrs;
    this.pos = pos;
    this.end = typeof end === "number" ? end : pos;
  }
  eq(other) {
    return other.alt === this.alt && other.src === this.src && other.attrs === this.attrs && other.pos === this.pos && other.end === this.end;
  }
  toDOM(view) {
    const wrap = document.createElement("div");
    wrap.className = "cm-rich-image-card";
    const placeholder = isPlaceholderImage(this.alt, this.src);
    wrap.title = placeholder
      ? "Placeholder image — choose Replace image… below, drop a file onto the card, or click to edit the Markdown"
      : "Click to edit image Markdown, or Replace image… to swap the file";

    // Encode each segment so paths with spaces (existing unsanitized
    // uploads) still resolve — the gateway decodeURIComponent()s them.
    const resolvedSrc = /^(?:https?:|data:|\/)/i.test(this.src)
      ? this.src
      : `/preview/${this.src.replace(/^\.?\//, "").split("/").map(encodeURIComponent).join("/")}`;

    const img = document.createElement("img");
    img.className = "cm-rich-image-preview";
    img.src = resolvedSrc;
    img.alt = this.alt || this.src;
    wrap.appendChild(img);

    const metaRow = document.createElement("div");
    metaRow.className = "cm-rich-image-meta-row";

    const meta = document.createElement("div");
    meta.className = "cm-rich-image-meta";
    const label = this.alt ? `${this.alt} (${this.src})` : this.src;
    meta.textContent = this.attrs ? `${label} · {${this.attrs}}` : label;
    metaRow.appendChild(meta);

    // Swapping the file in place must not mean hand-editing the Markdown
    // path (the old flow dropped the cursor into the raw `![alt](…)` line
    // and left Insert ▸ Image to insert a second image at the cursor).
    const replaceBtn = document.createElement("button");
    replaceBtn.type = "button";
    replaceBtn.className = "cm-rich-image-replace-btn" + (placeholder ? " is-placeholder" : "");
    replaceBtn.textContent = placeholder ? "Replace placeholder…" : "Replace image…";
    replaceBtn.title = "Upload a new image file in place of this one (alt text and attributes are kept)";
    replaceBtn.addEventListener("mousedown", (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
    replaceBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      window.dispatchEvent(new CustomEvent("qps:replace-image", {
        detail: { pos: this.pos, end: this.end, alt: this.alt, src: this.src, attrs: this.attrs }
      }));
    });
    metaRow.appendChild(replaceBtn);
    wrap.appendChild(metaRow);

    img.onerror = () => {
      img.style.display = "none";
      meta.textContent = `Missing image: ${this.src}`;
    };

    wrap.addEventListener("mousedown", (e) => {
      e.preventDefault();
      focusAndMeasure(view, this.pos);
    });
    // Dropping a file onto the card replaces this image in place.
    wrap.addEventListener("dragover", (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
    wrap.addEventListener("drop", (e) => {
      const file = e.dataTransfer?.files?.[0];
      if (!file || !file.type.startsWith("image/")) return;
      e.preventDefault();
      e.stopPropagation();
      window.dispatchEvent(new CustomEvent("qps:replace-image", {
        detail: { pos: this.pos, end: this.end, alt: this.alt, src: this.src, attrs: this.attrs, file }
      }));
    });
    return wrap;
  }
  ignoreEvent() {
    return true;
  }
}

class ColumnsLayoutWidget extends WidgetType {
  constructor(columns, pos) {
    super();
    this.columns = columns;
    this.pos = pos;
  }
  eq(other) {
    return other.pos === this.pos && JSON.stringify(other.columns) === JSON.stringify(this.columns);
  }
  toDOM(view) {
    const wrap = document.createElement("div");
    wrap.className = "cm-rich-columns";
    wrap.title = "Click a column to edit";

    const hdr = document.createElement("div");
    hdr.className = "cm-rich-columns-hdr";
    const widths = this.columns.map((c) => c.width || "auto");
    hdr.textContent = `Columns (${this.columns.length}) · ${widths.join(" / ")}`;
    wrap.appendChild(hdr);

    const grid = document.createElement("div");
    grid.className = "cm-rich-columns-grid";
    grid.style.gridTemplateColumns = this.columns
      .map((c) => (c.width && /^\d+(?:\.\d+)?%$/.test(c.width) ? `minmax(0, ${parseFloat(c.width)}fr)` : "minmax(0, 1fr)"))
      .join(" ");

    this.columns.forEach((col, idx) => {
      const card = document.createElement("div");
      card.className = "cm-rich-column-card";

      const colHdr = document.createElement("div");
      colHdr.className = "cm-rich-column-hdr";

      const nameSpan = document.createElement("span");
      nameSpan.textContent = `Column ${idx + 1}`;
      colHdr.appendChild(nameSpan);

      const badgesWrap = document.createElement("span");
      badgesWrap.className = "cm-rich-column-badges";

      const widthBadge = document.createElement("span");
      widthBadge.className = "cm-rich-column-width-pill";
      widthBadge.textContent = col.width || "auto";
      badgesWrap.appendChild(widthBadge);

      if (col.isEditable) {
        const editBadge = document.createElement("span");
        editBadge.className = "cm-rich-slidediv-pill";
        editBadge.textContent = "Editable";
        badgesWrap.appendChild(editBadge);
      }

      colHdr.appendChild(badgesWrap);
      card.appendChild(colHdr);

      const colBody = document.createElement("div");
      colBody.className = "cm-rich-column-body";
      colBody.textContent = col.body;
      card.appendChild(colBody);

      card.addEventListener("mousedown", (e) => {
        e.preventDefault();
        e.stopPropagation();
        view.dispatch({ selection: { anchor: col.pos }, scrollIntoView: true });
        view.focus();
      });
      grid.appendChild(card);
    });

    wrap.appendChild(grid);
    wrap.addEventListener("mousedown", (e) => {
      e.preventDefault();
      focusAndMeasure(view, this.pos);
    });
    return wrap;
  }
  ignoreEvent() {
    return true;
  }
}

function parseNestedColumns(doc, startLineNo, endLineNo) {
  const cols = [];
  let i = startLineNo + 1;
  while (i < endLineNo) {
    const line = doc.line(i);
    const m = line.text.trim().match(/^(:{3,})\s*(.*)$/);
    if (m && m[2] && /\.column\b/.test(m[2])) {
      const colAttrs = m[2].trim();
      const widthMatch = colAttrs.match(/width\s*=\s*["']?([^"'\s}]+)["']?/i);
      const isEditable = /\.editable\b/.test(colAttrs);

      let j = i + 1;
      let depth = 1;
      while (j < endLineNo) {
        const inner = doc.line(j).text.trim();
        if (/^:{3,}(?:\s+\S|\s*\{)/.test(inner)) depth++;
        else if (/^:{3,}\s*$/.test(inner)) {
          depth--;
          if (depth === 0) break;
        }
        j++;
      }
      const bodyEndPos = j < endLineNo ? doc.line(j).from : doc.line(endLineNo).from;
      const body = doc.sliceString(line.to + 1, bodyEndPos).trim();
      cols.push({
        width: widthMatch ? widthMatch[1] : "",
        isEditable,
        body,
        pos: line.from
      });
      i = j + 1;
      continue;
    }
    i++;
  }
  return cols;
}

class XrefWidget extends WidgetType {
  constructor(label, rawId, pos) {
    super();
    this.label = label;
    this.rawId = rawId;
    this.pos = pos;
  }
  eq(other) {
    return other.label === this.label && other.rawId === this.rawId && other.pos === this.pos;
  }
  toDOM(view) {
    const span = document.createElement("span");
    span.className = "cm-rich-xref";
    span.textContent = this.label;
    span.title = `${this.rawId} — click to edit`;
    span.addEventListener("mousedown", (e) => {
      e.preventDefault();
      view.dispatch({ selection: { anchor: this.pos + 1 }, scrollIntoView: true });
      view.focus();
    });
    return span;
  }
  ignoreEvent() {
    return true;
  }
}


class FootnoteWidget extends WidgetType {
  constructor(num, preview, pos, cursorOffset = 2) {
    super();
    this.num = num;
    this.preview = preview;
    this.pos = pos;
    this.cursorOffset = cursorOffset;
  }
  eq(other) {
    return (
      other.num === this.num &&
      other.preview === this.preview &&
      other.pos === this.pos &&
      other.cursorOffset === this.cursorOffset
    );
  }
  toDOM(view) {
    const sup = document.createElement("sup");
    sup.className = "cm-rich-fn";
    sup.textContent = String(this.num);
    const snippet = (this.preview || "").trim();
    sup.title = snippet
      ? `Footnote ${this.num}: ${snippet}\n(Click to edit)`
      : `Footnote ${this.num} — click to edit`;
    sup.addEventListener("mousedown", (e) => {
      e.preventDefault();
      view.dispatch({ selection: { anchor: this.pos + this.cursorOffset }, scrollIntoView: true });
      view.focus();
    });
    return sup;
  }
  ignoreEvent() {
    return true;
  }
}

class MathWidget extends WidgetType {
  constructor(expr, displayMode, pos, label = "") {
    super();
    this.expr = expr;
    this.displayMode = displayMode;
    this.pos = pos;
    this.label = label;
  }
  eq(other) {
    return (
      other.expr === this.expr &&
      other.displayMode === this.displayMode &&
      other.pos === this.pos &&
      other.label === this.label
    );
  }
  toDOM(view) {
    const el = document.createElement(this.displayMode ? "div" : "span");
    el.className = this.displayMode ? "cm-rich-math-block" : "cm-rich-math-inline";
    el.title = "Click to edit math";
    try {
      const rendered = katex.renderToString(this.expr, {
        displayMode: this.displayMode,
        throwOnError: false
      });
      if (this.displayMode && this.label) {
        el.innerHTML = `<span class="cm-rich-math-inner">${rendered}</span><span class="cm-rich-math-label">${this.label}</span>`;
      } else {
        el.innerHTML = rendered;
      }
    } catch {
      el.textContent = this.expr;
    }
    el.addEventListener("mousedown", (e) => {
      e.preventDefault();
      focusAndMeasure(view, this.pos);
    });
    return el;
  }
  ignoreEvent() {
    return true;
  }
}

class CodeChunkWidget extends WidgetType {
  constructor(langLabel, chunkLabel, lineCount, pos, figureSrcs = [], figureStamp = 0, caption = "") {
    super();
    this.langLabel = langLabel;
    this.chunkLabel = chunkLabel;
    this.lineCount = lineCount;
    this.pos = pos;
    this.figureSrcs = Array.isArray(figureSrcs) ? figureSrcs : [];
    this.figureStamp = figureStamp || 0;
    this.caption = caption || "";
  }
  eq(other) {
    return (
      other.langLabel === this.langLabel &&
      other.chunkLabel === this.chunkLabel &&
      other.lineCount === this.lineCount &&
      other.pos === this.pos &&
      other.figureStamp === this.figureStamp &&
      other.caption === this.caption &&
      JSON.stringify(other.figureSrcs) === JSON.stringify(this.figureSrcs)
    );
  }
  toDOM(view) {
    const hasFigures = this.figureSrcs.length > 0;
    const wrap = document.createElement("div");
    wrap.className = "cm-rich-chunk" + (hasFigures ? " cm-rich-chunk-figure" : "");

    const header = document.createElement("div");
    header.className = "cm-rich-chunk-header";
    wrap.appendChild(header);

    const badge = document.createElement("span");
    badge.className = "cm-rich-chunk-badge";
    badge.textContent = this.langLabel;
    header.appendChild(badge);

    if (this.chunkLabel) {
      const lbl = document.createElement("span");
      lbl.className = "cm-rich-chunk-label";
      lbl.textContent = this.chunkLabel;
      header.appendChild(lbl);
    }

    const meta = document.createElement("span");
    meta.className = "cm-rich-chunk-meta";
    meta.textContent = `${this.lineCount} line${this.lineCount === 1 ? "" : "s"} — click to edit`;
    header.appendChild(meta);

    if (String(this.langLabel || "").toLowerCase() === "mermaid") {
      const editDiagBtn = document.createElement("button");
      editDiagBtn.type = "button";
      editDiagBtn.className = "cm-rich-chunk-diagram-btn";
      editDiagBtn.textContent = "Visual Designer";
      editDiagBtn.title = "Open in Visual Mermaid Diagram Designer";
      editDiagBtn.style.cssText = "margin-left:auto;padding:calc(2px * var(--ui-scale, 1)) calc(8px * var(--ui-scale, 1));font-size:calc(11px * var(--ui-scale, 1));border-radius:calc(4px * var(--ui-scale, 1));border:1px solid var(--accent,#0969da);background:var(--accent,#0969da);color:var(--on-accent,#fff);cursor:pointer;";
      editDiagBtn.addEventListener("mousedown", (e) => {
        e.preventDefault();
        e.stopPropagation();
        window.dispatchEvent(new CustomEvent("qps:edit-mermaid", { detail: { pos: this.pos } }));
      });
      header.appendChild(editDiagBtn);
    }

    if (hasFigures) {
      const figWrap = document.createElement("div");
      figWrap.className = "cm-rich-code-figures";
      for (const src of this.figureSrcs) {
        const img = document.createElement("img");
        img.className = "cm-rich-code-figure-preview";
        const encoded = src.split("/").map(encodeURIComponent).join("/");
        img.src = `/preview/${encoded}${this.figureStamp ? `?v=${this.figureStamp}` : ""}`;
        img.alt = this.caption || this.chunkLabel || src;
        img.title = "Rendered figure — click to edit the chunk";
        img.onerror = () => {
          img.remove();
          if (!figWrap.querySelector("img")) figWrap.remove();
        };
        figWrap.appendChild(img);
      }
      if (figWrap.childNodes.length > 0) wrap.appendChild(figWrap);
      if (this.caption) {
        const cap = document.createElement("div");
        cap.className = "cm-rich-code-figure-caption";
        cap.textContent = this.caption;
        wrap.appendChild(cap);
      }
    }

    wrap.addEventListener("mousedown", (e) => {
      e.preventDefault();
      focusAndMeasure(view, this.pos);
    });
    return wrap;
  }
  ignoreEvent() {
    return true;
  }
}

class CalloutWidget extends WidgetType {
  constructor(kind, title, body, pos) {
    super();
    this.kind = kind;
    this.title = title;
    this.body = body;
    this.pos = pos;
  }
  eq(other) {
    return (
      other.kind === this.kind &&
      other.title === this.title &&
      other.body === this.body &&
      other.pos === this.pos
    );
  }
  toDOM(view) {
    const wrap = document.createElement("div");
    wrap.className = `cm-rich-callout cm-rich-callout-${this.kind}`;
    wrap.title = "Click to edit callout/div";

    if (this.title) {
      const hdr = document.createElement("div");
      hdr.className = "cm-rich-callout-title";
      hdr.textContent = this.title;
      wrap.appendChild(hdr);
    }

    const content = document.createElement("div");
    content.className = "cm-rich-callout-body";
    content.textContent = this.body;
    wrap.appendChild(content);

    wrap.addEventListener("mousedown", (e) => {
      e.preventDefault();
      focusAndMeasure(view, this.pos);
    });
    return wrap;
  }
  ignoreEvent() {
    return true;
  }
}

class FloatDivWidget extends WidgetType {
  constructor(kind, label, caption, summary, pos) {
    super();
    this.kind = kind;
    this.label = label;
    this.caption = caption;
    this.summary = summary;
    this.pos = pos;
  }
  eq(other) {
    return (
      other.kind === this.kind &&
      other.label === this.label &&
      other.caption === this.caption &&
      other.summary === this.summary &&
      other.pos === this.pos
    );
  }
  toDOM(view) {
    const wrap = document.createElement("div");
    wrap.className = "cm-rich-float-div";
    wrap.title = "Click to edit figure/table block";

    const hdr = document.createElement("div");
    hdr.className = "cm-rich-float-header";
    const badge = document.createElement("span");
    badge.className = "cm-rich-xref";
    badge.textContent = this.label;
    hdr.appendChild(badge);

    if (this.caption) {
      const cap = document.createElement("span");
      cap.className = "cm-rich-float-caption";
      cap.textContent = this.caption;
      hdr.appendChild(cap);
    }
    wrap.appendChild(hdr);

    if (this.summary) {
      const body = document.createElement("div");
      body.className = "cm-rich-float-summary";
      body.textContent = this.summary;
      wrap.appendChild(body);
    }

    wrap.addEventListener("mousedown", (e) => {
      e.preventDefault();
      focusAndMeasure(view, this.pos);
    });
    return wrap;
  }
  ignoreEvent() {
    return true;
  }
}

class TableWidget extends WidgetType {
  constructor(headers, rows, pos, caption = "", aligns = []) {
    super();
    this.headers = headers;
    this.rows = rows;
    this.pos = pos;
    this.caption = caption;
    this.aligns = aligns;
    this.sig = JSON.stringify([headers, rows, caption, aligns]);
  }
  eq(other) {
    return other.sig === this.sig && other.pos === this.pos;
  }
  toDOM(view) {
    const wrap = document.createElement("div");
    wrap.className = "cm-rich-table-wrap";
    wrap.title = "Click to edit table source, or use Edit Table for the visual grid editor";

    const toolbar = document.createElement("div");
    toolbar.className = "cm-rich-table-toolbar";
    const toolbarLabel = document.createElement("span");
    toolbarLabel.className = "cm-rich-table-toolbar-label";
    toolbarLabel.textContent = "Table";
    const editBtn = document.createElement("button");
    editBtn.type = "button";
    editBtn.className = "cm-rich-table-edit-btn";
    editBtn.textContent = "Edit Table";
    editBtn.title = "Open in visual table editor";
    editBtn.addEventListener("mousedown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      window.dispatchEvent(new CustomEvent("qps:edit-table", { detail: { pos: this.pos } }));
    });
    toolbar.append(toolbarLabel, editBtn);
    wrap.appendChild(toolbar);
    const table = document.createElement("table");
    table.className = "cm-rich-table";

    if (this.caption) {
      const cap = document.createElement("caption");
      cap.className = "cm-rich-table-caption";
      cap.textContent = this.caption;
      table.appendChild(cap);
    }

    const alignOf = (i) => {
      const a = this.aligns?.[i];
      return a === "center" || a === "right" ? a : "left";
    };

    const thead = document.createElement("thead");
    const htr = document.createElement("tr");
    this.headers.forEach((cell, i) => {
      const th = document.createElement("th");
      th.textContent = cell;
      th.style.textAlign = alignOf(i);
      htr.appendChild(th);
    });
    thead.appendChild(htr);
    table.appendChild(thead);

    const tbody = document.createElement("tbody");
    for (const row of this.rows) {
      const tr = document.createElement("tr");
      for (let i = 0; i < this.headers.length; i++) {
        const td = document.createElement("td");
        td.textContent = row[i] || "";
        td.style.textAlign = alignOf(i);
        tr.appendChild(td);
      }
      tbody.appendChild(tr);
    }
    table.appendChild(tbody);
    wrap.appendChild(table);

    wrap.addEventListener("mousedown", (e) => {
      e.preventDefault();
      focusAndMeasure(view, this.pos);
    });
    return wrap;
  }
  ignoreEvent() {
    return true;
  }
}

function buildXrefIndex(doc, yamlEndLine) {
  const index = new Map();
  const secCounts = [0, 0, 0, 0, 0, 0];
  let eqCount = 0;
  let figCount = 0;
  let tblCount = 0;
  let inFence = false;
  let chunkOpts = null;
  let divDepth = 0;
  const floatStack = [];

  const registerFloat = (rawId) => {
    const id = normalizeXrefId(rawId);
    if (index.has(id)) return;
    const isFig = id.startsWith("fig-");
    const kind = isFig ? "fig" : "tbl";
    const parent = [...floatStack].reverse().find((f) => f.kind === kind);
    if (parent) {
      parent.subCount += 1;
      const subLetter = String.fromCharCode(96 + parent.subCount);
      const prefix = isFig ? "Figure" : "Table";
      index.set(id, `${prefix}${parent.num} (${subLetter})`); } else if (isFig) { figCount += 1; index.set(id, `Figure ${figCount}`);
    } else {
      tblCount += 1;
      index.set(id, `Table ${tblCount}`); } };  for (let i = yamlEndLine + 1; i <= doc.lines; i++) { const text = doc.line(i).text; const trimmed = text.trim();  const fenceMatch = trimmed.match(/^`{3,}(.*)$/);
    if (fenceMatch) {
      if (!inFence) {
        inFence = true;
        const info = fenceMatch[1].trim();
        chunkOpts = /^\{[a-zA-Z0-9_-]+/.test(info)
          ? { label: null, hasFigCap: false, hasTblCap: false, subcapCount: 0 }
          : null;
      } else {
        if (chunkOpts && chunkOpts.label) {
          const id = normalizeXrefId(chunkOpts.label);
          if (id.startsWith("fig-") && (chunkOpts.hasFigCap || chunkOpts.subcapCount > 0)) {
            registerFloat(id);
            if (chunkOpts.subcapCount > 0) {
              const baseLabel = index.get(id);
              for (let k = 1; k <= chunkOpts.subcapCount; k++) {
                const subLetter = String.fromCharCode(96 + k);
                index.set(`${id}-${k}`, `${baseLabel} (${subLetter})`);
              }
            }
          } else if (id.startsWith("tbl-") && chunkOpts.hasTblCap) {
            registerFloat(id);
          }
        }
        inFence = false;
        chunkOpts = null;
      }
      continue;
    }

    if (inFence) {
      if (chunkOpts) {
        const lbl = trimmed.match(/^#\|\s*label:\s*["']?((?:fig|tbl)-[a-zA-Z0-9_-]+)["']?/i);
        if (lbl) chunkOpts.label = lbl[1];
        if (/^#\|\s*fig-cap\s*:/.test(trimmed)) chunkOpts.hasFigCap = true;
        if (/^#\|\s*tbl-cap\s*:/.test(trimmed)) chunkOpts.hasTblCap = true;
        const subcapArr = trimmed.match(/^#\|\s*fig-subcap\s*:\s*\[(.*)\]/);
        if (subcapArr) {
          const items = subcapArr[1].split(",").map((x) => x.trim()).filter(Boolean);
          if (items.length > 0) chunkOpts.subcapCount = items.length;
        }
      }
      continue;
    }

    if (/^:{3,}\s+\S/.test(trimmed)) {
      divDepth += 1;
      const divFloat = trimmed.match(/#((?:fig|tbl)-[a-zA-Z0-9_-]+)/i);
      if (divFloat) {
        const normId = normalizeXrefId(divFloat[1]);
        const isFig = normId.startsWith("fig-");
        const parent = [...floatStack].reverse().find((f) => f.kind === (isFig ? "fig" : "tbl"));
        registerFloat(normId);
        if (!parent) {
          floatStack.push({
            kind: isFig ? "fig" : "tbl",
            num: isFig ? figCount : tblCount,
            subCount: 0,
            depth: divDepth
          });
        }
      }
      continue;
    }
    if (/^:{3,}\s*$/.test(trimmed) && divDepth > 0) {
      while (floatStack.length > 0 && floatStack[floatStack.length - 1].depth >= divDepth) {
        floatStack.pop();
      }
      divDepth -= 1;
      continue;
    }

    const hMatch = text.match(/^(#{1,6})\s+(.*)$/);
    if (hMatch) {
      const level = hMatch[1].length - 1;
      secCounts[level]++;
      for (let j = level + 1; j < secCounts.length; j++) secCounts[j] = 0;
      const secId = hMatch[2].match(/\{[^}]*#(sec-[a-zA-Z0-9_-]+)/i);
      if (secId) {
        const num = secCounts.slice(0, level + 1).filter((n) => n > 0).join(".");
        index.set(normalizeXrefId(secId[1]), `Section ${num}`);
      }
      continue;
    }

    for (const m of text.matchAll(/\{[^}]*#((?:eq|fig|tbl)-[a-zA-Z0-9_-]+)/gi)) {
      const id = normalizeXrefId(m[1]);
      if (index.has(id)) continue;
      if (id.startsWith("eq-")) {
        eqCount += 1;
        index.set(id, `Equation ${eqCount}`);
      } else {
        registerFloat(id);
      }
    }
  }
  return index;
}


function getInlineCodeRanges(text) {
  const ranges = [];
  for (const m of text.matchAll(/`[^`]+`/g)) {
    ranges.push([m.index, m.index + m[0].length]);
  }
  return ranges;
}

function findInlineFootnotes(text, inCode) {
  const results = [];
  let i = 0;
  while (i < text.length - 1) {
    if (text[i] === "^" && text[i + 1] === "[" && (i === 0 || text[i - 1] !== "\\")) {
      if (inCode(i, i + 2)) {
        i += 2;
        continue;
      }
      let depth = 1;
      let j = i + 2;
      let inTick = false;
      while (j < text.length && depth > 0) {
        const ch = text[j];
        if (ch === "\\" && j + 1 < text.length) {
          j += 2;
          continue;
        }
        if (ch === "`") {
          inTick = !inTick;
        } else if (!inTick) {
          if (ch === "[") depth++;
          else if (ch === "]") depth--;
        }
        if (depth === 0) break;
        j++;
      }
      if (depth === 0) {
        results.push({ start: i, end: j + 1, body: text.slice(i + 2, j) });
        i = j + 1;
        continue;
      }
    }
    i++;
  }
  return results;
}

function buildFootnoteIndex(doc, yamlEndLine) {
  const defs = new Map();
  const inlineNums = new Map();
  const refNums = new Map();
  let inFence = false;

  // Pass 1: collect reference-style footnote definitions [^id]: text
  for (let i = yamlEndLine + 1; i <= doc.lines; i++) {
    const text = doc.line(i).text;
    if (text.trim().startsWith("```")) { inFence = !inFence; continue; }
    if (inFence) continue;
    const defMatch = text.match(/^\[\^([a-zA-Z0-9_-]+)\]:\s*(.*)$/);
    if (defMatch) defs.set(defMatch[1], defMatch[2].trim());
  }

  // Pass 2: assign sequential numbers in document order
  inFence = false;
  let nextNum = 1;
  for (let i = yamlEndLine + 1; i <= doc.lines; i++) {
    const line = doc.line(i);
    const text = line.text;
    if (text.trim().startsWith("```")) { inFence = !inFence; continue; }
    if (inFence) continue;

    const codeRanges = getInlineCodeRanges(text);
    const inCode = (st, en) => codeRanges.some(([cs, ce]) => st < ce && en > cs);
    const defMatch = text.match(/^\[\^([a-zA-Z0-9_-]+)\]:/);
    const defEnd = defMatch ? defMatch[0].length : 0;

    const events = [];
    for (const fn of findInlineFootnotes(text, inCode)) {
      events.push({ pos: fn.start, type: "inline", absFrom: line.from + fn.start });
    }
    for (const m of text.matchAll(/\[\^([a-zA-Z0-9_-]+)\](?!:)/g)) {
      const sIdx = m.index;
      const eIdx = sIdx + m[0].length;
      if (sIdx < defEnd || inCode(sIdx, eIdx)) continue;
      events.push({ pos: sIdx, type: "ref", id: m[1] });
    }

    events.sort((a, b) => a.pos - b.pos);
    for (const ev of events) {
      if (ev.type === "inline") {
        inlineNums.set(ev.absFrom, nextNum++);
      } else if (!refNums.has(ev.id)) {
        refNums.set(ev.id, nextNum++);
      }
    }
  }

  return { defs, inlineNums, refNums };
}

function buildBlockWidgets(state) {
  const doc = state.doc;
  const sel = state.selection;
  const yamlEndLine = getYamlEndLine(doc);
  const builder = new RangeSetBuilder();

  let lineNo = yamlEndLine + 1;
  while (lineNo <= doc.lines) {
    const line = doc.line(lineNo);
    const text = line.text.trim();

    const fenceMatch = text.match(/^(`{3,})(.*)$/);
    if (fenceMatch) {
      const fenceTicks = fenceMatch[1];
      const info = fenceMatch[2].trim();
      let endLineNo = lineNo + 1;
      while (endLineNo <= doc.lines && !doc.line(endLineNo).text.trim().startsWith(fenceTicks)) {
        endLineNo++;
      }
      if (endLineNo <= doc.lines) {
        const from = line.from;
        const to = doc.line(endLineNo).to;
        if (!selectionOverlaps(sel, from, to)) {
          const langMatch = info.match(/^\{?([a-zA-Z0-9_-]+)/);
          const langLabel = langMatch ? `${langMatch[1].toUpperCase()} Chunk` : "Code Block";
          let chunkLabel = "";
          const headerLabelMatch = info.match(/^\{[a-zA-Z0-9_-]+[\s,]+(?:label\s*=\s*)?["']?([a-zA-Z0-9_.:-]+)["']?/);
          if (headerLabelMatch) {
            chunkLabel = headerLabelMatch[1];
          }
          let figCaption = "";
          for (let r = lineNo + 1; r < endLineNo; r++) {
            const trimmedLine = doc.line(r).text.trim();
            const optMatch = trimmedLine.match(/^#\|\s*label:\s*["']?([^"'\s#]+)["']?/);
            if (optMatch) {
              chunkLabel = optMatch[1];
            }
            const capMatch = trimmedLine.match(/^#\|\s*fig-cap\s*:\s*(.+)$/);
            if (capMatch && !figCaption) {
              let cap = capMatch[1].trim();
              if ((cap.startsWith('"') && cap.endsWith('"')) || (cap.startsWith("'") && cap.endsWith("'"))) {
                cap = cap.slice(1, -1);
              }
              figCaption = cap.trim();
            }
          }
          let figureSrcs = [];
          let figureStamp = 0;
          if (chunkLabel && chunkLabel.startsWith("fig-")) {
            try {
              const rendered = state.field(renderedFiguresField);
              figureSrcs = (rendered && rendered.figures && rendered.figures[chunkLabel]) || [];
              figureStamp = (rendered && rendered.stamp) || 0;
            } catch {
              figureSrcs = [];
            }
          }
          const innerLines = Math.max(0, endLineNo - lineNo - 1);
          builder.add(
            from,
            to,
            Decoration.replace({ widget: new CodeChunkWidget(langLabel, chunkLabel, innerLines, getInnerEditPos(doc, from, to), figureSrcs, figureStamp, figCaption), block: true })
          );
        }
        lineNo = endLineNo + 1;
        continue;
      }
    }

    if (text === "$$") {
      let endLineNo = lineNo + 1;
      let closingMatch = null;
      while (endLineNo <= doc.lines) {
        const m = doc.line(endLineNo).text.trim().match(/^\$\$(?:\s*\{([^}]*)\})?$/);
        if (m) { closingMatch = m; break; }
        endLineNo++;
      }
      if (closingMatch && endLineNo <= doc.lines) {
        let label = (closingMatch[1] || "").trim();
        let finalEndLine = endLineNo;
        if (!label && endLineNo + 1 <= doc.lines) {
          const nextAttr = doc.line(endLineNo + 1).text.trim().match(/^\{([^}]*#eq-[^}]*)\}$/i);
          if (nextAttr) {
            label = nextAttr[1].trim();
            finalEndLine = endLineNo + 1;
          }
        }
        const eqIdMatch = label.match(/#(eq-[a-zA-Z0-9_-]+)/i);
        if (eqIdMatch) {
          const xrefIndex = buildXrefIndex(doc, yamlEndLine);
          label = xrefIndex.get(normalizeXrefId(eqIdMatch[1])) || label;
        }
        const from = line.from;
        const to = doc.line(finalEndLine).to;
        if (!selectionOverlaps(sel, from, to)) {
          const expr = doc.sliceString(line.to + 1, doc.line(endLineNo).from).trim();
          builder.add(from, to, Decoration.replace({ widget: new MathWidget(expr, true, getInnerEditPos(doc, from, to), label), block: true }));
        }
        lineNo = finalEndLine + 1;
        continue;
      }
    }

    const singleMath = text.match(/^\$\$(.+?)\$\$(?:\s*\{([^}]*)\})?$/);
    if (singleMath) {
      let label = (singleMath[2] || "").trim();
      let finalEndLine = lineNo;
      if (!label && lineNo + 1 <= doc.lines) {
        const nextAttr = doc.line(lineNo + 1).text.trim().match(/^\{([^}]*#eq-[^}]*)\}$/i);
        if (nextAttr) {
          label = nextAttr[1].trim();
          finalEndLine = lineNo + 1;
        }
      }
      const eqIdMatch = label.match(/#(eq-[a-zA-Z0-9_-]+)/i);
      if (eqIdMatch) {
        const xrefIndex = buildXrefIndex(doc, yamlEndLine);
        label = xrefIndex.get(normalizeXrefId(eqIdMatch[1])) || label;
      }
      const from = line.from;
      const to = doc.line(finalEndLine).to;
      if (!selectionOverlaps(sel, from, to)) {
        builder.add(
          from,
          to,
          Decoration.replace({ widget: new MathWidget(singleMath[1].trim(), true, from + 2, label), block: true })
        );
      }
      lineNo = finalEndLine + 1;
      continue;
    }

    // Destination may contain spaces (e.g. an unsanitized screenshot upload:
    // "assets/Screenshot From 2026-12-15 ….png") or use the <…> form; neither
    // must fall back to unclickable raw text with no preview card.
    const imgMatch = text.match(/^!\[([^\]]*)\]\(\s*(<[^>]*>|[^)]+?)\s*\)(?:\s*\{([^}]*)\})?$/);
    if (imgMatch) {
      const from = line.from;
      const to = line.to;
      if (!selectionOverlaps(sel, from, to)) {
        const alt = (imgMatch[1] || "").trim();
        const src = unwrapMarkdownDest(imgMatch[2] || "");
        const attrs = (imgMatch[3] || "").trim();
        builder.add(from, to, Decoration.replace({ widget: new ImageBlockWidget(alt, src, attrs, from, to), block: true }));
      }
      lineNo++;
      continue;
    }

    const divOpen = text.match(/^(:{3,})\s*(.*)$/);
    if (divOpen && divOpen[2].length > 0) {
      const openColons = divOpen[1].length;
      const attrs = divOpen[2].trim();
      let endLineNo = lineNo + 1;
      let depth = 1;
      while (endLineNo <= doc.lines) {
        const t = doc.line(endLineNo).text.trim();
        const openInner = t.match(/^(:{3,})(?:\s+\S|\s*\{)/);
        const closeFence = t.match(/^(:{3,})\s*$/);
        if (openInner) {
          depth++;
        } else if (closeFence) {
          if (openColons >= 4 && closeFence[1].length >= openColons) {
            depth = 0;
            break;
          }
          depth--;
          if (depth === 0) break;
        }
        endLineNo++;
      }
      if (depth === 0 && endLineNo <= doc.lines) {
        const from = line.from;
        const to = doc.line(endLineNo).to;
        if (!selectionOverlaps(sel, from, to)) {
          const floatMatch = attrs.match(/#((?:fig|tbl)-[a-zA-Z0-9_-]+)/i);
          const calloutMatch = attrs.match(/callout-(note|tip|warning|important|caution)/i);
          const isColumns = /\.columns\b/.test(attrs);
          const isNotes = /(?:^|\{|\s)\.?notes\b/.test(attrs);
          const isEditable = /\.editable\b/.test(attrs);
          const isFragment = /\.fragment\b/.test(attrs);
          const body = doc.sliceString(line.to + 1, doc.line(endLineNo).from).trim();

          if (floatMatch) {
            const xrefIndex = buildXrefIndex(doc, yamlEndLine);
            const normId = normalizeXrefId(floatMatch[1]);
            const kind = normId.startsWith("fig-") ? "figure" : "table";
            const label = xrefIndex.get(normId) || normId;
            const innerLines = doc
              .sliceString(line.to + 1, doc.line(endLineNo).from)
              .split("\n")
              .map((l) => l.trim())
              .filter(Boolean);
            const captionLine = [...innerLines]
              .reverse()
              .find((l) => !l.startsWith(":") && !l.startsWith("![") && !l.startsWith("|") && !l.startsWith("```"));
            const caption = captionLine ? captionLine.replace(/^:\s*/, "").trim() : "";
            const itemCount = innerLines.filter((l) => l.startsWith("![") || /^:{3,}(?:\s+\S|\s*\{)/.test(l)).length;
            const summary = itemCount > 1
              ? `${itemCount} sub-elements — click to edit`
              : "Figure/table block — click to edit";
            builder.add(
              from,
              to,
              Decoration.replace({ widget: new FloatDivWidget(kind, label, caption, summary, getInnerEditPos(doc, from, to)), block: true })
            );
          } else if (calloutMatch) {
            const kind = calloutMatch[1].toLowerCase();
            const titleMatch = attrs.match(/title="([^"]*)"/) || attrs.match(/title='([^']*)'/);
            const defaultTitle = kind.charAt(0).toUpperCase() + kind.slice(1);
            const title = titleMatch ? titleMatch[1] : defaultTitle;
            builder.add(from, to, Decoration.replace({ widget: new CalloutWidget(kind, title, body, getInnerEditPos(doc, from, to)), block: true }));
          } else if (isColumns) {
            const cols = parseNestedColumns(doc, lineNo, endLineNo);
            if (cols.length > 0) {
              builder.add(from, to, Decoration.replace({ widget: new ColumnsLayoutWidget(cols, getInnerEditPos(doc, from, to)), block: true }));
            } else {
              builder.add(from, to, Decoration.replace({ widget: new SlideDivWidget("generic", "Columns", body, getInnerEditPos(doc, from, to)), block: true }));
            }
          } else if (isNotes) {
            builder.add(from, to, Decoration.replace({ widget: new SlideDivWidget("notes", "Speaker Notes", body, getInnerEditPos(doc, from, to)), block: true }));
          } else if (isEditable || isFragment) {
            const badges = [];
            if (isFragment) badges.push("Fragment");
            if (isEditable) badges.push("Editable");
            const variant = isFragment ? "fragment" : "editable";
            builder.add(from, to, Decoration.replace({ widget: new SlideDivWidget(variant, badges.join(" · "), body, getInnerEditPos(doc, from, to)), block: true }));
          } else {
            const cleanLabel = attrs.replace(/^\{|\}$/g, "").trim() || "Div";
            builder.add(from, to, Decoration.replace({ widget: new SlideDivWidget("generic", cleanLabel, body, getInnerEditPos(doc, from, to)), block: true }));
          }
        }
        lineNo = endLineNo + 1;
        continue;
      }
    }

    if (text.includes("|") && lineNo + 1 <= doc.lines && isTableSeparator(doc.line(lineNo + 1).text)) {
      let endLineNo = lineNo + 1;
      while (endLineNo + 1 <= doc.lines) {
        const nextText = doc.line(endLineNo + 1).text.trim();
        if (!nextText || !nextText.includes("|")) break;
        endLineNo++;
      }

      let tableCaption = "";
      let capLineNo = -1;
      if (endLineNo + 1 <= doc.lines && /^:(?!:)\s*\S/.test(doc.line(endLineNo + 1).text.trim())) {
        capLineNo = endLineNo + 1;
      } else if (
        endLineNo + 2 <= doc.lines &&
        doc.line(endLineNo + 1).text.trim() === "" &&
        /^:(?!:)\s*\S/.test(doc.line(endLineNo + 2).text.trim())
      ) {
        capLineNo = endLineNo + 2;
      }
      if (capLineNo !== -1) {
        const rawCap = doc.line(capLineNo).text.trim().replace(/^:\s*/, "");
        const idMatch = rawCap.match(/#((?:tbl)-[a-zA-Z0-9_-]+)/i);
        const cleanCap = rawCap.replace(/\s*\{[^}]*\}\s*$/, "").trim();
        if (idMatch) {
          const xrefIndex = buildXrefIndex(doc, yamlEndLine);
          const lbl = xrefIndex.get(normalizeXrefId(idMatch[1]));
          tableCaption = lbl && cleanCap ? `${lbl}: ${cleanCap}` : (lbl || cleanCap);
        } else {
          tableCaption = cleanCap;
        }
        endLineNo = capLineNo;
      }

      const from = line.from;
      const to = doc.line(endLineNo).to;
      if (!selectionOverlaps(sel, from, to)) {
        const headers = splitTableRow(line.text);
        const aligns = splitTableRow(doc.line(lineNo + 1).text).map(parseTableAlignCell);
        const rows = [];
        for (let r = lineNo + 2; r <= endLineNo; r++) {
          if (r === capLineNo || doc.line(r).text.trim() === "") continue;
          rows.push(splitTableRow(doc.line(r).text));
        }
        builder.add(from, to, Decoration.replace({ widget: new TableWidget(headers, rows, from, tableCaption, aligns), block: true }));
      }
      lineNo = endLineNo + 1;
      continue;
    }

    lineNo++;
  }

  return builder.finish();
}

export const blockWidgetsField = StateField.define({
  create(state) {
    return buildBlockWidgets(state);
  },
  update(decos, tr) {
    if (
      tr.docChanged ||
      tr.selection ||
      tr.effects.some((e) => e.is(setRenderedFiguresEffect))
    ) {
      return buildBlockWidgets(tr.state);
    }
    return decos;
  },
  provide: (f) => EditorView.decorations.from(f)
});

function buildInlineWidgets(view) {
  try {
    const { doc, selection } = view.state;
    const bibMap = view.state.field(bibEntriesField);
    const yamlEndLine = getYamlEndLine(doc);
    const xrefIndex = buildXrefIndex(doc, yamlEndLine);
    const fnIndex = buildFootnoteIndex(doc, yamlEndLine);
    const candidates = [];

    for (const { from: visFrom, to: visTo } of view.visibleRanges) {
      let lineNo = doc.lineAt(visFrom).number;
      const endLineNo = doc.lineAt(visTo).number;
      let inFence = false;

      for (let i = 1; i < lineNo; i++) {
        if (doc.line(i).text.trim().startsWith("```")) inFence = !inFence;
      }

      while (lineNo <= endLineNo) {
        const line = doc.line(lineNo);
        const text = line.text;

        if (lineNo <= yamlEndLine) { lineNo++; continue; }
        if (text.trim().startsWith("```")) { inFence = !inFence; lineNo++; continue; }
        if (inFence) { lineNo++; continue; }

        const codeRanges = [];
        for (const m of text.matchAll(/`[^`]+`/g)) {
          codeRanges.push([m.index, m.index + m[0].length]);
        }
        const inCode = (s, e) => codeRanges.some(([cs, ce]) => s < ce && e > cs);

        // 1. Heading attribute suffix {#sec-...}
        const hAttrMatch = text.match(/^#{1,6}\s+.*?(\s+\{[^}]*#[a-zA-Z0-9_-]+[^}]*\})\s*$/);
        if (hAttrMatch && !selectionOverlaps(selection, line.from, line.to)) {
          const attrStart = text.lastIndexOf(hAttrMatch[1]);
          candidates.push({
            from: line.from + attrStart,
            to: line.from + attrStart + hAttrMatch[1].length,
            deco: Decoration.replace({})
          });
        }

        // 1b. Footnote definitions: [^id]: ...
        const fnDefMatch = text.match(/^(\[\^([a-zA-Z0-9_-]+)\]:)/);
        const fnDefEnd = fnDefMatch ? fnDefMatch[1].length : 0;
        if (fnDefMatch) {
          const id = fnDefMatch[2];
          const absFrom = line.from;
          const absTo = line.from + fnDefEnd;
          if (!selectionOverlaps(selection, absFrom, absTo)) {
            const num = fnIndex.refNums.get(id) || id;
            const bodyText = text.slice(fnDefEnd).trim();
            candidates.push({
              from: absFrom,
              to: absTo,
              deco: Decoration.replace({ widget: new FootnoteWidget(num, bodyText, absFrom, 2) })
            });
          } else {
            candidates.push({ from: absFrom, to: absFrom + 2, deco: Decoration.mark({ class: "cm-rich-fn-delim" }) });
            if (absTo - 2 > absFrom + 2) {
              candidates.push({ from: absFrom + 2, to: absTo - 2, deco: Decoration.mark({ class: "cm-rich-fn-edit" }) });
            }
            candidates.push({ from: absTo - 2, to: absTo, deco: Decoration.mark({ class: "cm-rich-fn-delim" }) });
          }
        }

        // 1c. Inline footnotes: ^[Footnote text.]
        for (const fn of findInlineFootnotes(text, inCode)) {
          const absFrom = line.from + fn.start;
          const absTo = line.from + fn.end;
          if (!selectionOverlaps(selection, absFrom, absTo)) {
            const num = fnIndex.inlineNums.get(absFrom) || "•";
            candidates.push({
              from: absFrom,
              to: absTo,
              deco: Decoration.replace({ widget: new FootnoteWidget(num, fn.body, absFrom, 2) })
            });
          } else {
            candidates.push({ from: absFrom, to: absFrom + 2, deco: Decoration.mark({ class: "cm-rich-fn-delim" }) });
            if (absTo - 1 > absFrom + 2) {
              candidates.push({ from: absFrom + 2, to: absTo - 1, deco: Decoration.mark({ class: "cm-rich-fn-edit" }) });
            }
            candidates.push({ from: absTo - 1, to: absTo, deco: Decoration.mark({ class: "cm-rich-fn-delim" }) });
          }
        }

        // 1d. Reference-style footnotes: [^id]
        for (const m of text.matchAll(/\[\^([a-zA-Z0-9_-]+)\](?!:)/g)) {
          const sIdx = m.index;
          const eIdx = sIdx + m[0].length;
          if (sIdx < fnDefEnd || inCode(sIdx, eIdx) || /^\s*\n?\s*\^?\[\^[^\]]+\]:/.test(text.slice(0, sIdx + 2))) continue;
          const absFrom = line.from + sIdx;
          const absTo = line.from + eIdx;
          const id = m[1];
          if (!selectionOverlaps(selection, absFrom, absTo)) {
            const num = fnIndex.refNums.get(id) || id;
            const preview = fnIndex.defs.get(id) || `Reference [^${id}]`;
            candidates.push({
              from: absFrom,
              to: absTo,
              deco: Decoration.replace({ widget: new FootnoteWidget(num, preview, absFrom, 2) })
            });
          } else {
            candidates.push({ from: absFrom, to: absFrom + 2, deco: Decoration.mark({ class: "cm-rich-fn-delim" }) });
            if (absTo - 1 > absFrom + 2) {
              candidates.push({ from: absFrom + 2, to: absTo - 1, deco: Decoration.mark({ class: "cm-rich-fn-edit" }) });
            }
            candidates.push({ from: absTo - 1, to: absTo, deco: Decoration.mark({ class: "cm-rich-fn-delim" }) });
          }
        }

        // 1e. Inline image figure/table attribute suffix: ![Caption](img.png){#fig-plot}
        for (const m of text.matchAll(/!\[[^\]]*\]\([^)]+\)(\s*\{[^}]*#(?:fig|tbl)-[a-zA-Z0-9_-]+[^}]*\})/gi)) {
          const attrText = m[1];
          const sIdx = m.index + m[0].length - attrText.length;
          const eIdx = sIdx + attrText.length;
          if (inCode(sIdx, eIdx)) continue;
          const absFrom = line.from + sIdx;
          const absTo = line.from + eIdx;
          if (selectionOverlaps(selection, absFrom, absTo)) continue;
          candidates.push({
            from: absFrom,
            to: absTo,
            deco: Decoration.replace({})
          });
        }

        // 2. Bracketed citations & cross-references: [@key; @fig-a; -@tbl-b]
        for (const m of text.matchAll(/\[[^\]]*@[a-zA-Z0-9_:-]+[^\]]*\]/g)) {
          const sIdx = m.index;
          const eIdx = sIdx + m[0].length;
          if (inCode(sIdx, eIdx)) continue;
          const absFrom = line.from + sIdx;
          const absTo = line.from + eIdx;
          if (selectionOverlaps(selection, absFrom, absTo)) continue;
          const formatted = formatBracketRefOrCitation(m[0], bibMap, xrefIndex);
          if (formatted) {
            const hasXref = /@[sSeEfFtT](?:ec|eq|ig|bl)-/i.test(m[0]);
            const widget = hasXref
              ? new XrefWidget(formatted, m[0], absFrom)
              : new CitationWidget(formatted, absFrom);
            candidates.push({
              from: absFrom,
              to: absTo,
              deco: Decoration.replace({ widget })
            });
          }
        }

        // 3. Cross-references (case-insensitive prefix & optional -@ suppression): @fig-..., @Fig-..., -@tbl-...
        for (const m of text.matchAll(/(?:^|[^a-zA-Z0-9_\[@-])(-?)@((?:sec|eq|fig|tbl)-[a-zA-Z0-9_-]+)/gi)) {
          const full = m[0];
          const suppress = m[1] === "-";
          const marker = suppress ? "-@" : "@";
          const offset = full.indexOf(marker);
          const sIdx = m.index + offset;
          const eIdx = m.index + full.length;
          if (inCode(sIdx, eIdx)) continue;
          const absFrom = line.from + sIdx;
          const absTo = line.from + eIdx;
          if (selectionOverlaps(selection, absFrom, absTo)) continue;
          const rawId = m[2];
          const normId = normalizeXrefId(rawId);
          const baseLabel = xrefIndex.get(normId) || normId;
          const displayLabel = suppress ? stripXrefPrefix(baseLabel) : baseLabel;
          candidates.push({
            from: absFrom,
            to: absTo,
            deco: Decoration.replace({ widget: new XrefWidget(displayLabel, `${marker}${rawId}`, absFrom) })
          });
        }

        // 4. Narrative citations: @key
        for (const m of text.matchAll(/(?:^|[^a-zA-Z0-9_\[@])@([a-zA-Z0-9_:-]+)/g)) {
          const full = m[0];
          const offset = full.indexOf("@");
          const sIdx = m.index + offset;
          const eIdx = m.index + full.length;
          if (inCode(sIdx, eIdx)) continue;
          const entry = bibMap.get(m[1]);
          if (!entry) continue;
          const absFrom = line.from + sIdx;
          const absTo = line.from + eIdx;
          if (selectionOverlaps(selection, absFrom, absTo)) continue;
          const formatted = `${formatAuthorShort(entry.author)} (${entry.year || "n.d."})`;
          candidates.push({
            from: absFrom,
            to: absTo,
            deco: Decoration.replace({ widget: new CitationWidget(formatted, absFrom) })
          });
        }

        // 5. Inline math: $expr$
        for (const m of text.matchAll(/(?:^|[^$])\$(?!\$|\s)([^$\n]+?)(?<!\s)\$(?!\$)/g)) {
          const full = m[0];
          const offset = full.indexOf("$");
          const sIdx = m.index + offset;
          const eIdx = m.index + full.length;
          if (inCode(sIdx, eIdx)) continue;
          const absFrom = line.from + sIdx;
          const absTo = line.from + eIdx;
          if (selectionOverlaps(selection, absFrom, absTo)) continue;
          candidates.push({
            from: absFrom,
            to: absTo,
            deco: Decoration.replace({ widget: new MathWidget(m[1], false, absFrom) })
          });
        }

        lineNo++;
      }
    }

    // Filter out any overlapping spans and sort strictly by position
    candidates.sort((a, b) => a.from - b.from || a.to - b.to);
    const builder = new RangeSetBuilder();
    let lastTo = -1;
    for (const c of candidates) {
      if (c.from >= lastTo && c.to > c.from) {
        builder.add(c.from, c.to, c.deco);
        lastTo = c.to;
      }
    }
    return builder.finish();
  } catch (err) {
    console.warn("[rich-widgets] buildInlineWidgets error:", err);
    return Decoration.none;
  }
}

export const inlineWidgetsPlugin = ViewPlugin.fromClass(
  class {
    constructor(view) {
      this.decorations = buildInlineWidgets(view);
    }
    update(update) {
      if (
        update.docChanged ||
        update.viewportChanged ||
        update.selectionSet ||
        update.transactions.some((tr) => tr.effects.some((e) => e.is(setBibEntriesEffect)))
      ) {
        this.decorations = buildInlineWidgets(update.view);
      }
    }
  },
  { decorations: (v) => v.decorations }
);

function findMultiLineBlockRanges(doc) {
  const ranges = [];
  const yamlEndLine = getYamlEndLine(doc);
  let lineNo = yamlEndLine + 1;

  while (lineNo <= doc.lines) {
    const line = doc.line(lineNo);
    const text = line.text.trim();

    // Fenced code blocks
    const fenceMatch = text.match(/^(`{3,}|~{3,})(.*)$/);
    if (fenceMatch) {
      const fenceTicks = fenceMatch[1];
      let endLineNo = lineNo + 1;
      while (endLineNo <= doc.lines && !doc.line(endLineNo).text.trim().startsWith(fenceTicks)) {
        endLineNo++;
      }
      if (endLineNo <= doc.lines) {
        if (endLineNo > lineNo) {
          ranges.push({ startLine: lineNo, endLine: endLineNo, from: line.from, to: doc.line(endLineNo).to });
        }
        lineNo = endLineNo + 1;
        continue;
      }
    }

    // Multi-line display math (with optional next-line {#eq-...})
    if (text === "$$") {
      let endLineNo = lineNo + 1;
      let foundClose = false;
      while (endLineNo <= doc.lines) {
        if (/^\$\$(?:\s*\{[^}]*\})?$/.test(doc.line(endLineNo).text.trim())) {
          foundClose = true;
          break;
        }
        endLineNo++;
      }
      if (foundClose && endLineNo <= doc.lines) {
        let finalEndLine = endLineNo;
        if (finalEndLine + 1 <= doc.lines && /^\{[^}]*#eq-[^}]*\}$/i.test(doc.line(finalEndLine + 1).text.trim())) {
          finalEndLine++;
        }
        ranges.push({ startLine: lineNo, endLine: finalEndLine, from: line.from, to: doc.line(finalEndLine).to });
        lineNo = finalEndLine + 1;
        continue;
      }
    }

    // Single-line display math with next-line {#eq-...}
    if (/^\$\$(.+?)\$\$$/.test(text) && lineNo + 1 <= doc.lines) {
      if (/^\{[^}]*#eq-[^}]*\}$/i.test(doc.line(lineNo + 1).text.trim())) {
        ranges.push({ startLine: lineNo, endLine: lineNo + 1, from: line.from, to: doc.line(lineNo + 1).to });
        lineNo += 2;
        continue;
      }
    }

    // Fenced divs (callouts, figures, tables, slide divs)
    const divMatch = text.match(/^(:{3,})(?:\s+(.*))?$/);
    if (divMatch && divMatch[2]) {
      let depth = 1;
      let endLineNo = lineNo + 1;
      while (endLineNo <= doc.lines && depth > 0) {
        const t = doc.line(endLineNo).text.trim();
        if (/^:{3,}\s+\S/.test(t)) depth++;
        else if (/^:{3,}\s*$/.test(t)) depth--;
        if (depth === 0) break;
        endLineNo++;
      }
      if (depth === 0 && endLineNo <= doc.lines && endLineNo > lineNo) {
        ranges.push({ startLine: lineNo, endLine: endLineNo, from: line.from, to: doc.line(endLineNo).to });
        lineNo = endLineNo + 1;
        continue;
      }
    }

    // Markdown pipe tables
    if (text.includes("|") && lineNo + 1 <= doc.lines && isTableSeparator(doc.line(lineNo + 1).text)) {
      let endLineNo = lineNo + 2;
      while (endLineNo <= doc.lines && doc.line(endLineNo).text.includes("|") && doc.line(endLineNo).text.trim() !== "") {
        endLineNo++;
      }
      endLineNo--;
      if (endLineNo + 1 <= doc.lines && /^(?:Table:|:\s)/.test(doc.line(endLineNo + 1).text.trim())) {
        endLineNo++;
      } else if (endLineNo + 2 <= doc.lines && doc.line(endLineNo + 1).text.trim() === "" && /^(?:Table:|:\s)/.test(doc.line(endLineNo + 2).text.trim())) {
        endLineNo += 2;
      }
      if (endLineNo > lineNo) {
        ranges.push({ startLine: lineNo, endLine: endLineNo, from: line.from, to: doc.line(endLineNo).to });
      }
      lineNo = endLineNo + 1;
      continue;
    }

    lineNo++;
  }

  return ranges;
}

function moveInExpandedBlock(view, dir) {
  if (view.dom.querySelector(".cm-tooltip-autocomplete")) return false;
  const sel = view.state.selection.main;
  if (!sel.empty) return false;

  const doc = view.state.doc;
  const curLine = doc.lineAt(sel.head);
  const col = sel.head - curLine.from;
  const blocks = findMultiLineBlockRanges(doc);
  const block = blocks.find((b) => curLine.number >= b.startLine && curLine.number <= b.endLine);
  if (!block) return false;

  if (dir < 0 && curLine.number > block.startLine) {
    const prev = doc.line(curLine.number - 1);
    view.dispatch({
      selection: { anchor: prev.from + Math.min(col, prev.length) },
      scrollIntoView: true
    });
    return true;
  }

  if (dir > 0 && curLine.number < block.endLine) {
    const next = doc.line(curLine.number + 1);
    view.dispatch({
      selection: { anchor: next.from + Math.min(col, next.length) },
      scrollIntoView: true
    });
    return true;
  }

  return false;
}

export const expandedBlockNavKeymap = Prec.high(
  keymap.of([
    { key: "ArrowUp", run: (view) => moveInExpandedBlock(view, -1) },
    { key: "ArrowDown", run: (view) => moveInExpandedBlock(view, 1) }
  ])
);

export const blockMeasurePlugin = ViewPlugin.fromClass(
  class {
    update(update) {
      if (update.startState.field(blockWidgetsField) !== update.state.field(blockWidgetsField)) {
        update.view.requestMeasure();
      }
    }
  }
);

export const expandedBlockClickHandler = EditorView.domEventHandlers({
  mousedown(event, view) {
    if (event.button !== 0 || event.detail !== 1) return false;
    if (event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return false;

    const lineEl = event.target instanceof Element ? event.target.closest(".cm-line") : null;
    if (!lineEl || !view.contentDOM.contains(lineEl)) return false;

    let lineStartPos;
    try {
      lineStartPos = view.posAtDOM(lineEl, 0);
    } catch {
      return false;
    }

    const doc = view.state.doc;
    const domLine = doc.lineAt(lineStartPos);
    const blocks = findMultiLineBlockRanges(doc);
    const inExpandedBlock = blocks.some((b) => domLine.number >= b.startLine && domLine.number <= b.endLine);
    if (!inExpandedBlock) return false;

    const cmPos = view.posAtCoords({ x: event.clientX, y: event.clientY });
    if (cmPos != null && doc.lineAt(cmPos).number === domLine.number) {
      return false;
    }

    let targetPos = domLine.to;
    const lineRect = lineEl.getBoundingClientRect();
    if (event.clientX <= lineRect.left + 2) {
      targetPos = domLine.from;
    } else if (typeof document.caretRangeFromPoint === "function") {
      const range = document.caretRangeFromPoint(event.clientX, event.clientY);
      if (range && lineEl.contains(range.startContainer)) {
        try {
          const exact = view.posAtDOM(range.startContainer, range.startOffset);
          targetPos = Math.max(domLine.from, Math.min(domLine.to, exact));
        } catch {
          targetPos = domLine.to;
        }
      }
    }

    event.preventDefault();
    view.dispatch({ selection: { anchor: targetPos }, scrollIntoView: true });
    view.focus();
    view.requestMeasure();
    return true;
  }
});
