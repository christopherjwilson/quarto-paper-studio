// app/src/dialogs.js
// Theme-aware in-app modal dialogs built on native HTMLDialogElement.showModal().

function createBaseDialog({ title, message }) {
  const dialog = document.createElement("dialog");
  dialog.className = "qps-dialog";

  const card = document.createElement("form");
  card.method = "dialog";
  card.className = "qps-dialog-card";

  if (title) {
    const header = document.createElement("div");
    header.className = "qps-dialog-header";
    const heading = document.createElement("h3");
    heading.className = "qps-dialog-title";
    heading.textContent = title;
    header.appendChild(heading);
    card.appendChild(header);
  }

  const body = document.createElement("div");
  body.className = "qps-dialog-body";

  if (message) {
    const msg = document.createElement("p");
    msg.className = "qps-dialog-message";
    msg.textContent = message;
    body.appendChild(msg);
  }

  card.appendChild(body);
  dialog.appendChild(card);

  dialog.addEventListener("click", (e) => {
    if (e.target === dialog) {
      dialog.close("__cancel__");
    }
  });

  return { dialog, card, body };
}

export function appPrompt({
  title = "Input",
  message = "",
  defaultValue = "",
  placeholder = "",
  confirmLabel = "OK",
  cancelLabel = "Cancel",
  choices = []
} = {}) {
  return new Promise((resolve) => {
    const { dialog, card, body } = createBaseDialog({ title, message });

    const input = document.createElement("input");
    input.type = "text";
    input.className = "qps-dialog-input";
    input.value = defaultValue;
    input.placeholder = placeholder;
    body.appendChild(input);

    if (Array.isArray(choices) && choices.length > 0) {
      const row = document.createElement("div");
      row.className = "qps-dialog-choices";
      for (const choice of choices) {
        const chip = document.createElement("button");
        chip.type = "button";
        chip.className = "qps-dialog-chip";
        chip.textContent = choice;
        chip.addEventListener("click", () => {
          input.value = choice;
          dialog.close("__submit__");
        });
        row.appendChild(chip);
      }
      body.appendChild(row);
    }

    const footer = document.createElement("div");
    footer.className = "qps-dialog-footer";

    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "qps-dialog-btn";
    cancelBtn.textContent = cancelLabel;
    cancelBtn.addEventListener("click", () => dialog.close("__cancel__"));

    const okBtn = document.createElement("button");
    okBtn.type = "submit";
    okBtn.className = "qps-dialog-btn primary";
    okBtn.textContent = confirmLabel;

    footer.appendChild(cancelBtn);
    footer.appendChild(okBtn);
    card.appendChild(footer);

    card.addEventListener("submit", (e) => {
      e.preventDefault();
      dialog.close("__submit__");
    });

    dialog.addEventListener("close", () => {
      const val = dialog.returnValue === "__submit__" ? input.value : null;
      dialog.remove();
      resolve(val);
    });

    document.body.appendChild(dialog);
    dialog.showModal();
    input.focus();
    input.select();
  });
}

export function appConfirm({
  title = "Confirm",
  message = "",
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  danger = false
} = {}) {
  return new Promise((resolve) => {
    const { dialog, card } = createBaseDialog({ title, message });

    const footer = document.createElement("div");
    footer.className = "qps-dialog-footer";

    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "qps-dialog-btn";
    cancelBtn.textContent = cancelLabel;
    cancelBtn.addEventListener("click", () => dialog.close("__cancel__"));

    const okBtn = document.createElement("button");
    okBtn.type = "submit";
    okBtn.className = `qps-dialog-btn ${danger ? "danger" : "primary"}`;
    okBtn.textContent = confirmLabel;

    footer.appendChild(cancelBtn);
    footer.appendChild(okBtn);
    card.appendChild(footer);

    card.addEventListener("submit", (e) => {
      e.preventDefault();
      dialog.close("__confirm__");
    });

    dialog.addEventListener("close", () => {
      const confirmed = dialog.returnValue === "__confirm__";
      dialog.remove();
      resolve(confirmed);
    });

    document.body.appendChild(dialog);
    dialog.showModal();
    okBtn.focus();
  });
}

