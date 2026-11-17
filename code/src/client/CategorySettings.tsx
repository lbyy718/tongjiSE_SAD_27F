import { useState } from 'react';
import type { Command, Project } from '../domain';

export function CategorySettings({ project, busy, onCommand, onError }: { project: Project; busy: boolean; onCommand: (command: Command) => Promise<unknown>; onError: (message: string) => void }) {
  const [title, setTitle] = useState('');
  const [editing, setEditing] = useState<string>();
  return <section className="ts-category-settings" aria-label="项目分类管理"><h3>自定义分类标签</h3><p>标签用于整理对象；任务要求、参考资料等用途在各方案中设置。用户和 AI 共用这份分类列表。</p><div className="ts-category-tags">{project.categories?.map((category) => <button className="ts-button" key={category.id} disabled={busy} title="编辑分类名称" onClick={() => { setEditing(category.id); setTitle(category.title); }}>{category.title}</button>)}{!project.categories?.length && <span>尚未创建分类</span>}</div><form onSubmit={async (event) => { event.preventDefault(); try { await onCommand(editing ? { type: 'category.rename', categoryId: editing, title } : { type: 'category.create', title }); setTitle(''); setEditing(undefined); } catch (cause) { onError(cause instanceof Error ? cause.message : String(cause)); } }}><input aria-label="自定义分类名称" placeholder="例如：需求分析、访谈、测试结果" maxLength={200} value={title} onChange={(event) => setTitle(event.target.value)} /><button className="ts-button" disabled={busy || !title.trim()}>{editing ? '保存名称' : '创建分类'}</button>{editing && <button type="button" className="ts-button" onClick={() => { setEditing(undefined); setTitle(''); }}>取消</button>}</form></section>;
}
