// _extensions/paper-studio/src/paper-studio.js
// Main browser editor controller: manual save queue, no-reload inline sync,
// structural inserts with render-complete polling, pickers, and Edit/Preview modes.

import { serializeStudioBlock } from "./serializer.js";
import {
  splitFrontmatter,
  joinFrontmatter,
  parseYamlFields,
  updateYamlFields,
  patchQmdBlock,
  extractXrefs
} from "./qmd-parser.js";
import { createToolbar, createCitePicker, createXrefPicker } from "./ui-toolbar.js";
import { createOutlineSidebar, createMetadataModal, createSourceDrawer } from "./ui-panels.js";

const API_BASE = "http://127.0.0.1:4201";
const SCROLL_KEY = "studio_restore_scroll_y";

let isEditMode = true;
let allowUnload = false;
let lastActiveBlock = null;
let savedRange = null;

// Map<HTMLElement, { blockId: number, blockType: string, fingerprint: string }>
const pendingSyncs = new Map();

async function apiGet(endpoint) {
  const res = await fetch(`${API_BASE}${endpoint}`, { cache: "no-store" });
  if (!res.ok) throw new Error(`GET ${endpoint} failed (${res.status})`);
  return res.json();
}

async function apiPost(endpoint, payload) {
  const res = await fetch(`${API_BASE}${endpoint}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `POST ${endpoint} failed (${res.status})`);
  return data;
}

async function getRenderMtime() {
  const res = await fetch("/__studio_render_mtime", { cache: "no-store" });
  if (!res.ok) return 0;
  const data = await res.json();
  return Number(data.lastRenderCompleteAt || 0);
}

async function waitForRenderAndReload(beforeMtime, toolbar) {
  toolbar.setStatus("Rendering...");
  const deadline = Date.now() + 25000;

  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 300));
    const current = await getRenderMtime();
    if (current > beforeMtime) {
      break;
    }
  }

  sessionStorage.setItem(SCROLL_KEY, String(window.scrollY));
  allowUnload = true;
  window.location.reload();
}

function captureSelection() {
  const sel = window.getSelection();
  if (sel && sel.rangeCount > 0) {
    savedRange = sel.getRangeAt(0).cloneRange();
  }
}

function restoreSelection() {
  if (!savedRange) return;
  const sel = window.getSelection();
  sel.removeAllRanges();
  sel.addRange(savedRange);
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

function markAtomicWidgetsNonEditable(root = document) {
  const atoms = root.querySelectorAll(".studio-cite-wrap, .studio-math-wrap, .studio-inline-token, a.quarto-xref, a.footnote-ref");
  for (const el of atoms) {
    el.setAttribute("contenteditable", "false");
  }
}

function initStudio() {
  document.body.classList.add("studio-active", "studio-edit-mode", "studio-sidebar-open");

  // Restore scroll position after a structural reload
  const savedScroll = sessionStorage.getItem(SCROLL_KEY);
  if (savedScroll !== null) {
    sessionStorage.removeItem(SCROLL_KEY);
    window.scrollTo(0, parseInt(savedScroll, 10) || 0);
  }

  const blocks = Array.from(document.querySelectorAll(".studio-block:not(section)"));

  function setBlocksEditable(editable) {
    for (const block of blocks) {
      block.setAttribute("contenteditable", editable ? "true" : "false");
    }
    markAtomicWidgetsNonEditable(document);
  }

  setBlocksEditable(isEditMode);

  const sidebar = createOutlineSidebar();

  function markBlockDirty(blockEl) {
    if (!blockEl || !blockEl.classList.contains("studio-block")) return;
    if (!pendingSyncs.has(blockEl)) {
      pendingSyncs.set(blockEl, {
        blockId: parseInt(blockEl.getAttribute("data-studio-block-id") || "-1", 10),
        blockType: blockEl.getAttribute("data-studio-block-type") || "para",
        fingerprint: blockEl.getAttribute("data-studio-fingerprint") || ""
      });
    }
    blockEl.classList.add("studio-dirty");
    toolbar.setDirtyCount(pendingSyncs.size);
    toolbar.setStatus("Unsaved changes");
  }

  async function flushPendingInlineEdits({ noReload = true } = {}) {
    if (pendingSyncs.size === 0) return false;

    toolbar.setStatus("Saving...");
    const { content } = await apiGet("/qmd");
    let updatedQmd = content;

    for (const [blockEl, meta] of pendingSyncs.entries()) {
      const newMarkdown = serializeStudioBlock(blockEl, { docRoot: document });
      updatedQmd = patchQmdBlock(updatedQmd, {
        blockId: meta.blockId,
        blockType: meta.blockType,
        fingerprint: meta.fingerprint,
        newMarkdown
      });
    }

    // Normalize frontmatter trailing newlines on every save
    const parts = splitFrontmatter(updatedQmd);
    if (parts.hasFrontmatter) {
      updatedQmd = joinFrontmatter(parts.frontmatter, parts.body);
    }

    await apiPost("/save", { content: updatedQmd, noReload });

    for (const blockEl of pendingSyncs.keys()) {
      blockEl.classList.remove("studio-dirty");
      // Refresh fingerprint so subsequent saves before reload still match
      const text = blockEl.textContent.replace(/\s+/g, " ").trim().slice(0, 120);
      blockEl.setAttribute("data-studio-fingerprint", text);
    }
    pendingSyncs.clear();
    toolbar.setDirtyCount(0);
    sidebar.refresh();
    toolbar.setStatus("Saved");
    return true;
  }

  async function applyStructuralChange(transformFn) {
    try {
      await flushPendingInlineEdits({ noReload: true });
      const beforeMtime = await getRenderMtime();
      const { content } = await apiGet("/qmd");
      const nextContent = transformFn(content);
      await apiPost("/save", { content: nextContent, noReload: false });
      await waitForRenderAndReload(beforeMtime, toolbar);
    } catch (err) {
      toolbar.setStatus(`Error: ${err.message}`);
      window.alert(err.message);
    }
  }

  function insertStructuralSnippet(snippet) {
    return applyStructuralChange((qmd) => {
      const parts = splitFrontmatter(qmd);
      const trimmedBody = parts.body.replace(/\n+$/, "");
      const nextBody = `${trimmedBody}\n\n${snippet.trim()}\n`;
      return parts.hasFrontmatter ? joinFrontmatter(parts.frontmatter, nextBody) : nextBody;
    });
  }

  async function uploadAndInsertImage(file) {
    try {
      toolbar.setStatus("Uploading figure...");
      const dataBase64 = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error("Failed to read image file"));
        reader.readAsDataURL(file);
      });

      const uploaded = await apiPost("/upload-image", {
        filename: file.name,
        dataBase64
      });

      const caption = window.prompt("Figure caption:", file.name.replace(/\.[^.]+$/, "")) || "";
      const figId = `fig-${file.name.replace(/\.[^.]+$/, "").toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
      const md = `![${caption}](${uploaded.path}){#${figId}}`;
      await insertStructuralSnippet(md);
    } catch (err) {
      toolbar.setStatus(`Upload failed: ${err.message}`);
    }
  }

  const citePicker = createCitePicker({
    onInsert(qmdCite) {
      restoreSelection();
      toolbar.insertTokenHtml(
        `<span class="studio-cite-wrap" contenteditable="false" data-studio-qmd="${escapeAttr(qmdCite)}">${escapeHtml(qmdCite)}</span> `
      );
      if (lastActiveBlock) markBlockDirty(lastActiveBlock);
    }
  });

  const xrefPicker = createXrefPicker({
    onInsert(xrefToken) {
      restoreSelection();
      const id = xrefToken.replace(/^@/, "");
      toolbar.insertTokenHtml(
        `<a class="quarto-xref studio-inline-token" contenteditable="false" href="#${escapeAttr(id)}">${escapeHtml(xrefToken)}</a> `
      );
      if (lastActiveBlock) markBlockDirty(lastActiveBlock);
    }
  });

  const metadataModal = createMetadataModal({
    onSaveMetadata(updates) {
      applyStructuralChange((qmd) => {
        const parts = splitFrontmatter(qmd);
        const nextFm = updateYamlFields(parts.frontmatter, updates);
        return joinFrontmatter(nextFm, parts.body);
      });
    }
  });

  const sourceDrawer = createSourceDrawer({
    onSaveSource(rawText) {
      applyStructuralChange(() => {
        const parts = splitFrontmatter(rawText);
        return parts.hasFrontmatter ? joinFrontmatter(parts.frontmatter, parts.body) : rawText;
      });
    }
  });

  const toolbar = createToolbar({
    onToggleSidebar: () => sidebar.toggle(),
    onInlineMutation: () => {
      if (lastActiveBlock) markBlockDirty(lastActiveBlock);
    },
    onStructuralInsert: (snippet) => insertStructuralSnippet(snippet),
    onUploadImage: (file) => uploadAndInsertImage(file),
    onOpenCitePicker: async () => {
      captureSelection();
      try {
        const data = await apiGet("/bib");
        citePicker.open(data.entries || []);
      } catch (err) {
        toolbar.setStatus(`Bib error: ${err.message}`);
      }
    },
    onOpenXrefPicker: async () => {
      captureSelection();
      try {
        const { content } = await apiGet("/qmd");
        xrefPicker.open(extractXrefs(content));
      } catch (err) {
        toolbar.setStatus(`Xref error: ${err.message}`);
      }
    },
    onToggleMode: () => {
      isEditMode = !isEditMode;
      document.body.classList.toggle("studio-edit-mode", isEditMode);
      setBlocksEditable(isEditMode);
      toolbar.setModeLabel(isEditMode);
    },
    onOpenMetadata: async () => {
      try {
        const { content } = await apiGet("/qmd");
        const parts = splitFrontmatter(content);
        metadataModal.open(parseYamlFields(parts.frontmatter));
      } catch (err) {
        toolbar.setStatus(`Metadata error: ${err.message}`);
      }
    },
    onOpenSource: async () => {
      try {
        await flushPendingInlineEdits({ noReload: true });
        const { content } = await apiGet("/qmd");
        sourceDrawer.open(content);
      } catch (err) {
        toolbar.setStatus(`Source error: ${err.message}`);
      }
    },
    onExport: async (format) => {
      try {
        await flushPendingInlineEdits({ noReload: true });
        toolbar.setStatus(`Exporting ${format.toUpperCase()}...`);
        await apiPost("/export", { format });
        toolbar.setStatus(`Exported ${format.toUpperCase()}`);
      } catch (err) {
        toolbar.setStatus(`Export failed: ${err.message}`);
        window.alert(`Export failed:\n${err.message}`);
      }
    },
    onSave: async () => {
      try {
        await flushPendingInlineEdits({ noReload: true });
      } catch (err) {
        toolbar.setStatus(`Save error: ${err.message}`);
        window.alert(err.message);
      }
    },
    onShutdown: async () => {
      if (pendingSyncs.size > 0 && !window.confirm("You have unsaved edits. Stop server anyway?")) {
        return;
      }
      allowUnload = true;
      await apiPost("/shutdown", {}).catch(() => {});
      toolbar.setStatus("Server stopped");
    }
  });

  // Track edits inside .studio-block elements
  document.addEventListener("focusin", (e) => {
    const block = e.target.closest && e.target.closest(".studio-block:not(section)");
    if (block) lastActiveBlock = block;
  });

  document.addEventListener("input", (e) => {
    if (!isEditMode) return;
    const block = e.target.closest && e.target.closest(".studio-block:not(section)");
    if (block) {
      lastActiveBlock = block;
      markBlockDirty(block);
    }
  });

  // Keyboard shortcuts: Ctrl+S / Cmd+S (Save), Alt+E (Toggle Mode), '@' (Citation Picker)
  document.addEventListener("keydown", async (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
      if (sourceDrawer.isOpen()) return;
      e.preventDefault();
      try {
        await flushPendingInlineEdits({ noReload: true });
      } catch (err) {
        toolbar.setStatus(`Save error: ${err.message}`);
        window.alert(err.message);
      }
      return;
    }

    if (e.altKey && e.key.toLowerCase() === "e") {
      e.preventDefault();
      isEditMode = !isEditMode;
      document.body.classList.toggle("studio-edit-mode", isEditMode);
      setBlocksEditable(isEditMode);
      toolbar.setModeLabel(isEditMode);
      return;
    }

    if (isEditMode && e.key === "Enter" && !e.shiftKey) {
      const heading = document.activeElement?.closest("h1.studio-block, h2.studio-block, h3.studio-block, h4.studio-block, h5.studio-block, h6.studio-block");
      if (heading) {
        e.preventDefault();
        const nextEl = heading.nextElementSibling;
        if (nextEl && nextEl.matches(".studio-block:not(section)") && !/^H[1-6]$/.test(nextEl.tagName)) {
          nextEl.focus();
          const range = document.createRange();
          range.selectNodeContents(nextEl);
          range.collapse(true);
          const sel = window.getSelection();
          sel.removeAllRanges();
          sel.addRange(range);
        } else {
          const blockId = parseInt(heading.getAttribute("data-studio-block-id") || "-1", 10);
          const blockType = heading.getAttribute("data-studio-block-type") || "header-2";
          const fingerprint = heading.getAttribute("data-studio-fingerprint") || "";
          const headingMd = serializeStudioBlock(heading, { docRoot: document });
          applyStructuralChange((qmd) =>
            patchQmdBlock(qmd, {
              blockId,
              blockType,
              fingerprint,
              newMarkdown: `${headingMd}\n\nNew paragraph`
            })
          );
        }
        return;
      }
    }

    if (isEditMode && e.key === "@" && document.activeElement?.closest(".studio-block:not(section)")) {
      e.preventDefault();
      captureSelection();
      try {
        const data = await apiGet("/bib");
        citePicker.open(data.entries || []);
      } catch {
        // Ignore if bib fetch fails
      }
    }
  });

  // Drag-and-drop image upload
  document.addEventListener("dragover", (e) => {
    if (e.dataTransfer?.types?.includes("Files")) {
      e.preventDefault();
    }
  });

  document.addEventListener("drop", (e) => {
    const file = e.dataTransfer?.files?.[0];
    if (file && file.type.startsWith("image/")) {
      e.preventDefault();
      uploadAndInsertImage(file);
    }
  });

  // Warn before leaving with unsaved edits unless allowUnload is set
  window.addEventListener("beforeunload", (e) => {
    if (!allowUnload && pendingSyncs.size > 0) {
      e.preventDefault();
      e.returnValue = "";
    }
  });
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initStudio);
} else {
  initStudio();
}
