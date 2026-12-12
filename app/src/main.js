// app/src/main.js
import { EditorView } from "@codemirror/view";
import { createQuartoEditor } from "./editor.js";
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

async function init() {
  try {
    const res = await fetch(`${API_BASE}/qmd`, { cache: "no-store" });
    const data = await res.json();
    savedContent = data.content || "";
    titleEl.textContent = (data.path || "").split("/").pop() || "Quarto Paper Studio";

    await refreshBibEntries();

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
      initialDoc: savedContent,
      onDocChange(current) {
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

    outline.render();
    statusEl.textContent = "Ready";
  } catch (err) {
    statusEl.textContent = `Load error: ${err.message}`;
  }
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
  } else if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "c") {
    e.preventDefault();
    insertZoteroCayw();
  }
});

window.addEventListener("beforeunload", (e) => {
  if (view && view.state.doc.toString() !== savedContent) {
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
    if (!view) return;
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
  if (!view) return;
  const parts = splitFrontmatter(view.state.doc.toString());
  metaModal.open(parseYamlFields(parts.frontmatter));
});

async function exportDoc(format) {
  if (!view) return;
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
  if (view && view.state.doc.toString() !== savedContent) {
    if (!window.confirm("You have unsaved edits. Stop server anyway?")) return;
  }
  savedContent = view ? view.state.doc.toString() : savedContent;
  await fetch(`${API_BASE}/shutdown`, { method: "POST" }).catch(() => {});
  statusEl.textContent = "Server stopped";
});

const appearanceModal = createAppearanceModal();
document.getElementById("btn-appearance").addEventListener("click", () => {
  appearanceModal.open();
});

init();
