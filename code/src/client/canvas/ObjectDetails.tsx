import { useState } from 'react';
import { MEMBER_ROLES, relationLabel, roleLabel, type Block, type BlockVersion, type Command, type Member, type MemberRole, type Plan, type Project } from '../../domain';

export function ObjectDetails({ project, plan, member, block, version, busy, title, content, changed, optionsId, act, titleOf, onChange, onSave, onCancel, onExpand, onRelation, onClose }: {
  project: Project;
  plan: Plan;
  member: Member;
  block: Block;
  version: BlockVersion;
  busy: boolean;
  title: string;
  content: string;
  changed: boolean;
  optionsId: string;
  act: (command: Command) => Promise<boolean>;
  titleOf: (id: string) => string;
  onChange: (patch: { title?: string; content?: string }) => void;
  onSave: () => Promise<void>;
  onCancel: () => void;
  onExpand: () => void;
  onRelation: (id: string) => void;
  onClose: () => void;
}) {
  const [edge, setEdge] = useState({ target: '', label: '', description: '' });
  const [reusePlanId, setReusePlanId] = useState('');
  const related = plan.relations.filter((item) => item.source === block.id || item.target === block.id);
  const latest = block.versions.at(-1)!;
  const origin = project.blocks.find((item) => item.id === block.origin?.blockId)?.versions.find((item) => item.id === block.origin?.versionId);
  const canReuse = !busy && project.plans.some((item) => item.id === reusePlanId && item.id !== plan.id);
  async function useVersion(versionId: string) {
    onCancel();
    await act({ type: 'member.set', planId: plan.id, blockId: block.id, versionId });
  }
  return <>
    <div className="ts-detail-section">
      <div className="ts-detail-heading"><h4>内容</h4><button className="ts-text-button" disabled={busy} onClick={onExpand}>展开编辑</button></div>
      <form className="ts-inline-object" onSubmit={(event) => { event.preventDefault(); void onSave(); }}>
        <input aria-label="对象名称" required maxLength={200} disabled={busy} value={title} onChange={(event) => onChange({ title: event.target.value })} />
        <textarea aria-label="对象正文" rows={Math.min(6, Math.max(3, content.split('\n').length, Math.ceil(content.length / 28)))} disabled={busy} value={content} placeholder="输入内容…" onChange={(event) => onChange({ content: event.target.value })} />
        {changed && <div className="ts-object-actions">
          <button className="ts-button ts-primary" disabled={busy || !title.trim()}>保存</button>
          <button type="button" className="ts-button" disabled={busy} onClick={onCancel}>取消</button>
        </div>}
      </form>
      <details className="ts-object-options">
        <summary>版本与来源 · v{version.number}</summary>
        <select aria-label="对象内容版本" disabled={busy || changed} value={version.id} onChange={(event) => void useVersion(event.target.value)}>
          {[...block.versions].reverse().map((item) => <option key={item.id} value={item.id}>v{item.number} · {new Date(item.savedAt).toLocaleString('zh-CN')}</option>)}
        </select>
        <p className="ts-source-path">{version.author === 'ai' ? 'AI' : '手动'}{version.path ? ` · ${version.path}` : ''}</p>
      </details>
      {latest.id !== version.id && <button className="ts-text-button" disabled={busy || changed} onClick={() => void useVersion(latest.id)}>改用最新 v{latest.number}</button>}
    </div>
    <div className="ts-detail-section">
      <h4>在当前方案中的使用</h4>
      <label>用途
        <select aria-label="本方案用途" disabled={busy} value={member.role ?? 'note'} onChange={(event) => void act({ type: 'member.classify', planId: plan.id, blockId: block.id, role: event.target.value as MemberRole, categoryId: member.categoryId })}>
          {MEMBER_ROLES.map((role) => <option key={role} value={role}>{roleLabel[role]}</option>)}
        </select>
      </label>
    </div>
    <div className="ts-detail-section">
      <h4>对象关系 <span>{related.length}</span></h4>
      {(['outgoing', 'incoming'] as const).map((direction) => {
        const relations = related.filter((item) => direction === 'outgoing' ? item.source === block.id : item.target === block.id);
        return relations.length ? <div className="ts-reference-group" key={direction}>
          <h5>{direction === 'outgoing' ? '从此对象出发' : '指向此对象'}</h5>
          {relations.map((relation) => {
            const other = direction === 'outgoing' ? relation.target : relation.source;
            return <div className="ts-associated" key={relation.id}>
              <button className="ts-text-button" title={`${titleOf(relation.source)} ${relationLabel(relation)} ${titleOf(relation.target)}`} onClick={() => onRelation(relation.id)}>
                {direction === 'outgoing' ? `${relationLabel(relation)} → ${titleOf(other)}` : `${titleOf(other)} → ${relationLabel(relation)}`}
                {relation.description && <small>{relation.description}</small>}
              </button>
              <button className="ts-icon-button" aria-label={`移除与${titleOf(other)}的关系`} disabled={busy} onClick={() => void act({ type: 'relation.remove', planId: plan.id, relationId: relation.id })}>×</button>
            </div>;
          })}
        </div> : null;
      })}
      {!related.length && <p className="ts-drawer-hint">暂无关系</p>}
      <details className="ts-object-options">
        <summary>添加关系</summary>
        <form className="ts-add-relation" onSubmit={async (event) => {
          event.preventDefault();
          if (await act({ type: 'relation.add', planId: plan.id, source: block.id, ...edge })) setEdge({ target: '', label: '', description: '' });
        }}>
          <label>目标对象
            <select aria-label="关系目标对象" value={edge.target} onChange={(event) => setEdge({ ...edge, target: event.target.value })}>
              <option value="">选择对象</option>
              {plan.members.filter((item) => item.blockId !== block.id && !plan.relations.some((relation) => relation.source === block.id && relation.target === item.blockId)).map((item) => <option key={item.blockId} value={item.blockId}>{titleOf(item.blockId)}</option>)}
            </select>
          </label>
          <label>关系名称<input required maxLength={40} list={optionsId} placeholder="选择建议或输入自定义关系" value={edge.label} onChange={(event) => setEdge({ ...edge, label: event.target.value })} /></label>
          <label>说明（可选）<input maxLength={1000} value={edge.description} onChange={(event) => setEdge({ ...edge, description: event.target.value })} /></label>
          <button className="ts-button" disabled={busy || !edge.target || !edge.label.trim()}>添加</button>
        </form>
      </details>
    </div>
    <details className="ts-detail-section ts-object-options">
      <summary>分类标签{member.categoryId ? ` · ${project.categories?.find((item) => item.id === member.categoryId)?.title}` : ''}</summary>
      <label>自定义分类
        <select aria-label="自定义分类" disabled={busy} value={member.categoryId ?? ''} onChange={(event) => void act({ type: 'member.classify', planId: plan.id, blockId: block.id, role: member.role ?? 'note', categoryId: event.target.value || undefined })}>
          <option value="">未分类</option>
          {project.categories?.map((category) => <option key={category.id} value={category.id}>{category.title}</option>)}
        </select>
      </label>
    </details>
    <div className="ts-detail-section">
      <h4>跨方案复用</h4>
      {project.plans.filter((item) => item.members.some((value) => value.blockId === block.id)).map((item) => {
        const selected = item.members.find((value) => value.blockId === block.id)!;
        const saved = block.versions.find((value) => value.id === selected.versionId)!;
        return <p className="ts-drawer-hint" key={item.id}>{item.title} · 对象 v{saved.number}{item.id === plan.id ? ' · 当前方案' : ''}</p>;
      })}
      {origin && <p className="ts-drawer-hint">副本来源：{origin.title} · 原对象 v{origin.number}</p>}
      <select aria-label="复用到方案" value={reusePlanId} disabled={busy} onChange={(event) => setReusePlanId(event.target.value)}>
        <option value="">选择其他方案…</option>
        {project.plans.filter((item) => item.id !== plan.id).map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
      </select>
      <div className="ts-object-actions">
        <button className="ts-button" disabled={!canReuse} onClick={() => void act({ type: 'member.set', planId: reusePlanId, blockId: block.id, versionId: version.id })}>使用已有对象</button>
        <button className="ts-button" disabled={!canReuse} onClick={() => void act({ type: 'block.copy', planId: reusePlanId, blockId: block.id, versionId: version.id })}>创建独立副本</button>
      </div>
      <details className="ts-object-options">
        <summary>在当前方案中独立维护</summary>
        <p className="ts-drawer-hint">创建新对象并让当前方案改用它，位置、用途和连线保留；后续分别编辑。</p>
        <button className="ts-text-button" disabled={busy} onClick={async () => { if (await act({ type: 'block.copy', planId: plan.id, blockId: block.id, versionId: version.id, replace: true })) onClose(); }}>在当前方案中改用独立副本</button>
      </details>
    </div>
    <button className="ts-text-button ts-danger" disabled={busy} onClick={async () => { if (await act({ type: 'member.remove', planId: plan.id, blockIds: [block.id] })) onClose(); }}>从当前方案移除</button>
  </>;
}
