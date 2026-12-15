function formatFontStack(rawFont, fallback) {
const clean = String(rawFont || "").trim().replace(/^["']|["']$/g, "");
if (!clean) return fallback;
const quoted = /\s/.test(clean) ? `"${clean}"` : clean;
return fallback ? `${quoted}, ${fallback}` : quoted;
}

// app/src/appearance-modal.js
// Persistent editor appearance settings (font, size, line-height, width, theme/colors).

const STORAGE_KEY = "paper-studio-appearance";

// UI Scale range (see the scaling contract in app/style.css). Wider values
// are supported, but >130% can crowd the menubar/sidebars on narrow windows.
const UI_SCALE_MIN = 0.7;
const UI_SCALE_MAX = 1.5;

function clampUiScale(value) {
  return Math.max(UI_SCALE_MIN, Math.min(UI_SCALE_MAX, Math.round((Number(value) || 1) * 100) / 100));
}

const DEFAULTS = {
  fontFamily: 'Georgia, "Times New Roman", serif',
  customFont: "",
  fontSize: 16,
  uiScale: 1,
  lineHeight: 1.65,
  maxWidth: 760,
  themeId: "paper",
  bgColor: "#fdfdfc",
  textColor: "#2a2d28",
  accentColor: "#245ec4"
};

// Editor themes adapted from the colour schemes of popular writing apps,
// described here only by their own appearance. Each preset
// is a full token set — page, chrome, surface, border, text, muted text,
// headings, links/citations, cross-references, math, selection and semantic
// status colours — so document editing (headings, [@cite], @fig-xref, $math$)
// stays legible and distinct without garish saturation. Every text-bearing
// pairing meets WCAG AA (>= 4.5:1) on both the page and the chrome surface.
export const PRESETS = {
  paper: {
    label: "Paper", mode: "Light", blurb: "Warm-white page, quiet chrome",
    bgColor: "#fdfdfc", textColor: "#2a2d28",
    chromeColor: "#f2f2ee", surfaceColor: "#ecede7", borderColor: "#d7d8cf",
    mutedColor: "#5f6358", accentColor: "#245ec4", onAccentColor: "#ffffff",
    headingColor: "#1e211d", xrefColor: "#6d4dbb", mathColor: "#1f7350",
    selectionColor: "#dbe7f8",
    successColor: "#1f7350", warningColor: "#8a5a00", dangerColor: "#b42318"
  },
  sepia: {
    label: "Sepia", mode: "Warm light", blurb: "Aged paper for long sessions",
    bgColor: "#f7efdb", textColor: "#3b3125",
    chromeColor: "#efe4c8", surfaceColor: "#e9dcba", borderColor: "#d8c9a3",
    mutedColor: "#6b5a41", accentColor: "#8f520c", onAccentColor: "#fff8ee",
    headingColor: "#2f261b", xrefColor: "#6c4a9e", mathColor: "#4d6f35",
    selectionColor: "#ecd9a8",
    successColor: "#435e2c", warningColor: "#8f520c", dangerColor: "#9e2b1f"
  },
  duotone: {
    label: "DuoTone", mode: "Light", blurb: "Stark black-on-white, one blue",
    bgColor: "#ffffff", textColor: "#141414",
    chromeColor: "#f2f2f2", surfaceColor: "#eaeaea", borderColor: "#d4d4d4",
    mutedColor: "#5a5a5a", accentColor: "#005fb8", onAccentColor: "#ffffff",
    headingColor: "#141414", xrefColor: "#5b4dbb", mathColor: "#19733b",
    selectionColor: "#d9eafe",
    successColor: "#19733b", warningColor: "#8a5a00", dangerColor: "#b42318"
  },
  editorial: {
    label: "Editorial", mode: "Warm light", blurb: "Ivory page, deep red accent",
    bgColor: "#faf8f5", textColor: "#2b2620",
    chromeColor: "#f1ede7", surfaceColor: "#ebe5da", borderColor: "#d9d0be",
    mutedColor: "#6d6252", accentColor: "#b42318", onAccentColor: "#ffffff",
    headingColor: "#211b15", xrefColor: "#6a439f", mathColor: "#11724e",
    selectionColor: "#f3d9d2",
    successColor: "#11724e", warningColor: "#8a5a00", dangerColor: "#b42318"
  },
  charcoal: {
    label: "Charcoal", mode: "Dark", blurb: "Neutral charcoal, violet accent",
    bgColor: "#1e1e1e", textColor: "#dcddde",
    chromeColor: "#171717", surfaceColor: "#262626", borderColor: "#383838",
    mutedColor: "#9c9c9c", accentColor: "#a882ff", onAccentColor: "#20143a",
    headingColor: "#f4f4f4", xrefColor: "#6cb6ff", mathColor: "#7bc47f",
    selectionColor: "#3a2f5c",
    successColor: "#7bc47f", warningColor: "#e3b341", dangerColor: "#ff8a80"
  },
  ochre: {
    label: "Ochre Night", mode: "Warm dark", blurb: "Warm charcoal, amber accent",
    bgColor: "#24211d", textColor: "#ece5d8",
    chromeColor: "#1c1916", surfaceColor: "#2e2a25", borderColor: "#463d31",
    mutedColor: "#afa08c", accentColor: "#dfa93f", onAccentColor: "#241a08",
    headingColor: "#f7f1e6", xrefColor: "#8fb8dd", mathColor: "#a8c686",
    selectionColor: "#54401f",
    successColor: "#a8c686", warningColor: "#dfa93f", dangerColor: "#f2998a"
  },
  slate: {
    label: "Slate Studio", mode: "Dark", blurb: "Blue-grey, calm and professional",
    bgColor: "#191e24", textColor: "#e3e8ef",
    chromeColor: "#14181d", surfaceColor: "#222933", borderColor: "#334050",
    mutedColor: "#9aa7b8", accentColor: "#6aa9ff", onAccentColor: "#0a1626",
    headingColor: "#f5f8fb", xrefColor: "#b79cff", mathColor: "#69c487",
    selectionColor: "#2b425f",
    successColor: "#69c487", warningColor: "#e3b341", dangerColor: "#ff8a80"
  },
  evergreen: {
    label: "Evergreen", mode: "Dark", blurb: "Deep green-grey, sage accent",
    bgColor: "#232a24", textColor: "#dfe6d2",
    chromeColor: "#1a201b", surfaceColor: "#2a332a", borderColor: "#40503f",
    mutedColor: "#a3ae98", accentColor: "#a9c47f", onAccentColor: "#1c2612",
    headingColor: "#f0f4e4", xrefColor: "#e3b341", mathColor: "#7fb8c9",
    selectionColor: "#3a4a34",
    successColor: "#a9c47f", warningColor: "#e3b341", dangerColor: "#f2998a"
  }
};

// Token fields a preset (or a customised preset) can pin explicitly. When a
// user tweaks page/text/accent colours we switch to "custom" but keep these
// pinned fields, so a small tweak does not throw away the harmonised chrome.
const TOKEN_KEYS = [
  "chromeColor", "surfaceColor", "borderColor", "mutedColor", "onAccentColor",
  "headingColor", "xrefColor", "mathColor", "selectionColor",
  "successColor", "warningColor", "dangerColor"
];

export function loadAppearance() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULTS };
    const stored = JSON.parse(raw);
    const prefs = { ...DEFAULTS, ...stored };
    // Pre-theme preferences only stored page/text colours. Honour them as a
    // custom theme instead of silently replacing them with the default
    // preset's pinned tokens.
    if (!("themeId" in stored)) {
      prefs.themeId = "custom";
      for (const key of TOKEN_KEYS) {
        if (!(key in stored)) delete prefs[key];
      }
      if (!("accentColor" in stored)) delete prefs.accentColor;
    }
    return prefs;
  } catch {
    return { ...DEFAULTS };
  }
}

