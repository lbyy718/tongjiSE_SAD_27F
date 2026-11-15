import { useState } from 'react';
import type { Command, Plan, Project } from '../../domain';

export function ObjectLibrary({ project, plan, busy, act }: {
  project: Project; plan: Plan; busy: boolean; act: (command: Command) => Promise<boolean>;
}) {
  const [query, setQuery] = useState('');
  const [versions, setVersions] = useState<Record<string, string>>({});
  return <>
    <input autoFocus className="ts-library-search" aria-label="搜索项目对象" placeholder="搜索名称或文件路径…" value={query} onChange={(event) => setQuery(event.target.value)} />
    <p className="ts-drawer-hint">使用已有对象时，各方案独立选择版本；独立副本保留来源，后续分别编辑。</p>
    {project.blocks.filter((item) => {
      const latest = item.versions.at(-1)!;
      return `${latest.title} ${latest.path ?? ''}`.toLowerCase().includes(query.toLowerCase());
    }).map((item) => {
      const versionId = item.versions.some((value) => value.id === versions[item.id]) ? versions[item.id] : item.versions.at(-1)!.id;
      return <div className="ts-library-item" key={item.id}>
        <small>{plan.members.some((member) => member.blockId === item.id) ? '已在当前方案中' : '项目对象'}</small>
        <strong>{item.versions.at(-1)!.title}</strong>
        <select aria-label={`选择对象版本 ${item.id}`} value={versionId} disabled={busy} onChange={(event) => setVersions({ ...versions, [item.id]: event.target.value })}>
          {[...item.versions].reverse().map((value) => <option key={value.id} value={value.id}>对象 v{value.number} · {value.title}</option>)}
        </select>
        <div className="ts-object-actions">
          <button className="ts-button" disabled={busy} onClick={() => void act({ type: 'member.set', planId: plan.id, blockId: item.id, versionId })}>使用已有对象</button>
          <button className="ts-button" disabled={busy} onClick={() => void act({ type: 'block.copy', planId: plan.id, blockId: item.id, versionId })}>创建独立副本</button>
        </div>
      </div>;
    })}
    {!project.blocks.length && <p className="ts-drawer-hint">项目还没有对象，先添加文本或导入文件。</p>}
  </>;
}
