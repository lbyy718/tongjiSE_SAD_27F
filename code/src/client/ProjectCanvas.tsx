import { useEffect, useId, useRef, useState } from 'react';
import { ObjectDetails } from './canvas/ObjectDetails';
import { RelationEditor } from './canvas/RelationEditor';
import { ObjectLibrary } from './canvas/ObjectLibrary';
import { PlanHistory } from './canvas/PlanHistory';
import { useCanvasInteraction } from './canvas/useCanvasInteraction';
import { RELATION_SUGGESTIONS, combinationKey, relationLabel, type MemberRole, type BlockVersion, type Command, type Plan, type Project } from '../domain';
import { CanvasObjects } from './canvas/CanvasObjects';
import { ObjectDialog, type ObjectEditor } from './canvas/ObjectDialog';
import { zoomAt } from './canvas-viewport';
interface ObjectDraft { versionId: string; title: string; content: string }
export function ProjectCanvas({ project, plan, busy, onCommand, onPlan, onError }: {
  project: Project; plan?: Plan; busy: boolean; onCommand: (command: Command) => Promise<void>; onPlan: (id: string) => void; onError: (message: string) => void;
}) {
  const [selected, setSelected] = useState<string>();
  const [editor, setEditor] = useState<ObjectEditor>();
  const [objectDrafts, setObjectDrafts] = useState<Record<string, ObjectDraft>>({});
  const [renaming, setRenaming] = useState(false);
  const [planTitle, setPlanTitle] = useState('');
  const [newPlan, setNewPlan] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [menu, setMenu] = useState<'add' | 'more'>();
  const [drawer, setDrawer] = useState<'object' | 'library' | 'history'>();
  const [pendingRelation, setPendingRelation] = useState<{ source: string; target: string }>();
  const [selectedRelation, setSelectedRelation] = useState<string>();
  const addButton = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const cancelRename = useRef(false);
  const marker = useId().replace(/:/g, '');
  const members = plan?.members ?? [];
  const member = members.find((item) => item.blockId === selected);
  const block = project.blocks.find((item) => item.id === selected);
  const version = block?.versions.find((item) => item.id === member?.versionId);
  const draftKey = plan && block ? `${plan.id}:${block.id}` : '';
  const objectDraft = objectDrafts[draftKey];
  const objectTitle = objectDraft?.title ?? version?.title ?? '';
  const objectContent = objectDraft?.content ?? version?.content ?? '';
  const objectChanged = !!version && (objectTitle !== version.title || objectContent !== version.content);
  function changeObject(patch: Partial<Pick<ObjectDraft, 'title' | 'content'>>) { if (version) setObjectDrafts((current) => ({ ...current, [draftKey]: { ...(current[draftKey] ?? { versionId: version.id, title: version.title, content: version.content }), ...patch } })); }
  function clearObjectDraft(key = draftKey) { setObjectDrafts((current) => { const next = { ...current }; delete next[key]; return next; }); }
  async function saveObject() {
    if (!plan || !block || !version || !objectChanged) return;
    if (objectDraft?.versionId !== version.id) { onError('对象已有更新，请复制当前草稿，核对最新版本后再保存。'); return; }
    const key = draftKey;
    if (await act({ type: 'block.save', planId: plan.id, blockId: block.id, title: objectTitle, content: objectContent, path: version.path })) clearObjectDraft(key);
  }
  const dirty = plan && (!plan.versions.length || combinationKey(plan) !== combinationKey(plan.versions.at(-1)!));
  const titleOf = (id: string) => { const item = members.find((value) => value.blockId === id); return project.blocks.find((value) => value.id === id)?.versions.find((value) => value.id === item?.versionId)?.title ?? '内容'; };
  const interaction = useCanvasInteraction({
    plan, revision: project.revision, busy, act, onSelect: select,
    onClear: () => { setSelected(undefined); setSelectedRelation(undefined); setDrawer(undefined); },
    onStart: () => { setPendingRelation(undefined); setSelectedRelation(undefined); setMenu(undefined); },
    onConnect: (source, target) => {
      const relation = plan?.relations.find((item) => item.source === source && item.target === target);
      if (relation) { selectRelation(relation.id); return; }
      setPendingRelation({ source, target }); setSelectedRelation(undefined); setSelected(undefined); setDrawer(undefined);
    },
  });
  const { stage, view, viewRef, connection, changeView, fit, cancel: cancelInteraction, cancelConnection, begin, move, end } = interaction;
  useEffect(() => { setSelected(undefined); setSelectedRelation(undefined); setPendingRelation(undefined); setEditor(undefined); setDrawer(undefined); setMenu(undefined); setRenaming(false); setPlanTitle(plan?.title ?? ''); }, [plan?.id]);
  const activeRelation = plan?.relations.find((item) => item.id === selectedRelation || `${item.source}:${item.target}` === selectedRelation);
  const editingRelation = pendingRelation ?? activeRelation;
  const relationOptions = Array.from(new Set([...RELATION_SUGGESTIONS, ...project.plans.flatMap((item) => item.relations.map(relationLabel))]));

  useEffect(() => { if (!renaming) setPlanTitle(plan?.title ?? ''); }, [plan?.title, renaming]);
  useEffect(() => { if (renaming) { titleRef.current?.focus(); titleRef.current?.select(); } }, [renaming]);
  useEffect(() => {
    if (!menu) return;
    const close = (event: globalThis.PointerEvent) => { if (!(event.target as Element).closest('.ts-canvas-menu-host')) setMenu(undefined); };
    document.addEventListener('pointerdown', close);
    menuRef.current?.querySelector<HTMLButtonElement>('button')?.focus();
    return () => document.removeEventListener('pointerdown', close);
  }, [menu]);
  async function act(command: Command): Promise<boolean> { try { await onCommand(command); return true; } catch (cause) { onError(cause instanceof Error ? cause.message : String(cause)); return false; } }
  function edit(value?: BlockVersion, role: MemberRole = 'note') { setMenu(undefined); const draft = value && plan ? objectDrafts[`${plan.id}:${value.blockId}`] : undefined; setEditor(value ? { blockId: value.blockId, versionId: draft?.versionId ?? value.id, title: draft?.title ?? value.title, content: draft?.content ?? value.content, path: value.path ?? '' } : { title: '', content: '', path: '', role }); }
  function select(id: string) { setSelectedRelation(undefined); setPendingRelation(undefined); setSelected(id); setDrawer('object'); }
  function selectRelation(id: string) { if (!plan?.relations.some((item) => item.id === id)) return; setPendingRelation(undefined); setSelectedRelation(id); setSelected(undefined); setDrawer(undefined); setMenu(undefined); }
  async function rename() {
    setRenaming(false);
    if (cancelRename.current) { cancelRename.current = false; setPlanTitle(plan?.title ?? ''); return; }
    const title = planTitle.trim();
    if (plan && title && title !== plan.title) { if (!await act({ type: 'plan.rename', planId: plan.id, title })) setPlanTitle(plan.title); }
    else setPlanTitle(plan?.title ?? '');
  }
  return <div className="ts-object-workspace" onKeyDown={(event) => {
    if (menu && ['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      const buttons = Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? []);
      const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (index + (event.key === 'ArrowUp' ? -1 : 1) + buttons.length) % buttons.length;
      event.preventDefault(); buttons[next]?.focus();
    }
    if (event.key === 'Delete' && activeRelation && plan && !busy && !(event.target as Element).closest('input,textarea,select,[contenteditable="true"]')) { event.preventDefault(); void act({ type: 'relation.remove', planId: plan.id, relationId: activeRelation.id }); setSelectedRelation(undefined); }
    if (event.key === 'Escape') { cancelConnection(); setPendingRelation(undefined); setMenu(undefined); setSelectedRelation(undefined); if (!editor && !newPlan && !renaming) { setDrawer(undefined); setSelected(undefined); stage.current?.focus(); } }
  }}>
    <div className="ts-canvas-toolbar">
      <div className="ts-plan-identity">
        {renaming ? <input ref={titleRef} className="ts-plan-title-input" aria-label="方案名称" maxLength={200} value={planTitle} onChange={(event) => setPlanTitle(event.target.value)} onBlur={() => void rename()} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); } if (event.key === 'Escape') { event.stopPropagation(); cancelRename.current = true; event.currentTarget.blur(); } }} /> : <select className="ts-plan-switch" aria-label="切换方案" disabled={busy} value={plan?.id ?? ''} onChange={(event) => onPlan(event.target.value)}>{!project.plans.length && <option value="">尚无方案</option>}{project.plans.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}</select>}
        <button className="ts-icon-button" aria-label="新建空白方案" title="新建空白方案" disabled={busy} onClick={() => { setNewTitle(''); setNewPlan(true); }}>＋</button>
        <span className={`ts-plan-state${dirty ? ' ts-plan-dirty' : ''}`} title="对象修改与布局自动保存；方案版本固定当前对象版本、用途及关系。">{busy ? '正在保存…' : plan ? dirty ? '修改已保存 · 待固定版本' : `方案 v${plan.versions.length}` : '从对话或对象开始'}</span>
      </div>
      <div className="ts-canvas-toolbar-actions">
        <button className="ts-button" disabled={!plan || !dirty || busy} onClick={() => { if (plan) void act({ type: 'plan.save', planId: plan.id }); }}>保存方案版本</button>
        <button className="ts-icon-button" aria-label="方案历史" title="方案历史" disabled={!plan} onClick={() => { setMenu(undefined); setDrawer('history'); setSelected(undefined); }}>◷</button>
        <div className="ts-canvas-menu-host"><button ref={addButton} className="ts-button ts-primary" disabled={!plan || busy} aria-expanded={menu === 'add'} aria-haspopup="menu" onClick={() => setMenu(menu === 'add' ? undefined : 'add')}>＋ 添加对象</button>{menu === 'add' && <div ref={menuRef} className="ts-canvas-menu" role="menu" aria-label="添加对象"><button role="menuitem" onClick={() => edit(undefined, 'instruction')}>任务要求 <small>本次任务的目标与约束</small></button><button role="menuitem" onClick={() => edit()}>新建对象 <small>资料、正文或补充说明</small></button><button role="menuitem" onClick={() => { setMenu(undefined); setDrawer('library'); setSelected(undefined); }}>使用已有对象 <small>选择已有版本或创建独立副本</small></button><p>项目文件从左侧加入，也可用自然语言让 AI 查找和组织。</p></div>}</div>
        <div className="ts-canvas-menu-host"><button className="ts-icon-button" aria-label="更多方案操作" aria-haspopup="menu" aria-expanded={menu === 'more'} onClick={() => setMenu(menu === 'more' ? undefined : 'more')}>⋯</button>{menu === 'more' && <div ref={menuRef} className="ts-canvas-menu" role="menu" aria-label="更多方案操作"><button role="menuitem" disabled={!plan || busy} onClick={() => { if (plan) void act({ type: 'plan.fork', planId: plan.id, title: `${plan.title} · 派生` }); setMenu(undefined); }}>从当前方案派生 <small>固定当前修改，再创建新方案</small></button><button role="menuitem" disabled={!plan || busy} onClick={() => { setMenu(undefined); cancelRename.current = false; setRenaming(true); }}>重命名方案</button></div>}</div>
      </div>
    </div>
    <div className={`ts-canvas-body${drawer ? ' ts-canvas-has-drawer' : ''}`}>
      <div className="ts-canvas-surface">
        <div ref={stage} className="ts-graph-viewport" tabIndex={0} aria-label="对象关系画布" style={{ backgroundPosition: `${view.x}px ${view.y}px`, backgroundSize: `${24 * view.zoom}px ${24 * view.zoom}px` }} onPointerDown={(event) => begin(event)} onPointerMove={move} onPointerUp={end} onPointerCancel={cancelInteraction} onKeyDown={(event) => {
          if (event.target !== event.currentTarget) return;
          if (['+', '=', '-'].includes(event.key)) { event.preventDefault(); changeView(zoomAt(viewRef.current, viewRef.current.zoom * (event.key === '-' ? .85 : 1.15), event.currentTarget.clientWidth / 2, event.currentTarget.clientHeight / 2)); }
          if (event.key === '0') { event.preventDefault(); fit(); }
        }}>
          <CanvasObjects project={project} plan={plan} selected={selected} activeRelation={activeRelation} busy={busy} marker={marker}
            interaction={interaction} titleOf={titleOf} onSelect={select} onEdit={edit} onRelation={selectRelation} act={act} />
          {!members.length && <div className="ts-canvas-empty"><span className="ts-canvas-empty-symbol">◇</span><h2>{plan ? '添加本方案使用的对象' : '从一个任务开始'}</h2><p>在右侧描述任务，让 AI 查找和组织材料。<br />也可以手动添加对象或从对象库复用。</p><button className="ts-button" disabled={busy} onPointerDown={(event) => event.stopPropagation()} onClick={() => { if (plan) edit(); else { setNewTitle(''); setNewPlan(true); } }}>{plan ? '添加第一份内容' : '创建方案'}</button></div>}
        </div>
        <datalist id={`${marker}-relations`}>{relationOptions.map((label) => <option key={label} value={label} />)}</datalist>
        {editingRelation && plan && <RelationEditor
          relation={editingRelation} existing={pendingRelation ? undefined : activeRelation} optionsId={`${marker}-relations`} busy={busy} titleOf={titleOf}
          onSave={async (label, description) => {
            const command: Command = pendingRelation ? { type: 'relation.add', planId: plan.id, ...pendingRelation, label, description } : { type: 'relation.update', planId: plan.id, relationId: activeRelation!.id, label, description };
            if (!await act(command)) return false;
            setSelectedRelation(activeRelation?.id ?? `${editingRelation.source}:${editingRelation.target}`); setPendingRelation(undefined); return true;
          }}
          onDelete={() => { if (activeRelation) void act({ type: 'relation.remove', planId: plan.id, relationId: activeRelation.id }).then((saved) => { if (saved) setSelectedRelation(undefined); }); }}
          onClose={() => { setPendingRelation(undefined); setSelectedRelation(undefined); }}
        />}
        <div className="ts-canvas-caption"><span>{members.length} 个对象 · {plan?.relations.length ?? 0} 条关系</span><span>{connection ? '拖向目标对象 · Esc 取消' : '拖动连接点创建关系 · 点击线条编辑'}</span></div>
        <div className="ts-canvas-zoom" aria-label="画布视图"><button title="缩小" aria-label="缩小画布" onClick={() => { const bounds = { width: stage.current!.clientWidth, height: stage.current!.clientHeight }; changeView(zoomAt(viewRef.current, view.zoom / 1.2, bounds.width / 2, bounds.height / 2)); }}>−</button><button title="恢复 100%" aria-label="重置画布缩放" onClick={() => { const bounds = { width: stage.current!.clientWidth, height: stage.current!.clientHeight }; changeView(zoomAt(viewRef.current, 1, bounds.width / 2, bounds.height / 2)); }}>{Math.round(view.zoom * 100)}%</button><button title="放大" aria-label="放大画布" onClick={() => { const bounds = { width: stage.current!.clientWidth, height: stage.current!.clientHeight }; changeView(zoomAt(viewRef.current, view.zoom * 1.2, bounds.width / 2, bounds.height / 2)); }}>＋</button><button aria-label="适应全部内容" title="适应全部内容（0）" onClick={fit}>⤢</button></div>
      </div>
      {drawer && <aside className="ts-canvas-drawer" aria-label={drawer === 'object' ? '对象详情' : drawer === 'library' ? '项目对象库' : '方案历史'}><header><div><small>{drawer === 'object' ? 'CONTENT' : drawer === 'library' ? 'LIBRARY' : 'HISTORY'}</small><h3>{drawer === 'object' ? version?.title ?? '对象详情' : drawer === 'library' ? '项目对象库' : '方案历史'}</h3></div><button className="ts-icon-button" aria-label="关闭画布面板" onClick={() => { setDrawer(undefined); setSelected(undefined); }}>×</button></header>
        <div className="ts-canvas-drawer-body">
          {drawer === 'object' && plan && member && version && block && <ObjectDetails
            key={`${plan.id}:${block.id}`} project={project} plan={plan} member={member} block={block} version={version}
            busy={busy} title={objectTitle} content={objectContent} changed={objectChanged} optionsId={`${marker}-relations`}
            act={act} titleOf={titleOf} onChange={changeObject} onSave={saveObject} onCancel={() => clearObjectDraft()}
            onExpand={() => edit(version)} onRelation={selectRelation} onClose={() => { setSelected(undefined); setDrawer(undefined); }}
          />}
          {drawer === 'library' && plan && <ObjectLibrary project={project} plan={plan} busy={busy} act={act} />}
          {drawer === 'history' && plan && <PlanHistory project={project} plan={plan} busy={busy} act={act} />}
        </div>
      </aside>}
    </div>
    {(editor || newPlan) && <ObjectDialog editor={editor} newPlan={newPlan} newTitle={newTitle} project={project} busy={busy}
      returnFocus={addButton} onChange={setEditor} onTitle={setNewTitle} onClose={() => { setEditor(undefined); setNewPlan(false); }} onSubmit={async () => {
      if (editor?.blockId && plan) {
        const current = project.blocks.find((item) => item.id === editor.blockId)?.versions.find((item) => item.id === plan.members.find((member) => member.blockId === editor.blockId)?.versionId);
        if (!current || current.id !== editor.versionId) { onError('对象已有更新，请核对最新版本后再保存。'); return; }
        if (editor.title === current.title && editor.content === current.content && (editor.path || undefined) === current.path) { clearObjectDraft(`${plan.id}:${editor.blockId}`); setEditor(undefined); return; }
      }
      let command: Command;
      if (newPlan) command = { type: 'plan.create', title: newTitle.trim() };
      else if (editor && plan) command = editor.blockId ? { type: 'block.save', planId: plan.id, blockId: editor.blockId, title: editor.title, content: editor.content, path: editor.path || undefined } : { type: 'block.create', planId: plan.id, title: editor.title, content: editor.content, path: editor.path || undefined, role: editor.role, categoryId: editor.categoryId };
      else return;
      if (await act(command)) { if (editor?.blockId && plan) clearObjectDraft(`${plan.id}:${editor.blockId}`); setEditor(undefined); setNewPlan(false); addButton.current?.focus(); }
    }} />}
  </div>;
}
