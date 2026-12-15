// app/src/main.js
import { EditorView } from "@codemirror/view";
import { createQuartoEditor, createQuartoEditorState, editableCompartment, richCompartment, RICH_EXTENSIONS } from "./editor.js";
import { createSlideEditorController, isRevealJsDocument } from "./slide-editor.js";
import { openMermaidDesignerModal, findMermaidBlockAtPos } from "./mermaid-designer.js";
import { openTableEditorModal, findTableBlockAtPos, parsePipeTable } from "./table-editor.js";
import { setBibEntriesEffect, setRenderedFiguresEffect } from "./rich-widgets.js";
import { createOutlineController } from "./outline.js";
import { createAcademicAutocomplete } from "./autocomplete.js";
import { mountFormattingToolbar } from "./toolbar.js";
import { createAppearanceModal } from "./appearance-modal.js";
import { appPrompt, appConfirm, appAlert, appTemplatePicker, appCloseChoice, appDirtyCloseChoice, appFigureInsertDialog, appCitationPicker, appCrossRefPicker } from "./dialogs.js";
import { splitFrontmatter, joinFrontmatter, parseYamlFields, updateYamlFields, extractXrefs, isPlaceholderImage, unwrapMarkdownDest } from "./qmd-utils.js";

const API_BASE = "http://127.0.0.1:4201";
// Segment order (left→right) matches the segmented control: Source first,
// Editor second — and Editor stays index 1, i.e. the default opening mode.
const MODES = ["source", "edit", "split", "preview", "slides"];
let slideEditor = null;

let modeIndex = 1;
let savedContent = "";
let bibEntries = [];
let renderedFigures = { figures: {}, stamp: 0 };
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

const statusTextEl = document.getElementById("status-text");
// Single status voice: updatePreviewIndicators() owns the persistent composite
// status ("Unsaved changes", "Saved · Preview outdated", …). Legacy call sites
// assign `statusEl.textContent = msg`; the shim below turns those into
// transient announcements in the same element, reverting to the composite.
let transientStatusUntil = 0;
let transientStatusMsg = "";
let transientStatusTimer = null;
function showStatus(msg) {
  transientStatusMsg = String(msg ?? "");
  transientStatusUntil = Date.now() + 3500;
  if (statusTextEl) {
    statusTextEl.textContent = transientStatusMsg;
    const m = transientStatusMsg;
    statusTextEl.dataset.state =
      /error|failed/i.test(m) ? "error"
      : /saving|rendering|uploading|installing|syncing|waiting|exporting|opening|closing/i.test(m) ? "rendering"
      : /unsaved/i.test(m) ? "dirty"
      : /outdated|no preview/i.test(m) ? "outdated"
      : "saved";
  }
  if (transientStatusTimer) clearTimeout(transientStatusTimer);
  transientStatusTimer = setTimeout(() => {
    transientStatusUntil = 0;
    transientStatusMsg = "";
    if (typeof updatePreviewIndicators === "function") updatePreviewIndicators();
  }, 3600);
}
const statusEl = {
  get textContent() { return statusTextEl ? statusTextEl.textContent : ""; },
  set textContent(v) { showStatus(v); }
};
const titleEl = document.getElementById("doc-title"); // null when absent from the top bar; the tab strip carries the filename
function setDocTitle(name, path) {
  if (titleEl) {
    titleEl.textContent = name || "";
    titleEl.title = path || "";
  }
}
const saveBtn = document.getElementById("btn-save");
const modeBtn = document.getElementById("btn-mode");
const previewFrame = document.getElementById("preview-frame");
const editorHost = document.getElementById("editor-host");

const outline = createOutlineController({
  sidebarEl: document.getElementById("right-sidebar"),
  listEl: document.getElementById("right-outline-list"),
  toggleBtn: document.createElement("button"), // dummy; tab switching handled by right sidebar UI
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

  document.body.classList.remove("mode-split", "mode-edit", "mode-preview", "mode-source", "mode-slides");
  document.body.classList.add(`mode-${mode}`);
  document.querySelectorAll(".mode-seg-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.mode === mode);
  });

  if (view) {
    // Source mode: same buffer/selection, rich decorations stripped.
    view.dispatch({
      effects: [
        editableCompartment.reconfigure(EditorView.editable.of(!isSlideMode)),
        richCompartment.reconfigure(mode === "source" ? [] : RICH_EXTENSIONS)
      ]
    });
    if (mode !== "source" && tab) {
      // Returning from Source mode recreates the rich fields (the compartment
      // reconfigure above destroys them), so restore the externally-populated
      // ones: the rendered-figure map for code chunks, and the bibliography
      // entries that turn [@key] / @key into citation widgets. Without the bib
      // restore, citations show as raw text until the next save/tab switch.
      refreshRenderedFigures(tab.id);
      // Restore from cache synchronously (second dispatch, same tick, so no
      // frame paints the raw citation), then refresh from the server in case
      // the .bib changed while in Source mode.
      view.dispatch({
        effects: setBibEntriesEffect.of(tab.bibEntries?.length ? tab.bibEntries : bibEntries)
      });
      tab.state = view.state;
      refreshBibEntries(tab.id);
    }
    requestAnimationFrame(() => view.requestMeasure());
  }

  if (slideEditor) {
    slideEditor.setActive(isSlideMode);
  }
  if (tab) tab.modeIndex = modeIndex;
  slideOwnerTabId = isSlideMode && tab ? tab.id : (slideOwnerTabId === (tab && tab.id) ? null : slideOwnerTabId);

  if (mode !== "edit" && mode !== "source" && typeof syncPreviewPane === "function") {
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

async function refreshRenderedFigures(tabId) {
  const tab = tabId ? findTab(tabId) : activeTab();
  if (!tab) return;
  try {
    const res = await fetch(`${API_BASE}/rendered-figures?path=${encodeURIComponent(tab.path)}`, { cache: "no-store" });
    if (!res.ok) return;
    const data = await res.json();
    const next = { figures: data.figures || {}, stamp: data.stamp || 0 };
    tab.renderedFigures = next;
    if (tab.id === activeTabId) {
      renderedFigures = next;
      if (view) {
        view.dispatch({ effects: setRenderedFiguresEffect.of(next) });
        tab.state = view.state;
      }
    }
  } catch {
    // Ignore — no rendered figures on disk yet
  }
}

function slugifyLabel(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function uniqueFigLabel(docText, slugBase) {
  const used = new Set(extractXrefs(docText).map((x) => x.id.toLowerCase()));
  const base = slugifyLabel(slugBase) || "figure";
  let candidate = `fig-${base}`;
  let n = 2;
  while (used.has(candidate)) {
    candidate = `fig-${base}-${n}`;
    n++;
  }
  return candidate;
}

async function uploadImageFile(file, tab) {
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
  return uploaded;
}

// The Markdown image span on the selection's line, if the selection touches
// one. Used so Insert ▸ Image / paste / drop while on an existing image
// (e.g. a stock-layout placeholder shown as raw Markdown once clicked)
// replaces that image instead of inserting a second one at the cursor.
function markdownImageSpanAt(doc, from, to) {
  if (!doc || from < 0 || from > doc.length) return null;
  const line = doc.lineAt(Math.max(0, Math.min(from, doc.length)));
  // [^)]+ (not [^)\s]+): destinations with spaces from older unsanitized
  // slide uploads must still be recognized as replaceable image spans.
  const re = /!\[([^\]]*)\]\(\s*(<[^>]*>|[^)]+?)\s*\)(\{[^}]*\})?/g;
  for (const m of line.text.matchAll(re)) {
    const spanFrom = line.from + m.index;
    const spanTo = spanFrom + m[0].length;
    if (from <= spanTo && to >= spanFrom) {
      return {
        from: spanFrom,
        to: spanTo,
        alt: m[1] || "",
        src: unwrapMarkdownDest(m[2] || ""),
        attrs: m[3] ? m[3].replace(/^\{|\}$/g, "").trim() : ""
      };
    }
  }
  return null;
}

