import { searchZotero, syncCitekeysToBib, triggerZoteroCayw } from "./zotero.mjs";
// server/api.mjs
// Port 4201: Local API for reading/writing .qmd, parsing .bib, uploading images, exporting, and shutdown.

import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { parseBibTeX } from "./bib-parser.mjs";

const execFileAsync = promisify(execFile);
const ALLOWED_ORIGINS = new Set(["http://127.0.0.1:4200", "http://localhost:4200"]);
const MAX_BODY_BYTES = 25 * 1024 * 1024; // 25 MB for image uploads

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(new Error("Payload too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        const raw = Buffer.concat(chunks).toString("utf8");
        resolve(raw ? JSON.parse(raw) : {});
      } catch (err) {
        reject(new Error("Invalid JSON body"));
      }
    });
    req.on("error", reject);
  });
}

function sendJson(res, status, payload, origin) {
  const headers = {
    "Content-Type": "application/json",
    "Cache-Control": "no-store"
  };
  if (origin && ALLOWED_ORIGINS.has(origin)) {
    headers["Access-Control-Allow-Origin"] = origin;
    headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS";
    headers["Access-Control-Allow-Headers"] = "Content-Type";
  }
  res.writeHead(status, headers);
  res.end(JSON.stringify(payload));
}

function extractBibliographyPaths(qmdContent) {
  const fmMatch = qmdContent.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!fmMatch) return [];
  const fm = fmMatch[1];

  // Single-line: bibliography: references.bib
  const singleMatch = fm.match(/^bibliography:\s*["']?([^"'\n\r]+?)["']?\s*$/m);
  if (singleMatch && !singleMatch[1].startsWith("[")) {
    return [singleMatch[1].trim()];
  }

  // Inline array: bibliography: [a.bib, b.bib]
  const inlineArrayMatch = fm.match(/^bibliography:\s*\[([^\]]+)\]/m);
  if (inlineArrayMatch) {
    return inlineArrayMatch[1]
      .split(",")
      .map((s) => s.trim().replace(/^["']|["']$/g, ""))
      .filter(Boolean);
  }

  // Multi-line YAML list
  const listMatch = fm.match(/^bibliography:\s*\r?\n((?:\s+-\s+.+\r?\n?)+)/m);
  if (listMatch) {
    return listMatch[1]
      .split(/\r?\n/)
      .map((line) => line.replace(/^\s+-\s+/, "").trim().replace(/^["']|["']$/g, ""))
      .filter(Boolean);
  }

  return [];
}

function sanitizeFilename(name) {
  const base = path.basename(String(name || "image.png"));
  const cleaned = base.replace(/[^a-zA-Z0-9._-]/g, "_");
  return cleaned || `figure_${Date.now()}.png`;
}

export function createApiServer({ qmdPath, projectDir, state, onShutdown }) {
  const server = http.createServer(async (req, res) => {
    const origin = req.headers.origin;
    const reqUrl = new URL(req.url || "/", "http://127.0.0.1");

    if (req.method === "OPTIONS") {
      sendJson(res, 204, {}, origin);
      return;
    }

    try {
      if (req.method === "GET" && reqUrl.pathname === "/__studio_render_mtime") {
        sendJson(res, 200, { lastRenderCompleteAt: state.getLastRenderCompleteAt() }, origin);
        return;
      }

      if (req.method === "GET" && reqUrl.pathname === "/qmd") {
        const content = await fs.readFile(qmdPath, "utf8");
        sendJson(res, 200, { path: qmdPath, content }, origin);
        return;
      }

      if (req.method === "POST" && reqUrl.pathname === "/save") {
        const body = await readJsonBody(req);
        if (typeof body.content !== "string") {
          sendJson(res, 400, { error: "Missing string 'content'" }, origin);
          return;
        }
        if (body.noReload) {
          state.suppressReload(5000);
        } else {
          state.clearReloadSuppression();
        }
        await fs.writeFile(qmdPath, body.content, "utf8");
        sendJson(res, 200, { ok: true }, origin);
        return;
      }

      if (req.method === "GET" && reqUrl.pathname === "/bib") {
        const qmdContent = await fs.readFile(qmdPath, "utf8");
        const bibPaths = extractBibliographyPaths(qmdContent);
        const entries = [];

        for (const relPath of bibPaths) {
          const fullPath = path.resolve(path.dirname(qmdPath), relPath);
          try {
            const rawBib = await fs.readFile(fullPath, "utf8");
            entries.push(...parseBibTeX(rawBib));
          } catch {
            // Skip missing bibliography file
          }
        }
        sendJson(res, 200, { files: bibPaths, entries }, origin);
        return;
      }

      if (req.method === "POST" && reqUrl.pathname === "/upload-image") {
        const body = await readJsonBody(req);
        if (!body.dataBase64 || typeof body.dataBase64 !== "string") {
          sendJson(res, 400, { error: "Missing 'dataBase64'" }, origin);
          return;
        }
        const safeName = sanitizeFilename(body.filename);
        const assetsDir = path.resolve(path.dirname(qmdPath), "assets");
        await fs.mkdir(assetsDir, { recursive: true });

        const targetFile = path.join(assetsDir, safeName);
        const rawBase64 = body.dataBase64.replace(/^data:[^;]+;base64,/, "");
        await fs.writeFile(targetFile, Buffer.from(rawBase64, "base64"));

        sendJson(res, 200, { ok: true, path: `assets/${safeName}` }, origin);
        return;
      }

      if (req.method === "GET" && reqUrl.pathname === "/zotero/search") {
        const q = reqUrl.searchParams.get("q") || "";
        const result = await searchZotero(q);
        sendJson(res, 200, result, origin);
        return;
      }

      if (req.method === "POST" && reqUrl.pathname === "/zotero/sync") {
        const body = await readJsonBody(req);
        const keys = Array.isArray(body.citekeys) ? body.citekeys : body.citekey ? [body.citekey] : [];
        const result = await syncCitekeysToBib(keys, { qmdPath, projectDir });
        sendJson(res, 200, result, origin);
        return;
      }

      if (req.method === "GET" && reqUrl.pathname === "/zotero/cayw") {
        const result = await triggerZoteroCayw({ qmdPath, projectDir });
        sendJson(res, 200, result, origin);
        return;
      }

      if (req.method === "POST" && reqUrl.pathname === "/export") {
        const body = await readJsonBody(req);
        const format = body.format;
        if (format !== "pdf" && format !== "typst" && format !== "docx") {
          sendJson(res, 400, { error: "Format must be 'pdf', 'typst', or 'docx'" }, origin);
          return;
        }
        const { stdout, stderr } = await execFileAsync(
          "quarto",
          ["render", qmdPath, "--to", format, ...(format === "typst" && /@sec-[a-zA-Z0-9_-]+/.test(await fs.readFile(qmdPath, "utf8")) ? ["-M", "number-sections:true"] : [])],
          { cwd: projectDir }
        );
        sendJson(res, 200, { ok: true, format, output: stdout || stderr }, origin);
        return;
      }

      if (req.method === "POST" && reqUrl.pathname === "/shutdown") {
        sendJson(res, 200, { ok: true }, origin);
        setTimeout(() => onShutdown(), 100);
        return;
      }

      sendJson(res, 404, { error: "Not found" }, origin);
    } catch (err) {
      sendJson(res, 500, { error: err.message || "Internal server error" }, origin);
    }
  });

  return server;
}