function hexToRgb(hex) {
  let clean = String(hex || "").replace("#", "");
  if (clean.length === 3) clean = clean.split("").map((c) => c + c).join("");
  if (clean.length !== 6) return null;
  return [0, 2, 4].map((i) => parseInt(clean.slice(i, i + 2), 16) / 255);
}

function relativeLuminance(hex) {
  const rgb = hexToRgb(hex);
  if (!rgb) return 0;
  const [r, g, b] = rgb.map((c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function isDarkHex(hex) {
  return relativeLuminance(hex) < 0.22;
}

function mixHex(a, b, amount) {
  const ca = hexToRgb(a);
  const cb = hexToRgb(b);
  if (!ca || !cb) return a;
  const toHex = (v) => Math.round(v * 255).toString(16).padStart(2, "0");
  return "#" + ca.map((v, i) => toHex(v * (1 - amount) + cb[i] * amount)).join("");
}

// Pick whichever of near-black / white reads better on the given accent.
function bestOnColor(hex) {
  const contrast = (x, y) => {
    const l1 = relativeLuminance(x);
    const l2 = relativeLuminance(y);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  };
  return contrast(hex, "#101010") >= contrast(hex, "#ffffff") ? "#101010" : "#ffffff";
}

function derivedTokens(prefs) {
  const dark = isDarkHex(prefs.bgColor);
  const accent = prefs.accentColor || (dark ? "#58a6ff" : "#0969da");
  return {
    bgColor: prefs.bgColor,
    textColor: prefs.textColor,
    chromeColor: prefs.bgColor,
    surfaceColor: `color-mix(in srgb, ${prefs.bgColor} 92%, ${prefs.textColor})`,
    borderColor: `color-mix(in srgb, ${prefs.bgColor} 76%, ${prefs.textColor})`,
    mutedColor: `color-mix(in srgb, ${prefs.textColor} 68%, ${prefs.bgColor})`,
    accentColor: accent,
    onAccentColor: bestOnColor(accent),
    headingColor: prefs.textColor,
    xrefColor: dark ? "#bc8cff" : "#8250df",
    mathColor: dark ? "#7bc47f" : "#116329",
    selectionColor: `color-mix(in srgb, ${accent} 24%, ${prefs.bgColor})`,
    successColor: dark ? "#7bc47f" : "#116329",
    warningColor: dark ? "#e3b341" : "#8a5a00",
    dangerColor: dark ? "#ff8a80" : "#b42318"
  };
}

function resolveTokens(prefs) {
  const preset = PRESETS[prefs.themeId];
  const tokens = preset ? { ...preset } : derivedTokens(prefs);
  for (const key of TOKEN_KEYS) {
    if (prefs[key]) tokens[key] = prefs[key];
  }
  if (prefs.bgColor) tokens.bgColor = prefs.bgColor;
  if (prefs.textColor) tokens.textColor = prefs.textColor;
  if (prefs.accentColor) tokens.accentColor = prefs.accentColor;
  return tokens;
}

export function applyAppearance(prefs) {
  const root = document.documentElement.style;
  const family = prefs.customFont && prefs.customFont.trim()
    ? `${prefs.customFont.trim()}, ${prefs.fontFamily}`
    : prefs.fontFamily;

  const tokens = resolveTokens(prefs);
  const dark = isDarkHex(tokens.bgColor);
  // Hover state: deepen the accent on light themes, lift it on dark themes.
  const accentHover = /^#/.test(tokens.accentColor)
    ? mixHex(tokens.accentColor, dark ? "#ffffff" : "#000000", 0.12)
    : tokens.accentColor;

  root.setProperty("--editor-font", family);
  root.setProperty("--editor-size", `${prefs.fontSize}px`);
  root.setProperty("--ui-scale", String(clampUiScale(prefs.uiScale)));
  root.setProperty("--editor-line-height", String(prefs.lineHeight));
  root.setProperty("--editor-width", `${prefs.maxWidth}px`);
  root.setProperty("--editor-bg", tokens.bgColor);
  root.setProperty("--editor-text", tokens.textColor);
  root.colorScheme = dark ? "dark" : "light";

  // Sync chrome (toolbar, sidebar, modals) and highlights to chosen theme
  root.setProperty("--bg", tokens.chromeColor);
  root.setProperty("--text", tokens.textColor);
  root.setProperty("--surface", tokens.surfaceColor);
  root.setProperty("--hover-bg", `color-mix(in srgb, ${tokens.surfaceColor} 90%, ${tokens.textColor})`);
  root.setProperty("--border", tokens.borderColor);
  root.setProperty("--muted", tokens.mutedColor);
  root.setProperty("--accent", tokens.accentColor);
  root.setProperty("--accent-hover", accentHover);
  root.setProperty("--on-accent", tokens.onAccentColor);
  root.setProperty("--heading-color", tokens.headingColor);
  root.setProperty("--cite-bg", `color-mix(in srgb, ${tokens.accentColor} 14%, transparent)`);
  root.setProperty("--xref-color", tokens.xrefColor);
  root.setProperty("--xref-bg", `color-mix(in srgb, ${tokens.xrefColor} 14%, transparent)`);
  root.setProperty("--math-color", tokens.mathColor);
  root.setProperty("--math-bg", `color-mix(in srgb, ${tokens.mathColor} 14%, transparent)`);
  root.setProperty("--code-bg", `color-mix(in srgb, ${tokens.textColor} 9%, transparent)`);
  root.setProperty("--selection-bg", tokens.selectionColor);
  root.setProperty("--success", tokens.successColor);
  root.setProperty("--warning", tokens.warningColor);
  root.setProperty("--danger", tokens.dangerColor);
}

function saveAppearance(prefs) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
}

export function createAppearanceModal() {
  let prefs = loadAppearance();
  applyAppearance(prefs);

  const backdrop = document.createElement("div");
  backdrop.id = "appearance-backdrop";
  backdrop.innerHTML = `
    <div id="appearance-modal">
      <div class="modal-header">
        <strong>Editor Appearance</strong>
        <button type="button" class="app-close">Close</button>
      </div>
      <form id="appearance-form">
        <div class="preset-head">
          <span>Theme</span>
          <span class="theme-state" id="theme-state"></span>
        </div>
        <div class="theme-grid" id="theme-grid"></div>

        <label>
          Font Family
          <select name="fontFamily">
            <option value='Georgia, "Times New Roman", serif'>Serif (Georgia)</option>
            <option value='system-ui, -apple-system, sans-serif'>Sans-Serif (System UI)</option>
            <option value='ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'>Monospace</option>
          </select>
        </label>

        <label>
          Custom System Font (optional, overrides selection)
          <input type="text" name="customFont" placeholder="e.g. Inter, Merriweather, JetBrains Mono" />
        </label>

        <label>
          Editor Font Size: <span id="val-fontSize"></span>px
          <input type="range" name="fontSize" min="12" max="32" step="1" />
        </label>

        <label>
          UI Scale: <span id="val-uiScale"></span>%
          <input type="range" name="uiScale" min="${UI_SCALE_MIN}" max="${UI_SCALE_MAX}" step="0.05" />
        </label>

        <label>
          Line Height: <span id="val-lineHeight"></span>
          <input type="range" name="lineHeight" min="1.3" max="2.2" step="0.05" />
        </label>

        <label>
          Column Width: <span id="val-maxWidth"></span>px
          <input type="range" name="maxWidth" min="560" max="1800" step="20" />
        </label>

        <div class="color-row">
          <label>
            Page
            <input type="color" name="bgColor" />
          </label>
          <label>
            Text
            <input type="color" name="textColor" />
          </label>
          <label>
            Accent
            <input type="color" name="accentColor" />
          </label>
        </div>
        <p class="appearance-note">Tweaking a colour switches to a Custom theme that keeps the preset&rsquo;s harmonised chrome.</p>
      </form>
      <div class="modal-footer">
        <button type="button" class="app-reset">Reset Defaults</button>
        <button type="button" class="app-done primary">Done</button>
      </div>
    </div>
  `;
  document.body.appendChild(backdrop);

  const form = backdrop.querySelector("#appearance-form");
  const valSize = backdrop.querySelector("#val-fontSize");
  const valUiScale = backdrop.querySelector("#val-uiScale");
  const valLH = backdrop.querySelector("#val-lineHeight");
  const valWidth = backdrop.querySelector("#val-maxWidth");
  const themeState = backdrop.querySelector("#theme-state");

  // Theme picker cards with a live mini-swatch (page colour, text sample and
  // accent / cross-reference / math dots) drawn from each preset's tokens.
  const themeGrid = backdrop.querySelector("#theme-grid");
  for (const [id, preset] of Object.entries(PRESETS)) {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "theme-card";
    card.dataset.preset = id;
    card.setAttribute("aria-pressed", "false");
    card.innerHTML = `
      <span class="theme-swatch" style="--sw-bg:${preset.bgColor};--sw-text:${preset.textColor}">
        <span class="theme-aa">Aa</span>
        <span class="theme-dots">
          <i style="background:${preset.accentColor}"></i><i style="background:${preset.xrefColor}"></i><i style="background:${preset.mathColor}"></i>
        </span>
      </span>
      <span class="theme-card-text">
        <span class="theme-name">${preset.label}</span>
        <span class="theme-source">${preset.mode} — ${preset.blurb}</span>
      </span>`;
    card.addEventListener("click", () => {
      const { label, mode, blurb, ...tokens } = preset;
      prefs = { ...prefs, ...tokens, themeId: id };
      syncForm();
      applyAppearance(prefs);
      saveAppearance(prefs);
    });
    themeGrid.appendChild(card);
  }

  function syncForm() {
    form.elements["fontFamily"].value = prefs.fontFamily;
    form.elements["customFont"].value = prefs.customFont;
    const scale = clampUiScale(prefs.uiScale);
    form.elements["fontSize"].value = prefs.fontSize;
    form.elements["uiScale"].value = scale;
    form.elements["lineHeight"].value = prefs.lineHeight;
    form.elements["maxWidth"].value = prefs.maxWidth;
    form.elements["bgColor"].value = prefs.bgColor;
    form.elements["textColor"].value = prefs.textColor;
    form.elements["accentColor"].value = resolveTokens(prefs).accentColor;

    valSize.textContent = prefs.fontSize;
    valUiScale.textContent = Math.round(scale * 100);
    valLH.textContent = Number(prefs.lineHeight).toFixed(2);
    valWidth.textContent = prefs.maxWidth;

    backdrop.querySelectorAll(".theme-card").forEach((card) => {
      const active = card.dataset.preset === prefs.themeId;
      card.classList.toggle("is-active", active);
      card.setAttribute("aria-pressed", String(active));
    });
    themeState.textContent = PRESETS[prefs.themeId] ? PRESETS[prefs.themeId].label : "Custom";
  }

  function updateFromForm() {
    const current = resolveTokens(prefs);
    const nextBg = form.elements["bgColor"].value;
    const nextText = form.elements["textColor"].value;
    const nextAccent = form.elements["accentColor"].value;
    const colourChanged =
      nextBg !== current.bgColor ||
      nextText !== current.textColor ||
      nextAccent !== current.accentColor;
    prefs = {
      ...prefs,
      fontFamily: form.elements["fontFamily"].value,
      customFont: form.elements["customFont"].value,
      fontSize: Number(form.elements["fontSize"].value),
      uiScale: Math.round(Number(form.elements["uiScale"].value) * 100) / 100,
      lineHeight: Number(form.elements["lineHeight"].value),
      maxWidth: Number(form.elements["maxWidth"].value),
      bgColor: nextBg,
      textColor: nextText,
      accentColor: nextAccent
    };
    if (colourChanged) {
      // Keep the preset's pinned chrome tokens; only re-derive the
      // accent-ink pairing so button text stays readable on the new accent.
      prefs.themeId = "custom";
      delete prefs.onAccentColor;
    }
    valSize.textContent = prefs.fontSize;
    valUiScale.textContent = Math.round(prefs.uiScale * 100);
    valLH.textContent = prefs.lineHeight.toFixed(2);
    valWidth.textContent = prefs.maxWidth;
    syncForm();
    applyAppearance(prefs);
    saveAppearance(prefs);
  }

  form.addEventListener("input", updateFromForm);
  form.addEventListener("change", updateFromForm);

  const close = () => backdrop.classList.remove("open");
  backdrop.querySelector(".app-close").addEventListener("click", close);
  backdrop.querySelector(".app-done").addEventListener("click", close);
  backdrop.addEventListener("click", (e) => {
    if (e.target === backdrop) close();
  });

  backdrop.querySelector(".app-reset").addEventListener("click", () => {
    prefs = { ...DEFAULTS };
    syncForm();
    applyAppearance(prefs);
    saveAppearance(prefs);
  });

  function setFontSize(nextSize) {
    const clamped = Math.max(12, Math.min(32, Math.round(Number(nextSize) || DEFAULTS.fontSize)));
    prefs = { ...prefs, fontSize: clamped };
    applyAppearance(prefs);
    saveAppearance(prefs);
    syncForm();
    return prefs.fontSize;
  }

  return {
    open() {
      prefs = loadAppearance();
      syncForm();
      backdrop.classList.add("open");
    },
    getFontSize() {
      return prefs.fontSize;
    },
    stepFontSize(delta) {
      return setFontSize(prefs.fontSize + delta);
    },
    resetFontSize() {
      return setFontSize(DEFAULTS.fontSize);
    },
    getUiScale() {
      return clampUiScale(prefs.uiScale);
    },
    stepUiScale(delta) {
      const current = Number(prefs.uiScale) || DEFAULTS.uiScale;
      const next = clampUiScale(current + delta);
      prefs = { ...prefs, uiScale: next };
      applyAppearance(prefs);
      saveAppearance(prefs);
      syncForm();
      return next;
    },
    resetUiScale() {
      prefs = { ...prefs, uiScale: DEFAULTS.uiScale };
      applyAppearance(prefs);
      saveAppearance(prefs);
      syncForm();
      return DEFAULTS.uiScale;
    }
  };
}
