// server/quarto-output.mjs
// Resolves where Quarto will (or did) write a document's HTML, so preview
// status, the Mermaid post-step, and the preview gateway all look in the
// same place instead of assuming the HTML sits beside the .qmd.
//
// Behavior mirrors `quarto render <file>` (single-file, cwd = doc folder)
// as verified against Quarto 1.11.9:
// - Nearest `_quarto.yml`/`_quarto.yaml` walking up from the document wins.
// - Explicit `project.output-dir` is honored for default/book projects on
//   single-file renders, but website projects write a standalone sibling
//   HTML for single-file renders; the API layer copies that fresh output
//   into the computed path after a render (see api.mjs).
// - No explicit output-dir: website defaults to `_site`, book to `_book`;
//   other types render beside the source.

import fs from "node:fs/promises";
import path from "node:path";

const CONFIG_NAMES = ["_quarto.yml", "_quarto.yaml"];
const TYPE_DEFAULT_OUTPUT_DIRS = {
  website: "_site",
  book: "_book"
};

// Small mtime-keyed cache so repeated status lookups don't re-read the
// project config on every call.
const configCache = new Map();

function cleanScalar(raw) {
  let value = String(raw ?? "").trim();
  if (
    (value.startsWith('"') && value.includes('"', 1)) ||
    (value.startsWith("'") && value.includes("'", 1))
  ) {
    const quote = value[0];
    return value.slice(1, value.indexOf(quote, 1));
  }
  // Flow collections / trailing comments terminate a plain scalar.
  const cut = value.search(/[\s,}\]]+#|[\s,}\]]/);
  if (cut !== -1) value = value.slice(0, cut).trim();
  const hashIdx = value.indexOf(" #");
  if (hashIdx !== -1) value = value.slice(0, hashIdx).trim();
  return value;
}

function parseFlowProject(text, result) {
  const flowMatch = text.match(/\{([^}]*)\}/);
  if (!flowMatch) return;
  const body = flowMatch[1];
  for (const key of ["type", "output-dir"]) {
    const re = new RegExp(`${key}\\s*:\\s*("[^"]*"|'[^']*'|[^,}\\s]+)`);
    const m = body.match(re);
    if (m) result[key === "output-dir" ? "outputDir" : "type"] = cleanScalar(m[1]);
  }
}

// Minimal indent-aware extraction of the `project:` block scalars we need.
// The codebase hand-rolls YAML reads elsewhere (no YAML library dependency),
// so this intentionally handles only the simple scalar forms.
function parseProjectBlock(yamlText) {
  const result = { type: null, outputDir: null };
  let inProject = false;
  let childIndent = null;

  for (const line of String(yamlText || "").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const indent = line.match(/^[ \t]*/)[0].length;

    if (!inProject) {
      if (indent === 0) {
        const m = line.match(/^project:\s*(.*)$/);
        if (m) {
          inProject = true;
          const inline = m[1].trim();
          if (inline.startsWith("{")) parseFlowProject(inline, result);
        }
      }
      continue;
    }

    if (indent === 0) break; // next top-level key ends the project block
    if (childIndent === null) childIndent = indent;
    if (indent !== childIndent) continue;

    const m = trimmed.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (!m) continue;
    if (m[1] === "type") result.type = cleanScalar(m[2]) || null;
    if (m[1] === "output-dir") result.outputDir = cleanScalar(m[2]) || null;
  }
  return result;
}

async function readProjectConfig(configPath, mtimeMs) {
  const cached = configCache.get(configPath);
  if (cached && cached.mtimeMs === mtimeMs) return cached.parsed;
  let parsed = { type: null, outputDir: null };
  try {
    parsed = parseProjectBlock(await fs.readFile(configPath, "utf8"));
  } catch {}
  configCache.set(configPath, { mtimeMs, parsed });
  return parsed;
}

