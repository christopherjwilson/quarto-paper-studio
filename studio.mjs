// studio.mjs
// Entry point: runs Editor App + Static Preview (4200) and Local API (4201).
// Rendering is strictly on-demand via one-shot `quarto render` (no persistent Quarto daemon).

import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { createAppServer } from "./server/gateway.mjs";
import { createApiServer } from "./server/api.mjs";

const APP_PORT = 4200;
const API_PORT = 4201;

const APP_DIR = path.dirname(fileURLToPath(import.meta.url));
const WEB_APP_DIR = path.join(APP_DIR, "app");
const TEMPLATES_DIR = path.join(APP_DIR, "templates");

let activeQmdPath = null;
let activeProjectDir = null;
let lastRenderCompleteAt = Date.now();

const state = {
  getLastRenderCompleteAt: () => lastRenderCompleteAt,
  setLastRenderCompleteAt: (ts) => {
    lastRenderCompleteAt = ts;
  },
  isReloadSuppressed: () => false,
  suppressReload: () => {},
  clearReloadSuppression: () => {}
};

function getActiveDoc() {
  return { qmdPath: activeQmdPath, projectDir: activeProjectDir };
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

  activeQmdPath = resolved;
  activeProjectDir = dir;
  console.log(`[studio] Active document switched to: ${activeQmdPath}`);

  return getActiveDoc();
}

async function closeDocument({ closeFolder = false } = {}) {
  const closedPath = activeQmdPath;
  activeQmdPath = null;
  if (closeFolder) {
    activeProjectDir = null;
  }
  console.log(
    `[studio] Active document closed: ${closedPath || "(none)"}` +
      (closeFolder ? " (workspace folder also closed)" : " (workspace folder retained)")
  );

  return getActiveDoc();
}

let shuttingDown = false;
function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log("\n[studio] Shutting down...");
  appServer.close();
  apiServer.close();
  setTimeout(() => process.exit(0), 300);
}

const appServer = createAppServer({ appDir: WEB_APP_DIR, getActiveDoc });
const apiServer = createApiServer({
  getActiveDoc,
  switchDocument,
  closeDocument,
  templatesDir: TEMPLATES_DIR,
  state,
  onShutdown: shutdown
});

appServer.listen(APP_PORT, "127.0.0.1", () => {
  console.log(`[studio] Editor App & Static Preview listening at http://127.0.0.1:${APP_PORT}`);
});

apiServer.listen(API_PORT, "127.0.0.1", () => {
  console.log(`[studio] Local API listening at http://127.0.0.1:${API_PORT}`);
});

if (process.argv[2]) {
  switchDocument(process.argv[2]);
} else {
  console.log("[studio] Started in blank state. Use the in-app File menu to open or create a document.");
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
