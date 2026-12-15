// app/src/slide-bg.js
// Per-slide Background Designer (Color, Gradient, Image, Video) for Reveal.js Slide Mode.

// Normalize a URL typed/pasted into the background dialog: trim whitespace
// and a matching pair of wrapping quotes (common when copying from a browser).
export function normalizeEnteredUrl(raw) {
  let u = String(raw || "").trim();
  if (u.length >= 2 && ((u.startsWith('"') && u.endsWith('"')) || (u.startsWith("'") && u.endsWith("'")))) {
    u = u.slice(1, -1).trim();
  }
  return u;
}

// archive.org item *pages* (/details/<id>/<file>) are HTML, not media, and
// the site encodes spaces in file names as "+", which a /download/ URL
// treats as a literal plus (404). Rewrite both /details/ and /download/
// file links to the canonical percent-encoded /download/ form.
export function normalizeArchiveUrl(raw) {
  let url;
  try { url = new URL(raw); } catch { return raw; }
  const host = url.hostname.toLowerCase();
  if (host !== "archive.org" && host !== "www.archive.org") return raw;
  const parts = url.pathname.split("/").filter(Boolean);
  if (parts.length < 3 || (parts[0] !== "details" && parts[0] !== "download")) return raw;
  const encoded = parts.slice(2).map((seg) => {
    let decoded = seg.replace(/\+/g, " ");
    try { decoded = decodeURIComponent(decoded); } catch { /* keep the +-as-space form */ }
    return encodeURIComponent(decoded);
  }).join("/");
  return `https://archive.org/download/${encodeURIComponent(parts[1])}/${encoded}${url.search}`;
}

export function normalizeMediaUrl(raw) {
  return normalizeArchiveUrl(normalizeEnteredUrl(raw));
}

function parseStartTime(t) {
  if (!t) return 0;
  if (/^\d+$/.test(t)) return parseInt(t, 10);
  const m = String(t).match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/);
  if (!m) return 0;
  return (parseInt(m[1] || "0", 10) * 3600) + (parseInt(m[2] || "0", 10) * 60) + parseInt(m[3] || "0", 10);
}

// If the URL points at a YouTube/Vimeo/Brightcove *page*, return the embed
// (iframe) URL Reveal needs for a background; direct media files return null.
// Host-based only: a "?v=" query on some other host (e.g. a signed .mp4 URL)
// must not be mistaken for a YouTube watch link.
export function getEmbedUrl(raw) {
  let url;
  try { url = new URL(raw); } catch { return null; }
  const host = url.hostname.toLowerCase().replace(/^www\./, "").replace(/^m\./, "");
  const path = url.pathname;
  const withStart = (embed) => {
    const secs = parseStartTime(url.searchParams.get("t") || url.searchParams.get("start"));
    return secs > 0 ? `${embed}?start=${secs}` : embed;
  };
  if (host === "youtube.com" || host === "youtube-nocookie.com") {
    let id = null;
    if (path === "/watch") id = url.searchParams.get("v");
    else {
      const m = path.match(/^\/(?:embed|shorts|live)\/([\w-]+)/);
      if (m) id = m[1];
    }
    if (!id) return null;
    return withStart(`https://www.youtube.com/embed/${id}`);
  }
  if (host === "youtu.be") {
    const id = path.split("/").filter(Boolean)[0];
    if (!id) return null;
    return withStart(`https://www.youtube.com/embed/${id}`);
  }
  if (host === "vimeo.com" || host === "player.vimeo.com") {
    const m = path.match(/^\/(?:video\/)?(\d+)/);
    if (!m) return null;
    const h = url.searchParams.get("h");
    return `https://player.vimeo.com/video/${m[1]}${h ? `?h=${h}` : ""}`;
  }
  if (host === "players.brightcove.net") return url.href;
  return null;
}