export function appCloseChoice({
  title = "Close Document",
  message = "",
  fileLabel = "Close Document",
  folderLabel = "Close Document & Folder",
  cancelLabel = "Cancel"
} = {}) {
  return new Promise((resolve) => {
    const { dialog, card } = createBaseDialog({ title, message });

    const footer = document.createElement("div");
    footer.className = "qps-dialog-footer";

    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "qps-dialog-btn";
    cancelBtn.textContent = cancelLabel;
    cancelBtn.addEventListener("click", () => dialog.close("__cancel__"));

    const fileBtn = document.createElement("button");
    fileBtn.type = "button";
    fileBtn.className = "qps-dialog-btn primary";
    fileBtn.textContent = fileLabel;
    fileBtn.addEventListener("click", () => dialog.close("__file__"));

    const folderBtn = document.createElement("button");
    folderBtn.type = "button";
    folderBtn.className = "qps-dialog-btn danger";
    folderBtn.textContent = folderLabel;
    folderBtn.addEventListener("click", () => dialog.close("__folder__"));

    footer.appendChild(cancelBtn);
    footer.appendChild(fileBtn);
    footer.appendChild(folderBtn);
    card.appendChild(footer);

    dialog.addEventListener("close", () => {
      const choice =
        dialog.returnValue === "__file__" ? "file" :
        dialog.returnValue === "__folder__" ? "folder" : null;
      dialog.remove();
      resolve(choice);
    });

    document.body.appendChild(dialog);
    dialog.showModal();
    fileBtn.focus();
  });
}

export function appDirtyCloseChoice({
  title = "Unsaved Changes",
  message = "",
  saveLabel = "Save",
  discardLabel = "Discard Changes",
  cancelLabel = "Cancel"
} = {}) {
  return new Promise((resolve) => {
    const { dialog, card } = createBaseDialog({ title, message });

    const footer = document.createElement("div");
    footer.className = "qps-dialog-footer";

    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "qps-dialog-btn";
    cancelBtn.textContent = cancelLabel;
    cancelBtn.addEventListener("click", () => dialog.close("__cancel__"));

    const discardBtn = document.createElement("button");
    discardBtn.type = "button";
    discardBtn.className = "qps-dialog-btn danger";
    discardBtn.textContent = discardLabel;
    discardBtn.addEventListener("click", () => dialog.close("__discard__"));

    const saveBtn = document.createElement("button");
    saveBtn.type = "button";
    saveBtn.className = "qps-dialog-btn primary";
    saveBtn.textContent = saveLabel;
    saveBtn.addEventListener("click", () => dialog.close("__save__"));

    footer.appendChild(cancelBtn);
    footer.appendChild(discardBtn);
    footer.appendChild(saveBtn);
    card.appendChild(footer);

    dialog.addEventListener("close", () => {
      const choice =
        dialog.returnValue === "__save__" ? "save" :
        dialog.returnValue === "__discard__" ? "discard" : null;
      dialog.remove();
      resolve(choice);
    });

    document.body.appendChild(dialog);
    dialog.showModal();
    saveBtn.focus();
  });
}

export function appAlert({
  title = "Notice",
  message = "",
  confirmLabel = "OK"
} = {}) {
  return new Promise((resolve) => {
    const { dialog, card } = createBaseDialog({ title, message });

    const footer = document.createElement("div");
    footer.className = "qps-dialog-footer";

    const okBtn = document.createElement("button");
    okBtn.type = "submit";
    okBtn.className = "qps-dialog-btn primary";
    okBtn.textContent = confirmLabel;

    footer.appendChild(okBtn);
    card.appendChild(footer);

    card.addEventListener("submit", (e) => {
      e.preventDefault();
      dialog.close("__ok__");
    });

    dialog.addEventListener("close", () => {
      dialog.remove();
      resolve();
    });

    document.body.appendChild(dialog);
    dialog.showModal();
    okBtn.focus();
  });
}

