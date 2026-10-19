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
      cells[#cells + 1] = 'table.cell(breakable: false)[' .. pandoc.write(doc, 'typst') .. ']'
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

local function typst_blocks(blocks)
  return pandoc.write(pandoc.Pandoc(blocks), 'typst')
end

local function spaced_paragraph(block)
  local content = pandoc.List(block.content)
  local prefix = ''
  if content[1] and content[1].t == 'Strong' then
    prefix = '#block(above: 12pt, below: 5pt, sticky: true)[#text(weight: "bold", fill: accent)['
      .. typst_blocks({ pandoc.Plain(content[1].content) }) .. ']]\n'
    content:remove(1)
    if content[1] and content[1].t == 'Space' then content:remove(1) end
  end
  return pandoc.RawBlock('typst', prefix .. '#par[' .. typst_blocks({ pandoc.Plain(content) }) .. ']\n#v(8pt)\n')
end

local function srs_layout(blocks)
  local result = pandoc.List()
  local pending = pandoc.List()
  local section = ''
  local figure_index = 0
  local index = 1
  while index <= #blocks do
    local block = blocks[index]
    local title = block.t == 'Header' and pandoc.utils.stringify(block.content) or ''
    if block.t == 'Header' and block.level <= 3 then section = title end
    if block.t == 'Header' and block.level == 4 then
      local body = typst_blocks({ block })
      while blocks[index + 1] and blocks[index + 1].t == 'Para' do
        index = index + 1
        body = body .. spaced_paragraph(blocks[index]).text .. '\n'
      end
      result:insert(pandoc.RawBlock('typst', '#block(breakable: false, above: 12pt, below: 8pt)[' .. body .. ']'))
    elseif block.t == 'Header' and block.level == 3 and
      (title:match('^4%.6') or title:match('^4%.7') or title:match('^7%.[2-8]')) then
      pending:insert(block)
    elseif #pending > 0 and block.t == 'Para' and not pandoc.utils.stringify(block.content):match('源文件') then
      pending:insert(block)
    elseif block.t == 'Figure' then
      figure_index = figure_index + 1
      local picture
      block:walk({ Image = function(image) picture = image end })
      local activity = picture and picture.src:match('活动图%.svg$')
      local ui = picture and picture.src:match('/20261019_')
      if activity or ui then
        local body = ''
        for _, item in ipairs(pending) do
          if item.t == 'Para' then body = body .. spaced_paragraph(item).text .. '\n'
          else body = body .. typst_blocks({ item }) .. '\n' end
        end
        pending = pandoc.List()
        local path = picture.src:gsub('\\', '\\\\'):gsub('"', '\\"')
        local caption = typst_blocks({ pandoc.Plain(block.caption.long[1] and block.caption.long[1].content or picture.caption) })
        local height = activity and '330mm' or '130mm'
        body = body .. '#figure(image("' .. path .. '", width: 100%, height: ' .. height
          .. ', fit: "contain"), numbering: none, caption: [图 ' .. figure_index .. '　' .. caption .. '], placement: none)\n'
        while blocks[index + 1] and blocks[index + 1].t == 'Para' do
          index = index + 1
          body = body .. spaced_paragraph(blocks[index]).text .. '\n'
        end
        result:insert(pandoc.RawBlock('typst', '#page(paper: "' .. (activity and 'a3' or 'a4')
          .. '", flipped: ' .. (ui and 'true' or 'false')
          .. ', margin: (x: 17mm, top: 18mm, bottom: 17mm))[' .. body .. ']'))
      else
        result:extend(pending)
        pending = pandoc.List()
        result:insert(block)
      end
    else
      result:extend(pending)
      pending = pandoc.List()
      if block.t == 'Header' and block.level == 2 and title:match('^[2-8]%.') then
        result:insert(pagebreak())
      elseif block.t == 'Header' and block.level == 3 and
        (title:match('^1%.2') or title:match('^4%.3') or title:match('^4%.4') or title:match('^4%.5') or title:match('^6%.4') or title:match('^6%.7')) then
        result:insert(pagebreak())
      elseif block.t == 'RawBlock' and block.text:match('^#table') and
        block.text:match('管理项目与策略') then
        result:insert(pagebreak())
      elseif block.t == 'Para' and section:match('^4%.3') and
        pandoc.utils.stringify(block.content):match('^执行与人工介入') then
        result:insert(pagebreak())
      end
      if block.t == 'Para' then result:insert(spaced_paragraph(block))
      else result:insert(block) end
    end
    index = index + 1
  end
  result:extend(pending)
  return result
end

function Pandoc(doc)
  local records = doc.meta['records-only'] == true
  local srs = doc.meta['document-kind'] and pandoc.utils.stringify(doc.meta['document-kind']) == 'srs'
  local in_contents = false
  local base = pandoc.utils.stringify(doc.meta['github-directory'])
  doc = doc:walk({ Link = function(link) return github_link(link, base) end })
  local out = pandoc.List()
  local table_index = 0
  local idea_widths = {
    { 35, 65 }, { 23, 47, 30 }, { 13, 42, 45 }, { 17, 39, 44 },
    { 24, 24, 52 }, { 14, 23, 63 }, { 25, 30, 45 }, { 25, 30, 45 },
    { 58, 42 }, { 30, 70 }
  }
  local srs_widths = {
    { 20, 80 }, { 25, 75 }, { 19, 38, 43 }, { 22, 78 },
    { 26, 74 }, { 23, 77 }, { 25, 75 }, { 15, 25, 60 }
  }
  for _, block in ipairs(doc.blocks) do
    if srs and block.t == 'Header' and block.level == 2 then
      in_contents = pandoc.utils.stringify(block.content) == '目录'
    end
    if srs and in_contents then
    elseif block.t == 'Header' and block.level == 1 then
    elseif records and block.t == 'BlockQuote' then
    elseif records and block.t == 'Header' and block.level == 2 then
    elseif records and block.t == 'Header' and block.level == 3 then
      block.level = 2
      out:insert(block)
    elseif block.t == 'Table' then
      table_index = table_index + 1
      local widths = records and { 12, 17, 12, 15, 13, 13, 18 } or (srs and srs_widths[table_index] or idea_widths[table_index])
      assert(widths and #widths == #block.colspecs, '表格列宽配置与列数不匹配：' .. table_index)
      out:insert(table_typst(block, widths))
    else
      if not records and not srs and block.t == 'Header' and block.level == 2 and pandoc.utils.stringify(block.content):match('^4%.') then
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
      if not records and not srs and block.t == 'Figure' then
        out:insert(pandoc.RawBlock('typst', ']'))
      end
    end
  end
  if srs then out = srs_layout(out) end
  return pandoc.Pandoc(out, doc.meta)
end
