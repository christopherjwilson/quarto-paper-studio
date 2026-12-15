// app/src/slide-image.js
// Native drag-to-move and corner-resize gizmo for images inside the Slide Editor iframe.

import { isPlaceholderImage, unwrapMarkdownDest } from "./qmd-utils.js";

// Remove the fenced code chunk that generated a rendered figure from a
// slide's Markdown. Matching, in order: chunk label derived from the
// figure filename ("<label>-<n>.png"), then fig-cap caption text, then —
// only when the slide has exactly one executable chunk — by elimination.
// Returns the new slide source, or null when no chunk matches confidently
// (caller should decline rather than guess and delete the wrong chunk).
export function removeRenderedFigureChunk(slideSource, { src = "", caption = "" } = {}) {
  const lines = String(slideSource || "").split("\n");
  const chunks = [];
  let plainFence = false;
  let chunk = null;

  const headerLabel = (headerLine) => {
    const braces = headerLine.match(/\{([^}]*)\}/);
    if (!braces) return null;
    const rest = braces[1].replace(/^\s*[A-Za-z0-9_-]+/, "").replace(/^\s*,?\s*/, "");
    return /^[A-Za-z0-9_.\-]+$/.test(rest) ? rest : null;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (plainFence) {
      if (/^\s*```+\s*$/.test(line)) plainFence = false;
      continue;
    }
    if (chunk) {
      if (/^\s*```+\s*$/.test(line)) {
        chunk.end = i;
        chunks.push(chunk);
        chunk = null;
        continue;
      }
      const labelMatch = line.match(/^\s*#\|\s*label:\s*["']?([A-Za-z0-9_.\-]+)["']?\s*$/);
      if (labelMatch && !chunk.label) chunk.label = labelMatch[1];
      const capMatch = line.match(/^\s*#\|\s*fig-cap:\s*(.+?)\s*$/);
      if (capMatch && !chunk.figCap) {
        let cap = capMatch[1];
        try {
          if (cap.startsWith('"')) cap = JSON.parse(cap);
        } catch {}
        chunk.figCap = cap.replace(/^["']|["']$/g, "").trim();
      }
      continue;
    }
    if (/^\s*```+\{\s*[A-Za-z0-9_-]+/.test(line)) {
      chunk = { start: i, end: -1, label: headerLabel(line), figCap: null };
    } else if (/^\s*```+/.test(line)) {
      plainFence = true;
    }
  }
  if (chunk) {
    chunk.end = lines.length - 1;
    chunks.push(chunk);
  }
  if (!chunks.length) return null;

  let srcLabel = "";
  try {
    srcLabel = decodeURIComponent(String(src).split(/[?#]/)[0].split("/").pop() || "")
      .replace(/\.[A-Za-z0-9]+$/, "")
      .replace(/-\d+(-\d+)?$/, "");
  } catch {}

  const normCap = (s) =>
    String(s || "")
      .replace(/^(Figure|Table)\s+\d+:\s*/i, "")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase();
  const captionNorm = normCap(caption);

  let target = (srcLabel && chunks.find((c) => c.label && c.label === srcLabel)) || null;
  if (!target && captionNorm) {
    target = chunks.find((c) => c.figCap && normCap(c.figCap) === captionNorm) || null;
  }
  if (!target && chunks.length === 1) target = chunks[0];
  if (!target) return null;

  lines.splice(target.start, target.end - target.start + 1);
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

export function createSlideImageController(ctx) {
  let activeImg = null;
  let activeSlideIdx = -1;
  let activeImgIdx = -1;
  let gizmoEl = null;

  // The gizmo lives in the preview iframe document, where the parent's
  // --ui-scale custom property does not inherit. Mirror it onto the iframe
  // root so the gizmo's calc(... * var(--ui-scale, 1)) sizes resolve.
  const syncUiScaleVar = (doc) => {
    const scale = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--ui-scale")) || 1;
    doc.documentElement.style.setProperty("--ui-scale", String(scale));
  };

  const replaceNthImageInSlide = (slideSource, targetIdx, replacerFn) => {
    const lines = slideSource.split("\n");
    let inFence = false;
    let count = 0;
    const imgRegex = /!\[([^\]]*)\]\(([^)]+)\)(\{[^}]*\})?/g;

    for (let i = 0; i < lines.length; i++) {
      if (/^\s*```/.test(lines[i])) {
        inFence = !inFence;
        continue;
      }
      if (inFence) continue;

      lines[i] = lines[i].replace(imgRegex, (full, alt, src, attrBlock = "") => {
        if (count++ !== targetIdx) return full;
        return replacerFn(full, alt, src, attrBlock);
      });
    }
    return lines.join("\n");
  };

  // Normalise a Markdown destination or a rendered <img> src for comparison:
  // Reveal percent-encodes spaces etc. in data-src, and paths may carry a
  // leading ./ or / depending on how the preview URL was built.
  const normalizeImageSrc = (src) => {
    let s = unwrapMarkdownDest(src).trim();
    s = s.split(/[?#]/)[0];
    try {
      s = decodeURIComponent(s);
    } catch {}
    return s.replace(/\\/g, "/").replace(/^\.\//, "").replace(/^\/+/, "");
  };

  // Markdown image destinations in a slide, in source order, fence-aware —
  // the same enumeration replaceNthImageInSlide() indexes into. Figures a
  // code chunk generates at render time (<base>_files/figure-<format>/…)
  // have no entry here, which is how they are told apart from real images.
  const markdownImageSrcs = (slideSource) => {
    const srcs = [];
    let inFence = false;
    for (const line of String(slideSource || "").split("\n")) {
      if (/^\s*```/.test(line)) {
        inFence = !inFence;
        continue;
      }
      if (inFence) continue;
      for (const m of line.matchAll(/!\[([^\]]*)\]\(([^)]+)\)(\{[^}]*\})?/g)) {
        // Drop an optional quoted title; keep unquoted paths with spaces intact.
        const raw = unwrapMarkdownDest(m[2]).replace(/\s+(?:"[^"]*"|'[^']*')\s*$/, "");
        srcs.push(normalizeImageSrc(raw));
      }
    }
    return srcs;
  };

  const isRenderedFigureSrc = (normalizedSrc) =>
    /(?:^|\/)figure-[^/]+\//.test(normalizedSrc) || /(?:^|\/)[^/]+_files\//.test(normalizedSrc);

  const mergeAbsoluteAttrs = (existingAttrBlock, { top, left, width }) => {
    const inner = existingAttrBlock
      ? existingAttrBlock.replace(/^\{|\}$/g, "").trim()
      : "";
    const cleaned = inner
      .replace(/(?:^|\s)\.absolute\b/g, " ")
      .replace(/(?:^|\s)(?:top|left|width|height)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s}]+)/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    const extra = cleaned ? ` ${cleaned}` : "";
    return `{.absolute top="${Math.round(top)}" left="${Math.round(left)}" width="${Math.round(width)}"${extra}}`;
  };

  const persistImageGeometry = async (slideIdx, imgIdx, geom) => {
    const { frontmatter, slides } = ctx.splitSlides(ctx.getQmd());
    if (!slides[slideIdx]) return;
    const nextSlide = replaceNthImageInSlide(slides[slideIdx], imgIdx, (_full, alt, src, attrBlock) => {
      const nextAttrs = mergeAbsoluteAttrs(attrBlock, geom);
      return `![${alt}](${src})${nextAttrs}`;
    });
    if (nextSlide !== slides[slideIdx]) {
      slides[slideIdx] = nextSlide;
      await ctx.saveQmd(`${frontmatter}\n${slides.join("\n\n")}\n`);
    }
  };

  // Swap the image file in place, keeping its alt text (so a real caption
  // or {#fig-…} label survives) and its attribute block ({.absolute …},
  // width, …). Pass newAlt explicitly to replace the alt text too.
  const replaceImageAt = async (slideIdx, imgIdx, newSrc, newAlt) => {
    const { frontmatter, slides } = ctx.splitSlides(ctx.getQmd());
    if (!slides[slideIdx]) return false;
    const nextSlide = replaceNthImageInSlide(slides[slideIdx], imgIdx, (_full, alt, _src, attrBlock = "") => {
      const finalAlt = newAlt === undefined ? alt : newAlt;
      return `![${finalAlt}](${newSrc})${attrBlock || ""}`;
    });
    if (nextSlide !== slides[slideIdx]) {
      slides[slideIdx] = nextSlide;
      hideGizmo();
      await ctx.saveQmd(`${frontmatter}\n${slides.join("\n\n")}\n`, { autoRender: true });
      return true;
    }
    return false;
  };

  const deleteImageAt = async (slideIdx, imgIdx) => {
    const { frontmatter, slides } = ctx.splitSlides(ctx.getQmd());
    if (!slides[slideIdx]) return false;
    const nextSlide = replaceNthImageInSlide(slides[slideIdx], imgIdx, () => "")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
    if (nextSlide !== slides[slideIdx]) {
      slides[slideIdx] = nextSlide;
      hideGizmo();
      await ctx.saveQmd(`${frontmatter}\n${slides.join("\n\n")}\n`, { autoRender: true });
      return true;
    }
    return false;
  };

  const figureCaptionText = (img) => {
    const fig = img.closest("figure");
    const cap = fig?.querySelector("figcaption, .caption");
    if (cap?.textContent) return cap.textContent.trim();
    const sibling = img.closest("p")?.parentElement?.querySelector(".caption");
    return sibling?.textContent?.trim() || "";
  };

  const deleteRenderedFigureAt = async (slideIdx, info) => {
    const { frontmatter, slides } = ctx.splitSlides(ctx.getQmd());
    if (!slides[slideIdx]) return false;
    const nextSlide = removeRenderedFigureChunk(slides[slideIdx], info);
    if (nextSlide === null || nextSlide === slides[slideIdx]) return false;
    slides[slideIdx] = nextSlide;
    hideGizmo();
    await ctx.saveQmd(`${frontmatter}\n${slides.join("\n\n")}\n`, { autoRender: true });
    return true;
  };

  const hideGizmo = () => {
    if (gizmoEl) {
      gizmoEl.remove();
      gizmoEl = null;
    }
    activeImg = null;
    activeSlideIdx = -1;
    activeImgIdx = -1;
  };

  const getRevealScale = (doc) => {
    const slidesEl = doc.querySelector(".reveal .slides");
    if (!slidesEl || !slidesEl.offsetWidth) return 1;
    const rect = slidesEl.getBoundingClientRect();
    return rect.width / slidesEl.offsetWidth || 1;
  };

  const syncGizmoPosition = (doc) => {
    if (!gizmoEl || !activeImg || !doc.body.contains(activeImg)) {
      hideGizmo();
      return;
    }
    const rect = activeImg.getBoundingClientRect();
    gizmoEl.style.left = `${rect.left}px`;
    gizmoEl.style.top = `${rect.top}px`;
    gizmoEl.style.width = `${Math.max(16, rect.width)}px`;
    gizmoEl.style.height = `${Math.max(16, rect.height)}px`;
  };

  const ensureImgStyledForDrag = (img, doc) => {
    const sec = img.closest("section");
    if (!sec) return { left: 0, top: 0, width: img.offsetWidth || 300, scale: 1 };
    const scale = getRevealScale(doc);
    const secRect = sec.getBoundingClientRect();
    const imgRect = img.getBoundingClientRect();

    const left = Math.round((imgRect.left - secRect.left) / scale);
    const top = Math.round((imgRect.top - secRect.top) / scale);
    const width = Math.max(40, Math.round(imgRect.width / scale));

    img.style.position = "absolute";
    img.style.left = `${left}px`;
    img.style.top = `${top}px`;
    img.style.width = `${width}px`;
    img.style.height = "auto";
    img.style.maxWidth = "none";
    img.style.maxHeight = "none";
    img.style.margin = "0";
    return { left, top, width, scale };
  };

  const selectImage = (doc, img, slideIdx, imgIdx, onSelect, opts = {}) => {
    const renderedFigure = Boolean(opts.rendered);
    activeImg = img;
    activeSlideIdx = slideIdx;
    activeImgIdx = imgIdx;
    if (typeof onSelect === "function") {
      onSelect({ type: "image", slideIdx, index: imgIdx, el: img });
    }

    if (gizmoEl) gizmoEl.remove();
    syncUiScaleVar(doc);
    gizmoEl = doc.createElement("div");
    gizmoEl.id = "qps-native-img-gizmo";
    Object.assign(gizmoEl.style, {
      position: "fixed",
      border: "2px solid var(--accent, #0969da)",
      boxSizing: "border-box",
      cursor: renderedFigure ? "default" : "move",
      zIndex: "9999",
      userSelect: "none",
      background: "rgba(37, 99, 235, 0.04)"
    });

    const badge = doc.createElement("div");
    Object.assign(badge.style, {
      position: "absolute",
      top: "calc(-24px * var(--ui-scale, 1))",
      left: "0",
      background: "var(--accent, #0969da)",
      color: "var(--on-accent, #ffffff)",
      fontSize: "calc(11px * var(--ui-scale, 1))",
      fontFamily: "system-ui, sans-serif",
      padding: "calc(2px * var(--ui-scale, 1)) calc(6px * var(--ui-scale, 1))",
      borderRadius: "calc(4px * var(--ui-scale, 1))",
      whiteSpace: "nowrap",
      display: "flex",
      alignItems: "center",
      gap: "calc(8px * var(--ui-scale, 1))"
    });
    const badgeText = doc.createElement("span");
    const placeholder = isPlaceholderImage(img.alt || "", img.getAttribute("src") || "");
    badgeText.textContent = renderedFigure
      ? "Rendered figure — Delete removes its code chunk"
      : placeholder
        ? "Placeholder — Replace… to swap in your image"
        : "Drag to move · Corner to resize";
    const badgeReplace = doc.createElement("button");
    badgeReplace.type = "button";
    badgeReplace.textContent = placeholder ? "Replace placeholder…" : "Replace…";
    badgeReplace.title = "Upload a new image file in place of this one (caption and size/position are kept)";
    Object.assign(badgeReplace.style, {
      background: "#ffffff",
      color: "var(--accent, #0969da)",
      border: "none",
      borderRadius: "calc(4px * var(--ui-scale, 1))",
      padding: "calc(1px * var(--ui-scale, 1)) calc(7px * var(--ui-scale, 1))",
      fontSize: "calc(11px * var(--ui-scale, 1))",
      fontWeight: "700",
      fontFamily: "system-ui, sans-serif",
      cursor: "pointer",
      whiteSpace: "nowrap"
    });
    badgeReplace.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
    badgeReplace.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (typeof ctx.requestReplaceImage === "function") {
        ctx.requestReplaceImage({
          slideIdx: activeSlideIdx,
          imgIdx: activeImgIdx,
          src: img.getAttribute("src") || "",
          alt: img.alt || ""
        });
      }
    });
    const badgeDelete = doc.createElement("button");
    badgeDelete.type = "button";
    badgeDelete.textContent = "Delete";
    Object.assign(badgeDelete.style, {
      background: "var(--danger, #b42318)",
      color: "#fff",
      border: "none",
      borderRadius: "calc(4px * var(--ui-scale, 1))",
      padding: "calc(1px * var(--ui-scale, 1)) calc(7px * var(--ui-scale, 1))",
      fontSize: "calc(11px * var(--ui-scale, 1))",
      fontWeight: "600",
      cursor: "pointer",
      fontFamily: "system-ui, sans-serif"
    });
    badgeDelete.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
    badgeDelete.addEventListener("click", async (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (renderedFigure) {
        // Capture identity before the confirm dialog resolves.
        const info = {
          slideIdx: activeSlideIdx,
          src: img.getAttribute("data-src") || img.getAttribute("src") || "",
          caption: figureCaptionText(img)
        };
        const confirmedFigure = typeof ctx.appConfirm === "function"
          ? await ctx.appConfirm({ title: "Delete Figure", message: "Remove this figure and the code chunk that generates it from the slide?", confirmLabel: "Delete", danger: true })
          : true;
        if (!confirmedFigure) return;
        const removed = await deleteRenderedFigureAt(info.slideIdx, info);
        if (!removed && typeof ctx.appAlert === "function") {
          await ctx.appAlert({ title: "Could Not Delete Figure", message: "Could not identify the code chunk that generates this figure. Delete the chunk in the text editor instead." });
        }
        return;
      }
      const confirmed = typeof ctx.appConfirm === "function"
        ? await ctx.appConfirm({ title: "Delete Image", message: "Remove this image from the slide?", confirmLabel: "Delete", danger: true })
        : true;
      if (confirmed) await deleteImageAt(activeSlideIdx, activeImgIdx);
    });
    badge.append(badgeText);
    if (!renderedFigure) badge.append(badgeReplace);
    badge.append(badgeDelete);

    const handle = doc.createElement("div");
    Object.assign(handle.style, {
      position: "absolute",
      right: "calc(-6px * var(--ui-scale, 1))",
      bottom: "calc(-6px * var(--ui-scale, 1))",
      width: "calc(12px * var(--ui-scale, 1))",
      height: "calc(12px * var(--ui-scale, 1))",
      background: "var(--accent, #0969da)",
      border: "2px solid #ffffff",
      borderRadius: "2px",
      cursor: "nwse-resize",
      boxShadow: "0 1px 3px rgba(0,0,0,0.3)"
    });

    gizmoEl.append(badge);
    if (!renderedFigure) gizmoEl.append(handle);
    doc.body.appendChild(gizmoEl);
    syncGizmoPosition(doc);

    // Drag to move
    gizmoEl.addEventListener("pointerdown", (e) => {
      if (renderedFigure) return;
      if (e.target === handle) return;
      e.preventDefault();
      e.stopPropagation();
      const start = ensureImgStyledForDrag(img, doc);
      const startX = e.clientX;
      const startY = e.clientY;
      let curLeft = start.left;
      let curTop = start.top;

      const onMove = (ev) => {
        curLeft = Math.round(start.left + (ev.clientX - startX) / start.scale);
        curTop = Math.round(start.top + (ev.clientY - startY) / start.scale);
        img.style.left = `${curLeft}px`;
        img.style.top = `${curTop}px`;
        badgeText.textContent = `left: ${curLeft}px · top: ${curTop}px · width: ${start.width}px`;
        syncGizmoPosition(doc);
      };

      const onUp = async () => {
        doc.removeEventListener("pointermove", onMove);
        doc.removeEventListener("pointerup", onUp);
        await persistImageGeometry(slideIdx, imgIdx, { top: curTop, left: curLeft, width: start.width });
      };

      doc.addEventListener("pointermove", onMove);
      doc.addEventListener("pointerup", onUp);
    });

    // Corner handle to scale proportionally
    handle.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      const start = ensureImgStyledForDrag(img, doc);
      const startX = e.clientX;
      let curWidth = start.width;

      const onMove = (ev) => {
        curWidth = Math.max(40, Math.round(start.width + (ev.clientX - startX) / start.scale));
        img.style.width = `${curWidth}px`;
        badgeText.textContent = `width: ${curWidth}px (top: ${start.top}px, left: ${start.left}px)`;
        syncGizmoPosition(doc);
      };

      const onUp = async () => {
        doc.removeEventListener("pointermove", onMove);
        doc.removeEventListener("pointerup", onUp);
        await persistImageGeometry(slideIdx, imgIdx, { top: start.top, left: start.left, width: curWidth });
      };

      doc.addEventListener("pointermove", onMove);
      doc.addEventListener("pointerup", onUp);
    });
  };

  const bindSection = (sec, doc, slideIdx, onSelect) => {
    if (!doc.__qpsImgOutsideBound) {
      doc.__qpsImgOutsideBound = true;
      doc.addEventListener("pointerdown", (e) => {
        if (gizmoEl && gizmoEl.contains(e.target)) return;
        if (e.target?.dataset?.qpsImgBound && e.target.tagName === "IMG" && e.target.closest(".reveal .slides section")) return;
        hideGizmo();
      });
    }

    // Map each rendered <img> back to the Markdown image it came from, by src.
    // The DOM index cannot be used as the Markdown index: chunk-generated
    // figures are <img>s with no Markdown image behind them, so they shift
    // every following index — persisting geometry for one matched nothing
    // (silently dropped on pointer-up) or, on a mixed slide, the wrong
    // Markdown image. Only matched images get the move/resize/replace/delete
    // gizmo; a rendered figure's size/position lives in its chunk options
    // (#| fig-width / #| fig-height), with no Markdown attributes to save to.
    let mdSrcs = null;
    try {
      const { slides } = ctx.splitSlides(ctx.getQmd());
      if (slides && slides[slideIdx]) mdSrcs = markdownImageSrcs(slides[slideIdx]);
    } catch {
      mdSrcs = null;
    }
    const usedMdIdx = new Set();
    let fallbackImgIdx = 0;

    const imgs = Array.from(sec.querySelectorAll("img")).filter((img) => !img.closest(".mermaid"));
    imgs.forEach((img) => {
      const normSrc = normalizeImageSrc(img.getAttribute("data-src") || img.getAttribute("src") || "");
      let imgIdx = -1;
      if (mdSrcs) {
        imgIdx = mdSrcs.findIndex((mdSrc, i) => !usedMdIdx.has(i) && mdSrc && mdSrc === normSrc);
        if (imgIdx < 0) {
          imgIdx = mdSrcs.findIndex((mdSrc, i) => !usedMdIdx.has(i) && mdSrc && normSrc.endsWith(`/${mdSrc}`));
        }
        if (imgIdx >= 0) usedMdIdx.add(imgIdx);
      } else if (!isRenderedFigureSrc(normSrc)) {
        // No slide source to match against: fall back to sequential Markdown
        // indices for anything that is not obviously a rendered figure.
        imgIdx = fallbackImgIdx++;
      }
      if (imgIdx < 0) {
        if (isRenderedFigureSrc(normSrc)) {
          // Chunk-generated figure: no Markdown image to move/replace, but
          // it can be selected and deleted (which removes its code chunk).
          img.title = "Rendered figure — click to select; Delete removes the code chunk that generates it";
          img.style.cursor = "pointer";
          img.setAttribute("draggable", "false");
          if (!img.dataset.qpsRenderedFigureBound) {
            img.dataset.qpsRenderedFigureBound = "1";
            img.addEventListener("pointerdown", (e) => {
              e.preventDefault();
              e.stopPropagation();
              selectImage(doc, img, slideIdx, -1, onSelect, { rendered: true });
            });
            // Dropping a file onto a rendered figure does not replace the
            // chunk output; keep the drag from navigating the preview.
            img.addEventListener("dragover", (e) => {
              e.preventDefault();
              e.stopPropagation();
            });
          }
        } else if (!img.getAttribute("title")) {
          img.title = "Image with no matching Markdown source on this slide";
        }
        return;
      }
      img.style.cursor = "move";
      img.setAttribute("draggable", "false");
      if (img.dataset.qpsImgBound) return;
      img.dataset.qpsImgBound = "1";
      img.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        e.stopPropagation();
        selectImage(doc, img, slideIdx, imgIdx, onSelect);
      });
      // Dropping a file onto an image replaces that image in place.
      img.addEventListener("dragover", (e) => {
        e.preventDefault();
        e.stopPropagation();
      });
      img.addEventListener("drop", (e) => {
        e.preventDefault();
        e.stopPropagation();
        const file = e.dataTransfer?.files?.[0];
        if (file && file.type.startsWith("image/") && typeof ctx.replaceImageWithFile === "function") {
          ctx.replaceImageWithFile(file, {
            slideIdx,
            imgIdx,
            src: img.getAttribute("src") || "",
            alt: img.alt || ""
          });
        }
      });
    });
  };

  return { bindSection, hideGizmo, deleteImageAt, replaceImageAt };
}
