import { useEffect, useState } from 'react';
import { RELATION_SUGGESTIONS, relationLabel, type Relation } from '../../domain';

export function RelationEditor({ relation, existing, optionsId, busy, titleOf, onSave, onDelete, onClose }: {
  relation: Pick<Relation, 'source' | 'target'>;
  existing?: Relation;
  optionsId: string;
  busy: boolean;
  titleOf: (id: string) => string;
  onSave: (label: string, description: string) => Promise<boolean>;
  onDelete: () => void;
  onClose: () => void;
}) {
  const [label, setLabel] = useState(existing ? relationLabel(existing) : '');
  const [description, setDescription] = useState(existing?.description ?? '');
  useEffect(() => {
    setLabel(existing ? relationLabel(existing) : '');
    setDescription(existing?.description ?? '');
  }, [existing?.id, existing?.label, existing?.description, relation.source, relation.target]);
  const unchanged = existing && label === relationLabel(existing) && description === (existing.description ?? '');
  return <form className="ts-relation-editor" aria-label="对象关系操作" onSubmit={async (event) => {
    event.preventDefault();
    await onSave(label, description);
  }}>
    <strong>{titleOf(relation.source)} → {titleOf(relation.target)}</strong>
    <label>关系名称
      <input autoFocus={!existing} required maxLength={40} list={optionsId} placeholder="选择建议或输入自定义关系" value={label} onChange={(event) => setLabel(event.target.value)} />
    </label>
    <div className="ts-relation-suggestions">
      {RELATION_SUGGESTIONS.map((suggestion) => <button type="button" className="ts-button" key={suggestion} onClick={() => setLabel(suggestion)}>{suggestion}</button>)}
    </div>
    <p className="ts-drawer-hint">{titleOf(relation.source)} {label || '→'} {titleOf(relation.target)}</p>
    <label>说明（可选）
      <input maxLength={1000} value={description} onChange={(event) => setDescription(event.target.value)} />
    </label>
    <div>
      <button className="ts-button ts-primary" disabled={busy || !label.trim() || !!unchanged}>{existing ? '保存关系' : '创建关系'}</button>
      {existing && <button type="button" className="ts-button" disabled={busy} onClick={onDelete}>删除关系</button>}
      <button type="button" className="ts-button" disabled={busy} onClick={onClose}>{existing ? '关闭' : '取消'}</button>
    </div>
  </form>;
}
