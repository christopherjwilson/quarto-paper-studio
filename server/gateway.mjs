// server/gateway.mjs
// Port 4200: no-store HTTP proxy to Quarto (4202), static /__studio_assets, WS reload gating, and /__studio_render_mtime.

import http from "node:http";
import net from "node:net";
import fs from "node:fs/promises";
import path from "node:path";

const MIME_TYPES = {
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8"
};

export function createGatewayServer({ targetPort, extensionDir, state }) {
  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url || "/", "http://127.0.0.1");

    if (req.method === "GET" && reqUrl.pathname === "/__studio_render_mtime") {
      res.writeHead(200, {
        "Content-Type": "application/json",
        "Cache-Control": "no-store, no-cache, must-revalidate"
      });
      res.end(JSON.stringify({ lastRenderCompleteAt: state.getLastRenderCompleteAt() }));
      return;
    }

    // Serve Paper Studio CSS and ES modules directly from _extensions/paper-studio/
    if (req.method === "GET" && reqUrl.pathname.startsWith("/__studio_assets/")) {
      const rel = reqUrl.pathname.slice("/__studio_assets/".length);
      const resolved = path.resolve(extensionDir, rel);
      if (!resolved.startsWith(path.resolve(extensionDir) + path.sep)) {
        res.writeHead(403, { "Content-Type": "text/plain" });
        res.end("Forbidden");
        return;
      }
      try {
        const data = await fs.readFile(resolved);
        const ext = path.extname(resolved).toLowerCase();
        res.writeHead(200, {
          "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
          "Cache-Control": "no-store, no-cache, must-revalidate"
        });
        res.end(data);
      } catch {
        res.writeHead(404, { "Content-Type": "text/plain" });
        res.end("Asset not found");
      }
      return;
    }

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
        res.writeHead(502, { "Content-Type": "text/plain" });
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
