local function pagebreak()
  return pandoc.RawBlock('typst', '#pagebreak(weak: true)')
end

local function github_link(link, base)
  if link.target:match('^%a[%w+.-]*:') or link.target:match('^#') then
    return link
  end
  local parts = {}
  for part in (base .. '/' .. link.target):gmatch('[^/]+') do
    if part == '..' then
      table.remove(parts)
    elseif part ~= '.' then
      parts[#parts + 1] = part
    end
  end
  link.target = 'https://github.com/lbyy718/tongjiSE_SAD_27F/blob/main/' .. table.concat(parts, '/')
  return link
end

local function table_typst(tbl, widths)
  local columns = {}
  for _, width in ipairs(widths) do
    columns[#columns + 1] = tostring(width) .. 'fr'
  end
  local chunks = { '#table(columns: (' .. table.concat(columns, ', ') .. '), align: left,' }
  local function row_cells(row)
    local cells = {}
    for _, cell in ipairs(row.cells) do
      local doc = pandoc.Pandoc(cell.contents):walk({
        Code = function(code)
          local text = code.text:gsub('([_/%-%.])', '%1\226\128\139')
          return pandoc.Str(text)
        end
      })
      cells[#cells + 1] = '[' .. pandoc.write(doc, 'typst') .. ']'
    end
    return table.concat(cells, ', ') .. ','
  end
  chunks[#chunks + 1] = 'table.header(repeat: true,'
  for _, row in ipairs(tbl.head.rows) do
    chunks[#chunks + 1] = row_cells(row)
  end
  chunks[#chunks + 1] = '),'
  for _, body in ipairs(tbl.bodies) do
    for _, row in ipairs(body.head) do
      chunks[#chunks + 1] = row_cells(row)
    end
    for _, row in ipairs(body.body) do
      chunks[#chunks + 1] = row_cells(row)
    end
  end
  chunks[#chunks + 1] = ')'
  return pandoc.RawBlock('typst', table.concat(chunks, '\n'))
end

function Pandoc(doc)
  local records = doc.meta['records-only'] == true
  local base = pandoc.utils.stringify(doc.meta['github-directory'])
  doc = doc:walk({ Link = function(link) return github_link(link, base) end })
  local out = pandoc.List()
  local table_index = 0
  local idea_widths = {
    { 35, 65 }, { 23, 47, 30 }, { 13, 42, 45 }, { 17, 39, 44 },
    { 24, 24, 52 }, { 14, 23, 63 }, { 25, 30, 45 }, { 25, 30, 45 },
    { 58, 42 }, { 30, 70 }
  }
  for _, block in ipairs(doc.blocks) do
    if records and block.t == 'Header' and pandoc.utils.stringify(block.content) == 'SRS 阶段' then
      break
    end
    if block.t == 'Header' and block.level == 1 then
    elseif records and block.t == 'BlockQuote' then
    elseif records and block.t == 'Header' and block.level == 2 then
    elseif records and block.t == 'Header' and block.level == 3 then
      block.level = 2
      out:insert(block)
    elseif block.t == 'Table' then
      table_index = table_index + 1
      local widths = records and { 12, 17, 12, 15, 13, 13, 18 } or idea_widths[table_index]
      assert(widths and #widths == #block.colspecs, '表格列宽配置与列数不匹配：' .. table_index)
      out:insert(table_typst(block, widths))
    else
      if not records and block.t == 'Header' and block.level == 2 and pandoc.utils.stringify(block.content):match('^4%.') then
        out:insert(pagebreak())
      end
      local figure_number = not records and block.t == 'Para' and pandoc.utils.stringify(block.content):match('^图 (%d)')
      if figure_number then
        if tonumber(figure_number) % 2 == 1 and tonumber(figure_number) > 1 then
          out:insert(pagebreak())
        end
        out:insert(pandoc.RawBlock('typst', '#block(breakable: false, above: 8pt, below: 10pt)['))
      end
      out:insert(block)
      if not records and block.t == 'Figure' then
        out:insert(pandoc.RawBlock('typst', ']'))
      end
    end
  end
  return pandoc.Pandoc(out, doc.meta)
end