export function appTemplatePicker({ templates = [] } = {}) {
  return new Promise((resolve) => {
    const { dialog, card, body } = createBaseDialog({
      title: "New from Template",
      message: "Choose a starter template for your new Quarto document."
    });
    card.style.maxWidth = "calc(540px * var(--ui-scale, 1))";
    card.style.width = "92vw";

    const search = document.createElement("input");
    search.type = "text";
    search.className = "qps-dialog-input";
    search.placeholder = "Filter templates by name or format...";
    body.appendChild(search);

    const list = document.createElement("div");
    list.className = "qps-template-list";
    body.appendChild(list);

    let selectedFile = templates[0]?.file || null;

    function renderList(filterText = "") {
      const q = filterText.trim().toLowerCase();
      list.innerHTML = "";
      const filtered = templates.filter((item) => {
        if (!q) return true;
        return (
          (item.title || "").toLowerCase().includes(q) ||
          (item.file || "").toLowerCase().includes(q) ||
          (item.format || "").toLowerCase().includes(q) ||
          (item.description || "").toLowerCase().includes(q)
        );
      });

      if (filtered.length === 0) {
        const empty = document.createElement("div");
        empty.className = "qps-template-empty";
        empty.textContent = templates.length === 0
          ? "No .qmd templates found in the templates/ folder."
          : "No templates match your filter.";
        list.appendChild(empty);
        selectedFile = null;
        return;
      }

      if (!filtered.some((t) => t.file === selectedFile)) {
        selectedFile = filtered[0].file;
      }

      for (const item of filtered) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "qps-template-item" + (item.file === selectedFile ? " selected" : "");

        const topRow = document.createElement("div");
        topRow.className = "qps-template-top";

        const nameEl = document.createElement("span");
        nameEl.className = "qps-template-title";
        nameEl.textContent = item.title || item.file.replace(/\.qmd$/, "");
        topRow.appendChild(nameEl);

        if (item.format) {
          const badge = document.createElement("span");
          badge.className = "qps-template-badge";
          badge.textContent = item.format;
          topRow.appendChild(badge);
        }

        btn.appendChild(topRow);

        const metaEl = document.createElement("div");
        metaEl.className = "qps-template-meta";
        metaEl.textContent = item.description || item.file;
        btn.appendChild(metaEl);

        btn.addEventListener("click", () => {
          selectedFile = item.file;
          for (const el of list.querySelectorAll(".qps-template-item")) {
            el.classList.remove("selected");
          }
          btn.classList.add("selected");
        });

        btn.addEventListener("dblclick", () => {
          selectedFile = item.file;
          dialog.close("__submit__");
        });

        list.appendChild(btn);
      }
    }

    renderList("");
    search.addEventListener("input", () => renderList(search.value));
    search.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        if (selectedFile) dialog.close("__submit__");
      }
    });

    const footer = document.createElement("div");
    footer.className = "qps-dialog-footer";

    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "qps-dialog-btn";
    cancelBtn.textContent = "Cancel";
    cancelBtn.addEventListener("click", () => dialog.close("__cancel__"));

    const createBtn = document.createElement("button");
    createBtn.type = "button";
    createBtn.className = "qps-dialog-btn primary";
    createBtn.textContent = "Create Document";
    createBtn.addEventListener("click", () => {
      if (selectedFile) dialog.close("__submit__");
    });

    footer.appendChild(cancelBtn);
    footer.appendChild(createBtn);
    card.appendChild(footer);

    dialog.addEventListener("close", () => {
      const ok = dialog.returnValue === "__submit__" && Boolean(selectedFile);
      dialog.remove();
      resolve(ok ? selectedFile : null);
    });

    document.body.appendChild(dialog);
    dialog.showModal();
    search.focus();
  });
}

// Shared field builder for the figure dialogs below.
function pickerField(labelText, control, hintText = "") {
  const wrap = document.createElement("div");
  wrap.className = "qps-picker-field";
  const label = document.createElement("label");
  label.className = "qps-picker-label";
  label.textContent = labelText;
  wrap.appendChild(label);
  wrap.appendChild(control);
  let hint = null;
  if (hintText) {
    hint = document.createElement("div");
    hint.className = "qps-picker-hint";
    hint.textContent = hintText;
    wrap.appendChild(hint);
  }
  return { wrap, hint };
}

