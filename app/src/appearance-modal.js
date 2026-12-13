function formatFontStack(rawFont, fallback) {
const clean = String(rawFont || "").trim().replace(/^["']|["']$/g, "");
if (!clean) return fallback;
const quoted = /\s/.test(clean) ? `"${clean}"` : clean;
return fallback ? `${quoted}, ${fallback}` : quoted;
}

// app/src/appearance-modal.js
// Persistent editor appearance settings (font, size, line-height, width, theme/colors).

const STORAGE_KEY = "paper-studio-appearance";

const DEFAULTS = {
  fontFamily: 'Georgia, "Times New Roman", serif',
  customFont: "",
  fontSize: 16,
  uiScale: 1,
  lineHeight: 1.65,
  maxWidth: 760,
  bgColor: "#ffffff",
  textColor: "#1f2328"
};

const PRESETS = {
  light: { bgColor: "#ffffff", textColor: "#1f2328" },
  sepia: { bgColor: "#f8f4e8", textColor: "#3b3228" },
  dark: { bgColor: "#1e1e1e", textColor: "#d4d4d4" },
  slate: { bgColor: "#0f172a", textColor: "#e2e8f0" }
};

export function loadAppearance() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULTS };
    return { ...DEFAULTS, ...JSON.parse(raw) };
  } catch {
    return { ...DEFAULTS };
  }
}

function isDarkHex(hex) {
  const clean = (hex || "#ffffff").replace("#", "");
  if (clean.length !== 6) return false;
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.5;
}

export function applyAppearance(prefs) {
  const root = document.documentElement.style;
  const family = prefs.customFont && prefs.customFont.trim()
    ? `${prefs.customFont.trim()}, ${prefs.fontFamily}`
    : prefs.fontFamily;

  const dark = isDarkHex(prefs.bgColor);
  const accent = dark ? "#58a6ff" : "#0969da";
  const xref = dark ? "#bc8cff" : "#8250df";
  const math = dark ? "#56d364" : "#116329";

  root.setProperty("--editor-font", family);
  root.setProperty("--editor-size", `${prefs.fontSize}px`);
  const clampedUiScale = Math.max(0.85, Math.min(1.3, Math.round((Number(prefs.uiScale) || 1) * 100) / 100));
  root.setProperty("--ui-scale", String(clampedUiScale));
  root.setProperty("--editor-line-height", String(prefs.lineHeight));
  root.setProperty("--editor-width", `${prefs.maxWidth}px`);
  root.setProperty("--editor-bg", prefs.bgColor);
  root.setProperty("--editor-text", prefs.textColor);

  // Sync chrome (toolbar, sidebar, modals) and highlights to chosen theme
  root.setProperty("--bg", prefs.bgColor);
  root.setProperty("--text", prefs.textColor);
  root.setProperty("--surface", `color-mix(in srgb, ${prefs.bgColor} 92%, ${prefs.textColor})`);
  root.setProperty("--hover-bg", `color-mix(in srgb, ${prefs.bgColor} 84%, ${prefs.textColor})`);
  root.setProperty("--border", `color-mix(in srgb, ${prefs.bgColor} 78%, ${prefs.textColor})`);
  root.setProperty("--muted", `color-mix(in srgb, ${prefs.textColor} 68%, ${prefs.bgColor})`);
  root.setProperty("--accent", accent);
  root.setProperty("--cite-bg", `color-mix(in srgb, ${accent} 16%, transparent)`);
  root.setProperty("--xref-color", xref);
  root.setProperty("--xref-bg", `color-mix(in srgb, ${xref} 16%, transparent)`);
  root.setProperty("--math-color", math);
  root.setProperty("--math-bg", `color-mix(in srgb, ${math} 16%, transparent)`);
  root.setProperty("--code-bg", `color-mix(in srgb, ${prefs.textColor} 9%, transparent)`);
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
        <div class="preset-row">
          <span>Theme Presets:</span>
          <button type="button" data-preset="light">Light</button>
          <button type="button" data-preset="sepia">Sepia</button>
          <button type="button" data-preset="dark">Dark</button>
          <button type="button" data-preset="slate">Slate</button>
        </div>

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
          <input type="range" name="uiScale" min="0.85" max="1.30" step="0.05" />
        </label>

        <label>
          Line Height: <span id="val-lineHeight"></span>
          <input type="range" name="lineHeight" min="1.3" max="2.2" step="0.05" />
        </label>

        <label>
          Column Width: <span id="val-maxWidth"></span>px
          <input type="range" name="maxWidth" min="560" max="1100" step="20" />
        </label>

        <div class="color-row">
          <label>
            Background
            <input type="color" name="bgColor" />
          </label>
          <label>
            Text Color
            <input type="color" name="textColor" />
          </label>
        </div>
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

  function syncForm() {
    form.elements["fontFamily"].value = prefs.fontFamily;
    form.elements["customFont"].value = prefs.customFont;
    const scale = Math.max(0.85, Math.min(1.3, Math.round((Number(prefs.uiScale) || 1) * 100) / 100));
    form.elements["fontSize"].value = prefs.fontSize;
    form.elements["uiScale"].value = scale;
    form.elements["lineHeight"].value = prefs.lineHeight;
    form.elements["maxWidth"].value = prefs.maxWidth;
    form.elements["bgColor"].value = prefs.bgColor;
    form.elements["textColor"].value = prefs.textColor;

    valSize.textContent = prefs.fontSize;
    valUiScale.textContent = Math.round(scale * 100);
    valLH.textContent = Number(prefs.lineHeight).toFixed(2);
    valWidth.textContent = prefs.maxWidth;
  }

  function updateFromForm() {
    prefs = {
      fontFamily: form.elements["fontFamily"].value,
      customFont: form.elements["customFont"].value,
      fontSize: Number(form.elements["fontSize"].value),
      uiScale: Math.round(Number(form.elements["uiScale"].value) * 100) / 100,
      lineHeight: Number(form.elements["lineHeight"].value),
      maxWidth: Number(form.elements["maxWidth"].value),
      bgColor: form.elements["bgColor"].value,
      textColor: form.elements["textColor"].value
    };
    valSize.textContent = prefs.fontSize;
    valUiScale.textContent = Math.round(prefs.uiScale * 100);
    valLH.textContent = prefs.lineHeight.toFixed(2);
    valWidth.textContent = prefs.maxWidth;
    applyAppearance(prefs);
    saveAppearance(prefs);
  }

  form.addEventListener("input", updateFromForm);
  form.addEventListener("change", updateFromForm);

  backdrop.querySelectorAll("[data-preset]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const p = PRESETS[btn.dataset.preset];
      if (!p) return;
      prefs = { ...prefs, ...p };
      syncForm();
      applyAppearance(prefs);
      saveAppearance(prefs);
    });
  });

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
      return Math.max(0.85, Math.min(1.3, Math.round((Number(prefs.uiScale) || 1) * 100) / 100));
    },
    stepUiScale(delta) {
      const current = Number(prefs.uiScale) || DEFAULTS.uiScale;
      const next = Math.max(0.85, Math.min(1.3, Math.round((current + delta) * 100) / 100));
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
