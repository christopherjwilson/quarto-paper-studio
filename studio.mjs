// studio.mjs
// Entry point: spawns `quarto preview` on 4202, Gateway on 4200, and Local API on 4201.

import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { createGatewayServer } from "./server/gateway.mjs";
import { createApiServer } from "./server/api.mjs";

const GATEWAY_PORT = 4200;
const API_PORT = 4201;
const QUARTO_PORT = 4202;

const APP_DIR = path.dirname(fileURLToPath(import.meta.url));
const EXTENSION_DIR = path.join(APP_DIR, "_extensions", "paper-studio");
const LUA_FILTER = path.join(EXTENSION_DIR, "paper-studio.lua");
const META_FILE = path.join(APP_DIR, ".studio-filter-meta.yml");
fs.writeFileSync(
  META_FILE,
  `filters:\n  - path: "${LUA_FILTER}"\n    at: pre-quarto\n`,
  "utf8"
);

const argFile = process.argv[2];
if (!argFile) {
  console.error("[studio] Usage: paper-studio <path/to/document.qmd>");
  process.exit(1);
}

const qmdPath = path.resolve(process.cwd(), argFile);
const projectDir = path.dirname(qmdPath);

// If the target .qmd does not exist yet, create its parent directory and initialize a starter file.
if (!fs.existsSync(qmdPath)) {
  fs.mkdirSync(projectDir, { recursive: true });
  const title = path.basename(qmdPath, path.extname(qmdPath)).replace(/[-_]+/g, " ");
  const starter = `---
title: "${title}"
author: ""
format:
  html:
    theme: cosmo
    html-math-method: katex
---

# Introduction {#sec-intro}

Start writing here.
`;
  fs.writeFileSync(qmdPath, starter, "utf8");
  console.log(`[studio] Created new document: ${qmdPath}`);
}

let lastRenderCompleteAt = Date.now();
let suppressReloadUntil = 0;
let renderTimer = null;

const state = {
  getLastRenderCompleteAt: () => lastRenderCompleteAt,
  isReloadSuppressed: () => Date.now() < suppressReloadUntil,
  suppressReload: (ms) => {
    suppressReloadUntil = Date.now() + ms;
  },
  clearReloadSuppression: () => {
    suppressReloadUntil = 0;
  }
};

console.log(`[studio] Launching Quarto preview for ${qmdPath} on port ${QUARTO_PORT}...`);

const quartoProc = spawn(
  "quarto",
  [
    "preview",
    qmdPath,
    "--port",
    String(QUARTO_PORT),
    "--host",
    "127.0.0.1",
    "--no-browser",
    "--metadata-file",
    META_FILE
  ],
  { cwd: projectDir, stdio: ["ignore", "pipe", "pipe"] }
);

function handleQuartoLog(chunk) {
  const text = chunk.toString("utf8");
  process.stdout.write(`[quarto] ${text}`);

  if (text.includes("Output created:")) {
    if (renderTimer) clearTimeout(renderTimer);
    renderTimer = setTimeout(() => {
      lastRenderCompleteAt = Date.now();
      if (suppressReloadUntil > 0) {
        setTimeout(() => {
          suppressReloadUntil = 0;
        }, 500);
      }
    }, 250);
  }
}

quartoProc.stdout.on("data", handleQuartoLog);
quartoProc.stderr.on("data", handleQuartoLog);

quartoProc.on("exit", (code) => {
  console.log(`[studio] Quarto process exited with code ${code}`);
});

let shuttingDown = false;
function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log("\n[studio] Shutting down...");
  gatewayServer.close();
  apiServer.close();
  if (!quartoProc.killed) {
    quartoProc.kill("SIGTERM");
  }
  setTimeout(() => process.exit(0), 500);
}

const gatewayServer = createGatewayServer({ targetPort: QUARTO_PORT, extensionDir: EXTENSION_DIR, state });
const apiServer = createApiServer({ qmdPath, projectDir, state, onShutdown: shutdown });

gatewayServer.listen(GATEWAY_PORT, "127.0.0.1", () => {
  console.log(`[studio] Preview Gateway listening at http://127.0.0.1:${GATEWAY_PORT}`);
});

apiServer.listen(API_PORT, "127.0.0.1", () => {
  console.log(`[studio] Local API listening at http://127.0.0.1:${API_PORT}`);
});

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