function pickerTextInput(value = "", placeholder = "") {
  const input = document.createElement("input");
  input.type = "text";
  input.className = "qps-dialog-input";
  input.value = value;
  if (placeholder) input.placeholder = placeholder;
  return input;
}

function pickerSelect(options, value = "") {
  const select = document.createElement("select");
  select.className = "qps-dialog-input qps-picker-select";
  for (const [val, label] of options) {
    const opt = document.createElement("option");
    opt.value = val;
    opt.textContent = label;
    select.appendChild(opt);
  }
  select.value = value;
  return select;
}

// Insert Figure (static image -> ![Caption](path){#fig-id width=…}) or
// Insert Code Figure (chunk -> #| label: fig-… / #| fig-cap: "…").
// Resolves an options object, or null on cancel.
export function appFigureInsertDialog({
  mode = "static",
  existingIds = [],
  initialCaption = "",
  initialLabel = "",
  initialWidth = "",
  initialEngine = "r",
  initialKind = "figure",
  initialFigWidth = "7",
  initialFigHeight = "5"
} = {}) {
  const isCode = mode === "code";
  return new Promise((resolve) => {
    const { dialog, card, body } = createBaseDialog({
      title: isCode ? "Insert Code Figure" : "Insert Figure",
      message: isCode
        ? "Insert a code chunk that renders as a numbered figure or table. The caption (#| fig-cap) and label enable @fig-… cross-references."
        : "Insert a numbered Quarto figure. The caption becomes the figure caption and the label enables @fig-… cross-references."
    });
    card.style.maxWidth = "calc(480px * var(--ui-scale, 1))";
    card.style.width = "92vw";

    let result = null;
    const captionInput = pickerTextInput(initialCaption, isCode ? "Figure caption" : "Figure caption");
    const labelInput = pickerTextInput(initialLabel, isCode ? "fig-my-plot" : "fig-my-figure");
    labelInput.classList.add("qps-picker-mono");
    const labelField = pickerField("Label", labelInput, "Must be unique in this document.");
    body.appendChild(pickerField("Caption", captionInput).wrap);
    body.appendChild(labelField.wrap);

    let kindSelect = null;
    let engineSelect = null;
    let widthSelect = null;
    let figWidthInput = null;
    let figHeightInput = null;

    if (isCode) {
      const row = document.createElement("div");
      row.className = "qps-picker-row";
      kindSelect = pickerSelect([["figure", "Figure (plot)"], ["table", "Table"]], initialKind);
      engineSelect = pickerSelect(
        [["r", "r"], ["python", "python"], ["julia", "julia"], ["ojs", "ojs"], ["bash", "bash"]],
        initialEngine
      );
      row.appendChild(pickerField("Type", kindSelect).wrap);
      row.appendChild(pickerField("Engine", engineSelect).wrap);
      body.appendChild(row);

      const sizeRow = document.createElement("div");
      sizeRow.className = "qps-picker-row";
      figWidthInput = pickerTextInput(initialFigWidth);
      figHeightInput = pickerTextInput(initialFigHeight);
      sizeRow.appendChild(pickerField("Fig width (in)", figWidthInput).wrap);
      sizeRow.appendChild(pickerField("Fig height (in)", figHeightInput).wrap);
      body.appendChild(sizeRow);
    } else {
      widthSelect = pickerSelect(
        [["", "Default width"], ["100%", "100%"], ["70%", "70%"], ["50%", "50%"]],
        initialWidth
      );
      body.appendChild(pickerField("Width", widthSelect).wrap);
    }

    const used = new Set(existingIds.map((v) => String(v).toLowerCase()));
    const okBtn = document.createElement("button");
    okBtn.type = "submit";
    okBtn.className = "qps-dialog-btn primary";
    okBtn.textContent = isCode ? "Insert Chunk" : "Insert Figure";

    function expectedPrefix() {
      if (!isCode) return "fig";
      return kindSelect && kindSelect.value === "table" ? "tbl" : "fig";
    }

    function validate() {
      const caption = captionInput.value.trim();
      const label = labelInput.value.trim().toLowerCase();
      let error = "";
      if (!caption) error = "A caption is required for a numbered figure.";
      else if (!label) error = "A label is required (e.g. fig-my-plot).";
      else if (!new RegExp(`^${expectedPrefix()}-[a-z0-9][a-z0-9_-]*$`).test(label)) {
        error = `Label must look like ${expectedPrefix()}-name (letters, numbers, hyphens).`;
      } else if (used.has(label)) {
        error = `Label @${label} already exists in this document.`;
      }
      if (labelField.hint) {
        labelField.hint.textContent = error;
        labelField.hint.classList.toggle("error", Boolean(error));
      }
      okBtn.disabled = Boolean(error);
      return !error;
    }

    if (kindSelect) {
      kindSelect.addEventListener("change", () => {
        const rest = labelInput.value.trim().replace(/^(fig|tbl)-/i, "");
        labelInput.value = `${expectedPrefix()}-${rest || (expectedPrefix() === "tbl" ? "my-table" : "my-figure")}`;
        validate();
      });
    }
    for (const el of [captionInput, labelInput]) el.addEventListener("input", validate);

    const footer = document.createElement("div");
    footer.className = "qps-dialog-footer";
    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "qps-dialog-btn";
    cancelBtn.textContent = "Cancel";
    cancelBtn.addEventListener("click", () => dialog.close("__cancel__"));
    footer.appendChild(cancelBtn);
    footer.appendChild(okBtn);
    card.appendChild(footer);

    card.addEventListener("submit", (e) => {
      e.preventDefault();
      if (!validate()) return;
      result = isCode
        ? {
            engine: engineSelect.value,
            kind: kindSelect.value,
            label: labelInput.value.trim().toLowerCase(),
            caption: captionInput.value.trim(),
            figWidth: figWidthInput.value.trim(),
            figHeight: figHeightInput.value.trim()
          }
        : {
            caption: captionInput.value.trim(),
            label: labelInput.value.trim().toLowerCase(),
            width: widthSelect.value
          };
      dialog.close("__submit__");
    });

    dialog.addEventListener("close", () => {
      const value = dialog.returnValue === "__submit__" ? result : null;
      dialog.remove();
      resolve(value);
    });

    validate();
    document.body.appendChild(dialog);
    dialog.showModal();
    captionInput.focus();
    captionInput.select();
  });
}

