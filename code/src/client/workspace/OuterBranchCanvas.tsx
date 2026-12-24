import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BRANCH_STATUSES,
  branchStatusLabel,
  type Branch,
  type BranchStatus,
  type Project,
} from '../../domain';
import { clampZoom, fitViewport, zoomAt, type Viewport } from '../canvas-viewport';

const NODE_W = 264;
const NODE_H = 148;

function resolveRootId(branch: Branch, byId: ReadonlyMap<string, Branch>): string {
  let cur: Branch | undefined = branch;
  const seen = new Set<string>();
  while (cur?.parentId && !seen.has(cur.id)) {
    seen.add(cur.id);
    const parent = byId.get(cur.parentId);
    if (!parent) break;
    cur = parent;
  }
  return cur?.id ?? branch.id;
}

export function OuterBranchCanvas({
  project,
  activeBranchId,
  compareIds,
  hideArchived,
  selectedRootIds,
  onChangeSelectedRoots,
  onToggleHideArchived,
  onToggleCompare,
  onOpenCompare,
  onSelectBranch,
  onEnterBranch,
  onNewMainBranch,
  onUpdateBranch,
  onDeleteBranch,
}: {
  project: Project;
  activeBranchId: string;
  compareIds: readonly string[];
  hideArchived: boolean;
  /** `null` means show all root trees; otherwise only show trees whose root ID is in this list. */
  selectedRootIds?: readonly string[] | null;
  onChangeSelectedRoots?: (next: string[] | null) => void;
  onToggleHideArchived: () => void;
  onToggleCompare: (branchId: string) => void;
  onOpenCompare: () => void;
  onSelectBranch: (branchId: string) => void;
  onEnterBranch: (branchId: string) => void;
  onNewMainBranch: () => void;
  onUpdateBranch: (branchId: string, patch: { title?: string; summary?: string; status?: BranchStatus; x?: number; y?: number }) => void;
  onDeleteBranch: (branchId: string) => void;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const filterMenuRef = useRef<HTMLDivElement>(null);
  const [viewport, setViewport] = useState<Viewport>({ x: 24, y: 24, zoom: 1 });
  const [filterOpen, setFilterOpen] = useState(false);
  const [dragging, setDragging] = useState<
    | { kind: 'pan'; startX: number; startY: number; origX: number; origY: number }
    | { kind: 'node'; branchId: string; startX: number; startY: number; origX: number; origY: number; curX: number; curY: number; moved: boolean }
    | undefined
  >(undefined);
  const [editingId, setEditingId] = useState<string | undefined>(undefined);
  const [editTitle, setEditTitle] = useState('');

  const allById = useMemo(() => new Map(project.branches.map((b) => [b.id, b])), [project.branches]);
  const rootInfo = useMemo(() => {
    const counts = new Map<string, number>();
    const roots: Branch[] = [];
    for (const b of project.branches) {
      const rid = resolveRootId(b, allById);
      counts.set(rid, (counts.get(rid) ?? 0) + 1);
      if (!b.parentId || !allById.has(b.parentId)) roots.push(b);
    }
    return { roots, counts };
  }, [project.branches, allById]);

  const activeRootId = useMemo(() => {
    const active = allById.get(activeBranchId);
    return active ? resolveRootId(active, allById) : undefined;
  }, [allById, activeBranchId]);

  const effectiveRootSet = useMemo(() => {
    if (!selectedRootIds) return null;
    const valid = selectedRootIds.filter((id) => rootInfo.roots.some((r) => r.id === id));
    if (valid.length === 0 || valid.length >= rootInfo.roots.length) return null;
    return new Set(valid);
  }, [selectedRootIds, rootInfo.roots]);

  const visibleBranches = useMemo(
    () =>
      project.branches.filter((b) => {
        if (hideArchived && b.status === 'archived') return false;
        if (effectiveRootSet && !effectiveRootSet.has(resolveRootId(b, allById))) return false;
        return true;
      }),
    [project.branches, hideArchived, effectiveRootSet, allById],
  );
  const archivedCount = project.branches.filter((b) => b.status === 'archived').length;

  useEffect(() => {
    if (!filterOpen) return;
    const onDown = (e: MouseEvent) => {
      if (filterMenuRef.current && !filterMenuRef.current.contains(e.target as Node)) {
        setFilterOpen(false);
      }
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [filterOpen]);

  const filterKey = effectiveRootSet ? [...effectiveRootSet].sort().join(',') : 'ALL';
  const prevFilterKey = useRef(filterKey);
  useEffect(() => {
    if (prevFilterKey.current === filterKey) return;
    prevFilterKey.current = filterKey;
    const rect = wrapRef.current?.getBoundingClientRect();
    if (!rect || !visibleBranches.length) return;
    setViewport(
      fitViewport(
        visibleBranches.map((b) => ({ x: b.x, y: b.y })),
        rect.width,
        rect.height,
      ),
    );
  }, [filterKey, visibleBranches]);

  function toggleRootSelection(rootId: string) {
    if (!onChangeSelectedRoots) return;
    const allIds = rootInfo.roots.map((r) => r.id);
    const cur = effectiveRootSet ? [...effectiveRootSet] : allIds;
    const has = cur.includes(rootId);
    const next = has ? cur.filter((id) => id !== rootId) : [...cur, rootId];
    if (next.length === 0) return; // keep at least one root visible
    onChangeSelectedRoots(next.length >= allIds.length ? null : next);
  }

  function soloRoot(rootId: string) {
    onChangeSelectedRoots?.([rootId]);
    const rootBranch = allById.get(rootId);
    if (rootBranch && activeRootId !== rootId) onSelectBranch(rootBranch.id);
    setFilterOpen(false);
  }

  const filterLabel = useMemo(() => {
    const total = rootInfo.roots.length;
    if (total === 0) return '主线筛选';
    if (!effectiveRootSet) return `全部主线 (${total})`;
    if (effectiveRootSet.size === 1) {
      const onlyId = [...effectiveRootSet][0];
      const title = allById.get(onlyId)?.title ?? '单主线';
      return `主线：${title.length > 10 ? `${title.slice(0, 10)}…` : title}`;
    }
    return `已选主线 (${effectiveRootSet.size}/${total})`;
  }, [rootInfo.roots.length, effectiveRootSet, allById]);

  function getPos(b: Branch) {
    if (dragging?.kind === 'node' && dragging.branchId === b.id) {
      return { x: dragging.curX, y: dragging.curY };
    }
    return { x: b.x, y: b.y };
  }

  function handleWheel(e: React.WheelEvent<HTMLDivElement>) {
    e.preventDefault();
    const rect = wrapRef.current?.getBoundingClientRect();
    if (!rect) return;
    const factor = e.deltaY < 0 ? 1.08 : 0.92;
    const nextZoom = clampZoom(viewport.zoom * factor);
    setViewport((prev) => zoomAt(prev, nextZoom, e.clientX - rect.left, e.clientY - rect.top));
  }

  function handleBgPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if ((e.target as HTMLElement).closest('.ts-bnode, .ts-canvas-hud, .ts-canvas-legend, button, input, a')) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging({ kind: 'pan', startX: e.clientX, startY: e.clientY, origX: viewport.x, origY: viewport.y });
  }

  function handleStepZoom(factor: number) {
    const rect = wrapRef.current?.getBoundingClientRect();
    setViewport((prev) => {
      const nextZoom = clampZoom(prev.zoom * factor);
      if (!rect) return { ...prev, zoom: nextZoom };
      return zoomAt(prev, nextZoom, rect.width / 2, rect.height / 2);
    });
  }

  function handlePointerMove(e: React.PointerEvent<HTMLDivElement>) {
    if (!dragging) return;
    const dx = e.clientX - dragging.startX;
    const dy = e.clientY - dragging.startY;
    if (dragging.kind === 'pan') {
      setViewport((prev) => ({ ...prev, x: dragging.origX + dx, y: dragging.origY + dy }));
    } else {
      const moved = dragging.moved || Math.hypot(dx, dy) >= 4;
      if (!moved) return;
      setDragging({
        ...dragging,
        moved: true,
        curX: Math.round(dragging.origX + dx / viewport.zoom),
        curY: Math.round(dragging.origY + dy / viewport.zoom),
      });
    }
  }

  function handlePointerUp() {
    if (!dragging) return;
    if (dragging.kind === 'node' && dragging.moved && (dragging.curX !== dragging.origX || dragging.curY !== dragging.origY)) {
      onUpdateBranch(dragging.branchId, { x: dragging.curX, y: dragging.curY });
    }
    setDragging(undefined);
  }

  function handleFit() {
    const rect = wrapRef.current?.getBoundingClientRect();
    if (!rect || !visibleBranches.length) return;
    setViewport(
      fitViewport(
        visibleBranches.map((b) => ({ x: b.x, y: b.y })),
        rect.width,
        rect.height,
      ),
    );
  }

  function cycleStatus(branch: Branch) {
    const idx = BRANCH_STATUSES.indexOf(branch.status);
    const nextStatus = BRANCH_STATUSES[(idx + 1) % BRANCH_STATUSES.length];
    onUpdateBranch(branch.id, { status: nextStatus });
  }

  const branchById = useMemo(() => new Map(visibleBranches.map((b) => [b.id, b])), [visibleBranches]);

  const forkEdges = useMemo(() => {
    const out: Array<{ key: string; d: string; mx: number; my: number; label: string }> = [];
    for (const child of visibleBranches) {
      if (!child.parentId) continue;
      const parent = branchById.get(child.parentId);
      if (!parent) continue;
      const pPos = getPos(parent);
      const cPos = getPos(child);
      const x1 = pPos.x + NODE_W;
      const y1 = pPos.y + NODE_H / 2;
      const x2 = cPos.x;
      const y2 = cPos.y + NODE_H / 2;
      const cx = (x1 + x2) / 2;
      const d = `M ${x1} ${y1} C ${cx} ${y1}, ${cx} ${y2}, ${x2} ${y2}`;
      const label = child.forkKind === 'rewrite'
        ? `第 ${child.forkTurn ?? '?'} 轮改写`
        : child.forkTurn
          ? `第 ${child.forkTurn} 轮分叉`
          : '分叉继承';
      out.push({ key: `fork-${parent.id}-${child.id}`, d, mx: cx, my: (y1 + y2) / 2, label });
    }
    return out;
  }, [visibleBranches, branchById, dragging]);

  const refEdges = useMemo(() => {
    const out: Array<{ key: string; d: string; mx: number; my: number; label: string }> = [];
    for (const branch of visibleBranches) {
      const grouped = new Map<string, number>();
      for (const ref of branch.crossRefs) {
        if (ref.targetBranchId === branch.id || !branchById.has(ref.targetBranchId)) continue;
        grouped.set(ref.targetBranchId, (grouped.get(ref.targetBranchId) ?? 0) + 1);
      }
      for (const [targetId, count] of grouped.entries()) {
        const src = branchById.get(targetId)!;
        const sPos = getPos(src);
        const tPos = getPos(branch);
        const x1 = sPos.x + NODE_W / 2;
        const y1 = sPos.y + NODE_H;
        const x2 = tPos.x + NODE_W / 2;
        const y2 = tPos.y;
        const dy = Math.max(48, Math.abs(y2 - y1) * 0.45);
        const d = `M ${x1} ${y1} C ${x1} ${y1 + dy}, ${x2} ${y2 - dy}, ${x2} ${y2}`;
        out.push({
          key: `ref-${targetId}-${branch.id}`,
          d,
          mx: (x1 + x2) / 2,
          my: (y1 + y2) / 2,
          label: `@ 引用 ×${count}`,
        });
      }
    }
    return out;
  }, [visibleBranches, branchById, dragging]);

  return (
    <div className="ts-tab-body">
      <div className="ts-subbar">
        <div className="ts-subbar-l">
          <strong>外层 · 对话分支拓扑</strong>
          {rootInfo.roots.length > 0 && onChangeSelectedRoots && (
            <div className="ts-root-filter" ref={filterMenuRef}>
              <button
                type="button"
                className={`ts-root-filter-btn ${effectiveRootSet ? 'filtered' : ''}`}
                onClick={() => setFilterOpen((v) => !v)}
                title="勾选要在画布中显示的主线主题（可单选专注或复选对比）"
              >
                <span>{filterLabel}</span>
                <span className="ts-caret-sm">▾</span>
              </button>
              {filterOpen && (
                <div className="ts-root-popover">
                  <div className="ts-root-pop-head">
                    <span>显示主线主题</span>
                    <div className="ts-root-pop-quick">
                      <button
                        type="button"
                        className="ts-link-btn"
                        onClick={() => onChangeSelectedRoots(null)}
                      >
                        全选
                      </button>
                      {activeRootId && (
                        <button
                          type="button"
                          className="ts-link-btn"
                          onClick={() => soloRoot(activeRootId)}
                        >
                          仅看当前
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="ts-root-pop-list">
                    {rootInfo.roots.map((root) => {
                      const checked = !effectiveRootSet || effectiveRootSet.has(root.id);
                      const count = rootInfo.counts.get(root.id) ?? 1;
                      return (
                        <div key={root.id} className="ts-root-pop-row">
                          <label className="ts-root-pop-chk">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleRootSelection(root.id)}
                            />
                            <span className="ts-root-pop-name" title={root.title}>{root.title}</span>
                            <span className="ts-root-pop-cnt">{count} 节点</span>
                          </label>
                          <button
                            type="button"
                            className="ts-mini-btn"
                            title="只看这条主线及其派生分支"
                            onClick={() => soloRoot(root.id)}
                          >
                            只看
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
          <span className="ts-muted-sm">
            显示 {visibleBranches.length}/{project.branches.length} 条分支（单击切对话，双击进入内层）
          </span>
        </div>
        <div className="ts-subbar-r">
          <label className="ts-check-label">
            <input type="checkbox" checked={hideArchived} onChange={onToggleHideArchived} />
            隐藏已归档{archivedCount > 0 ? ` (${archivedCount})` : ''}
          </label>
          <button
            type="button"
            className="ts-btn-outline"
            disabled={compareIds.length !== 2}
            onClick={onOpenCompare}
            title="在画布节点左上角勾选 2 个分支进行三栏对比"
          >
            对比分支 ({compareIds.length}/2)
          </button>
          <button type="button" className="ts-btn-primary" onClick={onNewMainBranch}>
            + 新建主线
          </button>
        </div>
      </div>

      <div
        ref={wrapRef}
        className="ts-canvas-wrap"
        onWheel={handleWheel}
        onPointerDown={handleBgPointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
      >
        {visibleBranches.length === 0 ? (
          <div className="ts-empty-center">
            <p>当前工作区还没有对话分支。</p>
            <button type="button" className="ts-btn-primary" onClick={onNewMainBranch}>+ 创建第一条主线对话</button>
          </div>
        ) : (
          <div
            className="ts-canvas-stage"
            style={{ transform: `translate(${viewport.x}px, ${viewport.y}px) scale(${viewport.zoom})` }}
          >
            <svg className="ts-canvas-svg" aria-hidden="true">
              <defs>
                <marker id="ts-arrow-fork" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto">
                  <path d="M 0 1 L 10 5 L 0 9 z" fill="#6E9489" />
                </marker>
                <marker id="ts-arrow-ref" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto">
                  <path d="M 0 1 L 10 5 L 0 9 z" fill="#168779" />
                </marker>
              </defs>
              {forkEdges.map((edge) => (
                <g key={edge.key}>
                  <path d={edge.d} className="ts-edge-fork" markerEnd="url(#ts-arrow-fork)" />
                  <rect x={edge.mx - 38} y={edge.my - 10} width="76" height="20" rx="6" className="ts-edge-label-bg" />
                  <text x={edge.mx} y={edge.my + 4} textAnchor="middle" className="ts-edge-label-txt">{edge.label}</text>
                </g>
              ))}
              {refEdges.map((edge) => (
                <g key={edge.key}>
                  <path d={edge.d} className="ts-edge-ref" markerEnd="url(#ts-arrow-ref)" />
                  <rect x={edge.mx - 34} y={edge.my - 10} width="68" height="20" rx="6" className="ts-edge-label-bg" />
                  <text x={edge.mx} y={edge.my + 4} textAnchor="middle" className="ts-edge-label-txt">{edge.label}</text>
                </g>
              ))}
            </svg>

            {visibleBranches.map((branch) => {
              const pos = getPos(branch);
              const docCount = Object.keys(branch.docLocks).length;
              const starCount = branch.starredTurns.length;
              const isSelected = branch.id === activeBranchId;
              const isChecked = compareIds.includes(branch.id);
              const isEditing = editingId === branch.id;
              const isRoot = !branch.parentId || !allById.has(branch.parentId);

              return (
                <div
                  key={branch.id}
                  className={`ts-bnode ${isRoot ? 'root-node' : ''} ${isSelected ? 'active' : ''} ${branch.status === 'archived' ? 'archived' : ''}`}
                  style={{ left: pos.x, top: pos.y, width: NODE_W }}
                  onClick={() => onSelectBranch(branch.id)}
                  onDoubleClick={() => onEnterBranch(branch.id)}
                  onPointerDown={(e) => {
                    if ((e.target as HTMLElement).closest('button, input')) return;
                    e.stopPropagation();
                    onSelectBranch(branch.id);
                    e.currentTarget.setPointerCapture?.(e.pointerId);
                    setDragging({
                      kind: 'node',
                      branchId: branch.id,
                      startX: e.clientX,
                      startY: e.clientY,
                      origX: branch.x,
                      origY: branch.y,
                      curX: branch.x,
                      curY: branch.y,
                      moved: false,
                    });
                  }}
                >
                  <div className="ts-bnode-top">
                    <input
                      type="checkbox"
                      className="ts-bnode-chk"
                      checked={isChecked}
                      title="勾选用于两分支对比"
                      onClick={(e) => e.stopPropagation()}
                      onChange={() => onToggleCompare(branch.id)}
                    />
                    {isRoot && <span className="ts-root-badge" title="独立主题根节点">主线</span>}
                    {isEditing ? (
                      <input
                        className="ts-inline-input"
                        value={editTitle}
                        autoFocus
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => setEditTitle(e.target.value)}
                        onBlur={() => {
                          if (editTitle.trim() && editTitle.trim() !== branch.title) {
                            onUpdateBranch(branch.id, { title: editTitle.trim() });
                          }
                          setEditingId(undefined);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            if (editTitle.trim() && editTitle.trim() !== branch.title) {
                              onUpdateBranch(branch.id, { title: editTitle.trim() });
                            }
                            setEditingId(undefined);
                          } else if (e.key === 'Escape') {
                            setEditingId(undefined);
                          }
                        }}
                      />
                    ) : (
                      <span
                        className="ts-bnode-title"
                        title={`${branch.title}（点击右侧编辑图标可重命名）`}
                      >
                        {branch.title}
                      </span>
                    )}
                    <button
                      type="button"
                      className={`ts-st-pill st-${branch.status}`}
                      title="点击切换状态（探索中 → 已采纳 → 已归档）"
                      onClick={(e) => {
                        e.stopPropagation();
                        cycleStatus(branch);
                      }}
                    >
                      {branchStatusLabel[branch.status]}
                    </button>
                  </div>

                  <div className="ts-bnode-sum">{branch.summary || '暂无进度概要'}</div>

                  <div className="ts-bnode-pills">
                    <span className="ts-mpill">📄 {docCount} 文档</span>
                    <span className={`ts-mpill ${starCount > 0 ? 'star' : ''}`}>★ {starCount} 标星</span>
                    {branch.crossRefs.length > 0 && <span className="ts-mpill">@ {branch.crossRefs.length} 引用</span>}
                  </div>

                  <div className="ts-bnode-foot" onClick={(e) => e.stopPropagation()}>
                    <div className="ts-bnode-mini-acts">
                      <button
                        type="button"
                        className="ts-mini-btn"
                        title="重命名分支"
                        onClick={() => {
                          setEditingId(branch.id);
                          setEditTitle(branch.title);
                        }}
                      >
                        改名
                      </button>
                      <button
                        type="button"
                        className="ts-mini-btn"
                        title={branch.status === 'archived' ? '取消归档' : '归档分支'}
                        onClick={() => onUpdateBranch(branch.id, { status: branch.status === 'archived' ? 'exploring' : 'archived' })}
                      >
                        {branch.status === 'archived' ? '恢复' : '归档'}
                      </button>
                      <button
                        type="button"
                        className="ts-mini-btn danger"
                        title="删除分支记录（不删除硬盘文件）"
                        onClick={() => onDeleteBranch(branch.id)}
                      >
                        删除
                      </button>
                    </div>
                    <button type="button" className="ts-enter-btn" onClick={() => onEnterBranch(branch.id)}>
                      进入内层 →
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <div className="ts-canvas-legend">
          <span><i className="ts-leg-line" />分叉继承</span>
          <span><i className="ts-leg-dash" />跨分支 @ 引用</span>
        </div>
        <div className="ts-canvas-hud" onPointerDown={(e) => e.stopPropagation()}>
          <button type="button" className="ts-icon-btn" title="缩小" onClick={() => handleStepZoom(0.88)}>−</button>
          <span>{Math.round(viewport.zoom * 100)}%</span>
          <button type="button" className="ts-icon-btn" title="放大" onClick={() => handleStepZoom(1.12)}>+</button>
          <button type="button" className="ts-icon-btn" title="适配全部节点" onClick={handleFit}>适配</button>
        </div>
      </div>
    </div>
  );
}
