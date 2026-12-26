local function typst(blocks)
  local doc = pandoc.Pandoc(blocks):walk({ Para = function(para)
    local body = pandoc.write(pandoc.Pandoc({ pandoc.Plain(para.content) }), 'typst')
    return pandoc.RawBlock('typst', '#par[' .. body .. ']\n#v(8pt)\n')
  end })
  return pandoc.write(doc, 'typst')
end

local function raw(text)
  return pandoc.RawBlock('typst', text)
end

local function table_block(tbl)
  local widths = ({ [2] = { 27, 73 }, [3] = { 23, 35, 42 }, [4] = { 21, 25, 29, 25 } })[#tbl.colspecs]
  local head = pandoc.utils.stringify(tbl.head)
  if head:match('编号') then widths = { 7, 25, 32, 36 } end
  local columns = {}
  for _, width in ipairs(widths) do columns[#columns + 1] = width .. 'fr' end
  local chunks = { '#table(columns: (' .. table.concat(columns, ', ') .. '), align: left,' }
  local function row(row)
    local cells = {}
    for _, cell in ipairs(row.cells) do
      local content = pandoc.Pandoc(cell.contents):walk({ Code = function(code)
        return pandoc.Str(code.text:gsub('([_/%-%.])', '%1\226\128\139'))
      end })
      cells[#cells + 1] = 'table.cell(breakable: false)[' .. pandoc.write(content, 'typst') .. ']'
    end
    chunks[#chunks + 1] = table.concat(cells, ', ') .. ','
  end
  chunks[#chunks + 1] = 'table.header(repeat: true,'
  for _, item in ipairs(tbl.head.rows) do row(item) end
  chunks[#chunks + 1] = '),'
  for _, body in ipairs(tbl.bodies) do
    for _, item in ipairs(body.head) do row(item) end
    for _, item in ipairs(body.body) do row(item) end
  end
  chunks[#chunks + 1] = ')'
  local content = table.concat(chunks, '\n')
  if head:match('概念') then content = '#block(breakable: false)[' .. content .. ']' end
  return raw(content)
end

function Pandoc(doc)
  local blocks = pandoc.List()
  local started = false
  for _, block in ipairs(doc.blocks) do
    if block.t == 'Header' and block.level == 2 and pandoc.utils.stringify(block.content):match('^1%.') then started = true end
    if started then
      if block.t == 'Table' then blocks:insert(table_block(block)) else blocks:insert(block) end
    end
  end
  local out = pandoc.List({ raw('#set table(inset: (x: 8pt, y: 9pt))\n#show table: it => { set text(size: 9pt); set par(justify: false, leading: 0.75em, spacing: 0pt); it }') })
  local i = 1
  while i <= #blocks do
    local block = blocks[i]
    local next_block = blocks[i + 1]
    local pending_heading = block.t == 'Header' and next_block and next_block.t == 'Figure'
    local figure = pending_heading and next_block or (block.t == 'Figure' and block or nil)
    local picture
    if figure then figure:walk({ Image = function(image) picture = image end }) end
    local ui = picture and (picture.src:match('实机_') or picture.src:match('界面_'))
    local activity = picture and picture.src:match('协作发布%.svg$')
    if figure and (ui or activity) then
      local content = pending_heading and typst({ block }) .. '\n' or ''
      if pending_heading then i = i + 1 end
      local caption = typst(figure.caption.long)
      local path = picture.src:gsub('\\', '\\\\'):gsub('"', '\\"')
      local height = activity and '320mm' or (picture.src:match('实机_工作空间') and '112mm' or (picture.src:match('界面_协作') and '88mm' or '140mm'))
      content = content .. '#figure(image("' .. path .. '", width: 100%, height: ' .. height .. ', fit: "contain"), numbering: none, caption: [' .. caption .. '], placement: none)\n'
      while blocks[i + 1] and blocks[i + 1].t == 'Para' do
        i = i + 1
        content = content .. typst({ blocks[i] }) .. '\n'
      end
      if picture.src:match('界面_协作') and blocks[i + 1] and blocks[i + 1].t == 'Header' then
        i = i + 1
        content = content .. typst({ blocks[i] })
        if blocks[i + 1] and blocks[i + 1].t == 'BulletList' then
          i = i + 1
          content = content .. typst({ blocks[i] })
        end
      end
      out:insert(raw('#page(paper: "' .. (activity and 'a3' or 'a4') .. '", flipped: ' .. tostring(not activity) .. ', margin: (x: 17mm, top: 18mm, bottom: 17mm))[' .. content .. ']'))
    else
      local title = block.t == 'Header' and pandoc.utils.stringify(block.content) or ''
      if block.t == 'Header' and ((block.level == 2 and not title:match('^9%.')) or title:match('^2%.4 ') or title:match('^2%.7 ') or title:match('^6%.3 ')) then
        out:insert(raw('#pagebreak(weak: true)'))
      end
      if figure and picture then
        if pending_heading then
          out:insert(block)
          i = i + 1
        end
        local path = picture.src:gsub('\\', '\\\\'):gsub('"', '\\"')
        local height = (picture.src:match('逻辑架构') or picture.src:match('模块结构')) and '76mm' or '150mm'
        out:insert(raw('#figure(image("' .. path .. '", width: 100%, height: ' .. height .. ', fit: "contain"), numbering: none, caption: [' .. typst(figure.caption.long) .. '], placement: none)'))
      elseif block.t == 'Header' and title:match('^%[%d%]') then
        local content = typst({ block })
        local labels = { '资料内容', '设计影响', '取舍与验证' }
        local paragraph_index = 0
        while blocks[i + 1] and blocks[i + 1].t == 'Para' do
          i = i + 1
          paragraph_index = paragraph_index + 1
          if paragraph_index > 1 then
            content = content .. '\n#block(above: 5pt, below: 4pt, sticky: true)[#text(size: 10pt, weight: "bold", fill: accent)[' .. (labels[paragraph_index - 1] or '补充说明') .. ']]\n'
          end
          content = content .. '\n' .. typst({ blocks[i] })
        end
        out:insert(raw('#block(breakable: false, above: 16pt, below: 12pt)[' .. content .. ']'))
      elseif block.t == 'Header' and title:match('^9%.') and blocks[i + 1] then
        local content = typst({ block }) .. '\n' .. typst({ blocks[i + 1] })
        i = i + 1
        out:insert(raw('#block(breakable: false)[' .. content .. ']'))
      elseif block.t == 'Para' then out:insert(raw('#block(breakable: false)[' .. typst({ block }) .. ']'))
      else out:insert(block) end
    end
    i = i + 1
  end
  return pandoc.Pandoc(out, doc.meta)
end
