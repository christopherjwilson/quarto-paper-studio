// app/src/main.js
import { EditorView } from "@codemirror/view";
import { createQuartoEditor, editableCompartment } from "./editor.js";
import { createSlideEditorController, isRevealJsDocument } from "./slide-editor.js";
import { openMermaidDesignerModal, findMermaidBlockAtPos } from "./mermaid-designer.js";
import { setBibEntriesEffect } from "./rich-widgets.js";
import { createOutlineController } from "./outline.js";
import { createAcademicAutocomplete } from "./autocomplete.js";
import { mountFormattingToolbar } from "./toolbar.js";
import { createMetadataModal } from "./metadata-modal.js";
import { createAppearanceModal } from "./appearance-modal.js";
import { appPrompt, appConfirm, appAlert, appTemplatePicker, appCloseChoice } from "./dialogs.js";
import { splitFrontmatter, joinFrontmatter, parseYamlFields, updateYamlFields } from "./qmd-utils.js";

const API_BASE = "http://127.0.0.1:4201";
const MODES = ["split", "edit", "preview", "slides"];
let slideEditor = null;

let modeIndex = 1;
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

function syncRevealJsModeAvailability(docText) {
  const isSlides = isRevealJsDocument(docText);
  const slidesBtn = document.getElementById("btn-mode-slides");
  if (slidesBtn) slidesBtn.classList.toggle("hidden", !isSlides);
  if (!isSlides && MODES[modeIndex] === "slides") {
    setMode(1);
  }
}

function setMode(idx) {
  const docText = view ? view.state.doc.toString() : savedContent;
  const allowSlides = isRevealJsDocument(docText);
  let targetIdx = idx % MODES.length;
  if (MODES[targetIdx] === "slides" && !allowSlides) {
    targetIdx = 0;
  }
  modeIndex = targetIdx;
  const mode = MODES[modeIndex];
  const isSlideMode = mode === "slides";

  document.body.classList.remove("mode-split", "mode-edit", "mode-preview", "mode-slides");
  document.body.classList.add(`mode-${mode}`);
  document.querySelectorAll(".mode-seg-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.mode === mode);
  });

  if (view) {
    view.dispatch({
      effects: editableCompartment.reconfigure(EditorView.editable.of(!isSlideMode))
    });
    requestAnimationFrame(() => view.requestMeasure());
  }

  if (slideEditor) {
    slideEditor.setActive(isSlideMode);
  }

  if (mode !== "edit" && typeof syncPreviewPane === "function") {
    syncPreviewPane(false);
  }
  if (isSlideMode && !previewState.htmlExists && !previewState.isRendering && typeof renderDocument === "function") {
    renderDocument({ openPreviewIfHidden: false });
  }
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
  if (!view || !file || !hasOpenDoc) return;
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
    const caption = (await appPrompt({ title: "Insert Figure", message: "Figure caption:", defaultValue: baseName, confirmLabel: "Insert" })) || baseName;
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

async function saveDocument(opts) {
  if (!view || !hasOpenDoc) return false;
  const skipAutoRender = Boolean(opts && opts.skipAutoRender === true);
  const content = view.state.doc.toString();
  statusEl.textContent = "Saving...";
  saveBtn.disabled = true;

  try {
    const res = await fetch(`${API_BASE}/save`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content })
    });
    if (!res.ok) throw new Error(`Save failed (${res.status})`);

    savedContent = content;
    refreshBibEntries();
  if (typeof window.__qpsRefreshFiles === "function") window.__qpsRefreshFiles();
    statusEl.textContent = "Saved";

    if (!skipAutoRender && typeof isAutoRenderEnabled === "function" && isAutoRenderEnabled()) {
      await renderDocument({ openPreviewIfHidden: false });
    } else if (typeof fetchPreviewStatus === "function") {
      await fetchPreviewStatus();
    }
    return true;
  } catch (err) {
    statusEl.textContent = `Error: ${err.message}`;
    saveBtn.disabled = false;
    return false;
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
  if (!view || !hasOpenDoc) return;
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
    await appAlert({ title: "Zotero Connection Error", message: `Could not reach Zotero Better BibTeX on port 23119.\nMake sure Zotero is open with Better BibTeX installed.\n\n(${err.message})` });
  }
}

async function openDiagramDesignerForEditor(targetPos = null) {
  if (!view || !hasOpenDoc) return;
  const docText = view.state.doc.toString();
  const lookupPos = typeof targetPos === "number" ? targetPos : view.state.selection.main.head;
  const existing = findMermaidBlockAtPos(docText, lookupPos);

  await openMermaidDesignerModal({
    initialBlock: existing ? existing.blockText : "",
    saveLabel: existing ? "Update Diagram" : "Insert Diagram",
    async onSave(fencedBlock) {
      if (existing) {
        view.dispatch({
          changes: { from: existing.from, to: existing.to, insert: fencedBlock },
          selection: { anchor: existing.from + fencedBlock.length },
          scrollIntoView: true
        });
      } else {
        const { from, to } = view.state.selection.main;
        const prefix = from > 0 && view.state.sliceDoc(from - 1, from) !== "\n" ? "\n\n" : "\n";
        const text = `${prefix}${fencedBlock}\n`;
        view.dispatch({
          changes: { from, to, insert: text },
          selection: { anchor: from + text.length },
          scrollIntoView: true
        });
      }
      view.focus();
    }
  });
}

window.addEventListener("qps:edit-mermaid", (e) => {
  openDiagramDesignerForEditor(e.detail?.pos);
});

const formatBarRight = document.getElementById("format-bar-right");
if (formatBarRight && !document.getElementById("btn-present-slides")) {
  const presentBtn = document.createElement("button");
  presentBtn.type = "button";
  presentBtn.id = "btn-present-slides";
  presentBtn.className = "slide-only-tool";
  presentBtn.textContent = "Present Full Screen";
  presentBtn.title = "Open Reveal.js deck in full-screen presentation tab";
  presentBtn.addEventListener("click", () => slideEditor?.presentFullScreen());
  formatBarRight.appendChild(presentBtn);
}

mountFormattingToolbar({
  container: document.getElementById("toolbar-center"),
  getView: () => view,
  onUploadImage: uploadAndInsertImage,
  onZoteroCite: insertZoteroCayw,
  onOpenDiagram: () => openDiagramDesignerForEditor(),
  onSlideFormat: (cmd) => slideEditor?.applyFormatCommand(cmd)
});

const welcomeScreen = document.getElementById("welcome-screen");
const stoppedOverlay = document.getElementById("stopped-overlay");
const fileMenuBtn = document.getElementById("btn-file-menu");
const fileMenu = document.getElementById("file-menu");
const fileMenuTemplates = document.getElementById("file-menu-templates");
const welcomeTemplateSelect = document.getElementById("welcome-template-select");

let hasOpenDoc = false;
let workspaceDir = null;

const workspaceEmptyFolderEl = document.getElementById("workspace-empty-folder");

function hasWorkspace() {
  return Boolean(workspaceDir);
}

// Seam for future tabs: today there is exactly one open document, so closing
// it is always closing the last one. Tabs will replace this with a count.
function isLastOpenDocument() {
  return hasOpenDoc;
}

function deriveWorkspaceDir(docPath) {
  if (!docPath) return null;
  const cleaned = String(docPath).replace(/\/+$/, "");
  const idx = cleaned.lastIndexOf("/");
  if (idx > 0) return cleaned.slice(0, idx);
  return idx === 0 ? "/" : null;
}

function folderLabel(dir) {
  const parts = String(dir || "").split("/").filter(Boolean);
  return parts[parts.length - 1] || String(dir || "");
}

function enterNoDocumentState(nextWorkspaceDir = null) {
  docLoadSeq++;
  hasOpenDoc = false;
  workspaceDir = nextWorkspaceDir || null;
  savedContent = "";
  bibEntries = [];

  if (view) {
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: "" },
      selection: { anchor: 0 }
    });
  }

  const retained = Boolean(workspaceDir);
  document.body.classList.add("no-doc");
  document.body.classList.toggle("workspace-retained", retained);

  if (retained) {
    welcomeScreen.classList.add("hidden");
    if (workspaceEmptyFolderEl) {
      workspaceEmptyFolderEl.textContent = folderLabel(workspaceDir);
      workspaceEmptyFolderEl.title = workspaceDir;
    }
    titleEl.textContent = folderLabel(workspaceDir);
    titleEl.title = workspaceDir;
    statusEl.textContent = "No file open";
  } else {
    welcomeScreen.classList.remove("hidden");
    titleEl.textContent = "Quarto Paper Studio";
    titleEl.title = "";
    statusEl.textContent = "No file open";
  }

  saveBtn.disabled = true;
  previewState = {
    hasDoc: false,
    htmlExists: false,
    previewUrl: null,
    isOutdated: false,
    isRendering: false,
    lastError: null
  };
  loadedPreviewUrl = null;
  if (previewFrame) previewFrame.src = "about:blank";

  setMode(1);
  outline.render();
  if (typeof updatePreviewIndicators === "function") updatePreviewIndicators();
  refreshBibEntries();
  if (typeof window.__qpsRefreshFiles === "function") window.__qpsRefreshFiles();
  if (retained && typeof window.__qpsOpenFilesSidebar === "function") window.__qpsOpenFilesSidebar();
}

