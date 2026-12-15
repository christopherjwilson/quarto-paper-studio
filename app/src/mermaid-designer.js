// app/src/mermaid-designer.js
// Universal visual Mermaid flowchart & diagram designer for all Quarto (.qmd) documents.

export function ensureMermaidLib() {
  if (window.mermaid) return Promise.resolve(window.mermaid);
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "https://cdn.jsdelivr.net/npm/mermaid@11/dist/mermaid.min.js";
    s.onload = () => {
      window.mermaid.initialize({ startOnLoad: false, securityLevel: "loose" });
      resolve(window.mermaid);
    };
    s.onerror = () => reject(new Error("Failed to load Mermaid preview library."));
    document.head.appendChild(s);
  });
}

const parseNodeToken = (raw) => {
  const trimmed = raw.trim();
  const patterns = [
    { shape: "stadium", re: /^([A-Za-z0-9_]+)\(\[([\s\S]*?)\]\)$/ },
    { shape: "cylinder", re: /^([A-Za-z0-9_]+)\[\(([\s\S]*?)\)\]$/ },
    { shape: "circle", re: /^([A-Za-z0-9_]+)\(\(([\s\S]*?)\)\)$/ },
    { shape: "diamond", re: /^([A-Za-z0-9_]+)\{([\s\S]*?)\}$/ },
    { shape: "round", re: /^([A-Za-z0-9_]+)\(([\s\S]*?)\)$/ },
    { shape: "rect", re: /^([A-Za-z0-9_]+)\[([\s\S]*?)\]$/ }
  ];
  for (const p of patterns) {
    const m = trimmed.match(p.re);
    if (m) return { id: m[1], label: m[2].replace(/^"|"$/g, ""), shape: p.shape };
  }
  const idOnly = trimmed.match(/^([A-Za-z0-9_]+)$/);
  if (idOnly) return { id: idOnly[1], label: null, shape: "rect" };
  return null;
};

