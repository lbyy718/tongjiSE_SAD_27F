import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  branchStatusLabel,
  normalizeDocPath,
  plainExcerpt,
  type Branch,
  type CrossRef,
  type DocumentRecord,
  type ForkProposal,
  type StarredTurn,
} from '../domain';
import type { ProjectApi } from '../project-api';
import {
  encodeTraceSpaceRef,
  formatTraceSpaceMention,
  parseTraceSpaceRefUri,
  resolveTraceSpaceRefLabel,
} from '../tracespace-ref';
import { RunConversation, statusLabel } from './Conversation';
import { FileBrowser, type SearchJumpTarget, type SidePanelTab } from './FileBrowser';
import type { ComposerReferenceInsert, HostSessions, HostWorkspace, MainSeatProps, WorkspaceFiles, WorkspaceSource } from './host-contract';
import { RenderedFile } from './RenderedFile';
import { ResizablePanels } from './ResizablePanels';
import { runtimeBus } from './runtime-bus';
import { useProject } from './useProject';
import { CompareTabView } from './workspace/CompareTabView';
import { DocumentTabView } from './workspace/DocumentTabView';
import { InnerBranchCanvas } from './workspace/InnerBranchCanvas';
import { OuterBranchCanvas } from './workspace/OuterBranchCanvas';
import type { SessionStatus, WorkspaceRepo } from './workspace';
import {
  defaultWorkspaceViewState,
  loadPersistedWorkspaceStates,
  PINNED_CANVAS_TAB,
  pruneViewStateForProject,
  savePersistedWorkspaceStates,
  type CenterTab,
  type PaneId,
  type WorkspaceViewState,
} from './workspace-view-state';
import styles from './styles.css?inline';

export interface HostBridge {
  sessions: HostSessions;
  seat: MainSeatProps;
  projectApi?: ProjectApi;
  workspaces?: WorkspaceSource;
  addWorkspace?: () => Promise<HostWorkspace | null>;
  files?: WorkspaceFiles;
  returns?: { getSessionId(): string | undefined; subscribe(listener: () => void): () => void };
  openNative?: (sessionId: string) => void;
  openHostSettings?: () => void;
  toggleSidebar?: () => void;
  renameSession?: (sessionId: string, title: string) => Promise<void>;
  sendPrompt?: (sessionId: string, text: string) => Promise<void>;
  scrollToTurn?: (sessionId: string, turn: number, seq?: number) => void;
}