// kind: 'image' = plain inline image (no caption numbering, used for paste/drop);
//       'figure' = numbered Quarto figure with caption + {#fig-…} label.
async function uploadAndInsertImage(file, kind = "image") {
  const tab = activeTab();
  if (!view || !file || !tab) return;
  const isFigure = kind === "figure";
  const selAtStart = view.state.selection.main;
  const insertPos = { from: selAtStart.from, to: selAtStart.to };
  // Captured synchronously: a cursor on an image means "replace that image".
  const replaceTarget = isFigure ? null : markdownImageSpanAt(view.state.doc, selAtStart.from, selAtStart.to);
  statusEl.textContent = isFigure ? "Uploading figure..." : "Uploading image...";

  try {
    const uploaded = await uploadImageFile(file, tab);

    const baseName = file.name.replace(/\.[^.]+$/, "");
    let snippet;
    let replaceFrom = insertPos.from;
    let replaceTo = insertPos.to;

    if (isFigure) {
      const captionSuggestion = baseName.replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
      const docText = getTabText(tab);
      const fig = await appFigureInsertDialog({
        mode: "static",
        existingIds: extractXrefs(docText).map((x) => x.id),
        initialCaption: captionSuggestion,
        initialLabel: uniqueFigLabel(docText, captionSuggestion || baseName)
      });
      if (!fig) {
        if (tab.id === activeTabId) statusEl.textContent = "Ready";
        return;
      }
      const caption = fig.caption.replace(/[\]\n]/g, "").trim();
      const widthAttr = fig.width ? ` width="${fig.width}"` : "";
      snippet = `\n![${caption}](${uploaded.path}){#${fig.label}${widthAttr}}\n`;
    } else if (replaceTarget) {
      // Replace in place: keep a real alt/caption and the attribute block;
      // only placeholder alt text is re-prompted for.
      let altText = replaceTarget.alt;
      if (isPlaceholderImage(replaceTarget.alt, replaceTarget.src)) {
        const alt = await appPrompt({
          title: "Replace Image",
          message: "Alt text (leave empty for a decorative image):",
          defaultValue: "",
          placeholder: file.name,
          confirmLabel: "Replace"
        });
        if (alt === null) {
          if (tab.id === activeTabId) statusEl.textContent = "Ready";
          return;
        }
        altText = String(alt || "").replace(/[\]\n]/g, "").trim();
      }
      const attrSuffix = replaceTarget.attrs ? `{${replaceTarget.attrs}}` : "";
      snippet = `![${altText}](${uploaded.path})${attrSuffix}`;
      replaceFrom = replaceTarget.from;
      replaceTo = replaceTarget.to;
    } else {
      const alt = await appPrompt({
        title: "Insert Image",
        message: "Alt text (leave empty for a decorative image):",
        defaultValue: "",
        placeholder: file.name,
        confirmLabel: "Insert"
      });
      if (alt === null) {
        if (tab.id === activeTabId) statusEl.textContent = "Ready";
        return;
      }
      const altText = String(alt || "").replace(/[\]\n]/g, "").trim();
      snippet = `![${altText}](${uploaded.path})`;
    }

    dispatchToTab(tab, {
      changes: { from: replaceFrom, to: replaceTo, insert: snippet },
      selection: { anchor: replaceFrom + snippet.length },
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

// "Replace image…" button / file-drop on an ImageBlockWidget card
// (rich-widgets.js dispatches qps:replace-image with the widget's span).
let editorImageReplaceInput = null;
let pendingEditorImageReplace = null;

async function replaceEditorImage(file, target) {
  const tab = activeTab();
  if (!view || !file || !tab || !target) return;
  // Re-derive the span from the current doc so a stale widget position can
  // never splice into the wrong text.
  const span = markdownImageSpanAt(view.state.doc, target.pos, target.pos)
    || (typeof target.from === "number" && typeof target.to === "number" && target.to > target.from
      ? { from: target.from, to: target.to, alt: target.alt || "", src: target.src || "", attrs: target.attrs || "" }
      : null);
  if (!span) return;
  // The widget's own alt/src win for placeholder detection (they were read
  // from the same source line); fall back to the re-derived span.
  const alt = target.alt !== undefined ? target.alt : span.alt;
  const src = target.src || span.src;
  let altText = alt ?? span.alt;
  if (isPlaceholderImage(altText, src)) {
    const prompted = await appPrompt({
      title: "Replace Image",
      message: "Alt text (leave empty for a decorative image):",
      defaultValue: "",
      placeholder: file.name,
      confirmLabel: "Replace"
    });
    if (prompted === null) return;
    altText = String(prompted || "").replace(/[\]\n]/g, "").trim();
  }
  statusEl.textContent = "Uploading image...";
  try {
    const uploaded = await uploadImageFile(file, tab);
    const attrSuffix = span.attrs ? `{${span.attrs}}` : (target.attrs ? `{${target.attrs}}` : "");
    const snippet = `![${altText}](${uploaded.path})${attrSuffix}`;
    dispatchToTab(tab, {
      changes: { from: span.from, to: span.to, insert: snippet },
      selection: { anchor: span.from + snippet.length },
      scrollIntoView: true
    });
    view.focus();
    statusEl.textContent = "Unsaved changes";
    renderTabs();
  } catch (err) {
    statusEl.textContent = `Upload error: ${err.message}`;
  }
}

window.addEventListener("qps:replace-image", (e) => {
  const detail = e.detail || {};
  if (detail.file) {
    replaceEditorImage(detail.file, detail);
    return;
  }
  pendingEditorImageReplace = detail;
  if (!editorImageReplaceInput) {
    editorImageReplaceInput = document.createElement("input");
    editorImageReplaceInput.type = "file";
    editorImageReplaceInput.accept = "image/*";
    editorImageReplaceInput.style.display = "none";
    editorImageReplaceInput.addEventListener("change", () => {
      const file = editorImageReplaceInput.files?.[0];
      const target = pendingEditorImageReplace;
      pendingEditorImageReplace = null;
      editorImageReplaceInput.value = "";
      if (file && target) replaceEditorImage(file, target);
    });
    document.body.appendChild(editorImageReplaceInput);
  }
  editorImageReplaceInput.click();
});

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

async function probeZoteroAvailable() {
  try {
    const res = await fetch(`${API_BASE}/zotero/search?q=aa`, { cache: "no-store" });
    if (!res.ok) return false;
    const data = await res.json();
    return data.available !== false;
  } catch {
    return false;
  }
}

// Citation picker over the local .bib (same entries the @ autocomplete uses).
// The dialog's "Add from Zotero…" button switches to the Zotero CAYW picker.
async function insertCitationFromBib() {
  const tab = activeTab();
  if (!view || !tab) return;
  const selAtStart = view.state.selection.main;
  const insertPos = { from: selAtStart.from, to: selAtStart.to };
  await refreshBibEntries(tab.id);
  const entries = tab.bibEntries || bibEntries || [];
  const docText = getTabText(tab);
  const citedKeys = [...docText.matchAll(/@([a-zA-Z0-9_:-]+)/g)].map((m) => m[1]);

  const choice = await appCitationPicker({
    entries,
    citedKeys,
    zoteroProbe: probeZoteroAvailable()
  });
  if (!choice) return;
  if (choice.action === "zotero") {
    await insertZoteroCayw();
    return;
  }

  const key = choice.key;
  const locator = String(choice.locator || "").replace(/[\[\]\n]/g, "").replace(/^[, ]+/, "").trim();
  const locatorSuffix = locator ? `, ${locator}` : "";
  const charBefore = insertPos.from > 0 ? docText[insertPos.from - 1] : "";
  const insideBrackets = charBefore === "[" || charBefore === ";";

  let insertText;
  if (insideBrackets) {
    insertText = choice.form === "suppressed" ? `-@${key}${locatorSuffix}` : `@${key}${locatorSuffix}`;
  } else if (choice.form === "narrative") {
    insertText = `@${key}`;
  } else if (choice.form === "suppressed") {
    insertText = `[-@${key}${locatorSuffix}]`;
  } else {
    insertText = `[@${key}${locatorSuffix}]`;
  }

  dispatchToTab(tab, {
    changes: { from: insertPos.from, to: insertPos.to, insert: insertText },
    selection: { anchor: insertPos.from + insertText.length },
    scrollIntoView: true
  });
  if (tab.id === activeTabId) {
    view.focus();
    statusEl.textContent = "Unsaved changes";
  }
  renderTabs();
}

async function insertCrossRefFromPicker() {
  const tab = activeTab();
  if (!view || !tab) return;
  const selAtStart = view.state.selection.main;
  const insertPos = { from: selAtStart.from, to: selAtStart.to };
  const docText = getTabText(tab);

  const choice = await appCrossRefPicker({ xrefs: extractXrefs(docText) });
  if (!choice) return;

  const insertText = `${choice.suppress ? "-" : ""}@${choice.id}`;
  dispatchToTab(tab, {
    changes: { from: insertPos.from, to: insertPos.to, insert: insertText },
    selection: { anchor: insertPos.from + insertText.length },
    scrollIntoView: true
  });
  if (tab.id === activeTabId) {
    view.focus();
    statusEl.textContent = "Unsaved changes";
  }
  renderTabs();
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

async function openTableEditorForEditor(targetPos = null, { requireExisting = false } = {}) {
  const tab = activeTab();
  if (!view || !tab) return;
  const docText = getTabText(tab);
  const lookupPos = typeof targetPos === "number" ? targetPos : view.state.selection.main.head;
  const existing = findTableBlockAtPos(docText, lookupPos);
  const selAtOpen = view.state.selection.main;

  if (!existing && requireExisting) {
    statusEl.textContent = "Could not find that table — edit its source instead";
    return;
  }
  if (existing && !parsePipeTable(existing.blockText)) {
    await appAlert({
      title: "Complex Table",
      message: "This table couldn't be parsed by the visual editor (e.g. its separator row doesn't match the header, or it has trailing content). Edit the table source directly instead."
    });
    return;
  }

  const opened = openTableEditorModal({
    initialBlock: existing ? existing.blockText : "",
    saveLabel: existing ? "Update Table" : "Insert Table",
    async onSave(markdown) {
      if (existing) {
        dispatchToTab(tab, {
          changes: { from: existing.from, to: existing.to, insert: markdown },
          selection: { anchor: existing.from + markdown.length },
          scrollIntoView: true
        });
      } else {
        const { from, to } = selAtOpen;
        const prefix = from > 0 && docText.slice(from - 1, from) !== "\n" ? "\n\n" : "\n";
        const text = `${prefix}${markdown}\n`;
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
  if (!opened) {
    statusEl.textContent = "Could not open that table in the visual editor — edit its source instead";
  }
}

window.addEventListener("qps:edit-table", (e) => {
  openTableEditorForEditor(e.detail?.pos, { requireExisting: true });
});

mountFormattingToolbar({
  container: document.getElementById("floating-toolbar"),
  getView: () => view,
  previewFrame,
  onUploadImage: uploadAndInsertImage,
  onInsertCitation: insertCitationFromBib,
  onInsertCrossRef: insertCrossRefFromPicker,
  onOpenDiagram: () => openDiagramDesignerForEditor(),
  onInsertTable: () => openTableEditorForEditor(),
  onSlideFormat: (cmd, value) => slideEditor?.applyFormatCommand(cmd, value),
  onSlideInsert: (kind) => slideEditor?.insertSlideBlock(kind),
  onSlideAction: (action) => slideEditor?.openSlideAction(action)
});

const slideSlot = document.getElementById("float-slide-slot");
if (slideSlot && !document.getElementById("btn-present-slides")) {
  const presentBtn = document.createElement("button");
  presentBtn.type = "button";
  presentBtn.id = "btn-present-slides";
  presentBtn.className = "slide-only-tool float-present-btn";
  presentBtn.textContent = "Present";
  presentBtn.title = "Open Reveal.js deck in full-screen presentation tab";
  presentBtn.addEventListener("mousedown", (e) => e.preventDefault());
  presentBtn.addEventListener("click", () => slideEditor?.presentFullScreen());
  slideSlot.appendChild(presentBtn);
}

const welcomeScreen = document.getElementById("welcome-screen");
const stoppedOverlay = document.getElementById("stopped-overlay");
const fileMenuBtn = document.getElementById("btn-file-menu");
const fileMenu = document.getElementById("file-menu");
const viewMenuBtn = document.getElementById("btn-view-menu");
const viewMenu = document.getElementById("view-menu");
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
    setDocTitle(folderLabel(workspaceDir), workspaceDir);
    statusEl.textContent = "No file open";
  } else {
    welcomeScreen.classList.remove("hidden");
    setDocTitle("Quarto Paper Studio", "");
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
  try {
    if (typeof isGitPanelOpen === "function" && isGitPanelOpen() && typeof refreshGitHistoryModal === "function") {
      refreshGitHistoryModal();
    }
  } catch {}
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
    // Cheap banner-only update while editing; the diff itself refreshes
    // on save/activate/open, not per keystroke.
    if (typeof updateGitUnsavedBanner === "function") updateGitUnsavedBanner(tab);
  }
  renderTabs();
}

function deactivateActiveTab() {
  const tab = activeTab();
  if (!tab || !view) return;
  tab.state = view.state;
  tab.savedContent = savedContent;
  tab.bibEntries = bibEntries;
  tab.renderedFigures = renderedFigures;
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
  renderedFigures = target.renderedFigures || { figures: {}, stamp: 0 };
  previewState = { ...defaultPreviewState(), ...(target.previewState || {}) };
  loadedPreviewUrl = target.loadedPreviewUrl || null;

  document.body.classList.remove("no-doc", "workspace-retained");
  welcomeScreen.classList.add("hidden");
  const emptyScreen = document.getElementById("workspace-empty-screen");
  if (emptyScreen) emptyScreen.classList.add("hidden");

  // Refresh git status dot for the newly active document
  refreshGitStatusDot();
  startGitStatusDotTimer();

  setDocTitle((target.path || "").split("/").pop() || "Quarto Paper Studio", target.path || "");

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
  refreshRenderedFigures(target.id);
  syncServerActiveTab(target);
  if (typeof preloadExistingPreviewInBackground === "function") {
    preloadExistingPreviewInBackground(seq);
  }
  // The Git popover follows the active document: refresh it in place.
  try {
    if (typeof isGitPanelOpen === "function" && isGitPanelOpen() && typeof refreshGitHistoryModal === "function") {
      refreshGitHistoryModal();
    }
  } catch {}
  return target;
}

function reloadTabContent(tab, content) {
  if (!tab) return;
  tab.savedContent = content || "";
  tab.renderedFigures = { figures: {}, stamp: 0 };
  if (tab.id === activeTabId) renderedFigures = tab.renderedFigures;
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
  stopGitStatusDotTimer();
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
    renderedFigures: { figures: {}, stamp: 0 },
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
  if (typeof window.__qpsSyncFloatingToolbar === "function") window.__qpsSyncFloatingToolbar();
}

async function closeTabById(tabId) {
  closeAllMenus();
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
  closeAllMenus();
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
  closeAllMenus();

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

    if (welcomeTemplateSelect) welcomeTemplateSelect.innerHTML = "";

    for (const item of cachedTemplateItems) {
      const tpl = item.file;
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

function closeAllMenus() {
  if (fileMenu) fileMenu.classList.add("hidden");
  if (viewMenu) viewMenu.classList.add("hidden");
  const rMenu = document.getElementById("render-menu");
  if (rMenu) rMenu.classList.add("hidden");
}

function toggleMenu(btn, menu, onOpen) {
  btn?.addEventListener("click", (e) => {
    e.stopPropagation();
    if (!menu) return;
    const isHidden = menu.classList.contains("hidden");
    closeAllMenus();
    if (isHidden) {
      if (onOpen) onOpen();
      menu.classList.remove("hidden");
    }
  });
}

toggleMenu(fileMenuBtn, fileMenu, () => {
  const closeDocBtn = document.getElementById("btn-close-doc");
  const closeWorkspaceBtn = document.getElementById("btn-close-workspace");
  if (closeDocBtn) closeDocBtn.disabled = !hasOpenDoc;
  if (closeDocBtn) closeDocBtn.title = hasOpenDoc ? "" : "No document is open";
  if (closeWorkspaceBtn) closeWorkspaceBtn.disabled = !hasWorkspace() || hasOpenDoc;
  if (closeWorkspaceBtn) closeWorkspaceBtn.title = hasOpenDoc
    ? "Close the current document first"
    : !hasWorkspace() ? "No workspace folder is open" : "";
});
toggleMenu(viewMenuBtn, viewMenu);

document.addEventListener("click", closeAllMenus);

document.getElementById("btn-close-doc")?.addEventListener("click", closeActiveTab);
document.getElementById("btn-new-tab")?.addEventListener("click", () => {
  if (!workspaceDir) {
    handleFileAction("/file/open");
    return;
  }
  const filesSidebar = document.getElementById("outline-sidebar");
  const filesVisible = !!filesSidebar && !filesSidebar.classList.contains("hidden");
  if (filesVisible && typeof window.__qpsCreateNewWorkspaceFile === "function") {
    // The Files list is already open (the usual case when clicking "+"
    // next to a tab): go straight to creating a new workspace document
    // instead of re-opening an already-open sidebar, which looks dead.
    window.__qpsCreateNewWorkspaceFile();
  } else if (typeof window.__qpsOpenFilesSidebar === "function") {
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
      if ((update.selectionSet || update.docChanged) && typeof window.__qpsSyncFloatingToolbar === "function") {
        requestAnimationFrame(() => window.__qpsSyncFloatingToolbar());
      }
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
    const labelSpan = fullscreenBtn.querySelector(".menu-label") || fullscreenBtn;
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
    insertCitationFromBib();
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
const quitBtn = document.getElementById("btn-quit");

// Right sidebar metadata panel state
let rightMetaTabId = null;

metaBtn.addEventListener("click", () => {
  const tab = activeTab();
  if (!view || !tab) return;
  const rightSidebarEl = document.getElementById("right-sidebar");
  const rightVisible = rightSidebarEl && !rightSidebarEl.classList.contains("hidden");
  const isMetaActive = document.getElementById("tab-right-metadata")?.classList.contains("active");
  if (rightVisible && isMetaActive) {
    if (typeof window.__qpsCloseRightSidebar === "function") window.__qpsCloseRightSidebar();
    else {
      rightSidebarEl.classList.add("hidden");
      metaBtn.classList.remove("is-active");
    }
    return;
  }
  rightMetaTabId = tab.id;
  if (typeof window.__qpsOpenRightSidebarToTab === "function") {
    window.__qpsOpenRightSidebarToTab("metadata");
  } else {
    rightSidebarEl?.classList.remove("hidden");
  }
  const parts = splitFrontmatter(getTabText(tab));
  if (typeof window.__qpsPopulateRightMetaForm === "function") {
    window.__qpsPopulateRightMetaForm(parseYamlFields(parts.frontmatter));
  }
});

// Single Metadata entry point: the in-page YAML disclosure calls this.
window.__qpsOpenMetadata = () => metaBtn.click();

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

// Quit: ends the whole app process (editor API + preview gateway are one
// Node process; the gateway also serves this UI, so there is no separate
// "preview server" to stop). Always confirms, spelling out the consequence.
quitBtn?.addEventListener("click", async () => {
  closeAllMenus();
  const dirtyCount = tabs.filter((t) => isTabDirty(t)).length;
  const message = dirtyCount > 0
    ? `Quit Quarto Paper Studio? This stops the editor and preview server and exits the app — you will lose unsaved edits in ${dirtyCount} document${dirtyCount === 1 ? "" : "s"}. Close the browser tab afterwards.`
    : "Quit Quarto Paper Studio? This stops the editor and preview server and exits the app. Close the browser tab afterwards.";
  if (!(await appConfirm({ title: "Quit Quarto Paper Studio", message, confirmLabel: "Quit", danger: true }))) return;
  await fetch(`${API_BASE}/shutdown`, { method: "POST" }).catch(() => {});
  statusEl.textContent = "Quitting…";
  // The Git popover sits above the stopped overlay, so close it
  // explicitly or it remains visible and interactive.
  closeGitPanel();
  stoppedOverlay.classList.remove("hidden");
});

// Download a .qmd backup of the current buffer (formerly in the raw-source
// recovery modal; raw editing itself now lives in Source mode).
document.getElementById("btn-download-backup")?.addEventListener("click", () => {
  closeAllMenus();
  const tab = activeTab();
  if (!tab) return;
  const base = (tab.path || "document.qmd").split("/").pop().replace(/\.qmd$/i, "") || "document";
  const blob = new Blob([getTabText(tab)], { type: "text/markdown;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `${base}-backup.qmd`;
  a.click();
  URL.revokeObjectURL(a.href);
  statusEl.textContent = `Downloaded ${base}-backup.qmd`;
});

const appearanceModal = createAppearanceModal();
document.getElementById("btn-appearance").addEventListener("click", () => {
  appearanceModal.open();
});

init();


const gitModal = document.getElementById("git-history-modal");
const gitCloseBtn = document.getElementById("btn-close-git-history");
const gitStatusEl = document.getElementById("git-repo-status");
const gitInitPanel = document.getElementById("git-init-panel");
const gitInitBtn = document.getElementById("btn-git-init");
const gitCommitPanel = document.getElementById("git-commit-panel");
const gitCommitNote = document.getElementById("git-commit-note");
const gitCommitBtn = document.getElementById("btn-git-commit");
const gitMilestoneBtn = document.getElementById("btn-git-milestone");
const gitCommitList = document.getElementById("git-commit-list");
const gitTargetLabelEl = document.getElementById("git-target-label");
const gitDepsSectionEl = document.getElementById("git-deps-section");
const gitDepsListEl = document.getElementById("git-deps-list");
const gitDepsMissingEl = document.getElementById("git-deps-missing");
const gitIncludeDepsEl = document.getElementById("git-include-deps");
const gitViewTabsEl = document.getElementById("git-view-tabs");
const gitPanelChangesEl = document.getElementById("git-panel-changes");
const gitPanelHistoryEl = document.getElementById("git-panel-history");
const gitViewChangesBtn = document.getElementById("btn-git-view-changes");
const gitViewHistoryBtn = document.getElementById("btn-git-view-history");
const gitChangesCountEl = document.getElementById("git-changes-count");
const gitHistoryCountEl = document.getElementById("git-history-count");
const gitEmptyStateEl = document.getElementById("git-empty-state");
const gitStatusWindowEl = document.getElementById("git-status-window");
const gitOverviewDocDotEl = document.getElementById("git-overview-doc-dot");
const gitOverviewDocTextEl = document.getElementById("git-overview-doc-text");
const gitStatusOverviewEl = document.getElementById("git-status-overview");
const gitScopeWarningEl = document.getElementById("git-scope-warning");

// The popover always describes the ACTIVE document tab (it refreshes on
// tab switch while open). Per-document UI state is keyed by tab path, and
// sequence counters drop stale async responses after a switch.
let gitDiffRefreshSeq = 0;
let gitHistoryRefreshSeq = 0;
let gitDepsRefreshSeq = 0;
let lastGitRefreshTabPath = null;
let gitOpInFlight = false;
let gitIdentityOk = true;
// True when the active doc is a sub-project whose rendered output goes
// outside its folder (server-side guardrail): milestone commits and
// .gitignore sync are disabled; use RStudio/Git for complete commits.
let gitMilestoneGuarded = false;
// Main popover view: "changes" (diff + deps) or "history" (revisions).
// Session-only; defaults to Changes where the commit flow starts.
let gitPanelView = "changes";
// Last changed-file list from /git/diff, driving the status window.
// null = unknown/no repository (window hidden); [] = clean repo.
let gitLastChangedFiles = null;
const selectedGitDiffFileByPath = new Map();
const gitHistoryScopeByPath = new Map();

function isGitPanelOpen() {
  const panel = document.getElementById("git-history-modal");
  if (!panel) return false;
  return !panel.classList.contains("hidden");
}

// The popover's position/size/display are owned entirely by CSS
// (.git-popover in style.css); JS only toggles the .hidden class.
function openGitPanel() {
  gitModal?.classList.remove("hidden");
}

function closeGitPanel() {
  gitModal?.classList.add("hidden");
}

function setGitTabCount(el, count) {
  if (!el) return;
  el.textContent = count > 0 ? String(count) : "";
  el.classList.toggle("hidden", !(count > 0));
}

// The Changes badge counts uncommitted files across the whole project
// (matching the pill list), but its tooltip spells out how many of
// them are in the active document, and it is only accent-highlighted
// when the active document itself is dirty — otherwise the count
// refers to files Commit This Document would not touch (Commit
// Project Folder would), which should not read as urgent.
// Pass null when there is no repository/document (status window
// hidden); an empty array means a clean repository.
function setGitChangesBadge(files) {
  if (!Array.isArray(files)) {
    gitLastChangedFiles = null;
    setGitTabCount(gitChangesCountEl, 0);
    gitChangesCountEl?.classList.remove("is-doc-dirty");
    if (gitViewChangesBtn) gitViewChangesBtn.title = "Changes";
    if (gitChangesCountEl) gitChangesCountEl.title = "";
    renderGitStatusOverview();
    return;
  }
  const list = files;
  gitLastChangedFiles = list;
  const docCount = list.filter((f) => f.isCurrent).length;
  setGitTabCount(gitChangesCountEl, list.length);
  gitChangesCountEl?.classList.toggle("is-doc-dirty", docCount > 0);
  const title = !list.length
    ? "No uncommitted project files"
    : `${list.length} uncommitted project file${list.length === 1 ? "" : "s"} — ${
        docCount > 0 ? `${docCount} in this document` : "none in this document"
      }`;
  if (gitViewChangesBtn) gitViewChangesBtn.title = title;
  if (gitChangesCountEl) gitChangesCountEl.title = title;
  renderGitStatusOverview();
}

// Colour-dot category for a changed file, mirroring the server's
// formatPorcelainLabel precedence (server/api.mjs). The dot is a
// supplement to the text code badge, never the only signal.
function gitFileStatusKind(f) {
  const code = String(f?.code || "");
  if (code === "??") return "untracked";
  if (code.includes("A")) return "added";
  if (code.includes("D")) return "deleted";
  if (code.includes("R")) return "renamed";
  if (code.includes("M")) return "modified";
  return "changed";
}

// Brief status overview in the window under the header: document
// state (clean/modified, from the active file's isCurrent flag) plus
// project segments for the *other* files, so segments never
// double-count. The unsaved-edits segment is toggled separately by
// syncGitUnsavedOverview() as the editor dirty state changes.
function renderGitStatusOverview() {
  if (!gitStatusWindowEl) return;
  if (!Array.isArray(gitLastChangedFiles)) {
    gitStatusWindowEl.classList.add("hidden");
    return;
  }
  gitStatusWindowEl.classList.remove("hidden");
  const files = gitLastChangedFiles;
  const docDirty = files.some((f) => f.isCurrent);
  if (gitOverviewDocDotEl) {
    gitOverviewDocDotEl.className =
      "git-status-dot git-overview-dot " + (docDirty ? "is-dirty" : "is-clean");
  }
  if (gitOverviewDocTextEl) {
    gitOverviewDocTextEl.textContent = docDirty ? "Document modified" : "Document clean";
  }
  if (gitStatusOverviewEl) {
    gitStatusOverviewEl.innerHTML = "";
    const others = files.filter((f) => !f.isCurrent);
    const untrackedCount = others.filter((f) => gitFileStatusKind(f) === "untracked").length;
    const otherCount = others.length - untrackedCount;
    const addSeg = (dotClass, text) => {
      const seg = document.createElement("span");
      seg.className = "git-overview-seg";
      const dot = document.createElement("span");
      dot.className = `git-status-dot git-overview-dot ${dotClass}`;
      dot.setAttribute("aria-hidden", "true");
      const txt = document.createElement("span");
      txt.textContent = text;
      seg.appendChild(dot);
      seg.appendChild(txt);
      gitStatusOverviewEl.appendChild(seg);
    };
    if (!others.length) {
      addSeg("is-clean", "No other project changes");
    } else {
      if (untrackedCount > 0) {
        addSeg("is-untracked", `${untrackedCount} untracked file${untrackedCount === 1 ? "" : "s"}`);
      }
      if (otherCount > 0) {
        addSeg("is-dirty", `${otherCount} other project change${otherCount === 1 ? "" : "s"}`);
      }
    }
  }
  syncGitUnsavedOverview();
}

// Live unsaved-edits segment. Uses getElementById (not the consts
// above) because handleEditorDocChange can fire during init, before
// those consts are initialised.
function syncGitUnsavedOverview(tabArg) {
  const seg = document.getElementById("git-overview-unsaved");
  if (!seg) return;
  const tab = tabArg || activeTab();
  seg.classList.toggle("hidden", !(tab && isTabDirty(tab)));
}

function setGitPanelView(view) {
  gitPanelView = view === "history" ? "history" : "changes";
  const isHistory = gitPanelView === "history";
  gitPanelChangesEl?.classList.toggle("hidden", isHistory);
  gitPanelHistoryEl?.classList.toggle("hidden", !isHistory);
  gitViewChangesBtn?.classList.toggle("active", !isHistory);
  gitViewHistoryBtn?.classList.toggle("active", isHistory);
  gitViewChangesBtn?.setAttribute("aria-selected", String(!isHistory));
  gitViewHistoryBtn?.setAttribute("aria-selected", String(isHistory));
}

// Which body area the popover shows: "none" (no document), "init"
// (no repository yet), or "tabs" (Changes/History + pinned commit
// footer). The repo-status line and progress message stay pinned
// above this area in every mode.
function applyGitPanelMode(mode, emptyText = "") {
  const showTabs = mode === "tabs";
  gitViewTabsEl?.classList.toggle("hidden", !showTabs);
  gitCommitPanel?.classList.toggle("hidden", !showTabs);
  gitInitPanel?.classList.toggle("hidden", mode !== "init");
  if (gitEmptyStateEl) {
    gitEmptyStateEl.textContent = emptyText;
    gitEmptyStateEl.classList.toggle("hidden", !emptyText);
  }
  if (showTabs) {
    setGitPanelView(gitPanelView);
    renderGitStatusOverview();
  } else {
    gitPanelChangesEl?.classList.add("hidden");
    gitPanelHistoryEl?.classList.add("hidden");
    // No document/repository: the status window must not keep
    // showing the previous document's counts.
    gitLastChangedFiles = null;
    gitStatusWindowEl?.classList.add("hidden");
  }
}

function updateGitUnsavedBanner(tabArg) {
  const banner = document.getElementById("git-unsaved-banner");
  if (!banner) return;
  const tab = tabArg || activeTab();
  banner.classList.toggle("hidden", !(tab && isTabDirty(tab)));
  syncGitUnsavedOverview(tab);
}

function currentGitScope(tabPath) {
  return gitHistoryScopeByPath.get(tabPath) || "file";
}

function setCurrentGitScope(tabPath, scope) {
  if (tabPath) gitHistoryScopeByPath.set(tabPath, scope);
}

function syncGitButtons() {
  const disabled = gitOpInFlight || !gitIdentityOk;
  if (gitCommitBtn) gitCommitBtn.disabled = disabled;
  if (gitMilestoneBtn) gitMilestoneBtn.disabled = disabled || gitMilestoneGuarded;
  if (gitInitBtn) gitInitBtn.disabled = disabled;
  // Updating .gitignore needs no commit identity, only freedom from another
  // in-flight Git operation. Visibility is driven by the missing-rule count.
  const gitIgnoreBtn = document.getElementById("btn-git-gitignore");
  if (gitIgnoreBtn) gitIgnoreBtn.disabled = gitOpInFlight || gitMilestoneGuarded;
}

function applyGitScopeGuard(st) {
  gitMilestoneGuarded = st?.milestoneDisabled === true;
  if (gitScopeWarningEl) {
    const label = st?.scopeLabel || "";
    gitScopeWarningEl.textContent = gitMilestoneGuarded
      ? `${label} Project-folder commits and .gitignore sync are disabled for this document — use RStudio or Git itself.`
      : label;
    gitScopeWarningEl.classList.toggle("hidden", !label);
    gitScopeWarningEl.classList.toggle("is-warning", gitMilestoneGuarded);
  }
  if (gitMilestoneBtn) {
    gitMilestoneBtn.title = gitMilestoneGuarded
      ? "Disabled here: this document is in a subfolder whose rendered output goes elsewhere. Use RStudio or Git itself."
      : "Stage and commit all project files (including .bib, .css, and assets) together";
  }
  syncGitButtons();
}

// Lightweight git status dot on the Git button: none/gray = no repo,
// green = clean repo, amber = uncommitted changes.
let gitStatusDotTimer = null;
function stopGitStatusDotTimer() {
  if (gitStatusDotTimer) { clearInterval(gitStatusDotTimer); gitStatusDotTimer = null; }
}
async function refreshGitStatusDot() {
  const dot = document.getElementById("git-status-dot");
  if (!dot) return;
  const tab = activeTab();
  const tabPath = tab ? tab.path : null;
  if (!tabPath) {
    dot.className = "git-status-dot is-none";
    dot.title = "";
    stopGitStatusDotTimer();
    return;
  }
  try {
    const stRes = await fetch(`${API_BASE}/git/status?path=${encodeURIComponent(tabPath)}`, { cache: "no-store" });
    const st = await stRes.json();
    if (!st.isRepo) {
      dot.className = "git-status-dot is-none";
      dot.title = "No Git repository for this document";
      return;
    }
    // Document-scoped: the dot mirrors the active .qmd only (the Git panel
    // commits this document), ignoring sibling files in the project folder.
    const diffRes = await fetch(`${API_BASE}/git/diff?path=${encodeURIComponent(tabPath)}`, { cache: "no-store" });
    const diff = await diffRes.json();
    const changedFiles = Array.isArray(diff.changedFiles) ? diff.changedFiles : [];
    const hasChanges = changedFiles.some((f) => f.isCurrent);
    dot.className = "git-status-dot " + (hasChanges ? "is-dirty" : "is-clean");
    dot.title = hasChanges
      ? "This document has uncommitted changes"
      : "This document has no uncommitted changes";
  } catch {
    dot.className = "git-status-dot is-none";
    dot.title = "";
  }
}
function startGitStatusDotTimer() {
  stopGitStatusDotTimer();
  gitStatusDotTimer = setInterval(refreshGitStatusDot, 5000);
}

function setGitOperationInFlight(inFlight) {
  gitOpInFlight = inFlight;
  syncGitButtons();
}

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
  const changedFilesEl = document.getElementById("git-changed-files");
  const diffViewerEl = document.getElementById("git-diff-viewer");
  const targetLabelEl = document.getElementById("git-diff-target-label");
  if (!diffSection || !changedFilesEl || !diffViewerEl) return;

  const gitTab = activeTab();
  if (!gitTab) {
    diffSection.classList.add("hidden");
    setGitChangesBadge(null);
    return;
  }
  const tabPath = gitTab.path;
  const seq = ++gitDiffRefreshSeq;
  updateGitUnsavedBanner(gitTab);

  try {
    const fileParam = overrideFile || selectedGitDiffFileByPath.get(tabPath) || null;
    const params = new URLSearchParams();
    params.set("path", tabPath);
    if (fileParam) params.set("file", fileParam);
    const qs = `?${params.toString()}`;
    const res = await fetch(`${API_BASE}/git/diff${qs}`, { cache: "no-store" });
    const data = await res.json();
    if (seq !== gitDiffRefreshSeq || activeTab()?.path !== tabPath) return;
    updateGitUnsavedBanner(gitTab);
    if (!res.ok || !data.isRepo) {
      diffSection.classList.add("hidden");
      setGitChangesBadge(null);
      return;
    }

    diffSection.classList.remove("hidden");
    const selected = data.targetRelFile || data.activeRelFile || null;
    if (selected) selectedGitDiffFileByPath.set(tabPath, selected);
    else selectedGitDiffFileByPath.delete(tabPath);
    if (targetLabelEl) {
      targetLabelEl.textContent = selected || "";
    }

    changedFilesEl.innerHTML = "";
    const files = data.changedFiles || [];
    setGitChangesBadge(files);
    for (const f of files) {
      const pill = document.createElement("button");
      pill.type = "button";
      pill.className = "git-file-pill" + (f.relPath === selected ? " active" : "");
      pill.title = `${f.label}: ${f.relPath}`;

      const dot = document.createElement("span");
      dot.className = `git-status-dot git-file-dot is-${gitFileStatusKind(f)}`;
      dot.setAttribute("aria-hidden", "true");

      const badge = document.createElement("span");
      badge.className = "git-file-badge";
      badge.textContent = f.code;

      const name = document.createElement("span");
      name.textContent = f.projectRelPath || f.relPath;

      pill.appendChild(dot);
      pill.appendChild(badge);
      pill.appendChild(name);
      pill.addEventListener("click", () => {
        selectedGitDiffFileByPath.set(tabPath, f.relPath);
        refreshGitDiffPreview(f.relPath);
      });
      changedFilesEl.appendChild(pill);
    }

    renderDiffLines(diffViewerEl, data.diffText, selected);
  } catch (err) {
    if (seq !== gitDiffRefreshSeq) return;
    diffSection.classList.remove("hidden");
    diffViewerEl.textContent = `Could not load diff: ${err.message}`;
  }
}

async function refreshGitDependencies() {
  if (!gitDepsSectionEl) return;
  const gitTab = activeTab();
  if (!gitTab) {
    gitDepsSectionEl.classList.add("hidden");
    return;
  }
  const tabPath = gitTab.path;
  const seq = ++gitDepsRefreshSeq;
  try {
    const res = await fetch(`${API_BASE}/git/dependencies`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: tabPath, content: getTabText(gitTab) })
    });
    const data = await res.json().catch(() => ({}));
    if (seq !== gitDepsRefreshSeq || activeTab()?.path !== tabPath) return;
    if (!res.ok || !data.isRepo) {
      gitDepsSectionEl.classList.add("hidden");
      return;
    }
    const deps = data.dependencies || [];
    const missing = data.missing || [];
    const undetectable = data.undetectableDependenciesPossible === true;
    if (!deps.length && !missing.length && !undetectable) {
      gitDepsSectionEl.classList.add("hidden");
      return;
    }
    if (gitDepsListEl) {
      gitDepsListEl.innerHTML = "";
      for (const d of deps) {
        const li = document.createElement("li");
        li.textContent = `${d.label}: ${d.projectRelPath || d.relPath}`;
        gitDepsListEl.appendChild(li);
      }
      gitDepsListEl.classList.toggle("hidden", !deps.length);
    }
    if (gitDepsMissingEl) {
      gitDepsMissingEl.textContent = missing.length
        ? `Referenced but missing on disk: ${missing.map((m) => m.projectRelPath || m.relPath).join(", ")}`
        : "";
      gitDepsMissingEl.classList.toggle("hidden", !missing.length);
    }
    const gitDepsUndetectableEl = document.getElementById("git-deps-undetectable");
    if (gitDepsUndetectableEl) {
      gitDepsUndetectableEl.textContent = undetectable
        ? "Some files read by code chunks can't be detected automatically — this revision may be incomplete."
        : "";
      gitDepsUndetectableEl.classList.toggle("hidden", !undetectable);
    }
    const gitDepsNoteEl = document.getElementById("git-deps-note");
    if (gitDepsNoteEl) {
      gitDepsNoteEl.textContent = data.milestoneDisabled === true
        ? "Files read dynamically by R/Python code chunks can't be detected automatically; use RStudio or Git itself for a complete commit."
        : "Files read dynamically by R/Python code chunks can't be detected automatically; use Commit Project Folder for a full project snapshot.";
    }
    gitDepsSectionEl.classList.remove("hidden");
  } catch {
    if (seq === gitDepsRefreshSeq) gitDepsSectionEl.classList.add("hidden");
  }
}

function syncGitHistoryTabUI(scopeArg = null) {
  const tab = activeTab();
  const scope = scopeArg || (tab ? currentGitScope(tab.path) : "file");
  const tabFile = document.getElementById("btn-git-tab-file");
  const tabProject = document.getElementById("btn-git-tab-project");
  if (tabFile) {
    tabFile.classList.toggle("active", scope === "file");
  }
  if (tabProject) {
    tabProject.classList.toggle("active", scope === "project");
  }
}

async function restoreGitRevision(c, sourceTabId) {
  const curTab = findTab(sourceTabId);
  if (!curTab || !activeTab() || activeTab().id !== sourceTabId) {
    await refreshGitHistoryModal();
    return;
  }
  if (isTabDirty(curTab)) {
    const ok = await appConfirm({
      title: "Restore Revision",
      message: `"${curTab.path.split("/").pop()}" has unsaved changes. Restoring this revision will replace them. Continue?`,
      confirmLabel: "Restore",
      danger: true
    });
    if (!ok) return;
  }
  const rRes = await fetch(`${API_BASE}/git/restore`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ hash: c.hash, path: curTab.path })
  });
  const rData = await rRes.json().catch(() => ({}));
  if (!rRes.ok || !rData.ok) {
    await appAlert({ title: "Git Restore Failed", message: `Could not restore revision: ${rData.error || "Unknown error"}` });
    return;
  }
  replaceTabContent(curTab, rData.content);
  renderTabs();
  closeGitPanel();
}

async function refreshGitHistoryModal(skipDiffRefresh = false) {
  if (!gitStatusEl || !gitCommitList) return;
  const seq = ++gitHistoryRefreshSeq;
  const gitTab = activeTab();
  const tabPath = gitTab ? gitTab.path : null;
  const isStale = () => seq !== gitHistoryRefreshSeq || activeTab()?.path !== tabPath;

  if (tabPath !== lastGitRefreshTabPath) {
    lastGitRefreshTabPath = tabPath;
    const prog = document.getElementById("git-progress-status");
    if (prog) {
      prog.textContent = "";
      prog.classList.add("hidden");
    }
    if (gitIncludeDepsEl) gitIncludeDepsEl.checked = false;
    // Don't show the previous document's counts while this refresh runs.
    gitLastChangedFiles = null;
    renderGitStatusOverview();
  }

  if (gitTargetLabelEl) {
    gitTargetLabelEl.textContent = gitTab
      ? `${gitTab.path.split("/").pop()} — ${gitTab.projectDir || deriveWorkspaceDir(gitTab.path)}`
      : "No document open";
    gitTargetLabelEl.title = gitTargetLabelEl.textContent;
  }

  gitStatusEl.textContent = "Checking repository status...";
  gitCommitList.innerHTML = "";
  const diffSection = document.getElementById("git-diff-section");
  if (!gitTab) {
    gitStatusEl.textContent = "Open or create a .qmd document first.";
    applyGitScopeGuard(null);
    applyGitPanelMode("none", "Open or create a .qmd document first.");
    document.getElementById("btn-git-gitignore")?.classList.add("hidden");
    diffSection?.classList.add("hidden");
    gitDepsSectionEl?.classList.add("hidden");
    return;
  }
  try {
    const stRes = await fetch(`${API_BASE}/git/status?path=${encodeURIComponent(tabPath)}`, { cache: "no-store" });
    const st = await stRes.json();
    if (isStale()) return;
    const gitIgnoreBtn = document.getElementById("btn-git-gitignore");
    if (!st.hasDoc) {
      gitStatusEl.textContent = "Open or create a .qmd document first.";
      applyGitScopeGuard(null);
      applyGitPanelMode("none", "Open or create a .qmd document first.");
      gitIgnoreBtn?.classList.add("hidden");
      diffSection?.classList.add("hidden");
      gitDepsSectionEl?.classList.add("hidden");
      return;
    }
    if (!st.isRepo) {
      gitStatusEl.textContent = `No Git repository found in ${st.repoRoot || "the document folder"}.`;
      applyGitPanelMode("init", "Initialize a local repository above to start recording timestamped commits.");
      gitIgnoreBtn?.classList.add("hidden");
      diffSection?.classList.add("hidden");
      gitDepsSectionEl?.classList.add("hidden");
      gitIdentityOk = true;
      applyGitScopeGuard(null);
      return;
    }
    gitIdentityOk = st.hasIdentity !== false;
    applyGitScopeGuard(st);
    gitStatusEl.textContent = gitIdentityOk
      ? `Git repository detected: ${st.repoRoot}`
      : `Git repository detected: ${st.repoRoot} — Git identity (user.name/user.email) is not configured; commits are disabled.`;
    applyGitPanelMode("tabs");
    const gitignoreMissingCount = Number(st.gitignoreMissingCount || 0);
    if (gitIgnoreBtn) {
      gitIgnoreBtn.textContent = gitignoreMissingCount > 0
        ? `Update .gitignore (${gitignoreMissingCount} missing)`
        : "Update .gitignore";
      gitIgnoreBtn.classList.toggle("hidden", gitignoreMissingCount <= 0 || st.gitignoreSyncDisabled === true);
    }
    const scope = currentGitScope(tabPath);
    syncGitHistoryTabUI(scope);

    if (!skipDiffRefresh) {
      await refreshGitDiffPreview();
      if (isStale()) return;
    }
    await refreshGitDependencies();
    if (isStale()) return;

    const histRes = await fetch(`${API_BASE}/git/history?scope=${encodeURIComponent(scope)}&path=${encodeURIComponent(tabPath)}`, { cache: "no-store" });
    const hist = await histRes.json();
    if (isStale()) return;
    const commits = hist.commits || [];
    setGitTabCount(gitHistoryCountEl, commits.length);
    if (!commits.length) {
      gitCommitList.textContent = scope === "project"
        ? "No commits recorded yet in this project."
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

      const restoreBtn = document.createElement("button");
      restoreBtn.type = "button";
      restoreBtn.className = "qps-dialog-btn git-restore-btn";
      restoreBtn.textContent = "Restore";
      restoreBtn.addEventListener("click", () => restoreGitRevision(c, gitTab.id));

      if (scope === "file") {
        row.appendChild(restoreBtn);
      } else {
        const badge = document.createElement("span");
        badge.className = "git-scope-badge" + (c.isMilestone ? " is-milestone" : "");
        badge.textContent = c.isMilestone ? "Milestone" : "Project";
        const actions = document.createElement("div");
        actions.className = "git-commit-actions";
        actions.appendChild(badge);
        actions.appendChild(restoreBtn);
        row.appendChild(actions);
      }

      gitCommitList.appendChild(row);
    }
  } catch (err) {
    if (isStale()) return;
    gitStatusEl.textContent = `Error checking Git status: ${err.message}`;
  }
}

if (gitCloseBtn && gitModal) {
  gitCloseBtn.addEventListener("click", () => closeGitPanel());
}

if (gitInitBtn) {
  gitInitBtn.addEventListener("click", async () => {
    const gitTab = activeTab();
    if (!gitTab || gitOpInFlight) return;
    setGitOperationInFlight(true);
    try {
      const res = await fetch(`${API_BASE}/git/init`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: gitTab.path })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        await appAlert({ title: "Git Init Failed", message: `Could not initialize Git repository: ${data.error || "Unknown error"}` });
        return;
      }
      await refreshGitHistoryModal();
    } finally {
      setGitOperationInFlight(false);
    }
  });
}

const gitIgnoreBtnEl = document.getElementById("btn-git-gitignore");
if (gitIgnoreBtnEl) {
  gitIgnoreBtnEl.addEventListener("click", async () => {
    const gitTab = activeTab();
    if (!gitTab || gitOpInFlight) return;
    setGitOperationInFlight(true);
    try {
      const res = await fetch(`${API_BASE}/git/gitignore`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: gitTab.path })
      });
      const data = await res.json().catch(() => ({}));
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
    } finally {
      setGitOperationInFlight(false);
    }
  });
}

