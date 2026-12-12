import { appPrompt } from "./dialogs.js";
// app/src/toolbar.js
// Selection-aware formatting toolbar that dispatches CodeMirror 6 transactions.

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

export function mountFormattingToolbar({ container, getView, onUploadImage, onZoteroCite, onOpenDiagram, onSlideFormat }) {
  container.innerHTML = `
    <button type="button" class="paper-only-tool" data-action="h1" title="Heading 1">H1</button>
    <button type="button" class="paper-only-tool" data-action="h2" title="Heading 2">H2</button>
    <button type="button" class="paper-only-tool" data-action="h3" title="Heading 3">H3</button>
    <span class="toolbar-sep paper-only-tool"></span>
    <button type="button" data-action="bold" title="Bold"><b>B</b></button>
    <button type="button" data-action="italic" title="Italic"><i>I</i></button>
    <button type="button" data-action="code" title="Inline Code">&lt;c&gt;</button>
    <button type="button" data-action="link" title="Link">Link</button>
    <span class="toolbar-sep"></span>
    <button type="button" data-action="ul" title="Bullet List">• List</button>
    <button type="button" data-action="ol" title="Numbered List">1. List</button>
    <button type="button" class="slide-only-tool" data-action="indent" title="Indent List Item">Indent</button>
    <button type="button" data-action="outdent" title="Outdent List Item">Outdent</button>
    <button type="button" data-action="quote" title="Blockquote">&ldquo; Quote</button>
    <button type="button" class="slide-only-tool" data-action="fragment" title="Toggle Slide Fragment Animation">Fragment</button>
    <span class="toolbar-sep paper-only-tool"></span>
    <button type="button" class="paper-only-tool" data-action="footnote" title="Footnote">Fn</button>
    <button type="button" class="paper-only-tool" data-action="math-inline" title="Inline Math">$x$</button>
    <button type="button" class="paper-only-tool" data-action="math-display" title="Display Math">$$</button>
    <button type="button" class="paper-only-tool" data-action="chunk" title="Code Chunk">+ Chunk</button>
    <button type="button" class="paper-only-tool" data-action="diagram" title="Insert or Edit Mermaid Flowchart Diagram">Diagram</button>
    <button type="button" class="paper-only-tool" data-action="image" title="Insert Figure">Figure</button>
    <button type="button" class="paper-only-tool" data-action="zotero" title="Insert Citation from Zotero (Ctrl+Shift+C)">Zotero</button>
    <input type="file" id="toolbar-image-input" accept="image/*" style="display:none" />
  `;

  const fileInput = container.querySelector("#toolbar-image-input");
  fileInput.addEventListener("change", () => {
    const file = fileInput.files && fileInput.files[0];
    if (file) {
      onUploadImage(file);
      fileInput.value = "";
    }
  });

  container.addEventListener("mousedown", (e) => {
    if (document.body.classList.contains("mode-slides") && e.target.closest("button")) {
      e.preventDefault();
    }
  });

  container.addEventListener("click", async (e) => {
    const btn = e.target.closest("button");
    if (!btn) return;
    const action = btn.dataset.action;
    if (document.body.classList.contains("mode-slides")) {
      if (onSlideFormat) await onSlideFormat(action);
      return;
    }
    const view = getView();
    if (!view) return;

    switch (btn.dataset.action) {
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
  });
}
