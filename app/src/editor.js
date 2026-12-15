// app/src/editor.js
// Mounts a continuous CodeMirror 6 EditorView configured for Quarto Markdown.

import { EditorState, Compartment } from "@codemirror/state";

export const editableCompartment = new Compartment();
// Rich live-preview decorations (widgets, YAML fold, citation/math
// rendering). Source mode reconfigures this compartment to [] so the same
// buffer shows as plain raw text; Edit/Split restore RICH_EXTENSIONS.
export const richCompartment = new Compartment();
import { EditorView, keymap, highlightActiveLine, drawSelection } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { syntaxHighlighting, HighlightStyle, bracketMatching } from "@codemirror/language";
import { markdown } from "@codemirror/lang-markdown";
import { searchKeymap, highlightSelectionMatches } from "@codemirror/search";
import { tags } from "@lezer/highlight";
import { livePreviewPlugin, yamlFoldField } from "./live-preview.js";
import { bibEntriesField, renderedFiguresField, blockWidgetsField, inlineWidgetsPlugin, blockMeasurePlugin, expandedBlockNavKeymap, expandedBlockClickHandler } from "./rich-widgets.js";

const markdownHighlightStyle = HighlightStyle.define([
  { tag: tags.heading, fontWeight: "700", color: "var(--heading-color, var(--text))" },
  { tag: tags.strong, fontWeight: "700" },
  { tag: tags.emphasis, fontStyle: "italic" },
  { tag: tags.link, color: "var(--accent)", textDecoration: "underline" },
  { tag: tags.url, color: "var(--muted)" },
  { tag: tags.monospace, fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace" },
  { tag: tags.quote, color: "var(--muted)" },
  { tag: tags.meta, color: "var(--muted)" }
]);

export const RICH_EXTENSIONS = [
  livePreviewPlugin,
  yamlFoldField,
  bibEntriesField,
  renderedFiguresField,
  blockWidgetsField,
  blockMeasurePlugin,
  expandedBlockNavKeymap,
  expandedBlockClickHandler,
  inlineWidgetsPlugin
];

export function createQuartoEditorState({ initialDoc, onDocChange, extraExtensions = [] }) {
  const updateListener = EditorView.updateListener.of((update) => {
    if (update.docChanged && onDocChange) {
      onDocChange(update.state.doc.toString());
    }
  });

  return EditorState.create({
    doc: initialDoc,
    extensions: [
      editableCompartment.of(EditorView.editable.of(true)),
      history(),
      drawSelection(),
      highlightActiveLine(),
      bracketMatching(),
      highlightSelectionMatches(),
      EditorView.lineWrapping,
      markdown(),
      syntaxHighlighting(markdownHighlightStyle),
      richCompartment.of(RICH_EXTENSIONS),
      keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap, indentWithTab]),
      updateListener,
      ...extraExtensions
    ]
  });
}

export function createQuartoEditor({ parent, initialDoc, onDocChange, extraExtensions = [] }) {
  const state = createQuartoEditorState({ initialDoc, onDocChange, extraExtensions });
  return new EditorView({ state, parent });
}