export function App({ host }: { repo?: WorkspaceRepo; host?: HostBridge }) {
  const initialBootstrapRef = useRef<{
    workspaces: readonly HostWorkspace[];
    workspaceId: string;
    lastWorkspaceId?: string;
    viewStates: Map<string, WorkspaceViewState>;
    initialState: WorkspaceViewState;
  } | null>(null);
  if (!initialBootstrapRef.current) {
    const persisted = loadPersistedWorkspaceStates();
    const initialWorkspaces = host?.workspaces?.getSnapshot().items ?? [];
    const initialWorkspaceId =
      persisted.lastWorkspaceId && initialWorkspaces.some((w) => w.workspaceId === persisted.lastWorkspaceId)
        ? persisted.lastWorkspaceId
        : initialWorkspaces[0]?.workspaceId ?? '';
    const viewStates = new Map<string, WorkspaceViewState>(Object.entries(persisted.byWorkspace));
    const initialState =
      (initialWorkspaceId ? viewStates.get(initialWorkspaceId) : undefined) ?? defaultWorkspaceViewState();
    initialBootstrapRef.current = {
      workspaces: initialWorkspaces,
      workspaceId: initialWorkspaceId,
      lastWorkspaceId: persisted.lastWorkspaceId,
      viewStates,
      initialState,
    };
  }
  const boot = initialBootstrapRef.current;

  const [workspaces, setWorkspaces] = useState<readonly HostWorkspace[]>(() => boot.workspaces);
  const [workspaceId, setWorkspaceId] = useState<string>(() => boot.workspaceId);
  const [localBootstrapSessions, setLocalBootstrapSessions] = useState<Record<string, string>>({});
  const [addingWorkspace, setAddingWorkspace] = useState(false);
  const [sideTab, setSideTab] = useState<SidePanelTab>('files');
  const [sideOpen, setSideOpen] = useState(true);
  const [leftTabs, setLeftTabs] = useState<CenterTab[]>(() => boot.initialState.leftTabs);
  const [leftActiveId, setLeftActiveId] = useState(() => boot.initialState.leftActiveId);
  const [rightTabs, setRightTabs] = useState<CenterTab[]>(() => boot.initialState.rightTabs);
  const [rightActiveId, setRightActiveId] = useState(() => boot.initialState.rightActiveId);
  const [focusedPane, setFocusedPane] = useState<PaneId>(() => boot.initialState.focusedPane);
  const [splitRatio, setSplitRatio] = useState(() => boot.initialState.splitRatio);
  const [dragTab, setDragTab] = useState<{ tabId: string; fromPane: PaneId } | undefined>(undefined);
  const [dropIndicator, setDropIndicator] = useState<{ pane: PaneId; targetId: string; side: 'before' | 'after' } | undefined>(undefined);
  const [hideArchived, setHideArchived] = useState(() => boot.initialState.hideArchived);
  const [selectedRootIds, setSelectedRootIds] = useState<string[] | null>(() => boot.initialState.selectedRootIds);
  const [compareIds, setCompareIds] = useState<string[]>(() => boot.initialState.compareIds);
  const [fileExpanded, setFileExpanded] = useState<string[]>(() => boot.initialState.fileExpanded);
  const [fileScope, setFileScope] = useState<'all' | 'branch'>(() => boot.initialState.fileScope);
  const [preferredBranchId, setPreferredBranchId] = useState<string>(() => boot.initialState.branchId);
  const [sessionStatuses, setSessionStatuses] = useState<Record<string, SessionStatus>>({});
  const [toast, setToast] = useState<{ kind: 'info' | 'error'; text: string } | undefined>(undefined);
  const [newBranchModal, setNewBranchModal] = useState<{ title: string; summary: string; viewMode: 'solo' | 'all' } | undefined>(undefined);
  const [rewriteModal, setRewriteModal] = useState<{
    sessionId: string;
    branchId: string;
    messageId: string;
    originalText: string;
    prevSeq?: number;
    turn?: number;
    draftText: string;
    newTitle: string;
  } | undefined>(undefined);
  const [snapshotModal, setSnapshotModal] = useState<{ branchId: string; turn: number } | undefined>(undefined);
  const [newDocModal, setNewDocModal] = useState<{ path: string; content: string } | undefined>(undefined);
  const [deleteBranchModal, setDeleteBranchModal] = useState<{ branchId: string; title: string } | undefined>(undefined);
  const [refPreviewModal, setRefPreviewModal] = useState<{ ref: string } | undefined>(undefined);
  const [modalSubmitting, setModalSubmitting] = useState(false);
  const [jumpBackStack, setJumpBackStack] = useState<Array<{ branchId: string; title: string }>>([]);
  const [retryKey, setRetryKey] = useState(0);

  const viewStatesRef = useRef<Map<string, WorkspaceViewState>>(boot.viewStates);
  const activeWsRef = useRef<string>(boot.workspaceId);
  const lastSavedWsIdRef = useRef<string | undefined>(boot.lastWorkspaceId);
  const latestViewRef = useRef<WorkspaceViewState>(boot.initialState);
  const pendingReturnSessionRef = useRef<string | undefined>(undefined);
  const insertTextRef = useRef<((text: string) => boolean) | undefined>(undefined);
  const insertRefChipRef = useRef<((item: ComposerReferenceInsert) => boolean) | undefined>(undefined);
  const splitWrapRef = useRef<HTMLDivElement>(null);
  const leftTabbarRef = useRef<HTMLDivElement>(null);
  const rightTabbarRef = useRef<HTMLDivElement>(null);
  const openNonceRef = useRef(0);
  const splitCleanupRef = useRef<(() => void) | undefined>(undefined);

  const notifyInfo = useCallback((text: string) => setToast({ kind: 'info', text }), []);
  const notifyError = useCallback((text: string) => setToast({ kind: 'error', text }), []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(undefined), 4500);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const currentWorkspace = useMemo(
    () => workspaces.find((w) => w.workspaceId === workspaceId) ?? workspaces[0],
    [workspaces, workspaceId],
  );

  // Pick a stable live sessionId per workspace so forking/creating sessions never resets useProject or flashes empty
  const stableBootstrapRef = useRef<Record<string, string>>({});
  const bootstrapSessionId = useMemo(() => {
    if (!workspaceId) return undefined;
    const liveIds = currentWorkspace?.sessionIds ?? [];
    const cached = stableBootstrapRef.current[workspaceId];
    if (cached && (liveIds.includes(cached) || localBootstrapSessions[workspaceId] === cached)) {
      return cached;
    }
    const picked = liveIds[0] ?? localBootstrapSessions[workspaceId];
    if (picked) stableBootstrapRef.current[workspaceId] = picked;
    return picked;
  }, [workspaceId, currentWorkspace?.sessionIds, localBootstrapSessions]);

  const store = useProject(host?.projectApi, bootstrapSessionId, notifyError, preferredBranchId, host?.files?.watchChanges);
  const { project, diskStatuses, location, branchId, setBranchId, branch, busy, saveError, saveErrorText, isSessionLoaded } = store;

  // Close open modals on Escape key
  useEffect(() => {
    const anyModal = Boolean(rewriteModal || snapshotModal || newDocModal || newBranchModal || deleteBranchModal || refPreviewModal);
    if (!anyModal) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (deleteBranchModal) setDeleteBranchModal(undefined);
      else if (refPreviewModal) setRefPreviewModal(undefined);
      else if (snapshotModal) setSnapshotModal(undefined);
      else if (rewriteModal) setRewriteModal(undefined);
      else if (newDocModal) setNewDocModal(undefined);
      else if (newBranchModal) setNewBranchModal(undefined);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [rewriteModal, snapshotModal, newDocModal, newBranchModal, deleteBranchModal, refPreviewModal]);

  // Clean up split-divider window listeners if App unmounts mid-drag
  useEffect(() => () => splitCleanupRef.current?.(), []);

  // Auto-scroll newly activated tab into view in each pane's tab bar
  useEffect(() => {
    const el = leftTabbarRef.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
    el?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [leftActiveId, leftTabs.length]);

  useEffect(() => {
    const el = rightTabbarRef.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
    el?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [rightActiveId, rightTabs.length]);

  // Keep latest view snapshot ref up-to-date for synchronous workspace switching
  const effectiveSavedBranchId = !bootstrapSessionId || isSessionLoaded ? branchId : preferredBranchId;
  latestViewRef.current = {
    leftTabs,
    leftActiveId,
    rightTabs,
    rightActiveId,
    focusedPane,
    splitRatio,
    branchId: effectiveSavedBranchId,
    selectedRootIds,
    hideArchived,
    compareIds,
    fileExpanded,
    fileScope,
  };

  const persistAllViewStates = useCallback((lastId?: string) => {
    savePersistedWorkspaceStates({
      version: 1,
      lastWorkspaceId: lastId ?? (activeWsRef.current || lastSavedWsIdRef.current),
      byWorkspace: Object.fromEntries(viewStatesRef.current.entries()),
    });
  }, []);

  const switchWorkspace = useCallback(
    (nextWsId: string, options?: { savePrevious?: boolean }) => {
      const prevWsId = activeWsRef.current;
      if (prevWsId === nextWsId) return;
      if (options?.savePrevious !== false && prevWsId) {
        viewStatesRef.current.set(prevWsId, latestViewRef.current);
      }
      activeWsRef.current = nextWsId;
      if (nextWsId) lastSavedWsIdRef.current = nextWsId;

      const nextState = (nextWsId ? viewStatesRef.current.get(nextWsId) : undefined) ?? defaultWorkspaceViewState();
      setWorkspaceId(nextWsId);
      setLeftTabs(nextState.leftTabs);
      setLeftActiveId(nextState.leftActiveId);
      setRightTabs(nextState.rightTabs);
      setRightActiveId(nextState.rightActiveId);
      setFocusedPane(nextState.focusedPane);
      setSplitRatio(nextState.splitRatio);
      setSelectedRootIds(nextState.selectedRootIds);
      setHideArchived(nextState.hideArchived);
      setCompareIds(nextState.compareIds);
      setFileExpanded(nextState.fileExpanded);
      setFileScope(nextState.fileScope);
      setPreferredBranchId(nextState.branchId);
      setNewBranchModal(undefined);
      setRewriteModal(undefined);
      setSnapshotModal(undefined);
      setNewDocModal(undefined);
      setDeleteBranchModal(undefined);
      setRefPreviewModal(undefined);
      setJumpBackStack([]);
      persistAllViewStates(nextWsId || lastSavedWsIdRef.current);
    },
    [persistAllViewStates],
  );

  useEffect(() => {
    if (!host?.workspaces) return;
    const sync = () => {
      const items = host.workspaces!.getSnapshot().items;
      setWorkspaces(items);
      const cur = activeWsRef.current;
      if (cur && items.some((w) => w.workspaceId === cur)) return;
      const savedLast = lastSavedWsIdRef.current;
      const nextWsId =
        savedLast && items.some((w) => w.workspaceId === savedLast)
          ? savedLast
          : items[0]?.workspaceId ?? '';
      if (nextWsId !== cur) {
        switchWorkspace(nextWsId, { savePrevious: Boolean(cur && items.some((w) => w.workspaceId === cur)) });
      }
    };
    sync();
    return host.workspaces.subscribe(sync);
  }, [host?.workspaces, switchWorkspace]);

  // Persist current workspace view state whenever it changes
  useEffect(() => {
    if (!workspaceId || activeWsRef.current !== workspaceId) return;
    const snapshot: WorkspaceViewState = {
      leftTabs,
      leftActiveId,
      rightTabs,
      rightActiveId,
      focusedPane,
      splitRatio,
      branchId: effectiveSavedBranchId,
      selectedRootIds,
      hideArchived,
      compareIds,
      fileExpanded,
      fileScope,
    };
    viewStatesRef.current.set(workspaceId, snapshot);
    persistAllViewStates(workspaceId);
  }, [
    workspaceId,
    leftTabs,
    leftActiveId,
    rightTabs,
    rightActiveId,
    focusedPane,
    splitRatio,
    effectiveSavedBranchId,
    selectedRootIds,
    hideArchived,
    compareIds,
    fileExpanded,
    fileScope,
    persistAllViewStates,
  ]);

  // Keep preferredBranchId aligned once the workspace's project has loaded
  useEffect(() => {
    if (isSessionLoaded && branchId && branchId !== preferredBranchId) {
      setPreferredBranchId(branchId);
    }
  }, [isSessionLoaded, branchId, preferredBranchId]);

  // Prune tabs/filters pointing to deleted docs or branches once the active workspace's project has finished loading
  useEffect(() => {
    if (!isSessionLoaded) return;
    const pruned = pruneViewStateForProject(latestViewRef.current, project);
    const sameTabs = (a: readonly CenterTab[], b: readonly CenterTab[]) =>
      a.length === b.length && a.every((t, i) => t.id === b[i]?.id);
    const sameList = (a: readonly string[] | null, b: readonly string[] | null) =>
      a === b || (a !== null && b !== null && a.length === b.length && a.every((v, i) => v === b[i]));

    if (!sameTabs(leftTabs, pruned.leftTabs)) setLeftTabs(pruned.leftTabs);
    if (leftActiveId !== pruned.leftActiveId) setLeftActiveId(pruned.leftActiveId);
    if (!sameTabs(rightTabs, pruned.rightTabs)) setRightTabs(pruned.rightTabs);
    if (rightActiveId !== pruned.rightActiveId) setRightActiveId(pruned.rightActiveId);
    if (focusedPane !== pruned.focusedPane) setFocusedPane(pruned.focusedPane);
    if (!sameList(compareIds, pruned.compareIds)) setCompareIds(pruned.compareIds);
    if (!sameList(selectedRootIds, pruned.selectedRootIds)) setSelectedRootIds(pruned.selectedRootIds);
  }, [isSessionLoaded, project, leftTabs, leftActiveId, rightTabs, rightActiveId, focusedPane, compareIds, selectedRootIds]);

  // Handle explicit return from DSH native session header ("在 TraceSpace 中打开")
  useEffect(() => {
    if (!host?.returns) return;
    const handle = () => {
      const targetSession = host.returns?.getSessionId();
      if (!targetSession) return;
      const targetWs = workspaces.find((w) => w.sessionIds.includes(targetSession));
      if (targetWs && targetWs.workspaceId !== activeWsRef.current) {
        pendingReturnSessionRef.current = targetSession;
        switchWorkspace(targetWs.workspaceId);
        return;
      }
      const found = project.branches.find((b) => b.sessionId === targetSession);
      if (found) setBranchId(found.id);
    };
    handle();
    return host.returns.subscribe(handle);
  }, [host?.returns, workspaces, project.branches, setBranchId, switchWorkspace]);

  useEffect(() => {
    const pendingSession = pendingReturnSessionRef.current;
    if (!pendingSession || !isSessionLoaded) return;
    const found = project.branches.find((b) => b.sessionId === pendingSession);
    pendingReturnSessionRef.current = undefined;
    if (found) setBranchId(found.id);
  }, [isSessionLoaded, project.branches, setBranchId]);

  const activeSessionId = branch?.sessionId ?? bootstrapSessionId;
  const fileListSessionId = useMemo(() => {
    if (branch && currentWorkspace?.sessionIds.includes(branch.sessionId)) return branch.sessionId;
    return bootstrapSessionId;
  }, [branch, currentWorkspace, bootstrapSessionId]);

  // Publish live state into runtimeBus so native chat slots and @ inputTriggers stay in sync
  useEffect(() => {
    runtimeBus.publish({
      project,
      diskStatuses,
      activeBranchId: branchId,
      activeSessionId,
      isTraceSpaceActive: true,
    });
  }, [project, diskStatuses, branchId, activeSessionId]);

  useEffect(() => () => runtimeBus.publish({ isTraceSpaceActive: false }), []);

  const observeSession = useCallback((sid: string, st: SessionStatus) => {
    setSessionStatuses((prev) => (prev[sid] === st ? prev : { ...prev, [sid]: st }));
  }, []);

  const registerInsertAction = useCallback((fn: ((text: string) => boolean) | undefined) => {
    insertTextRef.current = fn;
  }, []);

  const registerInsertReferenceAction = useCallback((fn: ((item: ComposerReferenceInsert) => boolean) | undefined) => {
    insertRefChipRef.current = fn;
  }, []);

  const isSplit = rightTabs.length > 0;

  function openOrFocusTab(tab: CenterTab, preferredPane?: PaneId) {
    if (leftTabs.some((t) => t.id === tab.id)) {
      setLeftTabs((prev) => prev.map((t) => (t.id === tab.id ? tab : t)));
      setLeftActiveId(tab.id);
      setFocusedPane('left');
      return;
    }
    if (rightTabs.some((t) => t.id === tab.id)) {
      setRightTabs((prev) => prev.map((t) => (t.id === tab.id ? tab : t)));
      setRightActiveId(tab.id);
      setFocusedPane('right');
      return;
    }
    const targetPane: PaneId = preferredPane ?? (isSplit ? focusedPane : 'left');
    if (targetPane === 'right') {
      setRightTabs((prev) => [...prev, tab]);
      setRightActiveId(tab.id);
      setFocusedPane('right');
    } else {
      setLeftTabs((prev) => [...prev, tab]);
      setLeftActiveId(tab.id);
      setFocusedPane('left');
    }
  }

  function focusCanvasTab() {
    setLeftActiveId('canvas');
    setFocusedPane('left');
  }

  function closeTab(pane: PaneId, id: string) {
    if (id === 'canvas') return;
    if (pane === 'left') {
      const next = leftTabs.filter((t) => t.id !== id);
      setLeftTabs(next);
      if (leftActiveId === id) setLeftActiveId(next.at(-1)?.id ?? 'canvas');
    } else {
      const next = rightTabs.filter((t) => t.id !== id);
      setRightTabs(next);
      if (next.length === 0) {
        setRightActiveId('');
        setFocusedPane('left');
      } else if (rightActiveId === id) {
        setRightActiveId(next.at(-1)?.id ?? '');
      }
    }
  }

  function closeTabEverywhere(id: string) {
    if (id === 'canvas') return;
    if (leftTabs.some((t) => t.id === id)) closeTab('left', id);
    if (rightTabs.some((t) => t.id === id)) closeTab('right', id);
  }

  function moveOrReorderTab(
    sourceId: string,
    fromPane: PaneId,
    toPane: PaneId,
    targetId?: string,
    side: 'before' | 'after' = 'after',
  ) {
    if (sourceId === 'canvas') return;
    if (fromPane === toPane) {
      if (!targetId || sourceId === targetId) return;
      const setter = fromPane === 'left' ? setLeftTabs : setRightTabs;
      const minIdx = fromPane === 'left' ? 1 : 0;
      setter((prev) => {
        const fromIdx = prev.findIndex((t) => t.id === sourceId);
        const targetIdx = prev.findIndex((t) => t.id === targetId);
        if (fromIdx < minIdx || targetIdx < 0) return prev;
        const next = [...prev];
        const [moved] = next.splice(fromIdx, 1);
        const adjustedTarget = fromIdx < targetIdx ? targetIdx - 1 : targetIdx;
        const rawInsert = side === 'after' ? adjustedTarget + 1 : adjustedTarget;
        const insertAt = Math.max(minIdx, Math.min(next.length, rawInsert));
        next.splice(insertAt, 0, moved);
        return next;
      });
      return;
    }

    // Cross-pane drag transfer
    const sourceList = fromPane === 'left' ? leftTabs : rightTabs;
    const moved = sourceList.find((t) => t.id === sourceId);
    if (!moved) return;

    const nextSource = sourceList.filter((t) => t.id !== sourceId);
    const destList = toPane === 'left' ? leftTabs : rightTabs;
    const minIdx = toPane === 'left' ? 1 : 0;
    const nextDest = [...destList.filter((t) => t.id !== sourceId)];
    const targetIdx = targetId ? nextDest.findIndex((t) => t.id === targetId) : -1;
    const insertAt =
      targetIdx < 0
        ? nextDest.length
        : Math.max(minIdx, Math.min(nextDest.length, side === 'after' ? targetIdx + 1 : targetIdx));
    nextDest.splice(insertAt, 0, moved);

    if (fromPane === 'left') {
      setLeftTabs(nextSource);
      if (leftActiveId === sourceId) setLeftActiveId(nextSource.at(-1)?.id ?? 'canvas');
      setRightTabs(nextDest);
      setRightActiveId(moved.id);
      setFocusedPane('right');
    } else {
      setRightTabs(nextSource);
      if (nextSource.length === 0) setRightActiveId('');
      else if (rightActiveId === sourceId) setRightActiveId(nextSource.at(-1)?.id ?? '');
      setLeftTabs(nextDest);
      setLeftActiveId(moved.id);
      setFocusedPane('left');
    }
  }

  function handleSplitFromLeft() {
    const active = leftTabs.find((t) => t.id === leftActiveId);
    if (active && active.id !== 'canvas') {
      moveOrReorderTab(active.id, 'left', 'right');
      return;
    }
    const candidate = [...leftTabs].reverse().find((t) => t.id !== 'canvas');
    if (candidate) {
      moveOrReorderTab(candidate.id, 'left', 'right');
      return;
    }
    if (branch) {
      openInnerTab(branch.id, 'right');
      return;
    }
    notifyInfo('请先打开一个文档或分支详情后再开启分屏。');
  }

  function handleMergeSplit() {
    if (rightTabs.length === 0) return;
    const activeRight = rightTabs.find((t) => t.id === rightActiveId) ?? rightTabs.at(-1);
    setLeftTabs((prev) => {
      const ids = new Set(prev.map((t) => t.id));
      return [...prev, ...rightTabs.filter((t) => !ids.has(t.id))];
    });
    if (activeRight) setLeftActiveId(activeRight.id);
    setRightTabs([]);
    setRightActiveId('');
    setFocusedPane('left');
  }

  function selectTab(pane: PaneId, tab: CenterTab) {
    setFocusedPane(pane);
    if (pane === 'left') setLeftActiveId(tab.id);
    else setRightActiveId(tab.id);
    if (tab.kind === 'inner') setBranchId(tab.branchId);
  }

  function openInnerTab(targetBranchId: string, preferredPane?: PaneId) {
    const target = project.branches.find((b) => b.id === targetBranchId);
    if (!target) return;
    setBranchId(target.id);
    openOrFocusTab(
      {
        id: `inner:${target.id}`,
        kind: 'inner',
        branchId: target.id,
        title: target.title,
      },
      preferredPane,
    );
  }

  function replaceTabInPane(pane: PaneId, oldId: string, newTab: CenterTab) {
    if (pane === 'left') {
      setLeftTabs((prev) => {
        const withoutDup = prev.filter((t) => t.id !== newTab.id || t.id === oldId);
        const idx = withoutDup.findIndex((t) => t.id === oldId);
        if (idx < 0) return [...withoutDup, newTab];
        const next = [...withoutDup];
        next[idx] = newTab;
        return next;
      });
      setLeftActiveId(newTab.id);
      setFocusedPane('left');
    } else {
      setRightTabs((prev) => {
        const withoutDup = prev.filter((t) => t.id !== newTab.id || t.id === oldId);
        const idx = withoutDup.findIndex((t) => t.id === oldId);
        if (idx < 0) return [...withoutDup, newTab];
        const next = [...withoutDup];
        next[idx] = newTab;
        return next;
      });
      setRightActiveId(newTab.id);
      setFocusedPane('right');
    }
  }

  function clearDocTabPinnedVersion(docId: string) {
    const id = `doc:${docId}`;
    const patch = (tabs: readonly CenterTab[]) =>
      tabs.map((t) => (t.id === id && t.kind === 'doc' ? { ...t, toVer: undefined, fromVer: undefined } : t));
    setLeftTabs(patch);
    setRightTabs(patch);
  }

  function openDocTab(
    docId: string,
    initialMode: 'read' | 'edit' | 'diff' = 'read',
    fromVer?: number,
    toVer?: number,
    docOverride?: DocumentRecord,
    preferredPane?: PaneId,
  ) {
    const doc = docOverride ?? project.documents.find((d) => d.id === docId);
    if (!doc) return;
    const openNonce = ++openNonceRef.current;
    openOrFocusTab(
      {
        id: `doc:${doc.id}`,
        kind: 'doc',
        docId: doc.id,
        title: doc.title,
        initialMode,
        fromVer,
        toVer,
        openNonce,
      },
      preferredPane,
    );
  }

  function openNewMainBranchModal() {
    const rootCount = project.branches.filter((b) => !b.parentId).length;
    setNewBranchModal({
      title: `新主题主线 ${rootCount + 1}`,
      summary: '',
      viewMode: rootCount > 0 ? 'solo' : 'all',
    });
  }

  async function handleAddWorkspace() {
    if (!host?.addWorkspace || addingWorkspace) return;
    setAddingWorkspace(true);
    try {
      const created = await host.addWorkspace();
      if (!created) return;
      setWorkspaces((prev) =>
        prev.some((w) => w.workspaceId === created.workspaceId) ? prev : [...prev, created],
      );
      switchWorkspace(created.workspaceId);
      notifyInfo(`已切换到工作区「${created.title || created.path}」`);
    } catch (cause) {
      notifyError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setAddingWorkspace(false);
    }
  }

  async function submitNewMainBranch() {
    if (!newBranchModal || modalSubmitting) return;
    setModalSubmitting(true);
    try {
      let sid: string;
      const title = newBranchModal.title.trim() || `探索主线 ${project.branches.length + 1}`;
      const summary = newBranchModal.summary.trim() || '新建独立探索主线';
      const viewMode = newBranchModal.viewMode;
      if (host?.sessions) {
        if (!currentWorkspace) throw new Error('请先在 TraceSpace 或 DSH 中打开一个工作区。');
        sid = await host.sessions.create({ workspaceId: currentWorkspace.workspaceId, cwd: currentWorkspace.path });
        await host.renameSession?.(sid, `[TraceSpace] ${title}`).catch(() => {});
      } else {
        sid = `preview-session-${Date.now()}`;
      }
      const nextProject = await store.execute(
        {
          type: 'branch.create',
          sessionId: sid,
          title,
          summary,
        },
        host?.sessions ? sid : undefined,
      );
      if (host?.sessions && currentWorkspace && !stableBootstrapRef.current[currentWorkspace.workspaceId]) {
        stableBootstrapRef.current[currentWorkspace.workspaceId] = sid;
        setLocalBootstrapSessions((prev) => ({ ...prev, [currentWorkspace.workspaceId]: sid }));
      }
      const created = nextProject.branches.at(-1);
      setNewBranchModal(undefined);
      if (created) {
        setBranchId(created.id);
        if (viewMode === 'solo') {
          setSelectedRootIds([created.id]);
        } else if (selectedRootIds !== null) {
          setSelectedRootIds([...selectedRootIds, created.id]);
        }
      }
      focusCanvasTab();
      notifyInfo(viewMode === 'solo' ? `已创建新主线「${title}」并切换至独立主题视图` : `已创建新主线「${title}」`);
    } catch (cause) {
      notifyError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setModalSubmitting(false);
    }
  }

  const handleForkFromTurn = useCallback(
    async (sourceSessionId: string, turn: number, seq?: number, customTitle?: string) => {
      const sourceBranch = project.branches.find((b) => b.sessionId === sourceSessionId) ?? branch;
      if (!sourceBranch) {
        notifyError('未找到源分支，请先创建或选择分支。');
        return;
      }
      try {
        const title = customTitle?.trim() || `${sourceBranch.title} · 分支 #${turn}`;
        let childSessionId: string;
        if (host?.sessions?.fork) {
          childSessionId = await host.sessions.fork({
            sessionId: sourceBranch.sessionId,
            ...(seq !== undefined ? { atSeq: seq } : {}),
          });
          await host.renameSession?.(childSessionId, `[TraceSpace] ${title}`).catch(() => {});
        } else if (host?.sessions) {
          if (!currentWorkspace) throw new Error('未找到当前工作区。');
          childSessionId = await host.sessions.create({ workspaceId: currentWorkspace.workspaceId, cwd: currentWorkspace.path });
        } else {
          childSessionId = `preview-fork-${Date.now()}`;
        }
        const snap = sourceBranch.turnSnapshots.find((s) => s.turn === turn);
        const docLocks = snap?.docLocks ?? sourceBranch.docLocks;
        const nextProject = await store.execute({
          type: 'branch.create',
          sessionId: childSessionId,
          title,
          summary: `从「${sourceBranch.title}」第 ${turn} 轮分叉继续探索`,
          parentId: sourceBranch.id,
          forkTurn: turn,
          forkAtSeq: seq,
          forkKind: 'branch',
          docLocks,
        });
        const created = nextProject.branches.at(-1);
        if (created) setBranchId(created.id);
        notifyInfo(`已从第 ${turn} 轮分叉出「${title}」`);
        return created?.id;
      } catch (cause) {
        notifyError(cause instanceof Error ? cause.message : String(cause));
        return undefined;
      }
    },
    [project.branches, branch, host, currentWorkspace, store, setBranchId, notifyInfo, notifyError],
  );

  async function confirmRewriteAndFork() {
    if (!rewriteModal || modalSubmitting) return;
    const sourceBranch = project.branches.find((b) => b.id === rewriteModal.branchId);
    if (!sourceBranch) return;
    const nextPrompt = rewriteModal.draftText.trim();
    if (!nextPrompt) {
      notifyError('请输入改写后的新提问内容。');
      return;
    }
    setModalSubmitting(true);
    try {
      const turnNum = typeof rewriteModal.turn === 'number' && Number.isFinite(rewriteModal.turn) ? rewriteModal.turn : undefined;
      if (turnNum === undefined || turnNum < 1) {
        notifyError('未能定位该轮次位置，请先刷新或滚动加载对话后重试。');
        return;
      }
      const priorSnap = turnNum > 1
        ? sourceBranch.turnSnapshots.find((s) => s.turn === turnNum - 1)
        : undefined;
      const effectivePrevSeq = rewriteModal.prevSeq ?? priorSnap?.seq;
      const title = rewriteModal.newTitle.trim() || `${sourceBranch.title} · 改写分支`;
      let childSessionId: string;
      const isFirstTurn = turnNum <= 1;
      if (!isFirstTurn && effectivePrevSeq === undefined && host?.sessions?.fork) {
        notifyError(`未能定位第 ${turnNum} 轮之前的分叉点，请先滚动加载前序对话后重试。`);
        return;
      }
      if (!isFirstTurn && effectivePrevSeq !== undefined && host?.sessions?.fork) {
        childSessionId = await host.sessions.fork({
          sessionId: sourceBranch.sessionId,
          atSeq: effectivePrevSeq,
        });
        await host.renameSession?.(childSessionId, `[TraceSpace] ${title}`).catch(() => {});
      } else if (host?.sessions) {
        if (!currentWorkspace) throw new Error('未找到当前工作区。');
        childSessionId = await host.sessions.create({ workspaceId: currentWorkspace.workspaceId, cwd: currentWorkspace.path });
        await host.renameSession?.(childSessionId, `[TraceSpace] ${title}`).catch(() => {});
      } else {
        childSessionId = `preview-rewrite-${Date.now()}`;
      }

      // Rewriting Turn 1 must NOT inherit later turns' docLocks; use parent fork snapshot if forked, else empty.
      let docLocks: Record<string, number>;
      if (turnNum <= 1) {
        const parentOfSource = sourceBranch.parentId
          ? project.branches.find((b) => b.id === sourceBranch.parentId)
          : undefined;
        const parentForkSnap =
          parentOfSource && sourceBranch.forkTurn !== undefined
            ? parentOfSource.turnSnapshots.find((s) => s.turn === sourceBranch.forkTurn)
            : undefined;
        docLocks = parentForkSnap ? { ...parentForkSnap.docLocks } : {};
      } else {
        docLocks = priorSnap ? { ...priorSnap.docLocks } : { ...sourceBranch.docLocks };
      }

      const nextProject = await store.execute({
        type: 'branch.create',
        sessionId: childSessionId,
        title,
        summary: `改写第 ${turnNum} 轮提问开启新分支`,
        parentId: sourceBranch.id,
        forkTurn: turnNum,
        forkAtSeq: effectivePrevSeq,
        forkKind: 'rewrite',
        docLocks,
      });
      const created = nextProject.branches.at(-1);
      setRewriteModal(undefined);
      if (created) setBranchId(created.id);

      if (host?.sendPrompt) {
        await host.sendPrompt(childSessionId, nextPrompt);
        notifyInfo(`已开启改写分支「${title}」并自动发送新提问`);
      } else {
        notifyInfo(`已创建改写分支「${title}」（网页预览模式下未发送真实模型请求）`);
      }
    } catch (cause) {
      notifyError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setModalSubmitting(false);
    }
  }

  function insertMentionIntoComposer(item: ComposerReferenceInsert) {
    const ok =
      insertRefChipRef.current?.(item) ??
      insertTextRef.current?.(`${item.clipboardText} `);
    if (ok) {
      notifyInfo(`已将引用胶囊插入右侧输入框：${item.label}`);
    } else if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(item.clipboardText).catch(() => {});
      notifyInfo(`已复制引用（可直接粘贴到输入框）：${item.label}`);
    }
  }

  function handleDetachDoc(doc: DocumentRecord) {
    if (!branch) return;
    void store
      .execute({ type: 'branch.detachDoc', branchId: branch.id, docId: doc.id })
      .then(() => notifyInfo(`已从「${branch.title}」移出 ${doc.title}（硬盘文件与历史快照已保留）`))
      .catch((err) => notifyError(err instanceof Error ? err.message : String(err)));
  }

  function handleCiteDoc(doc: DocumentRecord, versionNumber: number) {
    const display = `${doc.title}@v${versionNumber}`;
    const ref = encodeTraceSpaceRef({ kind: 'doc', docId: doc.id, path: doc.path, versionNumber, label: display });
    insertMentionIntoComposer({
      ref,
      label: display,
      appearance: 'file',
      clipboardText: formatTraceSpaceMention(display, ref),
    });
  }

  function handleCiteStar(sourceBranch: Branch, star: StarredTurn) {
    const display = `${sourceBranch.title}#${star.turn}★ ${star.starTitle}`;
    const ref = encodeTraceSpaceRef({
      kind: 'star',
      branchId: sourceBranch.id,
      turn: star.turn,
      starTitle: star.starTitle,
      label: display,
    });
    insertMentionIntoComposer({
      ref,
      label: display,
      appearance: 'session',
      clipboardText: formatTraceSpaceMention(display, ref),
    });
  }

  const jumpToBranchTurn = useCallback(
    (targetBranchId: string, turn: number, seq?: number) => {
      const target = project.branches.find((b) => b.id === targetBranchId);
      if (!target) return;
      if (branch && branch.id !== target.id) {
        setJumpBackStack((prev) => {
          const filtered = prev.filter((item) => item.branchId !== target.id);
          if (filtered.at(-1)?.branchId === branch.id) return filtered;
          return [...filtered.slice(-9), { branchId: branch.id, title: branch.title }];
        });
      }
      setBranchId(target.id);
      window.setTimeout(() => {
        host?.scrollToTurn?.(target.sessionId, turn, seq);
      }, 120);
    },
    [project.branches, branch, setBranchId, host],
  );

  function handleJumpBack() {
    for (let i = jumpBackStack.length - 1; i >= 0; i--) {
      const entry = jumpBackStack[i];
      if (entry.branchId !== branchId && project.branches.some((b) => b.id === entry.branchId)) {
        setBranchId(entry.branchId);
        setJumpBackStack(jumpBackStack.slice(0, i));
        return;
      }
    }
    setJumpBackStack([]);
  }

  // Register cross-slot action handlers
  useEffect(() => {
    runtimeBus.setHandlers({
      forkFromTurn: (sid, turn, seq) => {
        void handleForkFromTurn(sid, turn, seq);
      },
      requestRewriteAndFork: (sid, messageId, originalText, prevSeq, turn) => {
        const br = project.branches.find((b) => b.sessionId === sid);
        if (!br) return;
        setRewriteModal({
          sessionId: sid,
          branchId: br.id,
          messageId,
          originalText,
          prevSeq,
          turn,
          draftText: originalText,
          newTitle: `${br.title} · 改写 #${turn ?? 1}`,
        });
      },
      toggleStar: (sid, turn, seq, messageId, question, answer) => {
        const br = project.branches.find((b) => b.sessionId === sid);
        if (!br) return;
        void store
          .execute({ type: 'branch.toggleStar', branchId: br.id, turn, seq, messageId, question, answer })
          .catch((err) => notifyError(err instanceof Error ? err.message : String(err)));
      },
      citeTurn: (sid, turn) => {
        const br = project.branches.find((b) => b.sessionId === sid);
        if (!br) return;
        const existingStar = br.starredTurns.find((s) => s.turn === turn);
        if (existingStar) {
          handleCiteStar(br, existingStar);
          return;
        }
        const label = `${br.title}#${turn}`;
        const ref = encodeTraceSpaceRef({ kind: 'turn', branchId: br.id, turn, label });
        insertMentionIntoComposer({
          ref,
          label,
          appearance: 'session',
          clipboardText: formatTraceSpaceMention(label, ref),
        });
      },
      openTurnSnapshot: (sid, turn) => {
        const br = project.branches.find((b) => b.sessionId === sid);
        if (br) setSnapshotModal({ branchId: br.id, turn });
      },
      acceptForkProposal: (sid, proposal: ForkProposal) => {
        void handleForkFromTurn(sid, proposal.turn, proposal.seq, proposal.suggestedTitle).then((createdId) => {
          const br = project.branches.find((b) => b.sessionId === sid);
          if (br && createdId) {
            void store
              .execute({ type: 'branch.resolveForkProposal', branchId: br.id, proposalId: proposal.id, acceptedBranchId: createdId })
              .catch((err) => notifyError(err instanceof Error ? err.message : String(err)));
          }
        });
      },
      dismissForkProposal: (sid, proposalId) => {
        const br = project.branches.find((b) => b.sessionId === sid);
        if (!br) return;
        void store
          .execute({ type: 'branch.resolveForkProposal', branchId: br.id, proposalId, dismissed: true })
          .catch((err) => notifyError(err instanceof Error ? err.message : String(err)));
      },
      openDocReference: (docId, versionNumber) => {
        openDocTab(docId, 'read', undefined, versionNumber);
      },
      previewReference: (ref) => {
        setRefPreviewModal({ ref });
      },
      jumpToBranchTurn,
      scrollSessionToTurn: (sid, turn, seq) => {
        host?.scrollToTurn?.(sid, turn, seq);
      },
    });
    return () => runtimeBus.clearHandlers();
  }, [project, branch, handleForkFromTurn, store, jumpToBranchTurn, host, notifyError]);

  function handleToggleCompare(id: string) {
    setCompareIds((prev) => {
      if (prev.includes(id)) return prev.filter((item) => item !== id);
      if (prev.length >= 2) return [prev[1], id];
      return [...prev, id];
    });
  }

  function handleOpenCompare() {
    if (compareIds.length !== 2) return;
    const bA = project.branches.find((b) => b.id === compareIds[0]);
    const bB = project.branches.find((b) => b.id === compareIds[1]);
    if (!bA || !bB) return;
    const sortedIds = [bA.id, bB.id].sort();
    openOrFocusTab({
      id: `compare:${sortedIds[0]}:${sortedIds[1]}`,
      kind: 'compare',
      branchAId: bA.id,
      branchBId: bB.id,
      title: `对比：${bA.title.slice(0, 8)} vs ${bB.title.slice(0, 8)}`,
    });
  }

  function ensureBranchRootVisible(targetBranchId: string) {
    if (!selectedRootIds) return;
    const byId = new Map(project.branches.map((b) => [b.id, b]));
    let cur = byId.get(targetBranchId);
    const seen = new Set<string>();
    while (cur?.parentId && !seen.has(cur.id)) {
      seen.add(cur.id);
      const p = byId.get(cur.parentId);
      if (!p) break;
      cur = p;
    }
    const rootId = cur?.id;
    if (rootId && !selectedRootIds.includes(rootId)) {
      setSelectedRootIds([...selectedRootIds, rootId]);
    }
  }

  function handleJumpSearch(target: SearchJumpTarget) {
    if (target.kind === 'doc' && target.docId) {
      openDocTab(target.docId, 'read', undefined, target.versionNumber);
      return;
    }
    if (target.branchId) {
      ensureBranchRootVisible(target.branchId);
      setBranchId(target.branchId);
      if (target.kind === 'branch') {
        openInnerTab(target.branchId);
      } else if (target.turn) {
        jumpToBranchTurn(target.branchId, target.turn, target.seq);
      }
    }
  }

  function handleJumpToCrossRef(ref: CrossRef) {
    if (ref.kind === 'doc-version' && ref.docId) {
      openDocTab(ref.docId, 'read', undefined, ref.versionNumber);
      return;
    }
    ensureBranchRootVisible(ref.targetBranchId);
    jumpToBranchTurn(ref.targetBranchId, ref.turn ?? 1);
  }

  async function confirmDeleteBranch() {
    if (!deleteBranchModal || modalSubmitting) return;
    const id = deleteBranchModal.branchId;
    setModalSubmitting(true);
    try {
      await store.execute({ type: 'branch.delete', branchId: id });
      setCompareIds((prev) => prev.filter((item) => item !== id));
      setJumpBackStack((prev) => prev.filter((item) => item.branchId !== id));
      closeTabEverywhere(`inner:${id}`);
      setDeleteBranchModal(undefined);
      notifyInfo('已删除分支记录（磁盘文件不受影响）');
    } catch (cause) {
      notifyError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setModalSubmitting(false);
    }
  }

  async function handleStarToDoc(star: StarredTurn, sourceBranch?: Branch) {
    const owner = sourceBranch ?? branch;
    if (!owner) return;
    const slug = star.starTitle.replace(/[\\/:*?"<>|\s]+/g, '-').slice(0, 32) || `turn-${star.turn}`;
    setNewDocModal({
      path: `notes/${slug}.md`,
      content: `# ${star.starTitle}\n\n> 来源：TraceSpace 分支「${owner.title}」第 ${star.turn} 轮标星结论\n\n${star.question ? `## 提问\n${star.question}\n\n` : ''}## 结论正文\n${star.answer || star.starTitle}\n`,
    });
  }

  async function submitNewDoc() {
    if (!newDocModal || modalSubmitting) return;
    const cleanPath = newDocModal.path.trim();
    if (!cleanPath) {
      notifyError('请填写工作区相对路径，例如 docs/summary.md');
      return;
    }
    if (host && !bootstrapSessionId) {
      notifyError('当前工作区尚无会话，请先新建首条主线对话后再创建文档。');
      return;
    }
    setModalSubmitting(true);
    try {
      const next = await store.createDoc({
        path: cleanPath,
        content: newDocModal.content,
        branchId: branch?.id,
        note: '在 TraceSpace 中新建并落盘',
      });
      const normalized = normalizeDocPath(cleanPath);
      const created = next.documents.find((d) => d.path === normalized);
      setNewDocModal(undefined);
      notifyInfo(`已落盘创建文档：${normalized}`);
      if (created) openDocTab(created.id, 'read', undefined, undefined, created);
    } catch (cause) {
      notifyError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setModalSubmitting(false);
    }
  }

  const activeSessionStatus = activeSessionId ? sessionStatuses[activeSessionId] : undefined;
  const parentBranch = branch?.parentId ? project.branches.find((b) => b.id === branch.parentId) : undefined;

  const focusedActiveTab =
    focusedPane === 'right' && isSplit
      ? rightTabs.find((t) => t.id === rightActiveId) ?? rightTabs[0]
      : leftTabs.find((t) => t.id === leftActiveId) ?? PINNED_CANVAS_TAB;
  const activeDocPath =
    focusedActiveTab?.kind === 'doc'
      ? project.documents.find((d) => d.id === focusedActiveTab.docId)?.path
      : focusedActiveTab?.kind === 'preview'
        ? focusedActiveTab.path
        : undefined;

  const sidePanel = sideOpen ? (
    <aside className="ts-col-side">
      <FileBrowser
        activeTab={sideTab}
        workspaceKey={workspaceId}
        seat={host?.seat}
        files={host?.files}
        sessionId={fileListSessionId}
        currentPath={activeDocPath}
        project={project}
        diskStatuses={diskStatuses}
        activeBranch={branch}
        location={location}
        expanded={fileExpanded}
        onExpandedChange={setFileExpanded}
        scope={fileScope}
        onScopeChange={setFileScope}
        onOpenDoc={(docId) => openDocTab(docId, 'read')}
        onOpenPreviewFile={(path, text, eof) =>
          openOrFocusTab({ id: `preview:${path}`, kind: 'preview', path, title: path.split('/').at(-1) || path, text, eof })
        }
        onAttachPath={(path) => {
          if (!branch) {
            notifyError('请先创建或选择一条对话分支。');
            return;
          }
          void store
            .importPaths(branch.id, [path])
            .then(() => notifyInfo(`已挂载 ${path} 到「${branch.title}」`))
            .catch((err) => notifyError(err instanceof Error ? err.message : String(err)));
        }}
        onDetachDoc={handleDetachDoc}
        onCiteDoc={handleCiteDoc}
        onCreateDoc={() => {
          if (host && !bootstrapSessionId) {
            notifyError('当前工作区尚无会话，请先新建首条主线对话后再创建文档。');
            return;
          }
          setNewDocModal({ path: 'docs/new-note.md', content: '# 新文档\n\n' });
        }}
        onCreateMainBranch={openNewMainBranchModal}
        onJumpSearch={handleJumpSearch}
        onOpenHostSettings={host?.openHostSettings}
        onCollapse={() => setSideOpen(false)}
      />
    </aside>
  ) : undefined;

  function renderTabDisplayTitle(tab: CenterTab): string {
    if (tab.kind === 'inner') {
      return project.branches.find((b) => b.id === tab.branchId)?.title ?? tab.title;
    }
    if (tab.kind === 'compare') {
      const bA = project.branches.find((b) => b.id === tab.branchAId);
      const bB = project.branches.find((b) => b.id === tab.branchBId);
      if (bA && bB) return `对比：${bA.title.slice(0, 8)} vs ${bB.title.slice(0, 8)}`;
    }
    return tab.title;
  }

  function renderTabIcon(tab: CenterTab) {
    if (tab.kind === 'canvas') {
      return (
        <svg className="ts-tab-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="9" />
          <polygon points="15.5 8.5 13.5 13.5 8.5 15.5 10.5 10.5 15.5 8.5" />
        </svg>
      );
    }
    if (tab.kind === 'inner') {
      return (
        <svg className="ts-tab-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <line x1="6" y1="3" x2="6" y2="15" />
          <circle cx="18" cy="6" r="3" />
          <circle cx="6" cy="18" r="3" />
          <path d="M18 9a9 9 0 0 1-9 9" />
        </svg>
      );
    }
    if (tab.kind === 'compare') {
      return (
        <svg className="ts-tab-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="3" y="4" width="18" height="16" rx="2" />
          <line x1="12" y1="4" x2="12" y2="20" />
        </svg>
      );
    }
    return (
      <svg className="ts-tab-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
        <polyline points="14 2 14 8 20 8" />
        <line x1="8" y1="13" x2="16" y2="13" />
        <line x1="8" y1="17" x2="13" y2="17" />
      </svg>
    );
  }

  function renderTabContent(pane: PaneId, tab: CenterTab) {
    if (tab.kind === 'canvas') {
      return (
        <OuterBranchCanvas
          key={workspaceId || 'preview'}
          workspaceKey={workspaceId || 'preview'}
          isReady={!bootstrapSessionId || isSessionLoaded}
          project={project}
          activeBranchId={branchId}
          compareIds={compareIds}
          hideArchived={hideArchived}
          selectedRootIds={selectedRootIds}
          onChangeSelectedRoots={setSelectedRootIds}
          onToggleHideArchived={() => setHideArchived((v) => !v)}
          onToggleCompare={handleToggleCompare}
          onOpenCompare={handleOpenCompare}
          onSelectBranch={(id) => setBranchId(id)}
          onEnterBranch={(id) => openInnerTab(id)}
          onNewMainBranch={openNewMainBranchModal}
          onUpdateBranch={(id, patch) => {
            const target = project.branches.find((b) => b.id === id);
            void store
              .execute({ type: 'branch.update', branchId: id, ...patch })
              .then(() => {
                if (patch.title && target) {
                  void host?.renameSession?.(target.sessionId, `[TraceSpace] ${patch.title}`).catch(() => {});
                }
              })
              .catch((e) => notifyError(String(e)));
          }}
          onLayoutBranches={(positions) =>
            void store
              .execute({ type: 'branch.layout', positions })
              .then(() => notifyInfo('已按分支树自动整理画布布局'))
              .catch((e) => notifyError(String(e)))
          }
          onDeleteBranch={(id) => {
            const target = project.branches.find((b) => b.id === id);
            setDeleteBranchModal({ branchId: id, title: target?.title ?? '该分支' });
          }}
        />
      );
    }

    if (tab.kind === 'inner') {
      if (bootstrapSessionId && !isSessionLoaded) {
        return <div className="ts-empty-center">正在加载工作空间…</div>;
      }
      const targetBranch = project.branches.find((b) => b.id === tab.branchId);
      if (!targetBranch) {
        return <div className="ts-empty-center">该对话分支已被删除。</div>;
      }
      return (
        <InnerBranchCanvas
          key={`${workspaceId}:${tab.id}`}
          project={project}
          branch={targetBranch}
          diskStatuses={diskStatuses}
          onBackOuter={focusCanvasTab}
          onOpenDoc={(docId, mode, fromVer, toVer) => openDocTab(docId, mode, fromVer, toVer)}
          onCiteDoc={handleCiteDoc}
          onCiteStar={(star) => handleCiteStar(targetBranch, star)}
          onUpdateBranch={(patch) =>
            void store
              .execute({ type: 'branch.update', branchId: targetBranch.id, ...patch })
              .then(() => {
                if (patch.title) {
                  void host?.renameSession?.(targetBranch.sessionId, `[TraceSpace] ${patch.title}`).catch(() => {});
                }
              })
              .catch((e) => notifyError(String(e)))
          }
          onUpdateStarTitle={(turn, starTitle) =>
            void store.execute({ type: 'branch.updateStarTitle', branchId: targetBranch.id, turn, starTitle }).catch((e) => notifyError(String(e)))
          }
          onToggleStar={(turn) =>
            void store.execute({ type: 'branch.toggleStar', branchId: targetBranch.id, turn }).catch((e) => notifyError(String(e)))
          }
          onJumpToTurn={(turn, seq) => jumpToBranchTurn(targetBranch.id, turn, seq)}
          onJumpToCrossRef={handleJumpToCrossRef}
          onStarToDoc={(star) => void handleStarToDoc(star, targetBranch)}
          onRemoveCrossRef={(refId) =>
            void store.execute({ type: 'branch.removeCrossRef', branchId: targetBranch.id, refId }).catch((e) => notifyError(String(e)))
          }
          onDetachDoc={(doc) =>
            void store
              .execute({ type: 'branch.detachDoc', branchId: targetBranch.id, docId: doc.id })
              .then(() => notifyInfo(`已从「${targetBranch.title}」移出 ${doc.title}（硬盘文件与历史快照已保留）`))
              .catch((err) => notifyError(err instanceof Error ? err.message : String(err)))
          }
          onCreateDoc={() => {
            setBranchId(targetBranch.id);
            setNewDocModal({ path: 'docs/new-note.md', content: '# 新文档\n\n' });
          }}
        />
      );
    }

    if (tab.kind === 'doc') {
      if (bootstrapSessionId && !isSessionLoaded) {
        return <div className="ts-empty-center">正在加载工作空间…</div>;
      }
      const doc = project.documents.find((d) => d.id === tab.docId);
      if (!doc) return <div className="ts-empty-center">该文档已不在工作空间记录中。</div>;
      return (
        <DocumentTabView
          key={`${workspaceId}:${tab.id}`}
          project={project}
          doc={doc}
          diskStatus={diskStatuses.find((s) => s.docId === doc.id)}
          activeBranch={branch}
          initialMode={tab.initialMode}
          initialCompareFrom={tab.fromVer}
          initialCompareTo={tab.toVer}
          openNonce={tab.openNonce}
          onSaveEdit={async (params) => {
            const nextProj = await store.saveDoc(params);
            clearDocTabPinnedVersion(params.docId);
            const updatedBranch = nextProj.branches.find((b) => b.id === params.branchId);
            const savedVer =
              updatedBranch?.docLocks[params.docId] ??
              nextProj.documents.find((d) => d.id === params.docId)?.versions.length;
            notifyInfo(params.writeToDisk ? '已保存新版本快照并同步写盘' : '已仅保存为本分支新版本快照（未改动硬盘）');
            return savedVer;
          }}
          onSyncFromDisk={async (docId, bId) => {
            await store.syncDiskDoc({ docId, branchId: bId });
            clearDocTabPinnedVersion(docId);
            notifyInfo('已将磁盘最新内容存为新快照并更新本分支锁');
          }}
          onRestoreToDisk={async (docId, versionNumber) => {
            const res = await store.restoreDoc({ docId, versionNumber, branchId: branch?.id });
            notifyInfo(
              res.backedUpVersion
                ? `已自动将原硬盘未存内容备份为 v${res.backedUpVersion}，并将 v${versionNumber} 恢复到硬盘`
                : `已将 v${versionNumber} 恢复到硬盘`,
            );
          }}
          onLockVersion={(bId, docId, ver) =>
            void store.execute({ type: 'branch.setDocLock', branchId: bId, docId, versionNumber: ver }).catch((e) => notifyError(String(e)))
          }
          onCiteDoc={handleCiteDoc}
          onSwitchBranch={(bId) => openInnerTab(bId)}
          onJumpToTurn={(bId, turn) => jumpToBranchTurn(bId, turn)}
          onError={notifyError}
        />
      );
    }

    if (tab.kind === 'compare') {
      if (bootstrapSessionId && !isSessionLoaded) {
        return <div className="ts-empty-center">正在加载工作空间…</div>;
      }
      const bA = project.branches.find((b) => b.id === tab.branchAId);
      const bB = project.branches.find((b) => b.id === tab.branchBId);
      if (!bA || !bB) return <div className="ts-empty-center">对比分支已被删除。</div>;
      return (
        <CompareTabView
          key={`${workspaceId}:${tab.id}`}
          project={project}
          branchA={bA}
          branchB={bB}
          activeBranch={branch}
          onOpenDocDiff={(docId, fromVer, toVer) => openDocTab(docId, 'diff', fromVer, toVer)}
          onOpenDocRead={(docId, ver) => openDocTab(docId, 'read', undefined, ver)}
          onCiteStarToActive={handleCiteStar}
          onAttachDocToActive={(docId, ver) => {
            if (!branch) return;
            void store
              .execute({ type: 'branch.attachDoc', branchId: branch.id, docId, versionNumber: ver })
              .then(() => notifyInfo(`已将 v${ver} 挂载到当前分支`))
              .catch((e) => notifyError(String(e)));
          }}
          onSelectBranch={(bId) => setBranchId(bId)}
        />
      );
    }

    return (
      <div className="ts-tab-body">
        <div className="ts-subbar">
          <div className="ts-subbar-l">
            <strong>{tab.path}</strong>
            <span className="ts-muted-sm">
              {tab.eof === false ? '只读预览（仅显示前 400 行，挂载后可查看全文）' : '只读预览（未挂载到当前分支）'}
            </span>
          </div>
          {branch && (
            <button
              type="button"
              className="ts-btn-primary"
              onClick={() =>
                void store
                  .importPaths(branch.id, [tab.path])
                  .then((next) => {
                    const doc = next.documents.find((d) => d.path === tab.path);
                    if (doc) {
                      const openNonce = ++openNonceRef.current;
                      replaceTabInPane(pane, tab.id, {
                        id: `doc:${doc.id}`,
                        kind: 'doc',
                        docId: doc.id,
                        title: doc.title,
                        initialMode: 'read',
                        openNonce,
                      });
                    } else {
                      closeTab(pane, tab.id);
                    }
                    notifyInfo(`已将 ${tab.path} 纳入版本管理并挂载到当前分支`);
                  })
                  .catch((e) => notifyError(String(e)))
              }
            >
              挂载并纳入版本管理
            </button>
          )}
        </div>
        <div className="ts-detail-wrap">
          <RenderedFile key={tab.path} file={{ path: tab.path, text: tab.text, eof: tab.eof ?? true }} />
        </div>
      </div>
    );
  }

  function renderPane(pane: PaneId) {
    const paneTabs = pane === 'left' ? leftTabs : rightTabs;
    const paneActiveId = pane === 'left' ? leftActiveId : rightActiveId;
    const paneActiveTab = paneTabs.find((t) => t.id === paneActiveId) ?? paneTabs[0];
    if (!paneActiveTab) return null;

    const pinnedTab = pane === 'left' ? paneTabs.find((t) => t.id === 'canvas') : undefined;
    const scrollableTabs = pinnedTab ? paneTabs.filter((t) => t.id !== 'canvas') : paneTabs;

    const renderSingleTab = (tab: CenterTab) => {
      const isPinned = tab.id === 'canvas';
      const isDragging = dragTab?.tabId === tab.id;
      const dropClass =
        dropIndicator?.pane === pane && dropIndicator.targetId === tab.id
          ? dropIndicator.side === 'before'
            ? 'drop-before'
            : 'drop-after'
          : '';
      const displayTitle = renderTabDisplayTitle(tab);
      return (
        <div
          key={tab.id}
          role="tab"
          aria-selected={tab.id === paneActiveTab.id}
          draggable={!isPinned}
          className={`ts-tab ${isPinned ? 'pinned' : ''} ${tab.id === paneActiveTab.id ? 'active' : ''} ${isDragging ? 'dragging' : ''} ${dropClass}`}
          onClick={() => selectTab(pane, tab)}
          onDragStart={(e) => {
            if (isPinned) {
              e.preventDefault();
              return;
            }
            setDragTab({ tabId: tab.id, fromPane: pane });
            e.dataTransfer.effectAllowed = 'move';
            e.dataTransfer.setData('text/plain', tab.id);
          }}
          onDragOver={(e) => {
            if (!dragTab || dragTab.tabId === tab.id) return;
            e.preventDefault();
            e.stopPropagation();
            e.dataTransfer.dropEffect = 'move';
            const rect = e.currentTarget.getBoundingClientRect();
            const side: 'before' | 'after' = isPinned
              ? 'after'
              : e.clientX < rect.left + rect.width / 2
                ? 'before'
                : 'after';
            setDropIndicator((cur) =>
              cur?.pane === pane && cur.targetId === tab.id && cur.side === side
                ? cur
                : { pane, targetId: tab.id, side },
            );
          }}
          onDrop={(e) => {
            if (!dragTab) return;
            e.preventDefault();
            e.stopPropagation();
            if (dragTab.tabId !== tab.id) {
              const rect = e.currentTarget.getBoundingClientRect();
              const side: 'before' | 'after' = isPinned
                ? 'after'
                : e.clientX < rect.left + rect.width / 2
                  ? 'before'
                  : 'after';
              moveOrReorderTab(dragTab.tabId, dragTab.fromPane, pane, tab.id, side);
            }
            setDragTab(undefined);
            setDropIndicator(undefined);
          }}
          onDragEnd={() => {
            setDragTab(undefined);
            setDropIndicator(undefined);
          }}
        >
          <span
            className="ts-tab-title"
            title={isPinned ? `${displayTitle}（固定首页）` : `${displayTitle}（可拖动排序或跨分屏移动）`}
          >
            {renderTabIcon(tab)}
            <span className="ts-tab-label">{displayTitle}</span>
          </span>
          {!isPinned && (
            <button
              type="button"
              className="ts-tab-close"
              aria-label={`关闭 ${displayTitle}`}
              onClick={(e) => {
                e.stopPropagation();
                closeTab(pane, tab.id);
              }}
            >
              ×
            </button>
          )}
        </div>
      );
    };

    return (
      <div
        className={`ts-pane ${isSplit && focusedPane === pane ? 'split-focused' : ''}`}
        style={isSplit ? { flex: pane === 'left' ? `0 0 ${splitRatio * 100}%` : '1 1 0%' } : { flex: '1 1 0%' }}
        onMouseDown={() => setFocusedPane(pane)}
      >
        <div className="ts-tabbar-wrap">
          {pinnedTab && (
            <div className="ts-tabbar-pinned" role="tablist">
              {renderSingleTab(pinnedTab)}
            </div>
          )}
          <div
            ref={pane === 'left' ? leftTabbarRef : rightTabbarRef}
            className="ts-tabbar"
            role="tablist"
            onDragOver={(e) => {
              if (!dragTab) return;
              e.preventDefault();
              e.dataTransfer.dropEffect = 'move';
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                setDropIndicator(undefined);
              }
            }}
            onDrop={(e) => {
              if (!dragTab || e.target !== e.currentTarget) return;
              e.preventDefault();
              const last = paneTabs.at(-1);
              moveOrReorderTab(dragTab.tabId, dragTab.fromPane, pane, last?.id, 'after');
              setDragTab(undefined);
              setDropIndicator(undefined);
            }}
          >
            {scrollableTabs.map(renderSingleTab)}
          </div>

          <div className="ts-tabbar-acts">
            {pane === 'left' ? (
              <button
                type="button"
                className="ts-icon-btn"
                title={isSplit ? '将当前标签移到右侧分屏' : '开启左右分屏查看'}
                onClick={handleSplitFromLeft}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <rect x="3" y="4" width="18" height="16" rx="2" />
                  <line x1="12" y1="4" x2="12" y2="20" />
                </svg>
              </button>
            ) : (
              <button
                type="button"
                className="ts-icon-btn"
                title="关闭右侧分屏并将标签合并回左侧"
                onClick={handleMergeSplit}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <rect x="3" y="4" width="18" height="16" rx="2" />
                  <path d="M15 9l-3 3 3 3" />
                </svg>
              </button>
            )}
          </div>
        </div>

        {renderTabContent(pane, paneActiveTab)}
      </div>
    );
  }

  function handleSplitDividerPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (e.button !== 0) return;
    const wrap = splitWrapRef.current;
    if (!wrap) return;
    e.preventDefault();
    const target = e.currentTarget;
    target.setPointerCapture(e.pointerId);
    const rect = wrap.getBoundingClientRect();
    const onMove = (ev: PointerEvent) => {
      if (rect.width <= 0) return;
      const ratio = (ev.clientX - rect.left) / rect.width;
      setSplitRatio(Math.max(0.25, Math.min(0.75, ratio)));
    };
    const cleanup = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', cleanup);
      window.removeEventListener('pointercancel', cleanup);
      splitCleanupRef.current = undefined;
    };
    splitCleanupRef.current?.();
    splitCleanupRef.current = cleanup;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', cleanup);
    window.addEventListener('pointercancel', cleanup);
  }

  const centerPanel = (
    <section className="ts-col-center">
      <div className="ts-split-wrap" ref={splitWrapRef}>
        {renderPane('left')}
        {isSplit && (
          <>
            <div
              className="ts-split-divider"
              role="separator"
              aria-orientation="vertical"
              title="拖动调整左右分屏宽度（双击恢复 50/50）"
              onPointerDown={handleSplitDividerPointerDown}
              onDoubleClick={() => setSplitRatio(0.5)}
            />
            {renderPane('right')}
          </>
        )}
      </div>
    </section>
  );

  const jumpBackTarget = useMemo(() => {
    for (let i = jumpBackStack.length - 1; i >= 0; i--) {
      const entry = jumpBackStack[i];
      if (entry.branchId !== branchId) {
        const live = project.branches.find((b) => b.id === entry.branchId);
        if (live) return { branchId: live.id, title: live.title };
      }
    }
    return undefined;
  }, [jumpBackStack, branchId, project.branches]);

  const chatPanel = (
    <section className="ts-col-chat">
      <div className="ts-chat-head">
        <div className="ts-chat-head-main">
          <div className="ts-chat-btitle">
            <span>{branch ? branch.title : '未选择对话分支'}</span>
            {branch && <span className={`ts-st-pill st-${branch.status}`}>{branchStatusLabel[branch.status]}</span>}
          </div>
          <div className="ts-chat-origin">
            {parentBranch
              ? `继承自「${parentBranch.title}」${branch?.forkTurn ? `第 ${branch.forkTurn} 轮` : ''}`
              : activeSessionStatus
                ? statusLabel[activeSessionStatus]
                : '与 DSH Session 1:1 绑定'}
          </div>
        </div>
        <div className="ts-head-acts">
          {jumpBackTarget && (
            <button
              type="button"
              className="ts-chat-back-btn"
              title={`快速返回跳转前的分支「${jumpBackTarget.title}」`}
              onClick={handleJumpBack}
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <polyline points="15 18 9 12 15 6" />
              </svg>
              <span>返回「{jumpBackTarget.title.length > 10 ? `${jumpBackTarget.title.slice(0, 10)}…` : jumpBackTarget.title}」</span>
            </button>
          )}
          {branch && (
            <button
              type="button"
              className="ts-chat-detail-btn"
              title="查看本分支的文档演进、跨分支引用与标星重点"
              onClick={() => openInnerTab(branch.id)}
            >
              分支详情
            </button>
          )}
          {branch && host?.openNative && (
            <button
              type="button"
              className="ts-icon-btn"
              title="在 DSH 原生会话页打开"
              onClick={() => host.openNative?.(branch.sessionId)}
            >
              ↗
            </button>
          )}
        </div>
      </div>

      <div className="ts-chat-body-wrap">
        {host && branch ? (
          <RunConversation
            key={`${branch.sessionId}:${retryKey}`}
            sessions={host.sessions}
            seat={host.seat}
            sessionId={branch.sessionId}
            bridge={{
              context: '',
              observe: observeSession,
              registerInsertAction,
              registerInsertReferenceAction,
            }}
          />
        ) : host && !branch ? (
          <div className="ts-empty-center">
            <p>还没有绑定到 TraceSpace 的对话分支。</p>
            <button type="button" className="ts-btn-primary" onClick={openNewMainBranchModal}>
              + 新建主线对话
            </button>
          </div>
        ) : (
          <div className="ts-preview-chat">
            <p className="ts-note">当前为独立网页预览模式（真实对话与 DSH 宿主插槽请在 DSH Desktop 中使用）。</p>
            {branch?.turnSnapshots.map((snap) => (
              <div key={snap.turn} className="ts-preview-turn">
                {snap.question && <div className="ts-preview-q"><strong>Q{snap.turn}:</strong> {snap.question}</div>}
                {snap.answer && <div className="ts-preview-a"><strong>A{snap.turn}:</strong> {snap.answer}</div>}
                <div className="ts-preview-acts">
                  <button type="button" className="ts-mini-btn" onClick={() => void handleForkFromTurn(branch.sessionId, snap.turn)}>⑂ 从这里分支</button>
                  <button
                    type="button"
                    className="ts-mini-btn"
                    onClick={() => void store.execute({ type: 'branch.toggleStar', branchId: branch.id, turn: snap.turn })}
                  >
                    {branch.starredTurns.some((s) => s.turn === snap.turn) ? '★ 已标星' : '☆ 标星'}
                  </button>
                  <button type="button" className="ts-mini-btn" onClick={() => setSnapshotModal({ branchId: branch.id, turn: snap.turn })}>📋 快照</button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );

  return (
    <div className="ts-app">
      <style>{styles}</style>
      <header className="ts-topbar">
        <div className="ts-topbar-l">
          {host?.toggleSidebar && (
            <button type="button" className="ts-icon-btn" title="展开/收起 DSH 侧栏" onClick={() => host.toggleSidebar?.()}>☰</button>
          )}
          <span className="ts-brand">TraceSpace</span>
          <span className="ts-sep" />
          <div className="ts-ws-picker">
            {workspaces.length > 0 ? (
              <select
                className="ts-ws-select"
                aria-label="选择 DSH 工作区"
                value={workspaceId}
                onChange={(e) => switchWorkspace(e.target.value)}
              >
                {workspaces.map((ws) => (
                  <option key={ws.workspaceId} value={ws.workspaceId}>{ws.title || ws.path}</option>
                ))}
              </select>
            ) : (
              <span className="ts-ws-pill">{host ? '未检测到 DSH 工作区' : '网页预览 · 校园自习室预约系统'}</span>
            )}
            {host?.addWorkspace && (
              <button
                type="button"
                className="ts-ws-add-btn"
                title="添加工作区（选择本地文件夹）"
                aria-label="添加工作区"
                disabled={addingWorkspace}
                onClick={() => void handleAddWorkspace()}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M12 10v6" />
                  <path d="M9 13h6" />
                  <path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z" />
                </svg>
              </button>
            )}
          </div>
        </div>
        <div className="ts-topbar-r">
          {toast && <span className={`ts-toast ${toast.kind}`} role="status">{toast.text}</span>}
          <span
            className={`ts-status-dot ${saveError ? 'err' : ''}`}
            title={saveError ? `保存异常：${saveErrorText}（点右侧刷新可重新同步）` : undefined}
          >
            {busy ? '保存中…' : saveError ? '保存异常' : `已同步 · ${project.branches.length} 分支 / ${project.documents.length} 文档`}
          </span>
          {host && branch && (
            <button
              type="button"
              className="ts-icon-btn"
              title="同步工作空间并重连当前会话"
              onClick={() => {
                void store.refresh();
                setRetryKey((k) => k + 1);
              }}
            >
              ↻
            </button>
          )}
        </div>
      </header>

      <div className="ts-workspace-shell">
        <nav className="ts-activity-rail" aria-label="侧板切换">
          <div className="ts-rail-top">
            <button
              type="button"
              className={`ts-rail-btn ${sideOpen && sideTab === 'files' ? 'active' : ''}`}
              title="项目文件树"
              onClick={() => {
                if (sideOpen && sideTab === 'files') setSideOpen(false);
                else { setSideTab('files'); setSideOpen(true); }
              }}
            >
              📁
            </button>
            <button
              type="button"
              className={`ts-rail-btn ${sideOpen && sideTab === 'search' ? 'active' : ''}`}
              title="跨分支全局检索"
              onClick={() => {
                if (sideOpen && sideTab === 'search') setSideOpen(false);
                else { setSideTab('search'); setSideOpen(true); }
              }}
            >
              🔍
            </button>
          </div>
          <button
            type="button"
            className={`ts-rail-btn ${sideOpen && sideTab === 'settings' ? 'active' : ''}`}
            title="存储与宿主设置"
            onClick={() => {
              if (sideOpen && sideTab === 'settings') setSideOpen(false);
              else { setSideTab('settings'); setSideOpen(true); }
            }}
          >
            ⚙
          </button>
        </nav>

        <ResizablePanels files={sidePanel} content={centerPanel} chat={chatPanel} />
      </div>

      {/* Modal 1: Rewrite & Fork */}
      {rewriteModal && (
        <div className="ts-modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) setRewriteModal(undefined); }}>
          <div className="ts-modal">
            <div className="ts-modal-head">
              <strong>✎ 改写并新建分支</strong>
              <button type="button" className="ts-icon-btn" onClick={() => setRewriteModal(undefined)}>×</button>
            </div>
            <p className="ts-muted-sm">
              将继承该提问<strong>之前</strong>的历史上下文与文档版本锁，以新提问自动开启独立分支，原分支完好保留。
            </p>
            <label className="ts-field-label">
              新分支名称
              <input
                className="ts-input"
                value={rewriteModal.newTitle}
                onChange={(e) => setRewriteModal({ ...rewriteModal, newTitle: e.target.value })}
              />
            </label>
            <label className="ts-field-label">
              改写后的新提问
              <textarea
                className="ts-textarea"
                rows={5}
                value={rewriteModal.draftText}
                onChange={(e) => setRewriteModal({ ...rewriteModal, draftText: e.target.value })}
              />
            </label>
            <div className="ts-modal-foot">
              <button type="button" className="ts-btn-ghost" onClick={() => setRewriteModal(undefined)}>取消</button>
              <button type="button" className="ts-btn-primary" disabled={modalSubmitting} onClick={() => void confirmRewriteAndFork()}>
                {modalSubmitting ? '创建中…' : '创建分支并发送'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal 2: Turn Document Snapshot */}
      {snapshotModal && (() => {
        const snapBranch = project.branches.find((b) => b.id === snapshotModal.branchId);
        if (!snapBranch) return null;
        const snap = snapBranch.turnSnapshots.find((s) => s.turn === snapshotModal.turn);
        const locks = snap?.docLocks ?? snapBranch.docLocks;
        const entries = Object.entries(locks);
        return (
          <div className="ts-modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) setSnapshotModal(undefined); }}>
            <div className="ts-modal">
              <div className="ts-modal-head">
                <strong>📋 第 {snapshotModal.turn} 轮文档快照 · {snapBranch.title}</strong>
                <button type="button" className="ts-icon-btn" onClick={() => setSnapshotModal(undefined)}>×</button>
              </div>
              {entries.length === 0 ? (
                <p className="ts-muted-empty">该轮次结束时未锁定任何文档快照。</p>
              ) : (
                <div className="ts-snap-list">
                  {entries.map(([docId, verNum]) => {
                    const doc = project.documents.find((d) => d.id === docId);
                    if (!doc) return null;
                    return (
                      <div key={docId} className="ts-snap-row">
                        <span><code>{doc.path}</code></span>
                        <div className="ts-row-acts">
                          <span className="ts-ver-badge">v{verNum}</span>
                          <button
                            type="button"
                            className="ts-mini-btn"
                            onClick={() => {
                              openDocTab(docId, 'read', undefined, verNum);
                              setSnapshotModal(undefined);
                            }}
                          >
                            打开此版
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        );
      })()}

      {/* Modal 3: Create New Disk Document */}
      {newDocModal && (
        <div className="ts-modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) setNewDocModal(undefined); }}>
          <div className="ts-modal">
            <div className="ts-modal-head">
              <strong>+ 新建落盘文档</strong>
              <button type="button" className="ts-icon-btn" onClick={() => setNewDocModal(undefined)}>×</button>
            </div>
            <label className="ts-field-label">
              工作区相对路径（将真实写入硬盘）
              <input
                className="ts-input"
                value={newDocModal.path}
                onChange={(e) => setNewDocModal({ ...newDocModal, path: e.target.value })}
              />
            </label>
            <label className="ts-field-label">
              初始正文
              <textarea
                className="ts-textarea"
                rows={7}
                value={newDocModal.content}
                onChange={(e) => setNewDocModal({ ...newDocModal, content: e.target.value })}
              />
            </label>
            <div className="ts-modal-foot">
              <button type="button" className="ts-btn-ghost" onClick={() => setNewDocModal(undefined)}>取消</button>
              <button type="button" className="ts-btn-primary" disabled={modalSubmitting} onClick={() => void submitNewDoc()}>
                {modalSubmitting ? '创建中…' : '创建并写入硬盘'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal 4: Create New Main Branch */}
      {newBranchModal && (
        <div className="ts-modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) setNewBranchModal(undefined); }}>
          <div className="ts-modal">
            <div className="ts-modal-head">
              <strong>+ 新建主线主题</strong>
              <button type="button" className="ts-icon-btn" onClick={() => setNewBranchModal(undefined)}>×</button>
            </div>
            <label className="ts-field-label">
              主题 / 主线名称
              <input
                className="ts-input"
                autoFocus
                value={newBranchModal.title}
                onChange={(e) => setNewBranchModal({ ...newBranchModal, title: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !modalSubmitting) void submitNewMainBranch();
                }}
              />
            </label>
            <label className="ts-field-label">
              一句话目标说明（可选）
              <input
                className="ts-input"
                placeholder="例如：调研并发预约防超卖方案"
                value={newBranchModal.summary}
                onChange={(e) => setNewBranchModal({ ...newBranchModal, summary: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !modalSubmitting) void submitNewMainBranch();
                }}
              />
            </label>
            <div className="ts-field-label">
              <span>创建后的画布显示方式</span>
              <div className="ts-radio-group">
                <label className="ts-radio-opt">
                  <input
                    type="radio"
                    name="ts-new-branch-view"
                    checked={newBranchModal.viewMode === 'solo'}
                    onChange={() => setNewBranchModal({ ...newBranchModal, viewMode: 'solo' })}
                  />
                  <span>仅显示这条新主线（专注新主题，可随时在「主线筛选」切回或复选）</span>
                </label>
                <label className="ts-radio-opt">
                  <input
                    type="radio"
                    name="ts-new-branch-view"
                    checked={newBranchModal.viewMode === 'all'}
                    onChange={() => setNewBranchModal({ ...newBranchModal, viewMode: 'all' })}
                  />
                  <span>叠加在当前画布一起显示</span>
                </label>
              </div>
            </div>
            <div className="ts-modal-foot">
              <button type="button" className="ts-btn-ghost" onClick={() => setNewBranchModal(undefined)}>取消</button>
              <button type="button" className="ts-btn-primary" disabled={modalSubmitting} onClick={() => void submitNewMainBranch()}>
                {modalSubmitting ? '创建中…' : '创建主线'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal 5: Confirm Delete Branch */}
      {deleteBranchModal && (
        <div className="ts-modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) setDeleteBranchModal(undefined); }}>
          <div className="ts-modal">
            <div className="ts-modal-head">
              <strong>确认删除分支记录</strong>
              <button type="button" className="ts-icon-btn" onClick={() => setDeleteBranchModal(undefined)}>×</button>
            </div>
            <p className="ts-muted-sm">
              确定要从 TraceSpace 移除分支「<strong>{deleteBranchModal.title}</strong>」吗？该分支的标星与历史快照记录将被删除，<strong>工作区硬盘文件与 DSH 原始会话不会被删除</strong>。
            </p>
            <div className="ts-modal-foot">
              <button type="button" className="ts-btn-ghost" onClick={() => setDeleteBranchModal(undefined)}>取消</button>
              <button type="button" className="ts-btn-warn" disabled={modalSubmitting} onClick={() => void confirmDeleteBranch()}>
                {modalSubmitting ? '删除中…' : '确认删除'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal 6: In-place @ Reference Preview (preserves active branch & composer draft) */}
      {refPreviewModal && (() => {
        const parsed = parseTraceSpaceRefUri(refPreviewModal.ref);
        const titleLabel = resolveTraceSpaceRefLabel(project, refPreviewModal.ref);
        const targetBranch = parsed && parsed.kind !== 'doc'
          ? project.branches.find((b) => b.id === parsed.branchId)
          : undefined;
        const star = parsed && (parsed.kind === 'star' || parsed.kind === 'turn')
          ? targetBranch?.starredTurns.find((s) => s.turn === parsed.turn)
          : undefined;
        const snap = parsed && (parsed.kind === 'star' || parsed.kind === 'turn')
          ? targetBranch?.turnSnapshots.find((s) => s.turn === parsed.turn)
          : undefined;

        return (
          <div className="ts-modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) setRefPreviewModal(undefined); }}>
            <div className="ts-modal">
              <div className="ts-modal-head">
                <strong>@ 引用预览 · {titleLabel}</strong>
                <button type="button" className="ts-icon-btn" onClick={() => setRefPreviewModal(undefined)}>×</button>
              </div>
              {!targetBranch || !parsed || parsed.kind === 'doc' ? (
                <p className="ts-muted-empty">未找到该引用对应的分支记录（可能已被删除）。</p>
              ) : parsed.kind === 'star' || parsed.kind === 'turn' ? (
                <div className="ts-ref-preview-body">
                  <div className="ts-muted-sm">
                    来源分支：<strong>{targetBranch.title}</strong> · 第 {parsed.turn} 轮
                    {star ? ` · ★ ${star.starTitle}` : ''}
                  </div>
                  {(star?.question || snap?.question) && (
                    <div className="ts-ref-preview-sec">
                      <div className="ts-ref-preview-lbl">提问</div>
                      <div>{plainExcerpt(star?.question || snap?.question, 400)}</div>
                    </div>
                  )}
                  {(star?.answer || snap?.answer) ? (
                    <div className="ts-ref-preview-sec">
                      <div className="ts-ref-preview-lbl">回答摘要</div>
                      <div>{plainExcerpt(star?.answer || snap?.answer, 800)}</div>
                    </div>
                  ) : (
                    <p className="ts-muted-empty">该轮次暂无本地摘要记录，可切到源分支查看完整对话。</p>
                  )}
                </div>
              ) : parsed.kind === 'branch-summary' ? (
                <div className="ts-ref-preview-body">
                  <div className="ts-muted-sm">
                    分支状态：{branchStatusLabel[targetBranch.status]} · {targetBranch.turnSnapshots.length} 轮 · {targetBranch.starredTurns.length} 标星
                  </div>
                  <div className="ts-ref-preview-sec">
                    <div className="ts-ref-preview-lbl">进展概要</div>
                    <div>{targetBranch.summary || '暂无概要'}</div>
                  </div>
                  {targetBranch.starredTurns.length > 0 && (
                    <div className="ts-ref-preview-sec">
                      <div className="ts-ref-preview-lbl">标星要点</div>
                      <ul className="ts-setting-list">
                        {targetBranch.starredTurns.map((s) => (
                          <li key={s.turn}>#{s.turn} ★ {s.starTitle}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              ) : (
                <div className="ts-ref-preview-body">
                  <div className="ts-muted-sm">
                    完整对话引用 · 共 {targetBranch.turnSnapshots.length} 轮已记录快照
                  </div>
                  {targetBranch.turnSnapshots.length === 0 ? (
                    <p className="ts-muted-empty">暂无已记录轮次正文。</p>
                  ) : (
                    targetBranch.turnSnapshots.slice(0, 6).map((t) => (
                      <div key={t.turn} className="ts-ref-preview-sec">
                        <div className="ts-ref-preview-lbl">第 {t.turn} 轮</div>
                        {t.question && <div><strong>Q：</strong>{plainExcerpt(t.question, 160)}</div>}
                        {t.answer && <div><strong>A：</strong>{plainExcerpt(t.answer, 240)}</div>}
                      </div>
                    ))
                  )}
                </div>
              )}
              <div className="ts-modal-foot">
                <button type="button" className="ts-btn-ghost" onClick={() => setRefPreviewModal(undefined)}>
                  关闭（留在当前对话）
                </button>
                {targetBranch && parsed && parsed.kind !== 'doc' && (
                  <button
                    type="button"
                    className="ts-btn-primary"
                    onClick={() => {
                      const turn = parsed.kind === 'star' || parsed.kind === 'turn' ? parsed.turn : 1;
                      setRefPreviewModal(undefined);
                      ensureBranchRootVisible(targetBranch.id);
                      jumpToBranchTurn(targetBranch.id, turn);
                    }}
                  >
                    切到该分支查看
                  </button>
                )}
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