let docLoadSeq = 0;

async function loadDocumentIntoEditor({ path: docPath, content }) {
  const seq = ++docLoadSeq;
  hasOpenDoc = true;
  workspaceDir = deriveWorkspaceDir(docPath) || workspaceDir;
  document.body.classList.remove("no-doc", "workspace-retained");
  savedContent = content || "";
  titleEl.textContent = (docPath || "").split("/").pop() || "Quarto Paper Studio";
  titleEl.title = docPath || "";
  welcomeScreen.classList.add("hidden");

  syncRevealJsModeAvailability(savedContent);
  // Open Reveal.js decks directly in exclusive Slide Editor mode; open papers in Edit mode
  setMode(isRevealJsDocument(savedContent) ? MODES.indexOf("slides") : 1);

  if (view) {
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: savedContent },
      selection: { anchor: 0 }
    });
  }

  saveBtn.disabled = true;
  outline.render();
  statusEl.textContent = "Ready";

  refreshBibEntries();
  if (typeof preloadExistingPreviewInBackground === "function") {
    preloadExistingPreviewInBackground(seq);
  }
}

async function confirmDiscardIfDirty() {
  if (hasOpenDoc && view && view.state.doc.toString() !== savedContent) {
    return await appConfirm({
      title: "Unsaved Changes",
      message: "You have unsaved changes. Discard them and continue?",
      confirmLabel: "Discard Changes",
      danger: true
    });
  }
  return true;
}

async function closeActiveDocument() {
  fileMenu.classList.add("hidden");
  if (!hasOpenDoc) return;
  if (!(await confirmDiscardIfDirty())) return;

  let closeFolder = false;
  if (isLastOpenDocument() && workspaceDir) {
    const choice = await appCloseChoice({
      title: "Close Document",
      message: `Close ${(titleEl.textContent || "this document").trim()}? Also close the workspace folder ${folderLabel(workspaceDir)}?`,
      fileLabel: "Close Document",
      folderLabel: "Close Document & Folder"
    });
    if (!choice) return;
    closeFolder = choice === "folder";
  }

  try {
    statusEl.textContent = "Closing document...";
    const res = await fetch(`${API_BASE}/file/close`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ closeFolder })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    enterNoDocumentState(closeFolder ? null : data.projectDir || workspaceDir);
  } catch (err) {
    statusEl.textContent = hasOpenDoc ? "Ready" : "No file open";
    await appAlert({ title: "Close Document Failed", message: `Could not close document:\n${err.message}` });
  }
}

async function closeWorkspaceFolder() {
  fileMenu.classList.add("hidden");
  if (!workspaceDir || hasOpenDoc) return;
  const ok = await appConfirm({
    title: "Close Workspace Folder",
    message: `Close the workspace folder ${folderLabel(workspaceDir)}? No document is open; this returns to the blank start screen.`,
    confirmLabel: "Close Workspace Folder",
    danger: true
  });
  if (!ok) return;

  try {
    statusEl.textContent = "Closing workspace...";
    const res = await fetch(`${API_BASE}/file/close`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ closeFolder: true })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    enterNoDocumentState(null);
  } catch (err) {
    statusEl.textContent = "No file open";
    await appAlert({ title: "Close Workspace Folder Failed", message: `Could not close workspace folder:\n${err.message}` });
  }
}

async function handleFileAction(endpoint, payload = {}) {
  fileMenu.classList.add("hidden");
  if (!(await confirmDiscardIfDirty())) return;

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
    await loadDocumentIntoEditor(data);
  } catch (err) {
    statusEl.textContent = `File error: ${err.message}`;
    await appAlert({ title: "File Error", message: `Could not open/create file:\n${err.message}` });
  }
}

let cachedTemplateItems = [];

async function loadTemplatesList() {
  try {
    const res = await fetch(`${API_BASE}/templates`, { cache: "no-store" });
    const data = await res.json();
    const templates = data.templates || [];
    cachedTemplateItems = Array.isArray(data.templateItems) && data.templateItems.length > 0
      ? data.templateItems
      : templates.map((file) => ({
          file,
          slug: file.replace(/\.qmd$/, ""),
          title: file.replace(/\.qmd$/, ""),
          description: "",
          format: ""
        }));

    if (fileMenuTemplates) fileMenuTemplates.innerHTML = "";
    if (welcomeTemplateSelect) welcomeTemplateSelect.innerHTML = "";

    for (const item of cachedTemplateItems) {
      const tpl = item.file;
      if (fileMenuTemplates) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.textContent = item.title || tpl.replace(/\.qmd$/, "");
        btn.addEventListener("click", () => handleFileAction("/file/new-template", { template: tpl }));
        fileMenuTemplates.appendChild(btn);
      }

      if (welcomeTemplateSelect) {
        const opt = document.createElement("option");
        opt.value = tpl;
        opt.textContent = item.title || tpl.replace(/\.qmd$/, "");
        welcomeTemplateSelect.appendChild(opt);
      }
    }
  } catch {}
}

document.getElementById("btn-new-from-template")?.addEventListener("click", async () => {
  closeAllMenus();
  if (cachedTemplateItems.length === 0) {
    await loadTemplatesList();
  }
  const chosen = await appTemplatePicker({ templates: cachedTemplateItems });
  if (chosen) {
    await handleFileAction("/file/new-template", { template: chosen });
  }
});

const viewMenuBtn = document.getElementById("btn-view-menu");
const viewMenu = document.getElementById("view-menu");

function closeAllMenus() {
  fileMenu.classList.add("hidden");
  if (viewMenu) viewMenu.classList.add("hidden");
  const rMenu = document.getElementById("render-menu");
  if (rMenu) rMenu.classList.add("hidden");
}

fileMenuBtn.addEventListener("click", (e) => {
  e.stopPropagation();
  const isHidden = fileMenu.classList.contains("hidden");
  closeAllMenus();
  if (isHidden) {
    const closeDocBtn = document.getElementById("btn-close-doc");
    const closeWorkspaceBtn = document.getElementById("btn-close-workspace");
    if (closeDocBtn) closeDocBtn.disabled = !hasOpenDoc;
    if (closeWorkspaceBtn) closeWorkspaceBtn.disabled = !hasWorkspace() || hasOpenDoc;
    fileMenu.classList.remove("hidden");
  }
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

document.getElementById("btn-close-doc")?.addEventListener("click", closeActiveDocument);
document.getElementById("btn-close-workspace")?.addEventListener("click", closeWorkspaceFolder);
document.getElementById("workspace-empty-open-workspace")?.addEventListener("click", () => {
  if (typeof window.__qpsOpenFilesSidebar === "function") window.__qpsOpenFilesSidebar();
});
document.getElementById("workspace-empty-open")?.addEventListener("click", () => handleFileAction("/file/open"));
document.getElementById("workspace-empty-blank")?.addEventListener("click", () => handleFileAction("/file/new-blank"));
document.getElementById("workspace-empty-close-folder")?.addEventListener("click", closeWorkspaceFolder);
fileMenu.querySelector("[data-file-action=open]").addEventListener("click", () => handleFileAction("/file/open"));
fileMenu.querySelector("[data-file-action=new-blank]").addEventListener("click", () => handleFileAction("/file/new-blank"));
document.getElementById("welcome-open").addEventListener("click", () => handleFileAction("/file/open"));
document.getElementById("welcome-blank").addEventListener("click", () => handleFileAction("/file/new-blank"));
document.getElementById("welcome-from-template").addEventListener("click", () => {
  const tpl = welcomeTemplateSelect.value;
  if (tpl) handleFileAction("/file/new-template", { template: tpl });
});


slideEditor = createSlideEditorController({
  API_BASE,
  previewFrame,
  previewPane: document.getElementById("preview-pane"),
  getQmd: () => (view ? view.state.doc.toString() : savedContent),
  async applyQmdUpdate(nextQmd, opts = {}) {
    if (!view || !hasOpenDoc) return;
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: nextQmd }
    });
    const ok = await saveDocument({ skipAutoRender: true });
    if (ok && opts.autoRender && typeof renderDocument === "function") {
      await renderDocument({ openPreviewIfHidden: false });
    }
  },
  appConfirm,
  appAlert,
  appPrompt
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
        syncRevealJsModeAvailability(current);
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
      enterNoDocumentState(data.projectDir || null);
    } else {
      await loadDocumentIntoEditor(data);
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
    const labelSpan = fullscreenBtn.querySelector("span") || fullscreenBtn;
    labelSpan.textContent = active ? "Exit Full Screen" : "Full Screen";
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
if (modeBtn) modeBtn.addEventListener("click", () => setMode(modeIndex + 1));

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
    await appAlert({ title: "Export Failed", message: `Export failed:\n${err.message}` });
  }
}

