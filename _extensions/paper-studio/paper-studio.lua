-- _extensions/paper-studio/paper-studio.lua
-- Runs at `pre-quarto` (after knitr/jupyter, before citeproc and crossref resolution).

local XREF_PREFIXES = {
  "^fig%-", "^tbl%-", "^sec%-", "^eq%-", "^lst%-",
  "^thm%-", "^lem%-", "^cor%-", "^prp%-", "^cnj%-",
  "^def%-", "^exm%-", "^exr%-", "^alg%-"
}

local function is_xref_id(id)
  for _, pat in ipairs(XREF_PREFIXES) do
    if id:match(pat) then
      return true
    end
  end
  return false
end

local function normalize_fingerprint(block)
  local text = pandoc.utils.stringify(block)
  text = text:gsub("%s+", " "):gsub("^%s+", ""):gsub("%s+$", "")
  if #text > 120 then
    text = text:sub(1, 120)
  end
  return text
end

local function inlines_to_md(inlines)
  if not inlines or #inlines == 0 then
    return ""
  end
  local md = pandoc.write(pandoc.Pandoc({ pandoc.Plain(inlines) }), "markdown")
  return md:gsub("%s+$", "")
end

-- Reconstruct exact Quarto Markdown syntax for a Cite element before citeproc runs.
local function serialize_cite(el)
  local citations = el.citations
  if #citations == 1 and citations[1].mode == "AuthorInText" then
    local c = citations[1]
    local suffix = inlines_to_md(c.suffix)
    if suffix ~= "" then
      return "@" .. c.id .. " [" .. suffix .. "]"
    end
    return "@" .. c.id
  end

  local parts = {}
  for _, c in ipairs(citations) do
    local prefix = inlines_to_md(c.prefix)
    local suffix = inlines_to_md(c.suffix)
    local key_prefix = (c.mode == "SuppressAuthor") and "-@" or "@"
    local item = key_prefix .. c.id
    if prefix ~= "" then
      item = prefix .. " " .. item
    end
    if suffix ~= "" then
      if suffix:match("^[,;]") then
        item = item .. suffix
      else
        item = item .. ", " .. suffix
      end
    end
    table.insert(parts, item)
  end
  return "[" .. table.concat(parts, "; ") .. "]"
end

local function has_class(el, target)
  if not el.classes then return false end
  for _, cls in ipairs(el.classes) do
    if cls == target then return true end
  end
  return false
end

local function is_callout_div(el)
  if not el.classes then return false end
  for _, cls in ipairs(el.classes) do
    if cls:match("^callout%-") or cls == "callout" then
      return true
    end
  end
  return false
end

-- Inline pass: preserve lossless source for Math and Cite elements.
local inline_filter = {
  Math = function(el)
    local mtype = (el.mathtype == "DisplayMath") and "display" or "inline"
    return pandoc.Span(
      { el },
      pandoc.Attr("", { "studio-math-wrap" }, {
        ["data-studio-latex"] = el.text,
        ["data-studio-math-type"] = mtype
      })
    )
  end,

  Cite = function(el)
    if #el.citations == 1 and is_xref_id(el.citations[1].id) then
      return nil
    end
    return pandoc.Span(
      { el },
      pandoc.Attr("", { "studio-cite-wrap" }, {
        ["data-studio-qmd"] = serialize_cite(el)
      })
    )
  end
}

function Pandoc(doc)
  if not quarto.doc.is_format("html") then
    return doc
  end

  quarto.doc.include_text("in-header", "<link rel=\"stylesheet\" href=\"/__studio_assets/paper-studio.css\">")
  quarto.doc.include_text("after-body", "<script type=\"module\" src=\"/__studio_assets/src/paper-studio.js\"></script>")

  local block_counter = 0
  local new_blocks = pandoc.List()

  for _, block in ipairs(doc.blocks) do
    local t = block.t

    if t == "Div" and has_class(block, "cell") then
      new_blocks:insert(block)

    elseif t == "Header" then
      local processed = block:walk(inline_filter)
      processed.attributes["data-studio-block-id"] = tostring(block_counter)
      processed.attributes["data-studio-block-type"] = "header-" .. tostring(processed.level)
      processed.attributes["data-studio-fingerprint"] = normalize_fingerprint(block)
      if not has_class(processed, "studio-block") then
        processed.classes:insert("studio-block")
      end
      block_counter = block_counter + 1
      new_blocks:insert(processed)

    elseif t == "Div" and is_callout_div(block) then
      local processed = block:walk(inline_filter)
      processed.attributes["data-studio-block-id"] = tostring(block_counter)
      processed.attributes["data-studio-block-type"] = "callout"
      processed.attributes["data-studio-fingerprint"] = normalize_fingerprint(block)
      processed.classes:insert("studio-block")
      block_counter = block_counter + 1
      new_blocks:insert(processed)

    elseif t == "Para" or t == "BulletList" or t == "OrderedList" or t == "BlockQuote" then
      local processed = block:walk(inline_filter)
      local type_map = {
        Para = "para",
        BulletList = "bullet-list",
        OrderedList = "ordered-list",
        BlockQuote = "blockquote"
      }
      local wrapper = pandoc.Div(
        { processed },
        pandoc.Attr("", { "studio-block" }, {
          ["data-studio-block-id"] = tostring(block_counter),
          ["data-studio-block-type"] = type_map[t],
          ["data-studio-fingerprint"] = normalize_fingerprint(block)
        })
      )
      block_counter = block_counter + 1
      new_blocks:insert(wrapper)

    else
      new_blocks:insert(block)
    end
  end

  doc.blocks = new_blocks
  return doc
end