// Searchable picker over the project's .bib entries (already loaded for the
// @ autocomplete). Resolves {action:'cite',key,form,locator},
// {action:'zotero'} (switch to the Zotero picker), or null.
export function appCitationPicker({ entries = [], citedKeys = [], zoteroProbe = null } = {}) {
  return new Promise((resolve) => {
    const { dialog, card, body } = createBaseDialog({
      title: "Insert Citation",
      message: "Choose a reference from your bibliography file (the same list @ autocomplete offers)."
    });
    card.style.maxWidth = "calc(560px * var(--ui-scale, 1))";
    card.style.width = "94vw";

    const cited = new Set(Array.isArray(citedKeys) ? citedKeys : []);
    let selectedEntry = null;
    let filtered = [];
    let selectedIndex = -1;

    const search = document.createElement("input");
    search.type = "text";
    search.className = "qps-dialog-input";
    search.placeholder = "Filter by author, year, title or key…";
    body.appendChild(search);

    const list = document.createElement("div");
    list.className = "qps-template-list qps-picker-list";
    body.appendChild(list);

    const formats = document.createElement("div");
    formats.className = "qps-picker-formats";
    const formatOptions = [
      ["parenthetical", "Parenthetical  [@key]  →  (Walker et al. 2023)"],
      ["narrative", "Narrative  @key  →  Walker et al. (2023)"],
      ["suppressed", "Suppressed  -@key  →  (2023)"]
    ];
    const formatRadios = formatOptions.map(([value, text], i) => {
      const label = document.createElement("label");
      label.className = "qps-picker-check";
      const radio = document.createElement("input");
      radio.type = "radio";
      radio.name = "qps-citation-form";
      radio.value = value;
      radio.checked = i === 0;
      label.appendChild(radio);
      label.appendChild(document.createTextNode(text));
      formats.appendChild(label);
      return radio;
    });
    body.appendChild(formats);

    const locatorInput = pickerTextInput("", "Locator (optional, e.g. p. 33)");
    body.appendChild(pickerField("Locator", locatorInput).wrap);

    const footer = document.createElement("div");
    footer.className = "qps-dialog-footer qps-picker-footer";

    const zoteroBtn = document.createElement("button");
    zoteroBtn.type = "button";
    zoteroBtn.className = "qps-dialog-btn";
    zoteroBtn.textContent = "Add from Zotero…";
    zoteroBtn.title = "Open the Zotero (Better BibTeX) picker and sync the entry into your .bib file";
    zoteroBtn.addEventListener("click", () => dialog.close("__zotero__"));
    if (zoteroProbe) {
      Promise.resolve(zoteroProbe).then((available) => {
        if (!available) {
          zoteroBtn.disabled = true;
          zoteroBtn.textContent = "Add from Zotero… (unavailable)";
          zoteroBtn.title = "Zotero with Better BibTeX is not reachable on 127.0.0.1:23119. Open Zotero and try again.";
        }
      }).catch(() => {
        zoteroBtn.disabled = true;
        zoteroBtn.textContent = "Add from Zotero… (unavailable)";
      });
    }

    const spacer = document.createElement("span");
    spacer.className = "qps-picker-spacer";

    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "qps-dialog-btn";
    cancelBtn.textContent = "Cancel";
    cancelBtn.addEventListener("click", () => dialog.close("__cancel__"));

    const insertBtn = document.createElement("button");
    insertBtn.type = "button";
    insertBtn.className = "qps-dialog-btn primary";
    insertBtn.textContent = "Insert Citation";
    insertBtn.disabled = true;

    let pendingResult = null;
    function confirm() {
      if (!selectedEntry) return;
      const form = (formatRadios.find((r) => r.checked) || {}).value || "parenthetical";
      pendingResult = {
        action: "cite",
        key: selectedEntry.key,
        form,
        locator: locatorInput.value.trim()
      };
      dialog.close("__submit__");
    }
    insertBtn.addEventListener("click", confirm);

    footer.appendChild(zoteroBtn);
    footer.appendChild(spacer);
    footer.appendChild(cancelBtn);
    footer.appendChild(insertBtn);
    card.appendChild(footer);

    function renderList(filterText = "") {
      const q = filterText.trim().toLowerCase();
      list.innerHTML = "";
      filtered = entries.filter((entry) => {
        if (!q) return true;
        const hay = `${entry.key || ""} ${entry.author || ""} ${entry.year || ""} ${entry.title || ""}`.toLowerCase();
        return hay.includes(q);
      });

      if (entries.length === 0) {
        const empty = document.createElement("div");
        empty.className = "qps-template-empty";
        empty.textContent = "No bibliography entries found. Set bibliography: in Metadata (or add a references.bib file), or add a reference from Zotero below.";
        list.appendChild(empty);
        selectedEntry = null;
        selectedIndex = -1;
        insertBtn.disabled = true;
        return;
      }
      if (filtered.length === 0) {
        const empty = document.createElement("div");
        empty.className = "qps-template-empty";
        empty.textContent = "No entries match your filter.";
        list.appendChild(empty);
        selectedEntry = null;
        selectedIndex = -1;
        insertBtn.disabled = true;
        return;
      }

      if (!filtered.some((e) => selectedEntry && e.key === selectedEntry.key)) {
        selectedEntry = filtered[0];
      }
      selectedIndex = filtered.indexOf(selectedEntry);

      filtered.forEach((entry, idx) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "qps-template-item qps-picker-item" + (entry === selectedEntry ? " selected" : "");

        const topRow = document.createElement("div");
        topRow.className = "qps-template-top";

        const titleEl = document.createElement("span");
        titleEl.className = "qps-picker-key";
        titleEl.textContent = `@${entry.key}`;
        topRow.appendChild(titleEl);

        const right = document.createElement("span");
        right.className = "qps-picker-item-right";
        if (cited.has(entry.key)) {
          const badge = document.createElement("span");
          badge.className = "qps-picker-badge";
          badge.textContent = "Cited in doc";
          right.appendChild(badge);
        }
        const detail = document.createElement("span");
        detail.className = "qps-template-badge";
        detail.textContent = `${entry.author ? entry.author.split(",")[0] : "Unknown"} (${entry.year || "n.d."})`;
        right.appendChild(detail);
        topRow.appendChild(right);

        btn.appendChild(topRow);

        const metaEl = document.createElement("div");
        metaEl.className = "qps-template-meta";
        metaEl.textContent = entry.title || "(no title)";
        btn.appendChild(metaEl);

        btn.addEventListener("click", () => {
          selectedEntry = entry;
          selectedIndex = idx;
          insertBtn.disabled = false;
          for (const el of list.querySelectorAll(".qps-picker-item")) el.classList.remove("selected");
          btn.classList.add("selected");
        });
        btn.addEventListener("dblclick", () => {
          selectedEntry = entry;
          confirm();
        });

        list.appendChild(btn);
      });
      insertBtn.disabled = !selectedEntry;
    }

    function moveSelection(delta) {
      if (filtered.length === 0) return;
      const next = Math.min(filtered.length - 1, Math.max(0, selectedIndex + delta));
      if (next === selectedIndex) return;
      selectedIndex = next;
      selectedEntry = filtered[next];
      insertBtn.disabled = false;
      const items = list.querySelectorAll(".qps-picker-item");
      items.forEach((el, i) => el.classList.toggle("selected", i === next));
      items[next]?.scrollIntoView({ block: "nearest" });
    }

    search.addEventListener("input", () => renderList(search.value));
    search.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown") { e.preventDefault(); moveSelection(1); }
      else if (e.key === "ArrowUp") { e.preventDefault(); moveSelection(-1); }
      else if (e.key === "Enter") { e.preventDefault(); confirm(); }
    });
    card.addEventListener("submit", (e) => { e.preventDefault(); confirm(); });

    dialog.addEventListener("close", () => {
      const action = dialog.returnValue;
      dialog.remove();
      if (action === "__zotero__") resolve({ action: "zotero" });
      else if (action === "__submit__") resolve(pendingResult);
      else resolve(null);
    });

    renderList("");
    document.body.appendChild(dialog);
    dialog.showModal();
    search.focus();
  });
}

