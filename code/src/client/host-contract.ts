import type { ComponentType, ReactNode } from 'react';

/** Narrow surface of the installed DSH 0.2.2-rc.1 browser contracts. */
export interface SessionReference {
  readonly sessionId: string;
  readonly ready: Promise<unknown>;
  release(): void;
}

export interface HostSessions {
  create(): Promise<string>;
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
  inputActions: {
    captureInsertion(): { start: number; end: number; draftRev: number };
    insertText(text: string, span: ReturnType<SessionSeatProps['inputActions']['captureInsertion']>): boolean;
  };
  renderFactorySlot(name: 'conversation.content', props: { variant: 'embedded'; phase: 'active'; hero: false }, options: { fallback: ReactNode }): ReactNode;
  bridge: {
    context: string;
    observe: (sessionId: string, status: import('./workspace').SessionStatus) => void;
  };
}

export interface MainSeatProps {
  SessionProvider: ComponentType<{ session: SessionReference; children: ReactNode }>;
  renderSlot(name: typeof SESSION_SLOT, props: { bridge: SessionSeatProps['bridge'] }): ReactNode;
}

export interface HostContext {
  sessions: HostSessions;
  slots: {
    inject(slot: 'main' | 'sidebar.panellist' | typeof SESSION_SLOT, setup: () => unknown): unknown;
    register(options: { name: 'main'; key: string; children: Record<typeof SESSION_SLOT, { kind: 'single'; scope: 'session' }> }, component: ComponentType<MainSeatProps>): unknown;
    register(options: { name: typeof SESSION_SLOT }, component: ComponentType<SessionSeatProps>): unknown;
    register(options: { name: 'sidebar.panellist'; id: string; label: string; order: number }, component: ComponentType): unknown;
  };
}
