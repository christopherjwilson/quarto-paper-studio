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
import { resolvePreviewTarget } from "./quarto-output.mjs";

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

const KNOWN_EXTENSION_FORMATS = {
  "apaquarto-typst": { extDir: "wjschne/apaquarto", repo: "wjschne/apaquarto", label: "APA 7th (apaquarto)" },
  "apaquarto-docx": { extDir: "wjschne/apaquarto", repo: "wjschne/apaquarto", label: "APA 7th (apaquarto)" },
  "apaquarto-html": { extDir: "wjschne/apaquarto", repo: "wjschne/apaquarto", label: "APA 7th (apaquarto)" },
  "apaquarto-pdf": { extDir: "wjschne/apaquarto", repo: "wjschne/apaquarto", label: "APA 7th (apaquarto)" }
};

async function findExtensionStatus(projectDir, formatName) {
  const spec = KNOWN_EXTENSION_FORMATS[formatName];
  if (!spec || !projectDir) {
    return { required: false, installed: true };
  }
  const localExt = path.join(projectDir, "_extensions", ...spec.extDir.split("/"), "_extension.yml");
  const installed = await fs.access(localExt).then(() => true).catch(() => false);
  return {
    required: true,
    installed,
    format: formatName,
    repo: spec.repo,
    label: spec.label,
    targetDir: projectDir
  };
}

async function ensureReferencedBibFilesExist(qmdPath, rawQmd) {
  const bibPaths = extractBibliographyPaths(rawQmd);
  const docDir = path.dirname(qmdPath);
  for (const rel of bibPaths) {
    const full = path.resolve(docDir, rel);
    const exists = await fs.access(full).then(() => true).catch(() => false);
    if (!exists) {
      await fs.mkdir(path.dirname(full), { recursive: true });
      await fs.writeFile(full, "% Bibliography file created automatically for Quarto\n", "utf8");
    }
  }
}

