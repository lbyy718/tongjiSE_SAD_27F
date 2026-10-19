$if(highlighting-definitions)$
$highlighting-definitions$
$endif$
#let ink = rgb("#293a38")
#let accent = rgb("#4d756b")
#let muted = rgb("#64736e")
#let border = rgb("#d8e2dd")
#let pale = rgb("#f1f6f3")
#let horizontalrule = line(length: 100%, stroke: 0.5pt + border)
#set document(title: "$title$", author: "course project 20")
#set text(font: ("Microsoft YaHei", "Arial"), size: $if(body-font-size)$$body-font-size$$else$10pt$endif$, lang: "zh", fill: ink)
#set page(paper: "a4", flipped: $if(landscape)$true$else$false$endif$, margin: (x: 17mm, top: 18mm, bottom: 17mm), header: context {
  if counter(page).get().first() > 1 {
    text(size: 8pt, fill: muted)[TraceSpace · $running-title$]
    v(3pt)
    line(length: 100%, stroke: 0.5pt + border)
  }
}, footer: context {
  align(right, text(size: 8pt, fill: muted)[course project 20 · #counter(page).display("1")])
})
#set par(justify: true, leading: $if(body-leading)$$body-leading$$else$0.65em$endif$, spacing: $if(body-spacing)$$body-spacing$$else$0.8em$endif$)
#set heading(numbering: none)
#show heading.where(level: 1): set text(size: 18pt, weight: "bold", fill: ink)
#show heading.where(level: 2): it => block(above: 1.3em, below: 0.7em)[
  #text(size: 15pt, weight: "bold", fill: ink)[#it.body]
]
#show heading.where(level: 3): set text(size: 11.5pt, weight: "bold", fill: accent)
#show heading.where(level: 4): set text(size: 11pt, weight: "bold", fill: accent)
#show link: set text(fill: accent)
#show raw: set text(font: ("Consolas", "Microsoft YaHei"), size: 9pt)
#set table(inset: (x: 6pt, y: 7pt), stroke: 0.4pt + border, fill: (x, y) => if calc.odd(y) { pale } else { white })
#show table: it => {
  set text(size: $if(records-only)$8pt$else$9pt$endif$)
  set par(justify: false, leading: 0.5em, spacing: 0pt)
  it
}
#show table.cell.where(y: 0): set text(weight: "bold", fill: accent)
#set figure(gap: 8pt)
#show figure.caption: set text(size: 9pt, fill: muted)
#set enum(indent: 1.2em, body-indent: 0.4em, spacing: 0.65em)
#set list(indent: 0.7em, body-indent: 0.5em, spacing: 0.6em)
$if(compact-title)$
#text(size: 22pt, weight: "bold")[TraceSpace · $title$]
#v(5pt)
#text(size: 10pt, fill: muted)[$subtitle$ · course project 20 · $if(report-date)$$report-date$$else$2026 年 10 月 12 日$endif$]
#v(8pt)
$else$
#v(22mm)
#text(size: 10pt, weight: "bold", fill: accent)[$if(assignment-label)$$assignment-label$$else$SYSTEM ANALYSIS & DESIGN · ASSIGNMENT 1$endif$]
#v(12mm)
#text(size: 38pt, weight: "bold", fill: ink)[TraceSpace]
#v(5mm)
#text(size: 21pt, weight: "bold")[$title$]
#v(5mm)
#text(size: 12pt, fill: muted)[$subtitle$]
#v(12mm)
#text(size: 11pt)[$if(product-description)$$product-description$$else$AI 任务可视化工作台$endif$]
#v(3mm)
#text(size: 10pt, fill: muted)[$if(product-tagline)$$product-tagline$$else$组织任务 · 检查执行 · 尝试方案 · 保存成果$endif$]
#v(1fr)
#block(width: 100%, inset: 14pt, fill: pale, radius: 5pt)[
  #text(weight: "bold", fill: accent)[course project 20]
  #v(7pt)
  赵晨瑞 2450324　　桑治 2451200
  #linebreak()
  庞乐鸣 2451460　　李柏言 2452281
  #v(7pt)
  系统分析与设计 42036701 · $if(report-date)$$report-date$$else$2026 年 10 月 12 日$endif$
]
#pagebreak()
$endif$
$if(toc)$
#show outline.entry: it => context {
  let major = it.level == 2
  set text(size: if major { 10.5pt } else { 9.5pt }, weight: if major { "bold" } else { "regular" }, fill: if major { ink } else { muted })
  block(width: 100%, height: 6mm, above: if major { 2mm } else { 0pt }, inset: (left: if major { 0pt } else { 12pt }))[
    #link(it.element.location(), grid(columns: (1fr, auto), column-gutter: 10pt,
      it.element.body,
      str(counter(page).at(it.element.location()).first())
    ))
  ]
}
#outline(title: [目录], depth: 3, indent: 12pt)
#pagebreak()
$endif$
$body$