pdfBtn?.addEventListener("click", () => exportDoc("typst"));
docxBtn?.addEventListener("click", () => exportDoc("docx"));

stopBtn.addEventListener("click", async () => {
  if (hasOpenDoc && view && view.state.doc.toString() !== savedContent) {
    if (!(await appConfirm({ title: "Stop Server", message: "You have unsaved edits. Stop server anyway?", confirmLabel: "Stop Server", danger: true }))) return;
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

let selectedGitDiffFile = null;

function renderDiffLines(container, diffText, targetRelFile) {
  container.innerHTML = "";
  const cleaned = String(diffText || "").replace(/\r\n/g, "\n");
  if (!cleaned.trim()) {
    const empty = document.createElement("div");
    empty.className = "git-diff-empty";
    empty.textContent = targetRelFile
      ? `No uncommitted changes in ${targetRelFile}.`
      : "No uncommitted changes in the working tree.";
    container.appendChild(empty);
    return;
  }
  for (const line of cleaned.split("\n")) {
    const span = document.createElement("span");
    span.className = "git-diff-line";
    if (line.startsWith("+++") || line.startsWith("---") || line.startsWith("diff --git") || line.startsWith("index ")) {
      span.classList.add("meta");
    } else if (line.startsWith("@@")) {
      span.classList.add("hunk");
    } else if (line.startsWith("+")) {
      span.classList.add("add");
    } else if (line.startsWith("-")) {
      span.classList.add("del");
    }
    span.textContent = line || " ";
    container.appendChild(span);
  }
}

async function refreshGitDiffPreview(overrideFile = null) {
  const diffSection = document.getElementById("git-diff-section");
  const unsavedBanner = document.getElementById("git-unsaved-banner");
  const changedFilesEl = document.getElementById("git-changed-files");
  const diffViewerEl = document.getElementById("git-diff-viewer");
  const targetLabelEl = document.getElementById("git-diff-target-label");
  if (!diffSection || !changedFilesEl || !diffViewerEl) return;

  const isDirty = Boolean(hasOpenDoc && view && view.state.doc.toString() !== savedContent);
  if (unsavedBanner) {
    unsavedBanner.classList.toggle("hidden", !isDirty);
  }

  try {
    const fileParam = overrideFile || selectedGitDiffFile;
    const qs = fileParam ? `?file=${encodeURIComponent(fileParam)}` : "";
    const res = await fetch(`${API_BASE}/git/diff${qs}`, { cache: "no-store" });
    const data = await res.json();
    if (!res.ok || !data.isRepo) {
      diffSection.classList.add("hidden");
      return;
    }

    diffSection.classList.remove("hidden");
    selectedGitDiffFile = data.targetRelFile || data.activeRelFile || null;
    if (targetLabelEl) {
      targetLabelEl.textContent = selectedGitDiffFile || "";
    }

    changedFilesEl.innerHTML = "";
    const files = data.changedFiles || [];
    for (const f of files) {
      const pill = document.createElement("button");
      pill.type = "button";
      pill.className = "git-file-pill" + (f.relPath === selectedGitDiffFile ? " active" : "");
      pill.title = `${f.label}: ${f.relPath}`;

      const badge = document.createElement("span");
      badge.className = "git-file-badge";
      badge.textContent = f.code;

      const name = document.createElement("span");
      name.textContent = f.relPath;

      pill.appendChild(badge);
      pill.appendChild(name);
      pill.addEventListener("click", () => {
        selectedGitDiffFile = f.relPath;
        refreshGitDiffPreview(f.relPath);
      });
      changedFilesEl.appendChild(pill);
    }

    renderDiffLines(diffViewerEl, data.diffText, selectedGitDiffFile);
  } catch (err) {
    diffSection.classList.remove("hidden");
    diffViewerEl.textContent = `Could not load diff: ${err.message}`;
  }
}

let activeGitHistoryScope = "file";

function syncGitHistoryTabUI() {
  const tabFile = document.getElementById("btn-git-tab-file");
  const tabProject = document.getElementById("btn-git-tab-project");
  if (tabFile) {
    const isFile = activeGitHistoryScope === "file";
    tabFile.classList.toggle("active", isFile);
    tabFile.style.fontWeight = isFile ? "600" : "400";
  }
  if (tabProject) {
    const isProj = activeGitHistoryScope === "project";
    tabProject.classList.toggle("active", isProj);
    tabProject.style.fontWeight = isProj ? "600" : "400";
  }
}

async function refreshGitHistoryModal(skipDiffRefresh = false) {
  if (!gitStatusEl || !gitCommitList) return;
  gitStatusEl.textContent = "Checking repository status...";
  gitCommitList.innerHTML = "";
  const diffSection = document.getElementById("git-diff-section");
  const tabsEl = document.getElementById("git-history-tabs");
  try {
    const stRes = await fetch(`${API_BASE}/git/status`, { cache: "no-store" });
    const st = await stRes.json();
    const gitIgnoreBtn = document.getElementById("btn-git-gitignore");
    if (!st.hasDoc) {
      gitStatusEl.textContent = "Open or create a .qmd document first.";
      gitInitPanel?.classList.add("hidden");
      gitCommitPanel?.classList.add("hidden");
      gitIgnoreBtn?.classList.add("hidden");
      tabsEl?.classList.add("hidden");
      return;
    }
    if (!st.isRepo) {
      gitStatusEl.textContent = `No Git repository found in ${st.repoRoot || "the document folder"}.`;
      gitInitPanel?.classList.remove("hidden");
      gitCommitPanel?.classList.add("hidden");
      gitIgnoreBtn?.classList.add("hidden");
      tabsEl?.classList.add("hidden");
      diffSection?.classList.add("hidden");
      gitCommitList.textContent = "Initialize a local repository above to start recording timestamped commits.";
      return;
    }
    gitStatusEl.textContent = `Git repository detected: ${st.repoRoot}`;
    gitInitPanel?.classList.add("hidden");
    gitCommitPanel?.classList.remove("hidden");
    gitIgnoreBtn?.classList.remove("hidden");
    tabsEl?.classList.remove("hidden");
    syncGitHistoryTabUI();

    if (!skipDiffRefresh) {
      selectedGitDiffFile = null;
      await refreshGitDiffPreview();
    }

    const histRes = await fetch(`${API_BASE}/git/history?scope=${encodeURIComponent(activeGitHistoryScope)}`, { cache: "no-store" });
    const hist = await histRes.json();
    const commits = hist.commits || [];
    if (!commits.length) {
      gitCommitList.textContent = activeGitHistoryScope === "project"
        ? "No commits recorded yet in this repository."
        : "No commits recorded yet for this document.";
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
      row.appendChild(info);

      if (activeGitHistoryScope === "file") {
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
            await appAlert({ title: "Git Restore Failed", message: `Could not restore revision: ${rData.error || "Unknown error"}` });
            return;
          }
          if (view) {
            view.dispatch({
              changes: { from: 0, to: view.state.doc.length, insert: rData.content }
            });
          }
          gitModal?.classList.add("hidden");
        });
        row.appendChild(restoreBtn);
      } else {
        const badge = document.createElement("span");
        badge.textContent = c.isMilestone ? "Milestone" : "Project";
        badge.style.fontSize = "11px";
        badge.style.padding = "2px 7px";
        badge.style.borderRadius = "999px";
        badge.style.border = "1px solid var(--border, #d0d7de)";
        badge.style.color = c.isMilestone ? "var(--accent, #0969da)" : "var(--muted, #57606a)";
        badge.style.whiteSpace = "nowrap";
        row.appendChild(badge);
      }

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
      await appAlert({ title: "Git Init Failed", message: `Could not initialize Git repository: ${data.error || "Unknown error"}` });
      return;
    }
    await refreshGitHistoryModal();
  });
}

const gitIgnoreBtnEl = document.getElementById("btn-git-gitignore");
if (gitIgnoreBtnEl) {
  gitIgnoreBtnEl.addEventListener("click", async () => {
    const res = await fetch(`${API_BASE}/git/gitignore`, { method: "POST" });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      await appAlert({ title: "Update .gitignore Failed", message: `Could not update .gitignore: ${data.error || "Unknown error"}` });
      return;
    }
    const prog = document.getElementById("git-progress-status");
    if (prog) {
      prog.textContent = data.addedCount > 0
        ? `Added ${data.addedCount} Quarto ignore rules to .gitignore.`
        : ".gitignore already contains all default Quarto rules.";
      prog.classList.remove("hidden");
    }
    await refreshGitHistoryModal();
  });
}

