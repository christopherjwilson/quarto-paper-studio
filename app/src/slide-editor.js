// app/src/slide-editor.js
// Studio-native Visual Slide Editor shell for Reveal.js presentations.

import { createSlideMermaid } from "./slide-mermaid.js";
import { createSlideBg } from "./slide-bg.js";
import { createSlideTheme } from "./slide-theme.js";
import { createSlideNotes } from "./slide-notes.js";
import { createSlideImageController } from "./slide-image.js";
import { SLIDE_LAYOUTS, LAYOUT_GROUPS, getSlideLayout, PLACEHOLDER_IMAGE_PATH, placeholderImageSvg } from "./slide-layouts.js";
import { isPlaceholderImage } from "./qmd-utils.js";

export function isRevealJsDocument(qmdText) {
  const fmMatch = String(qmdText || "").match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!fmMatch) return false;
  return /(?:^format:\s*revealjs\b|^\s+revealjs\s*:)/m.test(fmMatch[1]);
}

export function createSlideEditorController({
  API_BASE,
  previewFrame,
  previewPane,
  getQmd,
  getDocPath,
  applyQmdUpdate,
  appConfirm,
  appAlert,
  appPrompt
}) {
  let active = false;
  let selectedItem = null;
  let shellMounted = false;
  let pendingCommitPromise = Promise.resolve();
  let parentFlushBound = false;
  const dirtyCommits = new Set();

  const flushPendingEdits = async () => {
    const pending = Array.from(dirtyCommits);
    dirtyCommits.clear();
    for (const fn of pending) {
      await fn();
    }
    await pendingCommitPromise;
  };

  const splitSlides = (qmd) => {
    const match = String(qmd || "").match(/^(---[\s\S]*?---\s*)([\s\S]*)$/);
    if (!match) return { frontmatter: "", slides: [qmd || ""] };
    const frontmatter = match[1].trimEnd() + "\n";
    const body = match[2].trim();
    if (!body) return { frontmatter, slides: [] };

    const lines = body.split(/\r?\n/);
    const slides = [];
    let current = [];
    let inFence = false;
    let divDepth = 0;
    for (const line of lines) {
      if (/^\s*```/.test(line)) inFence = !inFence;
      if (!inFence) {
        if (/^\s*:{3,}\s*$/.test(line)) divDepth = Math.max(0, divDepth - 1);
        else if (/^\s*:{3,}\s*(?:\{|[^:\s])/.test(line)) divDepth++;
      }
      if (!inFence && divDepth === 0 && /^#{1,2}\s+/.test(line) && current.length > 0) {
        slides.push(current.join("\n").trimEnd());
        current = [line];
      } else {
        current.push(line);
      }
    }
    if (current.length > 0) slides.push(current.join("\n").trimEnd());
    return { frontmatter, slides };
  };

  // --- Font colour helpers -------------------------------------------------
  // Colours are stored as Pandoc spans in the .qmd, e.g.
  // `[text]{style="color: #b91c1c"}` (and `## [Title]{style="color: …"}` for
  // a coloured slide title), which Quarto/Reveal renders to an inline
  // `style="color: …"` span. The helpers below convert between that syntax
  // and the DOM the editor works in, so colours round-trip through saves.
  const NAMED_COLORS = {
    black: "#000000", silver: "#c0c0c0", gray: "#808080", grey: "#808080",
    white: "#ffffff", maroon: "#800000", red: "#ff0000", purple: "#800080",
    fuchsia: "#ff00ff", magenta: "#ff00ff", green: "#008000", lime: "#00ff00",
    olive: "#808000", yellow: "#ffff00", navy: "#000080", blue: "#0000ff",
    teal: "#008080", aqua: "#00ffff", cyan: "#00ffff", orange: "#ffa500",
    pink: "#ffc0cb", brown: "#a52a2a"
  };

  const cssColorToHex = (value) => {
    const v = String(value || "").trim().toLowerCase();
    if (!v) return "";
    if (NAMED_COLORS[v]) return NAMED_COLORS[v];
    if (/^#[0-9a-f]{6}$/.test(v)) return v;
    if (/^#[0-9a-f]{3}$/.test(v)) return `#${[...v.slice(1)].map((c) => c + c).join("")}`;
    const m = v.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
    if (m) {
      return `#${[m[1], m[2], m[3]].map((n) => Math.min(255, Number(n)).toString(16).padStart(2, "0")).join("")}`;
    }
    return "";
  };

  // Only an element's own colour counts (a `color` attribute, or an inline
  // `color:` style) — never a computed/inherited colour, or every <b> inside
  // a coloured span would look coloured itself.
  const elementColorHex = (node) => {
    if (!node || node.nodeType !== 1) return "";
    const fontAttr = typeof node.getAttribute === "function" ? node.getAttribute("color") : null;
    if (fontAttr) {
      const hex = cssColorToHex(fontAttr);
      if (hex) return hex;
    }
    const styleAttr = typeof node.getAttribute === "function" ? node.getAttribute("style") || "" : "";
    const m = styleAttr.match(/(?:^|;)\s*color\s*:\s*([^;]+)/i);
    if (m) {
      const hex = cssColorToHex(m[1]);
      if (hex) return hex;
    }
    if (node.style?.color) return cssColorToHex(node.style.color);
    return "";
  };

  // Unwrap every coloured span/font under `root` (keeping its children), so
  // applying a new colour — or clearing one — never leaves a stale inner
  // colour winning over the new outer one when rendered.
  const unwrapColouredSpans = (root) => {
    if (!root || typeof root.querySelectorAll !== "function") return;
    Array.from(root.querySelectorAll("span, font")).forEach((el) => {
      if (!elementColorHex(el) || !el.parentNode) return;
      while (el.firstChild) el.parentNode.insertBefore(el.firstChild, el);
      el.parentNode.removeChild(el);
    });
  };

  // After extractContents(), the collapsed insertion point can still sit
  // inside a coloured span in the live DOM (the parts outside the selection
  // stay behind) — inserting there would nest the new colour inside the old
  // one, and a reset would re-insert the text into the very span being
  // cleared. Hoist the point out of every coloured inline ancestor by
  // splitting those ancestors at the point (outside text keeps its colour
  // in the before/after pieces), stopping at the editable element so e.g.
  // <strong> wrapping is preserved. Returns a collapsed Range at the point.
  const hoistRangeOutOfColoured = (range, stopAt) => {
    const doc = range.startContainer.ownerDocument;
    let parentNode;
    let beforeNode;
    const c = range.startContainer;
    const o = range.startOffset;
    if (c.nodeType === 3) {
      parentNode = c.parentElement;
      if (o > 0 && o < c.length) beforeNode = c.splitText(o);
      else beforeNode = o === 0 ? c : c.nextSibling;
    } else {
      parentNode = c;
      beforeNode = c.childNodes[o] || null;
    }
    if (!parentNode) return range;
    // Invariant: childOnPath is cur's child that contains the point (or the
    // first node at/after it), or null when the point is after cur's children.
    let childOnPath = beforeNode;
    let cur = parentNode;
    while (cur && cur !== stopAt) {
      const tag = cur.tagName?.toLowerCase();
      const isColoured = (tag === "span" || tag === "font") && elementColorHex(cur);
      if (!isColoured) {
        childOnPath = cur;
        cur = cur.parentElement;
        continue;
      }
      const clone = cur.cloneNode(false);
      let n = childOnPath;
      while (n) {
        const nxt = n.nextSibling;
        clone.appendChild(n);
        n = nxt;
      }
      const parent = cur.parentNode;
      if (!parent) break;
      parent.insertBefore(clone, cur.nextSibling);
      let nextBefore = clone;
      if (!clone.firstChild) {
        const after = clone.nextSibling;
        clone.remove();
        nextBefore = after;
      }
      if (!cur.firstChild) cur.remove();
      parentNode = parent;
      beforeNode = nextBefore;
      childOnPath = beforeNode;
      cur = parent;
    }
    const out = doc.createRange();
    if (beforeNode && beforeNode.parentNode === parentNode) {
      out.setStart(parentNode, Array.from(parentNode.childNodes).indexOf(beforeNode));
    } else {
      out.setStart(parentNode, parentNode.childNodes.length);
    }
    out.collapse(true);
    return out;
  };

  // Plain text of a Markdown heading title: unwraps colour spans (and any
  // other `[text]{attrs}` spans) and strips emphasis/code markers, so
  // rendered-heading comparisons still match coloured titles.
  const plainHeadingText = (text) =>
    String(text || "")
      .replace(/\[([^\]]*)\]\{[^}]*\}/g, "$1")
      .replace(/[*_`]/g, "")
      .trim();

  const getIframeDoc = () => {
    try { return previewFrame?.contentDocument || null; } catch { return null; }
  };
  const getIframeWin = () => {
    try { return previewFrame?.contentWindow || null; } catch { return null; }
  };
  const getDeck = () => getIframeWin()?.Reveal || null;
  const hasYamlTitle = () => Boolean(getIframeDoc()?.getElementById("title-slide"));

  const getActiveContentSlideIndex = (slides) => {
    const doc = getIframeDoc();
    const deck = getDeck();
    if (!doc) return 0;
    const currentSec = deck && typeof deck.getCurrentSlide === "function" ? deck.getCurrentSlide() : null;
    if (!currentSec || currentSec.id === "title-slide") return -1;

    const headingEl = currentSec.querySelector("h1, h2");
    const domHeading = headingEl ? headingEl.innerText.trim().toLowerCase() : "";
    const contentSecs = Array.from(doc.querySelectorAll(".reveal .slides section:not(#title-slide):not(.stack)"));
    const domIdx = contentSecs.indexOf(currentSec);

    if (domHeading) {
      const idx = slides.findIndex((s) => {
        const m = s.match(/^#{1,2}\s+(.+?)(?:\s*\{[^}]*\})?\s*$/m);
        return m && plainHeadingText(m[1]).toLowerCase() === domHeading;
      });
      if (idx >= 0) return idx;
    }
    if (domIdx >= 0 && domIdx < slides.length) return domIdx;
    const hIdx = deck && typeof deck.getIndices === "function" ? deck.getIndices().h : 0;
    return hasYamlTitle() ? hIdx - 1 : hIdx;
  };

  const RESTORE_KEY_BASE = "qps.slideRestore";
  const restoreKey = () => {
    let p = "";
    try { p = getDocPath ? String(getDocPath() || "") : ""; } catch {}
    return p ? `${RESTORE_KEY_BASE}:${p}` : RESTORE_KEY_BASE;
  };

  const captureSlideRestore = (opts = {}) => {
    try {
      const key = restoreKey();
      if (opts.jumpToLast) {
        sessionStorage.setItem(key, JSON.stringify({ jumpToLast: true }));
        return;
      }
      if (typeof opts.h === "number") {
        sessionStorage.setItem(key, JSON.stringify({ h: Math.max(0, opts.h), v: Math.max(0, opts.v || 0) }));
        return;
      }
      const deck = getDeck();
      const idx = deck && typeof deck.getIndices === "function" ? deck.getIndices() : null;
      if (idx && typeof idx.h === "number") {
        sessionStorage.setItem(key, JSON.stringify({ h: Math.max(0, idx.h), v: Math.max(0, idx.v || 0) }));
      }
    } catch {}
  };

  const applyPendingSlideRestore = () => {
    const deck = getDeck();
    const doc = getIframeDoc();
    if (!deck || !doc) return;
    let raw = null;
    try {
      const key = restoreKey();
      raw = sessionStorage.getItem(key);
      if (!raw) return;
      sessionStorage.removeItem(key);
    } catch {
      return;
    }

    let data = null;
    try { data = JSON.parse(raw); } catch { return; }
    if (!data) return;

    const jump = () => {
      if (data.jumpToLast) {
        const hSlides = doc.querySelectorAll(".reveal .slides > section");
        if (hSlides.length > 0 && typeof deck.slide === "function") {
          deck.slide(hSlides.length - 1, 0);
        }
      } else if (typeof data.h === "number" && typeof deck.slide === "function") {
        deck.slide(data.h, data.v || 0);
      }
      buildSlideThumbnails();
    };

    if (typeof deck.isReady === "function" && deck.isReady()) {
      jump();
    } else if (typeof deck.on === "function") {
      deck.on("ready", jump);
    } else {
      setTimeout(jump, 120);
    }
  };

  const saveQmd = async (nextQmd, opts = {}) => {
    captureSlideRestore(opts);
    if (!opts.autoRender) {
      const renderBtnEl = document.getElementById("btn-render");
      if (renderBtnEl) renderBtnEl.dataset.state = "outdated";
    }
    await applyQmdUpdate(nextQmd, { autoRender: Boolean(opts.autoRender) });
  };

  const insertIntoCurrentSlide = async (snippet, opts = { autoRender: true }) => {
    const qmd = getQmd();
    const { frontmatter, slides } = splitSlides(qmd);
    const contentIdx = getActiveContentSlideIndex(slides);
    if (contentIdx < 0 || !slides[contentIdx]) {
      await appAlert({
        title: "Title Slide Active",
        message: 'Navigate to a content slide or use "+ Slide" to add a slide before inserting elements.'
      });
      return;
    }
    slides[contentIdx] = slides[contentIdx].trimEnd() + `\n\n${snippet}`;
    await saveQmd(`${frontmatter}\n${slides.join("\n\n")}\n`, opts);
  };

  const sharedCtx = {
    API: API_BASE,
    getQmd,
    getDocPath,
    saveQmd,
    splitSlides,
    getDeck,
    hasYamlTitle,
    getActiveContentSlideIndex,
    insertIntoCurrentSlide,
    appAlert,
    appConfirm
  };

  const mermaid = createSlideMermaid(sharedCtx);
  const slideBg = createSlideBg(sharedCtx);
  const slideTheme = createSlideTheme(sharedCtx);
  const slideNotes = createSlideNotes(sharedCtx);
  const slideImages = createSlideImageController(sharedCtx);

  const inlineHtmlToMd = (node) => {
    if (node.nodeType === Node.TEXT_NODE) return node.textContent;
    if (node.nodeType !== Node.ELEMENT_NODE) return "";
    const tag = node.tagName.toLowerCase();
    if (tag === "ul" || tag === "ol") return "";
    if (tag === "br") return "\n";
    const inner = Array.from(node.childNodes).map(inlineHtmlToMd).join("");
    let md = inner;
    if (tag === "strong" || tag === "b") md = inner.trim() ? `**${inner}**` : "";
    else if (tag === "em" || tag === "i") md = inner.trim() ? `*${inner}*` : "";
    else if (tag === "code") md = inner.trim() ? `\`${inner}\`` : "";
    else if (tag === "a") md = inner.trim() ? `[${inner}](${node.getAttribute("href") || ""})` : "";
    // Font colour: a span/font (or any inline element) carrying its own
    // colour becomes a Pandoc span wrapping the already-converted Markdown,
    // so `[**bold**]{style="color: #…"}` round-trips bold + colour.
    if (!md.trim()) return md;
    const hex = elementColorHex(node);
    if (hex) return `[${md}]{style="color: ${hex}"}`;
    return md;
  };

  const listToMarkdown = (listEl, depth = 0) => {
    const indent = "  ".repeat(depth);
    const isOrdered = listEl.tagName.toLowerCase() === "ol";
    const lines = [];
    let num = 1;
    Array.from(listEl.children).forEach((li) => {
      if (li.tagName.toLowerCase() !== "li") return;
      const marker = isOrdered ? `${num++}.` : "-";
      const textPart = Array.from(li.childNodes)
        .filter((n) => !(n.nodeType === Node.ELEMENT_NODE && (n.tagName === "UL" || n.tagName === "OL")))
        .map(inlineHtmlToMd)
        .join("")
        .trim();
      if (textPart) lines.push(`${indent}${marker} ${textPart}`);
      Array.from(li.children).forEach((child) => {
        const cTag = child.tagName.toLowerCase();
        if (cTag === "ul" || cTag === "ol") {
          const sub = listToMarkdown(child, depth + 1);
          if (sub) lines.push(sub);
        }
      });
    });
    return lines.join("\n");
  };

  const domToMarkdown = (el) => {
    const tag = el.tagName.toLowerCase();
    if (tag === "ul" || tag === "ol") return listToMarkdown(el, 0);
    const blockTags = new Set(["p", "div", "ul", "ol", "blockquote", "pre", "h1", "h2", "h3", "h4", "h5", "h6"]);
    const blocks = [];
    let inlineBuf = "";

    const flushInline = () => {
      const cleaned = inlineBuf.replace(/[ \t]+/g, " ").replace(/ ?\n ?/g, "\n").trim();
      if (cleaned) blocks.push(cleaned);
      inlineBuf = "";
    };

    Array.from(el.childNodes).forEach((node) => {
      if (node.nodeType === Node.TEXT_NODE) {
        inlineBuf += node.textContent;
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      const cTag = node.tagName.toLowerCase();
      if (!blockTags.has(cTag)) {
        inlineBuf += inlineHtmlToMd(node);
        return;
      }
      flushInline();
      if (cTag === "ul" || cTag === "ol") {
        const mdList = listToMarkdown(node, 0);
        if (mdList) blocks.push(mdList);
      } else if (cTag === "blockquote") {
        const qText = domToMarkdown(node);
        if (qText) blocks.push(qText.split("\n").map((l) => `> ${l.trim()}`).join("\n"));
      } else {
        const innerBlock = domToMarkdown(node);
        if (innerBlock) blocks.push(innerBlock);
      }
    });
    flushInline();
    return blocks.join("\n\n") || el.innerText.trim();
  };

  const isTopLevelDivOpen = (trimmedLine) => /^:{3,}\s*(?:\{|[^:\s])/.test(trimmedLine);
  const isDivClose = (trimmedLine) => /^:{3,}\s*$/.test(trimmedLine);

  const replaceNthRawList = (slideSource, targetIdx, newListMd) => {
    const lines = slideSource.split("\n");
    let inFence = false, divDepth = 0, listCount = 0, i = 0;
    while (i < lines.length) {
      const trimmed = lines[i].trim();
      if (/^```/.test(trimmed)) { inFence = !inFence; i++; continue; }
      if (inFence) { i++; continue; }
      if (isTopLevelDivOpen(trimmed)) { divDepth++; i++; continue; }
      if (isDivClose(trimmed)) { divDepth = Math.max(0, divDepth - 1); i++; continue; }
      if (divDepth === 0 && /^\s*(?:[-*+]|\d+\.)\s+/.test(lines[i])) {
        const start = i;
        while (i < lines.length && (/^\s*(?:[-*+]|\d+\.)\s+/.test(lines[i]) || (/^\s{2,}\S/.test(lines[i]) && lines[i].trim() !== ""))) i++;
        if (listCount === targetIdx) {
          lines.splice(start, i - start, ...(newListMd ? newListMd.split("\n") : []));
          return lines.join("\n");
        }
        listCount++;
        continue;
      }
      i++;
    }
    return slideSource;
  };

  const replaceNthTopParagraph = (slideSource, targetIdx, newParaMd) => {
    const lines = slideSource.split("\n");
    let inFence = false, divDepth = 0, paraCount = 0, i = 0;
    while (i < lines.length) {
      const line = lines[i];
      const trimmed = line.trim();
      if (/^```/.test(trimmed)) { inFence = !inFence; i++; continue; }
      if (inFence) { i++; continue; }
      if (isTopLevelDivOpen(trimmed)) { divDepth++; i++; continue; }
      if (isDivClose(trimmed)) { divDepth = Math.max(0, divDepth - 1); i++; continue; }
      if (divDepth > 0 || trimmed === "") { i++; continue; }
      if (/^#{1,6}\s+/.test(trimmed) || /^!\[/.test(trimmed) || /^\|/.test(trimmed)) { i++; continue; }
      if (/^\s*(?:[-*+]|\d+\.)\s+/.test(line)) {
        while (i < lines.length && (/^\s*(?:[-*+]|\d+\.)\s+/.test(lines[i]) || (/^\s{2,}\S/.test(lines[i]) && lines[i].trim() !== ""))) i++;
        continue;
      }
      if (/^>/.test(trimmed)) {
        const start = i;
        while (i < lines.length && /^>/.test(lines[i].trim())) i++;
        if (paraCount === targetIdx) {
          lines.splice(start, i - start, ...(newParaMd ? newParaMd.split("\n") : []));
          return lines.join("\n");
        }
        paraCount++;
        continue;
      }
      const start = i;
      while (
        i < lines.length &&
        lines[i].trim() !== "" &&
        !isTopLevelDivOpen(lines[i].trim()) &&
        !isDivClose(lines[i].trim()) &&
        !/^```/.test(lines[i].trim()) &&
        !/^#{1,6}\s+/.test(lines[i].trim()) &&
        !/^!\[/.test(lines[i].trim()) &&
        !/^\|/.test(lines[i].trim()) &&
        !/^>/.test(lines[i].trim()) &&
        !/^\s*(?:[-*+]|\d+\.)\s+/.test(lines[i])
      ) {
        i++;
      }
      if (paraCount === targetIdx) {
        lines.splice(start, i - start, ...(newParaMd ? newParaMd.split("\n") : []));
        return lines.join("\n");
      }
      paraCount++;
    }
    return slideSource;
  };

  const replaceNthStandaloneDiv = (slideSource, targetIdx, replacer) => {
    const lines = slideSource.split("\n");
    let inFence = false, i = 0, divCount = 0;
    while (i < lines.length) {
      const trimmed = lines[i].trim();
      if (/^```/.test(trimmed)) { inFence = !inFence; i++; continue; }
      if (inFence) { i++; continue; }
      const openMatch = trimmed.match(/^(:{3,})\s*(\{[^}]*\}|[^:\s]+)\s*$/);
      if (openMatch) {
        const start = i;
        const openRaw = openMatch[2];
        const isSpecial = /\.(?:columns|column|callout|notes)\b/.test(openRaw) || /^callout-/.test(openRaw) || openRaw === "notes";
        let depth = 1;
        i++;
        while (i < lines.length && depth > 0) {
          const t = lines[i].trim();
          if (/^```/.test(t)) { inFence = !inFence; i++; continue; }
          if (!inFence) {
            if (isTopLevelDivOpen(t)) depth++;
            else if (isDivClose(t)) depth--;
          }
          if (depth === 0) break;
          i++;
        }
        const end = i < lines.length ? i : lines.length - 1;
        if (!isSpecial) {
          if (divCount === targetIdx) {
            const inner = lines.slice(start + 1, end).join("\n");
            const replacement = replacer({ openLine: lines[start], openAttrs: openRaw, inner, closeLine: lines[end] });
            lines.splice(start, end - start + 1, ...(replacement ? replacement.split("\n") : []));
            return lines.join("\n");
          }
          divCount++;
        }
        i = end + 1;
        continue;
      }
      i++;
    }
    return slideSource;
  };

  const replaceNthColumnInSlide = (slideSource, targetColIdx, newColMd) => {
    const lines = slideSource.split(/\r?\n/);
    let inFence = false, colCount = 0, i = 0;
    while (i < lines.length) {
      const trimmed = lines[i].trim();
      if (/^```/.test(trimmed)) { inFence = !inFence; i++; continue; }
      if (inFence) { i++; continue; }
      const openMatch = trimmed.match(/^(:{3,})\s*\{([^}]*\.column\b[^}]*)\}\s*$/);
      if (openMatch) {
        const start = i;
        let depth = 1;
        i++;
        while (i < lines.length && depth > 0) {
          const t = lines[i].trim();
          if (/^```/.test(t)) { inFence = !inFence; i++; continue; }
          if (!inFence) {
            if (/^:{3,}\s*(?:\{|[^:\s])/.test(t)) depth++;
            else if (/^:{3,}\s*$/.test(t)) depth--;
          }
          if (depth === 0) break;
          i++;
        }
        const end = i < lines.length ? i : lines.length - 1;
        if (colCount === targetColIdx) {
          const bodyLines = newColMd ? newColMd.split(/\r?\n/) : [];
          lines.splice(start + 1, Math.max(0, end - start - 1), ...bodyLines);
          return lines.join("\n");
        }
        colCount++;
        i = end + 1;
        continue;
      }
      i++;
    }
    return slideSource;
  };

  // Picture layouts reference a shared placeholder graphic; seed it into
  // the project (assets/) once per session/doc so the slide renders
  // cleanly before the user swaps in a real image. Failure is non-fatal:
  // the slide is still inserted and can be fixed via Insert > Image.
  const placeholderSeededFor = new Set();
  const ensurePlaceholderImage = async () => {
    const seedKey = `${getDocPath ? getDocPath() || "" : ""}|${PLACEHOLDER_IMAGE_PATH}`;
    if (placeholderSeededFor.has(seedKey)) return;
    placeholderSeededFor.add(seedKey);
    try {
      const svg = placeholderImageSvg();
      const bytes = new TextEncoder().encode(svg);
      let bin = "";
      bytes.forEach((b) => { bin += String.fromCharCode(b); });
      const res = await fetch(`${API_BASE}/slide/upload-asset`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          filename: PLACEHOLDER_IMAGE_PATH.split("/").pop(),
          data_base64: btoa(bin),
          path: getDocPath ? getDocPath() : undefined
        })
      });
      if (!res.ok) placeholderSeededFor.delete(seedKey);
    } catch {
      placeholderSeededFor.delete(seedKey);
    }
  };

  const addSlideOfType = async (type) => {
    const layout = getSlideLayout(type) || getSlideLayout("bullets");
    if (layout?.needsPlaceholderImage) await ensurePlaceholderImage();
    const { frontmatter, slides } = splitSlides(getQmd());
    slides.push(layout.markdown);
    await saveQmd(`${frontmatter}\n${slides.join("\n\n")}\n`, { jumpToLast: true, autoRender: true });
  };

  // Delete the slide at a DOM section index (0 = title slide when present),
  // regardless of which slide is currently active (per-thumbnail delete).
  const deleteSlideAt = async (domIdx) => {
    await flushPendingEdits();
    const { frontmatter, slides } = splitSlides(getQmd());
    const contentIdx = hasYamlTitle() ? domIdx - 1 : domIdx;
    if (contentIdx < 0) {
      await appAlert({ title: "Cannot Delete", message: "The YAML Title Slide cannot be deleted." });
      return;
    }
    if (!slides[contentIdx]) return;
    if (slides.length <= 1) {
      await appAlert({ title: "Cannot Delete", message: "Cannot delete the only remaining content slide." });
      return;
    }
    const titleMatch = slides[contentIdx].match(/^#{1,2}\s+(.+?)(?:\s*\{[^}]*\})?\s*$/m);
    const label = titleMatch ? plainHeadingText(titleMatch[1]) : `Slide ${domIdx + 1}`;
    const ok = await appConfirm({
      title: "Delete Slide",
      message: `Remove "${label}" and all of its contents?`,
      confirmLabel: "Delete Slide",
      danger: true
    });
    if (!ok) return;
    slides.splice(contentIdx, 1);
    const newDomCount = slides.length + (hasYamlTitle() ? 1 : 0);
    const h = Math.max(0, Math.min(domIdx, Math.max(0, newDomCount - 1)));
    selectedItem = null;
    await saveQmd(`${frontmatter}\n${slides.join("\n\n")}\n`, { h, v: 0, autoRender: true });
  };

  const deleteCurrentSlide = async () => {
    const { frontmatter, slides } = splitSlides(getQmd());
    const contentIdx = getActiveContentSlideIndex(slides);
    if (contentIdx < 0) {
      await appAlert({ title: "Cannot Delete", message: "The YAML Title Slide cannot be deleted." });
      return;
    }
    if (slides.length <= 1) {
      await appAlert({ title: "Cannot Delete", message: "Cannot delete the only remaining content slide." });
      return;
    }
    const ok = await appConfirm({
      title: "Delete Slide",
      message: "Remove the active slide and all of its contents?",
      confirmLabel: "Delete Slide",
      danger: true
    });
    if (!ok) return;
    const deck = getDeck();
    const curH = deck && typeof deck.getIndices === "function" ? deck.getIndices().h : contentIdx;
    slides.splice(contentIdx, 1);
    await saveQmd(`${frontmatter}\n${slides.join("\n\n")}\n`, { h: Math.max(0, curH - 1), v: 0, autoRender: true });
  };

  const deleteSelectedBlock = async () => {
    await flushPendingEdits();
    // Capture before the confirm dialog: the dialog lives in the parent
    // document, so pointerdown on its buttons must not be able to clear
    // the selection out from under the deletion.
    const item = selectedItem;
    if (!item) {
      await appAlert({ title: "No Block Selected", message: "Click an image, text block, list, or callout on a slide first." });
      return false;
    }
    const { frontmatter, slides } = splitSlides(getQmd());
    const idx = getActiveContentSlideIndex(slides);
    if (idx < 0 || !slides[idx]) return false;

    const ok = await appConfirm({
      title: "Delete Item",
      message: "Remove the selected item from this slide?",
      confirmLabel: "Delete",
      danger: true
    });
    if (!ok) {
      // Opening the modal shifts focus out of the iframe, which may have
      // cleared the selection via the click-away focusout handler.
      // Restore it so Cancel leaves the popup as it was.
      if (item.el && getIframeDoc()?.body.contains(item.el)) {
        selectedItem = item;
        showBlockBar();
      }
      return false;
    }

    if (item.type === "column") {
      let c = 0;
      slides[idx] = slides[idx]
        .replace(/:::\s*\{[^}]*\.column\b[^}]*\}\n[\s\S]*?\n:::\n?/g, (f) => (c++ === item.index ? "" : f))
        .replace(/:{3,}\s*\{[^}]*\.columns\b[^}]*\}\s*:{3,}\n?/g, "")
        .trim();
    } else if (item.type === "fenceddiv") {
      slides[idx] = replaceNthStandaloneDiv(slides[idx], item.index, () => "").trim();
    } else if (item.type === "paragraph") {
      slides[idx] = replaceNthTopParagraph(slides[idx], item.index, "").trim();
    } else if (item.type === "rawlist") {
      slides[idx] = replaceNthRawList(slides[idx], item.index, "").trim();
    } else if (item.type === "callout") {
      let c = 0;
      slides[idx] = slides[idx].replace(/:::\s*\{[^}]*\.callout[^}]*\}\n[\s\S]*?\n:::\n?/g, (f) => (c++ === item.index ? "" : f)).trim();
    } else if (item.type === "image") {
      await slideImages.deleteImageAt(idx, item.index);
      selectedItem = null;
      return true;
    }
    selectedItem = null;
    await saveQmd(`${frontmatter}\n${slides.join("\n\n")}\n`, { autoRender: true });
    return true;
  };

  // Floating-bar Insert popover (slide variant): kinds mirror the old dock
  // buttons (+ Text / + Bullets / + Callout / + 2 Columns / + Image /
  // + Diagram / + R Chunk), now behind the shared Insert menu component.
  let slideImgInputEl = null;
  const insertSlideBlock = async (kind) => {
    switch (kind) {
      case "text":
        await insertIntoCurrentSlide("New text block");
        break;
      case "bullets":
        await insertIntoCurrentSlide("- First item\n- Second item");
        break;
      case "callout":
        await insertIntoCurrentSlide('::: {.callout-note icon="false"}\n- **Key note:** Click to edit\n:::');
        break;
      case "columns":
        await insertIntoCurrentSlide(':::: {.columns}\n::: {.column width="50%"}\n- Left point\n:::\n::: {.column width="50%"}\n- Right point\n:::\n::::');
        break;
      case "image":
        if (slideImgInputEl) slideImgInputEl.click();
        break;
      case "diagram":
        await mermaid.insertDefault();
        break;
      case "chunk":
        await insertIntoCurrentSlide("```{r}\n#| echo: false\nplot(cars)\n```");
        break;
    }
  };

  // Floating-bar "Slide ▾" menu actions, grouped by scope in the UI:
  // this slide (bg/notes/delete) vs whole deck (theme).
  const openSlideAction = async (action) => {
    if (action === "bg") await slideBg.openEditor();
    else if (action === "notes") await slideNotes.openEditor();
    else if (action === "theme") await slideTheme.openEditor();
    else if (action === "delete-slide") await deleteCurrentSlide();
  };

  const toggleFragmentOnSelection = async () => {
    await flushPendingEdits();
    const supported = new Set(["column", "fenceddiv", "paragraph", "rawlist"]);
    if (!selectedItem || !supported.has(selectedItem.type)) {
      await appAlert({ title: "Select a Block", message: "Click inside a column, bullet list, or text block first, then click Fragment." });
      return;
    }
    const { frontmatter, slides } = splitSlides(getQmd());
    const idx = getActiveContentSlideIndex(slides);
    if (idx < 0 || !slides[idx]) return;

    if (selectedItem.type === "column") {
      let c = 0;
      slides[idx] = slides[idx].replace(/(:::\s*\{)([^}]*\.column\b[^}]*)(\}\n[\s\S]*?\n:::)/g, (full, open, attrs, rest) => {
        if (c++ !== selectedItem.index) return full;
        if (/\.fragment\b/.test(attrs)) {
          const cleaned = attrs.replace(/\.fragment\b/g, "").replace(/\.fade-in-then-semi-out\b/g, "").replace(/\s+/g, " ").trim();
          return `${open}${cleaned}${rest}`;
        }
        return `${open}.fragment .fade-in-then-semi-out ${attrs.trim()}${rest}`;
      });
    } else if (selectedItem.type === "fenceddiv") {
      slides[idx] = replaceNthStandaloneDiv(slides[idx], selectedItem.index, ({ openAttrs, inner, closeLine }) => {
        const innerAttrs = openAttrs.replace(/^\{|\}$/g, "").trim();
        if (/\.fragment\b/.test(innerAttrs)) {
          const cleaned = innerAttrs.replace(/\.fragment\b/g, "").replace(/\.fade-in-then-semi-out\b/g, "").replace(/\s+/g, " ").trim();
          return cleaned ? `::: {${cleaned}}\n${inner}\n${closeLine}` : inner;
        }
        return `::: {.fragment .fade-in-then-semi-out ${innerAttrs}}\n${inner}\n${closeLine}`;
      });
    } else if (selectedItem.type === "paragraph" && selectedItem.el) {
      const pMd = domToMarkdown(selectedItem.el);
      slides[idx] = replaceNthTopParagraph(slides[idx], selectedItem.index, `::: {.fragment .fade-in-then-semi-out}\n${pMd}\n:::`);
    } else if (selectedItem.type === "rawlist" && selectedItem.el) {
      const listMd = domToMarkdown(selectedItem.el);
      slides[idx] = replaceNthRawList(slides[idx], selectedItem.index, `::: {.fragment .fade-in-then-semi-out}\n${listMd}\n:::`);
    }
    await saveQmd(`${frontmatter}\n${slides.join("\n\n")}\n`);
  };

  // Apply (or, with a null/empty value, remove) a font colour:
  // - a text selection colours just that fragment;
  // - a collapsed cursor inside a content-slide title colours (or clears)
  //   the whole title, so titles don't need selecting first;
  // - a collapsed cursor anywhere else asks the user to select text.
  // The DOM change is committed through the editable's normal blur sync
  // (wireEditableSync), whose inlineHtmlToMd writes the Pandoc span syntax.
  // `editableOf` matches the elements bindIframeSlideEditors made editable.
  const applyFontColor = async (value) => {
    const doc = getIframeDoc();
    if (!doc) return;
    const hex = value ? String(value).trim().toLowerCase() : "";
    if (value && !/^#[0-9a-f]{6}$/.test(hex)) return;
    const sel = doc.getSelection();
    if (!sel || sel.rangeCount === 0) return;

    const editableOf = (n) => {
      const el = n?.nodeType === 1 ? n : n?.parentElement;
      return el?.closest?.('[contenteditable="true"]') || null;
    };

    // The YAML title slide's fields are document metadata, not slide
    // headings — their colour comes from Deck Theme, not a span (their
    // commit path writes plain text back to the frontmatter).
    const alertTitleSlide = () => appAlert({
      title: "Title Slide Text",
      message: "Title-slide fields come from the document metadata and can't carry a per-slide colour. Use Slide ▸ Theme ▸ Title Slide Title for the title-slide colour."
    });

    let range = sel.getRangeAt(0).cloneRange();
    let editable = null;
    if (range.collapsed) {
      const anchorEl = range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement;
      const headingEl = anchorEl?.closest?.("h1, h2");
      if (headingEl?.closest?.("#title-slide")) {
        await alertTitleSlide();
        return;
      }
      if (!headingEl) {
        await appAlert({
          title: "Select Text First",
          message: hex
            ? "Highlight the text you want to colour. Tip: place the cursor in a slide title (no selection needed) to colour the whole title."
            : "Highlight the coloured text you want to reset, or place the cursor in a coloured slide title to reset the whole title."
        });
        return;
      }
      editable = headingEl;
      range = doc.createRange();
      range.selectNodeContents(headingEl);
      if (!headingEl.textContent.trim()) return;
    } else {
      const startEd = editableOf(range.startContainer);
      const endEd = editableOf(range.endContainer);
      if (!startEd || startEd !== endEd) {
        await appAlert({ title: "Select Within One Block", message: "Font colour applies to text within a single text block, list item group, or title. Narrow the selection and try again." });
        return;
      }
      if (startEd.closest?.("#title-slide")) {
        await alertTitleSlide();
        return;
      }
      editable = startEd;
    }

    const fragment = range.extractContents();
    unwrapColouredSpans(fragment);
    const insertion = hoistRangeOutOfColoured(range, editable);
    let wrapper = null;
    if (hex) {
      wrapper = doc.createElement("span");
      wrapper.style.color = hex;
      wrapper.appendChild(fragment);
      insertion.insertNode(wrapper);
    } else {
      insertion.insertNode(fragment);
    }
    try { editable.normalize(); } catch {}

    // Keep the applied text selected and the editor focused (the custom
    // colour picker blurs the iframe into the parent document), then run
    // the same synthetic-blur commit the other format commands use.
    try {
      editable.focus();
      const nextSel = doc.getSelection();
      nextSel.removeAllRanges();
      if (wrapper) {
        const r = doc.createRange();
        r.selectNodeContents(wrapper);
        nextSel.addRange(r);
      } else {
        nextSel.addRange(insertion);
      }
    } catch {}
    editable.dispatchEvent(new Event("blur", { bubbles: true }));
  };

  const applyFormatCommand = async (cmd, value) => {
    if (cmd === "fragment") {
      await toggleFragmentOnSelection();
      return;
    }
    if (cmd === "fontColor") {
      await applyFontColor(value);
      return;
    }
    const doc = getIframeDoc();
    if (!doc) return;
    const el = doc.activeElement;
    if (!el || !el.isContentEditable) return;

    if (cmd === "bold") doc.execCommand("bold", false, null);
    else if (cmd === "italic") doc.execCommand("italic", false, null);
    else if (cmd === "code") {
      const sel = doc.getSelection();
      if (sel && sel.rangeCount > 0 && !sel.isCollapsed) {
        const range = sel.getRangeAt(0);
        const codeEl = doc.createElement("code");
        codeEl.textContent = range.toString();
        range.deleteContents();
        range.insertNode(codeEl);
      }
    } else if (cmd === "link") {
      const url = await appPrompt({ title: "Insert Link", message: "Link URL:", defaultValue: "https://" });
      if (url) doc.execCommand("createLink", false, url);
    } else if (cmd === "indent") doc.execCommand("indent", false, null);
    else if (cmd === "outdent") doc.execCommand("outdent", false, null);
    else if (cmd === "ul") doc.execCommand("insertUnorderedList", false, null);
    else if (cmd === "ol") doc.execCommand("insertOrderedList", false, null);
    else if (cmd === "quote") doc.execCommand("formatBlock", false, "BLOCKQUOTE");

    el.dispatchEvent(new Event("blur", { bubbles: true }));
  };

  const uploadSlideImageFile = async (file) => {
    const dataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error("Failed to read image"));
      reader.readAsDataURL(file);
    });
    const res = await fetch(`${API_BASE}/slide/upload-asset`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ filename: file.name, data_base64: dataUrl.split(",")[1], path: getDocPath ? getDocPath() : undefined })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Upload failed (${res.status})`);
    return data;
  };

  // Replace one image in place (gizmo Replace… button, Insert ▸ Image while
  // an image is selected, or dropping a file onto an image). Caption/alt and
  // layout attributes are preserved, except placeholder alt text, which is
  // instructional and must not survive as the rendered figure caption.
  const replaceSlideImageWithFile = async (file, target) => {
    if (!file || !file.type.startsWith("image/") || !target) return;
    const { slideIdx, imgIdx } = target;
    if (typeof slideIdx !== "number" || typeof imgIdx !== "number" || slideIdx < 0 || imgIdx < 0) return;
    let newAlt;
    if (isPlaceholderImage(target.alt || "", target.src || "")) {
      const prompted = await appPrompt({
        title: "Replace Image",
        message: "Caption for this picture (shown under the image; leave empty for none):",
        defaultValue: "",
        placeholder: file.name,
        confirmLabel: "Replace"
      });
      if (prompted === null) return;
      newAlt = String(prompted || "").replace(/[\]\n]/g, "").trim();
    }
    try {
      const data = await uploadSlideImageFile(file);
      const replaced = await slideImages.replaceImageAt(slideIdx, imgIdx, data.path, newAlt);
      if (replaced) selectedItem = null;
    } catch (err) {
      await appAlert({ title: "Replace Image Failed", message: `Could not upload “${file.name}”: ${err.message}` });
    }
  };

  // The gizmo lives in the preview iframe; the file picker must be opened
  // from the parent window. sharedCtx is the object slide-image.js holds,
  // so attaching the handlers here (after its creation) is enough.
  let slideReplaceInputEl = null;
  let pendingSlideReplaceTarget = null;
  const requestReplaceImage = (target) => {
    pendingSlideReplaceTarget = target || null;
    if (!slideReplaceInputEl) {
      slideReplaceInputEl = document.createElement("input");
      slideReplaceInputEl.type = "file";
      slideReplaceInputEl.accept = "image/*";
      slideReplaceInputEl.style.display = "none";
      slideReplaceInputEl.addEventListener("change", () => {
        const file = slideReplaceInputEl.files?.[0];
        const target = pendingSlideReplaceTarget;
        pendingSlideReplaceTarget = null;
        slideReplaceInputEl.value = "";
        if (file && target) replaceSlideImageWithFile(file, target);
      });
      document.body.appendChild(slideReplaceInputEl);
    }
    slideReplaceInputEl.click();
  };
  sharedCtx.requestReplaceImage = requestReplaceImage;
  sharedCtx.replaceImageWithFile = (file, target) => replaceSlideImageWithFile(file, target);

  const uploadAndInsertImage = async (file) => {
    if (!file || !file.type.startsWith("image/")) return;
    // Insert ▸ Image while an image is selected replaces that image in
    // place instead of stacking a second absolutely-positioned copy over it.
    if (selectedItem?.type === "image" && typeof selectedItem.slideIdx === "number") {
      await replaceSlideImageWithFile(file, {
        slideIdx: selectedItem.slideIdx,
        imgIdx: selectedItem.index,
        src: selectedItem.el?.getAttribute?.("src") || "",
        alt: selectedItem.el?.alt || ""
      });
      return;
    }
    const { slides } = splitSlides(getQmd());
    if (getActiveContentSlideIndex(slides) < 0) {
      await appAlert({ title: "Select a Content Slide", message: "Navigate to a content slide before adding an image." });
      return;
    }
    try {
      const data = await uploadSlideImageFile(file);
      await insertIntoCurrentSlide(`![](${data.path}){.absolute top="175" left="290" width="460"}`);
    } catch {
      // No upload feedback in the old flow either; the new image simply
      // is not inserted.
    }
  };

  // Contextual bar for the currently selected block inside the slide
  // (Fragment / Delete), floating above the block — replaces the old
  // always-on "Delete Item" dock button, which alerted when nothing was
  // selected. Images keep their gizmo (with its own Delete in the badge).
  let blockBarEl = null;
  const BLOCK_LABELS = { column: "Column", fenceddiv: "Block", paragraph: "Text", rawlist: "List", callout: "Callout" };
  const FRAGMENT_TYPES = new Set(["column", "fenceddiv", "paragraph", "rawlist"]);

  const hideBlockBar = () => {
    blockBarEl?.classList.remove("is-visible");
  };

  const clearBlockSelection = () => {
    selectedItem = null;
    hideBlockBar();
  };

  const ensureBlockBar = () => {
    if (blockBarEl) return blockBarEl;
    const bar = document.createElement("div");
    bar.id = "qps-block-bar";
    bar.className = "qps-block-bar";
    bar.innerHTML = `
      <span class="qps-block-bar-label">Block</span>
      <button type="button" data-block-action="fragment" title="Toggle fragment animation">Fragment</button>
      <button type="button" data-block-action="delete" class="danger" title="Delete this block">Delete</button>
    `;
    bar.addEventListener("mousedown", (e) => e.preventDefault());
    bar.querySelector('[data-block-action="fragment"]').addEventListener("click", async () => {
      await toggleFragmentOnSelection();
    });
    bar.querySelector('[data-block-action="delete"]').addEventListener("click", async () => {
      // Only hide on an actual deletion; Cancel restores the popup
      // inside deleteSelectedBlock.
      if (await deleteSelectedBlock()) hideBlockBar();
    });
    document.body.appendChild(bar);
    blockBarEl = bar;
    return bar;
  };

  const showBlockBar = () => {
    const item = selectedItem;
    if (!active || !item?.el || item.type === "image") {
      hideBlockBar();
      return;
    }
    const doc = getIframeDoc();
    if (!doc?.body.contains(item.el)) {
      hideBlockBar();
      return;
    }
    const bar = ensureBlockBar();
    bar.querySelector(".qps-block-bar-label").textContent = BLOCK_LABELS[item.type] || "Block";
    const fragBtn = bar.querySelector('[data-block-action="fragment"]');
    if (fragBtn) fragBtn.style.display = FRAGMENT_TYPES.has(item.type) ? "" : "none";
    bar.classList.add("is-visible");
    const frameRect = previewFrame.getBoundingClientRect();
    const r = item.el.getBoundingClientRect();
    const barW = bar.offsetWidth || 180;
    const barH = bar.offsetHeight || 36;
    const margin = 8;
    let left = Math.max(margin, Math.min(frameRect.left + r.left, window.innerWidth - barW - margin));
    let top = frameRect.top + r.top - barH - margin;
    const headerBottom = document.getElementById("app-header")?.getBoundingClientRect().bottom || 0;
    if (top < headerBottom + margin) top = frameRect.top + r.bottom + margin;
    bar.style.left = `${Math.round(left)}px`;
    bar.style.top = `${Math.round(top)}px`;
  };

  const selectBlock = (item) => {
    selectedItem = item;
    if (item?.el) showBlockBar();
    else hideBlockBar();
  };

  const buildSlideThumbnails = () => {
    const listEl = document.getElementById("qps-slide-thumb-list");
    const doc = getIframeDoc();
    const deck = getDeck();
    if (!listEl || !doc) return;
    listEl.innerHTML = "";

    const sections = Array.from(doc.querySelectorAll(".reveal .slides section:not(.stack)"));
    const currentSec = deck && typeof deck.getCurrentSlide === "function" ? deck.getCurrentSlide() : null;

    sections.forEach((sec, idx) => {
      const card = document.createElement("button");
      card.type = "button";
      card.className = "qps-slide-thumb-card" + (sec === currentSec ? " active" : "");

      const num = document.createElement("span");
      num.className = "qps-slide-thumb-num";
      num.textContent = String(idx + 1);

      const title = document.createElement("span");
      title.className = "qps-slide-thumb-title";
      const h = sec.querySelector("h1, h2, .title");
      title.textContent = (h ? h.innerText : "").trim() || (sec.id === "title-slide" ? "Title Slide" : `Slide ${idx + 1}`);

      card.append(num, title);
      if (sec.querySelector("aside.notes")) {
        const noteTag = document.createElement("span");
        noteTag.className = "qps-thumb-notes";
        noteTag.textContent = "Notes";
        card.appendChild(noteTag);
      }
      const isTitleSlide = sec.id === "title-slide" || (idx === 0 && hasYamlTitle());
      if (!isTitleSlide) {
        const del = document.createElement("span");
        del.className = "qps-thumb-delete";
        del.textContent = "×";
        del.title = "Delete slide";
        del.setAttribute("role", "button");
        del.setAttribute("aria-label", "Delete slide");
        del.addEventListener("click", (e) => {
          e.stopPropagation();
          deleteSlideAt(idx);
        });
        card.appendChild(del);
      }
      card.onclick = () => {
        if (deck && typeof deck.getIndices === "function") {
          const indices = deck.getIndices(sec);
          deck.slide(indices.h, indices.v || 0);
        }
        buildSlideThumbnails();
      };
      listEl.appendChild(card);
    });
  };

  const suppressLegacyExtensionUi = (doc) => {
    if (!doc || doc.getElementById("qps-suppress-legacy-studio-ui")) return;
    const st = doc.createElement("style");
    st.id = "qps-suppress-legacy-studio-ui";
    st.textContent = `
      #studio-slide-sidebar, #studio-format-bar, #studio-dock, #studio-mode-btn,
      #studio-source-drawer, #studio-img-gizmo, #studio-mermaid-overlay-bar {
        display: none !important;
      }
      .reveal { left: 0 !important; width: 100% !important; }
      /* Edit mode: Reveal's presentation chrome (arrows, progress, slide
         number, overview toggle) duplicates the Slides sidebar + keyboard
         navigation — hide it while editing, keep it for Present view. */
      .reveal .controls, .reveal .progress, .reveal .slide-number, .slide-menu-button { display: none !important; }
      .reveal .slides section .fragment { opacity: 1 !important; visibility: visible !important; }
      .reveal .slides section .column:hover,
      .reveal .slides section .studio-fenced-div:hover,
      .reveal .slides section .studio-top-para:hover,
      .reveal .slides section .studio-raw-list:hover,
      .reveal .slides section .callout-body:hover,
      .reveal .slides section h1:hover,
      .reveal .slides section h2:hover,
      .reveal .slides section img:hover { outline: 1px dashed rgba(37, 99, 235, 0.55); border-radius: 4px; }
      .reveal .slides section [contenteditable="true"]:focus { outline: 2px solid #2563eb !important; background: rgba(37,99,235,0.04); }
    `;
    doc.head.appendChild(st);
  };

  const bindIframeSlideEditors = () => {
    const doc = getIframeDoc();
    if (!doc) return;
    suppressLegacyExtensionUi(doc);
    if (!active) return;

    const wireEditableSync = (el, commitFn) => {
      el.__qpsCommitFn = commitFn;
      if (el.dataset.qpsBound) return;
      el.dataset.qpsBound = "1";
      let timer = null;
      let lastCommitted = el.innerHTML;
      const runCommit = () => {
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
        dirtyCommits.delete(runCommit);
        if (el.innerHTML === lastCommitted) return Promise.resolve();
        lastCommitted = el.innerHTML;
        const fn = el.__qpsCommitFn;
        if (!fn) return Promise.resolve();
        const task = (async () => {
          await fn();
        })();
        pendingCommitPromise = task;
        return task;
      };
      const scheduleCommit = () => {
        if (el.innerHTML === lastCommitted) return;
        dirtyCommits.add(runCommit);
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => {
          runCommit();
        }, 150);
      };
      el.__qpsCommit = runCommit;
      el.addEventListener("input", scheduleCommit);
      el.addEventListener("keyup", scheduleCommit);
      el.addEventListener("blur", () => {
        runCommit();
      });
      const obs = new MutationObserver(scheduleCommit);
      obs.observe(el, { subtree: true, childList: true, characterData: true });
    };

    const iframeWin = getIframeWin();
    if (iframeWin && !iframeWin.__qpsBlurFlushBound) {
      iframeWin.__qpsBlurFlushBound = true;
      iframeWin.addEventListener("blur", () => {
        if (active) flushPendingEdits();
      });
    }
    // Block-bar click-away: the popup must not outlive its selection. A
    // pointerdown on non-editable slide area clears immediately (mirrors
    // the image gizmo in slide-image.js); focusout covers keyboard /
    // programmatic blur, deferred so a same-tick focus handler for the
    // newly clicked block can re-select first. Deliberately not "blur":
    // applyFormatCommand dispatches a synthetic blur after formatting
    // from the floating toolbar, which must keep the popup.
    if (!doc.__qpsBlockBarAwayBound) {
      doc.__qpsBlockBarAwayBound = true;
      doc.addEventListener("pointerdown", (e) => {
        if (!active) return;
        const el = selectedItem?.el;
        if (!el || el.contains(e.target)) return;
        if (e.target.closest?.("[contenteditable]")) return;
        clearBlockSelection();
      });
      doc.addEventListener("focusout", () => {
        setTimeout(() => {
          if (!active || getIframeDoc() !== doc) return;
          const el = selectedItem?.el;
          if (!el) return;
          const focusEl = doc.activeElement;
          if (focusEl === el || (focusEl && el.contains(focusEl))) return;
          clearBlockSelection();
        }, 0);
      });
    }
    if (!parentFlushBound) {
      parentFlushBound = true;
      document.addEventListener("pointerdown", (e) => {
        if (!active) return;
        flushPendingEdits();
        // Clicking parent chrome is also clicking away from slide
        // elements. The block bar and floating toolbar are exempt:
        // pointerdown precedes click, so clearing there would drop the
        // selection before Delete/Fragment/format could act on it.
        // Modal dialogs (.qps-dialog: confirms/prompts opened by those
        // actions) are exempt for the same reason — the selection must
        // survive until the dialog resolves.
        if (e.target.closest?.(".qps-dialog")) return;
        if (blockBarEl?.contains(e.target)) return;
        if (document.getElementById("floating-toolbar")?.contains(e.target)) return;
        clearBlockSelection();
      }, true);
    }

    const resolveTargetSlideIndex = (sec, fallbackIdx, slides) => {
      const origHeading = (sec.dataset.qpsOrigHeading || "").trim().toLowerCase();
      const extractHeading = (s) => {
        const m = String(s || "").match(/^#{1,2}\s+(.+?)(?:\s*\{[^}]*\})?\s*$/m);
        return m ? plainHeadingText(m[1]).toLowerCase() : "";
      };
      if (fallbackIdx >= 0 && fallbackIdx < slides.length) {
        if (!origHeading || extractHeading(slides[fallbackIdx]) === origHeading) {
          return fallbackIdx;
        }
      }
      if (origHeading) {
        const matchedIdx = slides.findIndex((s) => extractHeading(s) === origHeading);
        if (matchedIdx >= 0) return matchedIdx;
      }
      if (fallbackIdx >= 0 && fallbackIdx < slides.length) return fallbackIdx;
      return -1;
    };

    const titleSlide = doc.getElementById("title-slide");
    if (titleSlide) {
      [
        { sel: ".title, h1", key: "title" },
        { sel: ".subtitle, p.subtitle", key: "subtitle" },
        { sel: ".author, .quarto-title-author-name", key: "author" },
        { sel: ".institute, .quarto-title-institute", key: "institute" }
      ].forEach(({ sel, key }) => {
        const el = titleSlide.querySelector(sel);
        if (!el) return;
        el.contentEditable = "true";
        wireEditableSync(el, async () => {
          const safeVal = el.innerText.trim().replace(/"/g, '\\"');
          const qmd = getQmd();
          const regex = new RegExp(`^(${key}:\\s*).*$`, "m");
          if (regex.test(qmd)) {
            const next = qmd.replace(regex, `$1"${safeVal}"`);
            if (next !== qmd) await saveQmd(next);
          }
        });
      });
    }

    const contentSections = Array.from(doc.querySelectorAll(".reveal .slides section:not(#title-slide):not(.stack)")).filter((s) => s.children.length > 0);
    contentSections.forEach((sec, slideIdx) => {
      const heading = sec.querySelector("h1, h2");
      if (heading) {
        if (!sec.dataset.qpsOrigHeading) {
          sec.dataset.qpsOrigHeading = heading.innerText.trim().toLowerCase();
        }
        heading.contentEditable = "true";
        if (!heading.dataset.qpsKeyBound) {
          heading.dataset.qpsKeyBound = "1";
          heading.addEventListener("keydown", (e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              heading.blur();
            }
          });
        }
        wireEditableSync(heading, async () => {
          // Serialize inline markup (bold, colour spans, …) rather than
          // innerText, and preserve any trailing heading attributes
          // ({#sec-… .class}) — a span's own {style="…"} is attached to ']'
          // with no space, so it is never mistaken for heading attributes.
          const newTitleMd = Array.from(heading.childNodes).map(inlineHtmlToMd).join("").trim();
          const newTitle = heading.innerText.trim();
          const { frontmatter, slides } = splitSlides(getQmd());
          const targetIdx = resolveTargetSlideIndex(sec, slideIdx, slides);
          if (targetIdx >= 0 && slides[targetIdx]) {
            const nextSlide = slides[targetIdx].replace(/^(#{1,2})\s+(.*?)(?:\s+(\{[^}]*\}))?\s*$/m, (_full, hashes, _oldTitle, attrs) => {
              const attrPart = attrs ? ` ${attrs}` : "";
              return newTitleMd ? `${hashes} ${newTitleMd}${attrPart}` : `${hashes}${attrPart}`;
            });
            if (nextSlide !== slides[targetIdx]) {
              slides[targetIdx] = nextSlide;
              sec.dataset.qpsOrigHeading = newTitle.toLowerCase();
              await saveQmd(`${frontmatter}\n${slides.join("\n\n")}\n`);
              buildSlideThumbnails();
            }
          }
        });
      }

      Array.from(sec.querySelectorAll(".columns > .column")).forEach((colEl, colIdx) => {
        colEl.contentEditable = "true";
        if (!colEl.dataset.qpsFocusBound) {
          colEl.dataset.qpsFocusBound = "1";
          colEl.addEventListener("focus", () => { selectBlock({ type: "column", index: colIdx, el: colEl }); });
          colEl.addEventListener("keydown", (e) => {
            if (e.key === "Tab") {
              e.preventDefault();
              doc.execCommand(e.shiftKey ? "outdent" : "indent", false, null);
            }
          });
        }
        wireEditableSync(colEl, async () => {
          const newMd = domToMarkdown(colEl);
          const { frontmatter, slides } = splitSlides(getQmd());
          const targetIdx = resolveTargetSlideIndex(sec, slideIdx, slides);
          if (targetIdx < 0 || !slides[targetIdx]) return;
          const nextSlide = replaceNthColumnInSlide(slides[targetIdx], colIdx, newMd);
          if (nextSlide !== slides[targetIdx]) {
            slides[targetIdx] = nextSlide;
            await saveQmd(`${frontmatter}\n${slides.join("\n\n")}\n`);
          }
        });
      });

      const standaloneDivs = Array.from(sec.querySelectorAll(":scope > div")).filter(
        (d) =>
          !d.classList.contains("columns") &&
          !d.classList.contains("callout") &&
          !d.classList.contains("cell") &&
          !d.classList.contains("sourceCode") &&
          !d.classList.contains("quarto-figure") &&
          !d.querySelector(".mermaid, svg[id^='mermaid']")
      );
      standaloneDivs.forEach((divEl, divIdx) => {
        divEl.classList.add("studio-fenced-div");
        divEl.contentEditable = "true";
        if (!divEl.dataset.qpsFocusBound) {
          divEl.dataset.qpsFocusBound = "1";
          divEl.addEventListener("focus", () => { selectBlock({ type: "fenceddiv", index: divIdx, el: divEl }); });
          divEl.addEventListener("keydown", (e) => {
            if (e.key === "Tab") {
              e.preventDefault();
              doc.execCommand(e.shiftKey ? "outdent" : "indent", false, null);
            }
          });
        }
        wireEditableSync(divEl, async () => {
          const newMd = domToMarkdown(divEl);
          const { frontmatter, slides } = splitSlides(getQmd());
          const targetIdx = resolveTargetSlideIndex(sec, slideIdx, slides);
          if (targetIdx < 0 || !slides[targetIdx]) return;
          const nextSlide = replaceNthStandaloneDiv(slides[targetIdx], divIdx, ({ openLine, closeLine }) => `${openLine}\n${newMd}\n${closeLine}`);
          if (nextSlide !== slides[targetIdx]) {
            slides[targetIdx] = nextSlide;
            await saveQmd(`${frontmatter}\n${slides.join("\n\n")}\n`);
          }
        });
      });

      const topParas = Array.from(sec.querySelectorAll(":scope > p, :scope > blockquote")).filter(
        (el) => !el.querySelector("img") && el.textContent.trim() !== ""
      );
      topParas.forEach((pEl, pIdx) => {
        pEl.classList.add("studio-top-para");
        pEl.contentEditable = "true";
        if (!pEl.dataset.qpsFocusBound) {
          pEl.dataset.qpsFocusBound = "1";
          pEl.addEventListener("focus", () => { selectBlock({ type: "paragraph", index: pIdx, el: pEl }); });
          pEl.addEventListener("keydown", (e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              doc.execCommand("insertLineBreak");
            }
          });
        }
        wireEditableSync(pEl, async () => {
          const rawMd = domToMarkdown(pEl);
          const newMd = pEl.tagName.toLowerCase() === "p" ? rawMd.replace(/\n+/g, "\n\n") : rawMd;
          const { frontmatter, slides } = splitSlides(getQmd());
          const targetIdx = resolveTargetSlideIndex(sec, slideIdx, slides);
          if (targetIdx < 0 || !slides[targetIdx]) return;
          const nextSlide = replaceNthTopParagraph(slides[targetIdx], pIdx, newMd);
          if (nextSlide !== slides[targetIdx]) {
            slides[targetIdx] = nextSlide;
            await saveQmd(`${frontmatter}\n${slides.join("\n\n")}\n`);
          }
        });
      });

      const rawLists = Array.from(sec.querySelectorAll(":scope > ul, :scope > ol"));
      rawLists.forEach((listEl, listIdx) => {
        listEl.classList.add("studio-raw-list");
        listEl.contentEditable = "true";
        if (!listEl.dataset.qpsFocusBound) {
          listEl.dataset.qpsFocusBound = "1";
          listEl.addEventListener("focus", () => { selectBlock({ type: "rawlist", index: listIdx, el: listEl }); });
          listEl.addEventListener("keydown", (e) => {
            if (e.key === "Tab") {
              e.preventDefault();
              doc.execCommand(e.shiftKey ? "outdent" : "indent", false, null);
            }
          });
        }
        wireEditableSync(listEl, async () => {
          const newListMd = domToMarkdown(listEl);
          const { frontmatter, slides } = splitSlides(getQmd());
          const targetIdx = resolveTargetSlideIndex(sec, slideIdx, slides);
          if (targetIdx < 0 || !slides[targetIdx]) return;
          const nextSlide = replaceNthRawList(slides[targetIdx], listIdx, newListMd);
          if (nextSlide !== slides[targetIdx]) {
            slides[targetIdx] = nextSlide;
            await saveQmd(`${frontmatter}\n${slides.join("\n\n")}\n`);
          }
        });
      });

      Array.from(sec.querySelectorAll(".callout")).forEach((calloutEl, calloutIdx) => {
        const bodyEl = calloutEl.querySelector(".callout-body") || calloutEl;
        bodyEl.contentEditable = "true";
        if (!bodyEl.dataset.qpsFocusBound) {
          bodyEl.dataset.qpsFocusBound = "1";
          bodyEl.addEventListener("focus", () => { selectBlock({ type: "callout", index: calloutIdx, el: bodyEl }); });
        }
        wireEditableSync(bodyEl, async () => {
          const newBodyMd = domToMarkdown(bodyEl);
          const { frontmatter, slides } = splitSlides(getQmd());
          const targetIdx = resolveTargetSlideIndex(sec, slideIdx, slides);
          if (targetIdx < 0 || !slides[targetIdx]) return;
          let counter = 0;
          const nextSlide = slides[targetIdx].replace(/(:::\s*\{[^}]*\.callout[^}]*\}\n)([\s\S]*?)(\n:::)/g, (full, openTag, _old, closeTag) => {
            return counter++ === calloutIdx ? `${openTag}${newBodyMd}${closeTag}` : full;
          });
          if (nextSlide !== slides[targetIdx]) {
            slides[targetIdx] = nextSlide;
            await saveQmd(`${frontmatter}\n${slides.join("\n\n")}\n`);
          }
        });
      });

      mermaid.bindSection(sec, previewFrame, slideIdx);
      slideImages.bindSection(sec, doc, slideIdx, (item) => { selectedItem = item; hideBlockBar(); });
    });

    const deck = getDeck();
    if (deck && !deck.__qpsSlideEventsBound) {
      deck.__qpsSlideEventsBound = true;
      deck.on("slidechanged", () => {
        clearBlockSelection();
        mermaid.hideOverlayBar();
        slideImages.hideGizmo();
        captureSlideRestore();
        buildSlideThumbnails();
        bindIframeSlideEditors();
      });
    }
    applyPendingSlideRestore();
    buildSlideThumbnails();
  };

  const presentFullScreen = () => {
    if (previewFrame?.src && previewFrame.src !== "about:blank") {
      window.open(previewFrame.src.split("?")[0], "_blank", "noopener");
    }
  };

  const ensureSlideShell = () => {
    if (shellMounted || !previewPane) return;
    shellMounted = true;

    const stageRow = document.createElement("div");
    stageRow.id = "qps-slide-stage-row";

    const sidebar = document.createElement("aside");
    sidebar.id = "qps-slide-sidebar";
    sidebar.className = "hidden";
    sidebar.innerHTML = '<div class="qps-slide-sidebar-hdr"><span>Slides</span></div><div id="qps-slide-thumb-list"></div>';

    // "+ Slide" dropdown in the sidebar header (mirrors the Files pane's
    // "+ New"): replaces the old bottom-dock <select> with an app-style menu.
    const hdr = sidebar.querySelector(".qps-slide-sidebar-hdr");
    const addWrap = document.createElement("div");
    addWrap.className = "dropdown qps-add-slide-wrap";
    const addBtn = document.createElement("button");
    addBtn.type = "button";
    addBtn.className = "panel-toggle qps-add-slide-btn";
    addBtn.title = "Add a new slide (choose a layout)";
    addBtn.setAttribute("aria-haspopup", "menu");
    addBtn.innerHTML = '+ Slide <span class="menu-caret" aria-hidden="true">&#9662;</span>';
    const addMenu = document.createElement("div");
    addMenu.className = "dropdown-menu dropdown-menu-right hidden qps-add-slide-menu";
    addMenu.setAttribute("role", "menu");
    // Grouped PowerPoint-style layout picker: group labels + a mini
    // placeholder diagram per layout (from slide-layouts.js registry).
    for (const group of LAYOUT_GROUPS) {
      const layouts = SLIDE_LAYOUTS.filter((l) => l.group === group);
      if (!layouts.length) continue;
      const groupLabel = document.createElement("div");
      groupLabel.className = "dropdown-label";
      groupLabel.textContent = group;
      addMenu.appendChild(groupLabel);
      for (const layout of layouts) {
        const item = document.createElement("button");
        item.type = "button";
        item.className = "menu-item";
        item.title = layout.hint || layout.label;
        item.innerHTML = `<span class="menu-check"></span><span class="menu-icon qps-layout-icon">${layout.icon}</span><span class="menu-label">${layout.label}</span>`;
        item.addEventListener("click", async () => {
          addMenu.classList.add("hidden");
          await addSlideOfType(layout.id);
        });
        addMenu.appendChild(item);
      }
    }
    addBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      addMenu.classList.toggle("hidden");
    });
    document.addEventListener("click", (e) => {
      if (!addWrap.contains(e.target)) addMenu.classList.add("hidden");
    });
    addWrap.append(addBtn, addMenu);
    hdr.appendChild(addWrap);

    const frameHost = document.createElement("div");
    frameHost.id = "qps-slide-frame-host";
    if (previewFrame.parentElement === previewPane) {
      previewPane.insertBefore(stageRow, previewFrame);
      stageRow.append(sidebar, frameHost);
      frameHost.appendChild(previewFrame);
    }

    const imgInput = document.createElement("input");
    imgInput.type = "file";
    imgInput.accept = "image/*";
    imgInput.style.display = "none";
    imgInput.onchange = () => { if (imgInput.files?.[0]) uploadAndInsertImage(imgInput.files[0]); imgInput.value = ""; };
    document.body.appendChild(imgInput);
    slideImgInputEl = imgInput;

    window.addEventListener("resize", () => {
      if (blockBarEl?.classList.contains("is-visible")) showBlockBar();
    });
  };

  const setActive = (enabled) => {
    active = Boolean(enabled);
    ensureSlideShell();
    document.body.classList.toggle("slide-editor-active", active);
    document.getElementById("qps-slide-sidebar")?.classList.toggle("hidden", !active);
    if (active) {
      document.getElementById("outline-sidebar")?.classList.add("hidden");
      setTimeout(bindIframeSlideEditors, 150);
    } else {
      flushPendingEdits();
      hideBlockBar();
      mermaid.hideOverlayBar();
      slideImages.hideGizmo();
    }
  };

  const onPreviewIframeLoaded = () => {
    const doc = getIframeDoc();
    if (!doc) return;
    suppressLegacyExtensionUi(doc);
    if (active) {
      setTimeout(bindIframeSlideEditors, 200);
    }
  };

  return {
    setActive,
    onPreviewIframeLoaded,
    applyFormatCommand,
    presentFullScreen,
    captureSlideRestore,
    flushPendingEdits,
    addSlideOfType,
    deleteSlideAt,
    deleteCurrentSlide,
    insertSlideBlock,
    openSlideAction
  };
}