export async function findQuartoProject(startDir) {
  let dir = path.resolve(startDir);
  for (;;) {
    for (const name of CONFIG_NAMES) {
      const candidate = path.join(dir, name);
      try {
        const stat = await fs.stat(candidate);
        if (!stat.isFile()) continue;
        const parsed = await readProjectConfig(candidate, stat.mtimeMs);
        return {
          configPath: candidate,
          projectRoot: dir,
          type: parsed.type,
          outputDir: parsed.outputDir,
          explicit: Boolean(parsed.outputDir)
        };
      } catch {}
    }
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

function commonAncestor(a, b) {
  const root = path.parse(path.resolve(a)).root;
  const aParts = path.resolve(a).slice(root.length).split(path.sep).filter(Boolean);
  const bParts = path.resolve(b).slice(root.length).split(path.sep).filter(Boolean);
  const common = [];
  for (let i = 0; i < Math.min(aParts.length, bParts.length); i++) {
    if (aParts[i] !== bParts[i]) break;
    common.push(aParts[i]);
  }
  return path.join(root, ...common);
}

function toPosix(p) {
  return p.split(path.sep).join("/");
}

export async function resolvePreviewTarget(qmdPath) {
  const resolvedQmd = path.resolve(String(qmdPath || ""));
  const docDir = path.dirname(resolvedQmd);
  const ext = path.extname(resolvedQmd);
  const base = path.basename(resolvedQmd, ext);
  const siblingHtmlPath = path.join(docDir, `${base}.html`);

  const siblingTarget = (extra = {}) => ({
    qmdPath: resolvedQmd,
    docDir,
    siblingHtmlPath,
    projectRoot: null,
    configPath: null,
    type: null,
    outputDir: null,
    outputRoot: null,
    explicit: false,
    source: "sibling",
    previewRoot: docDir,
    htmlPath: siblingHtmlPath,
    relToPreviewRoot: `${base}.html`,
    ...extra
  });

  let project = null;
  try {
    project = await findQuartoProject(docDir);
  } catch {
    return siblingTarget();
  }
  if (!project) return siblingTarget();

  const effectiveOutputDir =
    project.outputDir || TYPE_DEFAULT_OUTPUT_DIRS[String(project.type || "").toLowerCase()] || null;
  if (!effectiveOutputDir) {
    // Project without an output directory renders beside the source.
    return siblingTarget({
      projectRoot: project.projectRoot,
      configPath: project.configPath,
      type: project.type
    });
  }

  const relFromProject = path.relative(project.projectRoot, resolvedQmd);
  if (!relFromProject || relFromProject.startsWith("..")) {
    return siblingTarget({ projectRoot: project.projectRoot, configPath: project.configPath, type: project.type });
  }
  const htmlRelFromOutput = `${relFromProject.slice(0, relFromProject.length - ext.length)}.html`;
  const outputRoot = path.resolve(project.projectRoot, effectiveOutputDir);
  const htmlPath = path.join(outputRoot, htmlRelFromOutput);

  // Serve from the common ancestor of project root and output root, e.g.
  // a sub-project with output-dir `../docs/slides` is served from the
  // parent tree so links like `../include/x.css` or `../practicals/...`
  // that step sideways inside `docs/` keep resolving. If the only common
  // ancestor is the filesystem root, fall back to the output root itself.
  const common = commonAncestor(project.projectRoot, outputRoot);
  const filesystemRoot = path.parse(common).root;
  const previewRoot = common !== filesystemRoot ? common : outputRoot;

  return {
    qmdPath: resolvedQmd,
    docDir,
    siblingHtmlPath,
    projectRoot: project.projectRoot,
    configPath: project.configPath,
    type: project.type,
    outputDir: effectiveOutputDir,
    outputRoot,
    explicit: project.explicit,
    source: project.explicit ? "project-output-dir" : "project-default",
    previewRoot,
    htmlPath,
    relToPreviewRoot: toPosix(path.relative(previewRoot, htmlPath))
  };
}
