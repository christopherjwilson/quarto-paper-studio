import { appPrompt } from "./dialogs.js";
// app/src/toolbar.js
// Floating, selection-aware formatting toolbar (Notion-style).
// - Non-empty selection in the editor: full bar anchored above the selection.
// - Collapsed cursor with editor focused: the full bar docked bottom-centre.
// - Slide mode: a fixed dock at the top centre of the preview (editor is locked there).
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
  `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;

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
  footnote: svg('<line x1="12" y1="6" x2="12" y2="18"></line><line x1="6.34" y1="9" x2="17.66" y2="15"></line><line x1="17.66" y1="9" x2="6.34" y2="15"></line>')
};

export function mountFormattingToolbar({ container, getView, onUploadImage, onZoteroCite, onOpenDiagram, onSlideFormat }) {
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
        <span class="toolbar-sep"></span>
        <button type="button" data-action="ul" title="Bullet List">${ICON.ul}</button>
        <button type="button" data-action="ol" title="Numbered List">${ICON.ol}</button>
        <button type="button" class="slide-only-tool" data-action="indent" title="Indent List Item">${ICON.indent}</button>
        <button type="button" data-action="outdent" title="Outdent List Item">${ICON.outdent}</button>
        <button type="button" data-action="quote" title="Blockquote"><span style="font-size:16px;line-height:1">&ldquo;</span></button>
        <button type="button" class="slide-only-tool" data-action="fragment" title="Toggle Slide Fragment Animation">Fragment</button>
        <span class="toolbar-sep paper-only-tool"></span>
      </span>
      <button type="button" class="float-insert-toggle paper-only-tool" id="float-insert-toggle" title="Insert at cursor" aria-haspopup="menu">${ICON.plus}<span>Insert</span></button>
      <span id="float-slide-slot"></span>
    </div>
    <div class="float-insert-menu hidden" id="float-insert-menu" role="menu">
      <button type="button" data-action="chunk" title="Insert a code chunk"><span class="menu-icon">${ICON.code}</span><span class="menu-label">Code Chunk</span></button>
      <button type="button" data-action="diagram" title="Insert or edit a Mermaid diagram"><span class="menu-icon">${ICON.diagram}</span><span class="menu-label">Diagram</span></button>
      <button type="button" data-action="image" title="Insert a figure"><span class="menu-icon">${ICON.image}</span><span class="menu-label">Figure</span></button>
      <button type="button" data-action="zotero" title="Insert citation from Zotero (Ctrl+Shift+C)"><span class="menu-icon">${ICON.book}</span><span class="menu-label">Citation (Zotero)</span><kbd>Ctrl+Shift+C</kbd></button>
      <div class="dropdown-divider"></div>
      <button type="button" data-action="footnote" title="Footnote"><span class="menu-icon">${ICON.footnote}</span><span class="menu-label">Footnote</span></button>
      <button type="button" data-action="math-inline" title="Inline Math"><span class="menu-icon menu-glyph">$x$</span><span class="menu-label">Inline Math</span></button>
      <button type="button" data-action="math-display" title="Display Math"><span class="menu-icon menu-glyph">$$</span><span class="menu-label">Display Math</span></button>
    </div>
    <input type="file" id="toolbar-image-input" accept="image/*" style="display:none" />
  `;

  const fileInput = container.querySelector("#toolbar-image-input");
  const insertMenu = container.querySelector("#float-insert-menu");
  const insertToggle = container.querySelector("#float-insert-toggle");

  fileInput.addEventListener("change", () => {
    const file = fileInput.files && fileInput.files[0];
    if (file) {
      onUploadImage(file);
      fileInput.value = "";
    }
  });

  insertToggle?.addEventListener("click", (e) => {
    e.stopPropagation();
    insertMenu?.classList.toggle("hidden");
  });

  container.addEventListener("mousedown", (e) => {
    // Keep the editor selection alive while interacting with the floating bar.
    if (e.target.closest("button")) e.preventDefault();
  });

  container.addEventListener("click", async (e) => {
    const btn = e.target.closest("button");
    if (!btn || btn.id === "float-insert-toggle") return;
    if (!btn.closest(".float-bar-main") && btn.closest(".float-insert-menu")) {
      insertMenu?.classList.add("hidden");
    }
    const action = btn.dataset.action;
    if (document.body.classList.contains("mode-slides")) {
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
        fileInput.click();
        break;
      case "diagram":
        if (onOpenDiagram) await onOpenDiagram();
        break;
      case "zotero":
        if (onZoteroCite) onZoteroCite();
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
    insertMenu?.classList.add("hidden");
  }

  function sync() {
    const body = document.body;
    const slideMode = body.classList.contains("mode-slides");

    if (slideMode) {
      container.classList.remove("hidden");
      container.classList.add("is-slide-dock");
      container.classList.remove("is-docked", "is-docked-top");
      container.style.left = "";
      container.style.top = "";
      insertMenu?.classList.add("hidden");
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
    const editorFocused = Boolean(view.hasFocus) || view.dom.contains(document.activeElement);
    const barFocused = container.contains(document.activeElement);

    if (!hasSelection && !editorFocused && !barFocused) {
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

  document.addEventListener("selectionchange", () => requestAnimationFrame(sync));
  window.addEventListener("resize", () => requestAnimationFrame(sync));
  new MutationObserver(() => requestAnimationFrame(sync)).observe(document.body, {
    attributes: true,
    attributeFilter: ["class"]
  });
  viewRootFocusWatch(getView, sync);
}

function viewRootFocusWatch(getView, sync) {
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
      requestAnimationFrame(sync);
      return;
    }
    if (++tries > 200) clearInterval(timer);
  }, 100);
}
