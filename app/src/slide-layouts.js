// app/src/slide-layouts.js
// Stock-Quarto-Reveal.js slide layout registry for the "+ Slide" menu.
// Every markdown snippet here uses only standard Quarto/Pandoc/Reveal.js
// constructs (headings, lists, {.columns}/{.column}, {.callout-*},
// {.incremental}, {.fragment}, {.notes}, figure captions, pipe tables)
// so a deck built from these layouts renders correctly with any built-in
// Reveal.js theme and no studio-theme.css. Snippets are also chosen to
// survive the slide editor's in-place editing round-trip: no ### headings
// inside columns (they would flatten on edit), tables stay top-level.

const PLACEHOLDER_IMAGE = "assets/placeholder-image.svg";

// Mini placeholder diagrams (PowerPoint-style) for the "+ Slide" menu icons.
const icon = (inner) =>
  `<svg class="ui-icon-18" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;

const ICONS = {
  titleSlide: icon('<rect x="3" y="7" width="18" height="10" rx="1"/><line x1="7" y1="10.5" x2="17" y2="10.5"/><line x1="9" y1="13.5" x2="15" y2="13.5"/>'),
  bullets: icon('<line x1="3" y1="6" x2="21" y2="6"/><line x1="6" y1="11" x2="21" y2="11"/><line x1="6" y1="15" x2="21" y2="15"/><line x1="6" y1="19" x2="16" y2="19"/>'),
  incremental: icon('<line x1="3" y1="6" x2="21" y2="6"/><line x1="6" y1="11" x2="21" y2="11" opacity="0.45"/><line x1="6" y1="15" x2="21" y2="15" opacity="0.65"/><line x1="6" y1="19" x2="16" y2="19" opacity="0.85"/>'),
  section: icon('<rect x="3" y="8" width="18" height="9" rx="1"/><line x1="7" y1="12.5" x2="15" y2="12.5"/>'),
  twoContent: icon('<line x1="3" y1="5" x2="21" y2="5"/><rect x="3" y="9" width="8" height="11" rx="1"/><rect x="13" y="9" width="8" height="11" rx="1"/>'),
  comparison: icon('<line x1="3" y1="5" x2="21" y2="5"/><line x1="12" y1="9" x2="12" y2="20"/><line x1="5" y1="11" x2="10" y2="11"/><line x1="5" y1="14" x2="10" y2="14"/><line x1="14" y1="11" x2="19" y2="11"/><line x1="14" y1="14" x2="19" y2="14"/>'),
  textContent: icon('<line x1="3" y1="5" x2="21" y2="5"/><line x1="5" y1="10" x2="10" y2="10"/><line x1="5" y1="13" x2="10" y2="13"/><line x1="5" y1="16" x2="10" y2="16"/><rect x="13" y="9" width="8" height="11" rx="1"/>'),
  pictureCaption: icon('<rect x="4" y="4" width="16" height="12" rx="1"/><circle cx="9" cy="8.5" r="1.4"/><polyline points="4,14 10,10 14,13 17,11 20,13"/><line x1="7" y1="19.5" x2="17" y2="19.5"/>'),
  contentCaption: icon('<rect x="4" y="4" width="16" height="11" rx="1"/><line x1="7" y1="8" x2="17" y2="8"/><line x1="7" y1="11" x2="14" y2="11"/><line x1="7" y1="19.5" x2="17" y2="19.5"/>'),
  titleOnly: icon('<line x1="3" y1="7" x2="21" y2="7"/><line x1="3" y1="7" x2="12" y2="7" stroke-width="3"/>'),
  blank: icon('<rect x="3" y="4" width="18" height="16" rx="1"/>'),
  quote: icon('<path d="M5 17c-1 0-2-1-2-2V9c0-2 2-4 5-4v2c-1.5 0-2.5 1-2.5 2H7v6H5z"/><path d="M13 17c-1 0-2-1-2-2V9c0-2 2-4 5-4v2c-1.5 0-2.5 1-2.5 2H15v6h-2z"/><line x1="5" y1="21" x2="15" y2="21"/>'),
  kpi: icon('<line x1="3" y1="5" x2="21" y2="5"/><rect x="3" y="9" width="5" height="7" rx="1"/><rect x="9.5" y="9" width="5" height="7" rx="1"/><rect x="16" y="9" width="5" height="7" rx="1"/><line x1="4.5" y1="19.5" x2="19.5" y2="19.5"/>'),
  agenda: icon('<line x1="3" y1="5" x2="21" y2="5"/><line x1="8" y1="10" x2="21" y2="10"/><line x1="8" y1="14" x2="21" y2="14"/><line x1="8" y1="18" x2="18" y2="18"/><circle cx="5" cy="10" r="0.8" fill="currentColor"/><circle cx="5" cy="14" r="0.8" fill="currentColor"/><circle cx="5" cy="18" r="0.8" fill="currentColor"/>'),
  table: icon('<line x1="3" y1="5" x2="21" y2="5"/><rect x="3" y="9" width="18" height="11" rx="1"/><line x1="9" y1="9" x2="9" y2="20"/><line x1="15" y1="9" x2="15" y2="20"/><line x1="3" y1="13" x2="21" y2="13"/>')
};

export const LAYOUT_GROUPS = ["Common", "Columns & Content", "Media & Data", "Structure"];

export const SLIDE_LAYOUTS = [
  {
    id: "title-slide",
    group: "Common",
    label: "Title Slide",
    hint: "Custom title slide (the YAML title slide is managed in Metadata)",
    icon: ICONS.titleSlide,
    markdown: `## Presentation Title\n\n*A concise subtitle or talk descriptor*\n\nAuthor Name\n\nOrganization`
  },
  {
    id: "bullets",
    group: "Common",
    label: "Title and Content",
    icon: ICONS.bullets,
    markdown: `## New Slide\n\n- Point 1\n  - Supporting detail\n- Point 2\n- Point 3`
  },
  {
    id: "incremental",
    group: "Common",
    label: "Title + Incremental Bullets",
    icon: ICONS.incremental,
    markdown: `## New Slide\n\n::: {.incremental}\n- Point 1\n- Point 2\n- Point 3\n:::`
  },
  {
    id: "quote",
    group: "Common",
    label: "Quote / Statement",
    icon: ICONS.quote,
    markdown: `## WE ARE BUILDING THE FUTURE\n\n> A concise **statement** or quotation that deserves the audience's full attention.\n\n— Attribution`
  },
  {
    id: "section",
    group: "Structure",
    label: "Section Header (#)",
    icon: ICONS.section,
    markdown: `# Section Title\n\nSection overview or transition note`
  },
  {
    id: "title-only",
    group: "Structure",
    label: "Title Only",
    icon: ICONS.titleOnly,
    markdown: `## New Slide`
  },
  {
    id: "blank",
    group: "Structure",
    label: "Blank",
    icon: ICONS.blank,
    // splitSlides() requires a heading line to start a slide, so a truly
    // empty heading is used (zero-width space keeps it non-empty in source
    // after trimming); the comment explains the trick in Edit mode.
    markdown: `## \u200b\n\n<!-- Blank slide: add content below, or type a title above. -->`
  },
  {
    id: "two-content",
    group: "Columns & Content",
    label: "Two Content",
    icon: ICONS.twoContent,
    markdown: `## Two-Column Slide\n\n:::: {.columns}\n::: {.column width="50%"}\n- Left point 1\n- Left point 2\n:::\n::: {.column width="50%"}\n- Right point 1\n- Right point 2\n:::\n::::`
  },
  {
    id: "comparison",
    group: "Columns & Content",
    label: "Comparison",
    icon: ICONS.comparison,
    markdown: `## Comparison\n\n:::: {.columns}\n::: {.column width="50%"}\n**Primary Approach**\n\n- Clear, scannable supporting point\n- Direct evidence or key context\n:::\n::: {.column width="50%"}\n**Alternative Approach**\n\n- Contrasting perspective or trade-off\n- Actionable takeaway for the audience\n:::\n::::`
  },
  {
    id: "text-content",
    group: "Columns & Content",
    label: "Text & Content",
    hint: "Narrative on the left, supporting content on the right",
    icon: ICONS.textContent,
    markdown: `## Point The Way\n\n:::: {.columns}\n::: {.column width="40%"}\n**Lead with clarity.**\n\nPair a bold narrative on the left with supporting content on the right.\n:::\n::: {.column width="60%"}\n- Key takeaway or supporting point 1\n- Key takeaway or supporting point 2\n- Key takeaway or supporting point 3\n:::\n::::`
  },
  {
    id: "kpi",
    group: "Columns & Content",
    label: "3-Column Key Numbers",
    icon: ICONS.kpi,
    markdown: `## Key Numbers\n\n:::: {.columns}\n::: {.column width="33%"}\n**300+**\n\nProjects delivered\n:::\n::: {.column width="33%"}\n**150**\n\nActive collaborators\n:::\n::: {.column width="33%"}\n**8**\n\nPartner institutions\n:::\n::::`
  },
  {
    id: "picture-caption",
    group: "Media & Data",
    label: "Picture with Caption",
    needsPlaceholderImage: true,
    icon: ICONS.pictureCaption,
    markdown: `## Picture with Caption\n\n![Describe the picture in one line — replace the placeholder image via Insert \u25b8 Image](${PLACEHOLDER_IMAGE})\n\nSupporting text that explains what the audience should notice in the picture.`
  },
  {
    id: "content-caption",
    group: "Media & Data",
    label: "Content with Caption",
    needsPlaceholderImage: true,
    icon: ICONS.contentCaption,
    markdown: `## Content with Caption\n\n![Describe the content in one line — replace the placeholder image via Insert \u25b8 Image](${PLACEHOLDER_IMAGE})\n\n::: {.callout-note icon="false"}\n**Caption.** One or two sentences that interpret the content above for the audience.\n:::`
  },
  {
    id: "table",
    group: "Media & Data",
    label: "Title + Table",
    hint: "Edit table source in Edit mode",
    icon: ICONS.table,
    markdown: `## Results at a Glance\n\n| Group | N | Mean |\n|---|---:|---:|\n| Control | 120 | 0.42 |\n| Treatment | 118 | 0.57 |\n\nKey comparison or takeaway from the table.`
  },
  {
    id: "agenda",
    group: "Structure",
    label: "Agenda",
    icon: ICONS.agenda,
    markdown: `## Agenda\n\n1. **Opening** — framing and goals\n2. **Background** — context and prior work\n3. **Approach** — methods and design\n4. **Findings** — results and discussion\n5. **Next steps** — actions and questions`
  }
];

export const getSlideLayout = (id) => SLIDE_LAYOUTS.find((l) => l.id === id) || null;

export const PLACEHOLDER_IMAGE_PATH = PLACEHOLDER_IMAGE;

// Small neutral placeholder graphic seeded into the project on first use
// of a picture layout, so the slide renders cleanly before the user
// swaps in a real image. Kept tiny and dependency-free (inline SVG).
export const placeholderImageSvg = () => `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="500" viewBox="0 0 800 500">
  <rect width="800" height="500" fill="#e8edf3"/>
  <rect x="24" y="24" width="752" height="452" fill="none" stroke="#9db2c8" stroke-width="3" stroke-dasharray="14 10"/>
  <circle cx="330" cy="200" r="34" fill="none" stroke="#7d94ad" stroke-width="6"/>
  <polyline points="250,400 380,290 480,360 560,300 640,400" fill="none" stroke="#7d94ad" stroke-width="6" stroke-linejoin="round"/>
  <text x="400" y="450" font-family="Arial, Helvetica, sans-serif" font-size="26" fill="#5b7189" text-anchor="middle">Replace with your image</text>
</svg>
`;
