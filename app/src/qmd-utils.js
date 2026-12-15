// _extensions/paper-studio/src/qmd-parser.js
// Fence-aware .qmd frontmatter, block, and cross-reference parser/patcher.

/**
 * Splits YAML frontmatter from body and normalizes trailing newlines after `---`.
 * @param {string} qmd
 * @returns {{ hasFrontmatter: boolean, frontmatter: string, body: string }}
 */
export function splitFrontmatter(qmd) {
  const normalized = qmd.replace(/\r\n/g, "\n");
  const match = normalized.match(/^---\n([\s\S]*?)\n---(?:\n+|$)/);
  if (!match) {
    return { hasFrontmatter: false, frontmatter: "", body: normalized };
  }
  const frontmatter = match[1];
  const body = normalized.slice(match[0].length);
  return { hasFrontmatter: true, frontmatter, body };
}

/**
 * Rejoins frontmatter and body with exactly one blank line after the closing `---`.
 */
export function joinFrontmatter(frontmatter, body) {
  const cleanBody = body.replace(/^\n+/, "");
  if (!frontmatter || !frontmatter.trim()) {
    return cleanBody;
  }
  return `---\n${frontmatter.replace(/\n+$/, "")}\n---\n\n${cleanBody}`;
}

/**
 * Reads top-level scalar YAML fields from frontmatter text.
 */
export function parseYamlFields(frontmatter) {
  const keys = [
    "title",
    "subtitle",
    "author",
    "affiliation",
    "abstract",
    "bibliography",
    "csl",
    "number-sections",
    "toc"
  ];
  const result = {};
  for (const key of keys) {
    const re = new RegExp(`^${key}:\\s*(.*)$`, "m");
    const m = frontmatter.match(re);
    if (m) {
      let val = m[1].trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      result[key] = val;
    } else {
      result[key] = "";
    }
  }
  return result;
}

/**
 * Updates or inserts top-level scalar YAML fields in frontmatter text.
 */
