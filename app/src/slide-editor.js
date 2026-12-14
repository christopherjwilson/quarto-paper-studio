// app/src/slide-editor.js
// Studio-native Visual Slide Editor shell for Reveal.js presentations.

import { createSlideMermaid } from "./slide-mermaid.js";
import { createSlideBg } from "./slide-bg.js";
import { createSlideTheme } from "./slide-theme.js";
import { createSlideNotes } from "./slide-notes.js";
import { createSlideImageController } from "./slide-image.js";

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
        return m && m[1].replace(/[*_`]/g, "").trim().toLowerCase() === domHeading;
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
    appAlert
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
    const inner = Array.from(node.childNodes).map(inlineHtmlToMd).join("");
    if (tag === "strong" || tag === "b") return inner.trim() ? `**${inner}**` : "";
    if (tag === "em" || tag === "i") return inner.trim() ? `*${inner}*` : "";
    if (tag === "code") return inner.trim() ? `\`${inner}\`` : "";
    if (tag === "a") return inner.trim() ? `[${inner}](${node.getAttribute("href") || ""})` : "";
    if (tag === "br") return "\n";
    return inner;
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

  const SLIDE_TEMPLATES = {
    bullets: `## New Slide\n\n- Point 1\n- Point 2`,
    section: `# Section Title`,
    hero: `## WE ARE BUILDING THE FUTURE\n\nA concise **statement** or positioning summary that commands attention.`,
    columns: `## Two-Column Slide\n\n:::: {.columns}\n::: {.column width="50%"}\n- Left point 1\n- Left point 2\n:::\n::: {.column width="50%"}\n- Right point 1\n- Right point 2\n:::\n::::`,
    showcase: `## Point The Way\n\n:::: {.columns}\n::: {.column width="55%"}\n**Lead with clarity.**\n\nPair a bold statement on the left with a diagram or key takeaways on the right.\n:::\n::: {.column width="45%"}\n- Key metric or takeaway 1\n- Key metric or takeaway 2\n:::\n::::`,
    metrics: `## Key Numbers\n\n:::: {.columns .studio-metrics-grid}\n::: {.column width="33%"}\n**300+**\n\nProjects delivered\n:::\n::: {.column width="33%"}\n**150**\n\nActive collaborators\n:::\n::: {.column width="33%"}\n**8**\n\nPartner institutions\n:::\n::::`,
    cards: `## Team & Highlights\n\n:::: {.columns .studio-cards-grid}\n::: {.column width="25%"}\n**CARD ONE**\n\nSummary\n:::\n::: {.column width="25%"}\n**CARD TWO**\n\nSummary\n:::\n::: {.column width="25%"}\n**CARD THREE**\n\nSummary\n:::\n::: {.column width="25%"}\n**CARD FOUR**\n\nSummary\n:::\n::::`
  };

  const addSlideOfType = async (type) => {
    const { frontmatter, slides } = splitSlides(getQmd());
    slides.push(SLIDE_TEMPLATES[type] || SLIDE_TEMPLATES.bullets);
    await saveQmd(`${frontmatter}\n${slides.join("\n\n")}\n`, { jumpToLast: true, autoRender: true });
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
    if (!selectedItem) {
      await appAlert({ title: "No Block Selected", message: "Click an image, text block, list, or callout on a slide first." });
      return;
    }
    const { frontmatter, slides } = splitSlides(getQmd());
    const idx = getActiveContentSlideIndex(slides);
    if (idx < 0 || !slides[idx]) return;

    const ok = await appConfirm({
      title: "Delete Item",
      message: "Remove the selected item from this slide?",
      confirmLabel: "Delete",
      danger: true
    });
    if (!ok) return;

    if (selectedItem.type === "column") {
      let c = 0;
      slides[idx] = slides[idx]
        .replace(/:::\s*\{[^}]*\.column\b[^}]*\}\n[\s\S]*?\n:::\n?/g, (f) => (c++ === selectedItem.index ? "" : f))
        .replace(/:{3,}\s*\{[^}]*\.columns\b[^}]*\}\s*:{3,}\n?/g, "")
        .trim();
    } else if (selectedItem.type === "fenceddiv") {
      slides[idx] = replaceNthStandaloneDiv(slides[idx], selectedItem.index, () => "").trim();
    } else if (selectedItem.type === "paragraph") {
      slides[idx] = replaceNthTopParagraph(slides[idx], selectedItem.index, "").trim();
    } else if (selectedItem.type === "rawlist") {
      slides[idx] = replaceNthRawList(slides[idx], selectedItem.index, "").trim();
    } else if (selectedItem.type === "callout") {
      let c = 0;
      slides[idx] = slides[idx].replace(/:::\s*\{[^}]*\.callout[^}]*\}\n[\s\S]*?\n:::\n?/g, (f) => (c++ === selectedItem.index ? "" : f)).trim();
    } else if (selectedItem.type === "image") {
      await slideImages.deleteImageAt(idx, selectedItem.index);
      selectedItem = null;
      return;
    }
    selectedItem = null;
    await saveQmd(`${frontmatter}\n${slides.join("\n\n")}\n`, { autoRender: true });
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

  const applyFormatCommand = async (cmd) => {
    if (cmd === "fragment") {
      await toggleFragmentOnSelection();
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

  const uploadAndInsertImage = async (file) => {
    if (!file || !file.type.startsWith("image/")) return;
    const { slides } = splitSlides(getQmd());
    if (getActiveContentSlideIndex(slides) < 0) {
      await appAlert({ title: "Select a Content Slide", message: "Navigate to a content slide before adding an image." });
      return;
    }
    const reader = new FileReader();
    reader.onload = async () => {
      const base64 = String(reader.result).split(",")[1];
      const res = await fetch(`${API_BASE}/slide/upload-asset`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ filename: file.name, data_base64: base64, path: getDocPath ? getDocPath() : undefined })
      });
      if (res.ok) {
        const data = await res.json();
        await insertIntoCurrentSlide(`![](${data.path}){.absolute top="175" left="290" width="460"}`);
      }
    };
    reader.readAsDataURL(file);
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
        noteTag.textContent = "Notes";
        noteTag.style.fontSize = "10px";
        noteTag.style.padding = "1px 5px";
        noteTag.style.borderRadius = "4px";
        noteTag.style.border = "1px solid var(--border, #d0d7de)";
        noteTag.style.marginLeft = "auto";
        noteTag.style.opacity = "0.8";
        card.appendChild(noteTag);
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
    if (!parentFlushBound) {
      parentFlushBound = true;
      document.addEventListener("pointerdown", () => {
        if (active) flushPendingEdits();
      }, true);
    }

    const resolveTargetSlideIndex = (sec, fallbackIdx, slides) => {
      const origHeading = (sec.dataset.qpsOrigHeading || "").trim().toLowerCase();
      const extractHeading = (s) => {
        const m = String(s || "").match(/^#{1,2}\s+(.+?)(?:\s*\{[^}]*\})?\s*$/m);
        return m ? m[1].replace(/[*_`]/g, "").trim().toLowerCase() : "";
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
          const newTitle = heading.innerText.trim();
          const { frontmatter, slides } = splitSlides(getQmd());
          const targetIdx = resolveTargetSlideIndex(sec, slideIdx, slides);
          if (targetIdx >= 0 && slides[targetIdx]) {
            const nextSlide = slides[targetIdx].replace(/^(#{1,2})\s+.*$/m, `$1 ${newTitle}`);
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
          colEl.addEventListener("focus", () => { selectedItem = { type: "column", index: colIdx, el: colEl }; });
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
          divEl.addEventListener("focus", () => { selectedItem = { type: "fenceddiv", index: divIdx, el: divEl }; });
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
          pEl.addEventListener("focus", () => { selectedItem = { type: "paragraph", index: pIdx, el: pEl }; });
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
          listEl.addEventListener("focus", () => { selectedItem = { type: "rawlist", index: listIdx, el: listEl }; });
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
          bodyEl.addEventListener("focus", () => { selectedItem = { type: "callout", index: calloutIdx, el: bodyEl }; });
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
      slideImages.bindSection(sec, doc, slideIdx, (item) => { selectedItem = item; });
    });

    const deck = getDeck();
    if (deck && !deck.__qpsSlideEventsBound) {
      deck.__qpsSlideEventsBound = true;
      deck.on("slidechanged", () => {
        selectedItem = null;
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
    sidebar.innerHTML = '<div class="qps-slide-sidebar-hdr">Slides</div><div id="qps-slide-thumb-list"></div>';

    const frameHost = document.createElement("div");
    frameHost.id = "qps-slide-frame-host";
    if (previewFrame.parentElement === previewPane) {
      previewPane.insertBefore(stageRow, previewFrame);
      stageRow.append(sidebar, frameHost);
      frameHost.appendChild(previewFrame);
    }

    const dock = document.createElement("div");
    dock.id = "qps-slide-dock";
    dock.className = "qps-slide-bar hidden";

    const imgInput = document.createElement("input");
    imgInput.type = "file";
    imgInput.accept = "image/*";
    imgInput.style.display = "none";
    imgInput.onchange = () => { if (imgInput.files?.[0]) uploadAndInsertImage(imgInput.files[0]); imgInput.value = ""; };
    document.body.appendChild(imgInput);

    const slideSelect = document.createElement("select");
    slideSelect.title = "Add New Slide";
    slideSelect.innerHTML = `
      <option value="">+ Add Slide...</option>
      <option value="bullets">Title + Bullets (##)</option>
      <option value="section">Section Header (#)</option>
      <option value="hero">Hero Statement</option>
      <option value="columns">Two Columns</option>
      <option value="showcase">Split Showcase</option>
      <option value="metrics">3-Column Metrics</option>
      <option value="cards">4-Card Grid</option>
    `;
    slideSelect.onchange = async () => {
      if (!slideSelect.value) return;
      const t = slideSelect.value;
      slideSelect.value = "";
      await addSlideOfType(t);
    };
    dock.appendChild(slideSelect);

    const dockActions = [
      { label: "+ Text", fn: () => insertIntoCurrentSlide("New text block") },
      { label: "+ Bullets", fn: () => insertIntoCurrentSlide("- First item\n- Second item") },
      { label: "+ Callout", fn: () => insertIntoCurrentSlide('::: {.callout-note icon="false"}\n- **Key note:** Click to edit\n:::') },
      { label: "+ 2 Columns", fn: () => insertIntoCurrentSlide(':::: {.columns}\n::: {.column width="50%"}\n- Left point\n:::\n::: {.column width="50%"}\n- Right point\n:::\n::::') },
      { label: "+ Image", fn: () => imgInput.click() },
      { label: "+ Diagram", fn: () => mermaid.insertDefault() },
      { label: "+ R Chunk", fn: () => insertIntoCurrentSlide("```{r}\n#| echo: false\nplot(cars)\n```") },
      { label: "Delete Item", danger: true, fn: deleteSelectedBlock },
      { label: "Delete Slide", danger: true, fn: deleteCurrentSlide },
      { label: "Slide Bg", fn: () => slideBg.openEditor() },
      { label: "Notes", fn: () => slideNotes.openEditor() },
      { label: "Theme", accent: true, fn: () => slideTheme.openEditor() }
    ];

    dockActions.forEach(({ label, danger, accent, fn }) => {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = label;
      if (danger) b.className = "danger";
      if (accent) b.className = "accent";
      b.onclick = () => fn();
      dock.appendChild(b);
    });

    previewPane.appendChild(dock);
  };

  const setActive = (enabled) => {
    active = Boolean(enabled);
    ensureSlideShell();
    document.body.classList.toggle("slide-editor-active", active);
    document.getElementById("qps-slide-sidebar")?.classList.toggle("hidden", !active);
    document.getElementById("qps-slide-dock")?.classList.toggle("hidden", !active);
    if (active) {
      document.getElementById("outline-sidebar")?.classList.add("hidden");
      setTimeout(bindIframeSlideEditors, 150);
    } else {
      flushPendingEdits();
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

  return { setActive, onPreviewIframeLoaded, applyFormatCommand, presentFullScreen, captureSlideRestore, flushPendingEdits };
}