async function runGitCommit(scope) {
  if (typeof saveDocument === "function") {
    await saveDocument();
  }
  const message = gitCommitNote ? gitCommitNote.value : "";
  const res = await fetch(`${API_BASE}/git/commit`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ message, scope })
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    await appAlert({ title: "Git Commit Failed", message: `Could not commit ${scope}: ${data.error || "Unknown error"}` });
    return;
  }
  const prog = document.getElementById("git-progress-status");
  if (prog) {
    prog.textContent = data.noChanges
      ? (scope === "project" ? "No uncommitted project changes to snapshot." : "No uncommitted changes in active document.")
      : (scope === "project" ? `Committed project milestone (${data.commit}).` : `Committed document revision (${data.commit}).`);
    prog.classList.remove("hidden");
  }
  if (gitCommitNote) gitCommitNote.value = "";
  activeGitHistoryScope = scope === "project" ? "project" : "file";
  await refreshGitHistoryModal();
}

const gitTabFileBtn = document.getElementById("btn-git-tab-file");
const gitTabProjectBtn = document.getElementById("btn-git-tab-project");
if (gitTabFileBtn) {
  gitTabFileBtn.addEventListener("click", () => {
    if (activeGitHistoryScope === "file") return;
    activeGitHistoryScope = "file";
    refreshGitHistoryModal(true);
  });
}
if (gitTabProjectBtn) {
  gitTabProjectBtn.addEventListener("click", () => {
    if (activeGitHistoryScope === "project") return;
    activeGitHistoryScope = "project";
    refreshGitHistoryModal(true);
  });
}

if (gitCommitBtn) {
  gitCommitBtn.addEventListener("click", () => runGitCommit("file"));
}

const gitMilestoneBtn = document.getElementById("btn-git-milestone");
if (gitMilestoneBtn) {
  gitMilestoneBtn.addEventListener("click", () => runGitCommit("project"));
}

document.addEventListener("click", (e) => {
  const btn = e.target && e.target.closest ? e.target.closest("#btn-outline") : null;
  if (!btn) return;
  e.preventDefault();
  e.stopPropagation();
  const sidebar = document.getElementById("outline-sidebar");
  const outlineList = document.getElementById("outline-list");
  const filesPane = document.getElementById("files-pane");
  const tabOutline = document.getElementById("tab-sidebar-outline");
  const tabFiles = document.getElementById("tab-sidebar-files");
  if (sidebar) {
    const filesVisible = filesPane && !filesPane.classList.contains("hidden");
    const sidebarVisible = !sidebar.classList.contains("hidden");
    if (sidebarVisible && !filesVisible) {
      sidebar.classList.add("hidden");
    } else {
      sidebar.classList.remove("hidden");
      tabOutline?.classList.add("active");
      tabOutline?.setAttribute("aria-selected", "true");
      tabFiles?.classList.remove("active");
      tabFiles?.setAttribute("aria-selected", "false");
      outlineList?.classList.remove("hidden");
      filesPane?.classList.add("hidden");
      if (typeof outline !== "undefined" && outline && typeof outline.render === "function") {
        outline.render();
      }
    }
  }
  document.getElementById("view-menu")?.classList.add("hidden");
  document.getElementById("file-menu")?.classList.add("hidden");
}, true);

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


// On-Demand Static Preview & Auto-Render on Save Controller
const AUTO_RENDER_KEY = "qps.autoRenderOnSave";
let autoRenderOnSave = localStorage.getItem(AUTO_RENDER_KEY) === "true";
let loadedPreviewUrl = null;
let previewState = {
  hasDoc: false,
  htmlExists: false,
  previewUrl: null,
  isOutdated: false,
  isRendering: false,
  lastError: null
};

const renderBtn = document.getElementById("btn-render");
const autoRenderBtn = document.getElementById("btn-auto-render");
const previewBadge = document.getElementById("preview-badge");
const previewBanner = document.getElementById("preview-banner");
const previewBannerText = document.getElementById("preview-banner-text");
const bannerRenderBtn = document.getElementById("btn-banner-render");
const previewEmpty = document.getElementById("preview-empty");
const previewEmptyMsg = document.getElementById("preview-empty-msg");
const previewErrorLog = document.getElementById("preview-error-log");
const emptyRenderBtn = document.getElementById("btn-empty-render");

function isAutoRenderEnabled() {
  return autoRenderOnSave;
}

function syncAutoRenderMenuLabel() {
  if (autoRenderBtn) {
    autoRenderBtn.textContent = `Auto-Render on Save: ${autoRenderOnSave ? "On" : "Off"}`;
  }
}

function isEditorDirty() {
  return Boolean(hasOpenDoc && view && view.state.doc.toString() !== savedContent);
}

function updatePreviewIndicators() {
  renderBtn?.addEventListener("mousedown", () => slideEditor?.captureSlideRestore());
  if (renderBtn) {
    renderBtn.disabled = !hasOpenDoc || previewState.isRendering;
    renderBtn.textContent = previewState.isRendering ? "Rendering..." : "Render";
  }
  if (bannerRenderBtn) bannerRenderBtn.disabled = previewState.isRendering;
  if (emptyRenderBtn) emptyRenderBtn.disabled = previewState.isRendering;

  if (!hasOpenDoc) {
    previewBadge?.classList.add("hidden");
    previewBanner?.classList.add("hidden");
    previewEmpty?.classList.add("hidden");
    return;
  }

  const dirty = isEditorDirty();
  const outdated = dirty || previewState.isOutdated;
  const needsRender = Boolean(outdated && !previewState.isRendering && !previewState.lastError);

  if (renderBtn) {
    renderBtn.classList.toggle("is-outdated", needsRender);
    renderBtn.title = needsRender
      ? "Unrendered changes — click to Render HTML Preview (Ctrl+Shift+K)"
      : "Render HTML Preview (Ctrl+Shift+K)";
  }

  if (previewBadge) {
    previewBadge.className = "preview-badge";
    if (previewState.isRendering) {
      previewBadge.textContent = "Rendering...";
      previewBadge.classList.add("is-rendering");
    } else if (previewState.lastError) {
      previewBadge.textContent = "Render failed";
      previewBadge.classList.add("is-error");
    } else if (!previewState.htmlExists) {
      previewBadge.textContent = "No preview";
    } else if (outdated) {
      previewBadge.textContent = "Outdated";
      previewBadge.classList.add("is-outdated");
    } else {
      previewBadge.textContent = "Up to date";
      previewBadge.classList.add("is-current");
    }
  }

  if (previewState.htmlExists) {
    previewEmpty?.classList.add("hidden");
    previewFrame?.classList.remove("hidden");
    if (previewBanner && previewBannerText) {
      previewBanner.classList.remove("is-error");
      if (previewState.lastError) {
        previewBanner.classList.remove("hidden");
        previewBanner.classList.add("is-error");
        previewBannerText.textContent = `Last render failed: ${previewState.lastError.split("\n")[0]}`;
      } else if (outdated) {
        previewBanner.classList.remove("hidden");
        previewBannerText.textContent = dirty
          ? "Preview is outdated (unsaved edits in editor)."
          : "Preview is older than the saved .qmd file.";
      } else {
        previewBanner.classList.add("hidden");
      }
    }
  } else {
    previewBanner?.classList.add("hidden");
    previewFrame?.classList.add("hidden");
    previewEmpty?.classList.remove("hidden");
    if (previewEmptyMsg) {
      previewEmptyMsg.textContent = previewState.lastError
        ? "Quarto failed to render the HTML preview."
        : "No HTML preview generated yet for this document.";
    }
    if (previewErrorLog) {
      if (previewState.lastError) {
        previewErrorLog.textContent = previewState.lastError;
        previewErrorLog.classList.remove("hidden");
      } else {
        previewErrorLog.textContent = "";
        previewErrorLog.classList.add("hidden");
      }
    }
  }
}

function loadPreviewIframe(url, preserveScroll = false) {
  if (!previewFrame || !url) return;
  let prevScrollY = 0;
  if (preserveScroll) {
    try {
      prevScrollY = previewFrame.contentWindow ? previewFrame.contentWindow.scrollY : 0;
    } catch {}
  }

  previewFrame.onload = () => {
    if (preserveScroll && prevScrollY > 0) {
      try {
        previewFrame.contentWindow?.scrollTo(0, prevScrollY);
      } catch {}
    }
    if (slideEditor) {
      slideEditor.onPreviewIframeLoaded();
    }
  };

  previewFrame.src = `${url}?t=${Date.now()}`;
  loadedPreviewUrl = url;
}

async function fetchPreviewStatus() {
  try {
    const res = await fetch(`${API_BASE}/preview/status`, { cache: "no-store" });
    if (!res.ok) return previewState;
    const data = await res.json();
    previewState = {
      ...previewState,
      hasDoc: Boolean(data.hasDoc),
      htmlExists: Boolean(data.htmlExists),
      previewUrl: data.previewUrl || null,
      isOutdated: Boolean(data.isOutdated),
      isRendering: Boolean(data.isRendering),
      lastError: data.lastError || null
    };
    updatePreviewIndicators();
  } catch {}
  return previewState;
}

async function preloadExistingPreviewInBackground(seq) {
  loadedPreviewUrl = null;
  if (previewState) previewState.lastError = null;
  if (previewFrame) previewFrame.src = "about:blank";

  const st = await fetchPreviewStatus();
  if (seq !== docLoadSeq) return;

  if (st.htmlExists && st.previewUrl) {
    loadPreviewIframe(st.previewUrl, false);
  }
}