async function runGitCommit(scope) {
  const gitTab = activeTab();
  if (!gitTab || gitOpInFlight) return;
  setGitOperationInFlight(true);
  try {
    if (scope === "project") {
      // A milestone must capture every open tab in this project, not
      // just the active buffer's on-disk state.
      const projectDir = gitTab.projectDir || deriveWorkspaceDir(gitTab.path);
      const dirtyProjectTabs = tabs.filter(
        (t) => isTabDirty(t) && (t.projectDir || deriveWorkspaceDir(t.path)) === projectDir
      );
      for (const dirtyTab of dirtyProjectTabs) {
        const ok = await saveTabById(dirtyTab.id, { skipAutoRender: true });
        if (!ok) {
          await appAlert({ title: "Git Commit Failed", message: `Could not save "${dirtyTab.path.split("/").pop()}" before committing the project folder. Nothing was committed.` });
          return;
        }
      }
    } else if (isTabDirty(gitTab)) {
      const ok = await saveTabById(gitTab.id, { skipAutoRender: true });
      if (!ok) {
        await appAlert({ title: "Git Commit Failed", message: "Could not save the document before committing. Nothing was committed." });
        return;
      }
    }
    const message = gitCommitNote ? gitCommitNote.value : "";
    const includeDependencies = scope === "file" && Boolean(gitIncludeDepsEl?.checked);
    const res = await fetch(`${API_BASE}/git/commit`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message, scope, includeDependencies, path: gitTab.path })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      await appAlert({ title: "Git Commit Failed", message: `Could not commit ${scope}: ${data.error || "Unknown error"}` });
      return;
    }
    const prog = document.getElementById("git-progress-status");
    if (prog) {
      if (data.noChanges) {
        prog.textContent = scope === "project" ? "No uncommitted project changes to commit." : "No uncommitted changes in this document.";
      } else if (scope === "project") {
        prog.textContent = `Committed project folder (${data.commit}, ${data.fileCount ?? "?"} files).`;
      } else {
        const depCount = (data.includedDependencies || []).length;
        prog.textContent = `Committed this document (${data.commit}, ${data.fileCount ?? "?"} files${depCount ? ` incl. ${depCount} dependencies` : ""}).`;
      }
      prog.classList.remove("hidden");
    }
    if (!data.noChanges && gitCommitNote) gitCommitNote.value = "";
    setCurrentGitScope(gitTab.path, scope === "project" ? "project" : "file");
    // Show the new revision in the History tab so the commit is visible.
    if (!data.noChanges) setGitPanelView("history");
    await refreshGitHistoryModal();
  } finally {
    setGitOperationInFlight(false);
  }
}

