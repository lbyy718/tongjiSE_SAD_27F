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
const NODE_H = 152;

function cubicMidpoint(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  x3: number,
  y3: number,
): { mx: number; my: number } {
  return {
    mx: 0.125 * x0 + 0.375 * x1 + 0.375 * x2 + 0.125 * x3,
    my: 0.125 * y0 + 0.375 * y1 + 0.375 * y2 + 0.125 * y3,
  };
}

function computeTreeLayout(branches: readonly Branch[]): Record<string, { x: number; y: number }> {
  const byId = new Map(branches.map((b) => [b.id, b]));
  const childrenMap = new Map<string, Branch[]>();
  const roots: Branch[] = [];

  for (const b of branches) {
    if (!b.parentId || !byId.has(b.parentId)) {
      roots.push(b);
    } else {
      const list = childrenMap.get(b.parentId) ?? [];
      list.push(b);
      childrenMap.set(b.parentId, list);
    }
  }

  const colGap = NODE_W + 116;
  const rowGap = NODE_H + 72;
  const startX = 48;
  let cursorY = 56;
  const positions: Record<string, { x: number; y: number }> = {};

  function place(node: Branch, depth: number): number {
    const kids = childrenMap.get(node.id) ?? [];
    const x = startX + depth * colGap;
    if (kids.length === 0) {
      const y = cursorY;
      cursorY += rowGap;
      positions[node.id] = { x, y };
      return y;
    }
    const childYs = kids.map((kid) => place(kid, depth + 1));
    const midY = Math.round((childYs[0] + childYs[childYs.length - 1]) / 2);
    positions[node.id] = { x, y: midY };
    return midY;
  }

  roots.forEach((root, idx) => {
    if (idx > 0) cursorY += 44;
    place(root, 0);
  });

  return positions;
}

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

const savedViewports = new Map<string, Viewport>();

