// app/src/outline.js
// Parses #, ##, ### headings from the CodeMirror document (skipping YAML and fenced code blocks).

export function parseOutlineHeadings(doc) {
  const headings = [];
  let inYaml = doc.lines >= 2 && doc.line(1).text.trim() === "---";
  let inFence = false;
  let fenceCloseRe = null;

  for (let i = 1; i <= doc.lines; i++) {
    const line = doc.line(i);
    const text = line.text;

    if (inYaml) {
      if (i > 1 && text.trim() === "---") inYaml = false;
      continue;
    }

    if (!inFence) {
      const fenceMatch = text.match(/^(`{3,}|~{3,})/);
      if (fenceMatch) {
        inFence = true;
        fenceCloseRe = new RegExp(`^${fenceMatch[1][0]}{${fenceMatch[1].length},}\\s*$`);
        continue;
      }

      const hMatch = text.match(/^(#{1,3})\s+(.+?)\s*$/);
      if (hMatch) {
        const level = hMatch[1].length;
        // Strip trailing {#sec-... .class} attributes for cleaner sidebar labels
        const label = hMatch[2].replace(/\s*\{[^}]+\}\s*$/, "").trim();
        headings.push({ level, label, lineNumber: i, from: line.from });
      }
    } else if (fenceCloseRe.test(text)) {
      inFence = false;
      fenceCloseRe = null;
    }
  }

  return headings;
}

export function createOutlineController({ sidebarEl, listEl, toggleBtn, getView }) {
  let currentHeadings = [];

  toggleBtn.addEventListener("click", () => {
    sidebarEl.classList.toggle("hidden");
  });

  function render() {
    const view = getView();
    if (!view) return;

    currentHeadings = parseOutlineHeadings(view.state.doc);
    listEl.innerHTML = "";

    if (currentHeadings.length === 0) {
      const li = document.createElement("li");
      li.className = "outline-empty";
      li.textContent = "No headings found";
      listEl.appendChild(li);
      return;
    }

    for (const h of currentHeadings) {
      const li = document.createElement("li");
      li.className = `outline-item level-${h.level}`;
      li.dataset.from = String(h.from);

      const btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = h.label;
      btn.addEventListener("click", () => {
        const v = getView();
        if (!v) return;
        v.dispatch({
          selection: { anchor: h.from },
          scrollIntoView: true
        });
        v.focus();
      });

      li.appendChild(btn);
      listEl.appendChild(li);
    }

    highlightActive();
  }

  function highlightActive() {
    const view = getView();
    if (!view || currentHeadings.length === 0) return;

    const cursorPos = view.state.selection.main.head;
    let activeFrom = -1;
    for (const h of currentHeadings) {
      if (h.from <= cursorPos) activeFrom = h.from;
      else break;
    }

    for (const li of listEl.children) {
      li.classList.toggle("active", Number(li.dataset.from) === activeFrom);
    }
  }

  return { render, highlightActive };
}