export function updateYamlFields(frontmatter, updates) {
  const lines = frontmatter ? frontmatter.split("\n") : [];
  const boolKeys = new Set(["number-sections", "toc"]);

  for (const [key, rawVal] of Object.entries(updates)) {
    const val = String(rawVal ?? "").trim();
    const re = new RegExp(`^${key}:\\s*.*$`);
    const idx = lines.findIndex((l) => re.test(l));

    if (val === "") {
      if (idx !== -1) lines.splice(idx, 1);
      continue;
    }

    let formatted;
    if (boolKeys.has(key)) {
      formatted = `${key}: ${val === "true" ? "true" : "false"}`;
    } else if (/[:#[\]{}&*!|>'"%@`]/.test(val)) {
      formatted = `${key}: "${val.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
    } else {
      formatted = `${key}: ${val}`;
    }

    if (idx !== -1) {
      lines[idx] = formatted;
    } else {
      const formatIdx = lines.findIndex((l) => /^format:/.test(l));
      if (formatIdx !== -1) {
        lines.splice(formatIdx, 0, formatted);
      } else {
        lines.push(formatted);
      }
    }
  }

  return lines.join("\n");
}

// Stock slide layouts (app/src/slide-layouts.js, templates/) seed pictures
// with assets/placeholder-image.svg and instructional alt text. Replacing
// such an image should prompt for a real caption instead of keeping the
// instructions as the rendered figure caption.
export function isPlaceholderImageSrc(src) {
  return /(?:^|\/)placeholder-image\.svg(?:[?#].*)?$/i.test(String(src || "").trim());
}

export function isPlaceholderImageAlt(alt) {
  const text = String(alt || "");
  return /replace (?:the )?placeholder/i.test(text) || /describe the (?:picture|content|image) in one line/i.test(text);
}

export function isPlaceholderImage(alt, src) {
  return isPlaceholderImageSrc(src) || isPlaceholderImageAlt(alt);
}

// Markdown link/image destinations may be written <…> when the path contains
// spaces; parsers here should compare/resolve the bare path.
export function unwrapMarkdownDest(dest) {
  const trimmed = String(dest || "").trim();
  return trimmed.startsWith("<") && trimmed.endsWith(">") ? trimmed.slice(1, -1).trim() : trimmed;
}

function makeFingerprint(md) {
  return md
    .replace(/```[\s\S]*?```/g, "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/\{#[^}]+\}/g, "")
    .replace(/[*_`~>#]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
}

/**
 * Fence-aware parser that extracts top-level editable blocks from the .qmd body.
 * Skips executable/fenced code blocks and display math blocks.
 */
export function parseQmdBlocks(body) {
  const lines = body.split("\n");
  const blocks = [];
  let i = 0;
  let blockId = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Skip blank lines
    if (line.trim() === "") {
      i++;
      continue;
    }

    // Skip fenced code blocks (``` or ~~~)
    const fenceMatch = line.match(/^(`{3,}|~{3,})/);
    if (fenceMatch) {
      const fenceChar = fenceMatch[1][0];
      const fenceLen = fenceMatch[1].length;
      const closeRe = new RegExp(`^${fenceChar}{${fenceLen},}\\s*$`);
      i++;
      while (i < lines.length && !closeRe.test(lines[i])) i++;
      i++;
      continue;
    }

    // Skip display math blocks ($$ ... $$)
    if (line.trim().startsWith("$$")) {
      const rest = line.trim().slice(2);
      if (rest.includes("$$")) {
        i++;
        continue;
      }
      i++;
      while (i < lines.length && !lines[i].trim().startsWith("$$")) i++;
      i++;
      continue;
    }

    // Callout / fenced div (:::)
    if (/^:{3,}\s*\{\.callout/.test(line)) {
      const startLine = i;
      i++;
      while (i < lines.length && !/^:{3,}\s*$/.test(lines[i])) i++;
      const endLine = Math.min(i, lines.length - 1);
      const raw = lines.slice(startLine, endLine + 1).join("\n");
      blocks.push({
        blockId: blockId++,
        type: "callout",
        startLine,
        endLine,
        raw,
        fingerprint: makeFingerprint(raw)
      });
      i = endLine + 1;
      continue;
    }

    // Skip non-callout fenced divs
    if (/^:{3,}/.test(line)) {
      i++;
      while (i < lines.length && !/^:{3,}\s*$/.test(lines[i])) i++;
      i++;
      continue;
    }

    // ATX Header (# .. ######)
    const headerMatch = line.match(/^(#{1,6})\s+/);
    if (headerMatch) {
      const level = headerMatch[1].length;
      blocks.push({
        blockId: blockId++,
        type: `header-${level}`,
        startLine: i,
        endLine: i,
        raw: line,
        fingerprint: makeFingerprint(line)
      });
      i++;
      continue;
    }

    // Blockquote
    if (/^\s*>\s?/.test(line)) {
      const startLine = i;
      while (i < lines.length && lines[i].trim() !== "" && /^\s*>\s?/.test(lines[i])) {
        i++;
      }
      const endLine = i - 1;
      const raw = lines.slice(startLine, endLine + 1).join("\n");
      blocks.push({
        blockId: blockId++,
        type: "blockquote",
        startLine,
        endLine,
        raw,
        fingerprint: makeFingerprint(raw)
      });
      continue;
    }

    // Bullet list
    if (/^\s*[-*+]\s+/.test(line)) {
      const startLine = i;
      while (
        i < lines.length &&
        lines[i].trim() !== "" &&
        (/^\s*[-*+]\s+/.test(lines[i]) || /^\s{2,}/.test(lines[i]))
      ) {
        i++;
      }
      const endLine = i - 1;
      const raw = lines.slice(startLine, endLine + 1).join("\n");
      blocks.push({
        blockId: blockId++,
        type: "bullet-list",
        startLine,
        endLine,
        raw,
        fingerprint: makeFingerprint(raw)
      });
      continue;
    }

    // Ordered list
    if (/^\s*\d+[.)]\s+/.test(line)) {
      const startLine = i;
      while (
        i < lines.length &&
        lines[i].trim() !== "" &&
        (/^\s*\d+[.)]\s+/.test(lines[i]) || /^\s{2,}/.test(lines[i]))
      ) {
        i++;
      }
      const endLine = i - 1;
      const raw = lines.slice(startLine, endLine + 1).join("\n");
      blocks.push({
        blockId: blockId++,
        type: "ordered-list",
        startLine,
        endLine,
        raw,
        fingerprint: makeFingerprint(raw)
      });
      continue;
    }

    // Pipe table (skip as non-inline block)
    if (line.includes("|") && i + 1 < lines.length && /^\s*\|?[\s:-]+\|/.test(lines[i + 1])) {
      while (i < lines.length && lines[i].trim() !== "") i++;
      continue;
    }

    // Paragraph
    const startLine = i;
    while (
      i < lines.length &&
      lines[i].trim() !== "" &&
      !/^(`{3,}|~{3,})/.test(lines[i]) &&
      !/^#{1,6}\s+/.test(lines[i]) &&
      !/^:{3,}/.test(lines[i]) &&
      !/^\s*>\s?/.test(lines[i]) &&
      !/^\s*[-*+]\s+/.test(lines[i]) &&
      !/^\s*\d+[.)]\s+/.test(lines[i]) &&
      !lines[i].trim().startsWith("$$")
    ) {
      i++;
    }
    const endLine = i - 1;
    const raw = lines.slice(startLine, endLine + 1).join("\n");
    blocks.push({
      blockId: blockId++,
      type: "para",
      startLine,
      endLine,
      raw,
      fingerprint: makeFingerprint(raw)
    });
  }

  return blocks;
}

/**
 * Patches a single edited block into the .qmd string.
 * Matches by (blockId, type) first, then falls back to fingerprint matching if IDs shifted.
 */
export function patchQmdBlock(qmd, { blockId, blockType, fingerprint, newMarkdown }) {
  const { hasFrontmatter, frontmatter, body } = splitFrontmatter(qmd);
  const blocks = parseQmdBlocks(body);

  let target = blocks.find((b) => b.blockId === blockId && b.type === blockType);

  // If ordinal drifted (e.g., due to executed code output), locate by type + fingerprint prefix.
  if (!target && fingerprint) {
    const prefix = fingerprint.slice(0, 32).toLowerCase();
    target = blocks.find(
      (b) => b.type === blockType && b.fingerprint.toLowerCase().startsWith(prefix)
    );
  }

  if (!target) {
    throw new Error(
      `Could not safely map block #${blockId} (${blockType}) to .qmd source. Use Source Drawer to edit.`
    );
  }

  const lines = body.split("\n");
  const replacementLines = newMarkdown.replace(/\r\n/g, "\n").split("\n");
  lines.splice(target.startLine, target.endLine - target.startLine + 1, ...replacementLines);

  const nextBody = lines.join("\n");
  return hasFrontmatter ? joinFrontmatter(frontmatter, nextBody) : nextBody;
}

/**
 * Fence-aware scan for Quarto cross-reference labels (#fig-*, #tbl-*, #sec-*, #eq-*).
 * Context is the most human-readable label available: fig-cap/tbl-cap for chunks,
 * alt text for Markdown image figures, heading text for sections.
 */
export function extractXrefs(qmd) {
  const { body } = splitFrontmatter(qmd);
  const lines = body.split("\n");
  const found = new Map();
  let inFence = false;
  let fenceCloseRe = null;
  let chunkPending = null;

  const add = (id, context) => {
    if (!id || found.has(id)) return;
    found.set(id, {
      id,
      type: id.split("-")[0],
      context: String(context || id).replace(/\s+/g, " ").trim().slice(0, 120) || id
    });
  };

  const cleanCaption = (raw) => {
    let v = String(raw || "").trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
      v = v.slice(1, -1);
    }
    return v.trim();
  };

  const contextForAttr = (id, line) => {
    const trimmed = line.trim();
    if (id.startsWith("sec-")) {
      const heading = trimmed.match(/^#{1,6}\s+(.*?)(?:\s*\{[^}]*\})?\s*$/);
      if (heading && heading[1]) return heading[1];
    }
    if (id.startsWith("fig-") || id.startsWith("tbl-")) {
      const imgRe = new RegExp(`!\\[([^\\]]*)\\]\\([^)]*\\)(?:\\s*\\{[^}]*#${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b[^}]*\\})`);
      const img = trimmed.match(imgRe);
      if (img && img[1].trim()) return img[1].trim();
    }
    return trimmed.slice(0, 100);
  };

  const flushChunk = () => {
    if (chunkPending) add(chunkPending.id, chunkPending.context || chunkPending.id);
    chunkPending = null;
  };

  for (const line of lines) {
    if (!inFence) {
      const m = line.match(/^(`{3,}|~{3,})(.*)$/);
      if (m) {
        inFence = true;
        fenceCloseRe = new RegExp(`^${m[1][0]}{${m[1].length},}\\s*$`);
        chunkPending = null;
        continue;
      }
      // Inline/attribute labels: {#fig-foo}, {#tbl-bar}, {#sec-baz}, {#eq-qux}
      const attrRe = /#((?:fig|tbl|sec|eq)-[a-zA-Z0-9_-]+)/g;
      let am;
      while ((am = attrRe.exec(line)) !== null) {
        add(am[1], contextForAttr(am[1], line));
      }
    } else {
      if (fenceCloseRe.test(line)) {
        flushChunk();
        inFence = false;
        fenceCloseRe = null;
        continue;
      }
      // Quarto chunk label: #| label: fig-plot, paired with #| fig-cap: "..."
      const chunkLabel = line.match(/^#\|\s*label:\s*["']?((?:fig|tbl|sec|eq)-[a-zA-Z0-9_-]+)["']?/);
      if (chunkLabel) {
        chunkPending = { id: chunkLabel[1], context: "" };
        continue;
      }
      if (chunkPending) {
        const cap = line.match(/^#\|\s*(?:fig-cap|tbl-cap)\s*:\s*(.+)$/);
        if (cap) {
          const caption = cleanCaption(cap[1]);
          if (caption) chunkPending.context = caption;
          continue;
        }
        if (!chunkPending.context) {
          const subcap = line.match(/^#\|\s*fig-subcap\s*:\s*\[\s*["']?([^"',\]]+)["']?/);
          if (subcap && subcap[1].trim()) chunkPending.context = subcap[1].trim();
        }
      }
    }
  }
  flushChunk();

  return Array.from(found.values());
}
