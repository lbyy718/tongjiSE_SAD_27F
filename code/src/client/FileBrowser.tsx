import { createContext, useContext, useEffect, useRef, useState } from 'react';
import type { MainSeatProps, WorkspaceFiles } from './host-contract';

interface Entry { path: string; name: string; meta: { kind: 'file' | 'directory' | 'other' } }
export interface FilePreview { path: string; text: string; eof: boolean }
const SelectionContext = createContext<{ selected: readonly string[]; toggle: (path: string) => void }>({ selected: [], toggle: () => {} });
function FileSelection({ entry }: { entry: Entry }) {
  const selection = useContext(SelectionContext);
  if (entry.meta?.kind !== 'file') return null;
  return <input type="checkbox" className="ts-file-check" aria-label={`选择文件 ${entry.path}`} checked={selection.selected.includes(entry.path)} onChange={() => selection.toggle(entry.path)} />;
}
const TREE_OPTIONS = { fallback: null, slots: { accessory: FileSelection } };

export function FileBrowser({ files, seat, sessionId, current, onPreview, onReference, references = [], onRemove, onCollapse }: {
  files?: WorkspaceFiles; seat?: MainSeatProps; sessionId?: string; current?: string; onCollapse?: () => void;
  onPreview: (preview: FilePreview) => void; onReference: (paths: readonly string[]) => void;
  references?: readonly string[]; onRemove?: (paths: readonly string[]) => void;
}) {
  const [entries, setEntries] = useState<readonly Entry[]>([]);
  const [expanded, setExpanded] = useState<readonly string[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [search, setSearch] = useState('');
  const [showHidden, setShowHidden] = useState(false);
  const lifetime = useRef<AbortController | undefined>(undefined);
  const opened = useRef(0);
  const [selected, setSelected] = useState<readonly string[]>([]);
  const [menu, setMenu] = useState<{ paths: readonly string[]; entry: Entry; x: number; y: number }>();
  const menuRef = useRef<HTMLDivElement>(null);
  function select(path: string) { setSelected((value) => value.includes(path) ? value.filter((item) => item !== path) : [...value, path]); }
  useEffect(() => {
    if (!menu) return;
    menuRef.current?.querySelector<HTMLButtonElement>('button')?.focus();
    const close = (event: globalThis.PointerEvent) => { if (!menuRef.current?.contains(event.target as Node)) setMenu(undefined); };
    const escape = (event: globalThis.KeyboardEvent) => { if (event.key === 'Escape') setMenu(undefined); };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', escape); };
  }, [menu]);
  function menuProps(entry: Entry) {
    return { onContextMenu: (event: import('react').MouseEvent) => {
      if (entry.meta?.kind !== 'file') return;
      event.preventDefault();
      const bounds = event.currentTarget.closest('.ts-app')?.getBoundingClientRect();
      const left = bounds?.left ?? 0;
      const top = bounds?.top ?? 0;
      const width = bounds?.width ?? window.innerWidth;
      const height = bounds?.height ?? window.innerHeight;
      setMenu({ paths: selected.includes(entry.path) ? selected : [entry.path], entry, x: Math.max(8, Math.min(event.clientX - left, width - 250)), y: Math.max(8, Math.min(event.clientY - top, height - 180)) });
    } };
  }

  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    setEntries([]); setExpanded([]); setError('');
    if (files && sessionId) {
      setLoading(true);
      files.list(sessionId, '.', controller.signal).then((result) => {
        if (controller.signal.aborted) return;
        setEntries(result.entries.map((entry) => ({ path: entry.name, name: entry.name, meta: { kind: entry.type } })));
        if (result.truncated) setError('目录较大，当前显示部分条目。');
      }).catch((cause: unknown) => { if (!controller.signal.aborted) setError(String(cause instanceof Error ? cause.message : cause)); })
        .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    } else setLoading(false);
    return () => { controller.abort(); opened.current++; };
  }, [files, sessionId, refresh]);

  async function toggle(entry: Entry, show: boolean) {
    if (!show) { setExpanded((value) => value.filter((path) => path !== entry.path)); return; }
    setExpanded((value) => [...new Set([...value, entry.path])]);
    const signal = lifetime.current?.signal;
    if (!files || !sessionId || !signal) return;
    try {
      const result = await files.list(sessionId, entry.path, signal);
      if (signal.aborted) return;
      const children = result.entries.map((child) => ({ path: `${entry.path}/${child.name}`, name: child.name, meta: { kind: child.type } }));
      setEntries((value) => [...value.filter((item) => item.path.slice(0, item.path.lastIndexOf('/')) !== entry.path), ...children]);
      if (result.truncated) setError('目录较大，当前显示部分条目。');
    } catch (cause) { if (!signal.aborted) setError(cause instanceof Error ? cause.message : String(cause)); }
  }

  async function open(entry: Entry) {
    const signal = lifetime.current?.signal;
    if (!files || !sessionId || !signal) return;
    const request = ++opened.current;
    setLoading(true); setError('');
    try {
      const result = await files.read(sessionId, entry.path, { offset: 1, limit: 300 }, signal);
      if (!signal.aborted && request === opened.current) onPreview({ path: entry.path, text: result.text, eof: result.eof });
    } catch (cause) { if (!signal.aborted && request === opened.current) setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { if (!signal.aborted && request === opened.current) setLoading(false); }
  }

  const visibleEntries = entries.filter((entry) => (showHidden || !entry.path.split('/').some((part) => part.startsWith('.'))) && (!search.trim() || entry.path.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()) || entries.some((child) => child.path.startsWith(`${entry.path}/`) && child.path.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()))));
  const tree = seat?.renderFactorySlot?.('sidebar.files.tree', {
    root: '', entries: visibleEntries, expanded, current, onToggle: toggle, onOpen: open,
    rowTriggerProps: menuProps,
    canOpen: (entry: Entry) => entry.meta?.kind === 'file',
  }, TREE_OPTIONS);
  return <>
    <div className="ts-pane-heading"><strong>项目文件</strong><div><button className="ts-icon-button" title="刷新文件" aria-label="刷新文件" onClick={() => setRefresh((value) => value + 1)}>↻</button>{onCollapse && <button className="ts-icon-button" title="收起文件区" aria-label="收起文件区" onClick={onCollapse}>‹</button>}</div></div>
    <div className="ts-file-search"><input type="search" aria-label="筛选已加载文件" placeholder="筛选文件" value={search} onChange={(event) => setSearch(event.target.value)} /><button className="ts-icon-button" aria-label={showHidden ? '隐藏系统文件' : '显示隐藏文件'} title={showHidden ? '隐藏系统文件' : '显示隐藏文件'} aria-pressed={showHidden} onClick={() => setShowHidden((value) => !value)}>···</button></div>
    {loading && <p className="ts-note" role="status">正在读取…</p>}
    {error && <p className="ts-error" role="alert">{error}</p>}
    {!sessionId && <div className="ts-placeholder"><span>▤</span><p>选择已有工作区以浏览文件。</p><small>工作区需有一个可读取的 DSH 会话。</small></div>}
    {sessionId && !files && <p className="ts-note">当前环境未连接宿主文件服务。</p>}
    <div className="ts-file-batch"><span>已选 {selected.length} 项</span><button className="ts-button" disabled={!selected.length} onClick={() => onReference(selected)}>加入材料</button><button className="ts-icon-button" aria-label="清除文件选择" disabled={!selected.length} onClick={() => setSelected([])}>×</button></div>
    <SelectionContext.Provider value={{ selected, toggle: select }}><div className="ts-file-tree">{tree ?? visibleEntries.filter((entry) => {
      const parent = entry.path.includes('/') ? entry.path.slice(0, entry.path.lastIndexOf('/')) : '';
      return !parent || expanded.includes(parent);
    }).sort((a, b) => a.meta.kind === b.meta.kind ? a.path.localeCompare(b.path) : a.meta.kind === 'directory' ? -1 : 1).map((entry) => <div className="ts-file-fallback" key={entry.path} {...menuProps(entry)}><button className="ts-file-row" style={{ paddingLeft: 10 + entry.path.split('/').length * 10 }} onClick={() => entry.meta.kind === 'directory' ? void toggle(entry, !expanded.includes(entry.path)) : void open(entry)} disabled={entry.meta.kind === 'other'} title={entry.path}><span>{entry.meta.kind === 'directory' ? expanded.includes(entry.path) ? '▾' : '▸' : '·'}</span>{entry.name}</button><FileSelection entry={entry} /></div>)}</div></SelectionContext.Provider>
    {current && <div className="ts-file-actions"><span title={current}>{current.split('/').at(-1)}</span><button className="ts-button" onClick={() => onReference([current])}>加入材料</button></div>}
    {menu && <div ref={menuRef} className="ts-file-menu" role="menu" aria-label="文件材料操作" style={{ left: menu.x, top: menu.y }}><button role="menuitem" onClick={() => { onReference(menu.paths); setMenu(undefined); }}>加入方案材料{menu.paths.length > 1 ? ` (${menu.paths.length})` : ''}</button><button role="menuitem" disabled={!menu.paths.some((path) => references.includes(path))} onClick={() => { onRemove?.(menu.paths); setMenu(undefined); }}>从方案移除引用</button><button role="menuitem" onClick={() => { void open(menu.entry); setMenu(undefined); }}>预览文件</button></div>}
  </>;
}
