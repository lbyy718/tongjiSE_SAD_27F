import { relationLabel, roleLabel, type Command, type Plan, type Project } from '../../domain';

export function PlanHistory({ project, plan, busy, act }: {
  project: Project; plan: Plan; busy: boolean; act: (command: Command) => Promise<boolean>;
}) {
  return <>
    <p className="ts-drawer-hint">历史版本固定当时的内容和关系。从旧版派生可继续尝试，原记录保留。</p>
    {[...plan.versions].reverse().map((version) => {
      const objectVersion = (id: string) => {
        const member = version.members.find((item) => item.blockId === id)!;
        return project.blocks.find((item) => item.id === id)!.versions.find((item) => item.id === member.versionId)!;
      };
      return <div className="ts-history-item" key={version.id}>
        <div><strong>版本 {version.number}</strong><time>{new Date(version.savedAt).toLocaleString('zh-CN')}</time></div>
        <p>{version.members.length} 个对象 · {version.relations.length} 条关系</p>
        <details className="ts-object-options">
          <summary>查看固定快照</summary>
          {version.members.map((member) => {
            const saved = objectVersion(member.blockId);
            return <details className="ts-object-options" key={member.blockId}>
              <summary>{saved.title} · 对象 v{saved.number} · {roleLabel[member.role ?? 'note']}</summary>
              <pre className="ts-content-excerpt">{saved.content || '暂无正文'}</pre>
            </details>;
          })}
          {version.relations.map((relation) => <p className="ts-drawer-hint" key={relation.id}>
            {objectVersion(relation.source).title} {relationLabel(relation)} {objectVersion(relation.target).title}{relation.description ? ` · ${relation.description}` : ''}
          </p>)}
        </details>
        <button className="ts-button" disabled={busy} onClick={() => void act({ type: 'plan.fork', planId: plan.id, versionId: version.id, title: `${plan.title} · 从 v${version.number} 派生` })}>从此版派生</button>
      </div>;
    })}
    {!plan.versions.length && <button className="ts-button" disabled={busy} onClick={() => void act({ type: 'plan.save', planId: plan.id })}>保存首个版本</button>}
  </>;
}
