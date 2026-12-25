import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  branchStatusLabel,
  plainExcerpt,
  type Branch,
  type DiskDocStatus,
  type DocumentRecord,
  type Project,
} from '../domain';
import type { MainSeatProps, WorkspaceFiles } from './host-contract';

interface TreeEntry {
  path: string;
  name: string;
  meta: { kind: 'file' | 'directory' | 'other'; hidden?: boolean };
}

export type SidePanelTab = 'files' | 'search' | 'settings';

export interface SearchJumpTarget {
  kind: 'branch' | 'star' | 'turn' | 'doc';
  branchId?: string;
  turn?: number;
  seq?: number;
  docId?: string;
  versionNumber?: number;
}

interface FileAccessoryCtx {
  docByPath: ReadonlyMap<string, DocumentRecord>;
  diskByDocId: ReadonlyMap<string, DiskDocStatus>;
  activeBranch?: Branch;
  onAttachPath: (path: string) => void;
  onDetachDoc: (doc: DocumentRecord) => void;
  onCiteDoc: (doc: DocumentRecord, versionNumber: number) => void;
}

const FileAccessoryContext = createContext<FileAccessoryCtx>({
  docByPath: new Map(),
  diskByDocId: new Map(),
  onAttachPath: () => {},
  onDetachDoc: () => {},
  onCiteDoc: () => {},
});

/** Module-scope accessory component so DSH's sidebar.files.tree factory never redraws unnecessarily. */
function TraceSpaceFileAccessory({ entry }: { entry: TreeEntry }) {
  const { docByPath, diskByDocId, activeBranch, onAttachPath, onDetachDoc, onCiteDoc } = useContext(FileAccessoryContext);
  if (entry.meta?.kind !== 'file') return null;

  const doc = docByPath.get(entry.path);
  const lockedVer = doc && activeBranch ? activeBranch.docLocks[doc.id] : undefined;
  const disk = doc ? diskByDocId.get(doc.id) : undefined;
  const isDirty = Boolean(disk && disk.exists && disk.matchedVersion === undefined);
  const isBehind = Boolean(doc && lockedVer && disk?.matchedVersion && disk.matchedVersion !== lockedVer);

  return (
    <span className="ts-native-tree-acc" onClick={(e) => e.stopPropagation()}>
      <span className="ts-tree-badges">
        {doc?.aiGenerated && <span className="ts-ai-tag">AI</span>}
        {isDirty && <span className="ts-dirty-tag" title="外部编辑器已改盘，尚未存为新快照">已变更</span>}
        {!isDirty && isBehind && (
          <span className="ts-ver-badge stale" title={`本分支锁 v${lockedVer}，磁盘为 v${disk?.matchedVersion}`}>
            v{lockedVer}≠盘
          </span>
        )}
        {!isDirty && !isBehind && lockedVer && (
          <span className={`ts-ver-badge ${lockedVer > 1 ? 'v2' : ''}`}>v{lockedVer}</span>
        )}
      </span>
      <span className="ts-tree-hover-acts">
        {!lockedVer && activeBranch && (
          <button type="button" className="ts-mini-btn" title="挂载到当前分支" onClick={() => onAttachPath(entry.path)}>
            挂载
          </button>
        )}
        {lockedVer && activeBranch && doc && (
          <button
            type="button"
            className="ts-mini-btn"
            title="从当前分支移出挂载（保留硬盘原文件与历史快照）"
            onClick={() => onDetachDoc(doc)}
          >
            移出
          </button>
        )}
        {doc && (
          <button
            type="button"
            className="ts-mini-btn"
            title="插入 @ 文档版本引用到输入框"
            onClick={() => onCiteDoc(doc, lockedVer ?? doc.versions.length)}
          >
            @
          </button>
        )}
      </span>
    </span>
  );
}

const TREE_OPTIONS = { fallback: null, slots: { accessory: TraceSpaceFileAccessory } };

