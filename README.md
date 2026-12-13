# Quarto Paper Studio

Local browser-based editor for Quarto manuscripts (`.qmd`) and Reveal.js slide decks with live preview, visual slide editing, and a Mermaid diagram designer.

## Prerequisites

- **Node.js** 18 or newer
- **Quarto CLI** (`quarto --version`)
- **R** (`Rscript --version`, required only if rendering `{r}` code chunks)
- **TinyTeX / LaTeX** (optional, required only for PDF rendering: `quarto install tinytex`)

## Quick Start

```bash
git clone https://github.com/christopherjwilson/quarto-paper-studio.git
cd quarto-paper-studio
npm install
npm start
```

`npm start` verifies your Quarto and R installations, builds the frontend bundle on first run, starts the local server on `http://127.0.0.1:4200`, and opens the app in your default browser.
