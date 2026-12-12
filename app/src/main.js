
function reloadPreviewFrame() {
  const frame = document.querySelector("#preview-pane iframe, #preview-frame, iframe");
  if (frame) {
    frame.src = `http://127.0.0.1:4203/?t=${Date.now()}`;
  }
}

// app/src/main.js
import { EditorView } from "@codemirror/view";
import { createQuartoEditor } from "./editor.js";
import { setBibEntriesEffect } from "./rich-widgets.js";
import { createOutlineController } from "./outline.js";
import { createAcademicAutocomplete } from "./autocomplete.js";
import { mountFormattingToolbar } from "./toolbar.js";
import { createMetadataModal } from "./metadata-modal.js";
import { createAppearanceModal } from "./appearance-modal.js";
import { splitFrontmatter, joinFrontmatter, parseYamlFields, updateYamlFields } from "./qmd-utils.js";

const API_BASE = "http://127.0.0.1:4201";
const MODES = ["split", "edit", "preview"];

let modeIndex = 0;
let savedContent = "";
let bibEntries = [];
let view = null;

const statusEl = document.getElementById("status-text");
const titleEl = document.getElementById("doc-title");
const saveBtn = document.getElementById("btn-save");
const modeBtn = document.getElementById("btn-mode");
const previewFrame = document.getElementById("preview-frame");
const editorHost = document.getElementById("editor-host");

const outline = createOutlineController({
  sidebarEl: document.getElementById("outline-sidebar"),
  listEl: document.getElementById("outline-list"),
  toggleBtn: document.getElementById("btn-outline"),
  getView: () => view
});

function setMode(idx) {
  modeIndex = idx % MODES.length;
  const mode = MODES[modeIndex];
  document.body.className = `mode-${mode}`;
  modeBtn.textContent = mode.charAt(0).toUpperCase() + mode.slice(1);
}

async function getRenderMtime() {
  const res = await fetch(`${API_BASE}/__studio_render_mtime`, { cache: "no-store" });
  const data = await res.json();
  return Number(data.lastRenderCompleteAt || 0);
}

async function refreshBibEntries() {
  try {
    const res = await fetch(`${API_BASE}/bib`, { cache: "no-store" });
    if (res.ok) {
      const data = await res.json();
      bibEntries = data.entries || [];
    if (view) view.dispatch({ effects: setBibEntriesEffect.of(bibEntries) });
    }
  } catch {
    // Ignore if no bibliography is configured
  }
}

async function uploadAndInsertImage(file) {
  if (!view || !file) return;
  statusEl.textContent = "Uploading figure...";

  try {
    const dataBase64 = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error("Failed to read image"));
      reader.readAsDataURL(file);
    });

    const res = await fetch(`${API_BASE}/upload-image`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ filename: file.name, dataBase64 })
    });
    const uploaded = await res.json();
    if (!res.ok) throw new Error(uploaded.error || "Upload failed");

    const baseName = file.name.replace(/\.[^.]+$/, "");
    const caption = window.prompt("Figure caption:", baseName) || baseName;
    const slug = baseName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "figure";
    const snippet = `\n![${caption}](${uploaded.path}){#fig-${slug}}\n`;

    const { from, to } = view.state.selection.main;
    view.dispatch({
      changes: { from, to, insert: snippet },
      selection: { anchor: from + snippet.length },
      scrollIntoView: true
    });
    view.focus();
    statusEl.textContent = "Unsaved changes";
  } catch (err) {
    statusEl.textContent = `Upload error: ${err.message}`;
  }
}