// Picker over the document's labelled targets (extractXrefs()).
// Resolves {id, suppress} or null.
export function appCrossRefPicker({ xrefs = [] } = {}) {
  const TYPE_LABELS = { fig: "Figure", tbl: "Table", sec: "Section", eq: "Equation" };
  return new Promise((resolve) => {
    const { dialog, card, body } = createBaseDialog({
      title: "Insert Cross-Reference",
      message: "Choose a labelled figure, table, section or equation in this document."
    });
    card.style.maxWidth = "calc(560px * var(--ui-scale, 1))";
    card.style.width = "94vw";

    let selected = null;
    let filtered = [];
    let selectedIndex = -1;

    const search = document.createElement("input");
    search.type = "text";
    search.className = "qps-dialog-input";
    search.placeholder = "Filter by label…";
    body.appendChild(search);

    const list = document.createElement("div");
    list.className = "qps-template-list qps-picker-list";
    body.appendChild(list);

    const suppressWrap = document.createElement("label");
    suppressWrap.className = "qps-picker-check qps-picker-suppress";
    const suppressBox = document.createElement("input");
    suppressBox.type = "checkbox";
    suppressWrap.appendChild(suppressBox);
    suppressWrap.appendChild(document.createTextNode("Suppress prefix  (-@fig-… inserts just the number)"));
    body.appendChild(suppressWrap);

    const footer = document.createElement("div");
    footer.className = "qps-dialog-footer";
    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "qps-dialog-btn";
    cancelBtn.textContent = "Cancel";
    cancelBtn.addEventListener("click", () => dialog.close("__cancel__"));
    const insertBtn = document.createElement("button");
    insertBtn.type = "button";
    insertBtn.className = "qps-dialog-btn primary";
    insertBtn.textContent = "Insert Reference";
    insertBtn.disabled = true;
    footer.appendChild(cancelBtn);
    footer.appendChild(insertBtn);
    card.appendChild(footer);

    let pendingResult = null;
    function confirm() {
      if (!selected) return;
      pendingResult = { id: selected.id, suppress: Boolean(suppressBox.checked) };
      dialog.close("__submit__");
    }
    insertBtn.addEventListener("click", confirm);

    function renderList(filterText = "") {
      const q = filterText.trim().toLowerCase();
      list.innerHTML = "";
      filtered = xrefs.filter((x) => {
        if (!q) return true;
        return `${x.id} ${x.context || ""}`.toLowerCase().includes(q);
      });

      if (xrefs.length === 0) {
        const empty = document.createElement("div");
        empty.className = "qps-template-empty";
        empty.textContent = "No labelled targets yet. Add one with Insert ▸ Figure, #| label: fig-… plus #| fig-cap: in a code chunk, or {#sec-…} on a heading — or just type @fig-… manually.";
        list.appendChild(empty);
        selected = null;
        selectedIndex = -1;
        insertBtn.disabled = true;
        return;
      }
      if (filtered.length === 0) {
        const empty = document.createElement("div");
        empty.className = "qps-template-empty";
        empty.textContent = "No labels match your filter.";
        list.appendChild(empty);
        selected = null;
        selectedIndex = -1;
        insertBtn.disabled = true;
        return;
      }

      if (!filtered.some((x) => selected && x.id === selected.id)) selected = filtered[0];
      selectedIndex = filtered.indexOf(selected);

      filtered.forEach((xref, idx) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "qps-template-item qps-picker-item" + (xref === selected ? " selected" : "");

        const topRow = document.createElement("div");
        topRow.className = "qps-template-top";
        const titleEl = document.createElement("span");
        titleEl.className = "qps-picker-key";
        titleEl.textContent = `@${xref.id}`;
        topRow.appendChild(titleEl);
        const badge = document.createElement("span");
        badge.className = "qps-template-badge";
        badge.textContent = TYPE_LABELS[xref.type] || xref.type.toUpperCase();
        topRow.appendChild(badge);
        btn.appendChild(topRow);

        const metaEl = document.createElement("div");
        metaEl.className = "qps-template-meta";
        metaEl.textContent = xref.context || "";
        btn.appendChild(metaEl);

        btn.addEventListener("click", () => {
          selected = xref;
          selectedIndex = idx;
          insertBtn.disabled = false;
          for (const el of list.querySelectorAll(".qps-picker-item")) el.classList.remove("selected");
          btn.classList.add("selected");
        });
        btn.addEventListener("dblclick", () => {
          selected = xref;
          confirm();
        });

        list.appendChild(btn);
      });
      insertBtn.disabled = !selected;
    }

    function moveSelection(delta) {
      if (filtered.length === 0) return;
      const next = Math.min(filtered.length - 1, Math.max(0, selectedIndex + delta));
      if (next === selectedIndex) return;
      selectedIndex = next;
      selected = filtered[next];
      insertBtn.disabled = false;
      const items = list.querySelectorAll(".qps-picker-item");
      items.forEach((el, i) => el.classList.toggle("selected", i === next));
      items[next]?.scrollIntoView({ block: "nearest" });
    }

    search.addEventListener("input", () => renderList(search.value));
    search.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown") { e.preventDefault(); moveSelection(1); }
      else if (e.key === "ArrowUp") { e.preventDefault(); moveSelection(-1); }
      else if (e.key === "Enter") { e.preventDefault(); confirm(); }
    });
    card.addEventListener("submit", (e) => { e.preventDefault(); confirm(); });

    dialog.addEventListener("close", () => {
      const action = dialog.returnValue;
      dialog.remove();
      resolve(action === "__submit__" ? pendingResult : null);
    });

    renderList("");
    document.body.appendChild(dialog);
    dialog.showModal();
    search.focus();
  });
}
