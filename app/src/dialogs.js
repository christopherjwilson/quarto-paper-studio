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
    card.style.maxWidth = "540px";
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
