// app/src/slide-mermaid.js
// Slide-specific hover overlay & quick scale controls backed by universal mermaid-designer.js.

import { ensureMermaidLib, parseMermaidBlock, serializeMermaidState, openMermaidDesignerModal } from "./mermaid-designer.js";

export function createSlideMermaid(ctx) {
  const hideOverlayBar = () => {
    const bar = document.getElementById("qps-mermaid-overlay-bar");
    if (bar) bar.style.display = "none";
  };

  const deleteDiagram = async (slideIdx, mermaidIdx) => {
    const qmd = ctx.getQmd();
    const parsed = ctx.splitSlides(qmd);
    if (!parsed.slides[slideIdx]) return;
    let counter = 0;
    parsed.slides[slideIdx] = parsed.slides[slideIdx]
      .replace(/```\{mermaid[^\}]*\}[\s\S]*?```\n?/g, (full) => (counter++ === mermaidIdx ? "" : full))
      .trim();
    hideOverlayBar();
    await ctx.saveQmd(`${parsed.frontmatter}\n${parsed.slides.join("\n\n")}\n`, { autoRender: true });
  };

  const applyViewportToContainer = async (container, blockText, slideIdx = 0, mIdx = 0) => {
    if (!container || !blockText) return;
    const st = parseMermaidBlock(blockText);
    const scale = (Number(st.scalePct) || 100) / 100;
    container.style.width = st.viewportWidth && st.viewportWidth !== "auto" ? st.viewportWidth : "100%";
    if (st.viewportHeight && st.viewportHeight !== "auto") {
      container.style.maxHeight = st.viewportHeight;
      container.style.overflowY = "auto";
      container.style.overflowX = "auto";
    } else {
      container.style.maxHeight = "";
      container.style.overflow = "visible";
    }
    container.style.textAlign = st.align || "center";
    container.style.margin = st.align === "left" ? "0 auto 0 0" : st.align === "right" ? "0 0 0 auto" : "0 auto";

    // Re-render while visible so Mermaid measures true label widths instead of hidden-slide 0px widths
    if (!container.dataset.qpsMermaidRerendered) {
      container.dataset.qpsMermaidRerendered = "1";
      const innerCode = serializeMermaidState(st)
        .replace(/^```\{mermaid[^\}]*\}\r?\n?/, "")
        .replace(/\r?\n?```\s*$/, "")
        .replace(/^%%\|\s*(?:scale|width|max-height|align):.*\r?\n?/gm, "");
      try {
        const m = await ensureMermaidLib();
        const { svg } = await m.render(`qps_s${slideIdx}_m${mIdx}_${Date.now()}`, innerCode);
        const targetHost = container.querySelector(".cell-output-display") || container;
        targetHost.innerHTML = svg;
      } catch {}
    }

    const svg = container.querySelector("svg") || (container.tagName?.toLowerCase() === "svg" ? container : null);
    if (svg) {
      svg.style.zoom = String(scale);
      svg.style.overflow = "visible";
    }
  };

  const stepDiagramScale = async (slideIdx, mermaidIdx, deltaPct) => {
    const qmd = ctx.getQmd();
    const parsed = ctx.splitSlides(qmd);
    if (!parsed.slides[slideIdx]) return;
    let counter = 0;
    parsed.slides[slideIdx] = parsed.slides[slideIdx].replace(
      /```\{mermaid[^\}]*\}[\s\S]*?```/g,
      (full) => {
        if (counter++ !== mermaidIdx) return full;
        const st = parseMermaidBlock(full);
        st.scalePct = Math.min(260, Math.max(50, (Number(st.scalePct) || 100) + deltaPct));
        return serializeMermaidState(st);
      }
    );
    await ctx.saveQmd(`${parsed.frontmatter}\n${parsed.slides.join("\n\n")}\n`);
  };

  const cycleDiagramViewport = async (slideIdx, mermaidIdx) => {
    const presets = [
      { viewportWidth: "auto", viewportHeight: "auto" },
      { viewportWidth: "100%", viewportHeight: "520px" },
      { viewportWidth: "85%", viewportHeight: "420px" },
      { viewportWidth: "65%", viewportHeight: "340px" }
    ];
    const qmd = ctx.getQmd();
    const parsed = ctx.splitSlides(qmd);
    if (!parsed.slides[slideIdx]) return;
    let counter = 0;
    parsed.slides[slideIdx] = parsed.slides[slideIdx].replace(
      /```\{mermaid[^\}]*\}[\s\S]*?```/g,
      (full) => {
        if (counter++ !== mermaidIdx) return full;
        const st = parseMermaidBlock(full);
        const curIdx = presets.findIndex(
          (p) => p.viewportWidth === (st.viewportWidth || "auto") && p.viewportHeight === (st.viewportHeight || "auto")
        );
        const next = presets[(curIdx + 1) % presets.length];
        st.viewportWidth = next.viewportWidth;
        st.viewportHeight = next.viewportHeight;
        return serializeMermaidState(st);
      }
    );
    await ctx.saveQmd(`${parsed.frontmatter}\n${parsed.slides.join("\n\n")}\n`);
  };

  const openEditor = async (slideIdx, mermaidIdx) => {
    const qmd = ctx.getQmd();
    const { slides } = ctx.splitSlides(qmd);
    if (!slides[slideIdx]) return;
    const blocks = slides[slideIdx].match(/```\{mermaid[^\}]*\}[\s\S]*?```/g) || [];
    const targetBlock = blocks[mermaidIdx];
    if (!targetBlock) return;

    await openMermaidDesignerModal({
      initialBlock: targetBlock,
      saveLabel: "Apply & Save to Slide",
      async onSave(updatedFenced) {
        const parsed = ctx.splitSlides(ctx.getQmd());
        if (!parsed.slides[slideIdx]) return;
        let counter = 0;
        parsed.slides[slideIdx] = parsed.slides[slideIdx].replace(/```\{mermaid[^\}]*\}[\s\S]*?```/g, (full) =>
          counter++ === mermaidIdx ? updatedFenced : full
        );
        hideOverlayBar();
        await ctx.saveQmd(`${parsed.frontmatter}\n${parsed.slides.join("\n\n")}\n`);
      }
    });
  };

  const ensureOverlayBar = () => {
    let bar = document.getElementById("qps-mermaid-overlay-bar");
    if (bar) return bar;
    bar = document.createElement("div");
    bar.id = "qps-mermaid-overlay-bar";
    bar.style.cssText = "position:fixed;z-index:10020;display:none;gap:6px;background:#18181f;border:2px solid #2563eb;border-radius:8px;padding:4px 8px;box-shadow:0 6px 20px rgba(0,0,0,0.45);font-family:system-ui,sans-serif;font-size:12px;align-items:center;";
    bar.innerHTML = `
      <button type="button" id="qps-mermaid-zoom-out" title="Shrink (-20%)" style="background:#2e2e38;color:#fff;border:1px solid #444;border-radius:5px;padding:4px 8px;cursor:pointer;font-weight:700;">−</button>
      <button type="button" id="qps-mermaid-zoom-in" title="Enlarge (+20%)" style="background:#2e2e38;color:#fff;border:1px solid #444;border-radius:5px;padding:4px 8px;cursor:pointer;font-weight:700;">+</button>
      <button type="button" id="qps-mermaid-vp" title="Cycle Viewport Bounds (Auto / 520px / 420px / 340px)" style="background:#2e2e38;color:#93c5fd;border:1px solid #444;border-radius:5px;padding:4px 8px;cursor:pointer;font-weight:600;">Viewport</button>
      <button type="button" id="qps-mermaid-edit" style="background:#2563eb;color:#fff;border:none;border-radius:5px;padding:4px 10px;cursor:pointer;font-weight:600;">Edit Diagram</button>
      <button type="button" id="qps-mermaid-del" style="background:#dc2626;color:#fff;border:none;border-radius:5px;padding:4px 10px;cursor:pointer;font-weight:600;">Delete</button>
    `;
    document.body.appendChild(bar);
    return bar;
  };

  const showOverlayBarFor = (container, iframeEl, slideIdx, mermaidIdx) => {
    if (!document.body.classList.contains("mode-slides")) return;
    const bar = ensureOverlayBar();
    const iframeRect = iframeEl.getBoundingClientRect();
    const rect = container.getBoundingClientRect();
    bar.style.display = "inline-flex";
    bar.style.top = `${Math.max(48, iframeRect.top + rect.top - 14)}px`; bar.style.left = `${Math.max(220, iframeRect.left + rect.right - 210)}px`;

    document.getElementById("qps-mermaid-zoom-out").onclick = (e) => { e.stopPropagation(); stepDiagramScale(slideIdx, mermaidIdx, -20); };
    document.getElementById("qps-mermaid-zoom-in").onclick = (e) => { e.stopPropagation(); stepDiagramScale(slideIdx, mermaidIdx, 20); };
    document.getElementById("qps-mermaid-vp").onclick = (e) => { e.stopPropagation(); cycleDiagramViewport(slideIdx, mermaidIdx); };
    document.getElementById("qps-mermaid-edit").onclick = (e) => { e.stopPropagation(); openEditor(slideIdx, mermaidIdx); };
    document.getElementById("qps-mermaid-del").onclick = (e) => { e.stopPropagation(); deleteDiagram(slideIdx, mermaidIdx); };
  };

  const bindSection = (sec, iframeEl, slideIdx) => {
    const cellMatches = Array.from(sec.querySelectorAll(".cell")).filter((cell) => {
      if (cell.querySelector("pre.sourceCode, code.sourceCode, img")) return false;
      return Boolean(cell.querySelector("svg, pre.mermaid, div.mermaid, iframe"));
    });
    const inlineMatches = Array.from(
      sec.querySelectorAll('svg[id^="mermaid-"], svg.flowchart, pre.mermaid, div.mermaid')
    ).filter((el) => !el.closest(".cell") && !el.parentElement.closest('svg[id^="mermaid-"], svg.flowchart, pre.mermaid, div.mermaid'));

    const slideBlocks = (ctx.splitSlides(ctx.getQmd()).slides[slideIdx] || "").match(/```\{mermaid[^\}]*\}[\s\S]*?```/g) || [];
    [...cellMatches, ...inlineMatches].forEach((container, mIdx) => {
      if (slideBlocks[mIdx]) applyViewportToContainer(container, slideBlocks[mIdx], slideIdx, mIdx);
      if (container.dataset.qpsMermaidBound) return;
      container.dataset.qpsMermaidBound = "1";
      container.style.cursor = "pointer";
      container.addEventListener("mouseenter", () => showOverlayBarFor(container, iframeEl, slideIdx, mIdx));
      container.addEventListener("click", (e) => {
        e.stopPropagation();
        showOverlayBarFor(container, iframeEl, slideIdx, mIdx);
      });
    });
  };

  const insertDefault = async () => {
    await openMermaidDesignerModal({
      initialBlock: "",
      saveLabel: "Insert Diagram into Slide",
      async onSave(fencedBlock) {
        await ctx.insertIntoCurrentSlide(fencedBlock);
      }
    });
  };

  return { hideOverlayBar, bindSection, openEditor, insertDefault };
}
