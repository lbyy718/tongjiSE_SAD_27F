import { useState } from 'react';
import { materialContext, materialNotes, materialPaths } from './materials';

export function MaterialsPanel({ context, onChange }: { context: string; onChange: (value: string) => void }) {
  const paths = materialPaths(context);
  const notes = materialNotes(context);
  const [selected, setSelected] = useState<readonly string[]>([]);
  const picked = selected.filter((path) => paths.includes(path));
  function remove(removals: readonly string[]) {
    onChange(materialContext(paths.filter((path) => !removals.includes(path)), notes));
    setSelected((value) => value.filter((path) => !removals.includes(path)));
  }
  return <article className="ts-node ts-node-material">
    <div className="ts-node-title">参考材料 <span className="ts-material-count">{paths.length}</span></div>
    <div className="ts-material-toolbar"><label><input type="checkbox" aria-label="全选方案材料" checked={paths.length > 0 && picked.length === paths.length} disabled={!paths.length} onChange={(event) => setSelected(event.target.checked ? paths : [])} />全选</label><button className="ts-button" disabled={!picked.length} onClick={() => remove(picked)}>移除所选{picked.length ? ` (${picked.length})` : ''}</button></div>
    {paths.length ? <ul className="ts-material-list">{paths.map((path) => <li key={path}><label title={path}><input type="checkbox" aria-label={`选择材料 ${path}`} checked={picked.includes(path)} onChange={(event) => setSelected((value) => event.target.checked ? [...value, path] : value.filter((item) => item !== path))} /><span>{path}</span></label><button className="ts-icon-button" aria-label={`移除材料 ${path}`} title="从方案中移除引用" onClick={() => remove([path])}>×</button></li>)}</ul> : <p className="ts-note">在左侧勾选文件后批量加入，或右键文件加入材料。</p>}
    <label className="ts-material-notes">补充说明<textarea aria-label="参考上下文" rows={3} placeholder="补充材料的使用范围或背景…" value={notes} onChange={(event) => onChange(materialContext(paths, event.target.value))} /></label>
    <small className="ts-material-hint">移除材料保留磁盘原文件。</small>
  </article>;
}
