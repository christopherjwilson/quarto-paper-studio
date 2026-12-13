import { execFileSync } from "node:child_process";

function checkBinary(cmd, args = ["--version"]) {
  try {
    const out = execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
    return { ok: true, version: out.split(/\r?\n/)[0] };
  } catch {
    return { ok: false, version: null };
  }
}

const nodeMajor = parseInt(process.versions.node.split(".")[0], 10);
if (nodeMajor < 18) {
  console.error(`[error] Node.js 18+ is required (detected ${process.versions.node}).`);
  process.exit(1);
}

const quarto = checkBinary("quarto", ["--version"]);
const rscript = checkBinary("Rscript", ["--version"]);
const pdflatex = checkBinary("pdflatex", ["--version"]);

console.log(`Node.js : ${process.versions.node}`);
console.log(`Quarto  : ${quarto.ok ? quarto.version : "MISSING"}`);
console.log(`R       : ${rscript.ok ? rscript.version : "NOT FOUND (optional unless running R chunks)"}`);
console.log(`LaTeX   : ${pdflatex.ok ? "Installed" : "NOT FOUND (needed for PDF export; run 'quarto install tinytex')"}`);

if (!quarto.ok) {
  console.error("\n[error] Quarto CLI is required but was not found on your PATH.");
  console.error("Install Quarto from https://quarto.org/docs/get-started/ or via package manager:");
  console.error("  macOS   : brew install --cask quarto");
  console.error("  Windows : winget install Posit.Quarto");
  console.error("  Linux   : Download .deb/.rpm/.tar.gz from https://quarto.org/docs/get-started/\n");
  process.exit(1);
}

if (!rscript.ok) {
  console.warn("\n[warn] Rscript was not found on PATH. Standard Markdown, Reveal.js slides, and Mermaid diagrams will work,");
  console.warn("       but {r} code chunks will fail until R is installed (https://cran.r-project.org/).\n");
}