export function parseMermaidBlock(blockText) {
  const inner = String(blockText || "")
    .replace(/^```\{mermaid[^\}]*\}\r?\n?/, "")
    .replace(/\r?\n?```\s*$/, "");

  const state = {
    theme: "neutral",
    direction: "LR",
    scalePct: 100,
    viewportWidth: "auto",
    viewportHeight: "auto",
    align: "center",
    nodes: [],
    edges: [],
    rawFallback: false,
    rawCode: inner.trim()
  };

  const nodeMap = new Map();
  const upsertNode = (tok) => {
    if (!tok) return null;
    if (!nodeMap.has(tok.id)) {
      const entry = {
        id: tok.id,
        label: tok.label !== null ? tok.label : tok.id,
        shape: tok.shape || "rect",
        fill: "",
        stroke: "",
        color: ""
      };
      nodeMap.set(tok.id, entry);
      state.nodes.push(entry);
    } else {
      const existing = nodeMap.get(tok.id);
      if (tok.label !== null) existing.label = tok.label;
      if (tok.shape && tok.label !== null) existing.shape = tok.shape;
    }
    return tok.id;
  };

  for (const rawLine of inner.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;

    const scaleMatch = line.match(/^%%\|\s*scale:\s*(\d+)\s*$/);
    if (scaleMatch) {
      state.scalePct = parseInt(scaleMatch[1], 10) || 100;
      continue;
    }
    const widthMatch = line.match(/^%%\|\s*width:\s*([0-9.]+%|auto)\s*$/i);
    if (widthMatch) {
      state.viewportWidth = widthMatch[1];
      continue;
    }
    const heightMatch = line.match(/^%%\|\s*max-height:\s*([0-9.]+px|auto)\s*$/i);
    if (heightMatch) {
      state.viewportHeight = heightMatch[1];
      continue;
    }
    const alignMatch = line.match(/^%%\|\s*align:\s*(left|center|right)\s*$/i);
    if (alignMatch) {
      state.align = alignMatch[1].toLowerCase();
      continue;
    }
    if (line.startsWith("%%")) {
      const initMatch = line.match(/^%%\{\s*init:\s*(\{[\s\S]*?\})\s*\}%%/);
      if (initMatch) {
        try {
          const cfg = JSON.parse(initMatch[1].replace(/'/g, '"'));
          if (cfg.theme) state.theme = cfg.theme;
        } catch {}
      }
      continue;
    }
    const dirMatch = line.match(/^(?:flowchart|graph)\s+(TD|TB|LR|RL|BT)\b/i);
    if (dirMatch) {
      state.direction = dirMatch[1].toUpperCase() === "TB" ? "TD" : dirMatch[1].toUpperCase();
      continue;
    }
    const styleMatch = line.match(/^style\s+([A-Za-z0-9_]+)\s+(.+)$/);
    if (styleMatch) {
      const targetId = styleMatch[1];
      upsertNode({ id: targetId, label: null, shape: "rect" });
      const n = nodeMap.get(targetId);
      styleMatch[2].split(",").forEach((kv) => {
        const [k, v] = kv.split(":").map((s) => s.trim());
        if (k === "fill") n.fill = v;
        if (k === "stroke") n.stroke = v;
        if (k === "color") n.color = v;
      });
      continue;
    }
    const edgeMatch = line.match(/^(.+?)\s*(-->|-.->|==>|---)\s*(?:\|([^|]*)\|\s*)?(.+)$/);
    if (edgeMatch) {
      const fromTok = parseNodeToken(edgeMatch[1]);
      const arrowType = edgeMatch[2];
      const edgeLabel = (edgeMatch[3] || "").trim();
      const toTok = parseNodeToken(edgeMatch[4]);
      if (fromTok && toTok) {
        const fromId = upsertNode(fromTok);
        const toId = upsertNode(toTok);
        state.edges.push({ from: fromId, to: toId, type: arrowType, label: edgeLabel });
        continue;
      }
    }
    const singleTok = parseNodeToken(line);
    if (singleTok) {
      upsertNode(singleTok);
      continue;
    }
    state.rawFallback = true;
  }

  if (state.nodes.length === 0 && !state.rawFallback) {
    state.nodes.push(
      { id: "A", label: "Input", shape: "round", fill: "", stroke: "", color: "" },
      { id: "B", label: "Process", shape: "rect", fill: "", stroke: "", color: "" },
      { id: "C", label: "Outcome", shape: "stadium", fill: "", stroke: "", color: "" }
    );
    state.edges.push(
      { from: "A", to: "B", type: "-->", label: "" },
      { from: "B", to: "C", type: "-->", label: "" }
    );
  }
  return state;
}

const formatNodeSyntax = (n) => {
  const safeLabel = (n.label || n.id).replace(/"/g, "'");
  switch (n.shape) {
    case "round": return `${n.id}("${safeLabel}")`;
    case "stadium": return `${n.id}(["${safeLabel}"])`;
    case "diamond": return `${n.id}{"${safeLabel}"}`;
    case "circle": return `${n.id}(("${safeLabel}"))`;
    case "cylinder": return `${n.id}[("${safeLabel}")]`;
    default: return `${n.id}["${safeLabel}"]`;
  }
};

export function serializeMermaidState(state) {
  const pct = Number(state.scalePct) || 100;
  const vw = state.viewportWidth && state.viewportWidth !== "auto" ? state.viewportWidth : "";
  const vh = state.viewportHeight && state.viewportHeight !== "auto" ? state.viewportHeight : "";
  const al = state.align && state.align !== "center" ? state.align : "";
  const headers = [];
  if (pct !== 100) headers.push(`%%| scale: ${pct}`);
  if (vw) headers.push(`%%| width: ${vw}`);
  if (vh) headers.push(`%%| max-height: ${vh}`);
  if (al) headers.push(`%%| align: ${al}`);
  const headerBlock = headers.length ? `${headers.join("\n")}\n` : "";

  if (state.rawFallback) {
    const cleanedRaw = state.rawCode
      .replace(/^%%\|\s*(?:scale|width|max-height|align):.*\r?\n?/gm, "")
      .trim();
    return "```{mermaid}\n" + headerBlock + cleanedRaw + "\n```";
  }
  const out = [...headers];
  if (state.theme && state.theme !== "neutral") out.push(`%%{init: {'theme': '${state.theme}'}}%%`);
  out.push(`flowchart ${state.direction || "LR"}`);
  for (const n of state.nodes) out.push(`  ${formatNodeSyntax(n)}`);
  for (const e of state.edges) {
    if (!e.from || !e.to) continue;
    const lbl = e.label && e.label.trim() ? `|${e.label.trim().replace(/\|/g, "/")}| ` : "";
    out.push(`  ${e.from} ${e.type || "-->"} ${lbl}${e.to}`);
  }
  for (const n of state.nodes) {
    const styles = [];
    if (n.fill) styles.push(`fill:${n.fill}`);
    if (n.stroke) styles.push(`stroke:${n.stroke}`);
    if (n.color) styles.push(`color:${n.color}`);
    if (styles.length > 0) out.push(`  style ${n.id} ${styles.join(",")}`);
  }
  return "```{mermaid}\n" + out.join("\n") + "\n```";
}

export function findMermaidBlockAtPos(docText, pos) {
  const regex = /```\{mermaid[^\}]*\}[\s\S]*?```/g;
  let m;
  while ((m = regex.exec(docText)) !== null) {
    const from = m.index;
    const to = m.index + m[0].length;
    if (pos >= from && pos <= to) {
      return { from, to, blockText: m[0] };
    }
  }
  return null;
}

export async function openMermaidDesignerModal({ initialBlock = "", saveLabel = "Apply & Save", onSave }) {
  const state = parseMermaidBlock(initialBlock);
  document.getElementById("qps-mermaid-modal")?.remove();

  // Chrome colours use the app theme tokens (same pattern as the slide-theme
  // modal) so the designer follows the chosen light/dark preset instead of
  // always rendering dark. The preview canvas stays white, like the main
  // preview pane, so light Mermaid themes remain legible in dark app themes.
  const overlay = document.createElement("div");
  overlay.id = "qps-mermaid-modal";
  overlay.style.cssText = "position:fixed;inset:0;background:rgba(15, 23, 42, 0.45);z-index:20050;display:flex;align-items:center;justify-content:center;font-family:system-ui,sans-serif;color:var(--text, #1f2328);";

  const dialog = document.createElement("div");
  dialog.style.cssText = "background:var(--bg, #ffffff);border:1px solid var(--border, #d0d7de);border-radius:calc(12px * var(--ui-scale, 1));width:min(calc(1020px * var(--ui-scale, 1)),95vw);height:min(calc(700px * var(--ui-scale, 1)),90vh);display:flex;flex-direction:column;overflow:hidden;box-shadow:0 16px 48px rgba(0,0,0,0.6);";

  const topBar = document.createElement("div");
  topBar.style.cssText = "display:flex;justify-content:space-between;align-items:center;padding:calc(12px * var(--ui-scale, 1)) calc(16px * var(--ui-scale, 1));background:var(--surface, #f6f8fa);border-bottom:1px solid var(--border, #d0d7de);";
  topBar.innerHTML = '<strong style="font-size:calc(14px * var(--ui-scale, 1));">Diagram &amp; Arrow Designer (Mermaid)</strong>';

  const topBtns = document.createElement("div");
  topBtns.style.cssText = "display:flex;gap:calc(8px * var(--ui-scale, 1));";
  const cancelBtn = document.createElement("button");
  cancelBtn.type = "button";
  cancelBtn.textContent = "Cancel";
  cancelBtn.style.cssText = "background:var(--surface, #f6f8fa);color:var(--text, #1f2328);border:1px solid var(--border, #d0d7de);border-radius:calc(6px * var(--ui-scale, 1));padding:calc(6px * var(--ui-scale, 1)) calc(12px * var(--ui-scale, 1));cursor:pointer;font-size:calc(12px * var(--ui-scale, 1));";

  const saveBtn = document.createElement("button");
  saveBtn.type = "button";
  saveBtn.textContent = saveLabel;
  saveBtn.style.cssText = "background:var(--accent, #0969da);color:var(--on-accent, #ffffff);border:none;border-radius:calc(6px * var(--ui-scale, 1));padding:calc(6px * var(--ui-scale, 1)) calc(14px * var(--ui-scale, 1));cursor:pointer;font-size:calc(12px * var(--ui-scale, 1));font-weight:600;";

  topBtns.append(cancelBtn, saveBtn);
  topBar.appendChild(topBtns);

  const body = document.createElement("div");
  body.style.cssText = "display:grid;grid-template-columns:1.2fr 0.8fr;flex:1;overflow:hidden;";
  const leftPane = document.createElement("div");
  leftPane.style.cssText = "padding:calc(14px * var(--ui-scale, 1));overflow-y:auto;border-right:1px solid var(--border, #d0d7de);display:flex;flex-direction:column;gap:calc(14px * var(--ui-scale, 1));font-size:calc(12px * var(--ui-scale, 1));";
  const rightPane = document.createElement("div");
  rightPane.style.cssText = "padding:calc(14px * var(--ui-scale, 1));display:flex;flex-direction:column;gap:calc(10px * var(--ui-scale, 1));background:var(--bg, #ffffff);overflow:hidden;";
  const previewBox = document.createElement("div");
  previewBox.style.cssText = "flex:1;background:#ffffff;border:1px solid var(--border, #d0d7de);border-radius:calc(8px * var(--ui-scale, 1));padding:calc(12px * var(--ui-scale, 1));display:flex;align-items:center;justify-content:center;overflow:auto;color:#111;";
  const codePreview = document.createElement("textarea");
  codePreview.style.cssText = "height:calc(130px * var(--ui-scale, 1));background:var(--surface, #f6f8fa);color:var(--text, #1f2328);border:1px solid var(--border, #d0d7de);border-radius:calc(6px * var(--ui-scale, 1));padding:calc(8px * var(--ui-scale, 1));font-family:monospace;font-size:calc(11px * var(--ui-scale, 1));resize:none;";

  const renderLivePreview = async () => {
    const fenced = serializeMermaidState(state);
    codePreview.value = fenced;
    const innerCode = fenced
      .replace(/^```\{mermaid[^\}]*\}\r?\n?/, "")
      .replace(/\r?\n?```\s*$/, "")
      .replace(/^%%\|\s*(?:scale|width|max-height|align):.*\r?\n?/gm, "");
    try {
      const m = await ensureMermaidLib();
      const { svg } = await m.render("mprev_" + Date.now(), innerCode);
      previewBox.innerHTML = `<div id="mprev-viewport" style="width:${state.viewportWidth || "auto"};max-height:${state.viewportHeight || "none"};overflow:auto;text-align:${state.align || "center"};margin:${state.align === "left" ? "0 auto 0 0" : state.align === "right" ? "0 0 0 auto" : "0 auto"};">${svg}</div>`;
      const svgEl = previewBox.querySelector("svg");
      if (svgEl) svgEl.style.zoom = String((Number(state.scalePct) || 100) / 100);
    } catch (err) {
      previewBox.innerHTML = `<div style="color:var(--danger, #b42318);font-size:calc(12px * var(--ui-scale, 1));">Preview syntax error: ${err.message}</div>`;
    }
  };

  codePreview.addEventListener("input", () => {
    state.rawFallback = true;
    state.rawCode = codePreview.value.replace(/^```\{mermaid[^\}]*\}\r?\n?/, "").replace(/\r?\n?```\s*$/, "");
    renderLivePreview();
  });

  const rebuildControls = () => {
    leftPane.innerHTML = "";
    if (state.rawFallback) {
      const warn = document.createElement("div");
      warn.style.cssText = "background:var(--surface, #f6f8fa);padding:calc(10px * var(--ui-scale, 1));border-radius:calc(6px * var(--ui-scale, 1));line-height:1.4;";
      warn.textContent = "Editing in raw Mermaid syntax mode. Edit code on the right or reset to visual builder.";
      const resetBtn = document.createElement("button");
      resetBtn.type = "button";
      resetBtn.textContent = "Reset to Visual Flowchart Builder";
      resetBtn.style.cssText = "margin-top:calc(8px * var(--ui-scale, 1));background:var(--accent, #0969da);color:var(--on-accent, #ffffff);border:none;border-radius:calc(5px * var(--ui-scale, 1));padding:calc(5px * var(--ui-scale, 1)) calc(10px * var(--ui-scale, 1));cursor:pointer;font-size:calc(11px * var(--ui-scale, 1));";
      resetBtn.onclick = () => {
        state.rawFallback = false;
        rebuildControls();
        renderLivePreview();
      };
      warn.append(document.createElement("br"), resetBtn);
      leftPane.appendChild(warn);
      return;
    }

    const metaRow = document.createElement("div");
    metaRow.style.cssText = "display:flex;flex-wrap:wrap;gap:calc(12px * var(--ui-scale, 1));align-items:center;background:var(--surface, #f6f8fa);padding:calc(8px * var(--ui-scale, 1)) calc(10px * var(--ui-scale, 1));border-radius:calc(8px * var(--ui-scale, 1));";
    metaRow.innerHTML = `
      <label>Direction:
        <select id="m-dir" style="background:var(--bg, #ffffff);color:var(--text, #1f2328);border:1px solid var(--border, #d0d7de);border-radius:calc(4px * var(--ui-scale, 1));padding:calc(3px * var(--ui-scale, 1)) calc(6px * var(--ui-scale, 1));margin-left:calc(4px * var(--ui-scale, 1));">
          <option value="LR" ${state.direction === "LR" ? "selected" : ""}>Left → Right (LR)</option>
          <option value="TD" ${state.direction === "TD" ? "selected" : ""}>Top → Bottom (TD)</option>
          <option value="RL" ${state.direction === "RL" ? "selected" : ""}>Right → Left (RL)</option>
          <option value="BT" ${state.direction === "BT" ? "selected" : ""}>Bottom → Top (BT)</option>
        </select>
      </label>
      <label>Theme:
        <select id="m-theme" style="background:var(--bg, #ffffff);color:var(--text, #1f2328);border:1px solid var(--border, #d0d7de);border-radius:calc(4px * var(--ui-scale, 1));padding:calc(3px * var(--ui-scale, 1)) calc(6px * var(--ui-scale, 1));margin-left:calc(4px * var(--ui-scale, 1));">
          <option value="neutral" ${state.theme === "neutral" ? "selected" : ""}>Neutral</option>
          <option value="default" ${state.theme === "default" ? "selected" : ""}>Default</option>
          <option value="forest" ${state.theme === "forest" ? "selected" : ""}>Forest</option>
          <option value="base" ${state.theme === "base" ? "selected" : ""}>Base</option>
        </select>
      </label>
      <label style="display:inline-flex;align-items:center;gap:calc(6px * var(--ui-scale, 1));">Scale:
        <input id="m-scale" type="range" min="50" max="260" step="10" value="${state.scalePct}" style="width:calc(90px * var(--ui-scale, 1));cursor:pointer;accent-color:var(--accent, #0969da);">
        <span id="m-scale-val" style="font-family:monospace;min-width:calc(38px * var(--ui-scale, 1));color:var(--accent, #0969da);">${state.scalePct}%</span>
      </label>
      <label>Viewport Width:
        <select id="m-vw" style="background:var(--bg, #ffffff);color:var(--text, #1f2328);border:1px solid var(--border, #d0d7de);border-radius:calc(4px * var(--ui-scale, 1));padding:calc(3px * var(--ui-scale, 1)) calc(6px * var(--ui-scale, 1));margin-left:calc(4px * var(--ui-scale, 1));">
          <option value="auto" ${state.viewportWidth === "auto" ? "selected" : ""}>Auto</option>
          <option value="50%" ${state.viewportWidth === "50%" ? "selected" : ""}>50% (Half Slide)</option>
          <option value="70%" ${state.viewportWidth === "70%" ? "selected" : ""}>70%</option>
          <option value="85%" ${state.viewportWidth === "85%" ? "selected" : ""}>85%</option>
          <option value="100%" ${state.viewportWidth === "100%" ? "selected" : ""}>100% (Full Width)</option>
        </select>
      </label>
      <label>Max Height:
        <select id="m-vh" style="background:var(--bg, #ffffff);color:var(--text, #1f2328);border:1px solid var(--border, #d0d7de);border-radius:calc(4px * var(--ui-scale, 1));padding:calc(3px * var(--ui-scale, 1)) calc(6px * var(--ui-scale, 1));margin-left:calc(4px * var(--ui-scale, 1));">
          <option value="auto" ${state.viewportHeight === "auto" ? "selected" : ""}>Auto (Unbounded)</option>
          <option value="320px" ${state.viewportHeight === "320px" ? "selected" : ""}>320px (Compact)</option>
          <option value="440px" ${state.viewportHeight === "440px" ? "selected" : ""}>440px (Medium)</option>
          <option value="540px" ${state.viewportHeight === "540px" ? "selected" : ""}>540px (Tall Slide)</option>
          <option value="680px" ${state.viewportHeight === "680px" ? "selected" : ""}>680px (Full)</option>
        </select>
      </label>
      <label>Align:
        <select id="m-align" style="background:var(--bg, #ffffff);color:var(--text, #1f2328);border:1px solid var(--border, #d0d7de);border-radius:calc(4px * var(--ui-scale, 1));padding:calc(3px * var(--ui-scale, 1)) calc(6px * var(--ui-scale, 1));margin-left:calc(4px * var(--ui-scale, 1));">
          <option value="center" ${state.align === "center" ? "selected" : ""}>Center</option>
          <option value="left" ${state.align === "left" ? "selected" : ""}>Left</option>
          <option value="right" ${state.align === "right" ? "selected" : ""}>Right</option>
        </select>
      </label>
    `;
    leftPane.appendChild(metaRow);
    metaRow.querySelector("#m-dir").onchange = (e) => { state.direction = e.target.value; renderLivePreview(); };
    metaRow.querySelector("#m-theme").onchange = (e) => { state.theme = e.target.value; renderLivePreview(); };
    metaRow.querySelector("#m-vw").onchange = (e) => { state.viewportWidth = e.target.value; renderLivePreview(); };
    metaRow.querySelector("#m-vh").onchange = (e) => { state.viewportHeight = e.target.value; renderLivePreview(); };
    metaRow.querySelector("#m-align").onchange = (e) => { state.align = e.target.value; renderLivePreview(); };
    const scaleInput = metaRow.querySelector("#m-scale");
    const scaleLabel = metaRow.querySelector("#m-scale-val");
    scaleInput.oninput = (e) => {
      state.scalePct = parseInt(e.target.value, 10);
      scaleLabel.textContent = `${state.scalePct}%`;
      renderLivePreview();
    };

    const nodeHeader = document.createElement("div");
    nodeHeader.style.cssText = "display:flex;justify-content:space-between;align-items:center;";
    nodeHeader.innerHTML = "<strong>Nodes (Shapes &amp; Colors)</strong>";
    const addNodeBtn = document.createElement("button");
    addNodeBtn.type = "button";
    addNodeBtn.textContent = "+ Add Node";
    addNodeBtn.style.cssText = "background:var(--success, #1f7350);color:var(--on-accent, #ffffff);border:none;border-radius:calc(5px * var(--ui-scale, 1));padding:calc(4px * var(--ui-scale, 1)) calc(9px * var(--ui-scale, 1));cursor:pointer;font-size:calc(11px * var(--ui-scale, 1));font-weight:600;";
    addNodeBtn.onclick = () => {
      let idx = state.nodes.length + 1;
      let nextId = "N" + idx;
      while (state.nodes.some((n) => n.id === nextId)) { idx++; nextId = "N" + idx; }
      state.nodes.push({ id: nextId, label: `Step ${idx}`, shape: "rect", fill: "", stroke: "", color: "" });
      rebuildControls();
      renderLivePreview();
    };
    nodeHeader.appendChild(addNodeBtn);
    leftPane.appendChild(nodeHeader);

    state.nodes.forEach((n, nIdx) => {
      const row = document.createElement("div");
      row.style.cssText = "display:grid;grid-template-columns:calc(42px * var(--ui-scale, 1)) 1fr calc(105px * var(--ui-scale, 1)) calc(26px * var(--ui-scale, 1)) calc(26px * var(--ui-scale, 1)) calc(26px * var(--ui-scale, 1)) calc(24px * var(--ui-scale, 1));gap:calc(5px * var(--ui-scale, 1));align-items:center;background:var(--surface, #f6f8fa);padding:calc(6px * var(--ui-scale, 1)) calc(8px * var(--ui-scale, 1));border-radius:calc(6px * var(--ui-scale, 1));";
      const idBadge = document.createElement("span");
      idBadge.textContent = n.id;
      idBadge.style.cssText = "font-family:monospace;font-weight:700;color:var(--accent, #0969da);";

      const lblInput = document.createElement("input");
      lblInput.type = "text";
      lblInput.value = n.label;
      lblInput.style.cssText = "background:var(--bg, #ffffff);color:var(--text, #1f2328);border:1px solid var(--border, #d0d7de);border-radius:calc(4px * var(--ui-scale, 1));padding:calc(4px * var(--ui-scale, 1)) calc(6px * var(--ui-scale, 1));font-size:calc(12px * var(--ui-scale, 1));width:100%;box-sizing:border-box;";
      lblInput.oninput = () => { n.label = lblInput.value; renderLivePreview(); };

      const shapeSel = document.createElement("select");
      shapeSel.style.cssText = "background:var(--bg, #ffffff);color:var(--text, #1f2328);border:1px solid var(--border, #d0d7de);border-radius:calc(4px * var(--ui-scale, 1));padding:calc(4px * var(--ui-scale, 1));font-size:calc(11px * var(--ui-scale, 1));";
      [["rect", "Box [ ]"], ["round", "Rounded ( )"], ["stadium", "Pill ([ ])"], ["diamond", "Decision { }"], ["circle", "Circle (( ))"], ["cylinder", "Database [( )]"]].forEach(([val, txt]) => {
        const opt = document.createElement("option");
        opt.value = val;
        opt.textContent = txt;
        if (n.shape === val) opt.selected = true;
        shapeSel.appendChild(opt);
      });
      shapeSel.onchange = () => { n.shape = shapeSel.value; renderLivePreview(); };

      const makePicker = (title, initial, onPick) => {
        const p = document.createElement("input");
        p.type = "color";
        p.title = title;
        p.value = initial;
        p.style.cssText = "width:calc(24px * var(--ui-scale, 1));height:calc(24px * var(--ui-scale, 1));border:none;background:none;cursor:pointer;padding:0;";
        p.oninput = () => { onPick(p.value); renderLivePreview(); };
        return p;
      };

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.textContent = "×";
      delBtn.style.cssText = "background:var(--danger, #b42318);color:var(--on-accent, #ffffff);border:none;border-radius:calc(4px * var(--ui-scale, 1));height:calc(24px * var(--ui-scale, 1));cursor:pointer;font-weight:700;";
      delBtn.onclick = () => {
        const removedId = n.id;
        state.nodes.splice(nIdx, 1);
        state.edges = state.edges.filter((e) => e.from !== removedId && e.to !== removedId);
        rebuildControls();
        renderLivePreview();
      };

      row.append(
        idBadge,
        lblInput,
        shapeSel,
        makePicker("Fill", n.fill || "#e0f2fe", (v) => (n.fill = v)),
        makePicker("Border", n.stroke || "#0284c7", (v) => (n.stroke = v)),
        makePicker("Text", n.color || "#0f172a", (v) => (n.color = v)),
        delBtn
      );
      leftPane.appendChild(row);
    });

    const edgeHeader = document.createElement("div");
    edgeHeader.style.cssText = "display:flex;justify-content:space-between;align-items:center;margin-top:calc(4px * var(--ui-scale, 1));";
    edgeHeader.innerHTML = "<strong>Arrows &amp; Connections</strong>";
    const addEdgeBtn = document.createElement("button");
    addEdgeBtn.type = "button";
    addEdgeBtn.textContent = "+ Add Arrow";
    addEdgeBtn.style.cssText = "background:var(--success, #1f7350);color:var(--on-accent, #ffffff);border:none;border-radius:calc(5px * var(--ui-scale, 1));padding:calc(4px * var(--ui-scale, 1)) calc(9px * var(--ui-scale, 1));cursor:pointer;font-size:calc(11px * var(--ui-scale, 1));font-weight:600;";
    addEdgeBtn.onclick = () => {
      if (state.nodes.length < 2) return;
      state.edges.push({ from: state.nodes[0].id, to: state.nodes[state.nodes.length - 1].id, type: "-->", label: "" });
      rebuildControls();
      renderLivePreview();
    };
    edgeHeader.appendChild(addEdgeBtn);
    leftPane.appendChild(edgeHeader);

    state.edges.forEach((edge, eIdx) => {
      const row = document.createElement("div");
      row.style.cssText = "display:grid;grid-template-columns:1fr calc(94px * var(--ui-scale, 1)) 1fr 1fr calc(24px * var(--ui-scale, 1));gap:calc(5px * var(--ui-scale, 1));align-items:center;background:var(--surface, #f6f8fa);padding:calc(6px * var(--ui-scale, 1)) calc(8px * var(--ui-scale, 1));border-radius:calc(6px * var(--ui-scale, 1));";
      const makeNodeSel = (curId, onChange) => {
        const sel = document.createElement("select");
        sel.style.cssText = "background:var(--bg, #ffffff);color:var(--text, #1f2328);border:1px solid var(--border, #d0d7de);border-radius:calc(4px * var(--ui-scale, 1));padding:calc(4px * var(--ui-scale, 1));font-size:calc(11px * var(--ui-scale, 1));width:100%;";
        state.nodes.forEach((nd) => {
          const opt = document.createElement("option");
          opt.value = nd.id;
          opt.textContent = `${nd.id}: ${nd.label}`;
          if (nd.id === curId) opt.selected = true;
          sel.appendChild(opt);
        });
        sel.onchange = () => onChange(sel.value);
        return sel;
      };
      const typeSel = document.createElement("select");
      typeSel.style.cssText = "background:var(--bg, #ffffff);color:var(--text, #1f2328);border:1px solid var(--border, #d0d7de);border-radius:calc(4px * var(--ui-scale, 1));padding:calc(4px * var(--ui-scale, 1));font-size:calc(11px * var(--ui-scale, 1));";
      [["-->", "Solid →"], ["-.->", "Dashed ⇢"], ["==>", "Thick ⇒"], ["---", "Line —"]].forEach(([v, t]) => {
        const opt = document.createElement("option");
        opt.value = v;
        opt.textContent = t;
        if (edge.type === v) opt.selected = true;
        typeSel.appendChild(opt);
      });
      typeSel.onchange = () => { edge.type = typeSel.value; renderLivePreview(); };

      const edgeLbl = document.createElement("input");
      edgeLbl.type = "text";
      edgeLbl.value = edge.label || "";
      edgeLbl.placeholder = "Arrow label";
      edgeLbl.style.cssText = "background:var(--bg, #ffffff);color:var(--text, #1f2328);border:1px solid var(--border, #d0d7de);border-radius:calc(4px * var(--ui-scale, 1));padding:calc(4px * var(--ui-scale, 1)) calc(6px * var(--ui-scale, 1));font-size:calc(11px * var(--ui-scale, 1));width:100%;box-sizing:border-box;";
      edgeLbl.oninput = () => { edge.label = edgeLbl.value; renderLivePreview(); };

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.textContent = "×";
      delBtn.style.cssText = "background:var(--danger, #b42318);color:var(--on-accent, #ffffff);border:none;border-radius:calc(4px * var(--ui-scale, 1));height:calc(24px * var(--ui-scale, 1));cursor:pointer;font-weight:700;";
      delBtn.onclick = () => { state.edges.splice(eIdx, 1); rebuildControls(); renderLivePreview(); };

      row.append(makeNodeSel(edge.from, (v) => { edge.from = v; renderLivePreview(); }), typeSel, makeNodeSel(edge.to, (v) => { edge.to = v; renderLivePreview(); }), edgeLbl, delBtn);
      leftPane.appendChild(row);
    });
  };

  rightPane.append(previewBox, codePreview);
  body.append(leftPane, rightPane);
  dialog.append(topBar, body);
  overlay.appendChild(dialog);
  document.body.appendChild(overlay);

  cancelBtn.onclick = () => overlay.remove();
  overlay.onclick = (e) => { if (e.target === overlay) overlay.remove(); };
  saveBtn.onclick = async () => {
    const updatedFenced = serializeMermaidState(state);
    overlay.remove();
    if (onSave) await onSave(updatedFenced);
  };

  rebuildControls();
  await renderLivePreview();
}
