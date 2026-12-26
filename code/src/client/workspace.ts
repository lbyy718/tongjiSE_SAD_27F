export type SessionStatus = 'blank' | 'running' | 'waiting' | 'idle' | 'error' | 'unavailable';

export interface WorkspaceRepo {
  read(): unknown;
  update(change: (current: unknown) => unknown): unknown;
}

export function workspaceRepo(): WorkspaceRepo {
  let memory: unknown = {};
  return {
    read: () => memory,
    update(change) {
      memory = change(memory);
      return memory;
    },
  };
}