export function OuterBranchCanvas({
  workspaceKey = 'default',
  isReady = true,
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
  onLayoutBranches,
  onDeleteBranch,
}: {
  workspaceKey?: string;
  isReady?: boolean;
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
  onLayoutBranches?: (positions: Record<string, { x: number; y: number }>) => void;
  onDeleteBranch: (branchId: string) => void;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const filterMenuRef = useRef<HTMLDivElement>(null);
  const hasSavedViewport = savedViewports.has(workspaceKey);
  const [viewport, setViewportState] = useState<Viewport>(
    () => savedViewports.get(workspaceKey) ?? { x: 24, y: 24, zoom: 1 },
  );
  const viewportRef = useRef(viewport);
  viewportRef.current = viewport;
  const setViewport = (next: Viewport | ((prev: Viewport) => Viewport)) => {
    setViewportState((prev) => {
      const resolved = typeof next === 'function' ? next(prev) : next;
      savedViewports.set(workspaceKey, resolved);
      return resolved;
    });
  };
  const didInitialAutoFit = useRef(hasSavedViewport);
  const justDraggedNodeRef = useRef(false);
  const [filterOpen, setFilterOpen] = useState(false);
  const [hoveredBranchId, setHoveredBranchId] = useState<string | undefined>(undefined);
  const [canvasFocusBranchId, setCanvasFocusBranchId] = useState<string | undefined>(undefined);
  const [dragging, setDragging] = useState<
    | { kind: 'pan'; startX: number; startY: number; origX: number; origY: number; moved: boolean }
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

  // Auto-fit once on first mount when workspace data is ready and no viewport has been saved yet.
  useEffect(() => {
    if (!isReady || didInitialAutoFit.current || visibleBranches.length === 0) return;
    const rect = wrapRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return;
    didInitialAutoFit.current = true;
    setViewport(
      fitViewport(
        visibleBranches.map((b) => ({ x: b.x, y: b.y })),
        rect.width,
        rect.height,
      ),
    );
  }, [isReady, visibleBranches]);

  // Attach non-passive wheel listener so preventDefault works cleanly without browser warnings.
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const factor = e.deltaY < 0 ? 1.08 : 0.92;
      const nextZoom = clampZoom(viewportRef.current.zoom * factor);
      setViewport((prev) => zoomAt(prev, nextZoom, e.clientX - rect.left, e.clientY - rect.top));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [workspaceKey]);

  function handleBgPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest('.ts-bnode, .ts-canvas-hud, .ts-canvas-legend, button, input, a')) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging({ kind: 'pan', startX: e.clientX, startY: e.clientY, origX: viewport.x, origY: viewport.y, moved: false });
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
      const moved = dragging.moved || Math.hypot(dx, dy) >= 4;
      if (moved && !dragging.moved) {
        setDragging({ ...dragging, moved: true });
      }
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
    if (dragging.kind === 'pan' && !dragging.moved) {
      setCanvasFocusBranchId(undefined);
    } else if (dragging.kind === 'node' && dragging.moved) {
      justDraggedNodeRef.current = true;
      window.setTimeout(() => {
        justDraggedNodeRef.current = false;
      }, 0);
      if (dragging.curX !== dragging.origX || dragging.curY !== dragging.origY) {
        onUpdateBranch(dragging.branchId, { x: dragging.curX, y: dragging.curY });
      }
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

  function handleAutoLayout() {
    if (!visibleBranches.length || !onLayoutBranches) return;
    const positions = computeTreeLayout(visibleBranches);
    onLayoutBranches(positions);
    const rect = wrapRef.current?.getBoundingClientRect();
    if (rect) {
      setViewport(fitViewport(Object.values(positions), rect.width, rect.height));
    }
  }

  function cycleStatus(branch: Branch) {
    const idx = BRANCH_STATUSES.indexOf(branch.status);
    const nextStatus = BRANCH_STATUSES[(idx + 1) % BRANCH_STATUSES.length];
    onUpdateBranch(branch.id, { status: nextStatus });
  }

  const branchById = useMemo(() => new Map(visibleBranches.map((b) => [b.id, b])), [visibleBranches]);
  const activeCanvasFocusId = canvasFocusBranchId && branchById.has(canvasFocusBranchId) ? canvasFocusBranchId : undefined;
  const focusBranchId = hoveredBranchId ?? activeCanvasFocusId;

  const forkEdges = useMemo(() => {
    const out: Array<{ key: string; d: string; mx: number; my: number; label: string }> = [];
    for (const child of visibleBranches) {
      if (!child.parentId) continue;
      const parent = branchById.get(child.parentId);
      if (!parent) continue;
      const pPos = getPos(parent);
      const cPos = getPos(child);
      const pCx = pPos.x + NODE_W / 2;
      const pCy = pPos.y + NODE_H / 2;
      const cCx = cPos.x + NODE_W / 2;
      const cCy = cPos.y + NODE_H / 2;
      const dx = cCx - pCx;
      const dy = cCy - pCy;

      let x0: number;
      let y0: number;
      let x1: number;
      let y1: number;
      let x2: number;
      let y2: number;
      let x3: number;
      let y3: number;

      if (dx >= NODE_W * 0.45) {
        x0 = pPos.x + NODE_W;
        y0 = pCy;
        x3 = cPos.x;
        y3 = cCy;
        const bend = Math.max(40, Math.abs(x3 - x0) * 0.48);
        x1 = x0 + bend;
        y1 = y0;
        x2 = x3 - bend;
        y2 = y3;
      } else if (dx <= -NODE_W * 0.45) {
        x0 = pPos.x;
        y0 = pCy;
        x3 = cPos.x + NODE_W;
        y3 = cCy;
        const bend = Math.max(40, Math.abs(x3 - x0) * 0.48);
        x1 = x0 - bend;
        y1 = y0;
        x2 = x3 + bend;
        y2 = y3;
      } else if (dy >= 0) {
        x0 = pCx;
        y0 = pPos.y + NODE_H;
        x3 = cCx;
        y3 = cPos.y;
        const bend = Math.max(34, Math.abs(y3 - y0) * 0.48);
        x1 = x0;
        y1 = y0 + bend;
        x2 = x3;
        y2 = y3 - bend;
      } else {
        x0 = pCx;
        y0 = pPos.y;
        x3 = cCx;
        y3 = cPos.y + NODE_H;
        const bend = Math.max(34, Math.abs(y3 - y0) * 0.48);
        x1 = x0;
        y1 = y0 - bend;
        x2 = x3;
        y2 = y3 + bend;
      }

      const d = `M ${x0} ${y0} C ${x1} ${y1}, ${x2} ${y2}, ${x3} ${y3}`;
      const { mx, my } = cubicMidpoint(x0, y0, x1, y1, x2, y2, x3, y3);
      const label = child.forkKind === 'rewrite'
        ? `第 ${child.forkTurn ?? '?'} 轮改写`
        : child.forkTurn
          ? `第 ${child.forkTurn} 轮分叉`
          : '分叉继承';
      out.push({ key: `fork-${parent.id}-${child.id}`, d, mx, my, label });
    }
    return out;
  }, [visibleBranches, branchById, dragging]);

  const refEdges = useMemo(() => {
    const out: Array<{ key: string; fromId: string; toId: string; d: string; mx: number; my: number; label: string }> = [];
    for (const branch of visibleBranches) {
      const grouped = new Map<string, number>();
      for (const ref of branch.crossRefs) {
        if (ref.targetBranchId === branch.id || !branchById.has(ref.targetBranchId)) continue;
        grouped.set(ref.targetBranchId, (grouped.get(ref.targetBranchId) ?? 0) + 1);
      }
      for (const [targetId, count] of grouped.entries()) {
        const target = branchById.get(targetId)!;
        const sPos = getPos(branch);
        const tPos = getPos(target);
        const sCx = sPos.x + NODE_W / 2;
        const sCy = sPos.y + NODE_H / 2;
        const tCx = tPos.x + NODE_W / 2;
        const tCy = tPos.y + NODE_H / 2;
        const dx = tCx - sCx;
        const dy = tCy - sCy;
        const dist = Math.hypot(dx, dy);
        const arc = Math.min(108, Math.max(48, dist * 0.2));

        let x0: number;
        let y0: number;
        let x1: number;
        let y1: number;
        let x2: number;
        let y2: number;
        let x3: number;
        let y3: number;

        if (Math.abs(dx) >= Math.abs(dy) * 0.7) {
          // Horizontal/diagonal pair: bow outside top (left->right) or bottom (right->left)
          if (sCx <= tCx) {
            x0 = sCx;
            y0 = sPos.y;
            x3 = tCx;
            y3 = tPos.y;
            const archY = Math.min(y0, y3) - arc;
            x1 = x0 + dx * 0.26;
            y1 = archY;
            x2 = x3 - dx * 0.26;
            y2 = archY;
          } else {
            x0 = sCx;
            y0 = sPos.y + NODE_H;
            x3 = tCx;
            y3 = tPos.y + NODE_H;
            const archY = Math.max(y0, y3) + arc;
            x1 = x0 + dx * 0.26;
            y1 = archY;
            x2 = x3 - dx * 0.26;
            y2 = archY;
          }
        } else {
          // Vertical pair: bow outside right (top->bottom) or left (bottom->top)
          if (sCy <= tCy) {
            x0 = sPos.x + NODE_W;
            y0 = sCy;
            x3 = tPos.x + NODE_W;
            y3 = tCy;
            const archX = Math.max(x0, x3) + arc;
            x1 = archX;
            y1 = y0 + dy * 0.26;
            x2 = archX;
            y2 = y3 - dy * 0.26;
          } else {
            x0 = sPos.x;
            y0 = sCy;
            x3 = tPos.x;
            y3 = tCy;
            const archX = Math.min(x0, x3) - arc;
            x1 = archX;
            y1 = y0 + dy * 0.26;
            x2 = archX;
            y2 = y3 - dy * 0.26;
          }
        }

        const d = `M ${x0} ${y0} C ${x1} ${y1}, ${x2} ${y2}, ${x3} ${y3}`;
        const { mx, my } = cubicMidpoint(x0, y0, x1, y1, x2, y2, x3, y3);
        out.push({
          key: `ref-${branch.id}-${targetId}`,
          fromId: branch.id,
          toId: targetId,
          d,
          mx,
          my,
          label: count > 1 ? `@ 引用 ×${count}` : '@ 引用',
        });
      }
    }
    return out;
  }, [visibleBranches, branchById, dragging]);

  return (
    <div className="ts-tab-body">
      <div className="ts-subbar">
        <div className="ts-subbar-l">
          <strong>对话分支拓扑</strong>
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
            显示 {visibleBranches.length}/{project.branches.length} 条分支（单击切对话，双击查看分支详情）
          </span>
        </div>
        <div className="ts-subbar-r">
          <label className="ts-check-label">
            <input type="checkbox" checked={hideArchived} onChange={onToggleHideArchived} />
            隐藏已归档{archivedCount > 0 ? ` (${archivedCount})` : ''}
          </label>
          {onLayoutBranches && visibleBranches.length > 1 && (
            <button
              type="button"
              className="ts-btn-outline"
              onClick={handleAutoLayout}
              title="按分支树结构自动排列全部可见节点"
            >
              整理布局
            </button>
          )}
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
        onPointerDown={handleBgPointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={() => setDragging(undefined)}
        onLostPointerCapture={() => setDragging(undefined)}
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
                <marker id="ts-arrow-ref-dim" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto">
                  <path d="M 0 1 L 10 5 L 0 9 z" fill="#9BB5AD" />
                </marker>
              </defs>
              {forkEdges.map((edge) => (
                <path key={edge.key} d={edge.d} className="ts-edge-fork" markerEnd="url(#ts-arrow-fork)" />
              ))}
              {refEdges.map((edge) => {
                const stateClass = !focusBranchId
                  ? 'overview'
                  : edge.fromId === focusBranchId || edge.toId === focusBranchId
                    ? 'active'
                    : 'dimmed';
                return (
                  <path
                    key={edge.key}
                    d={edge.d}
                    className={`ts-edge-ref ${stateClass}`}
                    markerEnd={stateClass === 'dimmed' ? 'url(#ts-arrow-ref-dim)' : 'url(#ts-arrow-ref)'}
                  />
                );
              })}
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
                  onMouseEnter={() => setHoveredBranchId(branch.id)}
                  onMouseLeave={() => setHoveredBranchId((cur) => (cur === branch.id ? undefined : cur))}
                  onClick={() => {
                    if (justDraggedNodeRef.current) return;
                    setCanvasFocusBranchId(branch.id);
                    onSelectBranch(branch.id);
                  }}
                  onDoubleClick={(e) => {
                    if ((e.target as HTMLElement).closest('button, input')) return;
                    onEnterBranch(branch.id);
                  }}
                  onPointerDown={(e) => {
                    if (e.button !== 0) return;
                    if ((e.target as HTMLElement).closest('button, input')) return;
                    e.stopPropagation();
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
                      onDoubleClick={(e) => e.stopPropagation()}
                      onChange={() => onToggleCompare(branch.id)}
                    />
                    {isRoot && <span className="ts-root-badge" title="独立主题根节点">主线</span>}
                    {isEditing ? (
                      <input
                        className="ts-inline-input"
                        value={editTitle}
                        autoFocus
                        onClick={(e) => e.stopPropagation()}
                        onDoubleClick={(e) => e.stopPropagation()}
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
                        title={`${branch.title}（点击底部「改名」可重命名）`}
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
                      onDoubleClick={(e) => e.stopPropagation()}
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

                  <div className="ts-bnode-foot" onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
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
                      分支详情 →
                    </button>
                  </div>
                </div>
              );
            })}

            {/* Render edge labels above cards so labels are never occluded by card edges */}
            <svg className="ts-canvas-svg ts-canvas-svg-labels" aria-hidden="true">
              {forkEdges.map((edge) => (
                <g key={`lbl-${edge.key}`}>
                  <rect x={edge.mx - 38} y={edge.my - 10} width="76" height="20" rx="6" className="ts-edge-label-bg" />
                  <text x={edge.mx} y={edge.my + 4} textAnchor="middle" className="ts-edge-label-txt">{edge.label}</text>
                </g>
              ))}
              {refEdges.map((edge) => {
                const showLabel = !focusBranchId || edge.fromId === focusBranchId || edge.toId === focusBranchId;
                if (!showLabel) return null;
                const width = edge.label.length > 5 ? 72 : 54;
                return (
                  <g key={`lbl-${edge.key}`}>
                    <rect x={edge.mx - width / 2} y={edge.my - 10} width={width} height="20" rx="6" className="ts-edge-label-bg ref" />
                    <text x={edge.mx} y={edge.my + 4} textAnchor="middle" className="ts-edge-label-txt ref">{edge.label}</text>
                  </g>
                );
              })}
            </svg>
          </div>
        )}

        <div className="ts-canvas-legend">
          <span><i className="ts-leg-line" />分叉继承（父 → 子）</span>
          <span><i className="ts-leg-dash" />@ 引用（引用方 ┄▶ 来源）</span>
          {activeCanvasFocusId && refEdges.length > 0 && (
            <button
              type="button"
              className="ts-link-btn"
              onClick={() => setCanvasFocusBranchId(undefined)}
              title="点击此处或画布空白处恢复显示全部引用"
            >
              显示全部引用
            </button>
          )}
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
