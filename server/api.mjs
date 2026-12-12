import os from "node:os";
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

const execFileGitAsync = promisify(execFile);

async function runGit(cwd, args) {
  const { stdout, stderr } = await execFileGitAsync("git", args, {
    cwd,
    maxBuffer: 10 * 1024 * 1024
  });
  return { stdout: String(stdout || ""), stderr: String(stderr || "") };
}

async function getGitRepoRoot(dir) {
  if (!dir) return null;
  try {
    const { stdout } = await runGit(dir, ["rev-parse", "--show-toplevel"]);
    const root = stdout.trim();
    return root || null;
  } catch {
    return null;
  }
}

function formatTimestampedMessage(rawMessage) {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
  const clean = String(rawMessage || "").trim();
  if (!clean) return `[${stamp}] Revision snapshot`;
  if (/^\[\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}\]/.test(clean)) return clean;
  return `[${stamp}] ${clean}`;
}


const execFileRenderAsync = promisify(execFile);
let renderInFlight = false;
let lastRenderError = null;

async function getPreviewStatusInfo(qmdPath, projectDir) {
  if (!qmdPath || !projectDir) {
    return {
      hasDoc: false,
      htmlExists: false,
      previewUrl: null,
      qmdMtimeMs: 0,
      htmlMtimeMs: 0,
      isOutdated: false,
      isRendering: renderInFlight,
      lastError: lastRenderError
    };
  }

  const htmlName = `${path.basename(qmdPath, path.extname(qmdPath))}.html`;
  const htmlPath = path.join(projectDir, htmlName);

  let qmdMtimeMs = 0;
  try {
    const qStat = await fs.stat(qmdPath);
    qmdMtimeMs = qStat.mtimeMs;
  } catch {}

  let htmlExists = false;
  let htmlMtimeMs = 0;
  try {
    const hStat = await fs.stat(htmlPath);
    htmlExists = true;
    htmlMtimeMs = hStat.mtimeMs;
  } catch {}

  return {
    hasDoc: true,
    htmlExists,
    previewUrl: htmlExists ? `/preview/${encodeURIComponent(htmlName)}` : null,
    qmdMtimeMs,
    htmlMtimeMs,
    isOutdated: !htmlExists || qmdMtimeMs > htmlMtimeMs,
    isRendering: renderInFlight,
    lastError: lastRenderError
  };
}

