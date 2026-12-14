// app/src/live-preview.js
// CodeMirror 6 ViewPlugin: hides Markdown delimiters away from the active cursor
// and highlights headings, YAML frontmatter, code chunks, citations, xrefs, and math.

import { RangeSetBuilder, StateEffect, StateField } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, WidgetType } from "@codemirror/view";
import { syntaxTree } from "@codemirror/language";

const hiddenMark = Decoration.replace({});
const h1Mark = Decoration.mark({ class: "cm-lp-h1" });
const h2Mark = Decoration.mark({ class: "cm-lp-h2" });
const h3Mark = Decoration.mark({ class: "cm-lp-h3" });
const h4Mark = Decoration.mark({ class: "cm-heading-4" });
const h5Mark = Decoration.mark({ class: "cm-heading-5" });
const boldMark = Decoration.mark({ class: "cm-lp-bold" });
const italicMark = Decoration.mark({ class: "cm-lp-italic" });
const codeMark = Decoration.mark({ class: "cm-lp-code" });
const citeMark = Decoration.mark({ class: "cm-lp-cite" });
const xrefMark = Decoration.mark({ class: "cm-lp-xref" });
const mathMark = Decoration.mark({ class: "cm-lp-math" });
const linkMark = Decoration.mark({ class: "cm-lp-link" });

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

        if (
      name === "ATXHeading1" ||
      name === "ATXHeading2" ||
      name === "ATXHeading3" ||
      name === "ATXHeading4" ||
      name === "ATXHeading5"
    ) {
      const mark =
        name === "ATXHeading1" ? h1Mark :
        name === "ATXHeading2" ? h2Mark :
        name === "ATXHeading3" ? h3Mark :
        name === "ATXHeading4" ? h4Mark : h5Mark;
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

        if (name === "Link") {
          const raw = doc.sliceString(node.from, node.to);
          if (/^\[(?:[^\]]*@|\^)/.test(raw)) return;
          items.push({ from: node.from, to: node.to, deco: linkMark });
          if (!active) {
            const child = node.node.cursor();
            if (child.firstChild()) {
              do {
                if (child.name === "LinkMark" || child.name === "URL" || child.name === "LinkTitle") {
                  if (child.from < child.to) {
                    items.push({ from: child.from, to: child.to, deco: hiddenMark });
                  }
                }
              } while (child.nextSibling());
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


const toggleYamlFold = StateEffect.define();

class YamlToggleWidget extends WidgetType {
  constructor(folded) {
    super();
    this.folded = folded;
  }
  eq(other) {
    return other.folded === this.folded;
  }
  toDOM(view) {
    const wrap = document.createElement("div");
    wrap.className = "cm-yaml-toggle-wrap";
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "cm-yaml-toggle";
    // In-document YAML stays expandable/editable: the sidebar form covers
    // the common fields, but anything beyond it is added here in the raw
    // frontmatter. The top-bar Metadata button opens the sidebar form.
    btn.textContent = this.folded ? "▶ YAML Metadata (click to expand)" : "▼ Hide YAML Metadata";
    btn.title = "Show or hide the raw YAML metadata";
    btn.addEventListener("mousedown", (e) => {
      e.preventDefault();
      view.dispatch({ effects: toggleYamlFold.of(!this.folded) });
    });
    wrap.appendChild(btn);
    return wrap;
  }
  ignoreEvent() {
    return true;
  }
}

function buildYamlFoldDeco(doc, folded) {
  const yamlEnd = getYamlEndOffset(doc);
  if (yamlEnd <= 0) return Decoration.none;
  if (folded) {
    return Decoration.set([
      Decoration.replace({
        widget: new YamlToggleWidget(true),
        block: true
      }).range(0, yamlEnd)
    ]);
  }
  return Decoration.set([
    Decoration.widget({
      widget: new YamlToggleWidget(false),
      block: true,
      side: -1
    }).range(0)
  ]);
}

export const yamlFoldField = StateField.define({
  create(state) {
    return { folded: true, decos: buildYamlFoldDeco(state.doc, true) };
  },
  update(value, tr) {
    let folded = value.folded;
    let changed = tr.docChanged;
    for (const effect of tr.effects) {
      if (effect.is(toggleYamlFold)) {
        folded = effect.value;
        changed = true;
      }
    }
    if (!changed) return value;
    return { folded, decos: buildYamlFoldDeco(tr.state.doc, folded) };
  },
  provide: (f) => EditorView.decorations.from(f, (v) => v.decos)
});
