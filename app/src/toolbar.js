import { appPrompt, appFigureInsertDialog } from "./dialogs.js";
import { extractXrefs } from "./qmd-utils.js";
// app/src/toolbar.js
// Floating, selection-aware formatting toolbar (Notion-style).
// Visibility is latched by the "surfaceActive" flag in mountFormattingToolbar:
// it is set when pointer/keyboard focus lands on the editing surface (the
// CodeMirror view, or the slide preview iframe in slide mode) and cleared by
// an outside pointerdown or a mode change. The View ▸ Toolbar Position
// preference (bottom | top | cursor) only decides placement, never visibility.
// - Non-empty selection in the editor: full bar anchored above the selection.
// - Collapsed cursor with the latch set: the full bar docked bottom-centre
//   (or top / at cursor per the position preference).
// - Slide mode: a fixed dock over the preview (editor is locked there),
//   shown only while the latch is set.
// Actions dispatch CodeMirror 6 transactions via the same helpers as before.

function wrapSelection(view, before, after = before, placeholder = "text") {
  const { from, to } = view.state.selection.main;
  const selected = view.state.sliceDoc(from, to) || placeholder;
  const insert = `${before}${selected}${after}`;
  view.dispatch({
    changes: { from, to, insert },
    selection: {
      anchor: from + before.length,
      head: from + before.length + selected.length
    },
    scrollIntoView: true
  });
  view.focus();
}

