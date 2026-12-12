// app/src/autocomplete.js
// Async CodeMirror 6 completion on '@': merges local .bib, live Zotero (Better BibTeX), and document xrefs.

import { autocompletion } from "@codemirror/autocomplete";
import { extractXrefs } from "./qmd-utils.js";

export function createAcademicAutocomplete({ getBibEntries, searchZotero, onSelectZoteroKey }) {
  async function completionSource(context) {
    const word = context.matchBefore(/@[a-zA-Z0-9_:-]*/);
    if (!word) return null;
    if (word.from === word.to && !context.explicit) return null;

    const docText = context.state.doc.toString();
    const charBefore = word.from > 0 ? docText[word.from - 1] : "";
    const insideBrackets = charBefore === "[" || charBefore === ";";
    const query = word.text.slice(1);

    const localEntries = getBibEntries() || [];
    const seenKeys = new Set(localEntries.map((e) => e.key));

    const bibOptions = localEntries.map((entry) => ({
      label: `@${entry.key}`,
      type: "keyword",
      detail: `${entry.author ? entry.author.split(",")[0] : "Unknown"} (${entry.year || "n.d."})`,
      info: entry.title || "",
      apply: insideBrackets ? `@${entry.key}` : `[@${entry.key}]`
    }));

    let zoteroOptions = [];
    if (searchZotero && query.length >= 2) {
      const remoteEntries = await searchZotero(query);
      if (context.aborted) return null;

      zoteroOptions = remoteEntries
        .filter((entry) => !seenKeys.has(entry.key))
        .map((entry) => ({
          label: `@${entry.key}`,
          type: "class",
          detail: `[Zotero] ${entry.author} (${entry.year})`,
          info: entry.title || "",
          apply(view, _completion, from, to) {
            const insert = insideBrackets ? `@${entry.key}` : `[@${entry.key}]`;
            view.dispatch({
              changes: { from, to, insert },
              selection: { anchor: from + insert.length }
            });
            if (onSelectZoteroKey) onSelectZoteroKey(entry.key);
          }
        }));
    }

    const xrefs = extractXrefs(docText);
    const xrefOptions = xrefs.map((x) => ({
      label: `@${x.id}`,
      type: "variable",
      detail: x.type.toUpperCase(),
      info: x.context,
      apply: `@${x.id}`
    }));

    return {
      from: word.from,
      options: [...bibOptions, ...zoteroOptions, ...xrefOptions],
      validFor: /^@[a-zA-Z0-9_:-]*$/
    };
  }

  return autocompletion({
    override: [completionSource],
    activateOnTyping: true
  });
}
