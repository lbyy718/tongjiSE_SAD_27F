import type { HostSessions } from './host-contract';
import { addRun, type Run, type WorkspaceRepo } from './workspace';

/** Keep a successful DSH creation recoverable if the subsequent local write fails. */
export function runController(repo: WorkspaceRepo, sessions: HostSessions) {
  let busy = false;
  let pending: Omit<Run, 'observations'> | undefined;
  return {
    get busy() { return busy; },
    get pending() { return pending !== undefined; },
    async start(versionId?: string) {
      if (busy) throw new Error('正在创建运行，请稍候。');
      busy = true;
      try {
        const data = repo.read();
        if (!pending) {
          if (!versionId || !data.versions.some((version) => version.id === versionId)) {
            throw new Error('请先保存有效的方案版本。');
          }
          const id = crypto.randomUUID();
          let sessionId: string;
          try { sessionId = await sessions.create(); }
          catch { throw new Error('DSH 未能创建会话。请检查宿主连接后重试；本次未写入运行记录。'); }
          pending = { id, versionId, sessionId, createdAt: new Date().toISOString() };
        }
        const entry = pending;
        const next = repo.update((current) => addRun(current, entry));
        pending = undefined;
        return { data: next, runId: entry.id };
      } finally {
        busy = false;
      }
    },
  };
}

export type RunController = ReturnType<typeof runController>;
