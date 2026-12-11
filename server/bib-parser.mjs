// server/bib-parser.mjs
// Lightweight BibTeX parser returning { key, type, author, year, title } entries.

function cleanBibValue(raw) {
  return raw
    .replace(/\s+/g, " ")
    .replace(/[{}]/g, "")
    .trim();
}

function parseFields(body) {
  const fields = {};
  let i = 0;
  const len = body.length;

  while (i < len) {
    while (i < len && /[\s,]/.test(body[i])) i++;
    if (i >= len) break;

    const nameStart = i;
    while (i < len && /[a-zA-Z0-9_-]/.test(body[i])) i++;
    const name = body.slice(nameStart, i).toLowerCase();
    if (!name) {
      i++;
      continue;
    }

    while (i < len && /\s/.test(body[i])) i++;
    if (body[i] !== "=") {
      while (i < len && body[i] !== ",") i++;
      continue;
    }
    i++; // skip '='
    while (i < len && /\s/.test(body[i])) i++;

    let value = "";
    if (body[i] === "{") {
      let depth = 0;
      const valStart = i + 1;
      while (i < len) {
        if (body[i] === "{") depth++;
        else if (body[i] === "}") {
          depth--;
          if (depth === 0) {
            value = body.slice(valStart, i);
            i++;
            break;
          }
        }
        i++;
      }
    } else if (body[i] === '"') {
      i++;
      const valStart = i;
      while (i < len) {
        if (body[i] === '"' && body[i - 1] !== "\\") {
          value = body.slice(valStart, i);
          i++;
          break;
        }
        i++;
      }
    } else {
      const valStart = i;
      while (i < len && body[i] !== "," && body[i] !== "\n") i++;
      value = body.slice(valStart, i);
    }

    fields[name] = cleanBibValue(value);
  }

  return fields;
}

export function parseBibTeX(content) {
  const entries = [];
  const entryHeaderRe = /@([a-zA-Z]+)\s*\{\s*([^,\s]+)\s*,/g;
  let match;

  while ((match = entryHeaderRe.exec(content)) !== null) {
    const type = match[1].toLowerCase();
    if (type === "comment" || type === "preamble" || type === "string") continue;

    const key = match[2].trim();
    const bodyStart = entryHeaderRe.lastIndex;
    let depth = 1;
    let i = bodyStart;

    while (i < content.length && depth > 0) {
      if (content[i] === "{") depth++;
      else if (content[i] === "}") depth--;
      i++;
    }

    const body = content.slice(bodyStart, Math.max(bodyStart, i - 1));
    const fields = parseFields(body);

    entries.push({
      key,
      type,
      author: fields.author || fields.editor || "",
      year: fields.year || fields.date || "",
      title: fields.title || ""
    });

    entryHeaderRe.lastIndex = i;
  }

  return entries;
}