if (gitViewChangesBtn) {
  gitViewChangesBtn.addEventListener("click", () => setGitPanelView("changes"));
}
if (gitViewHistoryBtn) {
  gitViewHistoryBtn.addEventListener("click", () => setGitPanelView("history"));
}

const gitTabFileBtn = document.getElementById("btn-git-tab-file");
const gitTabProjectBtn = document.getElementById("btn-git-tab-project");
if (gitTabFileBtn) {
  gitTabFileBtn.addEventListener("click", () => {
    const tab = activeTab();
    if (!tab || currentGitScope(tab.path) === "file") return;
    setCurrentGitScope(tab.path, "file");
    refreshGitHistoryModal(true);
  });
}
if (gitTabProjectBtn) {
  gitTabProjectBtn.addEventListener("click", () => {
    const tab = activeTab();
    if (!tab || currentGitScope(tab.path) === "project") return;
    setCurrentGitScope(tab.path, "project");
    refreshGitHistoryModal(true);
  });
}

if (gitCommitBtn) {
  gitCommitBtn.addEventListener("click", () => runGitCommit("file"));
}

if (gitMilestoneBtn) {
  gitMilestoneBtn.addEventListener("click", () => runGitCommit("project"));
}

document.addEventListener("click", (e) => {
  // Note: #btn-outline is now handled directly in the sidebar IIFE
  // (opens right sidebar Outline tab). This capture handler only
  // ensures dropdown menus close on outside clicks.
  closeAllMenus();
}, true);

