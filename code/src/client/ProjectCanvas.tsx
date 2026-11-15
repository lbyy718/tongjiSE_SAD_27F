import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { CONTENT_KINDS, MEMBER_ROLES, RELATION_KINDS, combinationKey, defaultRole, kindLabel, roleLabel, type BlockKind, type MemberRole, type BlockVersion, type Command, type Plan, type Project, type RelationKind } from '../domain';

export { kindLabel } from '../domain';
const edgeLabel: Record<RelationKind, string> = { reference: '参考', modify: '修改目标', produce: '产物' };
export interface ProjectApi {
  read(sessionId: string): Promise<{ project: Project; location: string }>;
  bind(sessionId: string, planId: string): Promise<{ project: Project; location: string }>;
  command(sessionId: string, command: Command, revision: number): Promise<{ project: Project; location: string }>;
  import(sessionId: string, planId: string, paths: readonly string[], revision: number): Promise<{ project: Project; location: string }>;
}
interface Editor { blockId?: string; kind: BlockKind; title: string; content: string; path: string }
export function ProjectCanvas({ project, plan, busy, onCommand, onPlan, onError }: {
  project: Project; plan?: Plan; busy: boolean; onCommand: (command: Command) => Promise<void>; onPlan: (id: string) => void; onError: (message: string) => void;
}) {
  const [selected, setSelected] = useState<string>();
  const [editor, setEditor] = useState<Editor>();
  const [planTitle, setPlanTitle] = useState('');
  const [categoryTitle, setCategoryTitle] = useState('');
  const [zoom, setZoom] = useState(1);
  const [positions, setPositions] = useState<Record<string, { x: number; y: number }>>({});
  const [edge, setEdge] = useState<{ source: string; target: string; kind: RelationKind }>({ source: '', target: '', kind: 'reference' });
  const drag = useRef<{ id: string; x: number; y: number; left: number; top: number; moved: boolean } | undefined>(undefined);
  const stage = useRef<HTMLDivElement>(null);
  useEffect(() => { setSelected(undefined); setEditor(undefined); setPositions({}); setPlanTitle(plan?.title ?? ''); }, [plan?.id]);
  useEffect(() => { setPositions({}); }, [project.revision]);
  const members = plan?.members ?? [];
  const member = members.find((item) => item.blockId === selected);
  const block = project.blocks.find((item) => item.id === selected);
  const version = block?.versions.find((item) => item.id === member?.versionId);
  const getPosition = (id: string) => positions[id] ?? members.find((item) => item.blockId === id) ?? { x: 0, y: 0 };
  const width = Math.max(950, ...members.map((item) => getPosition(item.blockId).x + 260));
  const height = Math.max(540, ...members.map((item) => getPosition(item.blockId).y + 170));
  const dirty = plan && (!plan.versions.length || combinationKey(plan) !== combinationKey(plan.versions.at(-1)!));
  async function act(command: Command) { try { await onCommand(command); } catch (cause) { onError(cause instanceof Error ? cause.message : String(cause)); } }
  function edit(value?: BlockVersion) {
    setEditor(value ? { blockId: value.blockId, kind: block!.kind, title: value.title, content: value.content, path: value.path ?? '' } : { kind: 'text', title: '', content: '', path: '' });
  }
  function begin(event: PointerEvent<HTMLButtonElement>, id: string) {
    if (event.button !== 0 || busy) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const position = getPosition(id);
    drag.current = { id, x: event.clientX, y: event.clientY, left: position.x, top: position.y, moved: false };
    setSelected(id);
  }
  function move(event: PointerEvent<HTMLButtonElement>) {
    const value = drag.current;
    if (!value) return;
    const dx = (event.clientX - value.x) / zoom;
    const dy = (event.clientY - value.y) / zoom;
    if (Math.abs(dx) + Math.abs(dy) > 3) value.moved = true;
    if (value.moved) setPositions((current) => ({ ...current, [value.id]: { x: Math.max(0, value.left + dx), y: Math.max(0, value.top + dy) } }));
  }
  function end() {
    const value = drag.current; drag.current = undefined;
    if (value?.moved && plan) {
      const position = getPosition(value.id);
      void act({ type: 'member.move', planId: plan.id, blockId: value.id, x: position.x, y: position.y });
    }
  }
  return <div className="ts-object-workspace">
    <div className="ts-object-toolbar">
      <label>方案<select aria-label="对象方案" value={plan?.id ?? ''} onChange={(event) => onPlan(event.target.value)}>{!project.plans.length && <option value="">尚无方案</option>}{project.plans.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}</select></label>
      <form className="ts-create-plan" onSubmit={(event) => { event.preventDefault(); void act({ type: 'plan.create', title: planTitle || '新方案' }); }}><input aria-label="方案名称" value={planTitle} onChange={(event) => setPlanTitle(event.target.value)} placeholder="新方案名称" maxLength={200} /><button className="ts-button" disabled={busy || !planTitle.trim()}>＋ 新方案</button></form>
      {plan && <><button className="ts-button" disabled={busy} onClick={() => { if (planTitle.trim()) void act({ type: 'plan.rename', planId: plan.id, title: planTitle }); }}>重命名</button><button className="ts-button ts-primary" disabled={busy || (!dirty && plan.versions.length > 0)} onClick={() => void act({ type: 'plan.save', planId: plan.id })}>保存方案</button><button className="ts-button" disabled={busy || !plan.versions.length} onClick={() => void act({ type: 'plan.fork', planId: plan.id, versionId: plan.versions.at(-1)!.id, title: `${plan.title} · 派生` })}>从已存版派生</button></>}
    </div>
    {plan ? <>
      <div className="ts-graph-actions"><button className="ts-button" disabled={busy} onClick={() => edit()}>＋ 对象块</button><span>{members.length} 个对象 · {plan.relations.length} 条关系 · {dirty ? '组合有修改' : `已保存 ${plan.versions.length} 版`}</span><div className="ts-zoom"><button aria-label="缩小画布" onClick={() => setZoom((value) => Math.max(.4, value - .1))}>−</button><button aria-label="重置画布缩放" onClick={() => setZoom(1)}>{Math.round(zoom * 100)}%</button><button aria-label="放大画布" onClick={() => setZoom((value) => Math.min(1.6, value + .1))}>＋</button></div></div>
      <div ref={stage} className="ts-graph-scroll" tabIndex={0} aria-label="对象关系画布"><div style={{ width: width * zoom, height: height * zoom }}><div className="ts-graph-plane" style={{ width, height, transform: `scale(${zoom})`, transformOrigin: '0 0' }}>
        <svg className="ts-graph-edges" width={width} height={height} aria-label="对象引用关系"><defs><marker id="ts-edge-arrow" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0,0 L8,4 L0,8 Z" fill="currentColor" /></marker></defs>{plan.relations.map((relation) => {
          const from = getPosition(relation.source); const to = getPosition(relation.target);
          const x1 = from.x + 220; const y1 = from.y + 64; const x2 = to.x; const y2 = to.y + 64;
          const path = `M ${x1} ${y1} C ${x1 + 65} ${y1}, ${x2 - 65} ${y2}, ${x2} ${y2}`;
          return <g key={relation.id} className={`ts-edge ts-edge-${relation.kind}`}><path d={path} fill="none" markerEnd="url(#ts-edge-arrow)" /><text x={(x1 + x2) / 2} y={(y1 + y2) / 2 - 9}>{edgeLabel[relation.kind]}</text></g>;
        })}</svg>
        {members.map((item) => { const value = project.blocks.find((candidate) => candidate.id === item.blockId)!; const saved = value.versions.find((candidate) => candidate.id === item.versionId)!; const position = getPosition(item.blockId); return <button key={item.blockId} className={`ts-block ts-block-${value.kind} ${selected === item.blockId ? 'ts-block-selected' : ''}`} style={{ left: position.x, top: position.y }} onPointerDown={(event) => begin(event, item.blockId)} onPointerMove={move} onPointerUp={end} onPointerCancel={() => { drag.current = undefined; setPositions({}); }} onKeyDown={(event) => { if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) { event.preventDefault(); void act({ type: 'member.move', planId: plan.id, blockId: item.blockId, x: position.x + (event.key === 'ArrowLeft' ? -20 : event.key === 'ArrowRight' ? 20 : 0), y: position.y + (event.key === 'ArrowUp' ? -20 : event.key === 'ArrowDown' ? 20 : 0) }); } }} onClick={() => setSelected(item.blockId)} onDoubleClick={() => { setSelected(item.blockId); setEditor({ blockId: value.id, kind: value.kind, title: saved.title, content: saved.content, path: saved.path ?? '' }); }}><span className="ts-block-badges"><span>{project.categories?.find((category) => category.id === item.categoryId)?.title ?? kindLabel[value.kind]} · {roleLabel[item.role ?? defaultRole(value.kind)]}</span><small>v{saved.number}</small></span><strong>{saved.title}</strong><span className="ts-block-description">{saved.path ?? (saved.content.slice(0, 80) || '尚未填写内容')}</span></button>; })}
        {!members.length && <div className="ts-graph-empty">直接在右侧提出任务，让 AI 查找并组织相关内容。<br />也可导入文件、补充文本或规则，再设置用途和分类。</div>}
      </div></div></div>
      <section className="ts-object-inspector" aria-label="对象与引用编辑">
        <details><summary>项目自定义分类</summary><form className="ts-relation-form" onSubmit={async (event) => { event.preventDefault(); try { await onCommand({ type: 'category.create', title: categoryTitle }); setCategoryTitle(''); } catch (cause) { onError(cause instanceof Error ? cause.message : String(cause)); } }}><input aria-label="自定义分类名称" placeholder="例如：问题、决策、测试结果" maxLength={200} value={categoryTitle} onChange={(event) => setCategoryTitle(event.target.value)} /><button className="ts-button" disabled={busy || !categoryTitle.trim()}>创建分类</button></form><p>{project.categories?.map((item) => item.title).join(' · ') || '用户和 AI 可以创建项目分类。'}</p></details>
        {member && block && <div className="ts-inspector-heading"><label>本方案用途 <select aria-label="本方案用途" disabled={busy} value={member.role ?? defaultRole(block.kind)} onChange={(event) => void act({ type: 'member.classify', planId: plan.id, blockId: block.id, role: event.target.value as MemberRole, categoryId: member.categoryId })}>{MEMBER_ROLES.map((role) => <option key={role} value={role}>{roleLabel[role]}</option>)}</select></label><label>自定义分类 <select aria-label="自定义分类" disabled={busy} value={member.categoryId ?? ''} onChange={(event) => void act({ type: 'member.classify', planId: plan.id, blockId: block.id, role: member.role ?? defaultRole(block.kind), categoryId: event.target.value || undefined })}><option value="">未分类</option>{project.categories?.map((category) => <option key={category.id} value={category.id}>{category.title}</option>)}</select></label></div>}
        <details><summary>复用项目已有对象</summary><div className="ts-object-library">{project.blocks.map((item) => <label key={item.id}>{kindLabel[item.kind]} · {item.versions.at(-1)!.title}<select aria-label={`加入对象版本 ${item.id}`} value="" disabled={busy} onChange={(event) => { if (event.target.value) void act({ type: 'member.set', planId: plan.id, blockId: item.id, versionId: event.target.value }); }}><option value="">选择版本加入 / 替换</option>{item.versions.map((value) => <option key={value.id} value={value.id}>v{value.number} · {value.title}</option>)}</select></label>)}</div></details>
        {version && block && <><div className="ts-inspector-heading"><strong>{version.title}</strong><span>{kindLabel[block.kind]}</span><select aria-label="对象内容版本" value={version.id} onChange={(event) => void act({ type: 'member.set', planId: plan.id, blockId: block.id, versionId: event.target.value })}>{block.versions.map((item) => <option key={item.id} value={item.id}>对象 v{item.number} · {new Date(item.savedAt).toLocaleString('zh-CN')}</option>)}</select><button className="ts-button" disabled={busy} onClick={() => edit(version)}>编辑并保存新对象版本</button><button className="ts-button" disabled={busy} onClick={() => { void act({ type: 'member.remove', planId: plan.id, blockIds: [block.id] }); setSelected(undefined); }}>从方案移除</button></div><details><summary>查看固定内容与来源</summary><p>{version.path ?? '内联内容'} · {version.author === 'ai' ? 'AI 操作' : '界面操作'} · {block.id}</p><pre>{version.content}</pre></details></>}
        <form className="ts-relation-form" onSubmit={(event) => { event.preventDefault(); void act({ type: 'relation.add', planId: plan.id, ...edge }); }}><select aria-label="引用来源对象" value={edge.source} onChange={(event) => setEdge({ ...edge, source: event.target.value })}><option value="">来源对象</option>{members.map((item) => <option key={item.blockId} value={item.blockId}>{project.blocks.find((candidate) => candidate.id === item.blockId)!.versions.find((candidate) => candidate.id === item.versionId)!.title}</option>)}</select><select aria-label="引用类型" value={edge.kind} onChange={(event) => setEdge({ ...edge, kind: event.target.value as RelationKind })}>{RELATION_KINDS.map((kind) => <option key={kind} value={kind}>{edgeLabel[kind]}</option>)}</select><select aria-label="引用目标对象" value={edge.target} onChange={(event) => setEdge({ ...edge, target: event.target.value })}><option value="">目标对象</option>{members.map((item) => <option key={item.blockId} value={item.blockId}>{project.blocks.find((candidate) => candidate.id === item.blockId)!.versions.find((candidate) => candidate.id === item.versionId)!.title}</option>)}</select><button className="ts-button" disabled={busy || !edge.source || !edge.target || edge.source === edge.target}>添加关系</button></form>
        {!!plan.relations.length && <ul className="ts-relation-list">{plan.relations.map((relation) => <li key={relation.id}><span>{project.blocks.find((item) => item.id === relation.source)?.versions.find((item) => item.id === members.find((member) => member.blockId === relation.source)?.versionId)?.title} → {edgeLabel[relation.kind]} → {project.blocks.find((item) => item.id === relation.target)?.versions.find((item) => item.id === members.find((member) => member.blockId === relation.target)?.versionId)?.title}</span><button className="ts-icon-button" aria-label="删除引用关系" disabled={busy} onClick={() => void act({ type: 'relation.remove', planId: plan.id, relationId: relation.id })}>×</button></li>)}</ul>}
        {!!plan.versions.length && <details><summary>方案组合历史（{plan.versions.length}）</summary><ul>{plan.versions.map((item) => <li key={item.id}>方案 v{item.number} · {item.members.length} 个对象 · {item.relations.length} 条关系 <button className="ts-button" disabled={busy} onClick={() => void act({ type: 'plan.fork', planId: plan.id, versionId: item.id, title: `${plan.title} · 从 v${item.number} 派生` })}>从此版派生</button></li>)}</ul></details>}
      </section>
    </> : <div className="ts-placeholder"><h2>创建第一份对象方案</h2><p>方案由对象版本和引用关系组成。输入名称后点击“＋ 新方案”。</p></div>}
    {editor && plan && <div className="ts-modal-backdrop"><form className="ts-object-dialog" role="dialog" aria-modal="true" aria-label={editor.blockId ? '编辑对象版本' : '新建对象块'} onSubmit={async (event) => { event.preventDefault(); try { await onCommand(editor.blockId ? { type: 'block.save', planId: plan.id, blockId: editor.blockId, title: editor.title, content: editor.content, path: editor.path || undefined } : { type: 'block.create', planId: plan.id, kind: editor.kind, title: editor.title, content: editor.content, path: editor.path || undefined }); setEditor(undefined); } catch (cause) { onError(cause instanceof Error ? cause.message : String(cause)); } }}><h2>{editor.blockId ? '保存新的对象版本' : '新建对象块'}</h2><label>对象类型<select disabled={!!editor.blockId} value={editor.kind} onChange={(event) => setEditor({ ...editor, kind: event.target.value as BlockKind })}>{[...CONTENT_KINDS, ...(editor.blockId && !CONTENT_KINDS.some((kind) => kind === editor.kind) ? [editor.kind] : [])].map((kind) => <option key={kind} value={kind}>{kindLabel[kind]}</option>)}</select></label><label>名称<input autoFocus value={editor.title} required maxLength={200} onChange={(event) => setEditor({ ...editor, title: event.target.value })} /></label><label>关联路径（可选）<input value={editor.path} onChange={(event) => setEditor({ ...editor, path: event.target.value })} /></label><label>对象正文 / 配置<textarea rows={12} value={editor.content} onChange={(event) => setEditor({ ...editor, content: event.target.value })} /></label><p>保存生成新对象版本，仅更新当前方案草稿；已保存的组合与其他方案保持原引用。</p><div><button className="ts-button" type="button" onClick={() => setEditor(undefined)}>取消</button><button className="ts-button ts-primary" disabled={busy || !editor.title.trim()}>保存对象版本</button></div></form></div>}
  </div>;
}