export function FileBrowser({
  activeTab,
  workspaceKey,
  seat,
  files,
  sessionId,
  currentPath,
  project,
  diskStatuses,
  activeBranch,
  location,
  expanded: controlledExpanded,
  onExpandedChange,
  scope: controlledScope,
  onScopeChange,
  onOpenDoc,
  onOpenPreviewFile,
  onAttachPath,
  onDetachDoc,
  onCiteDoc,
  onCreateDoc,
  onCreateMainBranch,
  onJumpSearch,
  onOpenHostSettings,
  onCollapse,
}: {
  activeTab: SidePanelTab;
  workspaceKey?: string;
  seat?: MainSeatProps;
  files?: WorkspaceFiles;
  sessionId?: string;
  currentPath?: string;
  project: Project;
  diskStatuses: readonly DiskDocStatus[];
  activeBranch?: Branch;
  location: string;
  expanded?: readonly string[];
  onExpandedChange?: (next: string[]) => void;
  scope?: 'all' | 'branch';
  onScopeChange?: (next: 'all' | 'branch') => void;
  onOpenDoc: (docId: string) => void;
  onOpenPreviewFile: (path: string, text: string, eof?: boolean) => void;
  onAttachPath: (path: string) => void;
  onDetachDoc: (doc: DocumentRecord) => void;
  onCiteDoc: (doc: DocumentRecord, versionNumber: number) => void;
  onCreateDoc: () => void;
  onCreateMainBranch?: () => void;
  onJumpSearch: (target: SearchJumpTarget) => void;
  onOpenHostSettings?: () => void;
  onCollapse: () => void;
}) {
  const [entries, setEntries] = useState<readonly TreeEntry[]>([]);
  const [internalExpanded, setInternalExpanded] = useState<readonly string[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [refreshTick, setRefreshTick] = useState(0);
  const [filterText, setFilterText] = useState('');
  const [internalScope, setInternalScope] = useState<'all' | 'branch'>('all');
  const [showHidden, setShowHidden] = useState(false);
  const [globalQuery, setGlobalQuery] = useState('');
  const lifetime = useRef<AbortController | undefined>(undefined);

  const expanded = controlledExpanded ?? internalExpanded;
  const scope = controlledScope ?? internalScope;
  const expandedRef = useRef<readonly string[]>(expanded);
  expandedRef.current = expanded;
  const entriesCountRef = useRef(0);
  entriesCountRef.current = entries.length;
  const docPathsSig = useMemo(
    () => project.documents.map((d) => d.path).sort().join('\n'),
    [project.documents],
  );
  const prevDocPathsSigRef = useRef(docPathsSig);

  function updateExpanded(updater: (prev: readonly string[]) => string[]) {
    const next = updater(expandedRef.current);
    if (onExpandedChange) onExpandedChange(next);
    else setInternalExpanded(next);
  }

  function updateScope(next: 'all' | 'branch') {
    if (onScopeChange) onScopeChange(next);
    else setInternalScope(next);
  }

  useEffect(() => {
    setFilterText('');
    setGlobalQuery('');
    prevDocPathsSigRef.current = '';
  }, [workspaceKey]);

  // Auto-refresh directory listing silently whenever AI or user adds/removes tracked workspace files.
  useEffect(() => {
    if (!files || !sessionId) {
      prevDocPathsSigRef.current = docPathsSig;
      return;
    }
    if (prevDocPathsSigRef.current !== '' && prevDocPathsSigRef.current !== docPathsSig) {
      setRefreshTick((t) => t + 1);
    }
    prevDocPathsSigRef.current = docPathsSig;
  }, [files, sessionId, docPathsSig]);

  // Desktop workspace directory listing (silent refresh when entries already exist so tree never flashes)
  useEffect(() => {
    if (!files) return;
    const controller = new AbortController();
    lifetime.current = controller;
    setError('');
    if (!sessionId) {
      setEntries([]);
      setLoading(false);
      return () => controller.abort();
    }
    if (entriesCountRef.current === 0) setLoading(true);
    files
      .list(sessionId, '.', controller.signal)
      .then(async (result) => {
        if (controller.signal.aborted) return;
        const rootEntries: TreeEntry[] = result.entries.map((e) => ({
          path: e.name,
          name: e.name,
          meta: { kind: e.type, hidden: e.name.startsWith('.') },
        }));
        if (result.truncated) setError('目录条目较多，已截断显示。');

        const savedDirs = [...new Set(expandedRef.current)].sort((a, b) => a.split('/').length - b.split('/').length);
        if (savedDirs.length === 0) {
          setEntries(rootEntries);
          return;
        }
        const extra = await Promise.all(
          savedDirs.map(async (dirPath) => {
            try {
              const sub = await files.list(sessionId, dirPath, controller.signal);
              return sub.entries.map((c): TreeEntry => ({
                path: `${dirPath}/${c.name}`,
                name: c.name,
                meta: { kind: c.type, hidden: c.name.startsWith('.') },
              }));
            } catch {
              return [] as TreeEntry[];
            }
          }),
        );
        if (controller.signal.aborted) return;
        const merged = new Map<string, TreeEntry>();
        for (const item of rootEntries) merged.set(item.path, item);
        for (const list of extra) {
          for (const item of list) merged.set(item.path, item);
        }
        setEntries([...merged.values()]);
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : String(cause));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [files, sessionId, workspaceKey, refreshTick]);

  // Web preview fallback (synthesizes tree from in-memory project.documents)
  useEffect(() => {
    if (files) return;
    const map = new Map<string, TreeEntry>();
    for (const doc of project.documents) {
      const parts = doc.path.split('/');
      for (let i = 0; i < parts.length - 1; i++) {
        const dirPath = parts.slice(0, i + 1).join('/');
        map.set(dirPath, { path: dirPath, name: parts[i], meta: { kind: 'directory' } });
      }
      map.set(doc.path, { path: doc.path, name: parts.at(-1)!, meta: { kind: 'file' } });
    }
    setEntries([...map.values()]);
    if (!controlledExpanded) {
      setInternalExpanded([...new Set([...map.values()].filter((e) => e.meta.kind === 'directory').map((e) => e.path))]);
    }
    setLoading(false);
  }, [files, project.documents, controlledExpanded]);

  const docByPath = useMemo(() => new Map(project.documents.map((d) => [d.path, d])), [project.documents]);
  const diskByDocId = useMemo(() => new Map(diskStatuses.map((s) => [s.docId, s])), [diskStatuses]);

  async function toggleDir(entry: TreeEntry, show: boolean) {
    if (!show) {
      updateExpanded((prev) => prev.filter((p) => p !== entry.path));
      return;
    }
    updateExpanded((prev) => [...new Set([...prev, entry.path])]);
    const signal = lifetime.current?.signal;
    if (!files || !sessionId || !signal) return;
    try {
      const result = await files.list(sessionId, entry.path, signal);
      if (signal.aborted) return;
      const children: TreeEntry[] = result.entries.map((c) => ({
        path: `${entry.path}/${c.name}`,
        name: c.name,
        meta: { kind: c.type, hidden: c.name.startsWith('.') },
      }));
      setEntries((prev) => [
        ...prev.filter((item) => {
          const lastSlash = item.path.lastIndexOf('/');
          const parentPath = lastSlash === -1 ? '' : item.path.slice(0, lastSlash);
          return parentPath !== entry.path;
        }),
        ...children,
      ]);
    } catch (cause) {
      if (!signal.aborted) setError(cause instanceof Error ? cause.message : String(cause));
    }
  }

  async function openEntry(entry: TreeEntry) {
    if (entry.meta.kind === 'directory') {
      await toggleDir(entry, !expanded.includes(entry.path));
      return;
    }
    const tracked = docByPath.get(entry.path);
    if (tracked) {
      onOpenDoc(tracked.id);
      return;
    }
    if (!files || !sessionId) return;
    try {
      setLoading(true);
      const res = await files.read(sessionId, entry.path, { offset: 1, limit: 400 }, lifetime.current?.signal);
      onOpenPreviewFile(entry.path, res.text, res.eof);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setLoading(false);
    }
  }

  const treeEntries = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    if (scope === 'branch') {
      const lockedDocs = Object.keys(activeBranch?.docLocks ?? {})
        .map((id) => project.documents.find((d) => d.id === id))
        .filter((d): d is DocumentRecord => Boolean(d))
        .filter((d) => !q || d.path.toLowerCase().includes(q) || d.title.toLowerCase().includes(q));
      const map = new Map<string, TreeEntry>();
      for (const d of lockedDocs) {
        const parts = d.path.split('/');
        for (let i = 0; i < parts.length - 1; i++) {
          const dirPath = parts.slice(0, i + 1).join('/');
          if (!map.has(dirPath)) {
            map.set(dirPath, { path: dirPath, name: parts[i], meta: { kind: 'directory' } });
          }
        }
        map.set(d.path, {
          path: d.path,
          name: parts.at(-1) || d.title,
          meta: { kind: 'file' },
        });
      }
      return [...map.values()];
    }

    return entries.filter((entry) => {
      if (!showHidden && entry.path.split('/').some((p) => p.startsWith('.'))) return false;
      if (!q) return true;
      const matchSelf = entry.path.toLowerCase().includes(q);
      const matchChild =
        entry.meta.kind === 'directory' &&
        entries.some((child) => child.path.startsWith(`${entry.path}/`) && child.path.toLowerCase().includes(q));
      return matchSelf || matchChild;
    });
  }, [entries, showHidden, scope, activeBranch, project.documents, filterText]);

  const effectiveExpanded = useMemo(() => {
    if (scope === 'branch' || filterText.trim()) {
      const dirs = new Set<string>(expanded);
      for (const entry of treeEntries) {
        const parts = entry.path.split('/');
        for (let i = 1; i < parts.length; i++) dirs.add(parts.slice(0, i).join('/'));
      }
      return [...dirs];
    }
    return expanded;
  }, [scope, filterText, expanded, treeEntries]);

  const accessoryValue = useMemo<FileAccessoryCtx>(
    () => ({ docByPath, diskByDocId, activeBranch, onAttachPath, onDetachDoc, onCiteDoc }),
    [docByPath, diskByDocId, activeBranch, onAttachPath, onDetachDoc, onCiteDoc],
  );

  const searchHits = useMemo(() => {
    const q = globalQuery.trim().toLowerCase();
    const hits: Array<{
      key: string;
      badge: string;
      badgeKind: 'star' | 'branch' | 'turn' | 'doc';
      title: string;
      body: string;
      target: SearchJumpTarget;
    }> = [];

    for (const branch of project.branches) {
      if (!q || branch.title.toLowerCase().includes(q) || branch.summary.toLowerCase().includes(q)) {
        hits.push({
          key: `b-${branch.id}`,
          badge: `分支 · ${branchStatusLabel[branch.status]}`,
          badgeKind: 'branch',
          title: branch.title,
          body: plainExcerpt(branch.summary, 120) || '点击切换至该分支',
          target: { kind: 'branch', branchId: branch.id },
        });
      }
      const starredTurnNums = new Set<number>();
      for (const star of branch.starredTurns) {
        if (
          !q ||
          star.starTitle.toLowerCase().includes(q) ||
          (star.question ?? '').toLowerCase().includes(q) ||
          (star.answer ?? '').toLowerCase().includes(q)
        ) {
          starredTurnNums.add(star.turn);
          hits.push({
            key: `s-${branch.id}-${star.turn}`,
            badge: `★ 标星 · ${branch.title} #${star.turn}`,
            badgeKind: 'star',
            title: star.starTitle,
            body: plainExcerpt(star.answer || star.question, 120) || '点击跳回该标星轮次',
            target: { kind: 'star', branchId: branch.id, turn: star.turn, seq: star.seq },
          });
        }
      }
      if (q) {
        for (const snap of branch.turnSnapshots) {
          if (starredTurnNums.has(snap.turn)) continue;
          if (
            (snap.question ?? '').toLowerCase().includes(q) ||
            (snap.answer ?? '').toLowerCase().includes(q)
          ) {
            hits.push({
              key: `t-${branch.id}-${snap.turn}`,
              badge: `对话 · ${branch.title} #${snap.turn}`,
              badgeKind: 'turn',
              title: plainExcerpt(snap.question, 48) || `第 ${snap.turn} 轮`,
              body: plainExcerpt(snap.answer || snap.question, 120),
              target: { kind: 'turn', branchId: branch.id, turn: snap.turn, seq: snap.seq },
            });
          }
        }
      }
    }

    for (const doc of project.documents) {
      if (!q) {
        const latest = doc.versions.at(-1);
        hits.push({
          key: `d-${doc.id}`,
          badge: `文档 · v${doc.versions.length}`,
          badgeKind: 'doc',
          title: doc.path,
          body: plainExcerpt(latest?.content, 120),
          target: { kind: 'doc', docId: doc.id, versionNumber: doc.versions.length },
        });
        continue;
      }
      const metaHit = doc.path.toLowerCase().includes(q) || doc.title.toLowerCase().includes(q);
      const matchedVersions = doc.versions.filter((v) => v.content.toLowerCase().includes(q));
      if (matchedVersions.length > 0) {
        for (let i = matchedVersions.length - 1; i >= 0; i--) {
          const ver = matchedVersions[i];
          const idx = ver.content.toLowerCase().indexOf(q);
          const start = Math.max(0, idx - 30);
          hits.push({
            key: `d-${doc.id}-v${ver.number}`,
            badge: ver.number === doc.versions.length ? `文档 · v${ver.number}` : `历史版本 · v${ver.number}/${doc.versions.length}`,
            badgeKind: 'doc',
            title: doc.path,
            body: plainExcerpt(ver.content.slice(start, start + 180), 120),
            target: { kind: 'doc', docId: doc.id, versionNumber: ver.number },
          });
        }
      } else if (metaHit) {
        const latest = doc.versions.at(-1);
        hits.push({
          key: `d-${doc.id}`,
          badge: `文档 · v${doc.versions.length}`,
          badgeKind: 'doc',
          title: doc.path,
          body: plainExcerpt(latest?.content, 120),
          target: { kind: 'doc', docId: doc.id, versionNumber: doc.versions.length },
        });
      }
    }

    return hits.slice(0, 60);
  }, [globalQuery, project]);

  if (activeTab === 'search') {
    return (
      <div className="ts-side-panel">
        <div className="ts-pane-head">
          <span className="ts-pane-title">跨分支全局检索</span>
          <button type="button" className="ts-icon-btn" title="收起侧板" onClick={onCollapse}>‹</button>
        </div>
        <div className="ts-side-tools">
          <input
            type="search"
            className="ts-input"
            placeholder="搜索分支、标星结论、对话与文档…"
            value={globalQuery}
            onChange={(e) => setGlobalQuery(e.target.value)}
          />
        </div>
        <div className="ts-side-list">
          {searchHits.length === 0 ? (
            <p className="ts-muted-empty">未找到匹配结果。</p>
          ) : (
            searchHits.map((hit) => (
              <button
                type="button"
                key={hit.key}
                className="ts-search-hit"
                onClick={() => onJumpSearch(hit.target)}
              >
                <div className="ts-hit-head">
                  <span className={`ts-hit-kind ${hit.badgeKind}`}>{hit.badge}</span>
                </div>
                <div className="ts-hit-title">{hit.title}</div>
                {hit.body && <div className="ts-hit-body">{hit.body}</div>}
              </button>
            ))
          )}
        </div>
      </div>
    );
  }

  if (activeTab === 'settings') {
    return (
      <div className="ts-side-panel">
        <div className="ts-pane-head">
          <span className="ts-pane-title">存储与宿主设置</span>
          <button type="button" className="ts-icon-btn" title="收起侧板" onClick={onCollapse}>‹</button>
        </div>
        <div className="ts-side-list ts-settings-body">
          <div className="ts-setting-card">
            <div className="ts-setting-title">模型、密钥与审批（跟随 DSH）</div>
            <p className="ts-setting-desc">大模型、API 凭据、插件管理与工具审批策略均直接复用 DeepSeek Harness 宿主设置（快捷键 <code>Ctrl + ,</code> 可随时打开全局设置）。</p>
            {onOpenHostSettings && (
              <button
                type="button"
                className="ts-btn-outline"
                style={{ marginTop: 8, width: '100%' }}
                onClick={onOpenHostSettings}
              >
                打开 DSH 插件与扩展管理 ↗
              </button>
            )}
          </div>
          <div className="ts-setting-card">
            <div className="ts-setting-title">L1 本地快照存储（零 Git 冲突）</div>
            <p className="ts-setting-desc">工作区文件保持真实落盘，版本快照存于 <code>.tracespace/workspace.json</code>（schema v3），不修改用户 Git 历史。</p>
            <div className="ts-setting-meta" title={location}>{location || '等待连接 DSH 工作区'}</div>
          </div>
          <div className="ts-setting-card">
            <div className="ts-setting-title">人机共治 · AI 工具能力</div>
            <ul className="ts-setting-list">
              <li>只读检索：跨分支查标星、历史轮次与文档 Diff（静默自动）</li>
              <li>轻整理：自动维护分支概要、标星短标题与文档演进链</li>
              <li>文档落盘：<code>write_or_update_doc</code> 真实写盘并登记新快照</li>
              <li>分叉提议：回复下方生成一键确认分叉按钮</li>
            </ul>
          </div>
        </div>
      </div>
    );
  }

  const nativeTree = seat?.renderFactorySlot?.(
    'sidebar.files.tree',
    {
      root: '',
      entries: treeEntries,
      expanded: effectiveExpanded,
      current: currentPath,
      highlight: filterText.trim() || undefined,
      onToggle: (entry: TreeEntry, show: boolean) => void toggleDir(entry, show),
      onOpen: (entry: TreeEntry) => void openEntry(entry),
      canOpen: (entry: TreeEntry) => entry.meta?.kind === 'file',
    },
    TREE_OPTIONS,
  );

  const fallbackVisible = treeEntries
    .filter((entry) => {
      const parent = entry.path.includes('/') ? entry.path.slice(0, entry.path.lastIndexOf('/')) : '';
      return !parent || effectiveExpanded.includes(parent);
    })
    .sort((a, b) => {
      const pa = a.path.includes('/') ? a.path.slice(0, a.path.lastIndexOf('/')) : '';
      const pb = b.path.includes('/') ? b.path.slice(0, b.path.lastIndexOf('/')) : '';
      if (pa === pb && a.meta.kind !== b.meta.kind) return a.meta.kind === 'directory' ? -1 : 1;
      return a.path.localeCompare(b.path);
    });

  return (
    <div className="ts-side-panel">
      <div className="ts-pane-head">
        <span className="ts-pane-title">项目文件</span>
        <div className="ts-head-acts">
          <button type="button" className="ts-icon-btn" title="新建落盘文档" onClick={onCreateDoc}>+</button>
          <button type="button" className="ts-icon-btn" title="刷新目录" onClick={() => setRefreshTick((v) => v + 1)}>↻</button>
          <button type="button" className="ts-icon-btn" title="收起侧板" onClick={onCollapse}>‹</button>
        </div>
      </div>
      <div className="ts-side-tools">
        <div className="ts-search-row">
          <input
            type="search"
            className="ts-input"
            placeholder="筛选文件…"
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
          />
          <button
            type="button"
            className={`ts-icon-btn ${showHidden ? 'active' : ''}`}
            title={showHidden ? '隐藏点文件' : '显示隐藏文件'}
            onClick={() => setShowHidden((v) => !v)}
          >
            ···
          </button>
        </div>
        <div className="ts-seg">
          <button type="button" className={scope === 'all' ? 'active' : ''} onClick={() => updateScope('all')}>全部文件</button>
          <button type="button" className={scope === 'branch' ? 'active' : ''} onClick={() => updateScope('branch')}>当前分支已用</button>
        </div>
      </div>
      {loading && <p className="ts-note">正在读取目录…</p>}
      {error && <p className="ts-error">{error}</p>}
      <FileAccessoryContext.Provider value={accessoryValue}>
        <div className="ts-side-list ts-native-file-tree">
          {files && !sessionId ? (
            <div className="ts-empty-tree-box">
              <p className="ts-muted-empty">当前工作区尚无会话，新建首条主线对话后即可浏览目录文件。</p>
              {onCreateMainBranch && (
                <button type="button" className="ts-btn-primary" onClick={onCreateMainBranch}>
                  + 新建主线对话
                </button>
              )}
            </div>
          ) : treeEntries.length === 0 ? (
            <p className="ts-muted-empty">{scope === 'branch' ? '当前分支尚未挂载文档。' : '当前目录暂无可见文件。'}</p>
          ) : nativeTree ? (
            nativeTree
          ) : (
            fallbackVisible.map((entry) => {
              const depth = entry.path.split('/').length - 1;
              const doc = entry.meta.kind === 'file' ? docByPath.get(entry.path) : undefined;
              const lockedVer = doc && activeBranch ? activeBranch.docLocks[doc.id] : undefined;
              return (
                <div
                  key={entry.path}
                  className={`ts-tree-row ${entry.meta.kind === 'directory' ? 'dir' : 'file'} ${lockedVer ? 'locked' : ''}`}
                  style={{ paddingLeft: 8 + depth * 12 }}
                  onClick={() => void openEntry(entry)}
                  title={entry.path}
                >
                  <span className="ts-tree-caret">
                    {entry.meta.kind === 'directory' ? (effectiveExpanded.includes(entry.path) ? '▾' : '▸') : '·'}
                  </span>
                  <span className="ts-tree-name">{entry.name}</span>
                  <TraceSpaceFileAccessory entry={entry} />
                </div>
              );
            })
          )}
        </div>
      </FileAccessoryContext.Provider>
    </div>
  );
}
