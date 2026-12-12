// server/gateway.mjs
// Port 4200: serves the standalone CodeMirror editor app (app/)
// and same-origin static HTML previews (/preview/*) from the active document's folder.

import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";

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

export function createAppServer({ appDir, getActiveDoc }) {
  const appRoot = path.resolve(appDir);

  return http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url || "/", "http://127.0.0.1");

    if (reqUrl.pathname === "/preview" || reqUrl.pathname.startsWith("/preview/")) {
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