async function syncPreviewPane(forceReload = false) {
  if (!hasOpenDoc) return;
  const st = await fetchPreviewStatus();
  if (st.htmlExists && st.previewUrl) {
    if (forceReload || loadedPreviewUrl !== st.previewUrl || previewFrame.getAttribute("src") === "about:blank") {
      loadPreviewIframe(st.previewUrl, forceReload);
    }
  } else if (previewFrame) {
    previewFrame.src = "about:blank";
    loadedPreviewUrl = null;
  }
}

async function renderDocument({ openPreviewIfHidden = false } = {}) {
  if (!hasOpenDoc || previewState.isRendering) return;

  if (isEditorDirty()) {
    const saved = await saveDocument({ skipAutoRender: true });
    if (!saved) return;
  }

  previewState.isRendering = true;
  previewState.lastError = null;
  statusEl.textContent = "Rendering...";
  updatePreviewIndicators();

  try {
    const res = await fetch(`${API_BASE}/render`, { method: "POST" });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      throw new Error(data.error || `Render failed (${res.status})`);
    }

    previewState = {
      ...previewState,
      hasDoc: true,
      htmlExists: Boolean(data.htmlExists),
      previewUrl: data.previewUrl || null,
      isOutdated: false,
      isRendering: false,
      lastError: null
    };
    statusEl.textContent = "Rendered";
    updatePreviewIndicators();

    if (openPreviewIfHidden && MODES[modeIndex] === "edit") {
      setMode(0);
    }
    if (previewState.htmlExists && previewState.previewUrl) {
      loadPreviewIframe(previewState.previewUrl, true);
    }
  } catch (err) {
    previewState.isRendering = false;
    previewState.lastError = err.message;
    statusEl.textContent = "Render failed";
    updatePreviewIndicators();
  }
}

if (renderBtn) {
  renderBtn.addEventListener("click", () => renderDocument({ openPreviewIfHidden: true }));
}
if (bannerRenderBtn) {
  bannerRenderBtn.addEventListener("click", () => renderDocument({ openPreviewIfHidden: false }));
}
if (emptyRenderBtn) {
  emptyRenderBtn.addEventListener("click", () => renderDocument({ openPreviewIfHidden: false }));
}
if (autoRenderBtn) {
  syncAutoRenderMenuLabel();
  autoRenderBtn.addEventListener("click", () => {
    autoRenderOnSave = !autoRenderOnSave;
    localStorage.setItem(AUTO_RENDER_KEY, String(autoRenderOnSave));
    syncAutoRenderMenuLabel();
  });
}

document.addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "k") {
    e.preventDefault();
    renderDocument({ openPreviewIfHidden: true });
  }
});

// Keep Outdated badge synced as soon as Save button enables/disables on edits
if (saveBtn) {
  const dirtyObserver = new MutationObserver(() => updatePreviewIndicators());
  dirtyObserver.observe(saveBtn, { attributes: true, attributeFilter: ["disabled"] });
}