export function createSlideBg(ctx) {
  const parseGradient = (gradStr) => {
    const fallback = { angle: "135", c1: "#1e3a8a", c2: "#7c3aed" };
    if (!gradStr) return fallback;
    const angleM = gradStr.match(/(\d+)deg/);
    const hexes = gradStr.match(/#[0-9a-fA-F]{3,8}/g) || [];
    return {
      angle: angleM ? angleM[1] : fallback.angle,
      c1: hexes[0] || fallback.c1,
      c2: hexes[1] || fallback.c2
    };
  };

  const openEditor = async () => {
    const deck = ctx.getDeck();
    const hIdx = deck && typeof deck.getIndices === "function" ? deck.getIndices().h : 0;
    const onTitleSlide = ctx.hasYamlTitle() && hIdx === 0;
    const qmd = ctx.getQmd();
    const parsedInit = ctx.splitSlides(qmd);
    const contentIdx = ctx.getActiveContentSlideIndex(parsedInit.slides);

    const state = {
      mode: "color",
      color: "#1e293b",
      gradAngle: "135",
      gradC1: "#1e3a8a",
      gradC2: "#7c3aed",
      gradRaw: "",
      imgUrl: "",
      vidUrl: "",
      vidLoop: true,
      vidMuted: true,
      opacity: "1",
      size: "cover"
    };

    const readAttr = (src, key) => {
      if (onTitleSlide) {
        // YAML scalar under title-slide-attributes: double-quoted (the form
        // this editor writes), single-quoted, or bare. Quote-aware so a
        // value containing an apostrophe (e.g. "Jim's … .mp4") isn't truncated.
        const dq = src.match(new RegExp(`data-${key}:\\s*"((?:\\\\.|[^"\\\\])*)"`));
        if (dq) return dq[1].replace(/\\"/g, '"').replace(/\\\\/g, "\\").trim();
        const sq = src.match(new RegExp(`data-${key}:\\s*'((?:''|[^'])*)'`));
        if (sq) return sq[1].replace(/''/g, "'").trim();
        const bare = src.match(new RegExp(`data-${key}:\\s*([^\\r\\n]+)`));
        return bare ? bare[1].trim().replace(/,$/, "") : "";
      }
      const m = src.match(new RegExp(`${key}="([^"]*)"`));
      return m ? m[1].trim() : "";
    };

    const sourceStr = onTitleSlide ? qmd : ((parsedInit.slides[contentIdx] || "").split(/\r?\n/)[0] || "");
    const curColor = readAttr(sourceStr, "background-color");
    const curGrad = readAttr(sourceStr, "background-gradient");
    const curImg = readAttr(sourceStr, "background-image");
    const curVid = readAttr(sourceStr, "background-video");
    const curIframe = readAttr(sourceStr, "background-iframe");
    const curOp = readAttr(sourceStr, "background-opacity");
    const curSize = readAttr(sourceStr, "background-size");

    if (curOp) state.opacity = curOp;
    if (curSize) state.size = curSize;
    // Reveal keys loop/muted off attribute *presence*, and this editor now
    // only writes them when true — so absence (or a legacy ="false") = off.
    const curVidLoop = readAttr(sourceStr, "background-video-loop");
    const curVidMuted = readAttr(sourceStr, "background-video-muted");

    const imgIsGrad = curImg && /gradient\(/i.test(curImg);
    if (curVid || curIframe) {
      state.mode = "video";
      state.vidUrl = curVid || curIframe;
      state.vidLoop = curVidLoop === "true";
      state.vidMuted = curVidMuted === "true";
    }
    else if (curGrad || imgIsGrad) {
      const gradVal = curGrad || curImg;
      state.mode = "gradient";
      state.gradRaw = gradVal;
      const g = parseGradient(gradVal);
      state.gradAngle = g.angle;
      state.gradC1 = g.c1;
      state.gradC2 = g.c2;
    } else if (curImg) { state.mode = "image"; state.imgUrl = curImg; }
    else if (curColor) {
      state.mode = "color";
      state.color = curColor;
    } else {
      state.mode = "image";
    }

    document.getElementById("qps-slide-bg-modal")?.remove();
    const overlay = document.createElement("div");
    overlay.id = "qps-slide-bg-modal";
    overlay.style.cssText = "position:fixed;inset:0;background:rgba(15, 23, 42, 0.45);z-index:20065;display:flex;align-items:center;justify-content:center;font-family:system-ui,sans-serif;color:var(--text, #1f2328);";

    const dialog = document.createElement("div");
    dialog.style.cssText = "background:var(--bg, #ffffff);border:1px solid var(--border, #d0d7de);border-radius:calc(12px * var(--ui-scale, 1));width:min(calc(520px * var(--ui-scale, 1)),94vw);padding:calc(18px * var(--ui-scale, 1));display:flex;flex-direction:column;gap:calc(14px * var(--ui-scale, 1));box-shadow:0 16px 48px rgba(0,0,0,0.6);font-size:calc(13px * var(--ui-scale, 1));";
    const titleText = onTitleSlide ? "Title Slide Background" : `Slide ${hIdx + 1} Background`;

    dialog.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid var(--border, #d0d7de);padding-bottom:calc(10px * var(--ui-scale, 1));">
        <strong>${titleText}</strong>
        <button id="sbg-close" type="button" style="background:none;border:none;color:var(--muted, #59636e);font-size:calc(18px * var(--ui-scale, 1));cursor:pointer;">&times;</button>
      </div>
      <div id="sbg-tabs" style="display:grid;grid-template-columns:repeat(4,1fr);gap:calc(6px * var(--ui-scale, 1));">
        <button data-mode="color" type="button">Color</button>
        <button data-mode="gradient" type="button">Gradient</button>
        <button data-mode="image" type="button">Image</button>
        <button data-mode="video" type="button">Video</button>
      </div>
      <div id="sbg-body" style="display:flex;flex-direction:column;gap:calc(12px * var(--ui-scale, 1));"></div>
      <div id="sbg-warning" role="alert" style="display:none;border:1px solid var(--danger, #b42318);background:color-mix(in srgb, var(--danger, #b42318) 8%, transparent);color:var(--danger, #b42318);border-radius:calc(6px * var(--ui-scale, 1));padding:calc(7px * var(--ui-scale, 1)) calc(10px * var(--ui-scale, 1));font-size:calc(12px * var(--ui-scale, 1));"></div>
      <div style="display:flex;justify-content:space-between;align-items:center;margin-top:calc(4px * var(--ui-scale, 1));border-top:1px solid var(--border, #d0d7de);padding-top:calc(12px * var(--ui-scale, 1));">
        <button id="sbg-clear" type="button" style="background:var(--danger, #b42318);color:#fff;border:none;border-radius:calc(6px * var(--ui-scale, 1));padding:calc(7px * var(--ui-scale, 1)) calc(12px * var(--ui-scale, 1));cursor:pointer;font-size:calc(12px * var(--ui-scale, 1));">Remove Background</button>
        <div style="display:flex;gap:calc(8px * var(--ui-scale, 1));">
          <button id="sbg-cancel" type="button" style="background:var(--surface, #f6f8fa);color:var(--text, #1f2328);border:1px solid var(--border, #d0d7de);border-radius:calc(6px * var(--ui-scale, 1));padding:calc(7px * var(--ui-scale, 1)) calc(12px * var(--ui-scale, 1));cursor:pointer;font-size:calc(12px * var(--ui-scale, 1));">Cancel</button>
          <button id="sbg-save" type="button" style="background:var(--accent, #0969da);color:#fff;border:none;border-radius:calc(6px * var(--ui-scale, 1));padding:calc(7px * var(--ui-scale, 1)) calc(14px * var(--ui-scale, 1));cursor:pointer;font-size:calc(12px * var(--ui-scale, 1));font-weight:600;">Apply to Slide</button>
        </div>
      </div>
    `;
    overlay.appendChild(dialog);
    document.body.appendChild(overlay);

    const bodyEl = dialog.querySelector("#sbg-body");
    const tabBtns = Array.from(dialog.querySelectorAll("#sbg-tabs button"));

    const uploadAsset = (file, onDone) => {
      if (!file) return;
      const reader = new FileReader();
      reader.onload = async () => {
        const base64 = String(reader.result).split(",")[1];
        const res = await fetch(`${ctx.API}/slide/upload-asset`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ filename: file.name, data_base64: base64 })
        });
        if (res.ok) {
          const data = await res.json();
          onDone(data.path);
        }
      };
      reader.readAsDataURL(file);
    };

    const renderMode = () => {
      tabBtns.forEach((btn) => {
        const active = btn.dataset.mode === state.mode;
        btn.style.cssText = [
          "padding:calc(7px * var(--ui-scale, 1)) calc(8px * var(--ui-scale, 1))", "border-radius:calc(6px * var(--ui-scale, 1))", "cursor:pointer", "font-size:calc(12px * var(--ui-scale, 1))", "font-weight:600",
          active ? "background:var(--accent, #0969da);color:#fff;border:1px solid var(--accent, #0969da);" : "background:var(--surface, #f6f8fa);color:var(--muted, #59636e);border:1px solid var(--border, #d0d7de);"
        ].join(";");
      });

      if (state.mode === "color") {
        bodyEl.innerHTML = `
          <div id="sbg-swatch" style="height:calc(64px * var(--ui-scale, 1));border-radius:calc(8px * var(--ui-scale, 1));border:1px solid var(--border, #d0d7de);background:${state.color};"></div>
          <div style="display:flex;gap:calc(8px * var(--ui-scale, 1));align-items:center;">
            <input id="sbg-color-pick" type="color" value="${/^#[0-9a-fA-F]{6}$/.test(state.color) ? state.color : "#1e293b"}" style="width:calc(44px * var(--ui-scale, 1));height:calc(34px * var(--ui-scale, 1));border:none;background:none;cursor:pointer;padding:0;">
            <input id="sbg-color-text" type="text" value="${state.color}" style="flex:1;background:var(--bg, #ffffff);color:var(--text, #1f2328);border:1px solid var(--border, #d0d7de);border-radius:calc(6px * var(--ui-scale, 1));padding:calc(7px * var(--ui-scale, 1)) calc(8px * var(--ui-scale, 1));font-size:calc(12px * var(--ui-scale, 1));">
          </div>
        `;
        const swatch = bodyEl.querySelector("#sbg-swatch");
        const pick = bodyEl.querySelector("#sbg-color-pick");
        const txt = bodyEl.querySelector("#sbg-color-text");
        pick.oninput = () => { state.color = pick.value; txt.value = pick.value; swatch.style.background = pick.value; };
        txt.oninput = () => { state.color = txt.value.trim(); swatch.style.background = state.color; };
      } else if (state.mode === "gradient") {
        const buildGrad = () => `linear-gradient(${state.gradAngle}deg, ${state.gradC1}, ${state.gradC2})`;
        const currentGrad = state.gradRaw || buildGrad();
        bodyEl.innerHTML = `
          <div id="sbg-grad-swatch" style="height:calc(64px * var(--ui-scale, 1));border-radius:calc(8px * var(--ui-scale, 1));border:1px solid var(--border, #d0d7de);background:${currentGrad};"></div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:calc(10px * var(--ui-scale, 1));">
            <label style="display:flex;align-items:center;gap:calc(8px * var(--ui-scale, 1));background:var(--surface, #f6f8fa);padding:calc(8px * var(--ui-scale, 1));border-radius:calc(6px * var(--ui-scale, 1));"><span style="flex:1;">Start</span><input id="sbg-g1" type="color" value="${state.gradC1}" style="width:calc(34px * var(--ui-scale, 1));height:calc(26px * var(--ui-scale, 1));border:none;background:none;cursor:pointer;"></label>
            <label style="display:flex;align-items:center;gap:calc(8px * var(--ui-scale, 1));background:var(--surface, #f6f8fa);padding:calc(8px * var(--ui-scale, 1));border-radius:calc(6px * var(--ui-scale, 1));"><span style="flex:1;">End</span><input id="sbg-g2" type="color" value="${state.gradC2}" style="width:calc(34px * var(--ui-scale, 1));height:calc(26px * var(--ui-scale, 1));border:none;background:none;cursor:pointer;"></label>
          </div>
          <input id="sbg-angle" type="range" min="0" max="360" step="15" value="${state.gradAngle}" style="width:100%;cursor:pointer;">
          <input id="sbg-grad-raw" type="text" value="${currentGrad}" style="background:var(--bg, #ffffff);color:var(--text, #1f2328);border:1px solid var(--border, #d0d7de);border-radius:calc(6px * var(--ui-scale, 1));padding:calc(6px * var(--ui-scale, 1)) calc(8px * var(--ui-scale, 1));font-family:monospace;font-size:calc(11px * var(--ui-scale, 1));">
        `;
        const swatch = bodyEl.querySelector("#sbg-grad-swatch");
        const g1 = bodyEl.querySelector("#sbg-g1");
        const g2 = bodyEl.querySelector("#sbg-g2");
        const ang = bodyEl.querySelector("#sbg-angle");
        const raw = bodyEl.querySelector("#sbg-grad-raw");
        const syncGrad = () => {
          state.gradC1 = g1.value;
          state.gradC2 = g2.value;
          state.gradAngle = ang.value;
          state.gradRaw = buildGrad();
          raw.value = state.gradRaw;
          swatch.style.background = state.gradRaw;
        };
        g1.oninput = syncGrad;
        g2.oninput = syncGrad;
        ang.oninput = syncGrad;
        raw.oninput = () => { state.gradRaw = raw.value.trim(); swatch.style.background = state.gradRaw; };
      } else if (state.mode === "image") {
        bodyEl.innerHTML = `
          <div style="display:flex;gap:calc(6px * var(--ui-scale, 1));">
            <input id="sbg-url" type="text" value="${state.imgUrl}" placeholder="assets/bg.jpg or https://..." style="flex:1;background:var(--bg, #ffffff);color:var(--text, #1f2328);border:1px solid var(--border, #d0d7de);border-radius:calc(6px * var(--ui-scale, 1));padding:calc(6px * var(--ui-scale, 1)) calc(8px * var(--ui-scale, 1));font-size:calc(12px * var(--ui-scale, 1));">
            <button id="sbg-upload-btn" type="button" style="background:var(--surface, #f6f8fa);color:var(--text, #1f2328);border:1px solid var(--border, #d0d7de);border-radius:calc(6px * var(--ui-scale, 1));padding:calc(6px * var(--ui-scale, 1)) calc(10px * var(--ui-scale, 1));cursor:pointer;font-size:calc(12px * var(--ui-scale, 1));">Upload...</button>
            <input id="sbg-file" type="file" accept="image/*" style="display:none;">
          </div>
          <div style="color:var(--muted, #59636e);font-size:calc(11px * var(--ui-scale, 1));">Direct image file URL (https://…/bg.jpg), a site-relative path, or an uploaded asset.</div>
          <label style="display:flex;align-items:center;gap:calc(8px * var(--ui-scale, 1));">Opacity:
            <input id="sbg-op" type="range" min="0.05" max="1" step="0.05" value="${state.opacity}" style="flex:1;cursor:pointer;">
          </label>
          <select id="sbg-size" style="background:var(--bg, #ffffff);color:var(--text, #1f2328);border:1px solid var(--border, #d0d7de);border-radius:calc(6px * var(--ui-scale, 1));padding:calc(6px * var(--ui-scale, 1)) calc(8px * var(--ui-scale, 1));font-size:calc(12px * var(--ui-scale, 1));">
            <option value="cover" ${state.size === "cover" ? "selected" : ""}>Cover (Fill Slide)</option>
            <option value="contain" ${state.size === "contain" ? "selected" : ""}>Contain (Fit Full Image)</option>
            <option value="auto" ${state.size === "auto" ? "selected" : ""}>Auto</option>
          </select>
        `;
        const urlInp = bodyEl.querySelector("#sbg-url");
        const fileInp = bodyEl.querySelector("#sbg-file");
        urlInp.oninput = () => { state.imgUrl = urlInp.value.trim(); };
        bodyEl.querySelector("#sbg-op").oninput = (e) => { state.opacity = e.target.value; };
        bodyEl.querySelector("#sbg-size").onchange = (e) => { state.size = e.target.value; };
        bodyEl.querySelector("#sbg-upload-btn").onclick = () => fileInp.click();
        fileInp.onchange = () => uploadAsset(fileInp.files?.[0], (p) => { state.imgUrl = p; urlInp.value = p; });
      } else if (state.mode === "video") {
        bodyEl.innerHTML = `
          <div style="display:flex;gap:calc(6px * var(--ui-scale, 1));">
            <input id="sbg-vid-url" type="text" value="${state.vidUrl}" placeholder="assets/bg.mp4 or https://..." style="flex:1;background:var(--bg, #ffffff);color:var(--text, #1f2328);border:1px solid var(--border, #d0d7de);border-radius:calc(6px * var(--ui-scale, 1));padding:calc(6px * var(--ui-scale, 1)) calc(8px * var(--ui-scale, 1));font-size:calc(12px * var(--ui-scale, 1));">
            <button id="sbg-vid-upload" type="button" style="background:var(--surface, #f6f8fa);color:var(--text, #1f2328);border:1px solid var(--border, #d0d7de);border-radius:calc(6px * var(--ui-scale, 1));padding:calc(6px * var(--ui-scale, 1)) calc(10px * var(--ui-scale, 1));cursor:pointer;font-size:calc(12px * var(--ui-scale, 1));">Upload...</button>
            <input id="sbg-vid-file" type="file" accept="video/mp4,video/webm,video/*" style="display:none;">
          </div>
          <div style="color:var(--muted, #59636e);font-size:calc(11px * var(--ui-scale, 1));">Direct video file URL (.mp4/.webm), a YouTube/Vimeo link, or an uploaded asset. Archive.org item-page links are rewritten to download links automatically.</div>
          <div style="display:flex;gap:calc(16px * var(--ui-scale, 1));">
            <label><input id="sbg-vid-loop" type="checkbox" ${state.vidLoop ? "checked" : ""}> Loop</label>
            <label><input id="sbg-vid-muted" type="checkbox" ${state.vidMuted ? "checked" : ""}> Muted</label>
          </div>
        `;
        const urlInp = bodyEl.querySelector("#sbg-vid-url");
        const fileInp = bodyEl.querySelector("#sbg-vid-file");
        urlInp.oninput = () => { state.vidUrl = urlInp.value.trim(); };
        bodyEl.querySelector("#sbg-vid-loop").onchange = (e) => { state.vidLoop = e.target.checked; };
        bodyEl.querySelector("#sbg-vid-muted").onchange = (e) => { state.vidMuted = e.target.checked; };
        bodyEl.querySelector("#sbg-vid-upload").onclick = () => fileInp.click();
        fileInp.onchange = () => uploadAsset(fileInp.files?.[0], (p) => { state.vidUrl = p; urlInp.value = p; });
      }
    };

    tabBtns.forEach((btn) => { btn.onclick = () => { state.mode = btn.dataset.mode; renderMode(); }; });
    const closeModal = () => overlay.remove();
    dialog.querySelector("#sbg-close").onclick = closeModal;
    dialog.querySelector("#sbg-cancel").onclick = closeModal;
    overlay.onclick = (e) => { if (e.target === overlay) closeModal(); };

    const showWarning = (msg) => {
      const w = dialog.querySelector("#sbg-warning");
      if (!w) return;
      w.textContent = msg;
      w.style.display = "block";
    };

    // A background URL that doesn't load (404, HTML page instead of media,
    // hotlink protection, …) used to fail silently as a blank slide. Warn
    // once: inline if the dialog is still open (validation), else an alert
    // (media errors arrive asynchronously, after Apply closed the dialog).
    let bgLoadWarned = false;
    const warnBgLoad = (url, kind) => {
      if (bgLoadWarned) return;
      bgLoadWarned = true;
      const msg = kind === "video"
        ? `That video URL didn't load as a video (${url}). Use a direct media file link (.mp4/.webm), a YouTube/Vimeo link, or an uploaded asset — a web page URL won't play.`
        : `That image URL didn't load as an image (${url}). Use a direct image file link, a site-relative path, or an uploaded asset.`;
      if (document.body.contains(overlay)) { showWarning(msg); return; }
      try {
        const p = ctx.appAlert?.({ title: "Slide background didn't load", message: msg });
        p?.catch?.(() => {});
      } catch { /* non-fatal: the .qmd still saved */ }
    };

    const applyLivePreviewBg = (bgAttrs, isClear) => {
      try {
        const frame = document.getElementById("preview-frame");
        const fdoc = frame?.contentDocument;
        if (!fdoc) return;
        const bgEl =
          fdoc.querySelector(".reveal .backgrounds .slide-background.present .slide-background-content") ||
          fdoc.querySelector(".reveal .backgrounds .slide-background.present");
        if (!bgEl) return;
        // Drop any Reveal- or editor-created media from a previous background,
        // otherwise an old <video>/<iframe> would cover the new background.
        bgEl.querySelectorAll("video, iframe").forEach((el) => el.remove());
        bgEl.style.background = "";
        bgEl.style.backgroundColor = "";
        bgEl.style.backgroundImage = "";
        bgEl.style.backgroundSize = "";
        bgEl.style.opacity = "";
        if (isClear) return;
        if (bgAttrs["background-gradient"]) {
          bgEl.style.background = bgAttrs["background-gradient"];
        } else if (bgAttrs["background-color"]) {
          bgEl.style.backgroundColor = bgAttrs["background-color"];
        } else if (bgAttrs["background-image"]) {
          const imgUrl = bgAttrs["background-image"];
          bgEl.style.backgroundImage = `url(${JSON.stringify(imgUrl)})`;
          bgEl.style.backgroundSize = bgAttrs["background-size"] || "cover";
          if (bgAttrs["background-opacity"]) bgEl.style.opacity = bgAttrs["background-opacity"];
          // Probe with an element created in the preview document so a
          // relative path resolves against the preview, not the app page.
          const probe = fdoc.createElement("img");
          probe.onerror = () => warnBgLoad(imgUrl, "image");
          probe.src = imgUrl;
        } else if (bgAttrs["background-video"] || bgAttrs["background-iframe"]) {
          const rawUrl = bgAttrs["background-video"] || bgAttrs["background-iframe"];
          const embedUrl = bgAttrs["background-iframe"] || getEmbedUrl(rawUrl);
          if (embedUrl) {
            const iframe = fdoc.createElement("iframe");
            iframe.setAttribute("data-qps-bg-preview", "true");
            iframe.setAttribute("allow", "autoplay; fullscreen");
            iframe.allowFullscreen = true;
            iframe.src = embedUrl;
            iframe.style.cssText = "position:absolute;inset:0;width:100%;height:100%;border:0;pointer-events:none;";
            bgEl.appendChild(iframe);
          } else {
            const video = fdoc.createElement("video");
            video.setAttribute("data-qps-bg-preview", "true");
            video.autoplay = true;
            video.playsInline = true;
            video.preload = "auto";
            if (bgAttrs["background-video-loop"] === "true") video.loop = true;
            if (bgAttrs["background-video-muted"] === "true") video.muted = true;
            video.style.cssText = "position:absolute;inset:0;width:100%;height:100%;object-fit:cover;pointer-events:none;";
            const source = fdoc.createElement("source");
            source.src = rawUrl;
            source.onerror = () => warnBgLoad(rawUrl, "video");
            video.onerror = () => warnBgLoad(rawUrl, "video");
            video.appendChild(source);
            bgEl.appendChild(video);
            video.play?.().catch?.(() => {});
          }
        }
      } catch {}
    };

    const persistBackground = async (clearAll = false) => {
      if (!clearAll) {
        state.imgUrl = normalizeMediaUrl(state.imgUrl);
        state.vidUrl = normalizeMediaUrl(state.vidUrl);
        // An empty URL in Image/Video mode used to silently clear the
        // background; keep the dialog open and say what's missing instead.
        if (state.mode === "image" && !state.imgUrl) {
          showWarning("Enter an image URL or upload an image file, then click Apply again.");
          return;
        }
        if (state.mode === "video" && !state.vidUrl) {
          showWarning("Enter a video URL or upload a video file, then click Apply again.");
          return;
        }
      }
      const attrs = {};
      if (!clearAll) {
        if (state.mode === "color" && state.color) attrs["background-color"] = state.color;
        else if (state.mode === "gradient") {
          const g = state.gradRaw || `linear-gradient(${state.gradAngle}deg, ${state.gradC1}, ${state.gradC2})`;
          if (g) attrs["background-gradient"] = g;
        } else if (state.mode === "image" && state.imgUrl) {
          attrs["background-image"] = state.imgUrl;
          if (parseFloat(state.opacity) < 1) attrs["background-opacity"] = state.opacity;
          if (state.size && state.size !== "cover") attrs["background-size"] = state.size;
        } else if (state.mode === "video" && state.vidUrl) {
          // YouTube/Vimeo page URLs can't play as a <video> source. Quarto's
          // video filter would convert them, but it only runs when the video
          // shortcode extension is in play — so write the embed form
          // (background-iframe) directly, on content and title slides alike.
          // Loop/muted don't apply to an iframe background.
          const embedUrl = getEmbedUrl(state.vidUrl);
          if (embedUrl) {
            attrs["background-iframe"] = embedUrl;
          } else {
            attrs["background-video"] = state.vidUrl;
            // Reveal keys loop/muted off attribute *presence*, so only write
            // them when true — ="false" would still loop/mute after render.
            if (state.vidLoop) attrs["background-video-loop"] = "true";
            if (state.vidMuted) attrs["background-video-muted"] = "true";
          }
        }
      }

      applyLivePreviewBg(attrs, clearAll);
      const freshQmd = ctx.getQmd();
      if (onTitleSlide) {
        const fmMatch = freshQmd.match(/^---\r?\n([\s\S]*?)\r?\n---([\s\S]*)$/);
        let fm = fmMatch ? fmMatch[1] : "format:\n  revealjs:\n    theme: default";
        const body = fmMatch ? fmMatch[2] : `\n\n${freshQmd}`;
        fm = fm.replace(/^[ \t]*title-slide-attributes:\s*\r?\n(?:[ \t]+.*\r?\n?)*/gm, "");
        const entries = Object.entries(attrs);
        if (entries.length > 0) {
          if (/^format:\s*revealjs\s*$/m.test(fm)) {
            fm = fm.replace(/^format:\s*revealjs\s*$/m, "format:\n  revealjs:\n    theme: default");
          }
          const lines = ["    title-slide-attributes:"];
          entries.forEach(([k, v]) => lines.push(`      data-${k}: "${String(v).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`));
          if (/^  revealjs:\s*$/m.test(fm)) {
            fm = fm.replace(/^  revealjs:\s*$/m, `  revealjs:\n${lines.join("\n")}`);
          } else {
            fm = `${fm.trimEnd()}\nformat:\n  revealjs:\n${lines.join("\n")}`;
          }
        }
        closeModal();
        await ctx.saveQmd(`---\n${fm.trim()}\n---${body}`);
        return;
      }

      const parsed = ctx.splitSlides(freshQmd);
      const targetIdx = ctx.getActiveContentSlideIndex(parsed.slides);
      if (!parsed.slides[targetIdx]) return;

      const lines = parsed.slides[targetIdx].split(/\r?\n/);
      let hdr = (lines[0] || "## Slide")
        .replace(/\s*(?:data-)?background-(?:color|gradient|image|video|video-loop|video-muted|opacity|size|iframe)="[^"]*"/g, "")
        .replace(/\s*\{\s*\}\s*$/, "")
        .trim();

      const entries = Object.entries(attrs);
      if (entries.length > 0) {
        const attrStr = entries.map(([k, v]) => `${k}="${String(v).replace(/"/g, "&quot;")}"`).join(" ");
        hdr = /\{[^}]*\}\s*$/.test(hdr) ? hdr.replace(/\}\s*$/, ` ${attrStr}}`) : `${hdr} {${attrStr}}`;
      }
      lines[0] = hdr;
      parsed.slides[targetIdx] = lines.join("\n");
      closeModal();
      await ctx.saveQmd(`${parsed.frontmatter}\n${parsed.slides.join("\n\n")}\n`);
    };

    dialog.querySelector("#sbg-clear").onclick = () => persistBackground(true);
    dialog.querySelector("#sbg-save").onclick = () => persistBackground(false);
    renderMode();
  };

  return { openEditor };
}
