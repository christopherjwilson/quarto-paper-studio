// _extensions/paper-studio/src/serializer.js
// Lossless HTML DOM -> Quarto Markdown serializer for contentEditable blocks.

const ELEMENT_NODE = 1;
const TEXT_NODE = 3;

function collapseInlineWhitespace(text) {
  return text.replace(/\r?\n/g, " ").replace(/[ \t]+/g, " ");
}

function wrapInlineCode(raw) {
  const matches = raw.match(/`+/g);
  const maxRun = matches ? Math.max(...matches.map((m) => m.length)) : 0;
  const fence = "`".repeat(maxRun + 1);
  const needsPadding = raw.startsWith("`") || raw.endsWith("`");
  return needsPadding ? `${fence} ${raw} ${fence}` : `${fence}${raw}${fence}`;
}

function serializeFootnoteRef(el, docRoot) {
  const href = el.getAttribute("href") || "";
  if (!href.startsWith("#")) return el.textContent || "";

  const targetId = href.slice(1);
  const fnEl = docRoot ? docRoot.getElementById(targetId) : null;
  if (!fnEl) {
    const inlineStored = el.getAttribute("data-studio-footnote");
    return inlineStored ? `^[${inlineStored}]` : "";
  }

  const clone = fnEl.cloneNode(true);
  const backLinks = clone.querySelectorAll(".footnote-back, a[role='doc-backlink']");
  for (const link of backLinks) link.remove();

  const inner = serializeChildren(clone, { docRoot, listDepth: 0 }).trim();
  return `^[${inner}]`;
}

function serializeInlineNode(node, ctx) {
  if (node.nodeType === TEXT_NODE) {
    return collapseInlineWhitespace(node.nodeValue || "");
  }
  if (node.nodeType !== ELEMENT_NODE) {
    return "";
  }

  const tag = node.tagName.toLowerCase();

  if (node.hasAttribute("data-studio-qmd")) {
    return node.getAttribute("data-studio-qmd");
  }

  if (node.hasAttribute("data-studio-latex")) {
    const latex = node.getAttribute("data-studio-latex");
    const mtype = node.getAttribute("data-studio-math-type") || "inline";
    return mtype === "display" ? `$$\n${latex}\n$$` : `$${latex}$`;
  }

  if (tag === "a" && node.classList.contains("quarto-xref")) {
    const href = node.getAttribute("href") || "";
    if (href.startsWith("#")) {
      return `@${href.slice(1)}`;
    }
  }

  if (tag === "a" && node.classList.contains("footnote-ref")) {
    return serializeFootnoteRef(node, ctx.docRoot);
  }

  if (tag === "span" && node.classList.contains("citation") && node.hasAttribute("data-cites")) {
    const keys = node.getAttribute("data-cites").trim().split(/\s+/).filter(Boolean);
    if (keys.length > 0) {
      return `[${keys.map((k) => `@${k}`).join("; ")}]`;
    }
  }

  if (node.classList.contains("katex") || node.classList.contains("katex-display")) {
    const annotation = node.querySelector('annotation[encoding="application/x-tex"]');
    if (annotation) {
      const tex = annotation.textContent.trim();
      return node.classList.contains("katex-display") ? `$$\n${tex}\n$$` : `$${tex}$`;
    }
  }

  if (tag === "br") {
    return "  \n";
  }

  if (tag === "code") {
    return wrapInlineCode(node.textContent || "");
  }

  const inner = serializeChildren(node, ctx);

  switch (tag) {
    case "strong":
    case "b":
      return inner.trim() ? `**${inner}**` : "";
    case "em":
    case "i":
      return inner.trim() ? `*${inner}*` : "";
    case "del":
    case "s":
      return inner.trim() ? `~~${inner}~~` : "";
    case "sup":
      if (node.children.length === 1 && node.children[0].classList.contains("footnote-ref")) {
        return inner;
      }
      return inner.trim() ? `^${inner}^` : "";
    case "sub":
      return inner.trim() ? `~${inner}~` : "";
    case "a": {
      const href = node.getAttribute("href") || "";
      const title = node.getAttribute("title");
      const titlePart = title ? ` "${title.replace(/"/g, '\\"')}"` : "";
      return `[${inner}](${href}${titlePart})`;
    }
    case "span":
      return inner;
    default:
      return inner;
  }
}

function serializeList(listEl, ordered, ctx) {
  const indent = "    ".repeat(ctx.listDepth);
  const start = ordered ? parseInt(listEl.getAttribute("start") || "1", 10) : 1;
  const items = [];
  let idx = start;

  for (const child of listEl.children) {
    if (child.tagName.toLowerCase() !== "li") continue;
    const marker = ordered ? `${idx}. ` : "- ";
    idx += 1;

    const parts = [];
    for (const liChild of child.childNodes) {
      if (liChild.nodeType === ELEMENT_NODE) {
        const subTag = liChild.tagName.toLowerCase();
        if (subTag === "ul") {
          parts.push("\n" + serializeList(liChild, false, { ...ctx, listDepth: ctx.listDepth + 1 }));
          continue;
        }
        if (subTag === "ol") {
          parts.push("\n" + serializeList(liChild, true, { ...ctx, listDepth: ctx.listDepth + 1 }));
          continue;
        }
        if (subTag === "p") {
          parts.push(serializeChildren(liChild, ctx).trim());
          continue;
        }
      }
      parts.push(serializeInlineNode(liChild, ctx));
    }

    const body = parts.join("").replace(/^\s+/, "").replace(/[ \t]+$/, "");
    items.push(`${indent}${marker}${body}`);
  }

  return items.join("\n");
}

function serializeBlockquote(bqEl, ctx) {
  const inner = serializeBlockChildren(bqEl, ctx).trim();
  return inner
    .split("\n")
    .map((line) => (line.trim() === "" ? ">" : `> ${line}`))
    .join("\n");
}

function serializeHeader(headerEl, ctx) {
  const level = parseInt(headerEl.tagName.slice(1), 10) || 1;
  const hashes = "#".repeat(Math.min(Math.max(level, 1), 6));

  const clone = headerEl.cloneNode(true);
  for (const numSpan of clone.querySelectorAll(".header-section-number, .anchorjs-link")) {
    numSpan.remove();
  }
  const text = serializeChildren(clone, ctx).trim();

  const attrs = [];
  const id = headerEl.getAttribute("id");
  if (id && id.startsWith("sec-")) {
    attrs.push(`#${id}`);
  }
  const ignoredClasses = new Set(["studio-block", "studio-dirty", "anchored", "title"]);
  for (const cls of headerEl.classList) {
    if (!ignoredClasses.has(cls) && !cls.startsWith("level")) {
      attrs.push(`.${cls}`);
    }
  }
  const suffix = attrs.length > 0 ? ` {${attrs.join(" ")}}` : "";
  return `${hashes} ${text}${suffix}`;
}

function serializeCallout(calloutEl, ctx) {
  const calloutClass = Array.from(calloutEl.classList).find((c) => c.startsWith("callout-")) || "callout-note";
  const titleEl = calloutEl.querySelector(".callout-title-container, .callout-caption-container");
  const bodyEl = calloutEl.querySelector(".callout-body-container, .callout-body");

  const title = titleEl ? serializeChildren(titleEl, ctx).trim() : "";
  const body = bodyEl ? serializeBlockChildren(bodyEl, ctx).trim() : serializeBlockChildren(calloutEl, ctx).trim();

  const headerLine = title ? `::: {.${calloutClass} title="${title.replace(/"/g, '\\"')}"}` : `::: {.${calloutClass}}`;
  return `${headerLine}\n${body}\n:::`;
}

function serializeChildren(el, ctx) {
  let out = "";
  for (const child of el.childNodes) {
    out += serializeInlineNode(child, ctx);
  }
  return out;
}

function serializeBlockChildren(container, ctx) {
  const blocks = [];
  let inlineBuffer = "";

  const flushInline = () => {
    const trimmed = inlineBuffer.trim();
    if (trimmed) blocks.push(trimmed);
    inlineBuffer = "";
  };

  for (const child of container.childNodes) {
    if (child.nodeType === ELEMENT_NODE) {
      const tag = child.tagName.toLowerCase();
      if (/^h[1-6]$/.test(tag)) {
        flushInline();
        blocks.push(serializeHeader(child, ctx));
        continue;
      }
      if (tag === "p") {
        flushInline();
        const pText = serializeChildren(child, ctx).trim();
        if (pText) blocks.push(pText);
        continue;
      }
      if (tag === "ul") {
        flushInline();
        blocks.push(serializeList(child, false, ctx));
        continue;
      }
      if (tag === "ol") {
        flushInline();
        blocks.push(serializeList(child, true, ctx));
        continue;
      }
      if (tag === "blockquote") {
        flushInline();
        blocks.push(serializeBlockquote(child, ctx));
        continue;
      }
      if (tag === "div") {
        flushInline();
        const inner = serializeBlockChildren(child, ctx).trim();
        if (inner) blocks.push(inner);
        continue;
      }
    }
    inlineBuffer += serializeInlineNode(child, ctx);
  }

  flushInline();
  return blocks.join("\n\n");
}

export function serializeStudioBlock(blockEl, options = {}) {
  const ctx = {
    docRoot: options.docRoot || blockEl.ownerDocument || null,
    listDepth: 0
  };

  const blockType = blockEl.getAttribute("data-studio-block-type") || "";

  if (blockType.startsWith("header-") || /^H[1-6]$/.test(blockEl.tagName)) {
    return serializeHeader(blockEl, ctx);
  }
  if (blockType === "callout") {
    return serializeCallout(blockEl, ctx);
  }
  return serializeBlockChildren(blockEl, ctx).trim();
}
