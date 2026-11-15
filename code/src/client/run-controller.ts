import type { HostSessions } from './host-contract';
import { addRun, type Run, type WorkspaceRepo } from './workspace';

/** Keep a successful DSH creation recoverable if the subsequent local write fails. */
export function runController(repo: WorkspaceRepo, sessions: HostSessions, rename?: (sessionId: string, title: string) => Promise<void>, bind?: (sessionId: string, versionId: string) => Promise<void>) {
  let busy = false;
  let pending: Omit<Run, 'observations'> | undefined;
  let pendingDraft: import('./workspace').ConversationDraft | undefined;
  return {
    async prepare(workspace: { workspaceId: string; cwd: string }, planId?: string) {
      if (busy) throw new Error('正在准备对话，请稍候。');
      busy = true;
      try {
        const existing = repo.read().conversationDrafts?.find((item) => item.workspaceId === workspace.workspaceId);
        if (existing) return existing;
        if (pendingDraft && pendingDraft.workspaceId !== workspace.workspaceId) throw new Error('请先恢复上一个工作区的待发送对话。');
        pendingDraft ??= { ...workspace, sessionId: await sessions.create(workspace), createdAt: new Date().toISOString(), planId };
        const entry = pendingDraft;
        repo.update((current) => ({ ...current, conversationDrafts: [...current.conversationDrafts ?? [], entry] }));
        pendingDraft = undefined;
        return entry;
      } finally { busy = false; }
    },
    get busy() { return busy; },
    get pending() { return pending !== undefined; },
    async start(versionId?: string, workspace?: { workspaceId: string; cwd: string }, existingSessionId?: string) {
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
          try { sessionId = existingSessionId ?? await sessions.create(workspace); }
          catch { throw new Error('DSH 未能创建会话。请检查宿主连接后重试；本次未写入运行记录。'); }
          pending = { id, versionId, sessionId, createdAt: new Date().toISOString(), ...(workspace ?? {}), contextPrepared: !!bind };
        }
        const entry = pending;
        if (bind) await bind(entry.sessionId, entry.versionId);
        const next = repo.update((current) => addRun(current, entry));
        pending = undefined;
        let warning = '';
        if (rename) {
          const index = next.versions.findIndex((version) => version.id === entry.versionId);
          try { await rename(entry.sessionId, `[TraceSpace] ${next.versions[index].title} · v${index + 1}`); }
          catch { warning = '尝试已保存，会话标题设置失败，可在 DSH 中重命名。'; }
        }
        return { data: next, runId: entry.id, warning };
      } finally {
        busy = false;
      }
    },
  };
}

export type RunController = ReturnType<typeof runController>;
