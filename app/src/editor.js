// app/src/editor.js
// Mounts a continuous CodeMirror 6 EditorView configured for Quarto Markdown.

import { EditorState } from "@codemirror/state";
import { EditorView, keymap, highlightActiveLine, drawSelection } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { syntaxHighlighting, HighlightStyle, bracketMatching } from "@codemirror/language";
import { markdown } from "@codemirror/lang-markdown";
import { searchKeymap, highlightSelectionMatches } from "@codemirror/search";
import { tags } from "@lezer/highlight";
import { livePreviewPlugin, yamlFoldField } from "./live-preview.js";

const markdownHighlightStyle = HighlightStyle.define([
  { tag: tags.heading, fontWeight: "700", color: "#1f2328" },
  { tag: tags.strong, fontWeight: "700" },
  { tag: tags.emphasis, fontStyle: "italic" },
  { tag: tags.link, color: "#0969da", textDecoration: "underline" },
  { tag: tags.url, color: "#59636e" },
  { tag: tags.monospace, fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace" },
  { tag: tags.quote, color: "#57606a" },
  { tag: tags.meta, color: "#6e7781" }
]);

export function createQuartoEditor({ parent, initialDoc, onDocChange, extraExtensions = [] }) {
  const updateListener = EditorView.updateListener.of((update) => {
    if (update.docChanged && onDocChange) {
      onDocChange(update.state.doc.toString());
    }
  });

  const state = EditorState.create({
    doc: initialDoc,
    extensions: [
      history(),
      drawSelection(),
      highlightActiveLine(),
      bracketMatching(),
      highlightSelectionMatches(),
      EditorView.lineWrapping,
      markdown(),
      syntaxHighlighting(markdownHighlightStyle),
      livePreviewPlugin,
      yamlFoldField,
      keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap, indentWithTab]),
      updateListener,
      ...extraExtensions
    ]
  });

  return new EditorView({ state, parent });
}