// Capture-phase delegated handler for the Git popover
document.addEventListener("click", (e) => {
  const toggleBtn = e.target && e.target.closest ? e.target.closest("#btn-git-panel") : null;
  const closeBtn = e.target && e.target.closest ? e.target.closest("#btn-close-git-history") : null;
  if (!toggleBtn && !closeBtn) {
    // Any click outside the popover (editor, preview, menubar…)
    // dismisses it, so it never lingers over unrelated work.
    // The click itself is not intercepted.
    if (isGitPanelOpen() && e.target && e.target.closest && !e.target.closest("#git-history-modal")) {
      closeGitPanel();
    }
    return;
  }

  const panel = document.getElementById("git-history-modal");
  if (!panel) return;

  e.preventDefault();
  e.stopPropagation();

  if (closeBtn) {
    closeGitPanel();
    return;
  }

  const wasOpen = isGitPanelOpen();
  if (wasOpen) {
    closeGitPanel();
  } else {
    openGitPanel();
    if (typeof refreshGitHistoryModal === "function") {
      refreshGitHistoryModal();
    }
  }
}, true);

// Esc dismisses the popover and returns focus to the Git button.
// Native <dialog> prompts (confirm/alert) handle Esc themselves and
// may sit above the popover, so leave those (and the popover) alone.
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || !isGitPanelOpen()) return;
  if (document.querySelector("dialog.qps-dialog[open]")) return;
  closeGitPanel();
  document.getElementById("btn-git-panel")?.focus();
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
const docDirtyDot = document.getElementById("doc-dirty-dot");
const zenPillEl = document.getElementById("zen-status-pill");
const zenTextEl = document.getElementById("zen-status-text");
const zenDotEl = document.getElementById("zen-status-dot");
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
    const label = autoRenderBtn.querySelector(".menu-label");
    if (label) label.textContent = "Auto-Render on Save";
    const check = document.getElementById("auto-render-check");
    if (check) check.textContent = autoRenderOnSave ? "✓" : "";
    autoRenderBtn.title = autoRenderOnSave ? "Auto-render is on" : "Auto-render is off";
  }
}

