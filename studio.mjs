// studio.mjs
// Entry point: spawns plain `quarto preview` on 4202, Editor App on 4200,
// Local API on 4201, and no-store Preview Gateway on 4203.

import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { createAppServer, createPreviewGateway } from "./server/gateway.mjs";
import { createApiServer } from "./server/api.mjs";

const APP_PORT = 4200;
const API_PORT = 4201;
const QUARTO_PORT = 4202;
const PREVIEW_PORT = 4203;

const APP_DIR = path.dirname(fileURLToPath(import.meta.url));
const WEB_APP_DIR = path.join(APP_DIR, "app");

const argFile = process.argv[2];
if (!argFile) {
  console.error("[studio] Usage: paper-studio <path/to/document.qmd>");
  process.exit(1);
}

const qmdPath = path.resolve(process.cwd(), argFile);
const projectDir = path.dirname(qmdPath);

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
  ["preview", qmdPath, "--port", String(QUARTO_PORT), "--host", "127.0.0.1", "--no-browser"],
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
  appServer.close();
  apiServer.close();
  previewGateway.close();
  if (!quartoProc.killed) {
    quartoProc.kill("SIGTERM");
  }
  setTimeout(() => process.exit(0), 500);
}

const appServer = createAppServer({ appDir: WEB_APP_DIR });
const apiServer = createApiServer({ qmdPath, projectDir, state, onShutdown: shutdown });
const previewGateway = createPreviewGateway({ targetPort: QUARTO_PORT, state });

appServer.listen(APP_PORT, "127.0.0.1", () => {
  console.log(`[studio] Editor App listening at http://127.0.0.1:${APP_PORT}`);
});

apiServer.listen(API_PORT, "127.0.0.1", () => {
  console.log(`[studio] Local API listening at http://127.0.0.1:${API_PORT}`);
});

previewGateway.listen(PREVIEW_PORT, "127.0.0.1", () => {
  console.log(`[studio] Preview Gateway listening at http://127.0.0.1:${PREVIEW_PORT}`);
});

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