async function saveDocument() {
  if (!view) return;
  const content = view.state.doc.toString();
  statusEl.textContent = "Saving...";
  saveBtn.disabled = true;

  try {
    const beforeMtime = await getRenderMtime();
    const res = await fetch(`${API_BASE}/save`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content, noReload: false })
    });
    if (!res.ok) throw new Error(`Save failed (${res.status})`);

    savedContent = content;
    statusEl.textContent = "Rendering...";

    const deadline = Date.now() + 20000;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 250));
      if ((await getRenderMtime()) > beforeMtime) break;
    }

    previewFrame.src = `http://127.0.0.1:4203/?t=${Date.now()}`;
    refreshBibEntries();
    statusEl.textContent = "Saved";
  } catch (err) {
    statusEl.textContent = `Error: ${err.message}`;
    saveBtn.disabled = false;
  }
}

function ensureBibliographyInYaml(bibFile) {
  if (!view || !bibFile) return;
  const current = view.state.doc.toString();
  const parts = splitFrontmatter(current);
  const fields = parseYamlFields(parts.frontmatter);
  if (fields.bibliography && fields.bibliography.trim()) return;

  const nextFm = updateYamlFields(parts.frontmatter, { bibliography: bibFile });
  const nextDoc = joinFrontmatter(nextFm, parts.body);
  const pos = view.state.selection.main.head;
  const delta = nextDoc.length - current.length;
  view.dispatch({
    changes: { from: 0, to: view.state.doc.length, insert: nextDoc },
    selection: { anchor: Math.max(0, pos + delta) }
  });
}

async function searchZoteroEntries(query) {
  try {
    const res = await fetch(`${API_BASE}/zotero/search?q=${encodeURIComponent(query)}`, { cache: "no-store" });
    if (!res.ok) return [];
    const data = await res.json();
    return data.entries || [];
  } catch {
    return [];
  }
}

async function syncZoteroKey(citekey) {
  statusEl.textContent = `Syncing @${citekey} from Zotero...`;
  try {
    const res = await fetch(`${API_BASE}/zotero/sync`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ citekey })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Sync failed");
    ensureBibliographyInYaml(data.bibFile);
    await refreshBibEntries();
    statusEl.textContent = data.addedKeys?.length ? `Synced @${citekey} to ${data.bibFile}` : "Unsaved changes";
  } catch (err) {
    statusEl.textContent = `Zotero sync error: ${err.message}`;
  }
}

async function insertZoteroCayw() {
  if (!view) return;
  statusEl.textContent = "Waiting for Zotero picker...";
  try {
    const res = await fetch(`${API_BASE}/zotero/cayw`, { cache: "no-store" });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Zotero not reachable");
    if (data.cancelled || !data.citation) {
      statusEl.textContent = "Ready";
      return;
    }

    const { from, to } = view.state.selection.main;
    view.dispatch({
      changes: { from, to, insert: data.citation },
      selection: { anchor: from + data.citation.length },
      scrollIntoView: true
    });
    view.focus();

    ensureBibliographyInYaml(data.bibFile);
    await refreshBibEntries();
    statusEl.textContent = data.addedKeys?.length
      ? `Inserted & synced ${data.addedKeys.length} ref(s) to ${data.bibFile}`
      : "Unsaved changes";
  } catch (err) {
    statusEl.textContent = "Zotero unavailable";
    window.alert(`Could not reach Zotero Better BibTeX on port 23119.\nMake sure Zotero is open with Better BibTeX installed.\n\n(${err.message})`);
  }
}

mountFormattingToolbar({
  container: document.getElementById("toolbar-center"),
  getView: () => view,
  onUploadImage: uploadAndInsertImage,
  onZoteroCite: insertZoteroCayw
});

const welcomeScreen = document.getElementById("welcome-screen");
const stoppedOverlay = document.getElementById("stopped-overlay");
const fileMenuBtn = document.getElementById("btn-file-menu");
const fileMenu = document.getElementById("file-menu");
const fileMenuTemplates = document.getElementById("file-menu-templates");
const welcomeTemplateSelect = document.getElementById("welcome-template-select");

let hasOpenDoc = false;

