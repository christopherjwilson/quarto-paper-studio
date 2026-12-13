# Quarto Paper Studio

A local browser-based editor for Quarto manuscripts (`.qmd`) and Reveal.js slide decks, combining source editing, live preview, visual slide layout tools, and an interactive Mermaid diagram designer.

> **Note on Authorship and Scope:** This application was built for my own personal academic and writing workflows and was coded entirely with AI assistance. My other repositories contain code which were written by me (and are probably worse and less reliable, but it's worth being clear). This app is shared as-is without formal maintenance guarantees.

I work on a linux fodora laptop with R and Quarto installed.

## Who is it for?

I wanted a lightweight app to edit quarto (.qmd) files for writing documents of editing slides, without R Stuido, VS Code or Positron running in the background. This is for times when the focus is more on writing text or creating a slide deck than conducting analysis. The editor pane is designed to look more like a word processor than a code editor. When revealjs files are opened, switching to the slide editor tab allows direct manipulation of the slide elements while they are displayed, as well as slide layout templates and theming.

You might find this useful if you like writing in quarto but sometimes don't want it to feel like a coding/analysis environment.

## Features

- **Dual Document & Presentation Modes:** Edit standard Quarto documents (HTML, PDF, DOCX, APA manuscripts) and Reveal.js slide decks from a single local interface.
- **Visual Slide Editor:** Add, reorder, and edit slides visually, adjust typography and theme stylesheets (`studio-theme.css`), and apply custom slide background gradients or images.
- **Mermaid Diagram Designer:** Build and edit flowcharts visually with live preview, custom node shapes and colors, and persistent directives (`scale`, `width`, `max-height`, `align`) that carry over to standalone HTML exports.
- **Bibliography & Zotero Integration:** Search local Zotero libraries, insert citations, and manage `.bib` references.
- **Built-in Version Control & Export:** Initialize Git repositories, inspect diffs, commit or restore revisions, and export compiled outputs.

## Prerequisites

- **Node.js** 18 or newer (`node --version`)
- **Quarto CLI** (`quarto --version`)
- **R** (`Rscript --version`, required only if rendering `{r}` code chunks)
- **TinyTeX / LaTeX** (optional, required only for PDF rendering: `quarto install tinytex`)
- **Zenity** (optional on Linux, used for native file open/save dialogs)

## Quick Start

```bash
git clone https://github.com/christopherjwilson/quarto-paper-studio.git
cd quarto-paper-studio
npm install
npm start
```

Running `npm start` performs three steps automatically:

1. Verifies that Node.js 18+ and Quarto are installed on your `PATH` (and checks for R and LaTeX).
2. Builds `app/dist/bundle.js` via `esbuild` if the frontend bundle is not already present.
3. Starts the local Studio servers (`http://127.0.0.1:4200` for the UI/preview and `http://127.0.0.1:4201` for the local API) and opens the app in your default browser.

### Optional Linux Desktop Launcher

On Linux desktops, `launch-app.sh` starts the background server if it is not already running and opens `http://127.0.0.1:4200` in your default browser:

```bash
chmod +x launch-app.sh
./launch-app.sh
```

## Workflow Notes

- **Manual Render Control:** Edits in the source editor or Slide Editor mark the **Render** button as out of date rather than triggering continuous background recompilation. Click **Render** when you are ready to recompile the Quarto output.
- **Mermaid Layout Directives:** Diagrams created or edited in the designer store optional layout comments at the top of `{mermaid}` blocks (`%%| scale:`, `%%| width:`, `%%| max-height:`, `%%| align:`). During `quarto render`, a standalone runtime script is injected into the compiled HTML so diagram scaling, viewports, and node box sizes match the editor preview.

## Project Structure

```text
quarto-paper-studio/
|-- studio.mjs              # Main entry point launching UI and API HTTP servers
|-- server/
|   |-- api.mjs             # Local REST endpoints (file I/O, Quarto render, Git, Zotero, export)
|   `-- state.mjs           # Active document and workspace state management
|-- app/
|   |-- index.html          # Application shell
|   |-- style.css           # Editor and modal UI styles
|   `-- src/                # Frontend modules (editor, slide editor, Mermaid designer, theme tools)
|-- templates/              # Starter .qmd templates and default studio-theme.css
|-- scripts/
|   |-- check-env.mjs       # Prerequisite verification script (npm run check)
|   `-- start-studio.mjs    # Cross-platform build, server startup, and browser launcher
`-- launch-app.sh           # Linux desktop shortcut launcher
```

## Troubleshooting

- **`Quarto CLI is required but was not found on your PATH`:** Install Quarto from [quarto.org](https://quarto.org/docs/get-started/) and restart your terminal so `quarto --version` resolves.
- **`{r}` chunks fail during render:** Confirm `Rscript --version` works in your terminal and that required R packages (`rmarkdown`, `knitr`) are installed.
- **Port `4200` or `4201` already in use:** Stop any existing `node studio.mjs` process before running `npm start`.