export function createApiServer({ getActiveDoc, switchDocument, templatesDir, state, onShutdown }) {
  async function runZenity(args) {
    try {
      const { stdout } = await execFileAsync("zenity", args);
      return stdout.trim();
    } catch (err) {
      if (err.code === 1 || err.code === 5) return "";
      throw err;
    }
  }

  const server = http.createServer(async (req, res) => {
    const origin = req.headers.origin;
    const reqUrl = new URL(req.url || "/", "http://127.0.0.1");

    if (req.method === "OPTIONS") {
      sendJson(res, 204, {}, origin);
      return;
    }

    try {
      if (req.method === "GET" && reqUrl.pathname === "/__studio_render_mtime") {
        const { qmdPath, projectDir } = getActiveDoc();
        sendJson(res, 200, { lastRenderCompleteAt: state.getLastRenderCompleteAt() }, origin);
        return;
      }

      if (req.method === "GET" && reqUrl.pathname === "/qmd") {
        const { qmdPath, projectDir } = getActiveDoc();
        if (!qmdPath) { sendJson(res, 200, { open: false, path: null, content: "" }, origin); return; }
        const content = await fs.readFile(qmdPath, "utf8");
        sendJson(res, 200, { path: qmdPath, content }, origin);
        return;
      }

      if (req.method === "POST" && reqUrl.pathname === "/save") {
        const { qmdPath, projectDir } = getActiveDoc();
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
        const { qmdPath, projectDir } = getActiveDoc();
        if (!qmdPath) { sendJson(res, 200, { entries: [] }, origin); return; }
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
        const { qmdPath, projectDir } = getActiveDoc();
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
        const { qmdPath, projectDir } = getActiveDoc();
        const q = reqUrl.searchParams.get("q") || "";
        const result = await searchZotero(q);
        sendJson(res, 200, result, origin);
        return;
      }

      if (req.method === "POST" && reqUrl.pathname === "/zotero/sync") {
        const { qmdPath, projectDir } = getActiveDoc();
        const body = await readJsonBody(req);
        const keys = Array.isArray(body.citekeys) ? body.citekeys : body.citekey ? [body.citekey] : [];
        const result = await syncCitekeysToBib(keys, { qmdPath, projectDir });
        sendJson(res, 200, result, origin);
        return;
      }

      if (req.method === "GET" && reqUrl.pathname === "/zotero/cayw") {
        const { qmdPath, projectDir } = getActiveDoc();
        const result = await triggerZoteroCayw({ qmdPath, projectDir });
        sendJson(res, 200, result, origin);
        return;
      }

      if (req.method === "GET" && reqUrl.pathname === "/templates") {
        let templates = [];
        try {
          const files = await fs.readdir(templatesDir);
          templates = files.filter((f) => f.endsWith(".qmd")).sort();
        } catch {}
        sendJson(res, 200, { templates }, origin);
        return;
      }

      if (req.method === "POST" && reqUrl.pathname === "/file/open") {
        const { projectDir } = getActiveDoc();
        const defaultDir = (projectDir || path.join(os.homedir(), "Documents")) + path.sep;
        const selected = await runZenity([
          "--file-selection",
          "--title=Open Quarto Document",
          `--filename=${defaultDir}`,
          "--file-filter=Quarto Documents (*.qmd) | *.qmd",
          "--file-filter=All Files | *"
        ]);
        if (!selected) {
          sendJson(res, 200, { ok: true, cancelled: true }, origin);
          return;
        }
        await switchDocument(selected);
        const content = await fs.readFile(selected, "utf8");
        sendJson(res, 200, { ok: true, cancelled: false, path: selected, content }, origin);
        return;
      }

      if (req.method === "POST" && reqUrl.pathname === "/file/new-blank") {
        const { projectDir } = getActiveDoc();
        const defaultPath = path.join(projectDir || path.join(os.homedir(), "Documents"), "untitled.qmd");
        let target = await runZenity([
          "--file-selection",
          "--save",
          "--confirm-overwrite",
          "--title=Save New Blank Quarto Document",
          `--filename=${defaultPath}`,
          "--file-filter=Quarto Documents (*.qmd) | *.qmd"
        ]);
        if (!target) {
          sendJson(res, 200, { ok: true, cancelled: true }, origin);
          return;
        }
        if (!target.endsWith(".qmd")) target += ".qmd";
        await fs.mkdir(path.dirname(target), { recursive: true });
        const title = path.basename(target, ".qmd").replace(/[-_]+/g, " ");
        const starter = `---\ntitle: "${title}"\nformat:\n  html:\n    theme: cosmo\n    html-math-method: katex\n---\n\n`;
        await fs.writeFile(target, starter, "utf8");
        await switchDocument(target);
        sendJson(res, 200, { ok: true, cancelled: false, path: target, content: starter }, origin);
        return;
      }

      if (req.method === "POST" && reqUrl.pathname === "/file/new-template") {
        const { projectDir } = getActiveDoc();
        const body = await readJsonBody(req);
        const tplName = path.basename(String(body.template || ""));
        if (!tplName.endsWith(".qmd")) {
          sendJson(res, 400, { error: "Invalid template name" }, origin);
          return;
        }
        const tplPath = path.join(templatesDir, tplName);
        const tplContent = await fs.readFile(tplPath, "utf8");
        const defaultPath = path.join(projectDir || path.join(os.homedir(), "Documents"), tplName);
        let target = await runZenity([
          "--file-selection",
          "--save",
          "--confirm-overwrite",
          "--title=Save New Document From Template",
          `--filename=${defaultPath}`,
          "--file-filter=Quarto Documents (*.qmd) | *.qmd"
        ]);
        if (!target) {
          sendJson(res, 200, { ok: true, cancelled: true }, origin);
          return;
        }
        if (!target.endsWith(".qmd")) target += ".qmd";
        await fs.mkdir(path.dirname(target), { recursive: true });
        await fs.writeFile(target, tplContent, "utf8");
        await switchDocument(target);
        sendJson(res, 200, { ok: true, cancelled: false, path: target, content: tplContent }, origin);
        return;
      }

      if (req.method === "GET" && reqUrl.pathname === "/git/status") {
    const { qmdPath, projectDir } = getActiveDoc();
    if (!projectDir) {
      sendJson(res, 200, { hasDoc: false, isRepo: false, repoRoot: null, filePath: null }, origin);
      return;
    }
    const repoRoot = await getGitRepoRoot(projectDir);
    sendJson(res, 200, {
      hasDoc: Boolean(qmdPath),
      isRepo: Boolean(repoRoot),
      repoRoot,
      filePath: qmdPath || null
    }, origin);
    return;
  }

  if (req.method === "POST" && reqUrl.pathname === "/git/init") {
    const { projectDir } = getActiveDoc();
    if (!projectDir) {
      sendJson(res, 400, { error: "No active document folder" }, origin);
      return;
    }
    const existingRoot = await getGitRepoRoot(projectDir);
    if (existingRoot) {
      sendJson(res, 200, { ok: true, alreadyRepo: true, repoRoot: existingRoot }, origin);
      return;
    }
    await runGit(projectDir, ["init"]);
    const gitignorePath = path.join(projectDir, ".gitignore");
    try {
      await fs.access(gitignorePath);
    } catch {
      await fs.writeFile(gitignorePath, ".quarto/\n_freeze/\n*.html\n*.pdf\n*.docx\n", "utf8");
    }
    const repoRoot = await getGitRepoRoot(projectDir);
    sendJson(res, 200, { ok: true, alreadyRepo: false, repoRoot }, origin);
    return;
  }

  if (req.method === "POST" && reqUrl.pathname === "/git/commit") {
    const { qmdPath, projectDir } = getActiveDoc();
    if (!qmdPath || !projectDir) {
      sendJson(res, 400, { error: "No active document open" }, origin);
      return;
    }
    const repoRoot = await getGitRepoRoot(projectDir);
    if (!repoRoot) {
      sendJson(res, 400, { error: "Folder is not a Git repository yet" }, origin);
      return;
    }
    const body = await readJsonBody(req);
    const message = formatTimestampedMessage(body.message);
    const relFile = path.relative(repoRoot, qmdPath);
    await runGit(repoRoot, ["add", "--", relFile]);
    const { stdout: statusOut } = await runGit(repoRoot, ["status", "--porcelain", "--", relFile]);
    if (!statusOut.trim()) {
      sendJson(res, 200, { ok: true, noChanges: true, message }, origin);
      return;
    }
    await runGit(repoRoot, ["commit", "-m", message, "--", relFile]);
    const { stdout: revOut } = await runGit(repoRoot, ["rev-parse", "--short", "HEAD"]);
    sendJson(res, 200, { ok: true, noChanges: false, commit: revOut.trim(), message }, origin);
    return;
  }

  if (req.method === "GET" && reqUrl.pathname === "/git/history") {
    const { qmdPath, projectDir } = getActiveDoc();
    if (!qmdPath || !projectDir) {
      sendJson(res, 200, { isRepo: false, commits: [] }, origin);
      return;
    }
    const repoRoot = await getGitRepoRoot(projectDir);
    if (!repoRoot) {
      sendJson(res, 200, { isRepo: false, commits: [] }, origin);
      return;
    }
    const relFile = path.relative(repoRoot, qmdPath);
    const sep = "||";
    const recSep = "---QPS-COMMIT---";
    const { stdout } = await runGit(repoRoot, [
      "log",
      "--follow",
      `-n`,
      "50",
      `--format=${recSep}%h${sep}%ad${sep}%s`,
      "--date=iso",
      "--",
      relFile
    ]);
    const commits = stdout
      .split(recSep)
      .map((chunk) => chunk.trim())
      .filter(Boolean)
      .map((chunk) => {
        const [hash, date, ...rest] = chunk.split(sep);
        return {
          hash: (hash || "").trim(),
          date: (date || "").trim(),
          message: rest.join(sep).trim()
        };
      });
    sendJson(res, 200, { isRepo: true, repoRoot, commits }, origin);
    return;
  }

  if (req.method === "POST" && reqUrl.pathname === "/git/restore") {
    const { qmdPath, projectDir } = getActiveDoc();
    const body = await readJsonBody(req);
    const hash = String(body.hash || "").trim();
    if (!qmdPath || !projectDir || !/^[0-9a-fA-F]{4,40}$/.test(hash)) {
      sendJson(res, 400, { error: "Invalid restore request" }, origin);
      return;
    }
    const repoRoot = await getGitRepoRoot(projectDir);
    if (!repoRoot) {
      sendJson(res, 400, { error: "Folder is not a Git repository" }, origin);
      return;
    }
    const relFile = path.relative(repoRoot, qmdPath).split(path.sep).join("/");
    const { stdout: content } = await runGit(repoRoot, ["show", `${hash}:${relFile}`]);
    sendJson(res, 200, { ok: true, hash, content }, origin);
    return;
  }

      if (req.method === "GET" && reqUrl.pathname === "/preview/status") {
        const { qmdPath, projectDir } = getActiveDoc();
        const info = await getPreviewStatusInfo(qmdPath, projectDir);
        sendJson(res, 200, info, origin);
        return;
      }

      if (req.method === "POST" && reqUrl.pathname === "/render") {
        const { qmdPath, projectDir } = getActiveDoc();
        if (!qmdPath || !projectDir) {
          sendJson(res, 400, { ok: false, error: "No active document open" }, origin);
          return;
        }
        if (renderInFlight) {
          sendJson(res, 409, { ok: false, error: "A render is already in progress" }, origin);
          return;
        }

        renderInFlight = true;
        lastRenderError = null;
        try {
          await execFileRenderAsync(
            "quarto",
            ["render", path.basename(qmdPath), "--to", "html"],
            { cwd: projectDir, maxBuffer: 20 * 1024 * 1024 }
          );
          if (typeof state?.setLastRenderCompleteAt === "function") {
            state.setLastRenderCompleteAt(Date.now());
          }
          const info = await getPreviewStatusInfo(qmdPath, projectDir);
          sendJson(res, 200, { ok: true, ...info }, origin);
        } catch (err) {
          lastRenderError = String(err.stderr || err.stdout || err.message || "Quarto render failed").trim();
          sendJson(res, 500, { ok: false, error: lastRenderError }, origin);
        } finally {
          renderInFlight = false;
        }
        return;
      }

      if (req.method === "POST" && reqUrl.pathname === "/export") {
        const { qmdPath, projectDir } = getActiveDoc();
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
