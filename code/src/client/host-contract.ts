import type { ComponentType, ReactNode } from 'react';

/** Host surface used by TraceSpace; verified against the installed desktop runtime. */
export interface SessionReference {
  readonly sessionId: string;
  readonly ready: Promise<unknown>;
  readonly binding?: { session: { rename(title: string): Promise<{ ok: boolean; error?: { message?: string } }> } };
  release(): void;
}

export interface HostSessions {
  readonly list?: { getSnapshot(): { ids: readonly string[]; byId: Readonly<Record<string, { retainedBy: Readonly<Record<string, number | undefined>> }>> }; subscribe(listener: () => void): () => void };
  create(options?: { workspaceId: string; cwd: string }): Promise<string>;
  retain(id: string, options: { source: string; signal: AbortSignal }): SessionReference;
}

export interface SessionSnapshot {
  readonly openState: 'cold' | 'loading' | 'open' | 'error';
  readonly blank: boolean;
  readonly running: boolean;
  readonly removed: boolean;
  readonly promptError: unknown;
}

interface SessionStatus {
  readonly pendingInteraction?: unknown;
}

export const SESSION_SLOT = 'tracespace.session';

export interface SessionSeatProps {
  sessionId: string;
  useSession: <T>(select: (snapshot: SessionSnapshot) => T) => T;
  useSessionStatus: <T>(select: (snapshot: ReadonlyMap<string, SessionStatus>) => T) => T;
  useInput?: <T>(select: (snapshot: { draft: string; attachmentIds: readonly string[]; phase: string }) => T) => T;
  inputActions: {
    captureInsertion(): { start: number; end: number; draftRev: number };
    insertText(text: string, span: ReturnType<SessionSeatProps['inputActions']['captureInsertion']>): boolean;
  };
  renderFactorySlot(name: 'conversation.content', props: { variant: 'embedded'; phase: 'active'; hero: false }, options: { fallback: ReactNode }): ReactNode;
  bridge: {
    context: string;
    observe: (sessionId: string, status: import('./workspace').SessionStatus) => void;
    prepare?: boolean;
    prepared?: () => void;
    registerContextAction?: (action: (() => void) | undefined) => void;
  };
}

export interface HostWorkspace {
  workspaceId: string;
  path: string;
  title: string;
  sessionIds: readonly string[];
}

export interface WorkspaceSource {
  getSnapshot(): { items: readonly HostWorkspace[] };
  subscribe(listener: () => void): () => void;
}

export interface WorkspaceFiles {
  list(sessionId: string, path: string, signal?: AbortSignal): Promise<{ entries: readonly { name: string; type: 'file' | 'directory' | 'other' }[]; truncated: boolean }>;
  read(sessionId: string, path: string, range: { offset: number; limit: number }, signal?: AbortSignal): Promise<{ text: string; eof: boolean }>;
}

export interface MainSeatProps {
  SessionProvider: ComponentType<{ session: SessionReference; children: ReactNode }>;
  renderSlot(name: typeof SESSION_SLOT, props: { bridge: SessionSeatProps['bridge'] }): ReactNode;
  renderFactorySlot?(name: 'sidebar.files.tree', props: unknown, options: { fallback: ReactNode }): ReactNode;
}

export interface HostContext {
  sessions: HostSessions;
  get?(key: string): unknown;
  effect?(setup: () => (() => void)): unknown;
  uiWorkspace?: { openSession(sessionId: string): void };
  layout?: { selectPanel(id: string | null): void; toggleSidebar(): void; panelInfo?: { getSnapshot(): { activePanelId: string | null }; subscribe(listener: () => void): () => void } };
  workspaces?: { list: WorkspaceSource };
  remote?: { $mount?: (contribution: unknown) => Promise<() => void>; tracespace?: { exchange(request: string): Promise<{ ok: true; value: string } | { ok: false; error: { message?: string } }> }; workspaceFiles?: { [K in keyof WorkspaceFiles]: (...args: Parameters<WorkspaceFiles[K]>) => Promise<{ ok: true; value: Awaited<ReturnType<WorkspaceFiles[K]>> } | { ok: false; error: { message?: string; code?: string } }> } };
  slots: {
    inject(slot: 'main' | 'sidebar.panellist' | 'conversation.session.header.actions' | typeof SESSION_SLOT, setup: () => unknown): unknown;
    register(options: { name: 'main'; key: string; children: Record<typeof SESSION_SLOT, { kind: 'single'; scope: 'session' }> }, component: ComponentType<MainSeatProps>): unknown;
    register(options: { name: typeof SESSION_SLOT }, component: ComponentType<SessionSeatProps>): unknown;
    register(options: { name: 'conversation.session.header.actions'; id: string; order: number }, component: ComponentType<{ sessionId: string }>): unknown;
    register(options: { name: 'sidebar.panellist'; id: string; label: string; order: number }, component: ComponentType): unknown;
  };
}
