import { useEffect, useId, useRef, useState, type PointerEvent } from 'react';
import { CONTENT_KINDS, MEMBER_ROLES, RELATION_KINDS, combinationKey, defaultRole, kindLabel, roleLabel, type BlockKind, type MemberRole, type BlockVersion, type Command, type Plan, type Project, type RelationKind } from '../domain';
import { fitViewport, zoomAt, type Viewport } from './canvas-viewport';

export { kindLabel } from '../domain';
const edgeLabel: Record<RelationKind, string> = { reference: '参考', modify: '修改目标', produce: '产物' };
export interface ProjectApi {
  read(sessionId: string): Promise<{ project: Project; location: string }>;
  bind(sessionId: string, planId: string): Promise<{ project: Project; location: string }>;
  stage(sessionId: string, planId?: string): Promise<{ project: Project; location: string }>;
  command(sessionId: string, command: Command, revision: number): Promise<{ project: Project; location: string }>;
  import(sessionId: string, planId: string, paths: readonly string[], revision: number): Promise<{ project: Project; location: string }>;
}
interface Editor { blockId?: string; kind: BlockKind; title: string; content: string; path: string }
export function ProjectCanvas({ project, plan, busy, onCommand, onPlan, onError, onSettings }: {
  project: Project; plan?: Plan; busy: boolean; onCommand: (command: Command) => Promise<void>; onPlan: (id: string) => void; onError: (message: string) => void; onSettings?: () => void;
}) {
  const [selected, setSelected] = useState<string>();
  const [editor, setEditor] = useState<Editor>();
  const [renaming, setRenaming] = useState(false);
  const [planTitle, setPlanTitle] = useState('');
  const [newPlan, setNewPlan] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [menu, setMenu] = useState<'add' | 'more'>();
  const [drawer, setDrawer] = useState<'object' | 'library' | 'history'>();
  const [query, setQuery] = useState('');
  const [view, setView] = useState<Viewport>({ x: 24, y: 24, zoom: 1 });
  const viewRef = useRef(view);
  const [positions, setPositions] = useState<Record<string, { x: number; y: number }>>({});
  const [edge, setEdge] = useState<{ target: string; kind: RelationKind }>({ target: '', kind: 'reference' });
  const drag = useRef<{ id?: string; x: number; y: number; left: number; top: number; moved: boolean } | undefined>(undefined);
  const stage = useRef<HTMLDivElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const cancelRename = useRef(false);
  const marker = useId().replace(/:/g, '');
  const members = plan?.members ?? [];
  const member = members.find((item) => item.blockId === selected);
  const block = project.blocks.find((item) => item.id === selected);
  const version = block?.versions.find((item) => item.id === member?.versionId);
  const dirty = plan && (!plan.versions.length || combinationKey(plan) !== combinationKey(plan.versions.at(-1)!));
  const getPosition = (id: string) => positions[id] ?? members.find((item) => item.blockId === id) ?? { x: 0, y: 0 };
  const titleOf = (id: string) => { const item = members.find((value) => value.blockId === id); return project.blocks.find((value) => value.id === id)?.versions.find((value) => value.id === item?.versionId)?.title ?? '内容'; };
  function changeView(next: Viewport) { viewRef.current = next; setView(next); }
  function localPoint(clientX: number, clientY: number) { const element = stage.current!; const bounds = element.getBoundingClientRect(); return { x: (clientX - bounds.left) * element.clientWidth / Math.max(1, bounds.width), y: (clientY - bounds.top) * element.clientHeight / Math.max(1, bounds.height) }; }
  function fit() { const element = stage.current; if (element) changeView(fitViewport(members.map((item) => getPosition(item.blockId)), element.clientWidth, element.clientHeight)); }
  useEffect(() => { setSelected(undefined); setEditor(undefined); setDrawer(undefined); setMenu(undefined); setRenaming(false); setPositions({}); setPlanTitle(plan?.title ?? ''); }, [plan?.id]);
  useEffect(() => {
    const element = stage.current;
    if (!element) return;
    let frame: number;
    const resize = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(() => { changeView(fitViewport(members, element.clientWidth, element.clientHeight)); }); };
    const observer = new ResizeObserver(resize);
    observer.observe(element);
    resize();
    return () => { cancelAnimationFrame(frame); observer.disconnect(); };
  }, [plan?.id, members.length]);
  useEffect(() => { if (!renaming) setPlanTitle(plan?.title ?? ''); }, [plan?.title, renaming]);
  useEffect(() => { setPositions({}); }, [project.revision]);
  useEffect(() => { if (renaming) { titleRef.current?.focus(); titleRef.current?.select(); } }, [renaming]);
  useEffect(() => {
    const element = stage.current;
    if (!element) return;
    const wheel = (event: WheelEvent) => { event.preventDefault(); const point = localPoint(event.clientX, event.clientY); changeView(zoomAt(viewRef.current, viewRef.current.zoom * Math.exp(-event.deltaY * .0015), point.x, point.y)); };
    element.addEventListener('wheel', wheel, { passive: false });
    return () => element.removeEventListener('wheel', wheel);
  }, [plan?.id]);
  useEffect(() => {
    if (!menu) return;
    const close = (event: globalThis.PointerEvent) => { if (!(event.target as Element).closest('.ts-canvas-menu-host')) setMenu(undefined); };
    document.addEventListener('pointerdown', close);
    menuRef.current?.querySelector<HTMLButtonElement>('button')?.focus();
    return () => document.removeEventListener('pointerdown', close);
  }, [menu]);
  async function act(command: Command): Promise<boolean> { try { await onCommand(command); return true; } catch (cause) { onError(cause instanceof Error ? cause.message : String(cause)); return false; } }
  function edit(value?: BlockVersion, kind: BlockKind = 'text') { setMenu(undefined); setEditor(value ? { blockId: value.blockId, kind: block!.kind, title: value.title, content: value.content, path: value.path ?? '' } : { kind, title: '', content: '', path: '' }); }
  function select(id: string) { setSelected(id); setDrawer('object'); setEdge({ target: '', kind: 'reference' }); }
  function begin(event: PointerEvent<HTMLDivElement>, id?: string) {
    if (event.button !== 0 && event.button !== 1) return;
    if (id && busy) return;
    if (!id && (event.target as Element).closest('.ts-block')) return;
    event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId);
    const position = id ? getPosition(id) : viewRef.current;
    const point = localPoint(event.clientX, event.clientY);
    drag.current = { id, x: point.x, y: point.y, left: position.x, top: position.y, moved: false };
    setMenu(undefined);
  }
  function move(event: PointerEvent<HTMLDivElement>) {
    const value = drag.current;
    if (!value) return;
    const point = localPoint(event.clientX, event.clientY);
    const dx = point.x - value.x; const dy = point.y - value.y;
    if (Math.abs(dx) + Math.abs(dy) > 4) value.moved = true;
    if (!value.moved) return;
    if (value.id) setPositions((current) => ({ ...current, [value.id!]: { x: Math.max(0, value.left + dx / viewRef.current.zoom), y: Math.max(0, value.top + dy / viewRef.current.zoom) } }));
    else changeView({ ...viewRef.current, x: value.left + dx, y: value.top + dy });
  }
  function end() {
    const value = drag.current; drag.current = undefined;
    if (!value) return;
    if (value.id && value.moved && plan) { const position = getPosition(value.id); void act({ type: 'member.move', planId: plan.id, blockId: value.id, x: position.x, y: position.y }); }
    else if (value.id) select(value.id);
    else if (!value.moved) { setSelected(undefined); setDrawer(undefined); }
  }
  async function rename() {
    setRenaming(false);
    if (cancelRename.current) { cancelRename.current = false; setPlanTitle(plan?.title ?? ''); return; }
    const title = planTitle.trim();
    if (plan && title && title !== plan.title) { if (!await act({ type: 'plan.rename', planId: plan.id, title })) setPlanTitle(plan.title); }
    else setPlanTitle(plan?.title ?? '');
  }
  const related = plan?.relations.filter((relation) => relation.source === selected || relation.target === selected) ?? [];
  return <div className="ts-object-workspace" onKeyDown={(event) => {
    if (menu && ['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      const buttons = Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? []);
      const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (index + (event.key === 'ArrowUp' ? -1 : 1) + buttons.length) % buttons.length;
      event.preventDefault(); buttons[next]?.focus();
    }
    if (event.key === 'Escape') { setMenu(undefined); if (!editor && !newPlan && !renaming) { setDrawer(undefined); setSelected(undefined); stage.current?.focus(); } }
  }}>
    <div className="ts-canvas-toolbar">
      <div className="ts-plan-identity">
        <select className="ts-plan-switch" aria-label="切换方案" value={plan?.id ?? ''} onChange={(event) => onPlan(event.target.value)}>{!project.plans.length && <option value="">尚无方案</option>}{project.plans.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}</select>
        {renaming ? <input ref={titleRef} className="ts-plan-title-input" aria-label="方案名称" maxLength={200} value={planTitle} onChange={(event) => setPlanTitle(event.target.value)} onBlur={() => void rename()} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); } if (event.key === 'Escape') { event.stopPropagation(); cancelRename.current = true; event.currentTarget.blur(); } }} /> : <button className="ts-plan-title" disabled={!plan || busy} title="点击编辑方案名称" onClick={() => { cancelRename.current = false; setRenaming(true); }}>{plan?.title ?? '任务画布'}<span aria-hidden="true">✎</span></button>}
        <span className={`ts-plan-state${dirty ? ' ts-plan-dirty' : ''}`} title="内容编辑已持久保存；保存版本用于固定整套方案。">{busy ? '保存中…' : plan ? dirty ? '有新修改' : `v${plan.versions.length}` : '从对话或内容开始'}</span>
      </div>
      <div className="ts-canvas-toolbar-actions">
        <div className="ts-canvas-menu-host"><button ref={addButton} className="ts-button ts-primary" disabled={!plan || busy} aria-expanded={menu === 'add'} aria-haspopup="menu" onClick={() => setMenu(menu === 'add' ? undefined : 'add')}>＋ 添加内容</button>{menu === 'add' && <div ref={menuRef} className="ts-canvas-menu" role="menu" aria-label="添加内容"><button role="menuitem" onClick={() => edit(undefined, 'text')}>文本说明 <small>补充想法与要求</small></button><button role="menuitem" onClick={() => edit(undefined, 'rule')}>可复用规则 <small>多次任务共用</small></button><button role="menuitem" onClick={() => { setMenu(undefined); setDrawer('library'); setSelected(undefined); }}>项目内容库 <small>复用已有内容版本</small></button><p>实际文件从左侧加入，或直接让 AI 查找。</p></div>}</div>
        <div className="ts-canvas-menu-host"><button className="ts-icon-button" aria-label="方案操作" aria-haspopup="menu" aria-expanded={menu === 'more'} onClick={() => setMenu(menu === 'more' ? undefined : 'more')}>⋯</button>{menu === 'more' && <div ref={menuRef} className="ts-canvas-menu" role="menu" aria-label="方案操作"><button role="menuitem" onClick={() => { setMenu(undefined); setNewTitle(''); setNewPlan(true); }}>新建方案</button><button role="menuitem" disabled={!plan || !dirty || busy} onClick={() => { if (plan) void act({ type: 'plan.save', planId: plan.id }); setMenu(undefined); }}>保存版本</button><button role="menuitem" disabled={!plan?.versions.length || busy} onClick={() => { if (plan) void act({ type: 'plan.fork', planId: plan.id, versionId: plan.versions.at(-1)!.id, title: `${plan.title} · 派生` }); setMenu(undefined); }}>从最新保存版派生</button><button role="menuitem" disabled={!plan} onClick={() => { setMenu(undefined); setDrawer('history'); setSelected(undefined); }}>方案历史 <small>{plan?.versions.length ?? 0} 个版本</small></button>{onSettings && <button role="menuitem" onClick={() => { setMenu(undefined); onSettings(); }}>项目分类设置</button>}</div>}</div>
      </div>
    </div>
    <div className={`ts-canvas-body${drawer ? ' ts-canvas-has-drawer' : ''}`}>
      <div className="ts-canvas-surface">
        <div ref={stage} className="ts-graph-viewport" tabIndex={0} aria-label="对象关系画布" style={{ backgroundPosition: `${view.x}px ${view.y}px`, backgroundSize: `${24 * view.zoom}px ${24 * view.zoom}px` }} onPointerDown={(event) => begin(event)} onPointerMove={move} onPointerUp={end} onPointerCancel={() => { drag.current = undefined; setPositions({}); }} onKeyDown={(event) => {
          if (event.target !== event.currentTarget) return;
          if (['+', '=', '-'].includes(event.key)) { event.preventDefault(); changeView(zoomAt(viewRef.current, viewRef.current.zoom * (event.key === '-' ? .85 : 1.15), event.currentTarget.clientWidth / 2, event.currentTarget.clientHeight / 2)); }
          if (event.key === '0') { event.preventDefault(); fit(); }
        }}>
          <div className="ts-graph-transform" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})` }}>
            <svg className="ts-graph-edges" width={Math.max(1000, ...members.map((item) => item.x + 400))} height={Math.max(700, ...members.map((item) => item.y + 250))} aria-label="对象引用关系"><defs><marker id={marker} markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0,0 L8,4 L0,8 Z" fill="currentColor" /></marker></defs>{plan?.relations.map((relation) => { const from = getPosition(relation.source); const to = getPosition(relation.target); const x1 = from.x + 220; const y1 = from.y + 66; const x2 = to.x; const y2 = to.y + 66; return <g key={relation.id} className={`ts-edge ts-edge-${relation.kind}`}><path d={`M${x1},${y1} C${x1 + 65},${y1} ${x2 - 65},${y2} ${x2},${y2}`} fill="none" markerEnd={`url(#${marker})`} /><text x={(x1 + x2) / 2} y={(y1 + y2) / 2 - 9}>{edgeLabel[relation.kind]}</text></g>; })}</svg>
            {members.map((item) => { const value = project.blocks.find((candidate) => candidate.id === item.blockId)!; const saved = value.versions.find((candidate) => candidate.id === item.versionId)!; const position = getPosition(item.blockId); return <div role="button" tabIndex={0} aria-label={`${saved.title} · ${roleLabel[item.role ?? defaultRole(value.kind)]} · v${saved.number}`} aria-pressed={selected === item.blockId} key={item.blockId} className={`ts-block ts-block-${value.kind} ${selected === item.blockId ? 'ts-block-selected' : ''}`} style={{ left: position.x, top: position.y }} onPointerDown={(event) => { event.stopPropagation(); begin(event, item.blockId); }} onPointerMove={(event) => { event.stopPropagation(); move(event); }} onPointerUp={(event) => { event.stopPropagation(); end(); }} onDoubleClick={() => { select(item.blockId); setEditor({ blockId: value.id, kind: value.kind, title: saved.title, content: saved.content, path: saved.path ?? '' }); }} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); select(item.blockId); } if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key) && plan && !busy) { event.preventDefault(); void act({ type: 'member.move', planId: plan.id, blockId: item.blockId, x: position.x + (event.key === 'ArrowLeft' ? -20 : event.key === 'ArrowRight' ? 20 : 0), y: position.y + (event.key === 'ArrowUp' ? -20 : event.key === 'ArrowDown' ? 20 : 0) }); } }}><span className="ts-block-badges"><span>{project.categories?.find((category) => category.id === item.categoryId)?.title ?? kindLabel[value.kind]}</span><small>v{saved.number}</small></span><strong>{saved.title}</strong><span className="ts-block-description">{saved.path ?? saved.content.slice(0, 100)}</span><span className="ts-block-role">{roleLabel[item.role ?? defaultRole(value.kind)]}</span></div>; })}
          </div>
          {!members.length && <div className="ts-canvas-empty"><span className="ts-canvas-empty-symbol">◇</span><h2>{plan ? '把相关内容放在一起' : '从一个任务开始'}</h2><p>在右侧描述任务，让 AI 查找和组织材料。<br />也可以先添加内容，逐步形成方案。</p><button className="ts-button" disabled={busy} onPointerDown={(event) => event.stopPropagation()} onClick={() => { if (plan) edit(); else { setNewTitle(''); setNewPlan(true); } }}>{plan ? '添加第一份内容' : '创建方案'}</button></div>}
        </div>
        <div className="ts-canvas-caption"><span>{members.length} 项内容 · {plan?.relations.length ?? 0} 条关联</span><span title="滚轮缩放 · 拖动空白平移 · 选中内容查看详情">滚轮缩放 · 拖动平移</span></div>
        <div className="ts-canvas-zoom" aria-label="画布视图"><button title="缩小" aria-label="缩小画布" onClick={() => { const bounds = { width: stage.current!.clientWidth, height: stage.current!.clientHeight }; changeView(zoomAt(viewRef.current, view.zoom / 1.2, bounds.width / 2, bounds.height / 2)); }}>−</button><button title="恢复 100%" aria-label="重置画布缩放" onClick={() => { const bounds = { width: stage.current!.clientWidth, height: stage.current!.clientHeight }; changeView(zoomAt(viewRef.current, 1, bounds.width / 2, bounds.height / 2)); }}>{Math.round(view.zoom * 100)}%</button><button title="放大" aria-label="放大画布" onClick={() => { const bounds = { width: stage.current!.clientWidth, height: stage.current!.clientHeight }; changeView(zoomAt(viewRef.current, view.zoom * 1.2, bounds.width / 2, bounds.height / 2)); }}>＋</button><button aria-label="适应全部内容" title="适应全部内容（0）" onClick={fit}>⤢</button></div>
      </div>
      {drawer && <aside className="ts-canvas-drawer" aria-label={drawer === 'object' ? '内容详情' : drawer === 'library' ? '项目内容库' : '方案历史'}><header><div><small>{drawer === 'object' ? 'CONTENT' : drawer === 'library' ? 'LIBRARY' : 'HISTORY'}</small><h3>{drawer === 'object' ? version?.title ?? '内容详情' : drawer === 'library' ? '项目内容库' : '方案历史'}</h3></div><button className="ts-icon-button" aria-label="关闭画布面板" onClick={() => { setDrawer(undefined); setSelected(undefined); }}>×</button></header>
        <div className="ts-canvas-drawer-body">
          {drawer === 'object' && plan && member && version && block && <>
            <div className="ts-detail-section"><label>本方案用途<select aria-label="本方案用途" disabled={busy} value={member.role ?? defaultRole(block.kind)} onChange={(event) => void act({ type: 'member.classify', planId: plan.id, blockId: block.id, role: event.target.value as MemberRole, categoryId: member.categoryId })}>{MEMBER_ROLES.map((role) => <option key={role} value={role}>{roleLabel[role]}</option>)}</select></label><label>分类<select aria-label="自定义分类" disabled={busy} value={member.categoryId ?? ''} onChange={(event) => void act({ type: 'member.classify', planId: plan.id, blockId: block.id, role: member.role ?? defaultRole(block.kind), categoryId: event.target.value || undefined })}><option value="">未分类</option>{project.categories?.map((category) => <option key={category.id} value={category.id}>{category.title}</option>)}</select></label>{onSettings && <button className="ts-text-button" onClick={onSettings}>管理项目分类</button>}</div>
            <div className="ts-detail-section"><div className="ts-detail-heading"><h4>内容版本</h4><button className="ts-text-button" disabled={busy} onClick={() => edit(version)}>编辑内容</button></div><select aria-label="对象内容版本" disabled={busy} value={version.id} onChange={(event) => void act({ type: 'member.set', planId: plan.id, blockId: block.id, versionId: event.target.value })}>{block.versions.map((item) => <option key={item.id} value={item.id}>v{item.number} · {new Date(item.savedAt).toLocaleString('zh-CN')}</option>)}</select><p className="ts-source-path">{version.path ?? '内联内容'} · {version.author === 'ai' ? 'AI' : '手动'}</p><pre className="ts-content-excerpt">{version.content || '暂无正文'}</pre></div>
            <div className="ts-detail-section"><h4>关联内容 <span>{related.length}</span></h4>{related.map((relation) => <div className="ts-associated" key={relation.id}><span>{relation.source === block.id ? '→' : '←'} {edgeLabel[relation.kind]} · {titleOf(relation.source === block.id ? relation.target : relation.source)}</span><button className="ts-icon-button" aria-label="删除引用关系" disabled={busy} onClick={() => void act({ type: 'relation.remove', planId: plan.id, relationId: relation.id })}>×</button></div>)}<form className="ts-add-relation" onSubmit={async (event) => { event.preventDefault(); if (await act({ type: 'relation.add', planId: plan.id, source: block.id, ...edge })) setEdge({ target: '', kind: 'reference' }); }}><select aria-label="引用类型" value={edge.kind} onChange={(event) => setEdge({ ...edge, kind: event.target.value as RelationKind })}>{RELATION_KINDS.map((kind) => <option key={kind} value={kind}>{edgeLabel[kind]}</option>)}</select><select aria-label="关联到内容" value={edge.target} onChange={(event) => setEdge({ ...edge, target: event.target.value })}><option value="">选择内容</option>{members.filter((item) => item.blockId !== block.id).map((item) => <option key={item.blockId} value={item.blockId}>{titleOf(item.blockId)}</option>)}</select><button className="ts-button" disabled={busy || !edge.target}>添加关联</button></form></div>
            <button className="ts-text-button ts-danger" disabled={busy} onClick={async () => { if (await act({ type: 'member.remove', planId: plan.id, blockIds: [block.id] })) { setSelected(undefined); setDrawer(undefined); } }}>从当前方案移除</button>
          </>}
          {drawer === 'library' && plan && <><input autoFocus className="ts-library-search" aria-label="搜索项目内容" placeholder="搜索名称或文件路径…" value={query} onChange={(event) => setQuery(event.target.value)} /><p className="ts-drawer-hint">选取具体版本加入方案。已有内容可以切换版本。</p>{project.blocks.filter((item) => { const latest = item.versions.at(-1)!; return `${latest.title} ${latest.path ?? ''}`.toLowerCase().includes(query.toLowerCase()); }).map((item) => <div className="ts-library-item" key={item.id}><small>{kindLabel[item.kind]}{members.some((member) => member.blockId === item.id) ? ' · 已在方案中' : ''}</small><strong>{item.versions.at(-1)!.title}</strong><select aria-label={`加入对象版本 ${item.id}`} value="" disabled={busy} onChange={(event) => { if (event.target.value) void act({ type: 'member.set', planId: plan.id, blockId: item.id, versionId: event.target.value }); }}><option value="">选择版本加入</option>{[...item.versions].reverse().map((value) => <option key={value.id} value={value.id}>v{value.number} · {value.title}</option>)}</select></div>)}{!project.blocks.length && <p className="ts-drawer-hint">项目还没有内容，先添加文本或导入文件。</p>}</>}
          {drawer === 'history' && plan && <><p className="ts-drawer-hint">历史版本固定当时的内容和关联。从旧版派生可继续尝试，原记录保留。</p>{[...plan.versions].reverse().map((item) => <div className="ts-history-item" key={item.id}><div><strong>版本 {item.number}</strong><time>{new Date(item.savedAt).toLocaleString('zh-CN')}</time></div><p>{item.members.length} 项内容 · {item.relations.length} 条关联</p><button className="ts-button" disabled={busy} onClick={() => void act({ type: 'plan.fork', planId: plan.id, versionId: item.id, title: `${plan.title} · 从 v${item.number} 派生` })}>从此版派生</button></div>)}{!plan.versions.length && <button className="ts-button" disabled={busy} onClick={() => void act({ type: 'plan.save', planId: plan.id })}>保存首个版本</button>}</>}
        </div>
      </aside>}
    </div>
    {(editor || newPlan) && <div className="ts-modal-backdrop"><form className="ts-object-dialog" role="dialog" aria-modal="true" aria-label={newPlan ? '新建方案' : editor?.blockId ? '编辑对象版本' : '新建内容'} onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); setEditor(undefined); setNewPlan(false); addButton.current?.focus(); } if (event.key === 'Tab') { const items = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('input:not(:disabled),select:not(:disabled),textarea:not(:disabled),button:not(:disabled)')); const first = items[0]; const last = items.at(-1); if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); } else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); } } }} onSubmit={async (event) => {
      event.preventDefault();
      let command: Command;
      if (newPlan) command = { type: 'plan.create', title: newTitle.trim() };
      else if (editor && plan) command = editor.blockId ? { type: 'block.save', planId: plan.id, blockId: editor.blockId, title: editor.title, content: editor.content, path: editor.path || undefined } : { type: 'block.create', planId: plan.id, kind: editor.kind, title: editor.title, content: editor.content, path: editor.path || undefined };
      else return;
      if (await act(command)) { setEditor(undefined); setNewPlan(false); addButton.current?.focus(); }
    }}><h2>{newPlan ? '新建方案' : editor?.blockId ? '编辑内容' : '添加内容'}</h2>{newPlan ? <label>方案名称<input autoFocus required maxLength={200} value={newTitle} placeholder="例如：需求报告的另一种方案" onChange={(event) => setNewTitle(event.target.value)} /></label> : editor && <><label>内容类型<select disabled={!!editor.blockId} value={editor.kind} onChange={(event) => setEditor({ ...editor, kind: event.target.value as BlockKind })}>{[...CONTENT_KINDS, ...(editor.blockId && !CONTENT_KINDS.some((kind) => kind === editor.kind) ? [editor.kind] : [])].map((kind) => <option key={kind} value={kind}>{kindLabel[kind]}</option>)}</select></label><label>名称<input autoFocus required maxLength={200} value={editor.title} onChange={(event) => setEditor({ ...editor, title: event.target.value })} /></label><label>关联路径（可选）<input value={editor.path} onChange={(event) => setEditor({ ...editor, path: event.target.value })} /></label><label>正文<textarea rows={9} value={editor.content} onChange={(event) => setEditor({ ...editor, content: event.target.value })} /></label><p>保存新内容版本，旧方案继续保留原引用。</p></>}<div><button className="ts-button" type="button" onClick={() => { setEditor(undefined); setNewPlan(false); addButton.current?.focus(); }}>取消</button><button className="ts-button ts-primary" disabled={busy || !(newPlan ? newTitle.trim() : editor?.title.trim())}>{newPlan ? '创建方案' : '保存内容'}</button></div></form></div>}
  </div>;
}
