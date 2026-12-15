// scripts/audit-ui-scale.mjs
// Enforces the --ui-scale contract documented in app/style.css (see the
// "UI Chrome Scaling" block): chrome sizes must be written as
// calc(Npx * var(--ui-scale, 1)). Reports any bare px token in a scaling
// property that is not on the allowlist. Exits 1 with findings, else 0.
//
// Allowlisted (intentionally unscaled):
//   - borders (except border-radius), box-shadow, outline: not scanned
//   - border-radius tokens < 4px or >= 100px (hairline corners / pills)
//   - width/height of exactly 1px (hairline separators/dividers)
//   - px inside var(--token, fallback), and calc(100vw/100vh - Npx) guards
//   - JS strings targeting slide/preview content: lines mentioning .reveal
//     (slide-theme presets, generated Reveal CSS, designer placeholder text,
//     CSS injected into the preview iframe)

import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

const SCALE_PROPS = new Set([
  "font-size",
  "padding", "padding-top", "padding-right", "padding-bottom", "padding-left",
  "margin", "margin-top", "margin-right", "margin-bottom", "margin-left",
  "gap", "row-gap", "column-gap",
  "width", "height", "min-width", "min-height", "max-width", "max-height",
  "top", "bottom", "left", "right", "inset",
  "border-radius", "border-top-left-radius", "border-top-right-radius",
  "border-bottom-left-radius", "border-bottom-right-radius",
  "flex", "flex-basis", "text-indent",
  "grid-template-columns", "grid-template-rows",
]);
// JS style-object keys / assignments (camelCase) for the same properties.
const JS_OBJECT_PROPS = new Set([
  "fontSize", "padding", "margin", "marginTop", "marginBottom", "marginLeft", "marginRight",
  "gap", "width", "height", "minWidth", "minHeight", "maxWidth", "maxHeight",
  "top", "bottom", "left", "right", "borderRadius",
]);

function varFallbackSpans(val) {
  const spans = [];
  let i = 0;
  for (;;) {
    const m = /var\(/.exec(val.slice(i));
    if (!m) break;
    const start = i + m.index;
    let depth = 0, j = start;
    for (; j < val.length; j++) {
      if (val[j] === "(") depth++;
      else if (val[j] === ")" && --depth === 0) break;
    }
    spans.push([start, j + 1]);
    i = j + 1;
  }
  return spans;
}

// Return bare (unscaled, non-allowlisted) px tokens in a declaration value.
function bareTokens(prop, val) {
  const spans = varFallbackSpans(val);
  const tokens = [];
  for (const m of val.matchAll(/(?<![\w.-])(-?\d+(?:\.\d+)?)px\b/g)) {
    const pos = m.index;
    if (spans.some(([a, b]) => a <= pos && pos < b)) continue;
    // Already scaled: calc(Npx * var(--ui-scale, 1))
    if (/^\s*\*\s*var\(--ui-scale/.test(val.slice(pos + m[0].length))) continue;
    // Viewport guard: calc(100vw - 32px) and friends
    if (/100(?:vw|vh)\s*-\s*$/.test(val.slice(0, pos))) continue;
    const num = Math.abs(parseFloat(m[1]));
    if (num === 0) continue;
    if (prop.toLowerCase().includes("radius") && (num < 4 || num >= 100)) continue;
    if ((prop === "width" || prop === "height") && num === 1) continue;
    tokens.push(m[0]);
  }
  return tokens;
}

const findings = [];

function scanCssText(text, rel) {
  // Blank out /* */ comments while preserving line numbers.
  const stripped = text.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "));
  stripped.split("\n").forEach((line, idx) => {
    for (const m of line.matchAll(/([a-zA-Z-]+)\s*:\s*([^;{}]+);/g)) {
      const [, prop, val] = m;
      if (prop.startsWith("--") || !SCALE_PROPS.has(prop)) continue;
      const bare = bareTokens(prop, val);
      if (bare.length) findings.push(`${rel}:${idx + 1}  ${prop}: ${val.trim()}  (${bare.join(", ")})`);
    }
  });
}

function scanJsOrHtml(text, rel) {
  text.split("\n").forEach((line, idx) => {
    if (line.includes(".reveal")) return; // slide/preview content strings
    // Hyphenated CSS declarations inside strings / style attributes.
    for (const m of line.matchAll(/([a-zA-Z-]+)\s*:\s*([^;"'`<>]+)/g)) {
      const [, prop, val] = m;
      if (!SCALE_PROPS.has(prop)) continue;
      const bare = bareTokens(prop, val);
      if (bare.length) findings.push(`${rel}:${idx + 1}  ${prop}: ${val.trim()}  (${bare.join(", ")})`);
    }
    // camelCase style-object entries / assignments: fontSize: "12px"
    for (const m of line.matchAll(/([A-Za-z]+)\s*[:=]\s*"([^"]*\d+px[^"]*)"/g)) {
      const [, prop, val] = m;
      if (!JS_OBJECT_PROPS.has(prop)) continue;
      const bare = bareTokens(prop, val);
      if (bare.length) findings.push(`${rel}:${idx + 1}  ${prop}: "${val.trim()}"  (${bare.join(", ")})`);
    }
  });
}

scanCssText(readFileSync(join(root, "app/style.css"), "utf8"), "app/style.css");
scanJsOrHtml(readFileSync(join(root, "app/index.html"), "utf8"), "app/index.html");
for (const name of readdirSync(join(root, "app/src")).sort()) {
  if (name.endsWith(".js")) {
    scanJsOrHtml(readFileSync(join(root, "app/src", name), "utf8"), `app/src/${name}`);
  }
}

if (findings.length) {
  console.error(`[ui-scale] ${findings.length} unscaled chrome size(s); use calc(Npx * var(--ui-scale, 1)) or allowlist per scripts/audit-ui-scale.mjs:`);
  for (const f of findings) console.error(`  ${f}`);
  process.exit(1);
}
console.log("[ui-scale] OK — all chrome sizes scale with --ui-scale (allowlist applied).");
