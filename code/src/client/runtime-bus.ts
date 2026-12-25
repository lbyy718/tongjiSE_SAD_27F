import { emptyProject, type CrossRefKind, type DiskDocStatus, type ForkProposal, type Project } from '../domain';

export interface RuntimeBusState {
  project: Project;
  diskStatuses: DiskDocStatus[];
  activeBranchId: string;
  activeSessionId?: string;
  isTraceSpaceActive: boolean;
}

export interface RuntimeBusHandlers {
  forkFromTurn(sessionId: string, turn: number, seq?: number): void;
  requestRewriteAndFork(sessionId: string, messageId: string, originalText: string, prevSeq?: number, turn?: number): void;
  toggleStar(sessionId: string, turn: number, seq?: number, messageId?: string, question?: string, answer?: string): void;
  citeTurn(sessionId: string, turn: number, starTitle?: string, snippet?: string): void;
  openTurnSnapshot(sessionId: string, turn: number): void;
  acceptForkProposal(sessionId: string, proposal: ForkProposal): void;
  dismissForkProposal(sessionId: string, proposalId: string): void;
  recordCrossRef(
    sessionId: string,
    ref: { targetBranchId: string; kind: CrossRefKind; label: string; turn?: number; docId?: string; versionNumber?: number },
  ): void;
  openDocReference(docId: string, versionNumber?: number): void;
  previewReference(ref: string): void;
  jumpToBranchTurn(branchId: string, turn: number, seq?: number): void;
  scrollSessionToTurn(sessionId: string, turn: number, seq?: number): void;
}

let state: RuntimeBusState = {
  project: emptyProject(),
  diskStatuses: [],
  activeBranchId: '',
  isTraceSpaceActive: true,
};

let handlers: Partial<RuntimeBusHandlers> = {};
const listeners = new Set<() => void>();

function notify() {
  for (const listener of listeners) listener();
}

export const runtimeBus = {
  getState(): RuntimeBusState {
    return state;
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  publish(partial: Partial<RuntimeBusState>) {
    state = { ...state, ...partial };
    notify();
  },
  setHandlers(next: Partial<RuntimeBusHandlers>) {
    handlers = { ...handlers, ...next };
  },
  clearHandlers() {
    handlers = {};
  },
  getHandlers(): Partial<RuntimeBusHandlers> {
    return handlers;
  },
  isTrackedSession(sessionId: string): boolean {
    if (!sessionId) return false;
    return (
      state.activeSessionId === sessionId ||
      state.project.branches.some((b) => b.sessionId === sessionId) ||
      Boolean(state.project.pendingSessions?.some((p) => p.sessionId === sessionId))
    );
  },
};
