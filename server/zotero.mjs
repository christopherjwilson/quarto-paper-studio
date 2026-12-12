// server/zotero.mjs
// Proxies Better BibTeX JSON-RPC / CAYW on 127.0.0.1:23119 and syncs entries to the local .bib file.

import fs from "node:fs/promises";
import path from "node:path";

const BBT_RPC_URL = "http://127.0.0.1:23119/better-bibtex/json-rpc";
const BBT_CAYW_URL = "http://127.0.0.1:23119/better-bibtex/cayw?format=pandoc&brackets=true";

async function bbtRpc(method, params, timeoutMs = 4000) {
  const res = await fetch(BBT_RPC_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", method, params, id: 1 }),
    signal: AbortSignal.timeout(timeoutMs)
  });
  if (!res.ok) throw new Error(`BBT HTTP ${res.status}`);
  const data = await res.json();
  if (data.error) throw new Error(data.error.message || "BBT RPC error");
  return data.result;
}

export async function searchZotero(query) {
  const q = String(query || "").trim();
  if (q.length < 2) return { available: true, entries: [] };

  try {
    const items = await bbtRpc("item.search", [[["quicksearch-titleCreatorYear", "contains", q]]], 3500);
    const list = Array.isArray(items) ? items : [];
    const entries = list
      .map((item) => {
        const key = item.citekey || item["citation-key"] || item.id || "";
        const firstAuthor =
          item.author?.[0]?.family ||
          item.author?.[0]?.literal ||
          item.editor?.[0]?.family ||
          item.editor?.[0]?.literal ||
          "Unknown";
        const year =
          item.issued?.["date-parts"]?.[0]?.[0] ||
          item.issued?.raw ||
          "n.d.";
        return {
          key: String(key),
          author: String(firstAuthor),
          year: String(year),
          title: String(item.title || ""),
          source: "zotero"
        };
      })
      .filter((e) => e.key)
      .slice(0, 25);

    return { available: true, entries };
  } catch (err) {
    return { available: false, error: err.message, entries: [] };
  }
}

async function resolveBibPath(qmdPath, projectDir) {
  try {
    const qmd = await fs.readFile(qmdPath, "utf8");
    const fmMatch = qmd.match(/^---\r?\n([\s\S]*?)\r?\n---/);
    if (fmMatch) {
      const bibMatch = fmMatch[1].match(/^bibliography:\s*["']?([^"'\r\n]+?)["']?\s*$/m);
      if (bibMatch) {
        const rel = bibMatch[1].trim();
        if (rel.endsWith(".bib")) {
          return {
            absPath: path.resolve(projectDir, rel),
            relPath: rel
          };
        }
      }
    }
  } catch {
    // Fall back to references.bib
  }
  return {
    absPath: path.join(projectDir, "references.bib"),
    relPath: "references.bib"
  };
}

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function extractBibtexText(rpcResult) {
  if (typeof rpcResult === "string") return rpcResult;
  if (Array.isArray(rpcResult)) {
    const str = rpcResult.find((v) => typeof v === "string" && v.includes("@"));
    if (str) return str;
  }
  return "";
}

export async function syncCitekeysToBib(citekeys, { qmdPath, projectDir }) {
  const uniqueKeys = [...new Set((citekeys || []).map((k) => String(k).trim()).filter(Boolean))];
  const { absPath, relPath } = await resolveBibPath(qmdPath, projectDir);

  if (uniqueKeys.length === 0) {
    return { ok: true, bibFile: relPath, addedKeys: [] };
  }

  let existing = "";
  try {
    existing = await fs.readFile(absPath, "utf8");
  } catch {
    existing = "";
  }

  const missingKeys = uniqueKeys.filter((key) => {
    const re = new RegExp(`@\\w+\\{\\s*${escapeRegex(key)}\\s*,`);
    return !re.test(existing);
  });

  if (missingKeys.length === 0) {
    return { ok: true, bibFile: relPath, addedKeys: [] };
  }

  let exported = "";
  try {
    const res = await bbtRpc("item.export", [missingKeys, "Better BibTeX"], 8000);
    exported = extractBibtexText(res).trim();
  } catch {
    const res = await bbtRpc("item.export", [missingKeys, "bibtex"], 8000);
    exported = extractBibtexText(res).trim();
  }

  if (!exported) {
    throw new Error(`Better BibTeX returned empty BibTeX for: ${missingKeys.join(", ")}`);
  }

  const sep = existing.trim().length > 0 ? "\n\n" : "";
  await fs.writeFile(absPath, `${existing.trimEnd()}${sep}${exported}\n`, "utf8");

  return { ok: true, bibFile: relPath, addedKeys: missingKeys };
}

export async function triggerZoteroCayw({ qmdPath, projectDir }) {
  const res = await fetch(BBT_CAYW_URL);
  if (!res.ok) throw new Error(`Zotero CAYW failed (HTTP ${res.status})`);
  const citation = (await res.text()).trim();
  if (!citation) {
    return { ok: true, cancelled: true, citation: "", citekeys: [], bibFile: null };
  }

  const citekeys = [...citation.matchAll(/@([a-zA-Z0-9_:-]+)/g)].map((m) => m[1]);
  const syncResult = await syncCitekeysToBib(citekeys, { qmdPath, projectDir });

  return {
    ok: true,
    cancelled: false,
    citation,
    citekeys,
    bibFile: syncResult.bibFile,
    addedKeys: syncResult.addedKeys
  };
}