function isEditorDirty() {
  const tab = activeTab();
  return tab ? isTabDirty(tab) : Boolean(hasOpenDoc && view && view.state.doc.toString() !== savedContent);
}

// Zen pill renders the same state as the top-bar composite status — no
// separate mirror of the status text node.
function syncZenPill(state) {
  if (!zenPillEl || !zenTextEl) return;
  zenPillEl.classList.remove("is-dirty", "is-saving", "is-error");
  const transient = Date.now() < transientStatusUntil ? transientStatusMsg : "";
  if (transient === "Saving..." || transient === "Rendering...") {
    zenPillEl.classList.add("is-saving");
    zenTextEl.textContent = transient;
    return;
  }
  if (state === "error") {
    zenPillEl.classList.add("is-error");
    zenTextEl.textContent = "Render failed";
  } else if (state === "saving") {
    zenPillEl.classList.add("is-saving");
    zenTextEl.textContent = "Rendering…";
  } else if (state === "dirty") {
    zenPillEl.classList.add("is-dirty");
    zenTextEl.textContent = "Unsaved";
  } else {
    zenTextEl.textContent = "Saved";
  }
}

function updatePreviewIndicators() {
  renderBtn?.addEventListener("mousedown", () => slideEditor?.captureSlideRestore());
  if (renderBtn) {
    renderBtn.disabled = !hasOpenDoc || previewState.isRendering || Boolean(renderingTabPath);
    const renderLabel = renderBtn.querySelector(".btn-label");
    const renderText = previewState.isRendering ? "Rendering..." : "Render";
    if (renderLabel) renderLabel.textContent = renderText;
    else renderBtn.textContent = renderText;
  }
  if (bannerRenderBtn) bannerRenderBtn.disabled = previewState.isRendering || Boolean(renderingTabPath);
  if (emptyRenderBtn) emptyRenderBtn.disabled = previewState.isRendering || Boolean(renderingTabPath);

  if (!hasOpenDoc) {
    previewBanner?.classList.add("hidden");
    previewEmpty?.classList.add("hidden");
    if (renderBtn) renderBtn.dataset.state = "neutral";
    if (saveBtn) saveBtn.dataset.state = "neutral";
    docDirtyDot?.classList.add("hidden");
    if (statusTextEl && Date.now() >= transientStatusUntil) {
      statusTextEl.textContent = "No file open";
      statusTextEl.dataset.state = "neutral";
    }
    syncZenPill("saved");
    return;
  }

  const dirty = isEditorDirty();
  const outdated = dirty || previewState.isOutdated;
  const needsRender = Boolean(outdated && !previewState.isRendering && !previewState.lastError);
  const isRendering = Boolean(previewState.isRendering || renderingTabPath);
  const hasError = Boolean(previewState.lastError);

  if (renderBtn) {
    // Button colour + indicator dot mirror the preview state; the status
    // pill beside them spells out the same state in words.
    //   saved (green dot, neutral button) = preview up to date
    //   outdated (amber)                  = preview stale / not yet rendered
    //   rendering (blue) / error (red)
    renderBtn.dataset.state = isRendering
      ? "rendering"
      : hasError
        ? "error"
        : outdated || !previewState.htmlExists
          ? "outdated"
          : "saved";
    renderBtn.title = dirty
      ? "Unsaved changes — Render will save, then render the preview (Ctrl+Shift+K)"
      : needsRender
        ? "Preview is out of date — Render HTML Preview (Ctrl+Shift+K)"
        : isRendering
          ? "Rendering preview…"
          : hasError
            ? "Last render failed — click to re-render"
            : "Preview is up to date — Render again (Ctrl+Shift+K)";
  }

  // Save mirrors the document state: red while unsaved (button active),
  // green-dot/neutral once saved (button inactive/disabled).
  if (saveBtn) {
    saveBtn.dataset.state = dirty ? "dirty" : "saved";
    saveBtn.title = dirty ? "Save changes (Ctrl+S)" : "Document saved";
  }
  docDirtyDot?.classList.toggle("hidden", !dirty);

  // Composite status — the single persistent status voice in the top bar.
  // Transient announcements (showStatus via the statusEl shim) temporarily
  // replace this text, then revert here.
  let composite;
  let zenState;
  if (isRendering) {
    composite = "Rendering preview…";
    zenState = "saving";
  } else if (hasError) {
    composite = "Render failed";
    zenState = "error";
  } else if (dirty) {
    composite = "Unsaved changes";
    zenState = "dirty";
  } else if (!previewState.htmlExists) {
    composite = "Saved · No preview yet";
    zenState = "saved";
  } else if (previewState.isOutdated) {
    composite = "Saved · Preview outdated";
    zenState = "saved";
  } else {
    composite = "Preview up to date";
    zenState = "saved";
  }
  if (statusTextEl && Date.now() >= transientStatusUntil) {
    statusTextEl.textContent = composite;
    statusTextEl.dataset.state =
      zenState === "error" ? "error"
      : zenState === "saving" ? "rendering"
      : zenState === "dirty" ? "dirty"
      : previewState.isOutdated || !previewState.htmlExists ? "outdated"
      : "saved";
  }
  syncZenPill(zenState);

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
          ? "Preview outdated — unsaved edits."
          : "Preview outdated.";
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

      if (openPreviewIfHidden && (MODES[modeIndex] === "edit" || MODES[modeIndex] === "source")) {
        setMode(MODES.indexOf("split"));
      }
      if (tab.previewState.htmlExists && tab.previewState.previewUrl) {
        loadPreviewIframe(tab.previewState.previewUrl, true, tab.id);
      }
    }
    renderTabs();
    await refreshRenderedFigures(tab.id);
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


