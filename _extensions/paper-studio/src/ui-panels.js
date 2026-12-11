// _extensions/paper-studio/src/ui-panels.js
// Left outline sidebar, YAML metadata modal, and raw .qmd source drawer.

export function createOutlineSidebar() {
  const sidebar = document.createElement("aside");
  sidebar.id = "studio-sidebar";
  sidebar.innerHTML = `
    <div class="studio-sidebar-header">Document Outline</div>
    <ul id="studio-outline-list"></ul>
  `;
  document.body.appendChild(sidebar);

  const listEl = sidebar.querySelector("#studio-outline-list");
  let observer = null;

  function refresh() {
    if (observer) observer.disconnect();
    listEl.innerHTML = "";

    const headings = Array.from(document.querySelectorAll("main h1, main h2, main h3, #quarto-content h1, #quarto-content h2, #quarto-content h3"));
    const uniqueHeadings = Array.from(new Set(headings)).filter((h) => !h.closest("#title-block-header"));

    const linkMap = new Map();

    uniqueHeadings.forEach((h, idx) => {
      if (!h.id) h.id = `studio-heading-${idx}`;
      const level = parseInt(h.tagName.slice(1), 10) || 1;
      const li = document.createElement("li");
      li.className = `level-${level}`;

      const a = document.createElement("a");
      a.href = `#${h.id}`;
      a.textContent = h.textContent.trim();
      a.addEventListener("click", (e) => {
        e.preventDefault();
        h.scrollIntoView({ behavior: "smooth", block: "start" });
      });

      li.appendChild(a);
      listEl.appendChild(li);
      linkMap.set(h, a);
    });

    observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            for (const a of linkMap.values()) a.classList.remove("active");
            const activeLink = linkMap.get(entry.target);
            if (activeLink) activeLink.classList.add("active");
          }
        }
      },
      { rootMargin: "-60px 0px -70% 0px", threshold: 0.1 }
    );

    for (const h of uniqueHeadings) observer.observe(h);
  }

  refresh();

  return {
    refresh,
    toggle() {
      document.body.classList.toggle("studio-sidebar-open");
    }
  };
}

export function createMetadataModal({ onSaveMetadata }) {
  const backdrop = document.createElement("div");
  backdrop.id = "studio-meta-backdrop";
  backdrop.innerHTML = `
    <div id="studio-meta-modal">
      <div class="modal-header">
        <strong>Document Metadata (YAML)</strong>
        <button type="button" class="meta-close">Close</button>
      </div>
      <form id="studio-meta-form">
        <label>Title <input type="text" name="title" /></label>
        <label>Subtitle <input type="text" name="subtitle" /></label>
        <label>Author <input type="text" name="author" /></label>
        <label>Affiliation <input type="text" name="affiliation" /></label>
        <label>Abstract <textarea name="abstract" rows="3"></textarea></label>
        <label>Bibliography <input type="text" name="bibliography" placeholder="references.bib" /></label>
        <label>CSL Style <input type="text" name="csl" placeholder="apa.csl" /></label>
        <label class="checkbox-row"><input type="checkbox" name="number-sections" /> Number sections</label>
        <label class="checkbox-row"><input type="checkbox" name="toc" /> Include Table of Contents</label>
      </form>
      <div class="modal-footer">
        <button type="button" class="meta-cancel">Cancel</button>
        <button type="button" class="meta-save studio-primary">Save &amp; Render</button>
      </div>
    </div>
  `;
  document.body.appendChild(backdrop);

  const form = backdrop.querySelector("#studio-meta-form");
  const close = () => backdrop.classList.remove("open");

  backdrop.querySelector(".meta-close").addEventListener("click", close);
  backdrop.querySelector(".meta-cancel").addEventListener("click", close);
  backdrop.querySelector(".meta-save").addEventListener("click", () => {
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
    close();
    onSaveMetadata(updates);
  });

  return {
    open(fields) {
      form.elements["title"].value = fields.title || "";
      form.elements["subtitle"].value = fields.subtitle || "";
      form.elements["author"].value = fields.author || "";
      form.elements["affiliation"].value = fields.affiliation || "";
      form.elements["abstract"].value = fields.abstract || "";
      form.elements["bibliography"].value = fields.bibliography || "";
      form.elements["csl"].value = fields.csl || "";
      form.elements["number-sections"].checked = fields["number-sections"] === "true";
      form.elements["toc"].checked = fields.toc === "true";
      backdrop.classList.add("open");
    }
  };
}

export function createSourceDrawer({ onSaveSource }) {
  const drawer = document.createElement("div");
  drawer.id = "studio-source-drawer";
  drawer.innerHTML = `
    <div class="drawer-header">
      <span>Raw .qmd Source (Ctrl+S to save &amp; render)</span>
      <div>
        <button type="button" class="source-save studio-primary">Save &amp; Render</button>
        <button type="button" class="source-close">Close</button>
      </div>
    </div>
    <textarea id="studio-source-textarea" spellcheck="false"></textarea>
  `;
  document.body.appendChild(drawer);

  const textarea = drawer.querySelector("#studio-source-textarea");
  const close = () => drawer.classList.remove("open");

  drawer.querySelector(".source-close").addEventListener("click", close);
  drawer.querySelector(".source-save").addEventListener("click", () => {
    onSaveSource(textarea.value);
  });

  textarea.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      e.stopPropagation();
      onSaveSource(textarea.value);
    }
  });

  return {
    open(qmdText) {
      textarea.value = qmdText;
      drawer.classList.add("open");
      textarea.focus();
    },
    close,
    isOpen: () => drawer.classList.contains("open")
  };
}
