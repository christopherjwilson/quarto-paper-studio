// studio.mjs
// Entry point: runs Editor App (4200), Local API (4201), Preview Gateway (4203),
// and dynamically manages `quarto preview` (4202) for the active .qmd file.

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
const TEMPLATES_DIR = path.join(APP_DIR, "templates");

let activeQmdPath = null;
let activeProjectDir = null;
let quartoProc = null;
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

async function stopQuarto() {
  if (!quartoProc) return;
  const proc = quartoProc;
  quartoProc = null;
  if (!proc.killed) {
    await new Promise((resolve) => {
      const timer = setTimeout(() => {
        try { proc.kill("SIGKILL"); } catch {}
        resolve();
      }, 2000);
      proc.once("exit", () => {
        clearTimeout(timer);
        resolve();
      });
      proc.kill("SIGTERM");
    });
  }
}

async function switchDocument(targetFile) {
  const resolved = path.resolve(process.cwd(), targetFile);
  const dir = path.dirname(resolved);

  if (!fs.existsSync(resolved)) {
    fs.mkdirSync(dir, { recursive: true });
    const title = path.basename(resolved, path.extname(resolved)).replace(/[-_]+/g, " ");
    const starter = `---
title: "${title}"
format:
  html:
    theme: cosmo
    html-math-method: katex
---

`;
    fs.writeFileSync(resolved, starter, "utf8");
    console.log(`[studio] Created new document: ${resolved}`);
  }

  await stopQuarto();

  activeQmdPath = resolved;
  activeProjectDir = dir;
  lastRenderCompleteAt = Date.now();

  console.log(`[studio] Launching Quarto preview for ${activeQmdPath} on port ${QUARTO_PORT}...`);
  const proc = spawn(
    "quarto",
    ["preview", activeQmdPath, "--port", String(QUARTO_PORT), "--host", "127.0.0.1", "--no-browser"],
    { cwd: activeProjectDir, stdio: ["ignore", "pipe", "pipe"] }
  );
  quartoProc = proc;

  proc.stdout.on("data", handleQuartoLog);
  proc.stderr.on("data", handleQuartoLog);
  proc.on("exit", (code) => {
    if (quartoProc === proc) quartoProc = null;
    console.log(`[studio] Quarto process exited with code ${code}`);
  });

  return { qmdPath: activeQmdPath, projectDir: activeProjectDir };
}

let shuttingDown = false;
function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log("\n[studio] Shutting down...");
  appServer.close();
  apiServer.close();
  previewGateway.close();
  if (quartoProc && !quartoProc.killed) {
    quartoProc.kill("SIGTERM");
  }
  setTimeout(() => process.exit(0), 500);
}

const appServer = createAppServer({ appDir: WEB_APP_DIR });
const apiServer = createApiServer({
  getActiveDoc: () => ({ qmdPath: activeQmdPath, projectDir: activeProjectDir }),
  switchDocument,
  templatesDir: TEMPLATES_DIR,
  state,
  onShutdown: shutdown
});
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

if (process.argv[2]) {
  switchDocument(process.argv[2]);
} else {
  console.log("[studio] Started in blank state. Use the in-app File menu to open or create a document.");
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