// Layout Segmented Control, Render Options Menu, View Zoom, Format Bar Toggle & Zen Mode
(() => {
  // Sync initial active pill for Edit | Split | Preview
  const initMode = MODES[modeIndex];
  document.querySelectorAll(".mode-seg-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.mode === initMode);
    btn.addEventListener("click", () => {
      const targetIdx = MODES.indexOf(btn.dataset.mode);
      if (targetIdx !== -1) setMode(targetIdx);
    });
  });

  // Render caret options dropdown
  const renderMenuBtn = document.getElementById("btn-render-menu");
  const renderMenu = document.getElementById("render-menu");
  const renderYamlList = document.getElementById("render-yaml-formats");
  const renderCustomBtn = document.getElementById("btn-render-custom-format");

  function parseDocumentYamlFormats(docText) {
    const fmMatch = String(docText || "").match(/^---\r?\n([\s\S]*?)\r?\n---/);
    if (!fmMatch) return [];
    const lines = fmMatch[1].split(/\r?\n/);
    const formats = [];
    let inFormat = false;
    let formatIndent = 0;
    let childIndent = null;

    for (const line of lines) {
      if (!line.trim() || line.trim().startsWith("#")) continue;
      const indent = line.match(/^(\s*)/)[1].length;
      if (!inFormat) {
        const fm = line.match(/^format:\s*(.*)$/);
        if (fm) {
          const inline = fm[1].trim();
          if (inline && !inline.startsWith("#")) {
            const clean = inline.replace(/^["']|["']$/g, "");
            if (/^[a-zA-Z0-9_-]+$/.test(clean)) return [clean];
          }
          inFormat = true;
          formatIndent = indent;
        }
        continue;
      }
      if (indent <= formatIndent) break;
      const keyMatch = line.match(/^\s+([a-zA-Z0-9_-]+):\s*(.*)$/);
      if (keyMatch) {
        if (childIndent === null) childIndent = indent;
        if (indent === childIndent && /^[a-zA-Z0-9_-]+$/.test(keyMatch[1])) {
          formats.push(keyMatch[1]);
        }
      }
    }
    return formats;
  }

  async function ensureExtensionInstalledForFormat(fmt) {
    try {
      const checkRes = await fetch(`${API_BASE}/extensions/check`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ format: fmt })
      });
      const checkData = await checkRes.json();
      if (!checkRes.ok || !checkData.missing) return true;

      const { label, repo, targetDir } = checkData.missing;
      const installOk = await appConfirm({
        title: "Missing Quarto Extension",
        message: `The ${label} extension (${repo}) is not installed in:\n${targetDir}\n\nInstall it into this workspace folder now?`,
        confirmLabel: "Install Extension"
      });
      if (!installOk) {
        statusEl.textContent = `Cancelled: ${repo} not installed`;
        return false;
      }

      statusEl.textContent = `Installing ${repo}...`;
      const instRes = await fetch(`${API_BASE}/extensions/install`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ repo })
      });
      const instData = await instRes.json();
      if (!instRes.ok || !instData.ok) {
        throw new Error(instData.error || "Extension installation failed");
      }
      statusEl.textContent = `Installed ${repo}`;
      return true;
    } catch (err) {
      statusEl.textContent = `Extension error: ${err.message}`;
      await appAlert({ title: "Extension Installation Failed", message: err.message });
      return false;
    }
  }

  async function renderTargetFormat(fmt) {
    renderMenu?.classList.add("hidden");
    if (!hasOpenDoc || !view) return;

    if (view.state.doc.toString() !== savedContent) {
      const ok = await saveDocument({ skipAutoRender: true });
      if (!ok) return;
    }

    const extReady = await ensureExtensionInstalledForFormat(fmt);
    if (!extReady) return;

    if (fmt === "html" || fmt === "apaquarto-html") {
      if (typeof renderDocument === "function") {
        await renderDocument({ openPreviewIfHidden: true });
      }
      return;
    }

    const label = fmt === "all" ? "all YAML formats" : fmt;
    statusEl.textContent = `Rendering ${label}...`;
    try {
      const res = await fetch(`${API_BASE}/export`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ format: fmt })
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || `Render failed (${res.status})`);
      }
      statusEl.textContent = data.outputFile
        ? `Created ${data.outputFile}`
        : `Rendered ${label}`;
    } catch (err) {
      statusEl.textContent = `Render error: ${err.message}`;
      await appAlert({ title: "Quarto Render Failed", message: err.message });
    }
  }

  function populateYamlRenderMenu() {
    if (!renderYamlList) return;
    renderYamlList.innerHTML = "";
    const docText = view ? view.state.doc.toString() : "";
    const formats = parseDocumentYamlFormats(docText);

    if (!formats.length) {
      const emptyBtn = document.createElement("button");
      emptyBtn.type = "button";
      emptyBtn.disabled = true;
      emptyBtn.textContent = "No format: keys in YAML";
      renderYamlList.appendChild(emptyBtn);
      return;
    }

    for (const fmt of formats) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = `Render ${fmt}`;
      btn.addEventListener("click", () => renderTargetFormat(fmt));
      renderYamlList.appendChild(btn);
    }

    if (formats.length > 1) {
      const allBtn = document.createElement("button");
      allBtn.type = "button";
      allBtn.textContent = "Render All YAML Formats";
      allBtn.addEventListener("click", () => renderTargetFormat("all"));
      renderYamlList.appendChild(allBtn);
    }
  }

  renderCustomBtn?.addEventListener("click", async () => {
    renderMenu?.classList.add("hidden");
    const docText = view ? view.state.doc.toString() : "";
    const detected = parseDocumentYamlFormats(docText);
    const presets = Array.from(new Set([...detected, "apaquarto-typst", "apaquarto-docx", "typst", "pdf", "docx", "revealjs"]));
    const chosen = await appPrompt({
      title: "Render Quarto Format",
      message: "Target Quarto format identifier (--to):",
      defaultValue: detected[0] || "typst",
      placeholder: "apaquarto-typst, docx, pdf, revealjs...",
      confirmLabel: "Render",
      choices: presets.slice(0, 6)
    });
    if (chosen && chosen.trim()) {
      await renderTargetFormat(chosen.trim());
    }
  });

  if (renderMenuBtn && renderMenu) {
    renderMenuBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      const willOpen = renderMenu.classList.contains("hidden");
      closeAllMenus();
      if (willOpen) {
        populateYamlRenderMenu();
        renderMenu.classList.remove("hidden");
      }
    });
  }

  // Format bar visibility toggle (persisted)
  const FORMAT_BAR_KEY = "qps.hideFormatBar";
  const formatBarToggleBtn = document.getElementById("btn-toggle-format-bar");
  function applyFormatBarState(hidden) {
    document.body.classList.toggle("hide-format-bar", hidden);
    if (formatBarToggleBtn) {
      const sp = formatBarToggleBtn.querySelector("span") || formatBarToggleBtn;
      sp.textContent = hidden ? "Show Formatting Bar" : "Hide Formatting Bar";
    }
    if (view) requestAnimationFrame(() => view.requestMeasure());
  }
  applyFormatBarState(localStorage.getItem(FORMAT_BAR_KEY) === "true");
  if (formatBarToggleBtn) {
    formatBarToggleBtn.addEventListener("click", () => {
      const next = !document.body.classList.contains("hide-format-bar");
      localStorage.setItem(FORMAT_BAR_KEY, String(next));
      applyFormatBarState(next);
      closeAllMenus();
    });
  }

  // Track dynamic header height so wrapped toolbars never overlap popovers
  const appHeaderEl = document.getElementById("app-header");
  function syncHeaderHeight() {
    if (!appHeaderEl) return;
    const h = Math.round(appHeaderEl.getBoundingClientRect().height);
    if (h > 0) document.documentElement.style.setProperty("--header-h", `${h}px`);
  }
  syncHeaderHeight();
  if (appHeaderEl && typeof ResizeObserver === "function") {
    new ResizeObserver(syncHeaderHeight).observe(appHeaderEl);
  }

  // Editor Zoom & UI Scale synced with appearanceModal
  const zoomValEl = document.getElementById("view-zoom-val");
  const uiZoomValEl = document.getElementById("view-ui-zoom-val");
  function syncZoomLabel() {
    if (zoomValEl && typeof appearanceModal?.getFontSize === "function") {
      zoomValEl.textContent = `${appearanceModal.getFontSize()}px`;
    }
    if (uiZoomValEl && typeof appearanceModal?.getUiScale === "function") {
      uiZoomValEl.textContent = `${Math.round(appearanceModal.getUiScale() * 100)}%`;
    }
  }
  function stepZoom(delta) {
    if (typeof appearanceModal?.stepFontSize !== "function") return;
    appearanceModal.stepFontSize(delta);
    syncZoomLabel();
    if (view) requestAnimationFrame(() => view.requestMeasure());
  }
  function resetZoom() {
    if (typeof appearanceModal?.resetFontSize !== "function") return;
    appearanceModal.resetFontSize();
    syncZoomLabel();
    if (view) requestAnimationFrame(() => view.requestMeasure());
  }
  function stepUiZoom(delta) {
    if (typeof appearanceModal?.stepUiScale !== "function") return;
    appearanceModal.stepUiScale(delta);
    syncZoomLabel();
    syncHeaderHeight();
    if (view) requestAnimationFrame(() => view.requestMeasure());
  }
  function resetUiZoom() {
    if (typeof appearanceModal?.resetUiScale !== "function") return;
    appearanceModal.resetUiScale();
    syncZoomLabel();
    syncHeaderHeight();
    if (view) requestAnimationFrame(() => view.requestMeasure());
  }
  syncZoomLabel();

  document.getElementById("btn-zoom-in")?.addEventListener("click", () => {
    stepZoom(2);
  });
  document.getElementById("btn-zoom-out")?.addEventListener("click", () => {
    stepZoom(-2);
  });
  document.getElementById("btn-zoom-reset")?.addEventListener("click", () => {
    resetZoom();
    closeAllMenus();
  });
  document.getElementById("btn-ui-zoom-in")?.addEventListener("click", () => {
    stepUiZoom(0.05);
  });
  document.getElementById("btn-ui-zoom-out")?.addEventListener("click", () => {
    stepUiZoom(-0.05);
  });
  document.getElementById("btn-ui-zoom-reset")?.addEventListener("click", () => {
    resetUiZoom();
    closeAllMenus();
  });
  document.getElementById("btn-view-menu")?.addEventListener("click", syncZoomLabel);

  window.addEventListener("keydown", (e) => {
    if (!(e.ctrlKey || e.metaKey) || !e.shiftKey || e.altKey) return;
    if (e.key === "=" || e.key === "+") {
      e.preventDefault();
      e.stopImmediatePropagation();
      stepUiZoom(0.05);
    } else if (e.key === "-" || e.key === "_") {
      e.preventDefault();
      e.stopImmediatePropagation();
      stepUiZoom(-0.05);
    } else if (e.key === "0" || e.key === ")") {
      e.preventDefault();
      e.stopImmediatePropagation();
      resetUiZoom();
    }
  }, true);

  // Zen Mode & minimal floating save-status indicator
  const zenMenuBtn = document.getElementById("btn-zen-mode");
  const exitZenBtn = document.getElementById("btn-exit-zen");
  const zenPill = document.getElementById("zen-status-pill");
  const zenText = document.getElementById("zen-status-text");

  function syncZenStatus() {
    if (!zenPill || !zenText) return;
    const dirty = Boolean(hasOpenDoc && view && view.state.doc.toString() !== savedContent);
    const rawStatus = (statusEl?.textContent || "").trim();

    zenPill.classList.remove("is-dirty", "is-saving", "is-error");
    if (rawStatus.startsWith("Error") || rawStatus === "Render failed") {
      zenPill.classList.add("is-error");
      zenText.textContent = rawStatus;
    } else if (rawStatus === "Saving..." || rawStatus === "Rendering...") {
      zenPill.classList.add("is-saving");
      zenText.textContent = rawStatus;
    } else if (dirty) {
      zenPill.classList.add("is-dirty");
      zenText.textContent = "Unsaved";
    } else {
      zenText.textContent = "Saved";
    }
  }

  function setZenMode(enabled) {
    document.body.classList.toggle("zen-mode", enabled);
    if (zenMenuBtn) {
      const sp = zenMenuBtn.querySelector("span") || zenMenuBtn;
      sp.textContent = enabled ? "Exit Zen Mode" : "Zen Mode";
    }
    closeAllMenus();
    syncZenStatus();
    if (view) {
      requestAnimationFrame(() => view.requestMeasure());
    }
  }

  zenMenuBtn?.addEventListener("click", () => {
    setZenMode(!document.body.classList.contains("zen-mode"));
  });
  exitZenBtn?.addEventListener("click", () => setZenMode(false));

  if (statusEl) {
    new MutationObserver(syncZenStatus).observe(statusEl, {
      childList: true,
      characterData: true,
      subtree: true
    });
  }
  if (saveBtn) {
    new MutationObserver(syncZenStatus).observe(saveBtn, {
      attributes: true,
      attributeFilter: ["disabled"]
    });
  }
  syncZenStatus();

  // Keyboard shortcuts: Alt+Z (Zen Mode), Ctrl+= / Ctrl+- / Ctrl+0 (Editor Zoom)
  document.addEventListener("keydown", (e) => {
    if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.key.toLowerCase() === "z") {
      e.preventDefault();
      setZenMode(!document.body.classList.contains("zen-mode"));
      return;
    }
    if ((e.ctrlKey || e.metaKey) && !e.altKey) {
      if (e.key === "=" || e.key === "+") {
        e.preventDefault();
        stepZoom(2);
      } else if (e.key === "-" || e.key === "_") {
        e.preventDefault();
        stepZoom(-2);
      } else if (e.key === "0") {
        e.preventDefault();
        resetZoom();
      }
    }
  });
})();


