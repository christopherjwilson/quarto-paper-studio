// app/src/main.js
import { EditorView } from "@codemirror/view";
import { createQuartoEditor, createQuartoEditorState, editableCompartment } from "./editor.js";
import { createSlideEditorController, isRevealJsDocument } from "./slide-editor.js";
import { openMermaidDesignerModal, findMermaidBlockAtPos } from "./mermaid-designer.js";
import { setBibEntriesEffect } from "./rich-widgets.js";
import { createOutlineController } from "./outline.js";
import { createAcademicAutocomplete } from "./autocomplete.js";
import { mountFormattingToolbar } from "./toolbar.js";
import { createMetadataModal } from "./metadata-modal.js";
import { createAppearanceModal } from "./appearance-modal.js";
import { appPrompt, appConfirm, appAlert, appTemplatePicker, appCloseChoice, appDirtyCloseChoice } from "./dialogs.js";
import { splitFrontmatter, joinFrontmatter, parseYamlFields, updateYamlFields } from "./qmd-utils.js";

const API_BASE = "http://127.0.0.1:4201";
const MODES = ["split", "edit", "preview", "slides"];
let slideEditor = null;

let modeIndex = 1;
let savedContent = "";
let bibEntries = [];
let view = null;

// --- Tabbed documents (same-workspace scope) ---
// Each tab owns an EditorState (preserving undo history, selection, folds and
// bib state), its saved-content baseline, its view mode, and its preview
// state. The module-level `savedContent`/`bibEntries`/`previewState`/
// `loadedPreviewUrl` variables are kept synced to the ACTIVE tab so existing
// call sites that read them continue to work; async operations must capture
// their tab and write back through the tab record, not the globals.
let tabs = [];
let activeTabId = null;
let tabSeq = 0;
let activationSeq = 0;
let editorExtraExtensions = [];
let slideOwnerTabId = null;
let renderingTabPath = null;

function findTab(id) {
  return tabs.find((t) => t.id === id) || null;
}

function activeTab() {
  return findTab(activeTabId);
}

function slideTab() {
  return findTab(slideOwnerTabId) || activeTab();
}

function getTabText(tab) {
  if (!tab) return "";
  if (tab.id === activeTabId && view) return view.state.doc.toString();
  return tab.state ? tab.state.doc.toString() : "";
}

function isTabDirty(tab) {
  if (!tab) return false;
  return getTabText(tab) !== tab.savedContent;
}

function dispatchToTab(tab, spec) {
  if (!tab) return false;
  if (tab.id === activeTabId && view) {
    view.dispatch(spec);
    tab.state = view.state;
    return true;
  }
  if (tab.state) {
    const { scrollIntoView, ...stateSpec } = spec || {};
    tab.state = tab.state.update(stateSpec).state;
    return true;
  }
  return false;
}

function replaceTabContent(tab, text) {
  return dispatchToTab(tab, { changes: { from: 0, to: getTabText(tab).length, insert: text } });
}

function defaultPreviewState() {
  return {
    hasDoc: false,
    htmlExists: false,
    previewUrl: null,
    isOutdated: false,
    isRendering: false,
    lastError: null,
    qmdMtimeMs: 0,
    htmlMtimeMs: 0
  };
}

function isWithinDir(root, dir) {
  if (!root || !dir) return false;
  const r = String(root).replace(/\/+$/, "");
  return dir === r || dir.startsWith(r + "/");
}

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
  const tab = activeTab();
  const docText = tab ? getTabText(tab) : savedContent;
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
  if (tab) tab.modeIndex = modeIndex;
  slideOwnerTabId = isSlideMode && tab ? tab.id : (slideOwnerTabId === (tab && tab.id) ? null : slideOwnerTabId);

  if (mode !== "edit" && typeof syncPreviewPane === "function") {
    syncPreviewPane(false);
  }
  if (isSlideMode && !previewState.htmlExists && !previewState.isRendering && typeof renderDocument === "function") {
    renderDocument({ openPreviewIfHidden: false, tabId: tab ? tab.id : undefined });
  }
}

async function getRenderMtime() {
  const res = await fetch(`${API_BASE}/__studio_render_mtime`, { cache: "no-store" });
  const data = await res.json();
  return Number(data.lastRenderCompleteAt || 0);
}

async function refreshBibEntries(tabId) {
  const tab = tabId ? findTab(tabId) : activeTab();
  if (!tab) return;
  try {
    const res = await fetch(`${API_BASE}/bib?path=${encodeURIComponent(tab.path)}`, { cache: "no-store" });
    if (res.ok) {
      const data = await res.json();
      tab.bibEntries = data.entries || [];
      if (tab.id === activeTabId) {
        bibEntries = tab.bibEntries;
        if (view) {
          view.dispatch({ effects: setBibEntriesEffect.of(bibEntries) });
          tab.state = view.state;
        }
      }
    }
  } catch {
    // Ignore if no bibliography is configured
  }
}

async function uploadAndInsertImage(file) {
  const tab = activeTab();
  if (!view || !file || !tab) return;
  const selAtStart = view.state.selection.main;
  const insertPos = { from: selAtStart.from, to: selAtStart.to };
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
      body: JSON.stringify({ filename: file.name, dataBase64, path: tab.path })
    });
    const uploaded = await res.json();
    if (!res.ok) throw new Error(uploaded.error || "Upload failed");

    const baseName = file.name.replace(/\.[^.]+$/, "");
    const caption = (await appPrompt({ title: "Insert Figure", message: "Figure caption:", defaultValue: baseName, confirmLabel: "Insert" })) || baseName;
    const slug = baseName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "figure";
    const snippet = `\n![${caption}](${uploaded.path}){#fig-${slug}}\n`;

    dispatchToTab(tab, {
      changes: { from: insertPos.from, to: insertPos.to, insert: snippet },
      selection: { anchor: insertPos.from + snippet.length },
      scrollIntoView: true
    });
    if (tab.id === activeTabId) {
      view.focus();
      statusEl.textContent = "Unsaved changes";
    }
    renderTabs();
  } catch (err) {
    if (tab.id === activeTabId) statusEl.textContent = `Upload error: ${err.message}`;
  }
}

