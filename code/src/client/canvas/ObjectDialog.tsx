import type { RefObject } from 'react';
import { MEMBER_ROLES, roleLabel, type MemberRole, type Project } from '../../domain';

export interface ObjectEditor {
  blockId?: string;
  versionId?: string;
  title: string;
  content: string;
  path: string;
  role?: MemberRole;
  categoryId?: string;
}
export function ObjectDialog({ editor, newPlan, newTitle, project, busy, returnFocus, onChange, onTitle, onClose, onSubmit }: {
  editor?: ObjectEditor;
  newPlan: boolean;
  newTitle: string;
  project: Project;
  busy: boolean;
  returnFocus: RefObject<HTMLButtonElement | null>;
  onChange: (editor: ObjectEditor) => void;
  onTitle: (title: string) => void;
  onClose: () => void;
  onSubmit: () => Promise<void>;
}) {
  function close() { onClose(); returnFocus.current?.focus(); }
  return <div className="ts-modal-backdrop">
    <form className="ts-object-dialog" role="dialog" aria-modal="true" aria-label={newPlan ? '新建方案' : editor?.blockId ? '编辑对象版本' : '新建内容'} onKeyDown={(event) => {
      if (event.key === 'Escape') { event.stopPropagation(); close(); }
      if (event.key === 'Tab') {
        const items = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('input:not(:disabled),select:not(:disabled),textarea:not(:disabled),button:not(:disabled)'));
        const first = items[0]; const last = items.at(-1);
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
      }
    }} onSubmit={(event) => { event.preventDefault(); void onSubmit(); }}>
      <h2>{newPlan ? '新建方案' : editor?.blockId ? '编辑对象' : '添加对象'}</h2>
      {newPlan ? <label>方案名称
        <input autoFocus required maxLength={200} value={newTitle} placeholder="例如：需求报告的另一种方案" onChange={(event) => onTitle(event.target.value)} />
      </label> : editor && <>
        <label>名称<input autoFocus required maxLength={200} value={editor.title} onChange={(event) => onChange({ ...editor, title: event.target.value })} /></label>
        {!editor.blockId && <label>在当前方案中的用途
          <select value={editor.role} onChange={(event) => onChange({ ...editor, role: event.target.value as MemberRole })}>
            {MEMBER_ROLES.map((role) => <option key={role} value={role}>{roleLabel[role]}</option>)}
          </select>
        </label>}
        <label>正文<textarea rows={9} value={editor.content} onChange={(event) => onChange({ ...editor, content: event.target.value })} /></label>
        <details className="ts-object-options">
          <summary>关联路径与分类</summary>
          <label>关联路径（可选）<input value={editor.path} onChange={(event) => onChange({ ...editor, path: event.target.value })} /></label>
          {!editor.blockId && <label>分类标签
            <select value={editor.categoryId ?? ''} onChange={(event) => onChange({ ...editor, categoryId: event.target.value || undefined })}>
              <option value="">未分类</option>
              {project.categories?.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
            </select>
          </label>}
        </details>
        <p>{editor.blockId ? '保存为新的对象版本；其他方案与历史版本保留原引用。' : '创建对象并加入当前方案，之后可跨方案使用或复制。'}</p>
      </>}
      <div>
        <button className="ts-button" type="button" onClick={close}>取消</button>
        <button className="ts-button ts-primary" disabled={busy || !(newPlan ? newTitle.trim() : editor?.title.trim())}>{newPlan ? '创建方案' : editor?.blockId ? '保存' : '添加对象'}</button>
      </div>
    </form>
  </div>;
}
