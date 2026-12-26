import type { Project } from '../domain';

export type CenterTab =
  | { id: 'canvas'; kind: 'canvas'; title: string }
  | { id: string; kind: 'inner'; branchId: string; title: string }
  | { id: string; kind: 'doc'; docId: string; title: string; initialMode?: 'read' | 'edit' | 'diff'; fromVer?: number; toVer?: number; openNonce?: number }
  | { id: string; kind: 'preview'; path: string; title: string; text: string; eof?: boolean }
  | { id: string; kind: 'compare'; branchAId: string; branchBId: string; title: string };

export type PaneId = 'left' | 'right';

export const PINNED_CANVAS_TAB: CenterTab = { id: 'canvas', kind: 'canvas', title: '探索画布' };

export interface WorkspaceViewState {
  leftTabs: CenterTab[];
  leftActiveId: string;
  rightTabs: CenterTab[];
  rightActiveId: string;
  focusedPane: PaneId;
  splitRatio: number;
  branchId: string;
  selectedRootIds: string[] | null;
  hideArchived: boolean;
  compareIds: string[];
  fileExpanded: string[];
  fileScope: 'all' | 'branch';
}

export interface PersistedWorkspaceStates {
  version: 1;
  lastWorkspaceId?: string;
  byWorkspace: Record<string, WorkspaceViewState>;
}

export const WORKSPACE_VIEW_STORAGE_KEY = 'dsh-tracespace.ws-state.v1';

export function defaultWorkspaceViewState(): WorkspaceViewState {
  return {
    leftTabs: [PINNED_CANVAS_TAB],
    leftActiveId: 'canvas',
    rightTabs: [],
    rightActiveId: '',
    focusedPane: 'left',
    splitRatio: 0.5,
    branchId: '',
    selectedRootIds: null,
    hideArchived: false,
    compareIds: [],
    fileExpanded: [],
    fileScope: 'all',
  };
}

function isValidPersistedTab(value: unknown): value is CenterTab {
  if (!value || typeof value !== 'object') return false;
  const tab = value as Record<string, unknown>;
  if (typeof tab.id !== 'string' || typeof tab.kind !== 'string' || typeof tab.title !== 'string') return false;
  if (tab.kind === 'canvas') return tab.id === 'canvas';
  if (tab.kind === 'inner') return typeof tab.branchId === 'string' && tab.branchId.length > 0;
  if (tab.kind === 'doc') return typeof tab.docId === 'string' && tab.docId.length > 0;
  if (tab.kind === 'compare') return typeof tab.branchAId === 'string' && typeof tab.branchBId === 'string';
  if (tab.kind === 'preview') return typeof tab.path === 'string' && typeof tab.text === 'string';
  return false;
}

function ensureLeftTabs(rawTabs: readonly CenterTab[]): CenterTab[] {
  const seen = new Set<string>(['canvas']);
  const rest: CenterTab[] = [];
  for (const tab of rawTabs) {
    if (tab.id === 'canvas' || seen.has(tab.id)) continue;
    seen.add(tab.id);
    rest.push(tab);
  }
  return [PINNED_CANVAS_TAB, ...rest];
}

function ensureRightTabs(rawTabs: readonly CenterTab[], leftIds: ReadonlySet<string>): CenterTab[] {
  const seen = new Set<string>(leftIds);
  const out: CenterTab[] = [];
  for (const tab of rawTabs) {
    if (tab.id === 'canvas' || seen.has(tab.id)) continue;
    seen.add(tab.id);
    out.push(tab);
  }
  return out;
}

export function normalizeWorkspaceViewState(raw: unknown): WorkspaceViewState {
  const base = defaultWorkspaceViewState();
  if (!raw || typeof raw !== 'object') return base;
  const obj = raw as Record<string, unknown>;

  const rawLeft = Array.isArray(obj.leftTabs) ? obj.leftTabs.filter(isValidPersistedTab) : [];
  const leftTabs = ensureLeftTabs(rawLeft);
  const leftIds = new Set(leftTabs.map((t) => t.id));

  const rawRight = Array.isArray(obj.rightTabs) ? obj.rightTabs.filter(isValidPersistedTab) : [];
  const rightTabs = ensureRightTabs(rawRight, leftIds);

  const leftActiveId =
    typeof obj.leftActiveId === 'string' && leftTabs.some((t) => t.id === obj.leftActiveId)
      ? obj.leftActiveId
      : leftTabs.at(-1)?.id ?? 'canvas';

  const rightActiveId =
    rightTabs.length === 0
      ? ''
      : typeof obj.rightActiveId === 'string' && rightTabs.some((t) => t.id === obj.rightActiveId)
        ? obj.rightActiveId
        : rightTabs.at(-1)?.id ?? '';

  const focusedPane: PaneId = rightTabs.length > 0 && obj.focusedPane === 'right' ? 'right' : 'left';
  const splitRatio =
    typeof obj.splitRatio === 'number' && Number.isFinite(obj.splitRatio)
      ? Math.max(0.25, Math.min(0.75, obj.splitRatio))
      : 0.5;

  const branchId = typeof obj.branchId === 'string' ? obj.branchId : '';
  const selectedRootIds =
    obj.selectedRootIds === null
      ? null
      : Array.isArray(obj.selectedRootIds)
        ? obj.selectedRootIds.filter((id): id is string => typeof id === 'string')
        : null;
  const hideArchived = Boolean(obj.hideArchived);
  const compareIds = Array.isArray(obj.compareIds)
    ? obj.compareIds.filter((id): id is string => typeof id === 'string').slice(0, 2)
    : [];
  const fileExpanded = Array.isArray(obj.fileExpanded)
    ? [...new Set(obj.fileExpanded.filter((p): p is string => typeof p === 'string' && p.length > 0))]
    : [];
  const fileScope = obj.fileScope === 'branch' ? 'branch' : 'all';

  return {
    leftTabs,
    leftActiveId,
    rightTabs,
    rightActiveId,
    focusedPane,
    splitRatio,
    branchId,
    selectedRootIds,
    hideArchived,
    compareIds,
    fileExpanded,
    fileScope,
  };
}

