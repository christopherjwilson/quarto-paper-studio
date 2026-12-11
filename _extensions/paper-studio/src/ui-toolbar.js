// _extensions/paper-studio/src/ui-toolbar.js
// Top formatting toolbar, citation picker, and cross-reference picker.

function insertHtmlAtCursor(html) {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return false;
  const range = sel.getRangeAt(0);
  range.deleteContents();
  const tpl = document.createElement("template");
  tpl.innerHTML = html;
  const frag = tpl.content;
  const lastNode = frag.lastChild;
  range.insertNode(frag);
  if (lastNode) {
    const nextRange = document.createRange();
    nextRange.setStartAfter(lastNode);
    nextRange.collapse(true);
    sel.removeAllRanges();
    sel.addRange(nextRange);
  }
  return true;
}

function escapeAttr(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export function createToolbar(handlers) {
  const bar = document.createElement("div");
  bar.id = "studio-toolbar";
  bar.innerHTML = `
    <button type="button" data-action="toggle-sidebar" title="Toggle Outline">Outline</button>
    <span class="studio-sep"></span>
    <button type="button" data-action="insert-h1" title="Insert Heading 1">H1</button>
    <button type="button" data-action="insert-h2" title="Insert Heading 2">H2</button>
    <button type="button" data-action="insert-h3" title="Insert Heading 3">H3</button>
    <span class="studio-sep"></span>
    <button type="button" data-cmd="bold" title="Bold (Ctrl+B)"><b>B</b></button>
    <button type="button" data-cmd="italic" title="Italic (Ctrl+I)"><i>I</i></button>
    <button type="button" data-action="inline-code" title="Inline Code">&lt;c&gt;</button>
    <button type="button" data-action="link" title="Insert Link">Link</button>
    <span class="studio-sep"></span>
    <button type="button" data-cmd="insertUnorderedList" title="Bullet List">• List</button>
    <button type="button" data-cmd="insertOrderedList" title="Numbered List">1. List</button>
    <button type="button" data-cmd="indent" title="Indent">Indent</button>
    <button type="button" data-cmd="outdent" title="Outdent">Outdent</button>
    <button type="button" data-action="blockquote" title="Blockquote">&ldquo; Quote</button>
    <span class="studio-sep"></span>
    <button type="button" data-action="footnote" title="Insert Footnote">Footnote</button>
    <button type="button" data-action="inline-math" title="Inline Math ($...$)">$x$</button>
    <button type="button" data-action="display-math" title="Display Math ($$...$$)">$$</button>
    <button type="button" data-action="cite" title="Citation Picker (@)">@ Cite</button>
    <button type="button" data-action="xref" title="Cross-Reference Picker">@ Ref</button>
    <span class="studio-sep"></span>
    <button type="button" data-action="insert-image" title="Upload & Insert Figure">Figure</button>
    <button type="button" data-action="insert-chunk" title="Insert Code Chunk">+ Chunk</button>
    <input type="file" id="studio-image-input" accept="image/*" style="display:none" />
    <span class="studio-spacer"></span>
    <span id="studio-status">Ready</span>
    <button type="button" id="studio-mode-btn" data-action="toggle-mode" title="Toggle Edit/Preview (Alt+E)">Edit Mode</button>
    <button type="button" data-action="metadata" title="Edit YAML Metadata">Metadata</button>
    <button type="button" data-action="source" title="Open Raw .qmd Source">&lt;/&gt; Source</button>
    <button type="button" data-action="export-pdf" title="Export PDF">PDF</button>
    <button type="button" data-action="export-docx" title="Export DOCX">DOCX</button>
    <button type="button" id="studio-save-btn" class="studio-primary" data-action="save" disabled>Save</button>
    <button type="button" class="studio-danger" data-action="shutdown" title="Stop Local Server">Stop</button>
  `;

  document.body.appendChild(bar);

  const fileInput = bar.querySelector("#studio-image-input");
  fileInput.addEventListener("change", () => {
    const file = fileInput.files && fileInput.files[0];
    if (file) {
      handlers.onUploadImage(file);
      fileInput.value = "";
    }
  });

  // Prevent toolbar clicks from collapsing selection inside contentEditable
  bar.addEventListener("mousedown", (e) => {
    if (e.target.tagName === "BUTTON") {
      e.preventDefault();
    }
  });

  bar.addEventListener("click", (e) => {
    const btn = e.target.closest("button");
    if (!btn) return;

    const cmd = btn.dataset.cmd;
    if (cmd) {
      document.execCommand(cmd, false, null);
      handlers.onInlineMutation();
      return;
    }

    const action = btn.dataset.action;
    switch (action) {
      case "toggle-sidebar":
        handlers.onToggleSidebar();
        break;
      case "insert-h1":
      case "insert-h2":
      case "insert-h3": {
        const level = Number(action.slice(-1));
        const text = window.prompt(`Heading ${level} text:`);
        if (!text || !text.trim()) return;
        const slug = text.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
        const idAttr = slug ? ` {#sec-${slug}}` : "";
        handlers.onStructuralInsert(`\n${"#".repeat(level)} ${text.trim()}${idAttr}\n\nStart writing here.\n`);
        break;
      }
      case "inline-code": {
        const sel = window.getSelection();
        const text = sel && !sel.isCollapsed ? sel.toString() : "code";
        insertHtmlAtCursor(`<code>${escapeHtml(text)}</code>`);
        handlers.onInlineMutation();
        break;
      }
      case "link": {
        const url = window.prompt("Enter URL:", "https://");
        if (!url) return;
        const sel = window.getSelection();
        const label = sel && !sel.isCollapsed ? sel.toString() : url;
        insertHtmlAtCursor(`<a href="${escapeAttr(url)}">${escapeHtml(label)}</a>`);
        handlers.onInlineMutation();
        break;
      }
      case "blockquote":
        document.execCommand("formatBlock", false, "blockquote");
        handlers.onInlineMutation();
        break;
      case "footnote": {
        const note = window.prompt("Footnote text:");
        if (!note) return;
        const qmd = `^[${note}]`;
        insertHtmlAtCursor(
          `<span class="studio-inline-token" contenteditable="false" data-studio-qmd="${escapeAttr(qmd)}">[fn]</span> `
        );
        handlers.onInlineMutation();
        break;
      }
      case "inline-math": {
        const latex = window.prompt("Inline LaTeX math (without $):", "x_i");
        if (!latex) return;
        insertHtmlAtCursor(
          `<span class="studio-math-wrap" contenteditable="false" data-studio-latex="${escapeAttr(latex)}" data-studio-math-type="inline">$${escapeHtml(latex)}$</span> `
        );
        handlers.onInlineMutation();
        break;
      }
      case "display-math": {
        const latex = window.prompt("Display LaTeX math (without $$):", "y = \\beta_0 + \\beta_1 x");
        if (!latex) return;
        handlers.onStructuralInsert(`\n$$\n${latex}\n$$\n`);
        break;
      }
      case "cite":
        handlers.onOpenCitePicker();
        break;
      case "xref":
        handlers.onOpenXrefPicker();
        break;
      case "insert-image":
        fileInput.click();
        break;
      case "insert-chunk": {
        const lang = window.prompt("Code chunk language (e.g., r, python):", "python");
        if (!lang) return;
        handlers.onStructuralInsert(`\n\`\`\`{${lang.trim()}}\n# Code here\n\`\`\`\n`);
        break;
      }
      case "toggle-mode":
        handlers.onToggleMode();
        break;
      case "metadata":
        handlers.onOpenMetadata();
        break;
      case "source":
        handlers.onOpenSource();
        break;
      case "export-pdf":
        handlers.onExport("pdf");
        break;
      case "export-docx":
        handlers.onExport("docx");
        break;
      case "save":
        handlers.onSave();
        break;
      case "shutdown":
        handlers.onShutdown();
        break;
    }
  });

  const saveBtn = bar.querySelector("#studio-save-btn");
  const modeBtn = bar.querySelector("#studio-mode-btn");
  const statusEl = bar.querySelector("#studio-status");

  return {
    setDirtyCount(count) {
      saveBtn.disabled = count === 0;
      saveBtn.textContent = count > 0 ? `Save (${count})` : "Save";
    },
    setModeLabel(isEdit) {
      modeBtn.textContent = isEdit ? "Edit Mode" : "Preview Mode";
    },
    setStatus(text) {
      statusEl.textContent = text;
    },
    insertTokenHtml(html) {
      insertHtmlAtCursor(html);
    }
  };
}

export function createCitePicker({ onInsert }) {
  const el = document.createElement("div");
  el.className = "studio-popover";
  el.innerHTML = `
    <div class="studio-popover-header">
      <input type="text" class="cite-search" placeholder="Search citations by author, year, title, or key..." />
      <button type="button" class="cite-close">Close</button>
    </div>
    <div class="studio-popover-list"></div>
    <div class="studio-popover-footer">
      <input type="text" class="cite-locator" placeholder="Optional locator (e.g., p. 12)" />
      <button type="button" class="cite-insert studio-primary">Insert Citation</button>
    </div>
  `;
  document.body.appendChild(el);

  const searchInput = el.querySelector(".cite-search");
  const listEl = el.querySelector(".studio-popover-list");
  const locatorInput = el.querySelector(".cite-locator");
  const insertBtn = el.querySelector(".cite-insert");
  const closeBtn = el.querySelector(".cite-close");

  let entries = [];
  const selectedKeys = new Set();

  function renderList(filter = "") {
    const q = filter.trim().toLowerCase();
    const filtered = entries.filter(
      (e) =>
        !q ||
        e.key.toLowerCase().includes(q) ||
        e.author.toLowerCase().includes(q) ||
        e.year.toLowerCase().includes(q) ||
        e.title.toLowerCase().includes(q)
    );

    if (filtered.length === 0) {
      listEl.innerHTML = `<div class="studio-popover-item"><div class="item-meta">No matching bibliography entries.</div></div>`;
      return;
    }

    listEl.innerHTML = filtered
      .map(
        (e) => `
        <div class="studio-popover-item ${selectedKeys.has(e.key) ? "selected" : ""}" data-key="${escapeAttr(e.key)}">
          <div class="item-title">${escapeHtml(e.title || e.key)}</div>
          <div class="item-meta">@${escapeHtml(e.key)} — ${escapeHtml(e.author || "Unknown")} (${escapeHtml(e.year || "n.d.")})</div>
        </div>`
      )
      .join("");
  }

  listEl.addEventListener("click", (e) => {
    const item = e.target.closest(".studio-popover-item");
    if (!item || !item.dataset.key) return;
    const key = item.dataset.key;
    if (selectedKeys.has(key)) selectedKeys.delete(key);
    else selectedKeys.add(key);
    renderList(searchInput.value);
  });

  searchInput.addEventListener("input", () => renderList(searchInput.value));
  closeBtn.addEventListener("click", () => el.classList.remove("open"));

  insertBtn.addEventListener("click", () => {
    if (selectedKeys.size === 0) return;
    const keys = Array.from(selectedKeys);
    const locator = locatorInput.value.trim();
    const parts = keys.map((k, idx) =>
      idx === keys.length - 1 && locator ? `@${k}, ${locator}` : `@${k}`
    );
    const qmd = `[${parts.join("; ")}]`;
    el.classList.remove("open");
    onInsert(qmd);
  });

  return {
    open(bibEntries) {
      entries = bibEntries || [];
      selectedKeys.clear();
      searchInput.value = "";
      locatorInput.value = "";
      renderList("");
      el.classList.add("open");
      searchInput.focus();
    },
    close() {
      el.classList.remove("open");
    }
  };
}

export function createXrefPicker({ onInsert }) {
  const el = document.createElement("div");
  el.className = "studio-popover";
  el.innerHTML = `
    <div class="studio-popover-header">
      <input type="text" class="xref-search" placeholder="Filter cross-references (#fig-, #tbl-, #sec-, #eq-)..." />
      <button type="button" class="xref-close">Close</button>
    </div>
    <div class="studio-popover-list"></div>
  `;
  document.body.appendChild(el);

  const searchInput = el.querySelector(".xref-search");
  const listEl = el.querySelector(".studio-popover-list");
  const closeBtn = el.querySelector(".xref-close");
  let xrefs = [];

  function renderList(filter = "") {
    const q = filter.trim().toLowerCase();
    const filtered = xrefs.filter(
      (x) => !q || x.id.toLowerCase().includes(q) || x.context.toLowerCase().includes(q)
    );
    if (filtered.length === 0) {
      listEl.innerHTML = `<div class="studio-popover-item"><div class="item-meta">No cross-reference labels found in document.</div></div>`;
      return;
    }
    listEl.innerHTML = filtered
      .map(
        (x) => `
        <div class="studio-popover-item" data-id="${escapeAttr(x.id)}">
          <div class="item-title">@${escapeHtml(x.id)}</div>
          <div class="item-meta">${escapeHtml(x.context)}</div>
        </div>`
      )
      .join("");
  }

  listEl.addEventListener("click", (e) => {
    const item = e.target.closest(".studio-popover-item");
    if (!item || !item.dataset.id) return;
    el.classList.remove("open");
    onInsert(`@${item.dataset.id}`);
  });

  searchInput.addEventListener("input", () => renderList(searchInput.value));
  closeBtn.addEventListener("click", () => el.classList.remove("open"));

  return {
    open(items) {
      xrefs = items || [];
      searchInput.value = "";
      renderList("");
      el.classList.add("open");
      searchInput.focus();
    },
    close() {
      el.classList.remove("open");
    }
  };
}
