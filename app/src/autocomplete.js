// app/src/autocomplete.js
// CodeMirror 6 completion source triggered on '@': merges GET /bib entries with live #fig/#tbl/#sec/#eq labels.

import { autocompletion } from "@codemirror/autocomplete";
import { extractXrefs } from "./qmd-utils.js";

export function createAcademicAutocomplete({ getBibEntries }) {
  function completionSource(context) {
    const word = context.matchBefore(/@[a-zA-Z0-9_:-]*/);
    if (!word) return null;
    if (word.from === word.to && !context.explicit) return null;

    const docText = context.state.doc.toString();
    const charBefore = word.from > 0 ? docText[word.from - 1] : "";
    const insideBrackets = charBefore === "[" || charBefore === ";";

    const bibEntries = getBibEntries() || [];
    const bibOptions = bibEntries.map((entry) => ({
      label: `@${entry.key}`,
      type: "keyword",
      detail: `${entry.author ? entry.author.split(",")[0] : "Unknown"} (${entry.year || "n.d."})`,
      info: entry.title || "",
      apply: insideBrackets ? `@${entry.key}` : `[@${entry.key}]`
    }));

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
      options: [...bibOptions, ...xrefOptions],
      validFor: /^@[a-zA-Z0-9_:-]*$/
    };
  }

  return autocompletion({
    override: [completionSource],
    activateOnTyping: true
  });
}
