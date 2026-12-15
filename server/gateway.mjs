// server/gateway.mjs
// Port 4200: serves the standalone CodeMirror editor app (app/)
// and same-origin static HTML previews (/preview/*) from the active document's folder.

import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { resolvePreviewTarget } from "./quarto-output.mjs";

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".eot": "application/vnd.ms-fontobject",
  ".pdf": "application/pdf",
  ".xml": "application/xml; charset=utf-8"
};

async function serveStaticFile(res, rootDir, relPath) {
  const resolved = path.resolve(rootDir, relPath);
  if (resolved !== rootDir && !resolved.startsWith(rootDir + path.sep)) {
    res.writeHead(403, { "Content-Type": "text/plain", "Cache-Control": "no-store" });
    res.end("Forbidden");
    return;
  }

  try {
    const data = await fs.readFile(resolved);
    const ext = path.extname(resolved).toLowerCase();
    res.writeHead(200, {
      "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
      "Cache-Control": "no-store, no-cache, must-revalidate",
      "Pragma": "no-cache"
    });
    res.end(data);
  } catch {
    res.writeHead(404, { "Content-Type": "text/plain", "Cache-Control": "no-store" });
    res.end("Not found");
  }
}

export function createAppServer({ appDir, getActiveDoc, isOpenDoc }) {
  const appRoot = path.resolve(appDir);

  return http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url || "/", "http://127.0.0.1");

    if (reqUrl.pathname === "/preview" || reqUrl.pathname.startsWith("/preview/")) {
      // Doc-scoped form: /preview/doc/<url-encoded absolute .qmd path>/<file...>
      // The remainder is resolved inside the document's preview root — its
      // project tree when the nearest _quarto.yml sends output elsewhere
      // (e.g. `docs/`), otherwise the document's own folder — so a preview
      // URL stays valid no matter which tab is currently active.
      if (reqUrl.pathname.startsWith("/preview/doc/")) {
        const rest = reqUrl.pathname.slice("/preview/doc/".length);
        const slashIdx = rest.indexOf("/");
        const encodedDoc = slashIdx === -1 ? rest : rest.slice(0, slashIdx);
        const rawSub = slashIdx === -1 ? "" : rest.slice(slashIdx + 1);
        let docPath;
        let subPath;
        try {
          docPath = decodeURIComponent(encodedDoc);
          subPath = decodeURIComponent(rawSub);
        } catch {
          res.writeHead(400, { "Content-Type": "text/plain", "Cache-Control": "no-store" });
          res.end("Invalid path");
          return;
        }
        const resolved = path.resolve(docPath);
        if (
          path.extname(resolved).toLowerCase() !== ".qmd" ||
          (typeof isOpenDoc === "function" && !isOpenDoc(resolved))
        ) {
          res.writeHead(404, { "Content-Type": "text/plain", "Cache-Control": "no-store" });
          res.end("No such open document");
          return;
        }
        let previewRoot = path.dirname(resolved);
        let defaultSubPath = `${path.basename(resolved, path.extname(resolved))}.html`;
        try {
          const target = await resolvePreviewTarget(resolved);
          if (target) {
            previewRoot = target.previewRoot || previewRoot;
            defaultSubPath = target.relToPreviewRoot || defaultSubPath;
          }
        } catch {}
        if (!subPath) {
          subPath = defaultSubPath;
        }
        await serveStaticFile(res, path.resolve(previewRoot), subPath);
        return;
      }

      // Legacy form: resolved against the server's fallback active document.
      const { qmdPath, projectDir } = typeof getActiveDoc === "function" ? getActiveDoc() : {};
      if (!qmdPath || !projectDir) {
        res.writeHead(404, { "Content-Type": "text/plain", "Cache-Control": "no-store" });
        res.end("No active document");
        return;
      }

      let rawSub = reqUrl.pathname.slice("/preview".length).replace(/^\/+/, "");
      let subPath;
      try {
        subPath = decodeURIComponent(rawSub);
      } catch {
        res.writeHead(400, { "Content-Type": "text/plain", "Cache-Control": "no-store" });
        res.end("Invalid path");
        return;
      }

      if (!subPath) {
        subPath = `${path.basename(qmdPath, path.extname(qmdPath))}.html`;
      }

      await serveStaticFile(res, path.resolve(projectDir), subPath);
      return;
    }

    const relPath = reqUrl.pathname === "/" ? "index.html" : reqUrl.pathname.replace(/^\/+/, "");
    await serveStaticFile(res, appRoot, relPath);
  });
}
