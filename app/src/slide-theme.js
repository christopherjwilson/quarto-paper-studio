// app/src/slide-theme.js
// Reveal.js Theme, Layout, Chrome & CSS Designer for Quarto Paper Studio.

export function createSlideTheme(ctx) {
  const VALID_QUARTO_THEMES = [
    "default", "simple", "sky", "beige", "serif",
    "solarized", "moon", "night", "dracula", "black", "league", "blood"
  ];

  const BUILTIN_PRESETS = {
    "Clean Minimal (Hyperlegible)": {
      theme: "default",
      customColors: true,
      bgColor: "#ffffff",
      bgBlur: "0",
      bgBrightness: "100",
      mainFont: "'Atkinson Hyperlegible', system-ui, sans-serif",
      mainFontSize: "30",
      mainColor: "#1f2937",
      linkColor: "var(--accent, #0969da)",
      headingFont: "'Atkinson Hyperlegible', system-ui, sans-serif",
      slideTitleSize: "46",
      slideTitleColor: "#111827",
      sectionTitleSize: "64",
      sectionTitleColor: "#111827",
      sectionBgColor: "#f8fafc",
      titleSlideTitleColor: "#111827",
      titleSlideSubColor: "#4b5563",
      footerSize: "15",
      footerColor: "#6b7280",
      pageNumSize: "15",
      pageNumColor: "#6b7280",
      customCss: ""
    },
    "Teaching (Hyperlegible Academic)": {
      theme: "default",
      customColors: true,
      bgColor: "#ffffff",
      bgBlur: "0",
      bgBrightness: "100",
      mainFont: "'Atkinson Hyperlegible', system-ui, sans-serif",
      mainFontSize: "30",
      mainColor: "#1e293b",
      linkColor: "#0369a1",
      headingFont: "'Atkinson Hyperlegible', system-ui, sans-serif",
      slideTitleSize: "46",
      slideTitleColor: "#0f172a",
      sectionTitleSize: "64",
      sectionTitleColor: "#ffffff",
      sectionBgColor: "#0f172a",
      titleSlideTitleColor: "#0f172a",
      titleSlideSubColor: "#334155",
      footerSize: "15",
      footerColor: "#475569",
      pageNumSize: "15",
      pageNumColor: "#475569",
      customCss: ".reveal .slides section h2 { border-bottom: 3px solid #0284c7; padding-bottom: 8px; }"
    },
    "Prismark Noir (Dark + Electric Blue)": {
      theme: "default",
      customColors: true,
      bgColor: "#121215",
      bgBlur: "0",
      bgBrightness: "100",
      mainFont: "'Atkinson Hyperlegible', system-ui, sans-serif",
      mainFontSize: "28",
      mainColor: "var(--text, #1f2328)",
      linkColor: "var(--accent, #0969da)",
      headingFont: "'Oswald', 'Impact', 'Atkinson Hyperlegible', sans-serif",
      slideTitleSize: "54",
      slideTitleColor: "#ffffff",
      sectionTitleSize: "74",
      sectionTitleColor: "#ffffff",
      sectionBgColor: "#1d4ed8",
      titleSlideTitleColor: "#ffffff",
      titleSlideSubColor: "var(--accent, #0969da)",
      footerSize: "14",
      footerColor: "var(--muted, #59636e)",
      pageNumSize: "14",
      pageNumColor: "#60a5fa",
      customCss: ".reveal .slides section h1, .reveal .slides section h2 { text-transform: uppercase; letter-spacing: 0.02em; }\n.reveal .slides section strong { color: #facc15; }"
    },
    "Editorial Warm Serif": {
      theme: "default",
      customColors: true,
      bgColor: "#faf7f2",
      bgBlur: "0",
      bgBrightness: "100",
      mainFont: "'Atkinson Hyperlegible', system-ui, sans-serif",
      mainFontSize: "30",
      mainColor: "#292524",
      linkColor: "#b45309",
      headingFont: "Georgia, 'Times New Roman', serif",
      slideTitleSize: "48",
      slideTitleColor: "#1c1917",
      sectionTitleSize: "64",
      sectionTitleColor: "#faf7f2",
      sectionBgColor: "#78350f",
      titleSlideTitleColor: "#1c1917",
      titleSlideSubColor: "#57534e",
      footerSize: "15",
      footerColor: "#78716c",
      pageNumSize: "15",
      pageNumColor: "#78716c",
      customCss: ""
    },
    "Office Blue (Corporate)": {
      theme: "default",
      customColors: true,
      bgColor: "#ffffff",
      bgBlur: "0",
      bgBrightness: "100",
      mainFont: "'Inter', system-ui, -apple-system, sans-serif",
      mainFontSize: "29",
      mainColor: "#1f2a37",
      linkColor: "#2563eb",
      headingFont: "'Inter', system-ui, -apple-system, sans-serif",
      slideTitleSize: "44",
      slideTitleColor: "#0f2a44",
      sectionTitleSize: "62",
      sectionTitleColor: "#ffffff",
      sectionBgColor: "#0f2a44",
      titleSlideTitleColor: "#0f2a44",
      titleSlideSubColor: "#44586e",
      footerSize: "14",
      footerColor: "#64748b",
      pageNumSize: "14",
      pageNumColor: "#2563eb",
      customCss: ".reveal .slides section h2 { border-bottom: 3px solid #2e75b6; padding-bottom: 8px; }\n.reveal blockquote { border-left: 4px solid #2e75b6; }"
    },
    "Swiss Grid (Minimal)": {
      theme: "default",
      customColors: true,
      bgColor: "#ffffff",
      bgBlur: "0",
      bgBrightness: "100",
      mainFont: "'Inter', 'Helvetica Neue', Arial, sans-serif",
      mainFontSize: "29",
      mainColor: "#111111",
      linkColor: "#c40f1d",
      headingFont: "'Inter', 'Helvetica Neue', Arial, sans-serif",
      slideTitleSize: "48",
      slideTitleColor: "#111111",
      sectionTitleSize: "66",
      sectionTitleColor: "#ffffff",
      sectionBgColor: "#111111",
      titleSlideTitleColor: "#111111",
      titleSlideSubColor: "#444444",
      footerSize: "13",
      footerColor: "#666666",
      pageNumSize: "13",
      pageNumColor: "#111111",
      customCss: ".reveal .slides section h2 { border-bottom: 4px solid #e30613; padding-bottom: 8px; letter-spacing: -0.01em; }\n.reveal .slides section h1, .reveal .slides section h2 { font-weight: 700; }"
    },
    "Slate Boardroom (Dark)": {
      theme: "default",
      customColors: true,
      bgColor: "#16202b",
      bgBlur: "0",
      bgBrightness: "100",
      mainFont: "'Inter', system-ui, sans-serif",
      mainFontSize: "28",
      mainColor: "#dbe4ee",
      linkColor: "#7db4e8",
      headingFont: "'Montserrat', 'Inter', system-ui, sans-serif",
      slideTitleSize: "46",
      slideTitleColor: "#ffffff",
      sectionTitleSize: "64",
      sectionTitleColor: "#ffffff",
      sectionBgColor: "#2563eb",
      titleSlideTitleColor: "#ffffff",
      titleSlideSubColor: "#93c5fd",
      footerSize: "14",
      footerColor: "#8fa3b8",
      pageNumSize: "14",
      pageNumColor: "#7db4e8",
      customCss: ".reveal blockquote { border-left: 4px solid #2563eb; }"
    },
    "Banded Teal": {
      theme: "default",
      customColors: true,
      bgColor: "#f7fbfb",
      bgBlur: "0",
      bgBrightness: "100",
      mainFont: "'Inter', system-ui, sans-serif",
      mainFontSize: "29",
      mainColor: "#1e3a3a",
      linkColor: "#0e7c7b",
      headingFont: "'Montserrat', 'Inter', system-ui, sans-serif",
      slideTitleSize: "46",
      slideTitleColor: "#0b3b3c",
      sectionTitleSize: "64",
      sectionTitleColor: "#ffffff",
      sectionBgColor: "#0e7c7b",
      titleSlideTitleColor: "#0b3b3c",
      titleSlideSubColor: "#4a6b6b",
      footerSize: "14",
      footerColor: "#6b8585",
      pageNumSize: "14",
      pageNumColor: "#0e7c7b",
      customCss: ".reveal .slides section h2 { border-bottom: 6px solid #0e7c7b; padding-bottom: 10px; }\n.reveal table th { background: #0e7c7b; color: #ffffff; }"
    },
    "Academic Serif": {
      theme: "default",
      customColors: true,
      bgColor: "#fbf8f1",
      bgBlur: "0",
      bgBrightness: "100",
      mainFont: "'Lora', Georgia, 'Times New Roman', serif",
      mainFontSize: "29",
      mainColor: "#2b2622",
      linkColor: "#7a2e2e",
      headingFont: "'Lora', Georgia, serif",
      slideTitleSize: "46",
      slideTitleColor: "#1d2a4a",
      sectionTitleSize: "64",
      sectionTitleColor: "#fbf8f1",
      sectionBgColor: "#1d2a4a",
      titleSlideTitleColor: "#1d2a4a",
      titleSlideSubColor: "#5a5348",
      footerSize: "14",
      footerColor: "#8a8175",
      pageNumSize: "14",
      pageNumColor: "#7a2e2e",
      customCss: ".reveal .slides section h2 { border-bottom: 1px solid #c9bfae; padding-bottom: 8px; }\n.reveal blockquote { font-style: italic; }"
    },
    "Organic Forest": {
      theme: "default",
      customColors: true,
      bgColor: "#f4f6ee",
      bgBlur: "0",
      bgBrightness: "100",
      mainFont: "'Inter', system-ui, sans-serif",
      mainFontSize: "29",
      mainColor: "#26332a",
      linkColor: "#4d7c0f",
      headingFont: "'Lora', Georgia, serif",
      slideTitleSize: "46",
      slideTitleColor: "#2f4a34",
      sectionTitleSize: "64",
      sectionTitleColor: "#f4f6ee",
      sectionBgColor: "#37503a",
      titleSlideTitleColor: "#2f4a34",
      titleSlideSubColor: "#5c6b5e",
      footerSize: "14",
      footerColor: "#7a8779",
      pageNumSize: "14",
      pageNumColor: "#5b8c5a",
      customCss: ".reveal .slides section h2 { border-bottom: 3px solid #84a98c; padding-bottom: 8px; }"
    },
    "High-Contrast (Accessible)": {
      theme: "default",
      customColors: true,
      bgColor: "#000000",
      bgBlur: "0",
      bgBrightness: "100",
      mainFont: "'Atkinson Hyperlegible', system-ui, sans-serif",
      mainFontSize: "31",
      mainColor: "#ffffff",
      linkColor: "#ffd60a",
      headingFont: "'Atkinson Hyperlegible', system-ui, sans-serif",
      slideTitleSize: "50",
      slideTitleColor: "#ffffff",
      sectionTitleSize: "66",
      sectionTitleColor: "#000000",
      sectionBgColor: "#ffd60a",
      titleSlideTitleColor: "#ffffff",
      titleSlideSubColor: "#ffd60a",
      footerSize: "15",
      footerColor: "#ffffff",
      pageNumSize: "15",
      pageNumColor: "#ffd60a",
      customCss: ".reveal .slides section strong { color: #ffd60a; }\n.reveal a { text-decoration: underline; text-decoration-thickness: 2px; }"
    }
  };

  // Gallery blurbs keyed by built-in preset name (kept outside the preset
  // objects so saved user presets stay pure state with no metadata fields).
  const THEME_BLURBS = {
    "Clean Minimal (Hyperlegible)": "Light, neutral, highly legible — the safe default",
    "Teaching (Hyperlegible Academic)": "Lecture-friendly with a navy section colour",
    "Prismark Noir (Dark + Electric Blue)": "Dark deck with electric-blue accents",
    "Editorial Warm Serif": "Warm ivory paper with serif headlines",
    "Office Blue (Corporate)": "PowerPoint Office-style navy and blue",
    "Swiss Grid (Minimal)": "Helvetica minimalism with a red rule",
    "Slate Boardroom (Dark)": "Dark slate boardroom deck",
    "Banded Teal": "Teal accent band under every title",
    "Academic Serif": "Ivory and navy academic serif",
    "Organic Forest": "Deep green on cream, editorial serif titles",
    "High-Contrast (Accessible)": "Maximum contrast black / white / yellow"
  };

  const DEFAULTS = {
    footer: "",
    slideNumber: "c/t",
    logo: "",
    transition: "none",
    width: "1050",
    height: "700",
    controls: true,
    progress: true,
    center: false,
    scrollable: false,
    chalkboard: false,
    ...BUILTIN_PRESETS["Clean Minimal (Hyperlegible)"],
    customColors: false
  };

  const parseYamlState = (qmdText) => {
    const state = { ...DEFAULTS };
    const fmMatch = qmdText.match(/^---\r?\n([\s\S]*?)\r?\n---/);
    if (!fmMatch) return state;

    const fm = fmMatch[1];
    const revBlockMatch = fm.match(/^\s*revealjs:\s*\r?\n((?:[ \t]+.+\r?\n?)*)/m);
    const revBlock = revBlockMatch ? revBlockMatch[1] : fm;

    const readRev = (k, fb = "") => {
      const m = revBlock.match(new RegExp(`^[ \\t]+${k}:\\s*(.+)$`, "m"));
      return m ? m[1].trim().replace(/^["']|["']$/g, "") : fb;
    };

    const rawTheme = readRev("theme", "default").replace(/^\[|\]$/g, "").split(",")[0].trim();
    state.theme = VALID_QUARTO_THEMES.includes(rawTheme) ? rawTheme : "default";
    state.footer = readRev("footer", "");
    const rawSn = readRev("slide-number", "false");
    state.slideNumber = rawSn === "true" ? "c/t" : rawSn;
    state.logo = readRev("logo", "");
    state.transition = readRev("transition", "none");
    state.width = readRev("width", "1050");
    state.height = readRev("height", "700");
    state.controls = readRev("controls", "true") !== "false";
    state.progress = readRev("progress", "true") !== "false";
    state.center = readRev("center", "false") === "true";
    state.scrollable = readRev("scrollable", "false") === "true";
    state.chalkboard = readRev("chalkboard", "false") === "true";
    return state;
  };

  const parseCssState = (cssText, state) => {
    if (!cssText) return state;
    const metaMatch = cssText.match(/\/\*\s*STUDIO_THEME_JSON:\s*(\{[\s\S]*?\})\s*\*\//);
    if (metaMatch) {
      try {
        const parsed = JSON.parse(metaMatch[1]);
        const yamlTheme = state.theme;
        Object.assign(state, parsed);
        if (yamlTheme) state.theme = yamlTheme;
      } catch {}
    }
    const customMatch = cssText.match(/\/\*\s*STUDIO_CUSTOM_CSS_START\s*\*\/\r?\n?([\s\S]*?)\r?\n?\/\*\s*STUDIO_CUSTOM_CSS_END\s*\*\//);
    if (customMatch) state.customCss = customMatch[1].trim();
    return state;
  };

  const serializeCss = (s) => {
    const jsonMeta = JSON.stringify({
      customColors: Boolean(s.customColors),
      bgColor: s.bgColor,
      bgBlur: s.bgBlur,
      bgBrightness: s.bgBrightness,
      mainFont: s.mainFont,
      mainFontSize: s.mainFontSize,
      mainColor: s.mainColor,
      linkColor: s.linkColor,
      headingFont: s.headingFont,
      slideTitleSize: s.slideTitleSize,
      slideTitleColor: s.slideTitleColor,
      sectionTitleSize: s.sectionTitleSize,
      sectionTitleColor: s.sectionTitleColor,
      sectionBgColor: s.sectionBgColor,
      titleSlideTitleColor: s.titleSlideTitleColor,
      titleSlideSubColor: s.titleSlideSubColor,
      footerSize: s.footerSize,
      footerColor: s.footerColor,
      pageNumSize: s.pageNumSize,
      pageNumColor: s.pageNumColor
    });

    const colorRules = s.customColors ? [
      `:root { --r-background-color: ${s.bgColor}; --r-main-font: ${s.mainFont}; --r-main-font-size: ${s.mainFontSize}px; --r-main-color: ${s.mainColor}; --r-link-color: ${s.linkColor}; --r-heading-font: ${s.headingFont}; --r-heading-color: ${s.slideTitleColor}; }`,
      `.reveal, .reveal-viewport { background-color: ${s.bgColor} !important; font-family: ${s.mainFont} !important; font-size: ${s.mainFontSize}px !important; color: ${s.mainColor} !important; }`,
      `.reveal .slides section { color: ${s.mainColor}; font-size: ${s.mainFontSize}px; }`,
      `.reveal .slides section h2 { font-family: ${s.headingFont} !important; font-size: ${s.slideTitleSize}px !important; color: ${s.slideTitleColor} !important; }`,
      `.reveal .slides section.title-slide h1, .reveal .slides section:not(#title-slide):has(> h1:only-child) h1 { font-family: ${s.headingFont} !important; font-size: ${s.sectionTitleSize}px !important; color: ${s.sectionTitleColor} !important; }`,
      s.sectionBgColor ? `.reveal .slides section.title-slide, .reveal .slides section:not(#title-slide):has(> h1:only-child) { background-color: ${s.sectionBgColor} !important; }` : "",
      `#title-slide .title { color: ${s.titleSlideTitleColor} !important; font-family: ${s.headingFont} !important; }`,
      `#title-slide .subtitle, #title-slide .author, #title-slide .institute, #title-slide .date { color: ${s.titleSlideSubColor} !important; }`,
      `.reveal a { color: ${s.linkColor} !important; }`,
      `.reveal .footer, .reveal .footer p { font-size: ${s.footerSize}px !important; color: ${s.footerColor} !important; }`,
      `.reveal .slide-number, .reveal .slide-number a { font-size: ${s.pageNumSize}px !important; color: ${s.pageNumColor} !important; }`
    ] : [
      s.mainFont ? `.reveal, .reveal-viewport { font-family: ${s.mainFont}; }` : "",
      s.headingFont ? `.reveal h1, .reveal h2, .reveal h3 { font-family: ${s.headingFont}; }` : ""
    ];

    return [
      `/* STUDIO_THEME_JSON: ${jsonMeta} */`,
      `@import url('https://fonts.googleapis.com/css2?family=Atkinson+Hyperlegible:ital,wght@0,400;0,700;1,400;1,700&family=Oswald:wght@600;700&family=Inter:wght@400;600;700&family=Montserrat:wght@600;700;800&family=Lora:ital,wght@0,400;0,600;0,700;1,400&display=swap');`,
      ...colorRules,
      `.reveal .backgrounds .slide-background-content { filter: blur(${s.bgBlur || 0}px) brightness(${s.bgBrightness || 100}%) !important; ${Number(s.bgBlur) > 0 ? "transform: scale(1.04);" : ""} }`,
      `.reveal .slides section .mermaid svg { max-width: 100%; height: auto; overflow: visible !important; }`,
      `.reveal .slides section .mermaid .node foreignObject { overflow: visible !important; }`,
      `.reveal .slides section .mermaid .nodeLabel, .reveal .slides section .mermaid foreignObject div { font-family: "trebuchet ms", verdana, arial, sans-serif !important; font-size: 15px !important; line-height: 1.25 !important; letter-spacing: normal !important; padding: 2px 6px; }`,
      `/* STUDIO_CUSTOM_CSS_START */`,
      s.customCss || "",
      `/* STUDIO_CUSTOM_CSS_END */`
    ].filter(Boolean).join("\n") + "\n";
  };

  const escapeYamlStr = (v) => `"${String(v).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

  const updateFrontmatter = (qmdText, state) => {
    const fmMatch = qmdText.match(/^---\r?\n([\s\S]*?)\r?\n---([\s\S]*)$/);
    let fm = fmMatch ? fmMatch[1] : "format:\n  revealjs:\n    theme: default";
    const body = fmMatch ? fmMatch[2] : `\n\n${qmdText}`;

    const revKeys = ["theme", "css", "footer", "slide-number", "logo", "transition", "width", "height", "controls", "progress", "center", "scrollable", "chalkboard"];
    for (const rk of revKeys) fm = fm.replace(new RegExp(`^  ${rk}:.*\\r?\\n?`, "gm"), "");

    if (/^format:\s*revealjs\s*$/m.test(fm)) {
      fm = fm.replace(/^format:\s*revealjs\s*$/m, "format:\n  revealjs:\n    theme: default");
    } else if (!/^  revealjs:/m.test(fm)) {
      if (/^format:\s*$/m.test(fm)) {
        fm = fm.replace(/^format:\s*$/m, "format:\n  revealjs:\n    theme: default");
      } else {
        fm = `${fm.trimEnd()}\nformat:\n  revealjs:\n    theme: default`;
      }
    }

    const revRegex = /(^  revealjs:\s*\r?\n)((?:    .+\r?\n?)*)/m;
    const revMatch = fm.match(revRegex);
    const revHeader = revMatch ? revMatch[1] : "  revealjs:\n";
    let revBody = revMatch ? revMatch[2] : "";

    const setRev = (key, rawVal, removeIfEmpty = true) => {
      const optRegex = new RegExp(`^    ${key}:.*(?:\\r?\\n      .*)*\\r?\\n?`, "m");
      if (removeIfEmpty && (rawVal === "" || rawVal === null || rawVal === undefined)) {
        revBody = revBody.replace(optRegex, "");
        return;
      }
      const line = `    ${key}: ${rawVal}\n`;
      revBody = optRegex.test(revBody) ? revBody.replace(optRegex, line) : `${revBody.trimEnd()}\n${line}`;
    };

    setRev("theme", VALID_QUARTO_THEMES.includes(state.theme) ? state.theme : "default", false);
    setRev("css", "studio-theme.css", false);
    setRev("logo", state.logo.trim() ? escapeYamlStr(state.logo.trim()) : "", true);
    setRev("footer", state.footer.trim() ? escapeYamlStr(state.footer.trim()) : "", true);
    setRev("slide-number", state.slideNumber && state.slideNumber !== "false" ? escapeYamlStr(state.slideNumber) : "false", false);
    setRev("slide-level", 2, false);
    setRev("transition", state.transition || "none", false);
    setRev("width", Number(state.width) || 1050, false);
    setRev("height", Number(state.height) || 700, false);
    setRev("controls", state.controls ? "true" : "false", false);
    setRev("progress", state.progress ? "true" : "false", false);
    setRev("center", state.center ? "true" : "false", false);
    setRev("scrollable", state.scrollable ? "true" : "false", false);
    setRev("chalkboard", state.chalkboard ? "true" : "", true);

    fm = fm.replace(revRegex, `${revHeader}${revBody.replace(/^\r?\n/, "")}`);
    return `---\n${fm.trim()}\n---${body}`;
  };

  const openEditor = async () => {
    const qmd = ctx.getQmd();
    let existingCss = "";
    let userPresets = {};
    try {
      const [cssRes, preRes] = await Promise.all([
        fetch(`${ctx.API}/theme-css?path=${encodeURIComponent(ctx.getDocPath ? ctx.getDocPath() || "" : "")}`, { cache: "no-store" }),
        fetch(`${ctx.API}/theme-presets`, { cache: "no-store" })
      ]);
      if (cssRes.ok) existingCss = (await cssRes.json()).content || "";
      if (preRes.ok) userPresets = (await preRes.json()).presets || {};
    } catch {}

    const state = parseCssState(existingCss, parseYamlState(qmd));
    document.getElementById("qps-theme-modal")?.remove();

    const overlay = document.createElement("div");
    overlay.id = "qps-theme-modal";
    overlay.style.cssText = "position:fixed;inset:0;background:rgba(15, 23, 42, 0.45);z-index:20060;display:flex;align-items:center;justify-content:center;font-family:system-ui,sans-serif;color:var(--text, #1f2328);";

    const dialog = document.createElement("div");
    dialog.style.cssText = "background:var(--bg, #ffffff);border:1px solid var(--border, #d0d7de);border-radius:calc(12px * var(--ui-scale, 1));width:min(calc(1040px * var(--ui-scale, 1)),95vw);height:min(calc(810px * var(--ui-scale, 1)),94vh);display:flex;flex-direction:column;overflow:hidden;box-shadow:0 16px 48px rgba(0,0,0,0.6);font-size:calc(12px * var(--ui-scale, 1));";

    const topBar = document.createElement("div");
    topBar.style.cssText = "display:flex;justify-content:space-between;align-items:center;padding:calc(12px * var(--ui-scale, 1)) calc(16px * var(--ui-scale, 1));background:var(--surface, #f6f8fa);border-bottom:1px solid var(--border, #d0d7de);";
    topBar.innerHTML = '<strong style="font-size:calc(14px * var(--ui-scale, 1));">Slide Theme, Layout &amp; Chrome Designer</strong>';

    const topBtns = document.createElement("div");
    topBtns.style.cssText = "display:flex;gap:calc(8px * var(--ui-scale, 1));";
    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.textContent = "Cancel";
    cancelBtn.style.cssText = "background:var(--surface, #f6f8fa);color:var(--text, #1f2328);border:1px solid var(--border, #d0d7de);border-radius:calc(6px * var(--ui-scale, 1));padding:calc(6px * var(--ui-scale, 1)) calc(12px * var(--ui-scale, 1));cursor:pointer;";
    const saveBtn = document.createElement("button");
    saveBtn.type = "button";
    saveBtn.textContent = "Apply & Save Theme";
    saveBtn.style.cssText = "background:var(--accent, #0969da);color:#fff;border:none;border-radius:calc(6px * var(--ui-scale, 1));padding:calc(6px * var(--ui-scale, 1)) calc(14px * var(--ui-scale, 1));cursor:pointer;font-weight:600;";
    topBtns.append(cancelBtn, saveBtn);
    topBar.appendChild(topBtns);

    const presetBar = document.createElement("div");
    presetBar.style.cssText = "display:flex;flex-wrap:wrap;gap:calc(8px * var(--ui-scale, 1));align-items:center;padding:calc(8px * var(--ui-scale, 1)) calc(16px * var(--ui-scale, 1));background:var(--surface, #f6f8fa);border-bottom:1px solid var(--border, #d0d7de);";
    const presetSel = document.createElement("select");
    presetSel.style.cssText = "background:var(--surface, #f6f8fa);color:var(--text, #1f2328);border:1px solid var(--border, #d0d7de);border-radius:calc(5px * var(--ui-scale, 1));padding:calc(4px * var(--ui-scale, 1)) calc(8px * var(--ui-scale, 1));min-width:calc(230px * var(--ui-scale, 1));";
    // Built-in presets live in the visual gallery below; this select is
    // only for the user's own saved presets.
    const refreshPresets = (selected = "") => {
      presetSel.innerHTML = '<option value="">-- Saved presets --</option>';
      Object.keys(userPresets).forEach((name) => {
        const o = document.createElement("option");
        o.value = `user:${name}`;
        o.textContent = `${name} (Saved)`;
        if (selected === o.value) o.selected = true;
        presetSel.appendChild(o);
      });
    };
    refreshPresets();

    const savePresetBtn = document.createElement("button");
    savePresetBtn.type = "button";
    savePresetBtn.textContent = "+ Save as Preset";
    savePresetBtn.style.cssText = "background:var(--success, #1a7f37);color:#fff;border:none;border-radius:calc(5px * var(--ui-scale, 1));padding:calc(5px * var(--ui-scale, 1)) calc(10px * var(--ui-scale, 1));cursor:pointer;font-size:calc(11px * var(--ui-scale, 1));font-weight:600;";

    const delPresetBtn = document.createElement("button");
    delPresetBtn.type = "button";
    delPresetBtn.textContent = "Delete Preset";
    delPresetBtn.style.cssText = "background:var(--danger, #b42318);color:#fff;border:none;border-radius:calc(5px * var(--ui-scale, 1));padding:calc(5px * var(--ui-scale, 1)) calc(10px * var(--ui-scale, 1));cursor:pointer;font-size:calc(11px * var(--ui-scale, 1));display:none;";

    presetBar.append("Your presets:", presetSel, savePresetBtn, delPresetBtn);

    const tabBar = document.createElement("div");
    tabBar.style.cssText = "display:flex;gap:calc(4px * var(--ui-scale, 1));padding:calc(8px * var(--ui-scale, 1)) calc(16px * var(--ui-scale, 1)) 0;background:var(--bg, #ffffff);border-bottom:1px solid var(--border, #d0d7de);";
    let activeTab = "chrome";
    const tabButtons = {};
    [
      ["chrome", "1. Base Theme, Logo & Layout (YAML)"],
      ["typography", "2. Custom Colors & Typography (CSS)"],
      ["custom", "3. Raw Custom CSS"]
    ].forEach(([id, label]) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = label;
      btn.style.cssText = "padding:calc(8px * var(--ui-scale, 1)) calc(12px * var(--ui-scale, 1));border:1px solid var(--border, #d0d7de);border-bottom:none;border-radius:calc(8px * var(--ui-scale, 1)) calc(8px * var(--ui-scale, 1)) 0 0;cursor:pointer;font-size:calc(12px * var(--ui-scale, 1));font-weight:600;";
      btn.onclick = () => { activeTab = id; renderTab(); };
      tabButtons[id] = btn;
      tabBar.appendChild(btn);
    });

    const body = document.createElement("div");
    body.style.cssText = "display:grid;grid-template-columns:1.25fr 0.75fr;flex:1;overflow:hidden;";
    const leftPane = document.createElement("div");
    leftPane.style.cssText = "padding:calc(16px * var(--ui-scale, 1));overflow-y:auto;border-right:1px solid var(--border, #d0d7de);display:flex;flex-direction:column;gap:calc(10px * var(--ui-scale, 1));";
    const rightPane = document.createElement("div");
    rightPane.style.cssText = "padding:calc(16px * var(--ui-scale, 1));display:flex;flex-direction:column;gap:calc(12px * var(--ui-scale, 1));background:var(--bg, #ffffff);overflow-y:auto;";

    const previewFrame = document.createElement("div");
    previewFrame.style.cssText = "border-radius:calc(8px * var(--ui-scale, 1));border:1px solid var(--border, #d0d7de);padding:calc(18px * var(--ui-scale, 1));min-height:calc(220px * var(--ui-scale, 1));display:flex;flex-direction:column;justify-content:space-between;box-shadow:0 8px 24px rgba(0,0,0,0.4);";
    const sectionPreviewFrame = document.createElement("div");
    sectionPreviewFrame.style.cssText = "border-radius:calc(8px * var(--ui-scale, 1));border:1px solid var(--border, #d0d7de);padding:calc(18px * var(--ui-scale, 1));min-height:calc(105px * var(--ui-scale, 1));display:flex;align-items:center;justify-content:center;text-align:center;";

    const BASE_PALETTES = {
      default: { bg: "#ffffff", fg: "#191919", h: "#191919", link: "#2a76dd" },
      simple: { bg: "#ffffff", fg: "#000000", h: "#000000", link: "#00008b" },
      sky: { bg: "#f7fbfc", fg: "#333333", h: "#333333", link: "#3b759e" },
      beige: { bg: "#f7f2d3", fg: "#333333", h: "#333333", link: "#8b743d" },
      serif: { bg: "#f0f1eb", fg: "#000000", h: "#383d3d", link: "#51483d" },
      solarized: { bg: "#fdf6e3", fg: "#657b83", h: "#586e75", link: "#268bd2" },
      moon: { bg: "#002b36", fg: "#93a1a1", h: "#eee8d5", link: "#268bd2" },
      night: { bg: "#111111", fg: "#eeeeee", h: "#eeeeee", link: "#e7ad52" },
      dracula: { bg: "#282a36", fg: "#f8f8f2", h: "#bd93f9", link: "#ff79c6" },
      black: { bg: "#191919", fg: "#ffffff", h: "#ffffff", link: "#42affa" },
      league: { bg: "#2b2b2b", fg: "#eeeeee", h: "#eeeeee", link: "#13daec" },
      blood: { bg: "#222222", fg: "#eeeeee", h: "#eeeeee", link: "#a23333" }
    };

    // --- Built-in theme gallery (PowerPoint-style cards) ---
    // Each card is a mini slide mock in the preset's own colors/fonts.
    // Clicking deep-copies the preset into `state` and re-renders; the
    // active card is whichever preset currently matches `state` exactly
    // (manual edits in the tabs clear the match, like PowerPoint's Custom).
    const themeMatchesState = (preset) =>
      Object.keys(preset).every((k) => String(state[k] ?? "") === String(preset[k] ?? ""));

    function updateGalleryHighlight() {
      galleryEl.querySelectorAll(".qps-theme-card").forEach((card) => {
        const preset = BUILTIN_PRESETS[card.dataset.themeName];
        card.classList.toggle("is-active", Boolean(preset && themeMatchesState(preset)));
      });
    }

    const galleryWrap = document.createElement("div");
    galleryWrap.style.cssText = "padding:calc(10px * var(--ui-scale, 1)) calc(16px * var(--ui-scale, 1)) calc(12px * var(--ui-scale, 1));background:var(--bg, #ffffff);border-bottom:1px solid var(--border, #d0d7de);";
    const galleryHead = document.createElement("div");
    galleryHead.style.cssText = "display:flex;align-items:baseline;gap:calc(10px * var(--ui-scale, 1));margin-bottom:calc(8px * var(--ui-scale, 1));";
    galleryHead.innerHTML = '<strong style="font-size:calc(12px * var(--ui-scale, 1));">Built-in themes</strong><span style="color:var(--muted, #59636e);font-size:calc(11px * var(--ui-scale, 1));">Click a theme to apply it, then fine-tune in the tabs below. The strip at the bottom of each card shows its section-slide colour.</span>';
    const galleryEl = document.createElement("div");
    galleryEl.className = "qps-theme-gallery";
    Object.keys(BUILTIN_PRESETS).forEach((name) => {
      const p = BUILTIN_PRESETS[name];
      const base = BASE_PALETTES[p.theme] || BASE_PALETTES.default;
      const bg = p.customColors ? p.bgColor : base.bg;
      const fg = p.customColors ? p.mainColor : base.fg;
      const h = p.customColors ? p.slideTitleColor : base.h;
      const link = p.customColors ? p.linkColor : base.link;
      const sectionBg = p.customColors ? p.sectionBgColor : base.bg;
      const card = document.createElement("button");
      card.type = "button";
      card.className = "qps-theme-card";
      card.dataset.themeName = name;
      card.title = THEME_BLURBS[name] || name;
      card.innerHTML = `
        <span class="qps-theme-card-slide" style="background:${bg};color:${fg};font-family:${p.mainFont};">
          <span class="qps-theme-card-title" style="font-family:${p.headingFont};color:${h};">Slide Title</span>
          <span class="qps-theme-card-body">&bull; Bullet text<br>&bull; <span style="color:${link};text-decoration:underline;">Accent link</span></span>
          <span class="qps-theme-card-sectionbar" style="background:${sectionBg};"></span>
        </span>
        <span class="qps-theme-card-name">${name}</span>`;
      card.onclick = () => {
        Object.assign(state, JSON.parse(JSON.stringify(p)));
        presetSel.value = "";
        delPresetBtn.style.display = "none";
        renderTab();
      };
      galleryEl.appendChild(card);
    });
    galleryWrap.append(galleryHead, galleryEl);

    const updateLivePreview = () => {
      const base = BASE_PALETTES[state.theme] || BASE_PALETTES.default;
      const activeBg = state.customColors ? state.bgColor : base.bg;
      const activeFg = state.customColors ? state.mainColor : base.fg;
      const activeH = state.customColors ? state.slideTitleColor : base.h;
      const activeLink = state.customColors ? state.linkColor : base.link;

      previewFrame.style.background = activeBg;
      previewFrame.style.fontFamily = state.mainFont;
      previewFrame.style.color = activeFg;

      const slideH2Px = Math.round((Number(state.slideTitleSize) || 46) * 0.45);
      const bodyPx = Math.round((Number(state.mainFontSize) || 30) * 0.45);

      previewFrame.innerHTML = `
        <div>
          <div style="font-family:${state.headingFont};font-size:${slideH2Px}px;font-weight:700;color:${activeH};margin-bottom:calc(10px * var(--ui-scale, 1));">
            Content Slide Title (##)
          </div>
          <ul style="margin:0;padding-left:calc(20px * var(--ui-scale, 1));font-size:${bodyPx}px;line-height:1.45;">
            <li>Regular slide bullet text</li>
            <li>Highlight with <span style="color:${activeLink};text-decoration:underline;">accent link</span></li>
          </ul>
        </div>
        <div style="display:flex;justify-content:space-between;align-items:center;margin-top:calc(16px * var(--ui-scale, 1));padding-top:calc(8px * var(--ui-scale, 1));border-top:1px solid rgba(128,128,128,0.25);font-size:calc(11px * var(--ui-scale, 1));">
          <span style="color:${state.customColors ? state.footerColor : activeFg};">${state.footer || "(No footer)"}</span>
          <span style="color:${state.customColors ? state.pageNumColor : activeLink};font-family:monospace;">${state.logo ? `[Logo: ${state.logo}] ` : ""}${state.slideNumber === "false" ? "" : (state.slideNumber === "c" ? "2" : "2 / 10")}</span>
        </div>
      `;

      sectionPreviewFrame.style.background = (state.customColors && state.sectionBgColor) ? state.sectionBgColor : activeBg;
      const secH1Px = Math.round((Number(state.sectionTitleSize) || 64) * 0.45);
      sectionPreviewFrame.innerHTML = `
        <div style="font-family:${state.headingFont};font-size:${secH1Px}px;font-weight:700;color:${state.customColors ? state.sectionTitleColor : activeH};">
          Section Header (#)
        </div>
      `;
      updateGalleryHighlight();
    };

    const makeRow = (labelText, controlEl) => {
      const row = document.createElement("div");
      row.style.cssText = "display:grid;grid-template-columns:calc(195px * var(--ui-scale, 1)) 1fr;gap:calc(10px * var(--ui-scale, 1));align-items:center;background:var(--surface, #f6f8fa);padding:calc(8px * var(--ui-scale, 1)) calc(10px * var(--ui-scale, 1));border-radius:calc(6px * var(--ui-scale, 1));";
      const lbl = document.createElement("label");
      lbl.textContent = labelText;
      lbl.style.cssText = "color:var(--text, #1f2328);font-weight:500;";
      row.append(lbl, controlEl);
      return row;
    };

    const makeTextInput = (key, placeholder = "") => {
      const inp = document.createElement("input");
      inp.type = "text";
      inp.value = state[key] || "";
      inp.placeholder = placeholder;
      inp.style.cssText = "background:var(--bg, #ffffff);color:var(--text, #1f2328);border:1px solid var(--border, #d0d7de);border-radius:calc(4px * var(--ui-scale, 1));padding:calc(5px * var(--ui-scale, 1)) calc(8px * var(--ui-scale, 1));font-size:calc(12px * var(--ui-scale, 1));width:100%;box-sizing:border-box;";
      inp.oninput = () => { state[key] = inp.value; updateLivePreview(); };
      return inp;
    };

    const makeSelect = (key, options, onCustom = null) => {
      const sel = document.createElement("select");
      sel.style.cssText = "background:var(--bg, #ffffff);color:var(--text, #1f2328);border:1px solid var(--border, #d0d7de);border-radius:calc(4px * var(--ui-scale, 1));padding:calc(5px * var(--ui-scale, 1)) calc(8px * var(--ui-scale, 1));font-size:calc(12px * var(--ui-scale, 1));width:100%;";
      options.forEach(([v, t]) => {
        const o = document.createElement("option");
        o.value = v;
        o.textContent = t;
        if (String(state[key]) === String(v)) o.selected = true;
        sel.appendChild(o);
      });
      sel.onchange = () => {
        state[key] = sel.value;
        if (onCustom) onCustom(sel.value);
        updateLivePreview();
      };
      return sel;
    };

    const makeCheckbox = (key, desc) => {
      const wrap = document.createElement("label");
      wrap.style.cssText = "display:flex;align-items:center;gap:calc(8px * var(--ui-scale, 1));cursor:pointer;";
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = Boolean(state[key]);
      cb.onchange = () => { state[key] = cb.checked; updateLivePreview(); };
      const span = document.createElement("span");
      span.textContent = desc;
      span.style.color = "var(--muted, #59636e)";
      wrap.append(cb, span);
      return wrap;
    };

    const makeColorAndSize = (colorKey, sizeKey, minPx, maxPx) => {
      const wrap = document.createElement("div");
      wrap.style.cssText = "display:flex;align-items:center;gap:calc(10px * var(--ui-scale, 1));";
      const picker = document.createElement("input");
      picker.type = "color";
      picker.value = state[colorKey] || "#111827";
      picker.style.cssText = "width:calc(32px * var(--ui-scale, 1));height:calc(26px * var(--ui-scale, 1));border:none;background:none;cursor:pointer;padding:0;";
      picker.oninput = () => { state.customColors = true; state[colorKey] = picker.value; updateLivePreview(); };
      wrap.appendChild(picker);

      if (sizeKey) {
        const slider = document.createElement("input");
        slider.type = "range";
        slider.min = String(minPx);
        slider.max = String(maxPx);
        slider.value = String(state[sizeKey] || minPx);
        slider.style.cssText = "flex:1;cursor:pointer;";
        const badge = document.createElement("span");
        badge.textContent = `${slider.value}px`;
        badge.style.cssText = "font-family:monospace;color:var(--accent, #0969da);min-width:calc(42px * var(--ui-scale, 1));text-align:right;";
        slider.oninput = () => {
          state.customColors = true;
          state[sizeKey] = slider.value;
          badge.textContent = `${slider.value}px`;
          updateLivePreview();
        };
        wrap.append(slider, badge);
      }
      return wrap;
    };

    const FONT_CHOICES = [
      ["'Atkinson Hyperlegible', system-ui, sans-serif", "Atkinson Hyperlegible (Accessible)"],
      ["system-ui, -apple-system, sans-serif", "System Sans (Clean Modern)"],
      ["'Inter', system-ui, -apple-system, sans-serif", "Inter (Corporate / Office)"],
      ["'Montserrat', 'Inter', system-ui, sans-serif", "Montserrat (Display Sans)"],
      ["'Oswald', 'Impact', 'Atkinson Hyperlegible', sans-serif", "Oswald Display (Bold Condensed)"],
      ["'Inter', 'Helvetica Neue', Arial, sans-serif", "Helvetica / Arial"],
      ["'Lora', Georgia, serif", "Lora (Editorial Serif)"],
      ["Georgia, 'Times New Roman', serif", "Georgia (Academic Serif)"],
      ["'Fira Code', 'JetBrains Mono', monospace", "Monospace"]
    ];

    const renderTab = () => {
      Object.entries(tabButtons).forEach(([id, btn]) => {
        const isAct = id === activeTab;
        btn.style.background = isAct ? "var(--accent, #0969da)" : "var(--surface, #f6f8fa)";
        btn.style.color = isAct ? "#fff" : "var(--muted, #59636e)";
      });
      leftPane.innerHTML = "";

      if (activeTab === "chrome") {
        leftPane.appendChild(makeRow("Base Quarto Theme", makeSelect("theme", [
          ["default", "Default"], ["simple", "Simple"], ["sky", "Sky"], ["beige", "Beige"],
          ["serif", "Serif"], ["solarized", "Solarized"], ["moon", "Moon (Dark)"],
          ["night", "Night (Dark)"], ["dracula", "Dracula (Dark)"], ["black", "Black"],
          ["league", "League"], ["blood", "Blood"]
        ], () => { state.customColors = false; })));

        leftPane.appendChild(makeRow("Override Base Colors", makeCheckbox("customColors", "Use Tab 2 custom color palette instead of base theme")));

        // Corner Logo + Upload
        const logoWrap = document.createElement("div");
        logoWrap.style.cssText = "display:flex;gap:calc(6px * var(--ui-scale, 1));align-items:center;";
        const logoInp = makeTextInput("logo", "e.g., assets/logo.png");
        const logoUpBtn = document.createElement("button");
        logoUpBtn.type = "button";
        logoUpBtn.textContent = "Upload...";
        logoUpBtn.style.cssText = "background:var(--surface, #f6f8fa);color:var(--text, #1f2328);border:1px solid var(--border, #d0d7de);border-radius:calc(4px * var(--ui-scale, 1));padding:calc(5px * var(--ui-scale, 1)) calc(9px * var(--ui-scale, 1));cursor:pointer;white-space:nowrap;";
        const logoFile = document.createElement("input");
        logoFile.type = "file";
        logoFile.accept = "image/*";
        logoFile.style.display = "none";
        logoUpBtn.onclick = () => logoFile.click();
        logoFile.onchange = () => {
          const f = logoFile.files?.[0];
          if (!f) return;
          const r = new FileReader();
          r.onload = async () => {
            const b64 = String(r.result).split(",")[1];
            const res = await fetch(`${ctx.API}/slide/upload-asset`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ filename: f.name, data_base64: b64 })
            });
            if (res.ok) {
              const d = await res.json();
              state.logo = d.path;
              logoInp.value = d.path;
              updateLivePreview();
            }
          };
          r.readAsDataURL(f);
        };
        logoWrap.append(logoInp, logoUpBtn, logoFile);
        leftPane.appendChild(makeRow("Corner Logo", logoWrap));

        leftPane.appendChild(makeRow("Footer Text", makeTextInput("footer", "e.g., Course Name • Lecture 1")));
        leftPane.appendChild(makeRow("Page Numbers", makeSelect("slideNumber", [
          ["c/t", "Current / Total (e.g., 2 / 15)"],
          ["c", "Current Slide Only (e.g., 2)"],
          ["h.v", "Horizontal.Vertical (e.g., 2.1)"],
          ["false", "Hidden (Off)"]
        ])));
        leftPane.appendChild(makeRow("Slide Transition", makeSelect("transition", [
          ["none", "None (Instant)"], ["fade", "Fade"], ["slide", "Slide"],
          ["convex", "Convex"], ["concave", "Concave"], ["zoom", "Zoom"]
        ])));
        leftPane.appendChild(makeRow("Canvas Size Preset", makeSelect("width", [
          ["1050", "Standard 16:10 (1050 × 700)"],
          ["1920", "Widescreen Full HD (1920 × 1080)"],
          ["1280", "Widescreen HD (1280 × 720)"]
        ], (w) => { state.height = w === "1920" ? "1080" : w === "1280" ? "720" : "700"; })));
        leftPane.appendChild(makeRow("Navigation Arrows", makeCheckbox("controls", "Show bottom-right navigation arrows")));
        leftPane.appendChild(makeRow("Progress Bar", makeCheckbox("progress", "Show thin progress bar at bottom")));
        leftPane.appendChild(makeRow("Vertical Centering", makeCheckbox("center", "Vertically center slide content")));
        leftPane.appendChild(makeRow("Scrollable Overflow", makeCheckbox("scrollable", "Allow vertical scrolling on dense slides")));
        leftPane.appendChild(makeRow("Chalkboard Tools", makeCheckbox("chalkboard", "Enable Reveal.js chalkboard drawing tools")));
      } else if (activeTab === "typography") {
        const makeSliderOnly = (key, minV, maxV, stepV, unit) => {
          const wrap = document.createElement("div");
          wrap.style.cssText = "display:flex;align-items:center;gap:calc(10px * var(--ui-scale, 1));";
          const s = document.createElement("input");
          s.type = "range";
          s.min = String(minV);
          s.max = String(maxV);
          s.step = String(stepV);
          s.value = String(state[key] ?? minV);
          s.style.cssText = "flex:1;cursor:pointer;";
          const b = document.createElement("span");
          b.textContent = `${s.value}${unit}`;
          b.style.cssText = "font-family:monospace;color:var(--accent, #0969da);min-width:calc(46px * var(--ui-scale, 1));text-align:right;";
          s.oninput = () => { state[key] = s.value; b.textContent = `${s.value}${unit}`; updateLivePreview(); };
          wrap.append(s, b);
          return wrap;
        };

        leftPane.appendChild(makeRow("Enable Custom Colors", makeCheckbox("customColors", "Override base theme colors with palette below")));
        leftPane.appendChild(makeRow("Slide Background Color", makeColorAndSize("bgColor", null)));
        leftPane.appendChild(makeRow("Bg Image Blur (Global)", makeSliderOnly("bgBlur", 0, 24, 1, "px")));
        leftPane.appendChild(makeRow("Bg Brightness (Global)", makeSliderOnly("bgBrightness", 20, 160, 5, "%")));
        leftPane.appendChild(makeRow("Body Font Family", makeSelect("mainFont", FONT_CHOICES)));
        leftPane.appendChild(makeRow("Body Color & Size", makeColorAndSize("mainColor", "mainFontSize", 18, 52)));
        leftPane.appendChild(makeRow("Heading Font Family", makeSelect("headingFont", FONT_CHOICES)));
        leftPane.appendChild(makeRow("Slide Title (##) Style", makeColorAndSize("slideTitleColor", "slideTitleSize", 28, 84)));
        leftPane.appendChild(makeRow("Section Title (#) Style", makeColorAndSize("sectionTitleColor", "sectionTitleSize", 36, 110)));
        leftPane.appendChild(makeRow("Section Slide Bg", makeColorAndSize("sectionBgColor", null)));
        leftPane.appendChild(makeRow("Title Slide Title", makeColorAndSize("titleSlideTitleColor", null)));
        leftPane.appendChild(makeRow("Title Slide Subtitle", makeColorAndSize("titleSlideSubColor", null)));
        leftPane.appendChild(makeRow("Links & Accents", makeColorAndSize("linkColor", null)));
        leftPane.appendChild(makeRow("Footer Color & Size", makeColorAndSize("footerColor", "footerSize", 10, 28)));
        leftPane.appendChild(makeRow("Page Count Style", makeColorAndSize("pageNumColor", "pageNumSize", 10, 28)));
      } else if (activeTab === "custom") {
        const cssArea = document.createElement("textarea");
        cssArea.value = state.customCss || "";
        cssArea.placeholder = ".reveal .slides section ul li { margin-bottom: 12px; }";
        cssArea.style.cssText = "flex:1;min-height:calc(360px * var(--ui-scale, 1));background:var(--bg, #ffffff);color:var(--text, #1f2328);border:1px solid var(--border, #d0d7de);border-radius:calc(6px * var(--ui-scale, 1));padding:calc(10px * var(--ui-scale, 1));font-family:monospace;font-size:calc(12px * var(--ui-scale, 1));line-height:1.5;resize:none;";
        cssArea.oninput = () => { state.customCss = cssArea.value; updateGalleryHighlight(); };
        leftPane.appendChild(cssArea);
      }
      updateLivePreview();
    };

    presetSel.onchange = () => {
      const v = presetSel.value;
      delPresetBtn.style.display = v.startsWith("user:") ? "inline-block" : "none";
      if (!v.startsWith("user:")) return;
      Object.assign(state, JSON.parse(JSON.stringify(userPresets[v.slice(5)])));
      renderTab();
    };

    savePresetBtn.onclick = async () => {
      const name = window.prompt("Preset name:");
      if (!name || !name.trim()) return;
      const clean = name.trim();
      userPresets[clean] = JSON.parse(JSON.stringify(state));
      await fetch(`${ctx.API}/theme-presets`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ presets: userPresets })
      }).catch(() => {});
      refreshPresets(`user:${clean}`);
      delPresetBtn.style.display = "inline-block";
    };

    delPresetBtn.onclick = async () => {
      const v = presetSel.value;
      if (!v.startsWith("user:")) return;
      delete userPresets[v.slice(5)];
      await fetch(`${ctx.API}/theme-presets`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ presets: userPresets })
      }).catch(() => {});
      refreshPresets("");
      delPresetBtn.style.display = "none";
    };

    const metaNote = document.createElement("div");
    metaNote.style.cssText = "background:var(--bg, #ffffff);border:1px solid var(--border, #d0d7de);border-radius:calc(6px * var(--ui-scale, 1));padding:calc(10px * var(--ui-scale, 1));color:var(--muted, #59636e);line-height:1.45;font-size:calc(11px * var(--ui-scale, 1));";
    metaNote.textContent = "Presentation Title, Subtitle, Author, Institute, and Date are managed via the Metadata button in the top bar.";

    rightPane.append("Live Preview", previewFrame, sectionPreviewFrame, metaNote);
    body.append(leftPane, rightPane);
    dialog.append(topBar, presetBar, galleryWrap, tabBar, body);
    overlay.appendChild(dialog);
    document.body.appendChild(overlay);

    cancelBtn.onclick = () => overlay.remove();
    overlay.onclick = (e) => { if (e.target === overlay) overlay.remove(); };
    saveBtn.onclick = async () => {
      saveBtn.textContent = "Saving...";
      const cssOutput = serializeCss(state);
      await fetch(`${ctx.API}/theme-css`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: cssOutput, path: ctx.getDocPath ? ctx.getDocPath() : undefined })
      }).catch(() => {});
      const updatedQmd = updateFrontmatter(ctx.getQmd(), state);
      overlay.remove();
      await ctx.saveQmd(updatedQmd);
    };

    renderTab();
  };

  return { openEditor };
}