/** Strip transient preview tabs (which hold raw file text) before writing to localStorage. */
export function stripTransientForPersistence(state: WorkspaceViewState): WorkspaceViewState {
  const leftTabs = ensureLeftTabs(state.leftTabs.filter((t) => t.kind !== 'preview'));
  const leftIds = new Set(leftTabs.map((t) => t.id));
  const rightTabs = ensureRightTabs(
    state.rightTabs.filter((t) => t.kind !== 'preview'),
    leftIds,
  );
  const leftActiveId = leftTabs.some((t) => t.id === state.leftActiveId)
    ? state.leftActiveId
    : leftTabs.at(-1)?.id ?? 'canvas';
  const rightActiveId =
    rightTabs.length === 0
      ? ''
      : rightTabs.some((t) => t.id === state.rightActiveId)
        ? state.rightActiveId
        : rightTabs.at(-1)?.id ?? '';
  const focusedPane: PaneId = rightTabs.length > 0 && state.focusedPane === 'right' ? 'right' : 'left';
  return {
    ...state,
    leftTabs,
    leftActiveId,
    rightTabs,
    rightActiveId,
    focusedPane,
  };
}

/** Remove tabs/filters pointing to documents or branches that no longer exist in the loaded project. */
export function pruneViewStateForProject(state: WorkspaceViewState, project: Project): WorkspaceViewState {
  const branchIds = new Set(project.branches.map((b) => b.id));
  const docIds = new Set(project.documents.map((d) => d.id));
  const rootIds = new Set(
    project.branches.filter((b) => !b.parentId || !branchIds.has(b.parentId)).map((b) => b.id),
  );

  const keepTab = (tab: CenterTab): boolean => {
    if (tab.kind === 'canvas' || tab.kind === 'preview') return true;
    if (tab.kind === 'inner') return branchIds.has(tab.branchId);
    if (tab.kind === 'doc') return docIds.has(tab.docId);
    if (tab.kind === 'compare') return branchIds.has(tab.branchAId) && branchIds.has(tab.branchBId);
    return false;
  };

  const leftTabs = ensureLeftTabs(state.leftTabs.filter(keepTab));
  const leftIds = new Set(leftTabs.map((t) => t.id));
  const rightTabs = ensureRightTabs(state.rightTabs.filter(keepTab), leftIds);

  const leftActiveId = leftTabs.some((t) => t.id === state.leftActiveId)
    ? state.leftActiveId
    : leftTabs.at(-1)?.id ?? 'canvas';
  const rightActiveId =
    rightTabs.length === 0
      ? ''
      : rightTabs.some((t) => t.id === state.rightActiveId)
        ? state.rightActiveId
        : rightTabs.at(-1)?.id ?? '';
  const focusedPane: PaneId = rightTabs.length > 0 && state.focusedPane === 'right' ? 'right' : 'left';

  const compareIds = state.compareIds.filter((id) => branchIds.has(id));
  let selectedRootIds: string[] | null = state.selectedRootIds;
  if (selectedRootIds !== null) {
    const validRoots = selectedRootIds.filter((id) => rootIds.has(id));
    selectedRootIds = validRoots.length > 0 && validRoots.length < rootIds.size ? validRoots : null;
  }

  const branchId = state.branchId && branchIds.has(state.branchId) ? state.branchId : '';

  return {
    ...state,
    leftTabs,
    leftActiveId,
    rightTabs,
    rightActiveId,
    focusedPane,
    compareIds,
    selectedRootIds,
    branchId,
  };
}

export function loadPersistedWorkspaceStates(
  storage?: Pick<Storage, 'getItem'>,
): PersistedWorkspaceStates {
  const empty: PersistedWorkspaceStates = { version: 1, byWorkspace: {} };
  try {
    const target = storage ?? (typeof window !== 'undefined' ? window.localStorage : undefined);
    const raw = target?.getItem(WORKSPACE_VIEW_STORAGE_KEY);
    if (!raw) return empty;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return empty;
    const byWorkspace: Record<string, WorkspaceViewState> = {};
    if (parsed.byWorkspace && typeof parsed.byWorkspace === 'object') {
      for (const [wsId, value] of Object.entries(parsed.byWorkspace as Record<string, unknown>)) {
        if (!wsId) continue;
        byWorkspace[wsId] = normalizeWorkspaceViewState(value);
      }
    }
    const lastWorkspaceId = typeof parsed.lastWorkspaceId === 'string' && parsed.lastWorkspaceId ? parsed.lastWorkspaceId : undefined;
    return { version: 1, lastWorkspaceId, byWorkspace };
  } catch {
    return empty;
  }
}

export function savePersistedWorkspaceStates(
  data: PersistedWorkspaceStates,
  storage?: Pick<Storage, 'setItem'>,
): void {
  try {
    const target = storage ?? (typeof window !== 'undefined' ? window.localStorage : undefined);
    if (!target) return;
    const cleaned: Record<string, WorkspaceViewState> = {};
    for (const [wsId, value] of Object.entries(data.byWorkspace)) {
      if (!wsId) continue;
      cleaned[wsId] = stripTransientForPersistence(value);
    }
    const payload: PersistedWorkspaceStates = {
      version: 1,
      ...(data.lastWorkspaceId ? { lastWorkspaceId: data.lastWorkspaceId } : {}),
      byWorkspace: cleaned,
    };
    target.setItem(WORKSPACE_VIEW_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}
