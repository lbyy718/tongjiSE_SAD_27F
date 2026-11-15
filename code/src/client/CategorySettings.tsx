import { useState } from 'react';
import type { Command, Project } from '../domain';

export function CategorySettings({ project, busy, onCommand, onError }: { project: Project; busy: boolean; onCommand: (command: Command) => Promise<unknown>; onError: (message: string) => void }) {
  const [title, setTitle] = useState('');
  return <section className="ts-category-settings" aria-label="项目分类管理"><h3>内容分类</h3><p>分类在项目中复用，用户和 AI 使用同一份分类列表。</p><div className="ts-category-tags">{project.categories?.map((category) => <span key={category.id}>{category.title}</span>)}{!project.categories?.length && <span>尚未创建分类</span>}</div><form onSubmit={async (event) => { event.preventDefault(); try { await onCommand({ type: 'category.create', title }); setTitle(''); } catch (cause) { onError(cause instanceof Error ? cause.message : String(cause)); } }}><input aria-label="自定义分类名称" placeholder="例如：问题、决策、测试结果" maxLength={200} value={title} onChange={(event) => setTitle(event.target.value)} /><button className="ts-button" disabled={busy || !title.trim()}>创建分类</button></form></section>;
}