// Save As & Workspace Files Browser
(() => {
  const sidebarEl = document.getElementById("outline-sidebar");
  const outlineListEl = document.getElementById("outline-list");
  const filesPaneEl = document.getElementById("files-pane");
  const filesListEl = document.getElementById("files-list");
  const filesFolderLabel = document.getElementById("files-folder-label");
  const tabOutlineBtn = document.getElementById("tab-sidebar-outline");
  const tabFilesBtn = document.getElementById("tab-sidebar-files");
  const toggleFilesMenuBtn = document.getElementById("btn-files-sidebar");
  const workspaceFilesMenuBtn = document.getElementById("btn-workspace-files");
  const saveAsMenuBtn = document.getElementById("btn-save-as");
  const newWorkspaceFileBtn = document.getElementById("btn-files-new");
  const gitSaveRefreshBtn = document.getElementById("btn-git-save-refresh");

  let activeSidebarTab = "outline";

  function setSidebarTab(tab) {
    activeSidebarTab = tab === "files" ? "files" : "outline";
    const isFiles = activeSidebarTab === "files";
    tabOutlineBtn?.classList.toggle("active", !isFiles);
    tabOutlineBtn?.setAttribute("aria-selected", String(!isFiles));
    tabFilesBtn?.classList.toggle("active", isFiles);
    tabFilesBtn?.setAttribute("aria-selected", String(isFiles));
    outlineListEl?.classList.toggle("hidden", isFiles);
    filesPaneEl?.classList.toggle("hidden", !isFiles);
    if (isFiles) {
      refreshFilesList();
    } else {
      outline.render();
    }
  }

  function openSidebarToTab(tab) {
    if (!sidebarEl) return;
    sidebarEl.classList.remove("hidden");
    setSidebarTab(tab);
  }

  const closeSidebarDrawer = () => {
    sidebarEl?.classList.add("hidden");
  };

  const toggleSpecificSidebarTab = (targetTab) => {
    if (!sidebarEl) return;
    const isVisible = !sidebarEl.classList.contains("hidden");
    if (isVisible && activeSidebarTab === targetTab) {
      closeSidebarDrawer();
    } else {
      openSidebarToTab(targetTab);
    }
  };

  tabOutlineBtn?.addEventListener("click", () => setSidebarTab("outline"));
  tabFilesBtn?.addEventListener("click", () => setSidebarTab("files"));
  document.getElementById("btn-sidebar-close")?.addEventListener("click", closeSidebarDrawer);

  document.getElementById("btn-outline")?.addEventListener("click", () => {
    toggleSpecificSidebarTab("outline");
    closeAllMenus();
  });

  toggleFilesMenuBtn?.addEventListener("click", () => {
    toggleSpecificSidebarTab("files");
    closeAllMenus();
  });

  workspaceFilesMenuBtn?.addEventListener("click", () => {
    openSidebarToTab("files");
    closeAllMenus();
  });

  async function refreshFilesList() {
    if (!filesListEl) return;
    try {
      const res = await fetch(`${API_BASE}/files`, { cache: "no-store" });
      const data = await res.json();
      workspaceDir = data.hasProject ? data.projectDir || workspaceDir : null;
      filesListEl.innerHTML = "";

      if (!data.hasProject) {
        if (filesFolderLabel) filesFolderLabel.textContent = "No workspace";
        const li = document.createElement("li");
        li.className = "outline-empty";
        li.textContent = "Open or create a file first";
        filesListEl.appendChild(li);
        return;
      }

      if (filesFolderLabel) {
        const parts = String(data.projectDir || "").split("/").filter(Boolean);
        filesFolderLabel.textContent = parts[parts.length - 1] || "Workspace";
        filesFolderLabel.title = data.projectDir || "";
      }

      const files = data.files || [];
      if (files.length === 0) {
        const li = document.createElement("li");
        li.className = "outline-empty";
        li.textContent = "No .qmd files in folder";
        filesListEl.appendChild(li);
        return;
      }

      for (const f of files) {
        const isActive = Boolean(data.activePath && f.path === data.activePath);
        const li = document.createElement("li");
        li.className = "file-item" + (isActive ? " active" : "");

        const openBtn = document.createElement("button");
        openBtn.type = "button";
        openBtn.className = "file-open-btn";
        openBtn.textContent = f.relPath;
        openBtn.title = f.relPath;
        openBtn.addEventListener("click", async () => {
          if (isActive) return;
          if (!(await confirmDiscardIfDirty())) return;
          statusEl.textContent = `Opening ${f.name}...`;
          try {
            const oRes = await fetch(`${API_BASE}/file/open-path`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ relPath: f.relPath })
            });
            const oData = await oRes.json();
            if (!oRes.ok) throw new Error(oData.error || "Failed to open file");
            await loadDocumentIntoEditor(oData);
            await refreshFilesList();
          } catch (err) {
            statusEl.textContent = `Open error: ${err.message}`;
            await appAlert({ title: "Open File Error", message: err.message });
          }
        });

        const actions = document.createElement("span");
        actions.className = "file-item-actions";

        const renameBtn = document.createElement("button");
        renameBtn.type = "button";
        renameBtn.className = "file-mini-btn";
        renameBtn.title = "Rename file";
        renameBtn.textContent = "Rename";
        renameBtn.addEventListener("click", async (e) => {
          e.stopPropagation();
          const nextName = await appPrompt({
            title: "Rename Document",
            message: `New filename for ${f.name}:`,
            defaultValue: f.name,
            confirmLabel: "Rename"
          });
          if (!nextName || nextName.trim() === f.name) return;
          try {
            const rRes = await fetch(`${API_BASE}/file/rename`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ oldRelPath: f.relPath, newName: nextName.trim() })
            });
            const rData = await rRes.json();
            if (!rRes.ok) throw new Error(rData.error || "Rename failed");
            if (rData.wasActive && rData.newPath) {
              titleEl.textContent = rData.newPath.split("/").pop() || titleEl.textContent;
              if (typeof fetchPreviewStatus === "function") await fetchPreviewStatus();
            }
            await refreshFilesList();
            statusEl.textContent = `Renamed to ${rData.newPath.split("/").pop()}`;
          } catch (err) {
            await appAlert({ title: "Rename Failed", message: err.message });
          }
        });

        actions.appendChild(renameBtn);

        if (!isActive) {
          const delBtn = document.createElement("button");
          delBtn.type = "button";
          delBtn.className = "file-mini-btn danger";
          delBtn.title = "Delete file";
          delBtn.textContent = "×";
          delBtn.addEventListener("click", async (e) => {
            e.stopPropagation();
            const ok = await appConfirm({
              title: "Delete Document",
              message: `Permanently delete "${f.relPath}" from disk?`,
              confirmLabel: "Delete",
              danger: true
            });
            if (!ok) return;
            try {
              const dRes = await fetch(`${API_BASE}/file/delete`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ relPath: f.relPath })
              });
              const dData = await dRes.json();
              if (!dRes.ok) throw new Error(dData.error || "Delete failed");
              await refreshFilesList();
              statusEl.textContent = `Deleted ${f.name}`;
            } catch (err) {
              await appAlert({ title: "Delete Failed", message: err.message });
            }
          });
          actions.appendChild(delBtn);
        }

        li.appendChild(openBtn);
        li.appendChild(actions);
        filesListEl.appendChild(li);
      }
    } catch {}
  }

  window.__qpsRefreshFiles = refreshFilesList;
  window.__qpsOpenFilesSidebar = () => openSidebarToTab("files");

  async function createNewWorkspaceFile() {
    if (!(await confirmDiscardIfDirty())) return;
    const rawName = await appPrompt({
      title: "New Quarto Document",
      message: "Filename in workspace folder (.qmd appended automatically):",
      defaultValue: "untitled.qmd",
      placeholder: "methods.qmd",
      confirmLabel: "Create"
    });
    if (!rawName || !rawName.trim()) return;

    try {
      let res = await fetch(`${API_BASE}/file/create-in-workspace`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ filename: rawName.trim(), overwrite: false })
      });
      let data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to create file");

      if (data.exists) {
        const overwrite = await appConfirm({
          title: "File Already Exists",
          message: `"${data.name}" already exists in the workspace. Overwrite it?`,
          confirmLabel: "Overwrite",
          danger: true
        });
        if (!overwrite) return;
        res = await fetch(`${API_BASE}/file/create-in-workspace`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ filename: rawName.trim(), overwrite: true })
        });
        data = await res.json();
        if (!res.ok) throw new Error(data.error || "Failed to overwrite file");
      }

      await loadDocumentIntoEditor(data);
      await refreshFilesList();
    } catch (err) {
      await appAlert({ title: "Create File Error", message: err.message });
    }
  }

  newWorkspaceFileBtn?.addEventListener("click", createNewWorkspaceFile);

  async function saveDocumentAs() {
    closeAllMenus();
    if (!view || !hasOpenDoc) return;
    const currentName = (titleEl?.textContent || "untitled.qmd").trim() || "untitled.qmd";
    const suggested = currentName.endsWith(".qmd") ? currentName : "untitled.qmd";
    const chosen = await appPrompt({
      title: "Save Document As",
      message: "New filename in workspace folder (.qmd appended automatically):",
      defaultValue: suggested,
      placeholder: "manuscript-v2.qmd",
      confirmLabel: "Save As"
    });
    if (!chosen || !chosen.trim()) return;

    const content = view.state.doc.toString();
    statusEl.textContent = "Saving copy...";

    try {
      let res = await fetch(`${API_BASE}/file/save-as`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ filename: chosen.trim(), content, overwrite: false })
      });
      let data = await res.json();
      if (!res.ok) throw new Error(data.error || "Save As failed");

      if (data.exists) {
        const overwrite = await appConfirm({
          title: "Overwrite Existing File",
          message: `"${data.name}" already exists. Overwrite it with the current document?`,
          confirmLabel: "Overwrite",
          danger: true
        });
        if (!overwrite) {
          statusEl.textContent = hasOpenDoc ? "Ready" : "No file open";
          return;
        }
        res = await fetch(`${API_BASE}/file/save-as`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ filename: chosen.trim(), content, overwrite: true })
        });
        data = await res.json();
        if (!res.ok) throw new Error(data.error || "Save As failed");
      }

      hasOpenDoc = true;
      workspaceDir = data.projectDir || deriveWorkspaceDir(data.path) || workspaceDir;
      document.body.classList.remove("no-doc", "workspace-retained");
      savedContent = content;
      const newBaseName = (data.path || chosen).split("/").pop() || chosen;
      titleEl.textContent = newBaseName;
      saveBtn.disabled = true;
      statusEl.textContent = `Saved as ${newBaseName}`;

      await refreshBibEntries();
      if (typeof fetchPreviewStatus === "function") {
        await fetchPreviewStatus();
      }
      await refreshFilesList();
    } catch (err) {
      statusEl.textContent = `Save As error: ${err.message}`;
      await appAlert({ title: "Save As Failed", message: err.message });
    }
  }

  saveAsMenuBtn?.addEventListener("click", saveDocumentAs);

  gitSaveRefreshBtn?.addEventListener("click", async () => {
    if (typeof saveDocument === "function") {
      await saveDocument({ skipAutoRender: true });
    }
    await refreshGitDiffPreview();
  });

  // Shortcuts: Ctrl+Shift+S (Save As), Ctrl+O (Workspace Files)
  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "s") {
      e.preventDefault();
      saveDocumentAs();
    } else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "o") {
      e.preventDefault();
      openSidebarToTab("files");
    }
  });
})();