async function waitForPreviewReady(timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch("http://127.0.0.1:4203/", { cache: "no-store" });
      if (res.ok) break;
    } catch {}
    await new Promise((r) => setTimeout(r, 300));
  }
  previewFrame.src = `http://127.0.0.1:4203/?t=${Date.now()}`;
}

async function loadDocumentIntoEditor({ path: docPath, content }) {
  reloadPreviewFrame();
  hasOpenDoc = true;
  savedContent = content || "";
  titleEl.textContent = (docPath || "").split("/").pop() || "Quarto Paper Studio";
  welcomeScreen.classList.add("hidden");

  if (view) {
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: savedContent },
      selection: { anchor: 0 }
    });
  }

  saveBtn.disabled = true;
  outline.render();
  await refreshBibEntries();
  statusEl.textContent = "Rendering...";
  await waitForPreviewReady();
  statusEl.textContent = "Ready";
}

function confirmDiscardIfDirty() {
  if (hasOpenDoc && view && view.state.doc.toString() !== savedContent) {
    return window.confirm("You have unsaved changes. Discard them and switch files?");
  }
  return true;
}

async function handleFileAction(endpoint, payload = {}) {
  fileMenu.classList.add("hidden");
  if (!confirmDiscardIfDirty()) return;

  statusEl.textContent = "Waiting for file dialog...";
  try {
    const res = await fetch(`${API_BASE}${endpoint}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    if (data.cancelled) {
      statusEl.textContent = hasOpenDoc ? "Ready" : "No file open";
      return;
    }
    await reloadPreviewFrame();
      loadDocumentIntoEditor(data);
  } catch (err) {
    statusEl.textContent = `File error: ${err.message}`;
    window.alert(`Could not open/create file:\n${err.message}`);
  }
}

async function loadTemplatesList() {
  try {
    const res = await fetch(`${API_BASE}/templates`, { cache: "no-store" });
    const data = await res.json();
    const templates = data.templates || [];

    fileMenuTemplates.innerHTML = "";
    welcomeTemplateSelect.innerHTML = "";

    for (const tpl of templates) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = tpl.replace(/\.qmd$/, "");
      btn.addEventListener("click", () => handleFileAction("/file/new-template", { template: tpl }));
      fileMenuTemplates.appendChild(btn);

      const opt = document.createElement("option");
      opt.value = tpl;
      opt.textContent = tpl.replace(/\.qmd$/, "");
      welcomeTemplateSelect.appendChild(opt);
    }
  } catch {}
}

const viewMenuBtn = document.getElementById("btn-view-menu");
const viewMenu = document.getElementById("view-menu");

function closeAllMenus() {
  fileMenu.classList.add("hidden");
  if (viewMenu) viewMenu.classList.add("hidden");
}

fileMenuBtn.addEventListener("click", (e) => {
  e.stopPropagation();
  const isHidden = fileMenu.classList.contains("hidden");
  closeAllMenus();
  if (isHidden) fileMenu.classList.remove("hidden");
});

if (viewMenuBtn && viewMenu) {
  viewMenuBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    const isHidden = viewMenu.classList.contains("hidden");
    closeAllMenus();
    if (isHidden) viewMenu.classList.remove("hidden");
  });
}

document.addEventListener("click", closeAllMenus);

fileMenu.querySelector("[data-file-action=open]").addEventListener("click", () => handleFileAction("/file/open"));
fileMenu.querySelector("[data-file-action=new-blank]").addEventListener("click", () => handleFileAction("/file/new-blank"));
document.getElementById("welcome-open").addEventListener("click", () => handleFileAction("/file/open"));
document.getElementById("welcome-blank").addEventListener("click", () => handleFileAction("/file/new-blank"));
document.getElementById("welcome-from-template").addEventListener("click", () => {
  const tpl = welcomeTemplateSelect.value;
  if (tpl) handleFileAction("/file/new-template", { template: tpl });
});

async function init() {
  try {
    await loadTemplatesList();

    const res = await fetch(`${API_BASE}/qmd`, { cache: "no-store" });
    const data = await res.json();

    const outlineListener = EditorView.updateListener.of((update) => {
      if (update.docChanged) outline.render();
      else if (update.selectionSet) outline.highlightActive();
    });

    const imageDropPasteHandler = EditorView.domEventHandlers({
      paste(event) {
        const items = event.clipboardData?.items;
        if (!items) return false;
        for (const item of items) {
          if (item.type.startsWith("image/")) {
            const file = item.getAsFile();
            if (file) {
              event.preventDefault();
              uploadAndInsertImage(file);
              return true;
            }
          }
        }
        return false;
      },
      drop(event) {
        const file = event.dataTransfer?.files?.[0];
        if (file && file.type.startsWith("image/")) {
          event.preventDefault();
          uploadAndInsertImage(file);
          return true;
        }
        return false;
      }
    });

    view = createQuartoEditor({
      parent: editorHost,
      initialDoc: data.content || "",
      onDocChange(current) {
        if (!hasOpenDoc) return;
        const dirty = current !== savedContent;
        saveBtn.disabled = !dirty;
        statusEl.textContent = dirty ? "Unsaved changes" : "Saved";
      },
      extraExtensions: [
        createAcademicAutocomplete({
          getBibEntries: () => bibEntries,
          searchZotero: searchZoteroEntries,
          onSelectZoteroKey: syncZoteroKey
        }),
        outlineListener,
        imageDropPasteHandler
      ]
    });

    if (data.open === false || !data.path) {
      hasOpenDoc = false;
      welcomeScreen.classList.remove("hidden");
      titleEl.textContent = "Quarto Paper Studio";
      statusEl.textContent = "No file open";
    } else {
      await reloadPreviewFrame();
      loadDocumentIntoEditor(data);
    }
  } catch (err) {
    statusEl.textContent = `Load error: ${err.message}`;
  }
}

const fullscreenBtn = document.getElementById("btn-fullscreen-editor");

function syncFullscreenUi() {
  const active = Boolean(document.fullscreenElement);
  document.body.classList.toggle("editor-fullscreen", active);
  if (fullscreenBtn) {
    fullscreenBtn.textContent = active
      ? "Exit Full Screen (Ctrl+Shift+F)"
      : "Full Screen (Ctrl+Shift+F)";
  }
  if (view) {
    requestAnimationFrame(() => view.requestMeasure());
  }
}

async function setEditorFullscreen(enabled) {
  try {
    if (enabled && !document.fullscreenElement) {
      await document.documentElement.requestFullscreen();
    } else if (!enabled && document.fullscreenElement) {
      await document.exitFullscreen();
    }
  } catch (err) {
    console.warn("[fullscreen] Failed to toggle browser fullscreen:", err);
  } finally {
    syncFullscreenUi();
  }
}

document.addEventListener("fullscreenchange", syncFullscreenUi);

if (fullscreenBtn) {
  fullscreenBtn.addEventListener("click", () => {
    setEditorFullscreen(!document.fullscreenElement);
  });
}

saveBtn.addEventListener("click", saveDocument);
modeBtn.addEventListener("click", () => setMode(modeIndex + 1));

document.addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
    e.preventDefault();
    if (!saveBtn.disabled) saveDocument();
  } else if ((e.ctrlKey || e.metaKey) && e.key === "\\") {
    e.preventDefault();
    setMode(modeIndex + 1);
  } else if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "f") {
    e.preventDefault();
    setEditorFullscreen(!document.fullscreenElement);
  } else if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "c") {
    e.preventDefault();
    insertZoteroCayw();
  }
});

window.addEventListener("beforeunload", (e) => {
  if (hasOpenDoc && view && view.state.doc.toString() !== savedContent) {
    e.preventDefault();
    e.returnValue = "";
  }
});

const metaBtn = document.getElementById("btn-meta");
const pdfBtn = document.getElementById("btn-pdf");
const docxBtn = document.getElementById("btn-docx");
const stopBtn = document.getElementById("btn-stop");

const metaModal = createMetadataModal({
  async onSave(updates) {
    if (!view || !hasOpenDoc) return;
    const current = view.state.doc.toString();
    const parts = splitFrontmatter(current);
    const nextFm = updateYamlFields(parts.frontmatter, updates);
    const nextDoc = joinFrontmatter(nextFm, parts.body);
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: nextDoc }
    });
    await saveDocument();
  }
});

metaBtn.addEventListener("click", () => {
  if (!view || !hasOpenDoc) return;
  const parts = splitFrontmatter(view.state.doc.toString());
  metaModal.open(parseYamlFields(parts.frontmatter));
});

async function exportDoc(format) {
  if (!view || !hasOpenDoc) return;
  if (view.state.doc.toString() !== savedContent) {
    await saveDocument();
  }
  statusEl.textContent = `Exporting ${format.toUpperCase()}...`;
  try {
    const res = await fetch(`${API_BASE}/export`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ format })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `Export failed (${res.status})`);
    statusEl.textContent = `Exported ${format.toUpperCase()}`;
  } catch (err) {
    statusEl.textContent = `Export error: ${err.message}`;
    window.alert(`Export failed:\n${err.message}`);
  }
}

pdfBtn.addEventListener("click", () => exportDoc("typst"));
docxBtn.addEventListener("click", () => exportDoc("docx"));

stopBtn.addEventListener("click", async () => {
  if (hasOpenDoc && view && view.state.doc.toString() !== savedContent) {
    if (!window.confirm("You have unsaved edits. Stop server anyway?")) return;
  }
  savedContent = view ? view.state.doc.toString() : savedContent;
  await fetch(`${API_BASE}/shutdown`, { method: "POST" }).catch(() => {});
  statusEl.textContent = "Server stopped";
  stoppedOverlay.classList.remove("hidden");
});

const appearanceModal = createAppearanceModal();
document.getElementById("btn-appearance").addEventListener("click", () => {
  appearanceModal.open();
});

init();


const gitHistoryBtn = document.getElementById("btn-git-history");
const gitModal = document.getElementById("git-history-modal");
const gitCloseBtn = document.getElementById("btn-close-git-history");
const gitStatusEl = document.getElementById("git-repo-status");
const gitInitPanel = document.getElementById("git-init-panel");
const gitInitBtn = document.getElementById("btn-git-init");
const gitCommitPanel = document.getElementById("git-commit-panel");
const gitCommitNote = document.getElementById("git-commit-note");
const gitCommitBtn = document.getElementById("btn-git-commit");
const gitCommitList = document.getElementById("git-commit-list");

async function refreshGitHistoryModal() {
  if (!gitStatusEl || !gitCommitList) return;
  gitStatusEl.textContent = "Checking repository status...";
  gitCommitList.innerHTML = "";
  try {
    const stRes = await fetch(`${API_BASE}/git/status`, { cache: "no-store" });
    const st = await stRes.json();
    if (!st.hasDoc) {
      gitStatusEl.textContent = "Open or create a .qmd document first.";
      gitInitPanel?.classList.add("hidden");
      gitCommitPanel?.classList.add("hidden");
      return;
    }
    if (!st.isRepo) {
      gitStatusEl.textContent = `No Git repository found in ${st.repoRoot || "the document folder"}.`;
      gitInitPanel?.classList.remove("hidden");
      gitCommitPanel?.classList.add("hidden");
      gitCommitList.textContent = "Initialize a local repository above to start recording timestamped commits.";
      return;
    }
    gitStatusEl.textContent = `Git repository detected: ${st.repoRoot}`;
    gitInitPanel?.classList.add("hidden");
    gitCommitPanel?.classList.remove("hidden");

    const histRes = await fetch(`${API_BASE}/git/history`, { cache: "no-store" });
    const hist = await histRes.json();
    const commits = hist.commits || [];
    if (!commits.length) {
      gitCommitList.textContent = "No commits recorded yet for this document.";
      return;
    }
    for (const c of commits) {
      const row = document.createElement("div");
      row.className = "git-commit-row";

      const info = document.createElement("div");
      const msg = document.createElement("div");
      msg.textContent = c.message;
      const meta = document.createElement("div");
      meta.className = "git-commit-meta";
      meta.textContent = `${c.hash} · ${c.date}`;
      info.appendChild(msg);
      info.appendChild(meta);

      const restoreBtn = document.createElement("button");
      restoreBtn.type = "button";
      restoreBtn.textContent = "Restore";
      restoreBtn.addEventListener("click", async () => {
        const rRes = await fetch(`${API_BASE}/git/restore`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ hash: c.hash })
        });
        const rData = await rRes.json();
        if (!rRes.ok || !rData.ok) {
          alert(`Could not restore revision: ${rData.error || "Unknown error"}`);
          return;
        }
        if (view) {
          view.dispatch({
            changes: { from: 0, to: view.state.doc.length, insert: rData.content }
          });
        }
        gitModal?.classList.add("hidden");
      });

      row.appendChild(info);
      row.appendChild(restoreBtn);
      gitCommitList.appendChild(row);
    }
  } catch (err) {
    gitStatusEl.textContent = `Error checking Git status: ${err.message}`;
  }
}

if (gitHistoryBtn && gitModal) {
  gitHistoryBtn.addEventListener("click", () => {
    gitModal.classList.remove("hidden");
    refreshGitHistoryModal();
  });
}

if (gitCloseBtn && gitModal) {
  gitCloseBtn.addEventListener("click", () => gitModal.classList.add("hidden"));
}

if (gitInitBtn) {
  gitInitBtn.addEventListener("click", async () => {
    const res = await fetch(`${API_BASE}/git/init`, { method: "POST" });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      alert(`Could not initialize Git repository: ${data.error || "Unknown error"}`);
      return;
    }
    await refreshGitHistoryModal();
  });
}

if (gitCommitBtn) {
  gitCommitBtn.addEventListener("click", async () => {
    if (typeof saveDocument === "function") {
      await saveDocument();
    }
    const message = gitCommitNote ? gitCommitNote.value : "";
    const res = await fetch(`${API_BASE}/git/commit`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message })
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      alert(`Could not commit revision: ${data.error || "Unknown error"}`);
      return;
    }
    if (gitCommitNote) gitCommitNote.value = "";
    await refreshGitHistoryModal();
  });
}

// Capture-phase delegated handler for the Git popover
document.addEventListener("click", (e) => {
  const toggleBtn = e.target && e.target.closest ? e.target.closest("#btn-git-panel") : null;
  const closeBtn = e.target && e.target.closest ? e.target.closest("#btn-close-git-history") : null;
  if (!toggleBtn && !closeBtn) return;

  const panel = document.getElementById("git-history-modal");
  if (!panel) return;

  e.preventDefault();
  e.stopPropagation();

  panel.classList.add("git-popover");
  panel.style.position = "fixed";
  panel.style.top = "72px";
  panel.style.right = "16px";
  panel.style.zIndex = "9999";
  panel.style.width = "min(440px, calc(100vw - 32px))";

  if (closeBtn) {
    panel.classList.add("hidden");
    panel.style.display = "none";
    return;
  }

  const isCurrentlyHidden = panel.classList.contains("hidden") || panel.style.display === "none" || getComputedStyle(panel).display === "none";
  panel.classList.toggle("hidden", !isCurrentlyHidden);
  panel.style.display = isCurrentlyHidden ? "block" : "none";

  if (isCurrentlyHidden && typeof refreshGitHistoryModal === "function") {
    refreshGitHistoryModal();
  }
}, true);