async function saveTabById(tabId, opts = {}) {
  const tab = findTab(tabId) || activeTab();
  if (!tab || !tab.state) return false;
  const skipAutoRender = Boolean(opts && opts.skipAutoRender === true);
  const content = getTabText(tab);
  const isActive = tab.id === activeTabId;
  if (isActive) {
    statusEl.textContent = "Saving...";
    saveBtn.disabled = true;
  }

  try {
    const res = await fetch(`${API_BASE}/save`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content, path: tab.path })
    });
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData.error || `Save failed (${res.status})`);
    }

    tab.savedContent = content;
    refreshBibEntries(tab.id);
    if (typeof window.__qpsRefreshFiles === "function") window.__qpsRefreshFiles();
    renderTabs();

    if (tab.id === activeTabId) {
      savedContent = content;
      const stillDirty = view && view.state.doc.toString() !== content;
      saveBtn.disabled = !stillDirty;
      statusEl.textContent = stillDirty ? "Unsaved changes" : "Saved";
    }

    if (!skipAutoRender && typeof isAutoRenderEnabled === "function" && isAutoRenderEnabled()) {
      await renderDocument({ openPreviewIfHidden: false, tabId: tab.id });
    } else if (typeof fetchPreviewStatus === "function") {
      await fetchPreviewStatus(tab.id);
    }
    return true;
  } catch (err) {
    if (tab.id === activeTabId) {
      statusEl.textContent = `Error: ${err.message}`;
      saveBtn.disabled = false;
    }
    renderTabs();
    return false;
  }
}

async function saveDocument(opts) {
  const tab = activeTab();
  if (!tab) return false;
  return saveTabById(tab.id, opts || {});
}

