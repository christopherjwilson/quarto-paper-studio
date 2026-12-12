// app/src/live-preview.js
// CodeMirror 6 ViewPlugin: hides Markdown delimiters away from the active cursor
// and highlights headings, YAML frontmatter, code chunks, citations, xrefs, and math.

import { RangeSetBuilder } from "@codemirror/state";
import { Decoration, ViewPlugin } from "@codemirror/view";
import { syntaxTree } from "@codemirror/language";

const hiddenMark = Decoration.replace({});
const h1Mark = Decoration.mark({ class: "cm-lp-h1" });
const h2Mark = Decoration.mark({ class: "cm-lp-h2" });
const h3Mark = Decoration.mark({ class: "cm-lp-h3" });
const boldMark = Decoration.mark({ class: "cm-lp-bold" });
const italicMark = Decoration.mark({ class: "cm-lp-italic" });
const codeMark = Decoration.mark({ class: "cm-lp-code" });
const citeMark = Decoration.mark({ class: "cm-lp-cite" });
const xrefMark = Decoration.mark({ class: "cm-lp-xref" });
const mathMark = Decoration.mark({ class: "cm-lp-math" });

const fenceLineDeco = Decoration.line({ class: "cm-lp-fence-line" });
const yamlLineDeco = Decoration.line({ class: "cm-lp-yaml-line" });
const quoteLineDeco = Decoration.line({ class: "cm-lp-quote-line" });

function cursorOverlaps(selection, from, to) {
  for (const range of selection.ranges) {
    if (range.from <= to && range.to >= from) return true;
  }
  return false;
}

function getYamlEndOffset(doc) {
  if (doc.lines < 2 || doc.line(1).text.trim() !== "---") return -1;
  for (let i = 2; i <= doc.lines; i++) {
    if (doc.line(i).text.trim() === "---") {
      return doc.line(i).to;
    }
  }
  return -1;
}

function buildDecorations(view) {
  const { state } = view;
  const { doc, selection } = state;
  const items = [];
  const yamlEnd = getYamlEndOffset(doc);

  // 1. Line-level YAML frontmatter styling
  if (yamlEnd > 0) {
    for (let pos = 0; pos <= yamlEnd; ) {
      const line = doc.lineAt(pos);
      items.push({ from: line.from, to: line.from, deco: yamlLineDeco });
      if (line.to >= doc.length) break;
      pos = line.to + 1;
    }
  }

  // 2. Syntax-tree pass over visible ranges
  const tree = syntaxTree(state);
  for (const { from, to } of view.visibleRanges) {
    tree.iterate({
      from,
      to,
      enter(node) {
        if (yamlEnd > 0 && node.to <= yamlEnd) return false;

        const name = node.name;
        const active = cursorOverlaps(selection, node.from, node.to);

        if (name === "ATXHeading1" || name === "ATXHeading2" || name === "ATXHeading3") {
          const mark = name === "ATXHeading1" ? h1Mark : name === "ATXHeading2" ? h2Mark : h3Mark;
          items.push({ from: node.from, to: node.to, deco: mark });
          if (!active) {
            const text = doc.sliceString(node.from, node.to);
            const m = text.match(/^#{1,6}\s+/);
            if (m) {
              items.push({ from: node.from, to: node.from + m[0].length, deco: hiddenMark });
            }
          }
          return;
        }

        if (name === "StrongEmphasis") {
          items.push({ from: node.from, to: node.to, deco: boldMark });
          if (!active && node.to - node.from >= 4) {
            items.push({ from: node.from, to: node.from + 2, deco: hiddenMark });
            items.push({ from: node.to - 2, to: node.to, deco: hiddenMark });
          }
          return;
        }

        if (name === "Emphasis") {
          items.push({ from: node.from, to: node.to, deco: italicMark });
          if (!active && node.to - node.from >= 2) {
            items.push({ from: node.from, to: node.from + 1, deco: hiddenMark });
            items.push({ from: node.to - 1, to: node.to, deco: hiddenMark });
          }
          return;
        }

        if (name === "InlineCode") {
          items.push({ from: node.from, to: node.to, deco: codeMark });
          if (!active && node.to - node.from >= 2) {
            const text = doc.sliceString(node.from, node.to);
            const openTicks = text.match(/^`+/)?.[0].length || 1;
            const closeTicks = text.match(/`+$/)?.[0].length || 1;
            if (node.from + openTicks < node.to - closeTicks) {
              items.push({ from: node.from, to: node.from + openTicks, deco: hiddenMark });
              items.push({ from: node.to - closeTicks, to: node.to, deco: hiddenMark });
            }
          }
          return;
        }

        if (name === "FencedCode") {
          for (let pos = node.from; pos <= node.to; ) {
            const line = doc.lineAt(pos);
            items.push({ from: line.from, to: line.from, deco: fenceLineDeco });
            if (line.to >= doc.length) break;
            pos = line.to + 1;
          }
          return false;
        }

        if (name === "Blockquote") {
          for (let pos = node.from; pos <= node.to; ) {
            const line = doc.lineAt(pos);
            items.push({ from: line.from, to: line.from, deco: quoteLineDeco });
            if (line.to >= doc.length) break;
            pos = line.to + 1;
          }
        }
      }
    });

    // 3. Inline regex pass for Quarto citations, cross-refs, and inline math
    const sliceStart = Math.max(from, yamlEnd > 0 ? yamlEnd + 1 : 0);
    if (sliceStart < to) {
      const text = doc.sliceString(sliceStart, to);

      const citeRe = /\[(?:[^\]\n]*?@[a-zA-Z0-9_:-]+[^\]\n]*?)\]/g;
      let m;
      while ((m = citeRe.exec(text)) !== null) {
        items.push({ from: sliceStart + m.index, to: sliceStart + m.index + m[0].length, deco: citeMark });
      }

      const xrefRe = /@(?:fig|tbl|sec|eq|lst)-[a-zA-Z0-9_-]+/g;
      while ((m = xrefRe.exec(text)) !== null) {
        items.push({ from: sliceStart + m.index, to: sliceStart + m.index + m[0].length, deco: xrefMark });
      }

      const mathRe = /(?<!\$)\$(?!\$)([^$\n]+?)(?<!\$)\$(?!\$)/g;
      while ((m = mathRe.exec(text)) !== null) {
        items.push({ from: sliceStart + m.index, to: sliceStart + m.index + m[0].length, deco: mathMark });
      }
    }
  }

  // Sort strictly by (from, startSide, to) for RangeSetBuilder
  items.sort((a, b) => {
    if (a.from !== b.from) return a.from - b.from;
    const aIsLine = a.from === a.to ? -1 : 0;
    const bIsLine = b.from === b.to ? -1 : 0;
    if (aIsLine !== bIsLine) return aIsLine - bIsLine;
    return a.to - b.to;
  });

  const builder = new RangeSetBuilder();
  for (const item of items) {
    builder.add(item.from, item.to, item.deco);
  }
  return builder.finish();
}

export const livePreviewPlugin = ViewPlugin.fromClass(
  class {
    constructor(view) {
      this.decorations = buildDecorations(view);
    }
    update(update) {
      if (update.docChanged || update.selectionSet || update.viewportChanged) {
        this.decorations = buildDecorations(update.view);
      }
    }
  },
  {
    decorations: (v) => v.decorations
  }
);
