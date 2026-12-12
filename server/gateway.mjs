// server/gateway.mjs
// Port 4200: serves the standalone CodeMirror editor app from app/
// Port 4203: no-store HTTP/WS reverse proxy to Quarto preview (4202) for the preview iframe

import http from "node:http";
import net from "node:net";
import fs from "node:fs/promises";
import path from "node:path";

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png"
};

export function createAppServer({ appDir }) {
  const rootDir = path.resolve(appDir);

  return http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url || "/", "http://127.0.0.1");
    let relPath = reqUrl.pathname === "/" ? "index.html" : reqUrl.pathname.replace(/^\/+/, "");
    const resolved = path.resolve(rootDir, relPath);

    if (resolved !== rootDir && !resolved.startsWith(rootDir + path.sep)) {
      res.writeHead(403, { "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store", "Content-Type": "text/plain" });
      res.end("Forbidden");
      return;
    }

    try {
      const data = await fs.readFile(resolved);
      const ext = path.extname(resolved).toLowerCase();
      res.writeHead(200, { "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store",
        "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
        "Cache-Control": "no-store, no-cache, must-revalidate"
      });
      res.end(data);
    } catch {
      res.writeHead(404, { "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store", "Content-Type": "text/plain" });
      res.end("Not found");
    }
  });
}

export function createPreviewGateway({ targetPort, state }) {
  const server = http.createServer((req, res) => {
    const proxyHeaders = { ...req.headers };
    delete proxyHeaders["if-none-match"];
    delete proxyHeaders["if-modified-since"];
    proxyHeaders.host = `127.0.0.1:${targetPort}`;

    const proxyReq = http.request(
      {
        hostname: "127.0.0.1",
        port: targetPort,
        path: req.url,
        method: req.method,
        headers: proxyHeaders
      },
      (proxyRes) => {
        const headers = { ...proxyRes.headers };
        delete headers["etag"];
        delete headers["last-modified"];
        headers["cache-control"] = "no-store, no-cache, must-revalidate";
        headers["pragma"] = "no-cache";
        headers["expires"] = "0";

        res.writeHead(proxyRes.statusCode || 502, headers);
        proxyRes.pipe(res);
      }
    );

    proxyReq.on("error", (err) => {
      if (!res.headersSent) {
        res.writeHead(502, { "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store", "Content-Type": "text/plain" });
      }
      res.end(`Quarto preview server not ready (${err.message})`);
    });

    req.pipe(proxyReq);
  });

  server.on("upgrade", (req, clientSocket, head) => {
    const upstreamSocket = net.connect(targetPort, "127.0.0.1", () => {
      const headerLines = [`${req.method} ${req.url} HTTP/${req.httpVersion}`];
      for (const [key, val] of Object.entries(req.headers)) {
        if (key.toLowerCase() === "host") {
          headerLines.push(`Host: 127.0.0.1:${targetPort}`);
        } else if (Array.isArray(val)) {
          for (const v of val) headerLines.push(`${key}: ${v}`);
        } else if (val !== undefined) {
          headerLines.push(`${key}: ${val}`);
        }
      }
      upstreamSocket.write(headerLines.join("\r\n") + "\r\n\r\n");
      if (head && head.length > 0) {
        upstreamSocket.write(head);
      }
    });

    let handshakeDone = false;

    upstreamSocket.on("data", (chunk) => {
      if (!handshakeDone) {
        handshakeDone = true;
        clientSocket.write(chunk);
        return;
      }
      const opcode = chunk[0] & 0x0f;
      if (opcode === 0x01 && state.isReloadSuppressed()) {
        return;
      }
      clientSocket.write(chunk);
    });

    clientSocket.on("data", (chunk) => {
      upstreamSocket.write(chunk);
    });

    const closeBoth = () => {
      clientSocket.destroy();
      upstreamSocket.destroy();
    };

    upstreamSocket.on("error", closeBoth);
    clientSocket.on("error", closeBoth);
    upstreamSocket.on("end", closeBoth);
    clientSocket.on("end", closeBoth);
  });

  return server;
}
