// app/src/slide-notes.js
// Speaker notes modal editor for Quarto Reveal.js slides (::: {.notes} ... :::).

export function createSlideNotes(ctx) {
  const NOTES_BLOCK_RE = /\n?:::\s*(?:\{[^}]*\.notes[^}]*\}|notes)\s*\r?\n([\s\S]*?)\r?\n:::\s*/;

  const extractNotes = (slideSource) => {
    const match = String(slideSource || "").match(NOTES_BLOCK_RE);
    return match ? match[1].trim() : "";
  };

  const upsertNotes = (slideSource, notesText) => {
    const sanitized = String(notesText || "")
      .trim()
      .replace(/^#{1,6}\s+(.+)$/gm, "**$1**");
    const withoutExisting = String(slideSource || "").replace(NOTES_BLOCK_RE, "\n").trimEnd();
    if (!sanitized) {
      return withoutExisting;
    }
    return `${withoutExisting}\n\n::: {.notes}\n${sanitized}\n:::`;
  };

  const openEditor = async () => {
    const qmd = ctx.getQmd();
    const { frontmatter, slides } = ctx.splitSlides(qmd);
    const targetIdx = ctx.getActiveContentSlideIndex(slides);

    if (targetIdx < 0 || !slides[targetIdx]) {
      await ctx.appAlert({
        title: "Select a Content Slide",
        message: "Speaker notes can only be added to content slides, not the YAML title slide."
      });
      return;
    }

    const headingMatch = slides[targetIdx].match(/^#{1,2}\s+(.+?)(?:\s*\{[^}]*\})?\s*$/m);
    const slideTitle = headingMatch ? headingMatch[1].trim() : `Slide ${targetIdx + 1}`;
    const currentNotes = extractNotes(slides[targetIdx]);

    document.getElementById("qps-slide-notes-modal")?.remove();

    const overlay = document.createElement("div");
    overlay.id = "qps-slide-notes-modal";
    Object.assign(overlay.style, {
      position: "fixed",
      inset: "0",
      background: "rgba(15, 23, 42, 0.45)",
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      zIndex: "10000"
    });

    const dialog = document.createElement("div");
    Object.assign(dialog.style, {
      background: "var(--surface, #ffffff)",
      color: "var(--text, #1f2328)",
      border: "1px solid var(--border, #d0d7de)",
      borderRadius: "calc(8px * var(--ui-scale, 1))",
      width: "min(calc(560px * var(--ui-scale, 1)), 92vw)",
      padding: "calc(16px * var(--ui-scale, 1)) calc(18px * var(--ui-scale, 1))",
      boxShadow: "0 12px 32px rgba(0, 0, 0, 0.2)",
      fontFamily: "system-ui, -apple-system, sans-serif"
    });

    const header = document.createElement("div");
    Object.assign(header.style, {
      display: "flex",
      justifyContent: "space-between",
      alignItems: "center",
      marginBottom: "calc(8px * var(--ui-scale, 1))"
    });

    const titleEl = document.createElement("strong");
    titleEl.style.fontSize = "calc(15px * var(--ui-scale, 1))";
    titleEl.textContent = `Speaker Notes — ${slideTitle}`;

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.textContent = "×";
    closeBtn.setAttribute("aria-label", "Close");
    Object.assign(closeBtn.style, {
      border: "none",
      background: "transparent",
      fontSize: "calc(18px * var(--ui-scale, 1))",
      cursor: "pointer",
      color: "inherit"
    });

    header.append(titleEl, closeBtn);

    const hint = document.createElement("p");
    Object.assign(hint.style, {
      margin: "0 0 calc(10px * var(--ui-scale, 1)) 0",
      fontSize: "calc(12px * var(--ui-scale, 1))",
      color: "var(--muted, #57606a)"
    });
    hint.textContent = "Saved as a Quarto ::: {.notes} block. Press S in Reveal.js presentation view to open Speaker View.";

    const textarea = document.createElement("textarea");
    textarea.value = currentNotes;
    textarea.placeholder = "Enter speaker notes for this slide (supports Markdown)...";
    Object.assign(textarea.style, {
      width: "100%",
      minHeight: "calc(180px * var(--ui-scale, 1))",
      boxSizing: "border-box",
      padding: "calc(10px * var(--ui-scale, 1))",
      borderRadius: "calc(6px * var(--ui-scale, 1))",
      border: "1px solid var(--border, #d0d7de)",
      background: "var(--bg, #ffffff)",
      color: "inherit",
      fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
      fontSize: "calc(13px * var(--ui-scale, 1))",
      lineHeight: "1.45",
      resize: "vertical"
    });

    const footer = document.createElement("div");
    Object.assign(footer.style, {
      display: "flex",
      justifyContent: "space-between",
      alignItems: "center",
      marginTop: "calc(12px * var(--ui-scale, 1))",
      gap: "calc(8px * var(--ui-scale, 1))"
    });

    const clearBtn = document.createElement("button");
    clearBtn.type = "button";
    clearBtn.textContent = "Clear Notes";
    clearBtn.className = "toolbar-btn";
    clearBtn.style.color = "#cf222e";

    const rightActions = document.createElement("div");
    rightActions.style.display = "flex";
    rightActions.style.gap = "calc(8px * var(--ui-scale, 1))";

    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.textContent = "Cancel";
    cancelBtn.className = "toolbar-btn";

    const saveBtn = document.createElement("button");
    saveBtn.type = "button";
    saveBtn.textContent = "Save Notes";
    saveBtn.className = "toolbar-btn primary";

    rightActions.append(cancelBtn, saveBtn);
    footer.append(clearBtn, rightActions);
    dialog.append(header, hint, textarea, footer);
    overlay.appendChild(dialog);
    document.body.appendChild(overlay);

    const closeModal = () => overlay.remove();

    const persist = async (nextText) => {
      const latest = ctx.splitSlides(ctx.getQmd());
      const idx = ctx.getActiveContentSlideIndex(latest.slides);
      if (idx < 0 || !latest.slides[idx]) {
        closeModal();
        return;
      }
      latest.slides[idx] = upsertNotes(latest.slides[idx], nextText);
      closeModal();
      await ctx.saveQmd(`${latest.frontmatter}\n${latest.slides.join("\n\n")}\n`, { autoRender: true });
    };

    closeBtn.onclick = closeModal;
    cancelBtn.onclick = closeModal;
    overlay.addEventListener("click", (e) => {
      if (e.target === overlay) closeModal();
    });
    clearBtn.onclick = () => persist("");
    saveBtn.onclick = () => persist(textarea.value);

    textarea.focus();
    textarea.setSelectionRange(textarea.value.length, textarea.value.length);
  };

  return { openEditor };
}
