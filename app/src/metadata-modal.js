// app/src/metadata-modal.js
// Modal dialog for editing top-level YAML frontmatter fields.

export function createMetadataModal({ onSave }) {
  const backdrop = document.createElement("div");
  backdrop.id = "meta-backdrop";
  backdrop.innerHTML = `
    <div id="meta-modal">
      <div class="modal-header">
        <strong>Document Metadata (YAML)</strong>
        <button type="button" class="meta-close">Close</button>
      </div>
      <form id="meta-form">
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
        <button type="button" class="meta-save primary">Apply &amp; Save</button>
      </div>
    </div>
  `;
  document.body.appendChild(backdrop);

  const form = backdrop.querySelector("#meta-form");
  const close = () => backdrop.classList.remove("open");

  backdrop.querySelector(".meta-close").addEventListener("click", close);
  backdrop.querySelector(".meta-cancel").addEventListener("click", close);
  backdrop.addEventListener("click", (e) => {
    if (e.target === backdrop) close();
  });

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
    onSave(updates);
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
