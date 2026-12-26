import type { ComponentType, ReactNode } from 'react';

/** Host surface used by TraceSpace; verified against DSH Desktop 0.3.0-rc.4 runtime. */
export interface SessionFaceApi {
  rename(title: string): Promise<{ ok: boolean; error?: { message?: string } }>;
  prompt?(
    content: Array<{ type: 'text'; text: string }>,
    mode: 'queue' | 'steer',
    signal?: AbortSignal,
  ): Promise<{ ok: boolean; error?: { message?: string } }>;
  loadThrough?(seq: number): Promise<void>;
  getSnapshot?(): SessionSnapshot;
}

export interface SessionReference {
  readonly sessionId: string;
  readonly ready: Promise<unknown>;
  readonly binding?: { session: SessionFaceApi };
  release(): void;
}

export interface HostSessions {
  readonly list?: {
    getSnapshot(): {
      ids: readonly string[];
      byId: Readonly<Record<string, { retainedBy?: Readonly<Record<string, number | undefined>>; title?: string; updatedAt?: number }>>;
    };
    subscribe(listener: () => void): () => void;
  };
  create(options?: { workspaceId: string; cwd: string }): Promise<string>;
  retain(id: string, options: { source: string; facets?: { conversation?: true }; signal: AbortSignal }): SessionReference;
  fork?(opts: {
    sessionId: string;
    atSeq?: number;
    increaseTitle?: boolean;
    onCreated?: (childId: string) => void;
    allowMigration?: boolean;
    origin?: 'side';
  }): Promise<string>;
  binding?(id: string): { session: SessionFaceApi } | undefined;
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

export interface TurnNavigationItem {
  readonly turn: number;
  readonly anchorKey: string;
  readonly prompt: string;
  readonly response: string;
}

export interface ChatTurnRecord {
  readonly turn?: number;
  readonly start?: { seq: number };
  readonly end?: { seq: number };
  readonly data?: ReadonlyMap<string, unknown>;
}

export interface ChatNodeLike {
  readonly kind?: string;
  readonly anchorSeq?: number;
  readonly location?: { kind?: string; turn?: number };
  readonly data?: {
    seq?: number;
    turn?: number;
    messageId?: string;
    text?: string;
    content?: unknown;
    closing?: { finalNode?: { seq?: number; messageId?: string } };
  };
}

export interface ChatSnapshot {
  readonly timeline?: {
    readonly turnOrder?: readonly number[];
    readonly turns?: ReadonlyMap<number, ChatTurnRecord>;
  };
  readonly navigation?: {
    items(): readonly TurnNavigationItem[];
  };
  readonly nodes?: {
    values(): readonly ChatNodeLike[];
    get(key: string): ChatNodeLike | undefined;
  };
}

export type UseChatHook = <T>(select: (snapshot: ChatSnapshot) => T) => T;

export const SESSION_SLOT = 'tracespace.session';

export interface DraftReferenceOccurrence {
  readonly source: string;
  readonly ref: string;
  readonly offset: number;
  readonly length: number;
  readonly label: string;
  readonly clipboardText: string;
  readonly appearance?: 'file' | 'folder' | 'session';
  readonly invalid?: boolean;
}

export interface DraftStructuredInput {
  readonly text: string;
  readonly references: readonly DraftReferenceOccurrence[];
  readonly command?: { readonly token: string };
}

export interface ComposerReferenceInsert {
  readonly ref: string;
  readonly label: string;
  readonly appearance: 'file' | 'session';
  readonly clipboardText: string;
}

export interface SessionInputSnapshot {
  readonly draft: string;
  readonly attachmentIds: readonly string[];
  readonly phase: string;
  readonly claim?: { readonly token: string };
  readonly occurrences?: readonly DraftReferenceOccurrence[];
}

export interface SessionSeatProps {
  sessionId: string;
  useSession: <T>(select: (snapshot: SessionSnapshot) => T) => T;
  useSessionStatus: <T>(select: (snapshot: ReadonlyMap<string, SessionStatus>) => T) => T;
  useChat?: UseChatHook;
  useProjection?: (key: string) => unknown;
  useInput?: <T>(select: (snapshot: SessionInputSnapshot) => T) => T;
  inputActions: {
    captureInsertion(): { start: number; end: number; draftRev: number };
    insertText(text: string, span: ReturnType<SessionSeatProps['inputActions']['captureInsertion']>): boolean;
    setDraft?(draft: string | DraftStructuredInput): void;
  };
  renderFactorySlot(
    name: 'conversation.content',
    props: { variant: 'embedded'; phase: 'active'; hero: false },
    options: { fallback: ReactNode },
  ): ReactNode;
  bridge: {
    context: string;
    observe: (sessionId: string, status: import('./workspace').SessionStatus) => void;
    prepare?: boolean;
    prepared?: () => void;
    registerContextAction?: (action: (() => void) | undefined) => void;
    registerInsertAction?: (action: ((text: string) => boolean) | undefined) => void;
    registerInsertReferenceAction?: (action: ((item: ComposerReferenceInsert) => boolean) | undefined) => void;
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
  watchChanges?(sessionId: string, onChange: () => void): () => void;
}

export interface MainSeatProps {
  SessionProvider: ComponentType<{ session: SessionReference; children: ReactNode }>;
  renderSlot(name: typeof SESSION_SLOT, props: { bridge: SessionSeatProps['bridge'] }): ReactNode;
  renderFactorySlot?(name: 'sidebar.files.tree', props: unknown, options: { fallback: ReactNode }): ReactNode;
}

export interface TurnTailSlotProps {
  sessionId: string;
  turn: number | { kind?: string; turn?: number };
  seq: number;
  openFile?: (path: string) => void;
  useChat?: UseChatHook;
}

export interface UserActionSlotProps {
  sessionId: string;
  messageId: string;
  useChat?: UseChatHook;
}

export interface ChatAsideSlotProps {
  sessionId: string;
  useChat?: UseChatHook;
  useProjection?: (key: string) => unknown;
}

export interface InputTriggerCandidate {
  readonly name: string;
  readonly label?: string;
  readonly description?: string;
  readonly icon?: 'file' | 'folder' | 'session';
  readonly hint?: string;
  readonly section?: string;
  readonly value?: string;
  readonly drill?: boolean;
}

export interface UserTextRuleMatch {
  readonly id: string;
  readonly start: number;
  readonly end: number;
  readonly data: Record<string, unknown>;
}

export interface UserTextRule {
  readonly id: string;
  readonly order: number;
  match(text: string, from: number): UserTextRuleMatch | undefined;
}

export interface InputTriggerPick {
  readonly candidate: InputTriggerCandidate;
  readonly session: { readonly sessionId: string };
  readonly action: 'pick' | 'drill';
}

export interface InputTriggerSource {
  readonly trigger: '/' | '@';
  readonly name: string;
  readonly order?: number;
  readonly showGroupTitle?: boolean;
  candidates(
    session: { readonly sessionId: string },
    req: { readonly query: string; readonly quoted?: boolean; readonly drilled: boolean; readonly signal: AbortSignal },
  ): Promise<readonly InputTriggerCandidate[]>;
  onPick(pick: InputTriggerPick):
    | { readonly insert: { readonly source: string; readonly ref: string; readonly label: string; readonly appearance: 'file' | 'folder' | 'session'; readonly clipboardText: string } }
    | { readonly text: string; readonly continue?: boolean }
    | undefined;
  openReference?(session: { readonly sessionId: string }, reference: { readonly ref: string; readonly appearance?: string }): boolean;
  readonly codec?: {
    clipboardText(ref: string): string;
    serialize(ref: string, signal: AbortSignal): Promise<string>;
  };
}

export interface HostContext {
  sessions: HostSessions;
  get?(key: string): unknown;
  inject?(deps: readonly string[], setup: (ctx: HostContext) => unknown): unknown;
  effect?(setup: () => (() => void)): unknown;
  uiWorkspace?: {
    openSession(sessionId: string): void;
    pickDirectory?(): Promise<string | null>;
  };
  uiConversation?: {
    userText?: {
      register(rule: UserTextRule): () => void;
    };
  };
  inputTriggers?: { registerSource(source: InputTriggerSource): () => void };
  layout?: {
    selectPanel(id: string | null): void;
    toggleSidebar(): void;
    panelInfo?: { getSnapshot(): { activePanelId: string | null }; subscribe(listener: () => void): () => void };
  };
  workspaces?: {
    list: WorkspaceSource;
    create?(input: { path: string }): Promise<HostWorkspace>;
  };
  remote?: {
    $mount?: (contribution: unknown) => Promise<() => void>;
    tracespace?: {
      exchange(request: string): Promise<{ ok: true; value: string } | { ok: false; error: { message?: string } }>;
    };
    workspaceFiles?: {
      list: (
        ...args: Parameters<WorkspaceFiles['list']>
      ) => Promise<{ ok: true; value: Awaited<ReturnType<WorkspaceFiles['list']>> } | { ok: false; error: { message?: string; code?: string } }>;
      read: (
        ...args: Parameters<WorkspaceFiles['read']>
      ) => Promise<{ ok: true; value: Awaited<ReturnType<WorkspaceFiles['read']>> } | { ok: false; error: { message?: string; code?: string } }>;
      changes?: unknown;
    };
  };
  slots: {
    inject(
      slot:
        | 'main'
        | 'sidebar.panellist'
        | 'conversation.session.header.actions'
        | 'conversation.chat.turnTail'
        | 'conversation.chat.user-actions'
        | 'conversation.chat.aside'
        | 'conversation.user.text.node'
        | typeof SESSION_SLOT,
      setup: () => unknown,
    ): unknown;
    register(
      options: { name: 'main'; key: string; children: Record<typeof SESSION_SLOT, { kind: 'single'; scope: 'session' }> },
      component: ComponentType<MainSeatProps>,
    ): unknown;
    register(options: { name: typeof SESSION_SLOT }, component: ComponentType<SessionSeatProps>): unknown;
    register(
      options: { name: 'conversation.session.header.actions'; id: string; order: number },
      component: ComponentType<{ sessionId: string }>,
    ): unknown;
    register(
      options: { name: 'sidebar.panellist'; id: string; label: string; order: number },
      component: ComponentType,
    ): unknown;
    register(
      options: { name: 'conversation.chat.turnTail'; id: string; order: number },
      component: ComponentType<TurnTailSlotProps>,
    ): unknown;
    register(
      options: { name: 'conversation.chat.user-actions'; id: string; order: number },
      component: ComponentType<UserActionSlotProps>,
    ): unknown;
    register(
      options: { name: 'conversation.chat.aside'; id?: string; order?: number },
      component: ComponentType<ChatAsideSlotProps>,
    ): unknown;
    register(
      options: { name: 'conversation.user.text.node'; key: string; priority?: number },
      component: ComponentType<any>,
    ): unknown;
  };
}