function setHeadingLevel(view, level) {
  const { from } = view.state.selection.main;
  const line = view.state.doc.lineAt(from);
  const match = line.text.match(/^(#{1,6})\s+/);
  const targetPrefix = `${"#".repeat(level)} `;

  let replaceTo = line.from;
  let insert = targetPrefix;

  if (match) {
    replaceTo = line.from + match[0].length;
    if (match[1].length === level) {
      insert = "";
    }
  }

  const delta = insert.length - (replaceTo - line.from);
  const nextAnchor = Math.max(line.from, from + delta);

  view.dispatch({
    changes: { from: line.from, to: replaceTo, insert },
    selection: { anchor: nextAnchor },
    scrollIntoView: true
  });
  view.focus();
}

function prefixLine(view, prefix) {
  const { from } = view.state.selection.main;
  const line = view.state.doc.lineAt(from);
  view.dispatch({
    changes: { from: line.from, to: line.from, insert: prefix },
    selection: { anchor: from + prefix.length },
    scrollIntoView: true
  });
  view.focus();
}

function nextChunkLabel(docText) {
  const used = new Set();
  for (const m of docText.matchAll(/#\|\s*label:\s*["']?([a-zA-Z0-9_.:-]+)["']?/g)) {
    used.add(m[1]);
  }
  for (const m of docText.matchAll(/```\{[a-zA-Z0-9_-]+[\s,]+(?:label\s*=\s*)?["']?([a-zA-Z0-9_.:-]+)["']?/g)) {
    used.add(m[1]);
  }
  let n = 1;
  while (used.has(`chunk-${n}`)) n++;
  return `chunk-${n}`;
}

function insertBlock(view, snippet) {
  const { from, to } = view.state.selection.main;
  const needsLeadingNewline = from > 0 && view.state.sliceDoc(from - 1, from) !== "\n";
  const text = `${needsLeadingNewline ? "\n\n" : "\n"}${snippet}\n`;
  view.dispatch({
    changes: { from, to, insert: text },
    selection: { anchor: from + text.length },
    scrollIntoView: true
  });
  view.focus();
}

const svg = (inner) =>
  `<svg class="ui-icon-15" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;

const ICON = {
  code: svg('<polyline points="16 18 22 12 16 6"></polyline><polyline points="8 6 2 12 8 18"></polyline>'),
  link: svg('<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"></path><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"></path>'),
  ul: svg('<line x1="8" y1="6" x2="21" y2="6"></line><line x1="8" y1="12" x2="21" y2="12"></line><line x1="8" y1="18" x2="21" y2="18"></line><line x1="3" y1="6" x2="3.01" y2="6"></line><line x1="3" y1="12" x2="3.01" y2="12"></line><line x1="3" y1="18" x2="3.01" y2="18"></line>'),
  ol: svg('<line x1="10" y1="6" x2="21" y2="6"></line><line x1="10" y1="12" x2="21" y2="12"></line><line x1="10" y1="18" x2="21" y2="18"></line><line x1="4" y1="6" x2="4" y2="6"></line><line x1="4" y1="12" x2="4" y2="12"></line><line x1="4" y1="18" x2="4" y2="18"></line>'),
  indent: svg('<polyline points="4 6 8 6 12 6"></polyline><polyline points="4 12 8 12 12 12"></polyline><polyline points="4 18 8 18 12 18"></polyline><polyline points="15 9 18 12 15 15"></polyline>'),
  outdent: svg('<polyline points="4 6 8 6 12 6"></polyline><polyline points="4 12 8 12 12 12"></polyline><polyline points="4 18 8 18 12 18"></polyline><polyline points="9 9 6 12 9 15"></polyline>'),
  plus: svg('<line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line>'),
  diagram: svg('<circle cx="18" cy="5" r="3"></circle><circle cx="6" cy="12" r="3"></circle><circle cx="18" cy="19" r="3"></circle><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"></line><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"></line>'),
  image: svg('<rect x="3" y="3" width="18" height="18" rx="2"></rect><circle cx="8.5" cy="8.5" r="1.5"></circle><polyline points="21 15 16 10 5 21"></polyline>'),
  book: svg('<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"></path><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"></path>'),
  footnote: svg('<line x1="12" y1="6" x2="12" y2="18"></line><line x1="6.34" y1="9" x2="17.66" y2="15"></line><line x1="17.66" y1="9" x2="6.34" y2="15"></line>'),
  text: svg('<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="16" y1="13" x2="8" y2="13"></line><line x1="16" y1="17" x2="8" y2="17"></line>'),
  message: svg('<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path>'),
  columns: svg('<rect x="3" y="3" width="18" height="18" rx="2"></rect><line x1="12" y1="3" x2="12" y2="21"></line>'),
  table: svg('<rect x="3" y="4" width="18" height="16" rx="1"/><line x1="3" y1="9" x2="21" y2="9"/><line x1="3" y1="14" x2="21" y2="14"/><line x1="9" y1="4" x2="9" y2="20"/><line x1="15" y1="4" x2="15" y2="20"/>'),
  palette: svg('<circle cx="13.5" cy="6.5" r="0.5"></circle><circle cx="17.5" cy="10.5" r="0.5"></circle><circle cx="8.5" cy="7.5" r="0.5"></circle><circle cx="6.5" cy="12.5" r="0.5"></circle><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.926 0 1.648-.746 1.648-1.688 0-.437-.18-.835-.437-1.125-.29-.289-.438-.652-.438-1.125a1.64 1.64 0 0 1 1.668-1.668h1.996c3.051 0 5.555-2.503 5.555-5.554C21.965 6.012 17.461 2 12 2z"></path>'),
  trash: svg('<polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path><line x1="10" y1="11" x2="10" y2="17"></line><line x1="14" y1="11" x2="14" y2="17"></line>')
};

// Slide-mode font-colour palette (toolbar.js header: slide dock). Swatch
// picks dispatch onSlideFormat("fontColor", hex); the reset button sends
// null to strip the colour back to the theme colour.
const FONT_COLOR_SWATCHES = [
  "#000000", "#ffffff", "#6b7280", "#334155",
  "#b91c1c", "#ea580c", "#d97706", "#ca8a04",
  "#15803d", "#0f766e", "#0284c7", "#2563eb",
  "#4f46e5", "#7c3aed", "#be185d", "#92400e"
];

export function mountFormattingToolbar({ container, getView, previewFrame, onUploadImage, onInsertCitation, onInsertCrossRef, onOpenDiagram, onInsertTable, onSlideFormat, onSlideInsert, onSlideAction }) {
  if (!container) return;
  container.classList.add("floating-toolbar");
  container.innerHTML = `
    <div class="float-bar-main">
      <span class="float-group" data-float-group="format">
        <button type="button" class="paper-only-tool" data-action="h1" title="Heading 1">H1</button>
        <button type="button" class="paper-only-tool" data-action="h2" title="Heading 2">H2</button>
        <button type="button" class="paper-only-tool" data-action="h3" title="Heading 3">H3</button>
        <span class="toolbar-sep paper-only-tool"></span>
        <button type="button" data-action="bold" title="Bold (Ctrl+B)"><b>B</b></button>
        <button type="button" data-action="italic" title="Italic (Ctrl+I)"><i>I</i></button>
        <button type="button" data-action="code" title="Inline Code">${ICON.code}</button>
        <button type="button" data-action="link" title="Link">${ICON.link}</button>
        <span class="font-color-wrap slide-only-tool">
          <button type="button" id="float-font-color-toggle" class="font-color-toggle" title="Font colour" aria-haspopup="true"><span class="font-color-letter">A</span></button>
          <div class="float-color-menu hidden" id="float-color-menu" role="menu" aria-label="Font colour">
            <div class="font-color-swatches">${FONT_COLOR_SWATCHES.map((c) => `<button type="button" class="font-color-swatch" data-color="${c}" style="background:${c}" title="${c}" aria-label="Colour ${c}"></button>`).join("")}</div>
            <div class="font-color-custom-row"><label for="float-font-color-custom">Custom</label><input type="color" id="float-font-color-custom" value="#b91c1c" /><span id="float-font-color-hex">#b91c1c</span></div>
            <button type="button" class="font-color-reset" data-color="" title="Remove the colour and use the theme colour">Theme colour (reset)</button>
          </div>
        </span>
        <span class="toolbar-sep"></span>
        <button type="button" data-action="ul" title="Bullet List">${ICON.ul}</button>
        <button type="button" data-action="ol" title="Numbered List">${ICON.ol}</button>
        <button type="button" class="slide-only-tool" data-action="indent" title="Indent List Item">${ICON.indent}</button>
        <button type="button" data-action="outdent" title="Outdent List Item">${ICON.outdent}</button>
        <button type="button" data-action="quote" title="Blockquote"><span style="font-size:calc(16px * var(--ui-scale, 1));line-height:1">&ldquo;</span></button>
        <button type="button" class="slide-only-tool" data-action="fragment" title="Toggle Slide Fragment Animation">Fragment</button>
        <span class="toolbar-sep paper-only-tool"></span>
      </span>
      <button type="button" class="float-insert-toggle" id="float-insert-toggle" title="Insert at cursor" aria-haspopup="menu">${ICON.plus}<span>Insert</span></button>
      <span id="float-slide-slot">
        <span class="dropdown slide-menu-wrap slide-only-tool">
          <button type="button" id="float-slide-menu-toggle" title="Slide actions" aria-haspopup="menu">Slide <span class="menu-caret" aria-hidden="true">&#9662;</span></button>
          <div class="dropdown-menu dropdown-menu-right hidden float-slide-dropdown" id="float-slide-menu" role="menu">
            <div class="dropdown-label">This Slide</div>
            <button type="button" data-action="slide-menu-bg" class="menu-item"><span class="menu-check"></span><span class="menu-icon">${ICON.image}</span><span class="menu-label">Slide Background...</span></button>
            <button type="button" data-action="slide-menu-notes" class="menu-item"><span class="menu-check"></span><span class="menu-icon">${ICON.text}</span><span class="menu-label">Speaker Notes...</span></button>
            <div class="dropdown-divider"></div>
            <div class="dropdown-label">Whole Deck</div>
            <button type="button" data-action="slide-menu-theme" class="menu-item"><span class="menu-check"></span><span class="menu-icon">${ICON.palette}</span><span class="menu-label">Deck Theme...</span></button>
            <div class="dropdown-divider"></div>
            <button type="button" data-action="slide-menu-delete" class="menu-item menu-danger"><span class="menu-check"></span><span class="menu-icon">${ICON.trash}</span><span class="menu-label">Delete Slide</span></button>
          </div>
        </span>
      </span>
    </div>
    <div class="float-insert-menu hidden" id="float-slide-insert-menu" role="menu">
      <button type="button" data-action="slide-insert-text" title="Insert a text block"><span class="menu-icon">${ICON.text}</span><span class="menu-label">Text</span></button>
      <button type="button" data-action="slide-insert-bullets" title="Insert a bulleted list"><span class="menu-icon">${ICON.ul}</span><span class="menu-label">Bullets</span></button>
      <button type="button" data-action="slide-insert-callout" title="Insert a callout"><span class="menu-icon">${ICON.message}</span><span class="menu-label">Callout</span></button>
      <button type="button" data-action="slide-insert-columns" title="Insert two columns"><span class="menu-icon">${ICON.columns}</span><span class="menu-label">2 Columns</span></button>
      <button type="button" data-action="slide-insert-image" title="Insert an image"><span class="menu-icon">${ICON.image}</span><span class="menu-label">Image</span></button>
      <button type="button" data-action="slide-insert-diagram" title="Insert a diagram"><span class="menu-icon">${ICON.diagram}</span><span class="menu-label">Diagram</span></button>
      <button type="button" data-action="slide-insert-chunk" title="Insert an R code chunk"><span class="menu-icon">${ICON.code}</span><span class="menu-label">R Code Chunk</span></button>
    </div>
    <div class="float-insert-menu hidden" id="float-insert-menu" role="menu">
      <button type="button" data-action="chunk" title="Insert a code chunk"><span class="menu-icon">${ICON.code}</span><span class="menu-label">Code Chunk</span></button>
      <button type="button" data-action="diagram" title="Insert or edit a Mermaid diagram"><span class="menu-icon">${ICON.diagram}</span><span class="menu-label">Diagram</span></button>
      <button type="button" data-action="table" title="Insert a Markdown table, or edit the table at the cursor"><span class="menu-icon">${ICON.table}</span><span class="menu-label">Table…</span></button>
      <button type="button" data-action="image" title="Insert an image (no caption or figure number)"><span class="menu-icon">${ICON.image}</span><span class="menu-label">Image…</span></button>
      <button type="button" data-action="figure" title="Insert a numbered Quarto figure (![caption](file){#fig-…})"><span class="menu-icon">${ICON.image}</span><span class="menu-label">Figure…</span></button>
      <button type="button" data-action="code-figure" title="Insert a code chunk that renders as a numbered figure/table (#| label + #| fig-cap)"><span class="menu-icon">${ICON.code}</span><span class="menu-label">Code Figure…</span></button>
      <button type="button" data-action="citation" title="Insert a citation from your bibliography (Ctrl+Shift+C)"><span class="menu-icon">${ICON.book}</span><span class="menu-label">Citation…</span><kbd>Ctrl+Shift+C</kbd></button>
      <button type="button" data-action="crossref" title="Insert a cross-reference (@fig-…, @tbl-…, @sec-…, @eq-…)"><span class="menu-icon">${ICON.link}</span><span class="menu-label">Cross-Reference…</span></button>
      <div class="dropdown-divider"></div>
      <button type="button" data-action="footnote" title="Footnote"><span class="menu-icon">${ICON.footnote}</span><span class="menu-label">Footnote</span></button>
      <button type="button" data-action="math-inline" title="Inline Math"><span class="menu-icon menu-glyph">$x$</span><span class="menu-label">Inline Math</span></button>
      <button type="button" data-action="math-display" title="Display Math"><span class="menu-icon menu-glyph">$$</span><span class="menu-label">Display Math</span></button>
    </div>
    <input type="file" id="toolbar-image-input" accept="image/*" style="display:none" />
  `;

  const fileInput = container.querySelector("#toolbar-image-input");
  const insertMenu = container.querySelector("#float-insert-menu");
  const slideInsertMenu = container.querySelector("#float-slide-insert-menu");
  const insertToggle = container.querySelector("#float-insert-toggle");
  const slideMenuToggle = container.querySelector("#float-slide-menu-toggle");
  const slideMenu = container.querySelector("#float-slide-menu");
  const colorMenu = container.querySelector("#float-color-menu");
  const colorCustomInput = container.querySelector("#float-font-color-custom");
  const colorHexLabel = container.querySelector("#float-font-color-hex");
  const colorLetterEl = container.querySelector(".font-color-letter");

  // The colour picker lives in the parent document, so opening the custom
  // colour input can blur the slide iframe and drop its selection. Save the
  // iframe range when the palette opens (and again on the input click) and
  // restore it before applying, so the colour lands where the user aimed.
  let savedColorRange = null;
  let savedColorDoc = null;
  const captureSlideSelection = () => {
    try {
      const doc = previewFrame?.contentDocument;
      const sel = doc?.getSelection?.();
      if (doc && sel && sel.rangeCount > 0) {
        savedColorRange = sel.getRangeAt(0).cloneRange();
        savedColorDoc = doc;
      }
    } catch {}
  };
  const restoreSlideSelection = () => {
    try {
      if (!savedColorDoc || !savedColorRange) return;
      const sel = savedColorDoc.getSelection();
      sel.removeAllRanges();
      sel.addRange(savedColorRange.cloneRange());
    } catch {}
  };
  const rememberFontColor = (hex) => {
    const v = hex && /^#[0-9a-f]{6}$/i.test(hex) ? hex.toLowerCase() : null;
    if (colorLetterEl) colorLetterEl.style.borderBottomColor = v || "";
    if (colorCustomInput && v) colorCustomInput.value = v;
    if (colorHexLabel) colorHexLabel.textContent = v || "#b91c1c";
    try {
      if (v) localStorage.setItem("qps.fontColor", v);
    } catch {}
  };
  try {
    const lastColor = localStorage.getItem("qps.fontColor");
    if (lastColor && /^#[0-9a-f]{6}$/i.test(lastColor)) rememberFontColor(lastColor);
  } catch {}

  colorCustomInput?.addEventListener("click", () => captureSlideSelection());
  colorCustomInput?.addEventListener("input", () => {
    if (colorHexLabel) colorHexLabel.textContent = colorCustomInput.value;
    if (colorLetterEl) colorLetterEl.style.borderBottomColor = colorCustomInput.value;
  });
  colorCustomInput?.addEventListener("change", async () => {
    const hex = colorCustomInput.value;
    restoreSlideSelection();
    colorMenu?.classList.add("hidden");
    rememberFontColor(hex);
    if (document.body.classList.contains("mode-slides") && onSlideFormat) {
      await onSlideFormat("fontColor", hex);
    }
  });

  function closeFloatMenus() {
    insertMenu?.classList.add("hidden");
    slideInsertMenu?.classList.add("hidden");
    slideMenu?.classList.add("hidden");
    colorMenu?.classList.add("hidden");
  }

  // Visibility latch (see file header): set by focus/pointer on the editing
  // surface, cleared by an outside pointerdown or a mode change in sync().
  let surfaceActive = false;
  let lastModeKey = null;

  let pendingImageKind = "image";
  fileInput.addEventListener("change", () => {
    const file = fileInput.files && fileInput.files[0];
    if (file) {
      onUploadImage(file, pendingImageKind);
      fileInput.value = "";
    }
    pendingImageKind = "image";
  });

  insertToggle?.addEventListener("click", (e) => {
    e.stopPropagation();
    const target = document.body.classList.contains("mode-slides") ? slideInsertMenu : insertMenu;
    const other = target === slideInsertMenu ? insertMenu : slideInsertMenu;
    other?.classList.add("hidden");
    slideMenu?.classList.add("hidden");
    colorMenu?.classList.add("hidden");
    target?.classList.toggle("hidden");
  });

  slideMenuToggle?.addEventListener("click", (e) => {
    e.stopPropagation();
    insertMenu?.classList.add("hidden");
    slideInsertMenu?.classList.add("hidden");
    colorMenu?.classList.add("hidden");
    slideMenu?.classList.toggle("hidden");
  });

  document.addEventListener("click", (e) => {
    if (!container.contains(e.target)) closeFloatMenus();
  });

  container.addEventListener("mousedown", (e) => {
    // Keep the editor selection alive while interacting with the floating bar.
    if (e.target.closest("button")) e.preventDefault();
  });

  container.addEventListener("click", async (e) => {
    const btn = e.target.closest("button");
    if (!btn || btn.id === "float-insert-toggle" || btn.id === "float-slide-menu-toggle") return;
    if (btn.id === "float-font-color-toggle") {
      // Save the slide selection now: swatch clicks preserve it via the
      // mousedown preventDefault above, but the custom colour input can
      // blur it away before its "change" fires.
      captureSlideSelection();
      insertMenu?.classList.add("hidden");
      slideInsertMenu?.classList.add("hidden");
      slideMenu?.classList.add("hidden");
      colorMenu?.classList.toggle("hidden");
      return;
    }
    if (btn.closest(".float-color-menu")) {
      restoreSlideSelection();
      colorMenu?.classList.add("hidden");
      if (document.body.classList.contains("mode-slides") && onSlideFormat) {
        const hex = btn.dataset.color || null;
        rememberFontColor(hex);
        await onSlideFormat("fontColor", hex);
      }
      return;
    }
    if (!btn.closest(".float-bar-main") && btn.closest(".float-insert-menu")) {
      closeFloatMenus();
    }
    const action = btn.dataset.action;
    if (document.body.classList.contains("mode-slides")) {
      if (action && action.startsWith("slide-insert-")) {
        closeFloatMenus();
        if (onSlideInsert) await onSlideInsert(action.slice("slide-insert-".length));
        return;
      }
      if (action && action.startsWith("slide-menu-")) {
        closeFloatMenus();
        if (onSlideAction) await onSlideAction(action.slice("slide-menu-".length));
        return;
      }
      if (onSlideFormat) await onSlideFormat(action);
      return;
    }
    const view = getView();
    if (!view) return;

    switch (action) {
      case "h1":
        setHeadingLevel(view, 1);
        break;
      case "h2":
        setHeadingLevel(view, 2);
        break;
      case "h3":
        setHeadingLevel(view, 3);
        break;
      case "bold":
        wrapSelection(view, "**", "**", "bold");
        break;
      case "italic":
        wrapSelection(view, "*", "*", "italic");
        break;
      case "code":
        wrapSelection(view, "`", "`", "code");
        break;
      case "link": {
        const url = await appPrompt({
          title: "Insert Link",
          message: "Target URL:",
          defaultValue: "https://",
          placeholder: "https://example.com",
          confirmLabel: "Insert"
        });
        if (!url) return;
        wrapSelection(view, "[", `](${url.trim()})`, "link text");
        break;
      }
      case "ul":
        prefixLine(view, "- ");
        break;
      case "ol":
        prefixLine(view, "1. ");
        break;
      case "indent": {
        // Paper mode: indent the current line by two spaces (slide mode handled above).
        const { from } = view.state.selection.main;
        const line = view.state.doc.lineAt(from);
        view.dispatch({ changes: { from: line.from, to: line.from, insert: "  " }, selection: { anchor: from + 2 }, scrollIntoView: true });
        view.focus();
        break;
      }
      case "outdent": {
        const { from } = view.state.selection.main;
        const line = view.state.doc.lineAt(from);
        const m = line.text.match(/^(\s{1,2}|\t)/);
        if (m) {
          view.dispatch({ changes: { from: line.from, to: line.from + m[0].length, insert: "" }, selection: { anchor: Math.max(line.from, from - m[0].length) }, scrollIntoView: true });
        }
        view.focus();
        break;
      }
      case "quote":
        prefixLine(view, "> ");
        break;
      case "footnote":
        wrapSelection(view, "^[", "]", "Footnote text.");
        break;
      case "math-inline":
        wrapSelection(view, "$", "$", "x_i");
        break;
      case "math-display":
        insertBlock(view, "$$\ny_i = \\beta_0 + \\beta_1 x_i\n$$");
        break;
      case "chunk": {
        const lang = await appPrompt({
          title: "Insert Code Chunk",
          message: "Execution engine (or choose a preset below):",
          defaultValue: "r",
          placeholder: "r, python, julia, ojs, bash...",
          confirmLabel: "Insert Chunk",
          choices: ["r", "python", "julia", "ojs", "bash"]
        });
        if (!lang) return;
        const cleanLang = lang.trim() || "r";
        const label = nextChunkLabel(view.state.doc.toString());
        const header = `\`\`\`{${cleanLang}}\n#| label: ${label}\n`;
        const snippet = `${header}\n\`\`\``;
        const { from, to } = view.state.selection.main;
        const prefix = from > 0 && view.state.sliceDoc(from - 1, from) !== "\n" ? "\n\n" : "\n";
        const text = `${prefix}${snippet}\n`;
        const cursorAnchor = from + prefix.length + header.length;
        view.dispatch({
          changes: { from, to, insert: text },
          selection: { anchor: cursorAnchor },
          scrollIntoView: true
        });
        view.focus();
        break;
      }
      case "image":
        pendingImageKind = "image";
        fileInput.click();
        break;
      case "figure":
        pendingImageKind = "figure";
        fileInput.click();
        break;
      case "code-figure": {
        const docText = view.state.doc.toString();
        const existingIds = extractXrefs(docText).map((x) => x.id);
        const usedLabels = new Set(existingIds.map((id) => id.toLowerCase()));
        let defaultLabel = "fig-figure";
        let labelN = 2;
        while (usedLabels.has(defaultLabel)) {
          defaultLabel = `fig-figure-${labelN}`;
          labelN++;
        }
        const fig = await appFigureInsertDialog({
          mode: "code",
          existingIds,
          initialLabel: defaultLabel
        });
        if (!fig) return;
        const capKey = fig.kind === "table" ? "tbl-cap" : "fig-cap";
        const headerLines = [
          `\`\`\`{${fig.engine}}`,
          `#| label: ${fig.label}`,
          `#| ${capKey}: ${JSON.stringify(fig.caption)}`
        ];
        if (fig.kind === "figure") {
          if (/^\d+(\.\d+)?$/.test(fig.figWidth || "")) headerLines.push(`#| fig-width: ${fig.figWidth}`);
          if (/^\d+(\.\d+)?$/.test(fig.figHeight || "")) headerLines.push(`#| fig-height: ${fig.figHeight}`);
        }
        const header = `${headerLines.join("\n")}\n`;
        const snippet = `${header}\n\`\`\``;
        const { from, to } = view.state.selection.main;
        const prefix = from > 0 && view.state.sliceDoc(from - 1, from) !== "\n" ? "\n\n" : "\n";
        const text = `${prefix}${snippet}\n`;
        const cursorAnchor = from + prefix.length + header.length;
        view.dispatch({
          changes: { from, to, insert: text },
          selection: { anchor: cursorAnchor },
          scrollIntoView: true
        });
        view.focus();
        break;
      }
      case "diagram":
        if (onOpenDiagram) await onOpenDiagram();
        break;
      case "table":
        if (onInsertTable) await onInsertTable();
        break;
      case "citation":
        if (onInsertCitation) onInsertCitation();
        break;
      case "crossref":
        if (onInsertCrossRef) onInsertCrossRef();
        break;
    }
    requestAnimationFrame(sync);
  });

  // ----- Positioning / visibility -----
  let scrollerWired = false;

  // User-selectable dock position for the collapsed-cursor bar
  // (View ▸ Toolbar Position): "bottom" (default) | "top" | "cursor".
  // A real text selection always floats the bar above the selection.
  function getDockPosition() {
    try {
      const pos = localStorage.getItem("qps.floatToolbarPos");
      return pos === "top" || pos === "cursor" ? pos : "bottom";
    } catch {
      return "bottom";
    }
  }

  function hide() {
    container.classList.add("hidden");
    container.classList.remove("is-docked", "is-docked-top", "is-slide-dock");
    closeFloatMenus();
  }

  function sync() {
    const body = document.body;
    const slideMode = body.classList.contains("mode-slides");
    const modeKey = slideMode ? "slides" : body.classList.contains("mode-preview") ? "preview" : "paper";
    if (lastModeKey && lastModeKey !== modeKey) surfaceActive = false;
    lastModeKey = modeKey;

    if (slideMode) {
      // Slide bar position follows View ▸ Toolbar Position, simplified:
      // Top -> top-centre dock; anything else (Bottom, At Cursor, unset)
      // -> bottom-centre dock. It never chases the selected block/cursor
      // in slide mode (the contextual block bar handles that layer).
      if (!surfaceActive && !container.contains(document.activeElement)) {
        hide();
        return;
      }
      container.classList.remove("hidden");
      container.classList.remove("is-slide-dock", "is-docked", "is-docked-top");
      container.style.left = "";
      container.style.top = "";
      // Close insert popovers on sync, but leave the Slide menu to its
      // toggle/outside-click handling (sync fires on selection changes).
      insertMenu?.classList.add("hidden");
      slideInsertMenu?.classList.add("hidden");
      colorMenu?.classList.add("hidden");
      container.classList.add(getDockPosition() === "top" ? "is-docked-top" : "is-docked");
      return;
    }

    if (body.classList.contains("mode-preview")) {
      hide();
      return;
    }

    const view = getView();
    if (!view) {
      hide();
      return;
    }

    if (!scrollerWired) {
      const scroller = view.dom.querySelector(".cm-scroller");
      if (scroller) {
        scroller.addEventListener("scroll", () => requestAnimationFrame(sync), { passive: true });
        scrollerWired = true;
      }
    }

    const sel = view.state.selection.main;
    const hasSelection = sel.from !== sel.to;
    const barFocused = container.contains(document.activeElement);

    // The latch decides visibility (set by clicking/focusing the editor,
    // cleared by clicking away); a selection alone no longer resurrects
    // the bar. hasSelection below only chooses between floating-at-
    // selection and docked placement.
    if (!surfaceActive && !barFocused) {
      hide();
      return;
    }

    // Measure with the bar visible but not yet placed.
    container.classList.remove("hidden", "is-slide-dock", "is-docked", "is-docked-top");
    if (!hasSelection) {
      const dockPos = getDockPosition();
      if (dockPos === "bottom" || dockPos === "top") {
        // Collapsed cursor: dock the full bar top/bottom-centre (CSS) —
        // always discoverable while writing, never covering the cursor
        // line. A real selection floats the bar above the text instead.
        container.classList.add(dockPos === "top" ? "is-docked-top" : "is-docked");
        container.style.left = "";
        container.style.top = "";
        return;
      }
      // "cursor": fall through to the coordinate positioning below, anchored
      // at the (collapsed) cursor just like a selection anchor.
    }
    const coords = view.coordsAtPos(Math.min(sel.from, view.state.doc.length));
    if (!coords) {
      hide();
      return;
    }

    const barW = container.offsetWidth || 0;
    const barH = container.offsetHeight || 0;
    const margin = 8;
    let left = Math.max(margin, Math.min(coords.left, window.innerWidth - barW - margin));
    let top = coords.top - barH - margin;
    const headerBottom = document.getElementById("app-header")?.getBoundingClientRect().bottom || 0;
    if (top < headerBottom + margin) top = coords.bottom + margin;
    if (top + barH > window.innerHeight - margin) top = Math.max(headerBottom + margin, window.innerHeight - barH - margin);

    container.style.left = `${Math.round(left)}px`;
    container.style.top = `${Math.round(top)}px`;
  }

  // Exposed for main.js (tab switches, mode changes) and internal events.
  window.__qpsSyncFloatingToolbar = sync;
  container.__qpsSync = sync;

  // Latch setters: pointerdown anywhere outside the editor view or this
  // bar clears the latch; landing on the editor (mouse or keyboard focus)
  // sets it. Capture phase so the latch is updated before CodeMirror
  // handles the same event; the bar itself is exempt so its buttons/menus
  // don't hide it mid-interaction. In slide mode the editing surface is
  // the preview iframe, not the (locked) CodeMirror view, so editor
  // focus there must not set the latch.
  document.addEventListener("pointerdown", (e) => {
    if (container.contains(e.target)) return;
    // Slide-editing overlays live in the parent document too; using them
    // (e.g. block bar Fragment/Delete) is not clicking away from the
    // slide surface.
    if (e.target.closest?.("#qps-block-bar, #qps-mermaid-overlay-bar, .qps-dialog")) return;
    const view = getView();
    const inEditor = Boolean(view && view.dom.contains(e.target));
    surfaceActive = inEditor && !document.body.classList.contains("mode-slides");
    requestAnimationFrame(sync);
  }, true);
  document.addEventListener("focusin", (e) => {
    const view = getView();
    if (view && view.dom.contains(e.target) && !document.body.classList.contains("mode-slides")) {
      surfaceActive = true;
      requestAnimationFrame(sync);
    }
  }, true);

  // Slide surface: clicks/focus inside the preview iframe never reach the
  // parent document listeners above, so watch the iframe window directly.
  // Listening on the window (not the document) survives preview reloads,
  // and the guard flag prevents duplicate bindings. In non-slide modes an
  // iframe click counts as clicking away from the editor, hence assigning
  // the boolean rather than only ever setting the latch.
  function wirePreviewFrameSurface() {
    if (!previewFrame) return;
    let win = null;
    try { win = previewFrame.contentWindow; } catch { return; }
    if (!win || win.__qpsToolbarSurfaceBound) return;
    win.__qpsToolbarSurfaceBound = true;
    const markSurface = () => {
      surfaceActive = document.body.classList.contains("mode-slides");
      requestAnimationFrame(sync);
    };
    win.addEventListener("pointerdown", markSurface, true);
    win.addEventListener("focusin", markSurface, true);
  }
  if (previewFrame) {
    previewFrame.addEventListener("load", wirePreviewFrameSurface);
    wirePreviewFrameSurface();
  }

  document.addEventListener("selectionchange", () => requestAnimationFrame(sync));
  window.addEventListener("resize", () => requestAnimationFrame(sync));
  new MutationObserver(() => requestAnimationFrame(sync)).observe(document.body, {
    attributes: true,
    attributeFilter: ["class"]
  });
  viewRootFocusWatch(getView, sync, () => {
    if (!document.body.classList.contains("mode-slides")) surfaceActive = true;
  });
}

function viewRootFocusWatch(getView, sync, onSurfaceFocus) {
  // EditorView is created after mount; poll until available, then watch focus.
  let tries = 0;
  const timer = setInterval(() => {
    const view = getView();
    if (view) {
      clearInterval(timer);
      view.dom.addEventListener("focusin", () => requestAnimationFrame(sync));
      view.dom.addEventListener("focusout", () => requestAnimationFrame(() => setTimeout(sync, 0)));
      // Selection changes fired from keyboard navigation land here too.
      view.dom.addEventListener("keyup", () => requestAnimationFrame(sync));
      view.dom.addEventListener("mouseup", () => requestAnimationFrame(sync));
      // Seed the visibility latch if the editor already has focus (e.g.
      // autofocused before these listeners were attached).
      if (view.hasFocus || view.dom.contains(document.activeElement)) onSurfaceFocus?.();
      requestAnimationFrame(sync);
      return;
    }
    if (++tries > 200) clearInterval(timer);
  }, 100);
}