function extractYamlFormatKeys(qmdContent) {
  const fmMatch = String(qmdContent || "").match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!fmMatch) return [];
  const lines = fmMatch[1].split(/\r?\n/);
  const formats = [];
  let inFormatBlock = false;
  let baseIndent = 0;

  for (const line of lines) {
    if (!line.trim() || line.trim().startsWith("#")) continue;
    const indent = line.match(/^(\s*)/)[1].length;

    if (!inFormatBlock) {
      const topMatch = line.match(/^format:\s*(.*)$/);
      if (topMatch) {
        const inlineVal = topMatch[1].trim();
        if (inlineVal && !inlineVal.startsWith("#")) {
          const clean = inlineVal.replace(/^["']|["']$/g, "");
          if (/^[a-zA-Z0-9_-]+$/.test(clean)) return [clean];
        }
        inFormatBlock = true;
        baseIndent = indent;
      }
      continue;
    }

    if (indent <= baseIndent) {
      break;
    }

    // First nested indentation level under format:
    const keyMatch = line.match(/^\s+([a-zA-Z0-9_-]+):\s*(.*)$/);
    if (keyMatch) {
      const candidate = keyMatch[1];
      // Only treat keys at the shallowest child indent as format names
      if (formats.length === 0) {
        baseIndent = indent - 1;
      }
      if (indent === baseIndent + 1 && /^[a-zA-Z0-9_-]+$/.test(candidate)) {
        formats.push(candidate);
      }
    }
  }
  return formats;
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

function resolveWithinDir(baseDir, targetRel) {
  if (!baseDir) throw new Error("No active project folder");
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(resolvedBase, String(targetRel || ""));
  if (resolvedTarget !== resolvedBase && !resolvedTarget.startsWith(resolvedBase + path.sep)) {
    throw new Error("Path must stay inside the workspace folder");
  }
  return resolvedTarget;
}

const SKIP_DIRS = new Set([".git", ".quarto", "node_modules", "_freeze", "_output", "_site"]);

async function listWorkspaceQmdFiles(projectDir) {
  if (!projectDir) return [];
  const root = path.resolve(projectDir);
  const results = [];

  async function walk(currentDir, depth) {
    if (depth > 3) return;
    let entries;
    try {
      entries = await fs.readdir(currentDir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const fullPath = path.join(currentDir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name.startsWith(".") || SKIP_DIRS.has(entry.name) || entry.name.endsWith("_files")) {
          continue;
        }
        await walk(fullPath, depth + 1);
      } else if (entry.isFile() && entry.name.toLowerCase().endsWith(".qmd")) {
        let mtimeMs = 0;
        let size = 0;
        try {
          const st = await fs.stat(fullPath);
          mtimeMs = st.mtimeMs;
          size = st.size;
        } catch {}
        const relPath = path.relative(root, fullPath).split(path.sep).join("/");
        results.push({
          name: entry.name,
          relPath,
          path: fullPath,
          mtimeMs,
          size
        });
      }
    }
  }

  await walk(root, 0);
  results.sort((a, b) => {
    const aDepth = a.relPath.split("/").length;
    const bDepth = b.relPath.split("/").length;
    if (aDepth !== bDepth) return aDepth - bDepth;
    return a.relPath.localeCompare(b.relPath);
  });
  return results;
}

function formatPorcelainLabel(code) {
  if (code === "??") return "Untracked";
  if (code.includes("A")) return "Added";
  if (code.includes("D")) return "Deleted";
  if (code.includes("R")) return "Renamed";
  if (code.includes("M")) return "Modified";
  return code || "Changed";
}

async function buildSyntheticAddedDiff(fullPath, relFile) {
  try {
    const st = await fs.stat(fullPath);
    if (!st.isFile() || st.size > 250 * 1024) {
      return `--- /dev/null\n+++ b/${relFile}\n@@ -0,0 +1 @@\n+[New file: ${st.size} bytes]`;
    }
    const raw = await fs.readFile(fullPath, "utf8");
    if (raw.includes("\u0000")) {
      return `--- /dev/null\n+++ b/${relFile}\n@@ -0,0 +1 @@\n+[Binary file]`;
    }
    const lines = raw.replace(/\r\n/g, "\n").split("\n");
    if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
    if (lines.length === 0) {
      return `--- /dev/null\n+++ b/${relFile}\n@@ -0,0 +0,0 @@`;
    }
    const body = lines.map((l) => `+${l}`).join("\n");
    return `--- /dev/null\n+++ b/${relFile}\n@@ -0,0 +1,${lines.length} @@\n${body}`;
  } catch {
    return "";
  }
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

function gitErrorMessage(err) {
  const stderr = String(err?.stderr || "").trim();
  if (stderr) return stderr.split(/\r?\n/).filter(Boolean).slice(-3).join("\n");
  return String(err?.message || "Git command failed");
}

// Repo-relative (POSIX) path of the project folder, "" when the project is
// the repo root, null when the project somehow sits outside the repo.
function projectRelToRepo(repoRoot, projectDir) {
  if (!repoRoot || !projectDir) return "";
  const rel = path.relative(repoRoot, projectDir).split(path.sep).join("/");
  if (rel === ".." || rel.startsWith("../")) return null;
  return rel;
}

function isMilestoneMessage(message) {
  return /^(?:\[\d{4}-\d{2}-\d{2}[^\]]*\]\s*)?\[Milestone\]/.test(String(message || "").trim());
}

const GENERATED_SEGMENTS = new Set([".quarto", "_freeze", "_site", "_book", "_output", "node_modules"]);

// Generated Quarto/R output that must never enter the revision audit trail,
// regardless of the user's .gitignore. relProjectPath is project-relative.
function isGeneratedProjectPath(relProjectPath) {
  if (!relProjectPath) return false;
  const parts = relProjectPath.split("/").filter(Boolean);
  if (parts.some((p) => GENERATED_SEGMENTS.has(p) || p.endsWith("_files"))) return true;
  if (parts.length === 1 && /\.(?:html|pdf|docx)$/i.test(parts[0])) return true;
  return false;
}

function parsePorcelainStatus(stdout) {
  return String(stdout || "")
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => {
      const code = line.slice(0, 2);
      let rel = line.slice(3).trim();
      let origPath = null;
      if (rel.includes(" -> ")) {
        const [orig, next] = rel.split(" -> ");
        origPath = orig.trim().replace(/^"|"$/g, "");
        rel = (next || "").trim();
      }
      rel = rel.replace(/^"|"$/g, "");
      return { code: code.trim() || "M", label: formatPorcelainLabel(code), relPath: rel, origPath };
    });
}

// Working-tree changes scoped to the project folder, generated outputs
// filtered out. Shared by /git/diff and milestone staging so the reviewed
// file set is exactly the committed file set.
async function collectProjectChanges(repoRoot, projectRel) {
  const args = ["status", "--porcelain", "-uall"];
  if (projectRel) args.push("--", projectRel);
  const { stdout } = await runGit(repoRoot, args);
  const toProject = (repoRelPath) => {
    if (!repoRelPath || !projectRel) return repoRelPath;
    if (repoRelPath === projectRel) return "";
    return repoRelPath.startsWith(`${projectRel}/`) ? repoRelPath.slice(projectRel.length + 1) : repoRelPath;
  };
  return parsePorcelainStatus(stdout)
    .map((entry) => ({
      ...entry,
      projectRelPath: toProject(entry.relPath),
      origProjectRelPath: entry.origPath ? toProject(entry.origPath) : null
    }))
    .filter((entry) => !isGeneratedProjectPath(entry.projectRelPath));
}

function extractFrontmatterText(text) {
  const m = String(text || "").match(/^---\r?\n([\s\S]*?)\r?\n---/);
  return m ? m[1] : "";
}

function stripYamlScalar(raw) {
  let value = String(raw ?? "").trim();
  if (
    (value.startsWith('"') && value.includes('"', 1)) ||
    (value.startsWith("'") && value.includes("'", 1))
  ) {
    const quote = value[0];
    return value.slice(1, value.indexOf(quote, 1));
  }
  const hashIdx = value.indexOf(" #");
  if (hashIdx !== -1) value = value.slice(0, hashIdx).trim();
  return value.replace(/^["']|["']$/g, "");
}

// Frontmatter scalar/list values for the given keys at any nesting level
// (e.g. `format: { html: { css: [...] } }` written in block YAML). Handles
// plain scalars, inline arrays, and block lists.
function addFrontmatterScalarRefs(frontmatter, keys, addRef) {
  if (!frontmatter) return;
  const lines = frontmatter.split(/\r?\n/);
  const keyRe = new RegExp(`^(\\s*)(${keys.join("|")}):\\s*(.*)$`);
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(keyRe);
    if (!m) continue;
    const indent = m[1].length;
    const val = m[3].trim();
    if (val.startsWith("[")) {
      const quoted = [...val.matchAll(/"([^"]+)"|'([^']+)'/g)]
        .map((x) => x[1] || x[2])
        .filter(Boolean);
      if (quoted.length) quoted.forEach(addRef);
      else val.replace(/^\[|\]$/g, "").split(",").map((s) => stripYamlScalar(s)).filter(Boolean).forEach(addRef);
      continue;
    }
    if (val) {
      addRef(stripYamlScalar(val));
      continue;
    }
    for (let j = i + 1; j < lines.length; j++) {
      const line = lines[j];
      if (!line.trim() || line.trim().startsWith("#")) continue;
      const ind = line.match(/^\s*/)[0].length;
      if (ind <= indent) break;
      const item = line.trim().match(/^-\s+(.+)$/);
      if (!item) break;
      addRef(stripYamlScalar(item[1]));
    }
  }
}

function hasExecutableChunks(text) {
  return /```+\s*\{(?:r|python|julia)\b/i.test(String(text || ""));
}

// Local files the document references (bibliography, images/media, CSS/CSL/
// logo, included .qmd files, literal file paths read in code chunks, the
// slide theme stylesheet), resolved repo-relative so references like
// `../include/style.css` from a sub-project folder are included. Files read
// dynamically (paths built in code) remain undetectable.
function extractDocumentDependencyRefs(content, docDir, repoRoot) {
  const text = String(content || "");
  const refs = new Set();
  const addRef = (raw) => {
    if (!raw) return;
    let ref = String(raw).trim().replace(/^<|>$/g, "");
    ref = ref.split("#")[0].split("?")[0].trim();
    if (!ref || /^(?:[a-z][a-z0-9+.-]*:)?\/\//i.test(ref) || /^(?:data|mailto|tel):/i.test(ref) || ref.startsWith("/")) return;
    try { ref = decodeURIComponent(ref); } catch {}
    refs.add(ref);
  };
  for (const bib of extractBibliographyPaths(text)) addRef(bib);
  addFrontmatterScalarRefs(extractFrontmatterText(text), ["css", "csl", "logo"], addRef);
  for (const m of text.matchAll(/!\[[^\]]*\]\(\s*([^)\s]+)(?:\s+["'][^)]*)?\)/g)) addRef(m[1]);
  for (const m of text.matchAll(/<(?:img|source|video|audio|link|script|track)\b[^>]*?(?:src|href)\s*=\s*["']([^"']+)["']/gi)) addRef(m[1]);
  for (const m of text.matchAll(/\{\{<\s*include\s+([^\s>]+?)\s*>\}\}/g)) addRef(m[1]);
  for (const m of text.matchAll(/\b(?:read\.csv2?|read_csv|readRDS|readLines|read\.table|read\.delim|load|source|open)\s*\(\s*["']([^"']+)["']/g)) addRef(m[1]);
  if (text.includes("studio-theme.css")) addRef("studio-theme.css");
  const repoRootAbs = path.resolve(repoRoot);
  const resolved = [];
  for (const ref of refs) {
    const full = path.resolve(path.resolve(docDir), ref);
    const relRepo = path.relative(repoRootAbs, full).split(path.sep).join("/");
    if (!relRepo || relRepo === ".." || relRepo.startsWith("../") || path.isAbsolute(relRepo)) continue;
    resolved.push(relRepo);
  }
  return [...new Set(resolved)];
}

// Referenced files that currently have uncommitted changes, as
// repo-relative paths. Recomputed server-side at commit time.
async function collectChangedDependencyPaths({ qmdPath, docDir, repoRoot, changedRepoPaths }) {
  let content = "";
  try { content = await fs.readFile(qmdPath, "utf8"); } catch { return []; }
  const refs = extractDocumentDependencyRefs(content, docDir, repoRoot);
  const qmdRepoRel = path.relative(path.resolve(repoRoot), path.resolve(qmdPath)).split(path.sep).join("/");
  return refs.filter((ref) => ref !== qmdRepoRel && changedRepoPaths.has(ref));
}

function isPathInsideDir(parent, child) {
  const rel = path.relative(path.resolve(parent), path.resolve(child));
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

// Commit-scope guardrail: when the document lives in a subfolder of a
// larger repository and its rendered output goes outside that folder
// (e.g. slides/ -> docs/slides in a website repo), studio commits would
// silently commit only the source subfolder while the published output
// stays stale, and the paper-oriented .gitignore sync would write into
// the subfolder. Those actions are disabled in that case; single-document
// revision commits remain available.
async function gitCommitScopeGuard({ qmdPath, projectDir, repoRoot, projectRel }) {
  const nestedInRepo = Boolean(projectRel);
  let outputOutsideDocFolder = false;
  let outputRoot = null;
  if (qmdPath) {
    try {
      const target = await resolvePreviewTarget(qmdPath);
      outputRoot = target?.outputRoot || null;
      outputOutsideDocFolder = Boolean(outputRoot && !isPathInsideDir(projectDir, outputRoot));
    } catch {}
  }
  const guarded = nestedInRepo && outputOutsideDocFolder;
  return {
    nestedInRepo,
    outputOutsideDocFolder,
    outputRoot,
    guarded,
    milestoneDisabled: guarded,
    gitignoreSyncDisabled: guarded,
    scopeLabel: !repoRoot
      ? null
      : nestedInRepo
        ? `Commits are scoped to ${projectRel}/ — rendered output outside this folder is not included.`
        : `Commits cover the entire repository at ${repoRoot}.`
  };
}

// The path a file had at a given commit, following renames. Walks the
// follow-history newest-first and uses the first entry whose commit is an
// ancestor of (or equal to) the target — that entry's recorded name is the
// name the file carried at the target. Null if it did not exist then.
async function resolvePathAtCommit(repoRoot, hash, relFile) {
  try {
    const { stdout } = await runGit(repoRoot, ["log", "--follow", "--name-only", "--format=%H", "-n", "200", "--", relFile]);
    const entries = [];
    let currentHash = null;
    for (const line of stdout.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (/^[0-9a-f]{40}$/.test(trimmed)) { currentHash = trimmed; continue; }
      if (currentHash && trimmed) {
        entries.push({ hash: currentHash, pathAtCommit: trimmed });
        currentHash = null;
      }
    }
    for (const entry of entries) {
      try {
        await runGit(repoRoot, ["merge-base", "--is-ancestor", entry.hash, hash]);
        return entry.pathAtCommit;
      } catch { /* not an ancestor of the target; keep walking back */ }
    }
  } catch {}
  return null;
}


const execFileRenderAsync = promisify(execFile);
let renderInFlight = false;
let gitMutationInFlight = false;
let renderInFlightFor = null;
const lastRenderErrorByPath = new Map();

function previewUrlForDoc(qmdPath, relPath) {
  const segments = String(relPath || "")
    .split("/")
    .filter(Boolean)
    .map(encodeURIComponent)
    .join("/");
  const suffix =
    segments || encodeURIComponent(`${path.basename(qmdPath, path.extname(qmdPath))}.html`);
  return `/preview/doc/${encodeURIComponent(qmdPath)}/${suffix}`;
}

async function copyTree(srcDir, destDir) {
  await fs.mkdir(destDir, { recursive: true });
  const entries = await fs.readdir(srcDir, { withFileTypes: true });
  for (const entry of entries) {
    const src = path.join(srcDir, entry.name);
    const dest = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      await copyTree(src, dest);
    } else {
      try {
        await fs.copyFile(src, dest);
      } catch {}
    }
  }
}

// Some project types (website) ignore `output-dir` for single-file renders
// and write a standalone HTML beside the source instead. After a studio
// render, copy that fresh output (HTML + `<base>_files/`) into the computed
// output location so the preview — which loads from the configured
// output-dir — shows the render just produced. The mtime guard prevents a
// pre-existing sibling HTML from overwriting output Quarto actually wrote
// to the configured location during this render.
async function syncFreshRenderToPreviewTarget(qmdPath, freshSinceMs) {
  const target = await resolvePreviewTarget(qmdPath).catch(() => null);
  const siblingHtmlPath =
    target?.siblingHtmlPath || qmdPath.replace(/\.[^.]*$/, ".html");
  if (!target || path.resolve(target.htmlPath) === path.resolve(siblingHtmlPath)) {
    return target?.htmlPath || siblingHtmlPath;
  }
  try {
    const stat = await fs.stat(siblingHtmlPath);
    if (stat.mtimeMs < freshSinceMs) return target.htmlPath;
  } catch {
    return target.htmlPath;
  }
  try {
    await fs.mkdir(path.dirname(target.htmlPath), { recursive: true });
    await fs.copyFile(siblingHtmlPath, target.htmlPath);
    const base = path.basename(qmdPath, path.extname(qmdPath));
    await copyTree(
      path.join(target.docDir, `${base}_files`),
      path.join(path.dirname(target.htmlPath), `${base}_files`)
    ).catch(() => {});
  } catch {}
  return target.htmlPath;
}

async function getPreviewStatusInfo(qmdPath, projectDir) {
  if (!qmdPath || !projectDir) {
    return {
      hasDoc: false,
      htmlExists: false,
      previewUrl: null,
      htmlPath: null,
      projectRoot: null,
      outputDir: null,
      qmdMtimeMs: 0,
      htmlMtimeMs: 0,
      isOutdated: false,
      isRendering: renderInFlight,
      lastError: null
    };
  }

  const htmlName = `${path.basename(qmdPath, path.extname(qmdPath))}.html`;
  const target = await resolvePreviewTarget(qmdPath).catch(() => null);
  const htmlPath = target?.htmlPath || path.join(projectDir, htmlName);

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
    previewUrl: htmlExists
      ? previewUrlForDoc(qmdPath, target?.relToPreviewRoot || htmlName)
      : null,
    htmlPath,
    projectRoot: target?.projectRoot || null,
    outputDir: target?.outputRoot || null,
    qmdMtimeMs,
    htmlMtimeMs,
    isOutdated: !htmlExists || qmdMtimeMs > htmlMtimeMs,
    isRendering: renderInFlight && renderInFlightFor === qmdPath,
    lastError: lastRenderErrorByPath.get(qmdPath) || null
  };
}

export function createApiServer({
  getActiveDoc,
  switchDocument,
  closeDocument,
  getWorkspaceDir,
  registerOpenDoc,
  unregisterOpenDoc,
  renameOpenDoc,
  isOpenDoc,
  listOpenDocs,
  templatesDir,
  state,
  onShutdown
}) {
  // Resolve the document a request targets: an explicit registered tab path
  // when the client sends one, otherwise the legacy fallback active document.
  function docTargetFromPath(rawPath) {
    if (rawPath === undefined || rawPath === null || rawPath === "") {
      return getActiveDoc();
    }
    const resolved = path.resolve(String(rawPath));
    if (path.extname(resolved).toLowerCase() !== ".qmd") {
      return { error: "Document path must be a .qmd file" };
    }
    if (typeof isOpenDoc === "function" && !isOpenDoc(resolved)) {
      return { error: "Document is not open" };
    }
    return { qmdPath: resolved, projectDir: path.dirname(resolved) };
  }

  function workspaceRootFrom(value) {
    if (value) return path.resolve(String(value));
    if (typeof getWorkspaceDir === "function") return getWorkspaceDir();
    return getActiveDoc().projectDir;
  }

  function registerDoc(docPath) {
    if (typeof registerOpenDoc === "function") registerOpenDoc(docPath);
  }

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
        const target = docTargetFromPath(reqUrl.searchParams.get("path"));
        if (target.error) { sendJson(res, 400, { error: target.error }, origin); return; }
        const { qmdPath, projectDir } = target;
        if (!qmdPath) { sendJson(res, 200, { open: false, path: null, content: "", projectDir: projectDir || null, workspaceDir: workspaceRootFrom(null) || null }, origin); return; }
        // The fallback active document may have been renamed/repointed since
        // it was registered; serving it (re)registers it for tab requests.
        registerDoc(qmdPath);
        const content = await fs.readFile(qmdPath, "utf8");
        sendJson(res, 200, { path: qmdPath, content, projectDir: projectDir || null, workspaceDir: workspaceRootFrom(null) || null }, origin);
        return;
      }

      if (req.method === "POST" && reqUrl.pathname === "/save") {
        const body = await readJsonBody(req);
        const target = docTargetFromPath(body.path);
        if (target.error) { sendJson(res, 400, { error: target.error }, origin); return; }
        const { qmdPath } = target;
        if (typeof body.content !== "string") {
          sendJson(res, 400, { error: "Missing string 'content'" }, origin);
          return;
        }
        if (!qmdPath) {
          sendJson(res, 400, { error: "No active document open" }, origin);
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
        const target = docTargetFromPath(reqUrl.searchParams.get("path"));
        if (target.error) { sendJson(res, 400, { error: target.error }, origin); return; }
        const { qmdPath } = target;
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

      if (req.method === "GET" && reqUrl.pathname === "/rendered-figures") {
        const target = docTargetFromPath(reqUrl.searchParams.get("path"));
        if (target.error) { sendJson(res, 400, { error: target.error }, origin); return; }
        const { qmdPath } = target;
        if (!qmdPath) { sendJson(res, 200, { figures: {}, stamp: 0 }, origin); return; }
        const base = path.basename(qmdPath, path.extname(qmdPath));
        // Quarto/knitr names the figure dir after the render format
        // (`<base>_files/figure-html/`, `figure-revealjs/`, `figure-pdf/`, …),
        // so scan every `figure-*` dir — hardcoding `figure-html` left
        // revealjs (and other non-html) chunks with no editor preview.
        const filesRoot = `${base}_files`;
        const absFilesRoot = path.join(path.dirname(qmdPath), filesRoot);
        const grouped = new Map();
        let stamp = 0;
        let dirNames = [];
        try {
          dirNames = (await fs.readdir(absFilesRoot, { withFileTypes: true }))
            .filter((entry) => entry.isDirectory() && entry.name.startsWith("figure-"))
            .map((entry) => entry.name)
            .sort();
        } catch {
          dirNames = [];
        }
        for (const dirName of dirNames) {
          const relDir = `${filesRoot}/${dirName}`;
          const absDir = path.join(absFilesRoot, dirName);
          let names = [];
          try {
            names = await fs.readdir(absDir);
          } catch {
            continue;
          }
          for (const name of names) {
            const m = name.match(/^(.+)-(\d+)\.(png|svg|jpg|jpeg|gif|webp)$/i);
            if (!m) continue;
            let st;
            try {
              st = await fs.stat(path.join(absDir, name));
              if (!st.isFile()) continue;
            } catch {
              continue;
            }
            const mtime = Math.floor(st.mtimeMs);
            stamp = Math.max(stamp, mtime);
            const label = m[1];
            const idx = Number(m[2]);
            if (!grouped.has(label)) grouped.set(label, new Map());
            const byIdx = grouped.get(label);
            // Same label+index in several formats: keep the newest file.
            const prev = byIdx.get(idx);
            if (!prev || mtime > prev.mtime) {
              byIdx.set(idx, { rel: `${relDir}/${name}`, mtime });
            }
          }
        }
        const figures = {};
        for (const [label, byIdx] of grouped) {
          figures[label] = [...byIdx.entries()]
            .sort((a, b) => a[0] - b[0])
            .map(([, item]) => item.rel);
        }
        sendJson(res, 200, { figures, stamp }, origin);
        return;
      }

      if (req.method === "POST" && reqUrl.pathname === "/upload-image") {
        const body = await readJsonBody(req);
        const target = docTargetFromPath(body.path);
        if (target.error) { sendJson(res, 400, { error: target.error }, origin); return; }
        const { qmdPath, projectDir } = target;
        if (!body.dataBase64 || typeof body.dataBase64 !== "string") {
          sendJson(res, 400, { error: "Missing 'dataBase64'" }, origin);
          return;
        }
        if (!qmdPath || !projectDir) {
          sendJson(res, 400, { error: "No active document open" }, origin);
          return;
        }
        const safeName = sanitizeFilename(body.filename);
        const assetsDir = path.resolve(projectDir, "assets");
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
        const body = await readJsonBody(req);
        const target = docTargetFromPath(body.path);
        if (target.error) { sendJson(res, 400, { error: target.error }, origin); return; }
        const { qmdPath, projectDir } = target;
        if (!qmdPath || !projectDir) {
          sendJson(res, 400, { error: "No active document open" }, origin);
          return;
        }
        const keys = Array.isArray(body.citekeys) ? body.citekeys : body.citekey ? [body.citekey] : [];
        const result = await syncCitekeysToBib(keys, { qmdPath, projectDir });
        sendJson(res, 200, result, origin);
        return;
      }

      if (req.method === "GET" && reqUrl.pathname === "/zotero/cayw") {
        const target = docTargetFromPath(reqUrl.searchParams.get("path"));
        if (target.error) { sendJson(res, 400, { error: target.error }, origin); return; }
        const { qmdPath, projectDir } = target;
        if (!qmdPath || !projectDir) {
          sendJson(res, 400, { error: "No active document open" }, origin);
          return;
        }
        const result = await triggerZoteroCayw({ qmdPath, projectDir });
        sendJson(res, 200, result, origin);
        return;
      }

      if (req.method === "GET" && reqUrl.pathname === "/templates") {
        let templates = [];
        const templateItems = [];
        try {
          const files = await fs.readdir(templatesDir);
          templates = files.filter((f) => f.endsWith(".qmd")).sort();
          for (const file of templates) {
            const slug = file.replace(/\.qmd$/, "");
            let title = slug
              .split(/[-_]+/)
              .filter(Boolean)
              .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
              .join(" ");
            let description = "";
            let format = "";
            try {
              const raw = await fs.readFile(path.join(templatesDir, file), "utf8");
              const fmMatch = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/);
              if (fmMatch) {
                const fm = fmMatch[1];
                const titleM = fm.match(/^title:\s*["']?(.+?)["']?\s*$/m);
                const descM = fm.match(/^(?:description|subtitle):\s*["']?(.+?)["']?\s*$/m);
                const fmtInlineM = fm.match(/^format:\s*([a-zA-Z0-9_-]+)\s*$/m);
                const fmtBlockM = fm.match(/^format:\s*\r?\n\s+([a-zA-Z0-9_-]+):/m);
                if (titleM && titleM[1] && !titleM[1].includes("Full Title of the Manuscript")) {
                  title = titleM[1].trim();
                }
                if (descM && descM[1]) description = descM[1].trim();
                if (fmtInlineM) format = fmtInlineM[1].trim();
                else if (fmtBlockM) format = fmtBlockM[1].trim();
              }
            } catch {}
            templateItems.push({ file, slug, title, description, format });
          }
        } catch {}
        sendJson(res, 200, { templates, templateItems }, origin);
        return;
      }

      if (req.method === "POST" && reqUrl.pathname === "/documents/activate") {
        const body = await readJsonBody(req).catch(() => ({}));
        // Self-healing registration: the client only activates its own tabs,
        // so an existing .qmd path may (re)register here.
        if (body.path && path.extname(String(body.path)).toLowerCase() === ".qmd") {
          const resolvedActivate = path.resolve(String(body.path));
          const activateStat = await fs.stat(resolvedActivate).catch(() => null);
          if (activateStat && activateStat.isFile()) registerDoc(resolvedActivate);
        }
        const target = docTargetFromPath(body.path);
        if (target.error) { sendJson(res, 400, { error: target.error }, origin); return; }
        if (!target.qmdPath) { sendJson(res, 400, { error: "No document open" }, origin); return; }
        const doc = await switchDocument(target.qmdPath, {
          workspaceDir: body.workspaceDir || undefined,
          setWorkspace: body.workspaceDir ? undefined : false
        });
        sendJson(res, 200, { ok: true, path: doc.qmdPath, projectDir: doc.projectDir, workspaceDir: doc.workspaceDir }, origin);
        return;
      }

      if (req.method === "POST" && reqUrl.pathname === "/file/open") {
        const body = await readJsonBody(req).catch(() => ({}));
        const projectDir = workspaceRootFrom(body.workspaceDir);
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
        registerDoc(selected);
        const content = await fs.readFile(selected, "utf8");
        sendJson(res, 200, { ok: true, cancelled: false, path: selected, content, projectDir: path.dirname(selected) }, origin);
        return;
      }

      if (req.method === "POST" && reqUrl.pathname === "/file/new-blank") {
        const blankBody = await readJsonBody(req).catch(() => ({}));
        const projectDir = workspaceRootFrom(blankBody.workspaceDir);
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
        registerDoc(target);
        sendJson(res, 200, { ok: true, cancelled: false, path: target, content: starter, projectDir: path.dirname(target) }, origin);
        return;
      }

      if (req.method === "POST" && reqUrl.pathname === "/file/new-template") {
        const body = await readJsonBody(req);
        const projectDir = workspaceRootFrom(body.workspaceDir);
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
        if (tplContent.includes("studio-theme.css")) {
          const destCss = path.join(path.dirname(target), "studio-theme.css");
          const srcCss = path.join(templatesDir, "studio-theme.css");
          const hasCss = await fs.access(destCss).then(() => true).catch(() => false);
          if (!hasCss) {
            await fs.copyFile(srcCss, destCss).catch(() => {});
          }
        }
        if (tplContent.includes("assets/placeholder-image.svg")) {
          const destImg = path.join(path.dirname(target), "assets", "placeholder-image.svg");
          const srcImg = path.join(templatesDir, "placeholder-image.svg");
          const hasImg = await fs.access(destImg).then(() => true).catch(() => false);
          if (!hasImg) {
            await fs.mkdir(path.dirname(destImg), { recursive: true });
            await fs.copyFile(srcImg, destImg).catch(() => {});
          }
        }
        registerDoc(target);
        sendJson(res, 200, { ok: true, cancelled: false, path: target, content: tplContent, projectDir: path.dirname(target) }, origin);
        return;
      }

      if (req.method === "GET" && reqUrl.pathname === "/files") {
        const { qmdPath } = getActiveDoc();
        const projectDir = workspaceRootFrom(reqUrl.searchParams.get("workspaceDir"));
        if (!projectDir) {
          sendJson(res, 200, { hasProject: false, projectDir: null, activePath: null, openPaths: typeof listOpenDocs === "function" ? listOpenDocs() : [], files: [] }, origin);
          return;
        }
        const files = await listWorkspaceQmdFiles(projectDir);
        sendJson(res, 200, {
          hasProject: true,
          projectDir,
          activePath: qmdPath || null,
          openPaths: typeof listOpenDocs === "function" ? listOpenDocs() : [],
          files
        }, origin);
        return;
      }

      if (req.method === "POST" && reqUrl.pathname === "/file/open-path") {
        const body = await readJsonBody(req);
        const projectDir = workspaceRootFrom(body.workspaceDir);
        if (!projectDir) {
          sendJson(res, 400, { error: "No active workspace folder" }, origin);
          return;
        }
        const target = resolveWithinDir(projectDir, body.relPath);
        const st = await fs.stat(target).catch(() => null);
        if (!st || !st.isFile()) {
          sendJson(res, 404, { error: "File not found" }, origin);
          return;
        }
        registerDoc(target);
        const content = await fs.readFile(target, "utf8");
        sendJson(res, 200, { ok: true, path: target, content, projectDir: path.dirname(target), workspaceDir: projectDir }, origin);
        return;
      }

      if (req.method === "POST" && reqUrl.pathname === "/file/create-in-workspace") {
        const body = await readJsonBody(req);
        const baseDir = workspaceRootFrom(body.workspaceDir) || path.join(os.homedir(), "Documents");
        let rawName = String(body.filename || "").trim();
        if (!rawName) {
          sendJson(res, 400, { error: "Filename is required" }, origin);
          return;
        }
        if (!rawName.toLowerCase().endsWith(".qmd")) rawName += ".qmd";
        const target = resolveWithinDir(baseDir, rawName);
        const exists = await fs.access(target).then(() => true).catch(() => false);
        if (exists && !body.overwrite) {
          sendJson(res, 200, { ok: true, exists: true, name: path.basename(target), path: target }, origin);
          return;
        }
        await fs.mkdir(path.dirname(target), { recursive: true });
        const title = path.basename(target, ".qmd").replace(/[-_]+/g, " ");
        const starter = `---\ntitle: "${title}"\nformat:\n  html:\n    theme: cosmo\n    html-math-method: katex\n---\n\n`;
        await fs.writeFile(target, starter, "utf8");
        registerDoc(target);
        sendJson(res, 200, { ok: true, exists: false, path: target, content: starter, projectDir: path.dirname(target), workspaceDir: baseDir }, origin);
        return;
      }

      if (req.method === "POST" && reqUrl.pathname === "/file/save-as") {
        const body = await readJsonBody(req);
        const baseDir = workspaceRootFrom(body.workspaceDir) || path.join(os.homedir(), "Documents");
        if (typeof body.content !== "string") {
          sendJson(res, 400, { error: "Missing string 'content'" }, origin);
          return;
        }
        let rawName = String(body.filename || "").trim();
        if (!rawName) {
          sendJson(res, 400, { error: "Destination filename is required" }, origin);
          return;
        }
        if (!rawName.toLowerCase().endsWith(".qmd")) rawName += ".qmd";
        const target = resolveWithinDir(baseDir, rawName);
        const exists = await fs.access(target).then(() => true).catch(() => false);
        if (exists && !body.overwrite) {
          sendJson(res, 200, { ok: true, exists: true, name: path.basename(target), path: target }, origin);
          return;
        }
        await fs.mkdir(path.dirname(target), { recursive: true });
        state.clearReloadSuppression();
        await fs.writeFile(target, body.content, "utf8");
        // Save-As repoints the originating tab: move its registration (if any).
        if (body.path && typeof renameOpenDoc === "function") {
          try { renameOpenDoc(body.path, target); } catch { registerDoc(target); }
        } else {
          registerDoc(target);
        }
        sendJson(res, 200, { ok: true, exists: false, path: target, content: body.content, projectDir: path.dirname(target), workspaceDir: baseDir }, origin);
        return;
      }

      if (req.method === "POST" && reqUrl.pathname === "/file/rename") {
        const { qmdPath } = getActiveDoc();
        const body = await readJsonBody(req);
        const projectDir = workspaceRootFrom(body.workspaceDir);
        if (!projectDir) {
          sendJson(res, 400, { error: "No active workspace folder" }, origin);
          return;
        }
        const oldTarget = resolveWithinDir(projectDir, body.oldRelPath);
        let newRaw = String(body.newName || "").trim();
        if (!newRaw) {
          sendJson(res, 400, { error: "New filename is required" }, origin);
          return;
        }
        if (!newRaw.toLowerCase().endsWith(".qmd")) newRaw += ".qmd";
        const newTarget = resolveWithinDir(path.dirname(oldTarget), path.basename(newRaw));
        resolveWithinDir(projectDir, path.relative(projectDir, newTarget));

        const wasOpen = typeof isOpenDoc === "function" ? isOpenDoc(oldTarget) : Boolean(qmdPath && path.resolve(qmdPath) === oldTarget);
        if (oldTarget === newTarget) {
          sendJson(res, 200, { ok: true, oldPath: oldTarget, newPath: newTarget, wasOpen, wasActive: wasOpen }, origin);
          return;
        }
        const destExists = await fs.access(newTarget).then(() => true).catch(() => false);
        if (destExists) {
          sendJson(res, 409, { error: `A file named "${path.basename(newTarget)}" already exists` }, origin);
          return;
        }
        await fs.rename(oldTarget, newTarget);
        if (wasOpen && typeof renameOpenDoc === "function") renameOpenDoc(oldTarget, newTarget);
        const wasActive = Boolean(qmdPath && path.resolve(qmdPath) === oldTarget);
        sendJson(res, 200, { ok: true, oldPath: oldTarget, newPath: newTarget, wasOpen, wasActive }, origin);
        return;
      }

      if (req.method === "POST" && reqUrl.pathname === "/file/delete") {
        const body = await readJsonBody(req);
        const projectDir = workspaceRootFrom(body.workspaceDir);
        if (!projectDir) {
          sendJson(res, 400, { error: "No active workspace folder" }, origin);
          return;
        }
        const target = resolveWithinDir(projectDir, body.relPath);
        const isOpen = typeof isOpenDoc === "function" ? isOpenDoc(target) : false;
        if (isOpen) {
          sendJson(res, 400, { error: "Close the document tab before deleting it" }, origin);
          return;
        }
        await fs.unlink(target);
        sendJson(res, 200, { ok: true, deletedPath: target }, origin);
        return;
      }

      if (req.method === "POST" && reqUrl.pathname === "/file/close") {
        const { qmdPath } = getActiveDoc();
        const workspaceBefore = workspaceRootFrom(null);
        const body = await readJsonBody(req).catch(() => ({}));
        const closeFolder = Boolean(body.closeFolder);
        const closePath = body.path ? path.resolve(String(body.path)) : null;
        if (renderInFlight && (!closePath || renderInFlightFor === closePath)) {
          sendJson(res, 409, { error: `A render is already in progress for ${renderInFlightFor ? path.basename(renderInFlightFor) : "another document"}` }, origin);
          return;
        }
        if (typeof closeDocument !== "function") {
          sendJson(res, 500, { error: "Close document is not available" }, origin);
          return;
        }
        const doc = await closeDocument({ closeFolder, closePath });
        sendJson(res, 200, {
          ok: true,
          open: false,
          hasProject: Boolean(doc.workspaceDir || doc.projectDir),
          projectDir: doc.workspaceDir || doc.projectDir || null,
          workspaceDir: doc.workspaceDir || null,
          closedPath: closePath || qmdPath || null,
          closedFolder: closeFolder ? workspaceBefore || null : null
        }, origin);
        return;
      }

  const DEFAULT_QUARTO_GITIGNORE = [
    "/.quarto/",
    "/_freeze/",
    "/_site/",
    "/_book/",
    "/*_files/",
    "/*.html",
    "/*.pdf",
    "/*.docx",
    ".Rhistory",
    ".RData",
    ".Rproj.user/",
    ".DS_Store",
    "Thumbs.db"
  ];

  // Normalise a rule for coverage comparison only: a leading "/" anchors a
  // pattern to the project folder, so stripping it makes e.g. ".quarto/" and
  // "*.html" count as covering the verbatim defaults "/.quarto/" and
  // "/*.html". Written rules always use DEFAULT_QUARTO_GITIGNORE verbatim.
  function normalizeGitignoreRule(rule) {
    return String(rule || "").trim().replace(/^\//, "");
  }

  // Read-only check used by /git/status: which default rules are not yet
  // covered (exactly or by an anchored-equivalent variant) in the project's
  // own .gitignore. Rules are written to the project's own .gitignore:
  // patterns are relative to that folder, so they apply correctly even when
  // the project is a subdirectory of a larger repository.
  async function readGitignoreState(projectDir) {
    const gitignorePath = path.join(projectDir, ".gitignore");
    let existing = "";
    try {
      existing = await fs.readFile(gitignorePath, "utf8");
    } catch {}
    const existingLines = existing.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    const covered = new Set(existingLines.map(normalizeGitignoreRule));
    const missing = DEFAULT_QUARTO_GITIGNORE.filter((rule) => !covered.has(normalizeGitignoreRule(rule)));
    return { gitignorePath, existing, existingLines, missing };
  }

      if (req.method === "GET" && reqUrl.pathname === "/git/status") {
    const target = docTargetFromPath(reqUrl.searchParams.get("path"));
    if (target.error) { sendJson(res, 400, { error: target.error }, origin); return; }
    const { qmdPath, projectDir } = target;
    if (!projectDir) {
      sendJson(res, 200, { hasDoc: false, isRepo: false, repoRoot: null, filePath: null, hasIdentity: false, projectRel: null, gitignoreMissingCount: 0, nestedInRepo: false, outputOutsideDocFolder: false, guarded: false, milestoneDisabled: false, gitignoreSyncDisabled: false, scopeLabel: null }, origin);
      return;
    }
    const repoRoot = await getGitRepoRoot(projectDir);
    let hasIdentity = false;
    if (repoRoot) {
      try {
        await runGit(repoRoot, ["config", "user.email"]);
        hasIdentity = true;
      } catch {
        try {
          await runGit(repoRoot, ["config", "user.name"]);
          hasIdentity = true;
        } catch {}
      }
    }
    let gitignoreMissingCount = 0;
    if (repoRoot) {
      gitignoreMissingCount = (await readGitignoreState(projectDir)).missing.length;
    }
    const statusProjectRel = repoRoot ? projectRelToRepo(repoRoot, projectDir) : null;
    const scopeGuard = repoRoot
      ? await gitCommitScopeGuard({ qmdPath, projectDir, repoRoot, projectRel: statusProjectRel })
      : null;
    sendJson(res, 200, {
      hasDoc: Boolean(qmdPath),
      isRepo: Boolean(repoRoot),
      repoRoot,
      filePath: qmdPath || null,
      hasIdentity,
      projectRel: statusProjectRel,
      gitignoreMissingCount,
      nestedInRepo: scopeGuard?.nestedInRepo || false,
      outputOutsideDocFolder: scopeGuard?.outputOutsideDocFolder || false,
      guarded: scopeGuard?.guarded || false,
      milestoneDisabled: scopeGuard?.milestoneDisabled || false,
      gitignoreSyncDisabled: scopeGuard?.gitignoreSyncDisabled || false,
      scopeLabel: scopeGuard?.scopeLabel || null
    }, origin);
    return;
  }

  async function syncQuartoGitignore(projectDir) {
    const { gitignorePath, existing, existingLines, missing } = await readGitignoreState(projectDir);
    if (missing.length > 0) {
      const prefix = existing && !existing.endsWith("\n") ? "\n" : "";
      const hasHeader = existingLines.includes("# Quarto Paper Studio defaults");
      const header = hasHeader ? "" : existing ? "\n# Quarto Paper Studio defaults\n" : "# Quarto Paper Studio defaults\n";
      await fs.writeFile(gitignorePath, `${existing}${prefix}${header}${missing.join("\n")}\n`, "utf8");
    }
    return { gitignorePath, addedCount: missing.length };
  }

  if (req.method === "POST" && reqUrl.pathname === "/git/init") {
    if (gitMutationInFlight) { sendJson(res, 409, { error: "A Git operation is already in progress" }, origin); return; }
    gitMutationInFlight = true;
    try {
    const initBody = await readJsonBody(req).catch(() => ({}));
    const initTarget = docTargetFromPath(initBody.path);
    if (initTarget.error) { sendJson(res, 400, { error: initTarget.error }, origin); return; }
    const { projectDir } = initTarget.projectDir ? initTarget : { projectDir: workspaceRootFrom(initBody.workspaceDir) };
    if (!projectDir) {
      sendJson(res, 400, { error: "No active document folder" }, origin);
      return;
    }
    const existingRoot = await getGitRepoRoot(projectDir);
    if (existingRoot) {
      const initGuard = await gitCommitScopeGuard({
        qmdPath: initTarget.qmdPath || null,
        projectDir,
        repoRoot: existingRoot,
        projectRel: projectRelToRepo(existingRoot, projectDir)
      });
      if (!initGuard.gitignoreSyncDisabled) {
        await syncQuartoGitignore(projectDir);
      }
      sendJson(res, 200, { ok: true, alreadyRepo: true, repoRoot: existingRoot }, origin);
      return;
    }
    await runGit(projectDir, ["init"]);
    await syncQuartoGitignore(projectDir);
    const repoRoot = await getGitRepoRoot(projectDir);
    sendJson(res, 200, { ok: true, alreadyRepo: false, repoRoot }, origin);
    return;
    } catch (err) {
      sendJson(res, 400, { error: gitErrorMessage(err) }, origin);
      return;
    } finally {
      gitMutationInFlight = false;
    }
  }

  if (req.method === "POST" && reqUrl.pathname === "/git/gitignore") {
    const giBody = await readJsonBody(req).catch(() => ({}));
    const giTarget = docTargetFromPath(giBody.path);
    if (giTarget.error) { sendJson(res, 400, { error: giTarget.error }, origin); return; }
    const { projectDir } = giTarget.projectDir ? giTarget : { projectDir: workspaceRootFrom(giBody.workspaceDir) };
    if (!projectDir) {
      sendJson(res, 400, { error: "No active document folder" }, origin);
      return;
    }
    const repoRoot = await getGitRepoRoot(projectDir);
    if (!repoRoot) {
      sendJson(res, 400, { error: "Folder is not a Git repository yet" }, origin);
      return;
    }
    const giGuard = await gitCommitScopeGuard({
      qmdPath: giTarget.qmdPath || null,
      projectDir,
      repoRoot,
      projectRel: projectRelToRepo(repoRoot, projectDir)
    });
    if (giGuard.gitignoreSyncDisabled) {
      sendJson(res, 400, { error: `Quarto Paper Studio defaults are not written into a subfolder of a larger repository. ${giGuard.scopeLabel || ""} Manage .gitignore with RStudio or Git itself.` }, origin);
      return;
    }
    const result = await syncQuartoGitignore(projectDir);
    sendJson(res, 200, { ok: true, ...result }, origin);
    return;
  }

  if (req.method === "POST" && reqUrl.pathname === "/git/dependencies") {
    const body = await readJsonBody(req).catch(() => ({}));
    const target = docTargetFromPath(body.path);
    if (target.error) { sendJson(res, 400, { error: target.error }, origin); return; }
    const { qmdPath, projectDir } = target;
    if (!qmdPath || !projectDir) {
      sendJson(res, 200, { isRepo: false, dependencies: [], missing: [] }, origin);
      return;
    }
    const repoRoot = await getGitRepoRoot(projectDir);
    if (!repoRoot) {
      sendJson(res, 200, { isRepo: false, dependencies: [], missing: [] }, origin);
      return;
    }
    const projectRel = projectRelToRepo(repoRoot, projectDir);
    if (projectRel === null) {
      sendJson(res, 400, { error: "Document folder is outside the Git repository" }, origin);
      return;
    }
    let content = typeof body.content === "string" ? body.content : "";
    if (!content) {
      try { content = await fs.readFile(qmdPath, "utf8"); } catch {}
    }
    const refs = extractDocumentDependencyRefs(content, projectDir, repoRoot);
    const qmdRepoRel = path.relative(repoRoot, qmdPath).split(path.sep).join("/");
    // Dependencies can live outside the document folder (e.g. ../include/),
    // so match against repo-wide changes by repo-relative path.
    const repoChanges = await collectProjectChanges(repoRoot, "");
    const changedByRelPath = new Map(repoChanges.map((e) => [e.relPath, e]));
    const scopeGuard = await gitCommitScopeGuard({ qmdPath, projectDir, repoRoot, projectRel });
    const dependencies = [];
    const missing = [];
    for (const repoRel of refs) {
      if (repoRel === qmdRepoRel) continue;
      const fullPath = path.join(repoRoot, ...repoRel.split("/"));
      const displayRel = path.relative(projectDir, fullPath).split(path.sep).join("/");
      let exists = true;
      try { await fs.access(fullPath); } catch { exists = false; }
      if (!exists) {
        missing.push({ projectRelPath: displayRel, relPath: repoRel });
        continue;
      }
      const entry = changedByRelPath.get(repoRel);
      if (entry) dependencies.push({ relPath: repoRel, projectRelPath: displayRel, code: entry.code, label: entry.label });
    }
    sendJson(res, 200, {
      isRepo: true,
      repoRoot,
      projectRel,
      dependencies,
      missing,
      undetectableDependenciesPossible: hasExecutableChunks(content),
      guarded: scopeGuard.guarded,
      milestoneDisabled: scopeGuard.milestoneDisabled
    }, origin);
    return;
  }

  if (req.method === "POST" && reqUrl.pathname === "/git/commit") {
    if (gitMutationInFlight) { sendJson(res, 409, { error: "A Git operation is already in progress" }, origin); return; }
    gitMutationInFlight = true;
    try {
      const body = await readJsonBody(req);
      const target = docTargetFromPath(body.path);
      if (target.error) { sendJson(res, 400, { error: target.error }, origin); return; }
      const { qmdPath, projectDir } = target;
      if (!qmdPath || !projectDir) {
        sendJson(res, 400, { error: "No active document open" }, origin);
        return;
      }
      const repoRoot = await getGitRepoRoot(projectDir);
      if (!repoRoot) {
        sendJson(res, 400, { error: "Folder is not a Git repository yet" }, origin);
        return;
      }
      const projectRel = projectRelToRepo(repoRoot, projectDir);
      if (projectRel === null) {
        sendJson(res, 400, { error: "Document folder is outside the Git repository" }, origin);
        return;
      }
      const scope = body.scope === "project" ? "project" : "file";
      const scopeGuard = await gitCommitScopeGuard({ qmdPath, projectDir, repoRoot, projectRel });
      if (scope === "project" && scopeGuard.milestoneDisabled) {
        sendJson(res, 400, { ok: false, error: `Project-folder commits are disabled here. ${scopeGuard.scopeLabel || ""} Use RStudio or Git itself, and commit this document individually above if needed.` }, origin);
        return;
      }
      const rawNote = String(body.message || "").trim();
      const formattedNote = scope === "project"
        ? (rawNote ? `[Milestone] ${rawNote}` : "[Milestone] Project snapshot")
        : rawNote;
      const message = formatTimestampedMessage(formattedNote);
      const changes = await collectProjectChanges(repoRoot, projectRel);
      const stagePathsFor = (entries) => [...new Set(entries.flatMap((e) => (e.origPath ? [e.origPath, e.relPath] : [e.relPath])))];

      if (scope === "project") {
        if (!changes.length) {
          sendJson(res, 200, { ok: true, noChanges: true, scope, message }, origin);
          return;
        }
        const stagePaths = stagePathsFor(changes);
        await runGit(repoRoot, ["add", "-A", "--", ...stagePaths]);
        // Commit only the reviewed, generated-filtered file list. A subtree
        // pathspec (or a bare commit at the repo root) would also sweep in
        // tracked generated files and anything pre-staged elsewhere.
        await runGit(repoRoot, ["commit", "-m", message, "--only", "--", ...stagePaths]);
        const { stdout: revOut } = await runGit(repoRoot, ["rev-parse", "--short", "HEAD"]);
        sendJson(res, 200, {
          ok: true, noChanges: false, scope, commit: revOut.trim(), message,
          files: changes.map((e) => e.relPath), fileCount: changes.length
        }, origin);
        return;
      }

      const relFile = path.relative(repoRoot, qmdPath).split(path.sep).join("/");
      // Dependency inclusion is recomputed here from the saved document;
      // a client-supplied file list is never trusted.
      let includedDependencies = [];
      let repoChanges = changes;
      if (body.includeDependencies === true) {
        repoChanges = await collectProjectChanges(repoRoot, "");
        includedDependencies = await collectChangedDependencyPaths({
          qmdPath,
          docDir: projectDir,
          repoRoot,
          changedRepoPaths: new Set(repoChanges.map((e) => e.relPath))
        });
      }
      const commitPaths = [...new Set([relFile, ...includedDependencies])];
      const relevant = repoChanges.filter((e) => commitPaths.includes(e.relPath));
      if (!relevant.length) {
        sendJson(res, 200, { ok: true, noChanges: true, scope, message, includedDependencies: [] }, origin);
        return;
      }
      await runGit(repoRoot, ["add", "-A", "--", ...stagePathsFor(relevant)]);
      await runGit(repoRoot, ["commit", "-m", message, "--only", "--", ...commitPaths]);
      const { stdout: revOut } = await runGit(repoRoot, ["rev-parse", "--short", "HEAD"]);
      sendJson(res, 200, {
        ok: true, noChanges: false, scope, commit: revOut.trim(), message,
        includedDependencies: includedDependencies.filter((d) => relevant.some((e) => e.relPath === d)),
        files: relevant.map((e) => e.relPath), fileCount: relevant.length
      }, origin);
      return;
    } catch (err) {
      sendJson(res, 400, { error: gitErrorMessage(err) }, origin);
      return;
    } finally {
      gitMutationInFlight = false;
    }
  }

  if (req.method === "GET" && reqUrl.pathname === "/git/diff") {
    const target = docTargetFromPath(reqUrl.searchParams.get("path"));
    if (target.error) { sendJson(res, 400, { error: target.error }, origin); return; }
    const { qmdPath, projectDir } = target;
    if (!qmdPath || !projectDir) {
      sendJson(res, 200, { isRepo: false, changedFiles: [], diffText: "" }, origin);
      return;
    }
    const repoRoot = await getGitRepoRoot(projectDir);
    if (!repoRoot) {
      sendJson(res, 200, { isRepo: false, changedFiles: [], diffText: "" }, origin);
      return;
    }
    const projectRel = projectRelToRepo(repoRoot, projectDir);
    if (projectRel === null) {
      sendJson(res, 400, { error: "Document folder is outside the Git repository" }, origin);
      return;
    }

    const activeRelFile = path.relative(repoRoot, qmdPath).split(path.sep).join("/");
    const requestedFile = reqUrl.searchParams.get("file");
    let targetRelFile = activeRelFile;
    if (requestedFile) {
      const resolvedReq = resolveWithinDir(repoRoot, requestedFile);
      targetRelFile = path.relative(repoRoot, resolvedReq).split(path.sep).join("/");
    }
    if (projectRel && targetRelFile !== projectRel && !targetRelFile.startsWith(`${projectRel}/`)) {
      sendJson(res, 400, { error: "File is outside the project folder" }, origin);
      return;
    }

    const allChanges = await collectProjectChanges(repoRoot, projectRel);
    const changedFiles = allChanges.map((f) => ({ ...f, isCurrent: f.relPath === activeRelFile }));

    changedFiles.sort((a, b) => (a.isCurrent === b.isCurrent ? a.relPath.localeCompare(b.relPath) : a.isCurrent ? -1 : 1));

    let hasHead = false;
    try {
      await runGit(repoRoot, ["rev-parse", "--verify", "HEAD"]);
      hasHead = true;
    } catch {}

    let diffText = "";
    const targetEntry = changedFiles.find((f) => f.relPath === targetRelFile);
    const isUntracked = Boolean(targetEntry && targetEntry.code === "??");

    if (hasHead && !isUntracked) {
      try {
        const { stdout } = await runGit(repoRoot, ["diff", "HEAD", "--", targetRelFile]);
        diffText = stdout;
      } catch {}
    } else if (!hasHead && !isUntracked) {
      try {
        const { stdout } = await runGit(repoRoot, ["diff", "--cached", "--", targetRelFile]);
        diffText = stdout;
      } catch {}
    }

    if (!diffText.trim() && (isUntracked || (!hasHead && targetEntry))) {
      const fullTarget = resolveWithinDir(repoRoot, targetRelFile);
      diffText = await buildSyntheticAddedDiff(fullTarget, targetRelFile);
    }

    sendJson(res, 200, {
      isRepo: true,
      repoRoot,
      activeRelFile,
      targetRelFile,
      changedFiles,
      diffText,
      isUntracked
    }, origin);
    return;
  }

  if (req.method === "GET" && reqUrl.pathname === "/git/history") {
    const target = docTargetFromPath(reqUrl.searchParams.get("path"));
    if (target.error) { sendJson(res, 400, { error: target.error }, origin); return; }
    const { qmdPath, projectDir } = target;
    if (!qmdPath || !projectDir) {
      sendJson(res, 200, { isRepo: false, commits: [] }, origin);
      return;
    }
    const repoRoot = await getGitRepoRoot(projectDir);
    if (!repoRoot) {
      sendJson(res, 200, { isRepo: false, commits: [] }, origin);
      return;
    }
    const projectRel = projectRelToRepo(repoRoot, projectDir);
    if (projectRel === null) {
      sendJson(res, 400, { error: "Document folder is outside the Git repository" }, origin);
      return;
    }
    const scope = reqUrl.searchParams.get("scope") === "project" ? "project" : "file";
    const relFile = path.relative(repoRoot, qmdPath);
    const sep = "||";
    const recSep = "---QPS-COMMIT---";
    const logArgs = scope === "project"
      ? (projectRel
          ? ["log", "-n", "50", `--format=${recSep}%h${sep}%ad${sep}%s`, "--date=iso", "--", projectRel]
          : ["log", "-n", "50", `--format=${recSep}%h${sep}%ad${sep}%s`, "--date=iso"])
      : ["log", "--follow", "-n", "50", `--format=${recSep}%h${sep}%ad${sep}%s`, "--date=iso", "--", relFile];
    let stdout = "";
    try {
      const resLog = await runGit(repoRoot, logArgs);
      stdout = resLog.stdout;
    } catch {
      stdout = "";
    }
    const commits = stdout
      .split(recSep)
      .map((chunk) => chunk.trim())
      .filter(Boolean)
      .map((chunk) => {
        const [hash = "", date = "", ...msgParts] = chunk.split(sep);
        const message = msgParts.join(sep).trim();
        return {
          hash: hash.trim(),
          date: date.trim(),
          message,
          isMilestone: isMilestoneMessage(message)
        };
      });
    sendJson(res, 200, { isRepo: true, repoRoot, scope, commits }, origin);
    return;
  }

  if (req.method === "POST" && reqUrl.pathname === "/git/restore") {
    const body = await readJsonBody(req);
    const target = docTargetFromPath(body.path);
    if (target.error) { sendJson(res, 400, { error: target.error }, origin); return; }
    const { qmdPath, projectDir } = target;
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
    const pathAtCommit = (await resolvePathAtCommit(repoRoot, hash, relFile)) || relFile;
    let content;
    try {
      ({ stdout: content } = await runGit(repoRoot, ["show", `${hash}:${pathAtCommit}`]));
    } catch {
      sendJson(res, 400, { error: `This document did not exist at revision ${hash}.` }, origin);
      return;
    }
    sendJson(res, 200, { ok: true, hash, content, pathAtCommit }, origin);
    return;
  }

      if (req.method === "GET" && reqUrl.pathname === "/preview/status") {
        const target = docTargetFromPath(reqUrl.searchParams.get("path"));
        if (target.error) { sendJson(res, 400, { error: target.error }, origin); return; }
        const { qmdPath, projectDir } = target;
        const info = await getPreviewStatusInfo(qmdPath, projectDir);
        sendJson(res, 200, info, origin);
        return;
      }

function extractMermaidConfigs(qmdText) {
  const blocks = [];
  const regex = /```\{mermaid[^\}]*\}\r?\n([\s\S]*?)\r?\n```/g;
  let m;
  while ((m = regex.exec(String(qmdText || ""))) !== null) {
    const inner = m[1];
    let scale = 100;
    let width = "auto";
    let maxHeight = "auto";
    let align = "center";
    const cleanLines = [];
    for (const rawLine of inner.split(/\r?\n/)) {
      const line = rawLine.trim();
      const sm = line.match(/^%%\|\s*scale:\s*(\d+)\s*$/i);
      if (sm) { scale = parseInt(sm[1], 10) || 100; continue; }
      const wm = line.match(/^%%\|\s*width:\s*([0-9.]+%|auto)\s*$/i);
      if (wm) { width = wm[1]; continue; }
      const hm = line.match(/^%%\|\s*max-height:\s*([0-9.]+px|auto)\s*$/i);
      if (hm) { maxHeight = hm[1]; continue; }
      const am = line.match(/^%%\|\s*align:\s*(left|center|right)\s*$/i);
      if (am) { align = am[1].toLowerCase(); continue; }
      cleanLines.push(rawLine);
    }
    blocks.push({ scale, width, maxHeight, align, code: cleanLines.join("\n").trim() });
  }
  return blocks;
}

async function injectStandaloneMermaidRuntime(htmlPath, rawQmd) {
  const configs = extractMermaidConfigs(rawQmd);
  if (!configs.length) return;
  let html;
  try {
    html = await fs.readFile(htmlPath, "utf8");
  } catch {
    return;
  }
  html = html.replace(/<script id="qps-mermaid-runtime">[\s\S]*?<\/script>\s*/gi, "");
  const payload = JSON.stringify(configs).replace(/</g, "\\u003c");
  const runtimeScript = `<script id="qps-mermaid-runtime">
(function() {
  const configs = ${payload};
  function ensureMermaid() {
    if (window.mermaid && typeof window.mermaid.render === "function") {
      return Promise.resolve(window.mermaid);
    }
    return new Promise(function(resolve, reject) {
      var s = document.createElement("script");
      s.src = "https://cdn.jsdelivr.net/npm/mermaid@11/dist/mermaid.min.js";
      s.onload = function() {
        if (window.mermaid) {
          window.mermaid.initialize({ startOnLoad: false, securityLevel: "loose" });
          resolve(window.mermaid);
        } else {
          reject(new Error("Mermaid unavailable"));
        }
      };
      s.onerror = reject;
      document.head.appendChild(s);
    });
  }
  function getDiagramContainers() {
    var cells = Array.from(document.querySelectorAll(".cell")).filter(function(cell) {
      if (cell.querySelector("pre.sourceCode, code.sourceCode, img")) return false;
      return Boolean(cell.querySelector("svg, pre.mermaid, div.mermaid, iframe"));
    });
    var inline = Array.from(document.querySelectorAll('svg[id^="mermaid-"], svg.flowchart, pre.mermaid, div.mermaid')).filter(function(el) {
      return !el.closest(".cell") && !el.parentElement.closest('svg[id^="mermaid-"], svg.flowchart, pre.mermaid, div.mermaid');
    });
    return cells.concat(inline);
  }
  async function applyAll() {
    var containers = getDiagramContainers();
    for (var i = 0; i < containers.length && i < configs.length; i++) {
      var el = containers[i];
      var cfg = configs[i];
      el.style.width = cfg.width && cfg.width !== "auto" ? cfg.width : "100%";
      if (cfg.maxHeight && cfg.maxHeight !== "auto") {
        el.style.maxHeight = cfg.maxHeight;
        el.style.overflowY = "auto";
        el.style.overflowX = "auto";
      } else {
        el.style.maxHeight = "";
        el.style.overflow = "visible";
      }
      el.style.textAlign = cfg.align || "center";
      el.style.margin = cfg.align === "left" ? "0 auto 0 0" : cfg.align === "right" ? "0 0 0 auto" : "0 auto";
      var isVisible = el.offsetParent !== null || !document.querySelector(".reveal");
      if (isVisible && !el.dataset.qpsStandaloneRendered && cfg.code) {
        el.dataset.qpsStandaloneRendered = "1";
        try {
          var m = await ensureMermaid();
          var res = await m.render("qps_pub_" + i + "_" + Date.now(), cfg.code);
          var host = el.querySelector(".cell-output-display") || el;
          host.innerHTML = res.svg;
        } catch (e) {}
      }
      var svg = el.querySelector("svg") || (el.tagName && el.tagName.toLowerCase() === "svg" ? el : null);
      if (svg) {
        svg.style.zoom = String((Number(cfg.scale) || 100) / 100);
        svg.style.overflow = "visible";
      }
    }
  }
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", applyAll);
  } else {
    applyAll();
  }
  window.addEventListener("load", applyAll);
  var poll = setInterval(function() {
    if (window.Reveal && typeof window.Reveal.on === "function") {
      clearInterval(poll);
      window.Reveal.on("ready", applyAll);
      window.Reveal.on("slidechanged", applyAll);
      applyAll();
    }
  }, 150);
  setTimeout(function() { clearInterval(poll); }, 10000);
})();
</script>`;
  if (/<\/body>/i.test(html)) {
    html = html.replace(/<\/body>/i, `${runtimeScript}
</body>`);
  } else {
    html += `
${runtimeScript}`;
  }
  await fs.writeFile(htmlPath, html, "utf8");
}

      if (req.method === "POST" && reqUrl.pathname === "/render") {
        const renderBody = await readJsonBody(req).catch(() => ({}));
        const target = docTargetFromPath(renderBody.path);
        if (target.error) { sendJson(res, 400, { ok: false, error: target.error }, origin); return; }
        const { qmdPath, projectDir } = target;
        if (!qmdPath || !projectDir) {
          sendJson(res, 400, { ok: false, error: "No active document open" }, origin);
          return;
        }
        if (renderInFlight) {
          sendJson(res, 409, { ok: false, error: `A render is already in progress for ${renderInFlightFor ? path.basename(renderInFlightFor) : "another document"}`, renderingPath: renderInFlightFor }, origin);
          return;
        }

        renderInFlight = true;
        renderInFlightFor = qmdPath;
        lastRenderErrorByPath.delete(qmdPath);
        try {
          const rawQmd = await fs.readFile(qmdPath, "utf8");
          const yamlFormats = extractYamlFormatKeys(rawQmd);
          const htmlTarget = yamlFormats.includes("apaquarto-html") ? "apaquarto-html" : yamlFormats.includes("revealjs") ? "revealjs" : "html";
          const renderStartedAtMs = Date.now();
          await execFileRenderAsync(
            "quarto",
            ["render", path.basename(qmdPath), "--to", htmlTarget],
            { cwd: projectDir, maxBuffer: 20 * 1024 * 1024 }
          );
          const renderedHtmlPath = await syncFreshRenderToPreviewTarget(qmdPath, renderStartedAtMs);
          await injectStandaloneMermaidRuntime(renderedHtmlPath, rawQmd);
          if (typeof state?.setLastRenderCompleteAt === "function") {
            state.setLastRenderCompleteAt(Date.now());
          }
          const info = await getPreviewStatusInfo(qmdPath, projectDir);
          sendJson(res, 200, { ok: true, ...info }, origin);
        } catch (err) {
          const message = String(err.stderr || err.stdout || err.message || "Quarto render failed").trim();
          lastRenderErrorByPath.set(qmdPath, message);
          sendJson(res, 500, { ok: false, error: message }, origin);
        } finally {
          renderInFlight = false;
          renderInFlightFor = null;
        }
        return;
      }

      if (req.method === "POST" && reqUrl.pathname === "/extensions/check") {
        const body = await readJsonBody(req);
        const target = docTargetFromPath(body.path);
        if (target.error) { sendJson(res, 400, { error: target.error }, origin); return; }
        const { qmdPath, projectDir } = target;
        const rawQmd = qmdPath ? await fs.readFile(qmdPath, "utf8").catch(() => "") : "";
        const formats = body.format && body.format !== "all"
          ? [String(body.format).trim()]
          : extractYamlFormatKeys(rawQmd);
        for (const fmt of formats) {
          const st = await findExtensionStatus(projectDir, fmt);
          if (st.required && !st.installed) {
            sendJson(res, 200, { ok: true, missing: st }, origin);
            return;
          }
        }
        sendJson(res, 200, { ok: true, missing: null }, origin);
        return;
      }

      if (req.method === "POST" && reqUrl.pathname === "/extensions/install") {
        const body = await readJsonBody(req);
        const target = docTargetFromPath(body.path);
        if (target.error) { sendJson(res, 400, { error: target.error }, origin); return; }
        const projectDir = target.projectDir || workspaceRootFrom(body.workspaceDir);
        if (!projectDir) {
          sendJson(res, 400, { error: "No active workspace folder" }, origin);
          return;
        }
        const repo = String(body.repo || "").trim();
        if (!/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(repo)) {
          sendJson(res, 400, { error: "Invalid Quarto extension repository" }, origin);
          return;
        }
        const { stdout, stderr } = await execFileAsync(
          "quarto",
          ["add", repo, "--no-prompt"],
          { cwd: projectDir, maxBuffer: 20 * 1024 * 1024 }
        );
        sendJson(res, 200, { ok: true, repo, output: `${stdout || ""}\n${stderr || ""}`.trim() }, origin);
        return;
      }

      if (req.method === "POST" && reqUrl.pathname === "/export") {
        const body = await readJsonBody(req);
        const target = docTargetFromPath(body.path);
        if (target.error) { sendJson(res, 400, { error: target.error }, origin); return; }
        const { qmdPath, projectDir } = target;
        if (!qmdPath || !projectDir) {
          sendJson(res, 400, { error: "No active document open" }, origin);
          return;
        }
        const format = String(body.format || "").trim();
        if (!format || (format !== "all" && !/^[a-zA-Z0-9_-]+$/.test(format))) {
          sendJson(res, 400, { error: "Invalid Quarto output format identifier" }, origin);
          return;
        }
        const rawQmd = await fs.readFile(qmdPath, "utf8");
        const args = ["render", path.basename(qmdPath)];
        if (format !== "all") {
          args.push("--to", format);
        }
        if ((format === "typst" || format === "pdf") && /@sec-[a-zA-Z0-9_-]+/.test(rawQmd)) {
          args.push("-M", "number-sections:true");
        }
        const { stdout, stderr } = await execFileAsync("quarto", args, {
          cwd: projectDir,
          maxBuffer: 20 * 1024 * 1024
        });
        const combined = `${stdout || ""}\n${stderr || ""}`;
        const outMatch = combined.match(/Output created:\s*(.+)/);
        const outputFile = outMatch ? outMatch[1].trim() : null;
        sendJson(res, 200, { ok: true, format, outputFile, output: combined.trim() }, origin);
        return;
      }

      if (req.method === "GET" && reqUrl.pathname === "/theme-presets") {
        const presetsFile = path.join(os.homedir(), ".config", "quarto-paper-studio", "slide-themes.json");
        let presets = {};
        try { presets = JSON.parse(await fs.readFile(presetsFile, "utf8")); } catch {}
        sendJson(res, 200, { presets }, origin);
        return;
      }

      if (req.method === "POST" && reqUrl.pathname === "/theme-presets") {
        const body = await readJsonBody(req);
        const cfgDir = path.join(os.homedir(), ".config", "quarto-paper-studio");
        await fs.mkdir(cfgDir, { recursive: true });
        await fs.writeFile(path.join(cfgDir, "slide-themes.json"), JSON.stringify(body.presets || {}, null, 2), "utf8");
        sendJson(res, 200, { ok: true }, origin);
        return;
      }

      if (req.method === "GET" && reqUrl.pathname === "/theme-css") {
        const target = docTargetFromPath(reqUrl.searchParams.get("path"));
        if (target.error) { sendJson(res, 400, { error: target.error }, origin); return; }
        const { projectDir } = target;
        const cssPath = projectDir ? path.join(projectDir, "studio-theme.css") : "";
        const content = cssPath ? await fs.readFile(cssPath, "utf8").catch(() => "") : "";
        sendJson(res, 200, { content, path: cssPath }, origin);
        return;
      }

      if (req.method === "POST" && reqUrl.pathname === "/theme-css") {
        const body = await readJsonBody(req);
        const target = docTargetFromPath(body.path);
        if (target.error) { sendJson(res, 400, { error: target.error }, origin); return; }
        const { projectDir } = target;
        if (!projectDir) {
          sendJson(res, 400, { error: "No active workspace folder" }, origin);
          return;
        }
        const cssPath = path.join(projectDir, "studio-theme.css");
        await fs.writeFile(cssPath, String(body.content || ""), "utf8");
        sendJson(res, 200, { ok: true, filename: "studio-theme.css" }, origin);
        return;
      }

      if (req.method === "POST" && reqUrl.pathname === "/slide/upload-asset") {
        const body = await readJsonBody(req);
        const target = docTargetFromPath(body.path);
        if (target.error) { sendJson(res, 400, { error: target.error }, origin); return; }
        const { projectDir } = target;
        if (!projectDir) {
          sendJson(res, 400, { error: "No active workspace folder" }, origin);
          return;
        }
        // Same sanitization as /upload-image: screenshot filenames routinely
        // contain spaces ("Screenshot From 2026-12-15 ….png"), which would
        // otherwise be written verbatim into Markdown image destinations
        // and break image parsing/previews downstream.
        const safeName = sanitizeFilename(body.filename || "asset.png");
        const b64 = String(body.data_base64 || body.dataBase64 || "").replace(/^data:[^;]+;base64,/, "");
        const assetsOut = path.join(projectDir, "assets");
        await fs.mkdir(assetsOut, { recursive: true });
        await fs.writeFile(path.join(assetsOut, safeName), Buffer.from(b64, "base64"));
        sendJson(res, 200, { ok: true, path: `assets/${safeName}` }, origin);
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