// Layout Segmented Control, Render Options Menu, View Zoom & Zen Mode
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

    const fileCodeIcon = `<span class="menu-icon"><svg class="ui-icon-15" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><polyline points="16 13 18 15 16 17"></polyline><polyline points="10 13 8 15 10 17"></polyline></svg></span>`;
    for (const fmt of formats) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "menu-item";
      btn.innerHTML = `<span class="menu-check"></span>${fileCodeIcon}<span class="menu-label">Render ${fmt}</span>`;
      btn.addEventListener("click", () => renderTargetFormat(fmt));
      renderYamlList.appendChild(btn);
    }

    if (formats.length > 1) {
      const allBtn = document.createElement("button");
      allBtn.type = "button";
      allBtn.className = "menu-item";
      allBtn.innerHTML = `<span class="menu-check"></span>${fileCodeIcon}<span class="menu-label">Render All YAML Formats</span>`;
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

  // Track dynamic header height so popovers never overlap the editor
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

  // Floating toolbar dock position (collapsed cursor): bottom | top | cursor.
  // Persisted; toolbar.js reads the same key. Selections always float at
  // the selection regardless of this preference.
  const FLOAT_POS_KEY = "qps.floatToolbarPos";
  const FLOAT_POS_LABELS = { bottom: "Bottom", top: "Top", cursor: "At Cursor" };
  function syncFloatPosUi() {
    const pos = localStorage.getItem(FLOAT_POS_KEY) || "bottom";
    const valEl = document.getElementById("float-pos-val");
    if (valEl) valEl.textContent = FLOAT_POS_LABELS[pos] || "Bottom";
    for (const p of ["bottom", "top", "cursor"]) {
      const check = document.getElementById(`float-pos-check-${p}`);
      if (check) check.textContent = p === pos ? "✓" : "";
    }
  }
  function setFloatPos(pos) {
    localStorage.setItem(FLOAT_POS_KEY, pos);
    syncFloatPosUi();
    if (typeof window.__qpsSyncFloatingToolbar === "function") window.__qpsSyncFloatingToolbar();
  }
  for (const p of ["bottom", "top", "cursor"]) {
    document.getElementById(`btn-float-pos-${p}`)?.addEventListener("click", () => {
      setFloatPos(p);
      closeAllMenus();
    });
  }
  syncFloatPosUi();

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
    // The pill is rendered from the same composite state as the top bar
    // (see syncZenPill in updatePreviewIndicators) — no text-node mirror.
    if (typeof updatePreviewIndicators === "function") updatePreviewIndicators();
  }

  function setZenMode(enabled) {
    document.body.classList.toggle("zen-mode", enabled);
    if (zenMenuBtn) {
      const sp = zenMenuBtn.querySelector(".menu-label") || zenMenuBtn;
      sp.textContent = enabled ? "Exit Zen Mode" : "Zen Mode";
      const check = document.getElementById("zen-check");
      if (check) check.textContent = enabled ? "✓" : "";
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
  const workspaceFilesMenuBtn = document.getElementById("btn-workspace-files");
  const saveAsMenuBtn = document.getElementById("btn-save-as");
  const newWorkspaceFileBtn = document.getElementById("btn-files-new");
  const gitSaveRefreshBtn = document.getElementById("btn-git-save-refresh");

  let activeLeftTab = "files";
  let activeRightTab = "outline";

  // ---------- Left sidebar (Files only) ----------
  function setLeftTab(tab) {
    activeLeftTab = tab;
    tabFilesBtn?.classList.toggle("active", tab === "files");
    tabFilesBtn?.setAttribute("aria-selected", String(tab === "files"));
    filesPaneEl?.classList.toggle("hidden", tab !== "files");
    if (tab === "files") refreshFilesList();
  }

  function openLeftSidebarToTab(tab) {
    if (!sidebarEl) return;
    sidebarEl.classList.remove("hidden");
    setLeftTab(tab);
    updateSidebarToggles();
  }

  const closeLeftSidebar = () => {
    sidebarEl?.classList.add("hidden");
    updateSidebarToggles();
  };

  // ---------- Right sidebar (Outline + Metadata) ----------
  const rightSidebarEl = document.getElementById("right-sidebar");
  const rightOutlineListEl = document.getElementById("right-outline-list");
  const rightMetadataPaneEl = document.getElementById("right-metadata-pane");
  const rightOutlinePaneEl = document.getElementById("right-outline-pane");
  const tabRightOutlineBtn = document.getElementById("tab-right-outline");
  const tabRightMetaBtn = document.getElementById("tab-right-metadata");
  const btnRightCloseBtn = document.getElementById("btn-right-sidebar-close");

  function setRightTab(tab) {
    activeRightTab = tab;
    tabRightOutlineBtn?.classList.toggle("active", tab === "outline");
    tabRightOutlineBtn?.setAttribute("aria-selected", String(tab === "outline"));
    tabRightMetaBtn?.classList.toggle("active", tab === "metadata");
    tabRightMetaBtn?.setAttribute("aria-selected", String(tab === "metadata"));
    rightOutlinePaneEl?.classList.toggle("hidden", tab !== "outline");
    rightMetadataPaneEl?.classList.toggle("hidden", tab !== "metadata");
    if (tab === "outline") outline.render();
  }

  function openRightSidebarToTab(tab) {
    if (!rightSidebarEl) return;
    rightSidebarEl.classList.remove("hidden");
    setRightTab(tab);
    updateSidebarToggles();
  }
  window.__qpsOpenRightSidebarToTab = openRightSidebarToTab;

  const closeRightSidebar = () => {
    rightSidebarEl?.classList.add("hidden");
    updateSidebarToggles();
  };
  window.__qpsCloseRightSidebar = closeRightSidebar;

  function updateSidebarToggles() {
    const leftVisible = sidebarEl && !sidebarEl.classList.contains("hidden");
    const rightVisible = rightSidebarEl && !rightSidebarEl.classList.contains("hidden");
    workspaceToggleBtn?.classList.toggle("is-active", leftVisible && activeLeftTab === "files");
    outlineToggleBtn?.classList.toggle("is-active", rightVisible && activeRightTab === "outline");
    metaBtn?.classList.toggle("is-active", rightVisible && activeRightTab === "metadata");
  }

  // Left sidebar: tab clicks
  tabFilesBtn?.addEventListener("click", () => {
    setLeftTab("files");
    updateSidebarToggles();
  });
  document.getElementById("btn-sidebar-close")?.addEventListener("click", () => {
    closeLeftSidebar();
  });

  // Right sidebar: tab clicks
  tabRightOutlineBtn?.addEventListener("click", () => {
    setRightTab("outline");
    updateSidebarToggles();
  });
  tabRightMetaBtn?.addEventListener("click", () => {
    setRightTab("metadata");
    updateSidebarToggles();
  });
  btnRightCloseBtn?.addEventListener("click", closeRightSidebar);

  // Workspace toggle button (opens left Files tab)
  const workspaceToggleBtn = document.getElementById("btn-workspace-toggle");
  workspaceToggleBtn?.addEventListener("click", () => {
    const leftVisible = sidebarEl && !sidebarEl.classList.contains("hidden");
    if (leftVisible && activeLeftTab === "files") {
      closeLeftSidebar();
    } else {
      openLeftSidebarToTab("files");
    }
    closeAllMenus();
    updateSidebarToggles();
  });

  // Outline toggle in format bar (opens right Outline tab)
  const outlineToggleBtn = document.getElementById("btn-outline-toggle");
  outlineToggleBtn?.addEventListener("click", () => {
    const rightVisible = rightSidebarEl && !rightSidebarEl.classList.contains("hidden");
    if (rightVisible && activeRightTab === "outline") {
      closeRightSidebar();
    } else {
      openRightSidebarToTab("outline");
    }
    closeAllMenus();
    updateSidebarToggles();
  });

  // Workspace files menu (opens left Files tab)
  workspaceFilesMenuBtn?.addEventListener("click", () => {
    openLeftSidebarToTab("files");
    closeAllMenus();
    updateSidebarToggles();
  });

  // ---------- Right sidebar: Metadata form ----------
  const rightMetaForm = document.getElementById("right-meta-form");
  const rightMetaCancel = rightMetaForm?.querySelector(".meta-panel-cancel");
  const rightMetaSave = rightMetaForm?.querySelector(".meta-panel-save");

  rightMetaCancel?.addEventListener("click", () => {
    rightMetadataPaneEl?.classList.add("hidden");
    rightOutlinePaneEl?.classList.remove("hidden");
    tabRightOutlineBtn?.classList.add("active");
    tabRightMetaBtn?.classList.remove("active");
    tabRightOutlineBtn?.setAttribute("aria-selected", "true");
    tabRightMetaBtn?.setAttribute("aria-selected", "false");
    activeRightTab = "outline";
    updateSidebarToggles();
  });

  rightMetaSave?.addEventListener("click", async () => {
    const tab = findTab(rightMetaTabId) || activeTab();
    if (!tab) return;
    const form = rightMetaForm;
    const updates = {
      title: form.elements["title"].value,
      subtitle: form.elements["subtitle"].value,
      author: form.elements["author"].value,
      affiliation: form.elements["affiliation"].value,
      abstract: form.elements["abstract"].value,
      bibliography: form.elements["bibliography"].value,
      csl: form.elements["csl"].value,
      "number-sections": form.elements["number-sections"].checked ? "true" : "false",
      toc: form.elements["toc"].checked ? "true" : "false"
    };
    const current = getTabText(tab);
    const parts = splitFrontmatter(current);
    const nextFm = updateYamlFields(parts.frontmatter, updates);
    const nextDoc = joinFrontmatter(nextFm, parts.body);
    replaceTabContent(tab, nextDoc);
    await saveTabById(tab.id);
  });

  function populateRightMetaForm(fields) {
    const form = rightMetaForm;
    if (!form) return;
    form.elements["title"].value = fields.title || "";
    form.elements["subtitle"].value = fields.subtitle || "";
    form.elements["author"].value = fields.author || "";
    form.elements["affiliation"].value = fields.affiliation || "";
    form.elements["abstract"].value = fields.abstract || "";
    form.elements["bibliography"].value = fields.bibliography || "";
    form.elements["csl"].value = fields.csl || "";
    form.elements["number-sections"].checked = String(fields["number-sections"]).toLowerCase() === "true";
    form.elements["toc"].checked = String(fields["toc"]).toLowerCase() === "true";
  }
  window.__qpsPopulateRightMetaForm = populateRightMetaForm;

  // Outline controller for the right sidebar was already created at module scope
  // (variable `outline`). Reuse it here; no second instance needed.

  updateSidebarToggles();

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
                  setDocTitle(rData.newPath.split("/").pop() || "", rData.newPath);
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
  window.__qpsOpenFilesSidebar = () => openLeftSidebarToTab("files");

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
  // Let the tab strip "+" reuse the same new-document flow.
  window.__qpsCreateNewWorkspaceFile = createNewWorkspaceFile;

  async function saveDocumentAs() {
    closeAllMenus();
    const sourceTab = activeTab();
    if (!view || !sourceTab) return;
    const currentName = ((sourceTab.path || "").split("/").pop() || "untitled.qmd").trim() || "untitled.qmd";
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
        setDocTitle(targetPath.split("/").pop() || chosen, targetPath);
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
      // existingOther took the activateTab path (which refreshes an open
      // Git panel); a repointed source tab needs it explicitly.
      if (!existingOther && typeof isGitPanelOpen === "function" && isGitPanelOpen() && typeof refreshGitHistoryModal === "function") {
        refreshGitHistoryModal();
      }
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
    await refreshGitDependencies();
  });

  // Shortcuts: Ctrl+Shift+S (Save As), Ctrl+O (Workspace Files)
  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "s") {
      e.preventDefault();
      saveDocumentAs();
    } else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "o") {
      e.preventDefault();
      openLeftSidebarToTab("files");
    }
  });
})();