function ensureBibliographyInYaml(bibFile, tabArg) {
  const tab = tabArg || activeTab();
  if (!tab || !bibFile) return;
  const current = getTabText(tab);
  const parts = splitFrontmatter(current);
  const fields = parseYamlFields(parts.frontmatter);
  if (fields.bibliography && fields.bibliography.trim()) return;

  const nextFm = updateYamlFields(parts.frontmatter, { bibliography: bibFile });
  const nextDoc = joinFrontmatter(nextFm, parts.body);
  const isActive = tab.id === activeTabId && view;
  const pos = isActive ? view.state.selection.main.head : current.length;
  const delta = nextDoc.length - current.length;
  dispatchToTab(tab, {
    changes: { from: 0, to: current.length, insert: nextDoc },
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
  const tab = activeTab();
  if (!tab) return;
  statusEl.textContent = `Syncing @${citekey} from Zotero...`;
  try {
    const res = await fetch(`${API_BASE}/zotero/sync`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ citekey, path: tab.path })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Sync failed");
    ensureBibliographyInYaml(data.bibFile, tab);
    await refreshBibEntries(tab.id);
    if (tab.id === activeTabId) {
      statusEl.textContent = data.addedKeys?.length ? `Synced @${citekey} to ${data.bibFile}` : "Unsaved changes";
    }
    renderTabs();
  } catch (err) {
    if (tab.id === activeTabId) statusEl.textContent = `Zotero sync error: ${err.message}`;
  }
}

async function insertZoteroCayw() {
  const tab = activeTab();
  if (!view || !tab) return;
  const selAtStart = view.state.selection.main;
  const insertPos = { from: selAtStart.from, to: selAtStart.to };
  statusEl.textContent = "Waiting for Zotero picker...";
  try {
    const res = await fetch(`${API_BASE}/zotero/cayw?path=${encodeURIComponent(tab.path)}`, { cache: "no-store" });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Zotero not reachable");
    if (data.cancelled || !data.citation) {
      if (tab.id === activeTabId) statusEl.textContent = "Ready";
      return;
    }

    dispatchToTab(tab, {
      changes: { from: insertPos.from, to: insertPos.to, insert: data.citation },
      selection: { anchor: insertPos.from + data.citation.length },
      scrollIntoView: true
    });

    ensureBibliographyInYaml(data.bibFile, tab);
    await refreshBibEntries(tab.id);
    if (tab.id === activeTabId) {
      view.focus();
      statusEl.textContent = data.addedKeys?.length
        ? `Inserted & synced ${data.addedKeys.length} ref(s) to ${data.bibFile}`
        : "Unsaved changes";
    }
    renderTabs();
  } catch (err) {
    if (tab.id === activeTabId) statusEl.textContent = "Zotero unavailable";
    await appAlert({ title: "Zotero Connection Error", message: `Could not reach Zotero Better BibTeX on port 23119.\nMake sure Zotero is open with Better BibTeX installed.\n\n(${err.message})` });
  }
}

async function openDiagramDesignerForEditor(targetPos = null) {
  const tab = activeTab();
  if (!view || !tab) return;
  const docText = getTabText(tab);
  const lookupPos = typeof targetPos === "number" ? targetPos : view.state.selection.main.head;
  const existing = findMermaidBlockAtPos(docText, lookupPos);
  const selAtOpen = view.state.selection.main;

  await openMermaidDesignerModal({
    initialBlock: existing ? existing.blockText : "",
    saveLabel: existing ? "Update Diagram" : "Insert Diagram",
    async onSave(fencedBlock) {
      if (existing) {
        dispatchToTab(tab, {
          changes: { from: existing.from, to: existing.to, insert: fencedBlock },
          selection: { anchor: existing.from + fencedBlock.length },
          scrollIntoView: true
        });
      } else {
        const { from, to } = selAtOpen;
        const prefix = from > 0 && docText.slice(from - 1, from) !== "\n" ? "\n\n" : "\n";
        const text = `${prefix}${fencedBlock}\n`;
        dispatchToTab(tab, {
          changes: { from, to, insert: text },
          selection: { anchor: from + text.length },
          scrollIntoView: true
        });
      }
      if (tab.id === activeTabId) view.focus();
      renderTabs();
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

function isLastOpenDocument() {
  return tabs.length <= 1;
}

function anyTabDirty() {
  return tabs.some((t) => isTabDirty(t));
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
  activationSeq++;
  tabs = [];
  activeTabId = null;
  slideOwnerTabId = null;
  hasOpenDoc = false;
  workspaceDir = nextWorkspaceDir || null;
  savedContent = "";
  bibEntries = [];
  if (slideEditor) slideEditor.setActive(false);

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
  previewState = defaultPreviewState();
  loadedPreviewUrl = null;
  if (previewFrame) previewFrame.src = "about:blank";

  renderTabs();
  setMode(1);
  outline.render();
  if (typeof updatePreviewIndicators === "function") updatePreviewIndicators();
  refreshBibEntries();
  if (typeof window.__qpsRefreshFiles === "function") window.__qpsRefreshFiles();
  if (retained && typeof window.__qpsOpenFilesSidebar === "function") window.__qpsOpenFilesSidebar();
}

let docLoadSeq = 0;

function createTabState(tab, initialDoc) {
  return createQuartoEditorState({
    initialDoc: initialDoc || "",
    onDocChange(current) {
      handleEditorDocChange(tab.id, current);
    },
    extraExtensions: editorExtraExtensions
  });
}

function handleEditorDocChange(tabId, current) {
  const tab = findTab(tabId);
  if (!tab) return;
  if (tab.id === activeTabId) {
    syncRevealJsModeAvailability(current);
    const dirty = current !== tab.savedContent;
    saveBtn.disabled = !dirty;
    statusEl.textContent = dirty ? "Unsaved changes" : "Saved";
  }
  renderTabs();
}

function deactivateActiveTab() {
  const tab = activeTab();
  if (!tab || !view) return;
  tab.state = view.state;
  tab.savedContent = savedContent;
  tab.bibEntries = bibEntries;
  tab.previewState = { ...previewState };
  tab.loadedPreviewUrl = loadedPreviewUrl;
  tab.modeIndex = modeIndex;
  try { tab.scrollTop = view.scrollDOM.scrollTop || 0; } catch {}
  try {
    if (previewFrame && previewFrame.contentWindow) {
      tab.previewScrollY = previewFrame.contentWindow.scrollY || 0;
    }
  } catch {}
}

async function syncServerActiveTab(tab) {
  if (!tab) return;
  try {
    await fetch(`${API_BASE}/documents/activate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: tab.path, workspaceDir: tab.workspaceDir || workspaceDir || undefined })
    });
  } catch {}
}

async function activateTab(tabId, opts = {}) {
  const target = findTab(tabId);
  if (!target) return null;
  const outgoing = activeTab();
  if (outgoing && outgoing.id !== target.id && MODES[modeIndex] === "slides" && slideEditor) {
    slideEditor.setActive(false);
    try { await slideEditor.flushPendingEdits(); } catch {}
  }
  if (outgoing && outgoing.id === target.id) {
    // Already active, but its stored state may have been replaced (e.g.
    // create-overwrite reload): swap it into the view if it differs.
    if (view && target.state && view.state !== target.state) {
      view.setState(target.state);
      target.state = view.state;
    }
    renderTabs();
    return target;
  }

  deactivateActiveTab();
  activeTabId = target.id;
  activationSeq++;
  const seq = activationSeq;
  docLoadSeq++;

  hasOpenDoc = true;
  workspaceDir = target.workspaceDir || workspaceDir || deriveWorkspaceDir(target.path);
  savedContent = target.savedContent || "";
  bibEntries = target.bibEntries || [];
  previewState = { ...defaultPreviewState(), ...(target.previewState || {}) };
  loadedPreviewUrl = target.loadedPreviewUrl || null;

  document.body.classList.remove("no-doc", "workspace-retained");
  welcomeScreen.classList.add("hidden");
  const emptyScreen = document.getElementById("workspace-empty-screen");
  if (emptyScreen) emptyScreen.classList.add("hidden");

  titleEl.textContent = (target.path || "").split("/").pop() || "Quarto Paper Studio";
  titleEl.title = target.path || "";

  if (view && target.state) {
    view.setState(target.state);
    target.state = view.state;
  }

  // Restore this tab's layout mode (decks reopen in Slide Editor, papers in Edit).
  const docText = savedContent;
  const desiredMode = typeof target.modeIndex === "number"
    ? target.modeIndex
    : (isRevealJsDocument(docText) ? MODES.indexOf("slides") : 1);
  syncRevealJsModeAvailability(docText);
  setMode(desiredMode);

  const dirty = isTabDirty(target);
  saveBtn.disabled = !dirty;
  statusEl.textContent = dirty ? "Unsaved changes" : "Ready";

  if (view) {
    const scrollTop = target.scrollTop || 0;
    requestAnimationFrame(() => {
      if (activeTabId !== target.id || !view) return;
      view.requestMeasure();
      try { view.scrollDOM.scrollTop = scrollTop; } catch {}
      if (opts.focus !== false) view.focus();
    });
  }

  outline.render();
  renderTabs();
  if (typeof updatePreviewIndicators === "function") updatePreviewIndicators();
  refreshBibEntries(target.id);
  syncServerActiveTab(target);
  if (typeof preloadExistingPreviewInBackground === "function") {
    preloadExistingPreviewInBackground(seq);
  }
  return target;
}

function reloadTabContent(tab, content) {
  if (!tab) return;
  tab.savedContent = content || "";
  tab.previewState = defaultPreviewState();
  tab.loadedPreviewUrl = null;
  tab.scrollTop = 0;
  tab.modeIndex = undefined;
  tab.state = createTabState(tab, content || "");
  if (tab.id === activeTabId) {
    savedContent = tab.savedContent;
    previewState = defaultPreviewState();
    loadedPreviewUrl = null;
  }
}

async function unregisterDocumentPath(docPath) {
  try {
    await fetch(`${API_BASE}/file/close`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: docPath })
    });
  } catch {}
}

async function rollbackServerActive() {
  const cur = activeTab();
  if (cur) await syncServerActiveTab(cur);
}

async function closeAllTabsForWorkspaceSwitch() {
  const snapshot = [...tabs];
  for (const tab of snapshot) {
    if (isTabDirty(tab)) {
      const choice = await appDirtyCloseChoice({
        title: "Unsaved Changes",
        message: `"${tab.path.split("/").pop()}" has unsaved changes. Save before switching workspace?`,
        saveLabel: "Save",
        discardLabel: "Discard Changes"
      });
      if (!choice) return false;
      if (choice === "save") {
        const ok = await saveTabById(tab.id, { skipAutoRender: true });
        if (!ok) return false;
      }
    }
    await unregisterDocumentPath(tab.path);
  }
  tabs = [];
  activeTabId = null;
  slideOwnerTabId = null;
  hasOpenDoc = false;
  return true;
}

async function openTabFromResponse(data, opts = {}) {
  if (!data || !data.path) return null;
  const docPath = data.path;
  const docDir = deriveWorkspaceDir(docPath);
  const existing = tabs.find((t) => t.path === docPath);

  if (existing && !opts.reload) {
    await activateTab(existing.id);
    return existing;
  }

  // Same-workspace scope: a document outside the current workspace folder
  // switches workspace (closing current tabs) rather than adding a tab.
  if (!existing && tabs.length > 0 && workspaceDir && docDir && !isWithinDir(workspaceDir, docDir)) {
    const ok = await appConfirm({
      title: "Switch Workspace Folder",
      message: `This file is in a different folder (${folderLabel(docDir)}). Switching workspace will close the currently open document tabs. Continue?`,
      confirmLabel: "Switch Workspace",
      danger: true
    });
    if (!ok) {
      await unregisterDocumentPath(docPath);
      await rollbackServerActive();
      renderTabs();
      return null;
    }
    if (!(await closeAllTabsForWorkspaceSwitch())) {
      await unregisterDocumentPath(docPath);
      await rollbackServerActive();
      renderTabs();
      return null;
    }
    workspaceDir = docDir;
  }

  if (existing && opts.reload) {
    reloadTabContent(existing, data.content || "");
    await activateTab(existing.id);
    refreshBibEntries(existing.id);
    renderTabs();
    if (typeof window.__qpsRefreshFiles === "function") window.__qpsRefreshFiles();
    return existing;
  }

  const tab = {
    id: `tab-${++tabSeq}`,
    path: docPath,
    projectDir: docDir,
    workspaceDir: workspaceDir || docDir,
    savedContent: data.content || "",
    bibEntries: [],
    previewState: defaultPreviewState(),
    loadedPreviewUrl: null,
    scrollTop: 0,
    modeIndex: undefined,
    state: null
  };
  tab.state = createTabState(tab, data.content || "");
  tabs.push(tab);
  if (!workspaceDir) workspaceDir = tab.workspaceDir;

  await activateTab(tab.id);
  renderTabs();
  if (typeof window.__qpsRefreshFiles === "function") window.__qpsRefreshFiles();
  return tab;
}

async function loadDocumentIntoEditor(data) {
  return openTabFromResponse(data);
}

async function confirmDiscardIfDirty(tabArg) {
  const tab = tabArg ? findTab(tabArg) : activeTab();
  if (tab && isTabDirty(tab)) {
    return await appConfirm({
      title: "Unsaved Changes",
      message: "You have unsaved changes. Discard them and continue?",
      confirmLabel: "Discard Changes",
      danger: true
    });
  }
  return true;
}

// --- Tab strip UI ---

function renderTabs() {
  const strip = document.getElementById("tab-strip");
  const list = document.getElementById("tab-list");
  if (!strip || !list) return;
  strip.classList.toggle("hidden", tabs.length === 0);
  list.innerHTML = "";

  const basenames = new Map();
  for (const t of tabs) {
    const base = (t.path || "").split("/").pop() || "Untitled";
    basenames.set(base, (basenames.get(base) || 0) + 1);
  }

  for (const tab of tabs) {
    const base = (tab.path || "").split("/").pop() || "Untitled";
    const dup = basenames.get(base) > 1;
    const label = dup ? `${folderLabel(deriveWorkspaceDir(tab.path))}/${base}` : base;
    const dirty = isTabDirty(tab);
    const ps = tab.previewState || {};
    const isActive = tab.id === activeTabId;

    const el = document.createElement("div");
    el.className = "doc-tab" + (isActive ? " active" : "") + (dirty ? " is-dirty" : "");
    el.setAttribute("role", "tab");
    el.setAttribute("aria-selected", String(isActive));
    el.tabIndex = isActive ? 0 : -1;
    el.title = tab.path || "";

    const labelEl = document.createElement("span");
    labelEl.className = "doc-tab-label";
    labelEl.textContent = label;
    el.appendChild(labelEl);

    if (ps.isRendering || renderingTabPath === tab.path) {
      const dot = document.createElement("span");
      dot.className = "doc-tab-rendering-dot";
      dot.title = "Rendering...";
      el.appendChild(dot);
    } else if (ps.lastError) {
      const dot = document.createElement("span");
      dot.className = "doc-tab-error-dot";
      dot.title = "Last render failed";
      el.appendChild(dot);
    } else if (dirty) {
      const dot = document.createElement("span");
      dot.className = "doc-tab-dirty-dot";
      dot.title = "Unsaved changes";
      el.appendChild(dot);
    } else if (ps.isOutdated || (tab.id === activeTabId && previewState.isOutdated)) {
      const dot = document.createElement("span");
      dot.className = "doc-tab-outdated-dot";
      dot.title = "Preview is outdated";
      el.appendChild(dot);
    }

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "doc-tab-close";
    closeBtn.textContent = "×";
    closeBtn.title = `Close ${base}`;
    closeBtn.setAttribute("aria-label", `Close ${base}`);
    closeBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      closeTabById(tab.id);
    });
    el.appendChild(closeBtn);

    el.addEventListener("click", () => { activateTab(tab.id); });
    el.addEventListener("auxclick", (e) => {
      if (e.button === 1) {
        e.preventDefault();
        closeTabById(tab.id);
      }
    });
    el.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        activateTab(tab.id);
      }
    });

    list.appendChild(el);
  }
}

async function closeTabById(tabId) {
  fileMenu?.classList.add("hidden");
  const tab = findTab(tabId);
  if (!tab) return false;

  if (isTabDirty(tab)) {
    const base = tab.path.split("/").pop() || "this document";
    const choice = await appDirtyCloseChoice({
      title: "Unsaved Changes",
      message: `"${base}" has unsaved changes. Save before closing?`,
      saveLabel: "Save",
      discardLabel: "Discard Changes"
    });
    if (!choice) return false;
    if (choice === "save") {
      const ok = await saveTabById(tab.id, { skipAutoRender: true });
      if (!ok) return false;
    }
  }

  const wasActive = tab.id === activeTabId;
  const wasLast = isLastOpenDocument();

  let closeFolder = false;
  if (wasLast && workspaceDir) {
    const choice = await appCloseChoice({
      title: "Close Document",
      message: `Close ${(tab.path.split("/").pop() || "this document")}? Also close the workspace folder ${folderLabel(workspaceDir)}?`,
      fileLabel: "Close Document",
      folderLabel: "Close Document & Folder"
    });
    if (!choice) return false;
    closeFolder = choice === "folder";
  }

  // Let any pending slide edits for this deck land on its own buffer first.
  if (wasActive && MODES[modeIndex] === "slides" && slideEditor) {
    slideEditor.setActive(false);
    try { await slideEditor.flushPendingEdits(); } catch {}
  }

  try {
    if (wasActive) statusEl.textContent = "Closing document...";
    const res = await fetch(`${API_BASE}/file/close`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: tab.path, closeFolder })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);

    const idx = tabs.findIndex((t) => t.id === tab.id);
    tabs = tabs.filter((t) => t.id !== tab.id);

    if (wasLast) {
      enterNoDocumentState(closeFolder ? null : data.workspaceDir || data.projectDir || workspaceDir);
    } else if (wasActive) {
      const neighbor = tabs[Math.min(idx, tabs.length - 1)];
      if (neighbor) await activateTab(neighbor.id);
    } else {
      renderTabs();
    }
    renderTabs();
    if (typeof window.__qpsRefreshFiles === "function") window.__qpsRefreshFiles();
    return true;
  } catch (err) {
    if (wasActive) statusEl.textContent = "Ready";
    await appAlert({ title: "Close Document Failed", message: `Could not close document:\n${err.message}` });
    return false;
  }
}

async function closeActiveTab() {
  const tab = activeTab();
  if (!tab) return;
  await closeTabById(tab.id);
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

  statusEl.textContent = "Waiting for file dialog...";
  try {
    const body = { ...payload };
    if (workspaceDir && body.workspaceDir === undefined) body.workspaceDir = workspaceDir;
    const res = await fetch(`${API_BASE}${endpoint}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    if (data.cancelled) {
      statusEl.textContent = hasOpenDoc ? "Ready" : "No file open";
      return;
    }
    await openTabFromResponse(data);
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

document.getElementById("btn-close-doc")?.addEventListener("click", closeActiveTab);
document.getElementById("btn-new-tab")?.addEventListener("click", () => {
  if (workspaceDir && typeof window.__qpsOpenFilesSidebar === "function") {
    window.__qpsOpenFilesSidebar();
  } else {
    handleFileAction("/file/open");
  }
});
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
  getQmd: () => {
    const tab = slideTab();
    return tab ? getTabText(tab) : savedContent;
  },
  getDocPath: () => {
    const tab = slideTab();
    return tab ? tab.path : "";
  },
  async applyQmdUpdate(nextQmd, opts = {}) {
    const tab = slideTab();
    if (!tab) return;
    replaceTabContent(tab, nextQmd);
    const ok = await saveTabById(tab.id, { skipAutoRender: true });
    if (ok && opts.autoRender && typeof renderDocument === "function") {
      await renderDocument({ openPreviewIfHidden: false, tabId: tab.id });
    }
    if (tab.id === activeTabId) {
      // Saved baseline lives on the tab; keep the synced global current.
      savedContent = tab.savedContent;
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

    editorExtraExtensions = [
      createAcademicAutocomplete({
        getBibEntries: () => {
          const tab = activeTab();
          return tab ? (tab.bibEntries || []) : bibEntries;
        },
        searchZotero: searchZoteroEntries,
        onSelectZoteroKey: syncZoteroKey
      }),
      outlineListener,
      imageDropPasteHandler
    ];

    // One mounted view; per-tab EditorStates are swapped in via setState().
    view = createQuartoEditor({
      parent: editorHost,
      initialDoc: "",
      onDocChange() {},
      extraExtensions: editorExtraExtensions
    });

    if (data.open === false || !data.path) {
      enterNoDocumentState(data.workspaceDir || data.projectDir || null);
    } else {
      workspaceDir = data.workspaceDir || deriveWorkspaceDir(data.path);
      await openTabFromResponse(data);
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
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "s") {
    e.preventDefault();
    if (!saveBtn.disabled) saveDocument();
  } else if (e.ctrlKey && (e.key === "Tab" || e.key === "PageDown" || e.key === "PageUp")) {
    if (tabs.length < 2) return;
    e.preventDefault();
    const idx = tabs.findIndex((t) => t.id === activeTabId);
    const dir = e.key === "PageUp" ? -1 : 1;
    const next = tabs[(idx + dir + tabs.length) % tabs.length];
    if (next) activateTab(next.id);
  } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "w") {
    // Best effort: some browsers reserve Ctrl+W and will close the window tab.
    if (!activeTab()) return;
    e.preventDefault();
    closeActiveTab();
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
  if (anyTabDirty() || (hasOpenDoc && view && view.state.doc.toString() !== savedContent)) {
    e.preventDefault();
    e.returnValue = "";
  }
});

const metaBtn = document.getElementById("btn-meta");
const pdfBtn = document.getElementById("btn-pdf");
const docxBtn = document.getElementById("btn-docx");
const stopBtn = document.getElementById("btn-stop");

let metaModalTabId = null;
const metaModal = createMetadataModal({
  async onSave(updates) {
    const tab = findTab(metaModalTabId) || activeTab();
    if (!tab) return;
    const current = getTabText(tab);
    const parts = splitFrontmatter(current);
    const nextFm = updateYamlFields(parts.frontmatter, updates);
    const nextDoc = joinFrontmatter(nextFm, parts.body);
    replaceTabContent(tab, nextDoc);
    await saveTabById(tab.id);
  }
});

metaBtn.addEventListener("click", () => {
  const tab = activeTab();
  if (!view || !tab) return;
  metaModalTabId = tab.id;
  const parts = splitFrontmatter(getTabText(tab));
  metaModal.open(parseYamlFields(parts.frontmatter));
});

async function exportDoc(format) {
  const tab = activeTab();
  if (!view || !tab) return;
  if (isTabDirty(tab)) {
    await saveTabById(tab.id);
  }
  statusEl.textContent = `Exporting ${format.toUpperCase()}...`;
  try {
    const res = await fetch(`${API_BASE}/export`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ format, path: tab.path })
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
  const dirtyCount = tabs.filter((t) => isTabDirty(t)).length;
  if (dirtyCount > 0) {
    if (!(await appConfirm({ title: "Stop Server", message: `You have unsaved edits in ${dirtyCount} document${dirtyCount === 1 ? "" : "s"}. Stop server anyway?`, confirmLabel: "Stop Server", danger: true }))) return;
  }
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

  const gitTab = findTab(gitModalTabId) || activeTab();
  const isDirty = Boolean(gitTab && isTabDirty(gitTab));
  if (unsavedBanner) {
    unsavedBanner.classList.toggle("hidden", !isDirty);
  }

  try {
    const fileParam = overrideFile || selectedGitDiffFile;
    const params = new URLSearchParams();
    if (gitTab) params.set("path", gitTab.path);
    if (fileParam) params.set("file", fileParam);
    const qs = params.toString() ? `?${params.toString()}` : "";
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

let gitModalTabId = null;

async function refreshGitHistoryModal(skipDiffRefresh = false) {
  if (!gitStatusEl || !gitCommitList) return;
  const gitTab = activeTab();
  gitModalTabId = gitTab ? gitTab.id : null;
  gitStatusEl.textContent = "Checking repository status...";
  gitCommitList.innerHTML = "";
  const diffSection = document.getElementById("git-diff-section");
  const tabsEl = document.getElementById("git-history-tabs");
  if (!gitTab) {
    gitStatusEl.textContent = "Open or create a .qmd document first.";
    gitInitPanel?.classList.add("hidden");
    gitCommitPanel?.classList.add("hidden");
    document.getElementById("btn-git-gitignore")?.classList.add("hidden");
    tabsEl?.classList.add("hidden");
    return;
  }
  try {
    const stRes = await fetch(`${API_BASE}/git/status?path=${encodeURIComponent(gitTab.path)}`, { cache: "no-store" });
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

    const histRes = await fetch(`${API_BASE}/git/history?scope=${encodeURIComponent(activeGitHistoryScope)}&path=${encodeURIComponent(gitTab.path)}`, { cache: "no-store" });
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
            body: JSON.stringify({ hash: c.hash, path: gitTab.path })
          });
          const rData = await rRes.json();
          if (!rRes.ok || !rData.ok) {
            await appAlert({ title: "Git Restore Failed", message: `Could not restore revision: ${rData.error || "Unknown error"}` });
            return;
          }
          replaceTabContent(gitTab, rData.content);
          renderTabs();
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
    const gitTab = findTab(gitModalTabId) || activeTab();
    const res = await fetch(`${API_BASE}/git/init`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: gitTab ? gitTab.path : undefined })
    });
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
    const gitTab = findTab(gitModalTabId) || activeTab();
    const res = await fetch(`${API_BASE}/git/gitignore`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: gitTab ? gitTab.path : undefined })
    });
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
  const gitTab = findTab(gitModalTabId) || activeTab();
  if (gitTab && isTabDirty(gitTab)) {
    await saveTabById(gitTab.id, { skipAutoRender: true });
  }
  const message = gitCommitNote ? gitCommitNote.value : "";
  const res = await fetch(`${API_BASE}/git/commit`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ message, scope, path: gitTab ? gitTab.path : undefined })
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
  const tab = activeTab();
  return tab ? isTabDirty(tab) : Boolean(hasOpenDoc && view && view.state.doc.toString() !== savedContent);
}

function updatePreviewIndicators() {
  renderBtn?.addEventListener("mousedown", () => slideEditor?.captureSlideRestore());
  if (renderBtn) {
    renderBtn.disabled = !hasOpenDoc || previewState.isRendering || Boolean(renderingTabPath);
    renderBtn.textContent = previewState.isRendering ? "Rendering..." : "Render";
  }
  if (bannerRenderBtn) bannerRenderBtn.disabled = previewState.isRendering || Boolean(renderingTabPath);
  if (emptyRenderBtn) emptyRenderBtn.disabled = previewState.isRendering || Boolean(renderingTabPath);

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

function loadPreviewIframe(url, preserveScroll = false, tabId = undefined) {
  if (!previewFrame || !url) return false;
  const tab = tabId ? findTab(tabId) : activeTab();
  if (!tab || tab.id !== activeTabId) return false;
  let prevScrollY = 0;
  if (preserveScroll) {
    try {
      prevScrollY = previewFrame.contentWindow ? previewFrame.contentWindow.scrollY : 0;
    } catch {}
  } else if (tab.previewScrollY) {
    prevScrollY = tab.previewScrollY;
  }
  const loadTabId = tab.id;

  previewFrame.onload = () => {
    if (prevScrollY > 0) {
      try {
        previewFrame.contentWindow?.scrollTo(0, prevScrollY);
      } catch {}
    }
    if (slideEditor && loadTabId === activeTabId) {
      slideEditor.onPreviewIframeLoaded();
    }
  };

  previewFrame.src = `${url}?t=${Date.now()}`;
  tab.loadedPreviewUrl = url;
  loadedPreviewUrl = url;
  return true;
}

async function fetchPreviewStatus(tabId) {
  const tab = tabId ? findTab(tabId) : activeTab();
  if (!tab) return previewState;
  try {
    const res = await fetch(`${API_BASE}/preview/status?path=${encodeURIComponent(tab.path)}`, { cache: "no-store" });
    if (!res.ok) return tab.previewState || previewState;
    const data = await res.json();
    tab.previewState = {
      ...(tab.previewState || defaultPreviewState()),
      hasDoc: Boolean(data.hasDoc),
      htmlExists: Boolean(data.htmlExists),
      previewUrl: data.previewUrl || null,
      isOutdated: Boolean(data.isOutdated),
      isRendering: Boolean(data.isRendering) || renderingTabPath === tab.path,
      lastError: data.lastError || null,
      qmdMtimeMs: data.qmdMtimeMs || 0,
      htmlMtimeMs: data.htmlMtimeMs || 0
    };
    if (tab.id === activeTabId) {
      previewState = tab.previewState;
      updatePreviewIndicators();
    }
    renderTabs();
    return tab.previewState;
  } catch {}
  return tab.previewState || previewState;
}

async function preloadExistingPreviewInBackground(seq) {
  const tab = activeTab();
  if (!tab) return;
  const mySeq = activationSeq;
  if (typeof seq === "number" && seq !== activationSeq) return;
  loadedPreviewUrl = null;
  tab.loadedPreviewUrl = null;
  if (previewState) previewState.lastError = null;
  if (tab.previewState) tab.previewState.lastError = null;
  if (previewFrame) previewFrame.src = "about:blank";

  const st = await fetchPreviewStatus(tab.id);
  if (mySeq !== activationSeq || tab.id !== activeTabId) return;

  if (st.htmlExists && st.previewUrl) {
    loadPreviewIframe(st.previewUrl, false, tab.id);
  }
}

async function syncPreviewPane(forceReload = false) {
  const tab = activeTab();
  if (!tab) return;
  const mySeq = activationSeq;
  const st = await fetchPreviewStatus(tab.id);
  if (mySeq !== activationSeq || tab.id !== activeTabId) return;
  if (st.htmlExists && st.previewUrl) {
    if (forceReload || loadedPreviewUrl !== st.previewUrl || previewFrame.getAttribute("src") === "about:blank") {
      loadPreviewIframe(st.previewUrl, forceReload, tab.id);
    }
  } else if (previewFrame) {
    previewFrame.src = "about:blank";
    loadedPreviewUrl = null;
    tab.loadedPreviewUrl = null;
  }
}

async function renderDocument({ openPreviewIfHidden = false, tabId = undefined } = {}) {
  const tab = tabId ? findTab(tabId) : activeTab();
  if (!tab) return;
  if ((tab.previewState && tab.previewState.isRendering) || renderingTabPath === tab.path) return;

  if (isTabDirty(tab)) {
    const saved = await saveTabById(tab.id, { skipAutoRender: true });
    if (!saved) return;
  }

  tab.previewState = { ...(tab.previewState || defaultPreviewState()), isRendering: true, lastError: null };
  renderingTabPath = tab.path;
  const isActiveAtStart = tab.id === activeTabId;
  if (isActiveAtStart) {
    previewState = tab.previewState;
    statusEl.textContent = "Rendering...";
    updatePreviewIndicators();
  }
  renderTabs();

  try {
    const res = await fetch(`${API_BASE}/render`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: tab.path })
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 409) {
      const busyErr = new Error(data.error || "A render is already in progress");
      busyErr.isBusy = true;
      busyErr.renderingPath = data.renderingPath || null;
      throw busyErr;
    }
    if (!res.ok || !data.ok) {
      throw new Error(data.error || `Render failed (${res.status})`);
    }

    tab.previewState = {
      ...(tab.previewState || defaultPreviewState()),
      hasDoc: true,
      htmlExists: Boolean(data.htmlExists),
      previewUrl: data.previewUrl || null,
      isOutdated: false,
      isRendering: false,
      lastError: null
    };

    if (tab.id === activeTabId) {
      previewState = tab.previewState;
      statusEl.textContent = "Rendered";
      updatePreviewIndicators();

      if (openPreviewIfHidden && MODES[modeIndex] === "edit") {
        setMode(0);
      }
      if (tab.previewState.htmlExists && tab.previewState.previewUrl) {
        loadPreviewIframe(tab.previewState.previewUrl, true, tab.id);
      }
    }
    renderTabs();
  } catch (err) {
    tab.previewState = { ...(tab.previewState || defaultPreviewState()), isRendering: false };
    if (err.isBusy) {
      // Another document is rendering; this tab's preview is not in error.
      if (tab.id === activeTabId) {
        previewState = tab.previewState;
        statusEl.textContent = err.message;
        updatePreviewIndicators();
      }
    } else {
      tab.previewState.lastError = err.message;
      if (tab.id === activeTabId) {
        previewState = tab.previewState;
        statusEl.textContent = "Render failed";
        updatePreviewIndicators();
      }
    }
    renderTabs();
  } finally {
    if (renderingTabPath === tab.path) renderingTabPath = null;
    if (tab.previewState) tab.previewState.isRendering = false;
    if (tab.id === activeTabId) {
      previewState = tab.previewState;
      updatePreviewIndicators();
    }
    renderTabs();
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

  async function ensureExtensionInstalledForFormat(fmt, tabArg) {
    const tab = tabArg || activeTab();
    try {
      const checkRes = await fetch(`${API_BASE}/extensions/check`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ format: fmt, path: tab ? tab.path : undefined })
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
        body: JSON.stringify({ repo, path: tab ? tab.path : undefined })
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
    const tab = activeTab();
    if (!tab || !view) return;

    if (isTabDirty(tab)) {
      const ok = await saveTabById(tab.id, { skipAutoRender: true });
      if (!ok) return;
    }

    const extReady = await ensureExtensionInstalledForFormat(fmt, tab);
    if (!extReady) return;

    if (fmt === "html" || fmt === "apaquarto-html") {
      if (typeof renderDocument === "function") {
        await renderDocument({ openPreviewIfHidden: true, tabId: tab.id });
      }
      return;
    }

    const label = fmt === "all" ? "all YAML formats" : fmt;
    statusEl.textContent = `Rendering ${label}...`;
    try {
      const res = await fetch(`${API_BASE}/export`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ format: fmt, path: tab.path })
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
    const docText = activeTab() ? getTabText(activeTab()) : "";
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
    const docText = activeTab() ? getTabText(activeTab()) : "";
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
    const dirty = anyTabDirty();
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
      const filesQs = workspaceDir ? `?workspaceDir=${encodeURIComponent(workspaceDir)}` : "";
      const res = await fetch(`${API_BASE}/files${filesQs}`, { cache: "no-store" });
      const data = await res.json();
      if (data.hasProject) workspaceDir = data.projectDir || workspaceDir;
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
        const openTabForFile = tabs.find((t) => t.path === f.path) || null;
        const isOpen = Boolean(openTabForFile);
        const isActive = Boolean(openTabForFile && openTabForFile.id === activeTabId);
        const li = document.createElement("li");
        li.className = "file-item" + (isActive ? " active" : "") + (isOpen ? " open-tab" : "");

        const openBtn = document.createElement("button");
        openBtn.type = "button";
        openBtn.className = "file-open-btn";
        openBtn.textContent = f.relPath;
        openBtn.title = f.relPath + (isOpen ? " (open in a tab)" : "");
        openBtn.addEventListener("click", async () => {
          if (openTabForFile) {
            await activateTab(openTabForFile.id);
            await refreshFilesList();
            return;
          }
          statusEl.textContent = `Opening ${f.name}...`;
          try {
            const oRes = await fetch(`${API_BASE}/file/open-path`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ relPath: f.relPath, workspaceDir: workspaceDir || undefined })
            });
            const oData = await oRes.json();
            if (!oRes.ok) throw new Error(oData.error || "Failed to open file");
            await openTabFromResponse(oData);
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
              body: JSON.stringify({ oldRelPath: f.relPath, newName: nextName.trim(), workspaceDir: workspaceDir || undefined })
            });
            const rData = await rRes.json();
            if (!rRes.ok) throw new Error(rData.error || "Rename failed");
            if (rData.wasOpen && rData.newPath && rData.oldPath) {
              const renamedTab = tabs.find((t) => t.path === rData.oldPath);
              if (renamedTab) {
                renamedTab.path = rData.newPath;
                renamedTab.projectDir = deriveWorkspaceDir(rData.newPath);
                renamedTab.loadedPreviewUrl = null;
                if (renamedTab.id === activeTabId) {
                  loadedPreviewUrl = null;
                  titleEl.textContent = rData.newPath.split("/").pop() || titleEl.textContent;
                  titleEl.title = rData.newPath;
                }
                renderTabs();
                if (typeof fetchPreviewStatus === "function") await fetchPreviewStatus(renamedTab.id);
              }
            }
            await refreshFilesList();
            statusEl.textContent = `Renamed to ${rData.newPath.split("/").pop()}`;
          } catch (err) {
            await appAlert({ title: "Rename Failed", message: err.message });
          }
        });

        actions.appendChild(renameBtn);

        if (!isOpen) {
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
                body: JSON.stringify({ relPath: f.relPath, workspaceDir: workspaceDir || undefined })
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
    const rawName = await appPrompt({
      title: "New Quarto Document",
      message: "Filename in workspace folder (.qmd appended automatically):",
      defaultValue: "untitled.qmd",
      placeholder: "methods.qmd",
      confirmLabel: "Create"
    });
    if (!rawName || !rawName.trim()) return;

    try {
      let didOverwrite = false;
      let res = await fetch(`${API_BASE}/file/create-in-workspace`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ filename: rawName.trim(), overwrite: false, workspaceDir: workspaceDir || undefined })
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
        didOverwrite = true;
        res = await fetch(`${API_BASE}/file/create-in-workspace`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ filename: rawName.trim(), overwrite: true, workspaceDir: workspaceDir || undefined })
        });
        data = await res.json();
        if (!res.ok) throw new Error(data.error || "Failed to overwrite file");
      }

      await openTabFromResponse(data, { reload: didOverwrite });
      await refreshFilesList();
    } catch (err) {
      await appAlert({ title: "Create File Error", message: err.message });
    }
  }

  newWorkspaceFileBtn?.addEventListener("click", createNewWorkspaceFile);

  async function saveDocumentAs() {
    closeAllMenus();
    const sourceTab = activeTab();
    if (!view || !sourceTab) return;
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

    const content = getTabText(sourceTab);
    statusEl.textContent = "Saving copy...";

    try {
      let res = await fetch(`${API_BASE}/file/save-as`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ filename: chosen.trim(), content, overwrite: false, path: sourceTab.path, workspaceDir: workspaceDir || undefined })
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
          body: JSON.stringify({ filename: chosen.trim(), content, overwrite: true, path: sourceTab.path, workspaceDir: workspaceDir || undefined })
        });
        data = await res.json();
        if (!res.ok) throw new Error(data.error || "Save As failed");
      }

      // Repoint semantics: this tab now edits the new file; the original
      // file on disk keeps its last-saved content.
      const targetPath = data.path;
      const existingOther = tabs.find((t) => t.path === targetPath && t.id !== sourceTab.id) || null;

      if (existingOther) {
        // The copy's content wins: reload the pre-existing tab from it and
        // drop the source tab (its buffer is now saved under the new path).
        reloadTabContent(existingOther, content);
        tabs = tabs.filter((t) => t.id !== sourceTab.id);
        await syncServerActiveTab(existingOther);
        await activateTab(existingOther.id);
      } else {
        sourceTab.path = targetPath;
        sourceTab.projectDir = deriveWorkspaceDir(targetPath);
        sourceTab.savedContent = content;
        sourceTab.loadedPreviewUrl = null;
        sourceTab.previewState = defaultPreviewState();
        savedContent = content;
        loadedPreviewUrl = null;
        previewState = defaultPreviewState();
        titleEl.textContent = targetPath.split("/").pop() || chosen;
        titleEl.title = targetPath;
        saveBtn.disabled = !isTabDirty(sourceTab);
        await syncServerActiveTab(sourceTab);
      }
      workspaceDir = data.workspaceDir || workspaceDir;
      const newBaseName = (targetPath || chosen).split("/").pop() || chosen;
      statusEl.textContent = `Saved as ${newBaseName}`;
      renderTabs();

      const savedTab = existingOther || sourceTab;
      await refreshBibEntries(savedTab.id);
      if (typeof fetchPreviewStatus === "function") {
        await fetchPreviewStatus(savedTab.id);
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

    const emergencyTab = activeTab();
    const liveText = emergencyTab ? getTabText(emergencyTab) : (typeof savedContent === "string" ? savedContent : "");
    let diskText = liveText;
    let docPath = emergencyTab ? emergencyTab.path : "";
    let fetchError = "";

    try {
      const qmdQs = emergencyTab ? `?path=${encodeURIComponent(emergencyTab.path)}` : "";
      const res = await fetch(`${API_BASE}/qmd${qmdQs}`, { cache: "no-store" });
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
          body: JSON.stringify({ content: nextContent, path: emergencyTab ? emergencyTab.path : undefined })
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        diskText = nextContent;
        if (emergencyTab) {
          emergencyTab.savedContent = nextContent;
          replaceTabContent(emergencyTab, nextContent);
          if (emergencyTab.id === activeTabId) savedContent = nextContent;
          renderTabs();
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