// Emergency Raw Quarto Source Viewer & Recovery Modal
(function initEmergencySourceModal() {
  const trigger = document.getElementById("btn-emergency-source");
  if (!trigger) return;

  trigger.addEventListener("click", async () => {
    document.getElementById("view-menu")?.classList.add("hidden");

    const existing = document.getElementById("qps-emergency-source-modal");
    if (existing) existing.remove();

    const liveText = typeof view !== "undefined" && view ? view.state.doc.toString() : (typeof savedContent === "string" ? savedContent : "");
    let diskText = liveText;
    let docPath = "";
    let fetchError = "";

    try {
      const res = await fetch(`${API_BASE}/qmd`, { cache: "no-store" });
      if (res.ok) {
        const data = await res.json();
        if (typeof data.content === "string") diskText = data.content;
        if (typeof data.path === "string") docPath = data.path;
      } else {
        fetchError = `Disk read returned HTTP ${res.status}`;
      }
    } catch (err) {
      fetchError = err?.message || "Could not reach /qmd endpoint";
    }

    const differs = diskText !== liveText;
    const overlay = document.createElement("div");
    overlay.id = "qps-emergency-source-modal";
    overlay.style.cssText = "position:fixed;inset:0;z-index:99999;background:rgba(0,0,0,0.72);display:flex;align-items:center;justify-content:center;padding:20px;";

    const panel = document.createElement("div");
    panel.style.cssText = "width:min(960px,96vw);height:min(84vh,820px);background:#16161d;color:#f3f4f6;border:1px solid #333544;border-radius:10px;display:flex;flex-direction:column;box-shadow:0 20px 50px rgba(0,0,0,0.6);overflow:hidden;font-family:system-ui,-apple-system,sans-serif;";

    panel.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;padding:12px 16px;background:#1e1e28;border-bottom:1px solid #2e303e;gap:12px;">
        <div>
          <div style="font-weight:700;font-size:15px;">Raw Quarto Source (.qmd)</div>
          <div id="qps-es-meta" style="font-size:12px;color:#9ca3af;margin-top:2px;"></div>
        </div>
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
          <button type="button" id="qps-es-src-live" style="background:#2563eb;color:#fff;border:1px solid #3b82f6;border-radius:6px;padding:5px 10px;font-size:12px;cursor:pointer;font-weight:600;">Editor Buffer</button>
          <button type="button" id="qps-es-src-disk" style="background:#262633;color:#e5e7eb;border:1px solid #3f4152;border-radius:6px;padding:5px 10px;font-size:12px;cursor:pointer;">Disk Copy${differs ? " (Differs)" : ""}</button>
          <button type="button" id="qps-es-close" style="background:#262633;color:#e5e7eb;border:1px solid #3f4152;border-radius:6px;padding:5px 10px;font-size:12px;cursor:pointer;">Close (Esc)</button>
        </div>
      </div>
      <textarea id="qps-es-textarea" spellcheck="false" style="flex:1;width:100%;box-sizing:border-box;background:#0f1015;color:#e5e7eb;border:none;padding:14px 16px;font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:13px;line-height:1.5;resize:none;outline:none;"></textarea>
      <div style="display:flex;align-items:center;justify-content:space-between;padding:10px 16px;background:#1e1e28;border-top:1px solid #2e303e;gap:10px;flex-wrap:wrap;">
        <span id="qps-es-status" style="font-size:12px;color:${fetchError ? "#fca5a5" : "#9ca3af"};">${fetchError || (differs ? "Notice: Unsaved editor buffer differs from disk file." : "Buffer matches disk file.")}</span>
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
          <button type="button" id="qps-es-copy" style="background:#262633;color:#f3f4f6;border:1px solid #3f4152;border-radius:6px;padding:6px 12px;font-size:12px;cursor:pointer;font-weight:600;">Copy All</button>
          <button type="button" id="qps-es-download" style="background:#262633;color:#f3f4f6;border:1px solid #3f4152;border-radius:6px;padding:6px 12px;font-size:12px;cursor:pointer;font-weight:600;">Download .qmd Backup</button>
          <button type="button" id="qps-es-save" style="background:#dc2626;color:#fff;border:none;border-radius:6px;padding:6px 12px;font-size:12px;cursor:pointer;font-weight:600;">Force Save to Disk</button>
        </div>
      </div>
    `;

    overlay.appendChild(panel);
    document.body.appendChild(overlay);

    const ta = panel.querySelector("#qps-es-textarea");
    const meta = panel.querySelector("#qps-es-meta");
    const statusEl = panel.querySelector("#qps-es-status");
    const btnLive = panel.querySelector("#qps-es-src-live");
    const btnDisk = panel.querySelector("#qps-es-src-disk");

    const updateMeta = (label) => {
      const val = ta.value || "";
      const lineCount = val ? val.split(/\r?\n/).length : 0;
      meta.textContent = `${docPath || "Active buffer"} | Viewing: ${label} | ${lineCount} lines, ${val.length} chars`;
    };

    ta.value = liveText;
    updateMeta("Editor Buffer");

    btnLive.onclick = () => {
      ta.value = liveText;
      btnLive.style.background = "#2563eb";
      btnDisk.style.background = "#262633";
      updateMeta("Editor Buffer");
    };

    btnDisk.onclick = () => {
      ta.value = diskText;
      btnDisk.style.background = "#2563eb";
      btnLive.style.background = "#262633";
      updateMeta("Disk Copy");
    };

    panel.querySelector("#qps-es-copy").onclick = async () => {
      try {
        await navigator.clipboard.writeText(ta.value);
        statusEl.style.color = "#86efac";
        statusEl.textContent = "Copied full .qmd source to clipboard.";
      } catch {
        ta.select();
        document.execCommand("copy");
        statusEl.style.color = "#86efac";
        statusEl.textContent = "Copied full .qmd source to clipboard.";
      }
    };

    panel.querySelector("#qps-es-download").onclick = () => {
      const baseName = docPath ? docPath.split(/[\\/]/).pop().replace(/\.qmd$/i, "") : "emergency-backup";
      const blob = new Blob([ta.value], { type: "text/markdown;charset=utf-8" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `${baseName}-backup.qmd`;
      a.click();
      URL.revokeObjectURL(a.href);
      statusEl.style.color = "#86efac";
      statusEl.textContent = `Downloaded ${baseName}-backup.qmd`;
    };

    panel.querySelector("#qps-es-save").onclick = async () => {
      const nextContent = ta.value;
      try {
        const res = await fetch(`${API_BASE}/save`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ content: nextContent })
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        diskText = nextContent;
        if (typeof savedContent !== "undefined") savedContent = nextContent;
        if (typeof view !== "undefined" && view) {
          view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: nextContent } });
        }
        statusEl.style.color = "#86efac";
        statusEl.textContent = "Force-saved raw source to disk and synced editor buffer.";
      } catch (err) {
        statusEl.style.color = "#fca5a5";
        statusEl.textContent = `Save failed: ${err?.message || "Unknown error"}`;
      }
    };

    const closeModal = () => {
      document.removeEventListener("keydown", onKey);
      overlay.remove();
    };
    const onKey = (e) => {
      if (e.key === "Escape") closeModal();
    };
    document.addEventListener("keydown", onKey);
    panel.querySelector("#qps-es-close").onclick = closeModal;
    overlay.onclick = (e) => { if (e.target === overlay) closeModal(); };
  });
})();

