import { randomUUID } from 'node:crypto';
import type { Context } from '@deepseek-ai/cordis';
import type {} from '@deepseek-ai/dsh-agent';
import type {} from '@deepseek-ai/dsh-system-prompt';
import { applyCommand, branchContext, type Branch, type Project } from './domain';
import { importFile, readProject, updateProject } from './project-store';

const cache = new Map<string, { project: Project; branch: Branch }>();
const activeTurns = new Map<string, number>();

export function cacheSessionProject(project: Project): void {
  for (const branch of project.branches) {
    cache.set(branch.sessionId, { project, branch });
  }
}

export async function stageSession(
  cwd: string,
  sessionId: string,
  options?: { branchId?: string; parentBranchId?: string; forkTurn?: number; forkAtSeq?: number; forkKind?: 'branch' | 'rewrite'; title?: string },
): Promise<Project> {
  const project = await updateProject(cwd, (current) => {
    if (current.branches.some((item) => item.sessionId === sessionId)) return current;
    const nextPending = [
      ...(current.pendingSessions?.filter((item) => item.sessionId !== sessionId) ?? []),
      { sessionId, ...options },
    ];
    return { ...current, revision: current.revision + 1, pendingSessions: nextPending };
  });
  cacheSessionProject(project);
  return project;
}

export async function prepareTurn(
  cwd: string,
  sessionId: string,
  turn: number,
  questionText: string,
  messageId?: string,
): Promise<Project> {
  const project = await updateProject(cwd, (stored) => {
    let current = stored;
    const pending = current.pendingSessions?.find((item) => item.sessionId === sessionId);
    let branch = current.branches.find((item) => item.sessionId === sessionId);

    if (!branch && pending) {
      const derivedTitle = pending.title?.trim() || questionText.trim().split('\n')[0].slice(0, 60) || '新对话分支';
      current = applyCommand(
        current,
        {
          type: 'branch.create',
          sessionId,
          title: derivedTitle,
          parentId: pending.parentBranchId,
          forkTurn: pending.forkTurn,
          forkAtSeq: pending.forkAtSeq,
          forkKind: pending.forkKind,
        },
        current.revision,
        'user',
        randomUUID,
      );
      branch = current.branches.find((item) => item.sessionId === sessionId);
    }

    if (!branch) return current;
    return applyCommand(
      current,
      {
        type: 'branch.recordTurn',
        branchId: branch.id,
        turn,
        messageId,
        question: questionText.slice(0, 4000) || undefined,
      },
      current.revision,
      'user',
      randomUUID,
    );
  });
  cacheSessionProject(project);
  return project;
}

async function recordToolFileAccess(
  cwd: string,
  sessionId: string,
  kind: 'read' | 'edit' | 'search' | 'other',
  paths: readonly string[],
): Promise<void> {
  if (kind !== 'read' && kind !== 'edit') return;
  const turn = activeTurns.get(sessionId);
  const snapshots: Array<{ path: string; title: string; content: string; sha256: string }> = [];
  for (const filePath of paths.slice(0, 20)) {
    try {
      snapshots.push(await importFile(cwd, filePath));
    } catch {
      // Ignore files outside workspace, binary files, or deleted files.
    }
  }
  if (!snapshots.length) return;

  const project = await updateProject(cwd, (current) => {
    let next = current;
    const branch = next.branches.find((item) => item.sessionId === sessionId);
    if (!branch) return current;

    for (const snap of snapshots) {
      const existing = next.documents.find((doc) => doc.path === snap.path);
      if (kind === 'edit') {
        if (existing) {
          if (existing.versions.at(-1)?.sha256 !== snap.sha256) {
            next = applyCommand(
              next,
              {
                type: 'doc.saveVersion',
                docId: existing.id,
                content: snap.content,
                sha256: snap.sha256,
                branchId: branch.id,
                turn,
                updateBranchLock: true,
                originKind: 'ai',
                action: 'ai-write',
                note: 'AI 工具修改并落盘',
              },
              next.revision,
              'ai',
              randomUUID,
            );
          } else {
            next = applyCommand(
              next,
              {
                type: 'branch.attachDoc',
                branchId: branch.id,
                docId: existing.id,
                versionNumber: existing.versions.length,
                kind: 'read',
                turn,
              },
              next.revision,
              'ai',
              randomUUID,
            );
          }
        } else {
          next = applyCommand(
            next,
            {
              type: 'doc.create',
              path: snap.path,
              title: snap.title,
              content: snap.content,
              sha256: snap.sha256,
              branchId: branch.id,
              turn,
              aiGenerated: true,
              originKind: 'ai',
              action: 'ai-write',
              note: 'AI 工具新建落盘文档',
            },
            next.revision,
            'ai',
            randomUUID,
          );
        }
      } else {
        // kind === 'read'
        if (existing) {
          if (next.branches.find((b) => b.id === branch.id)?.docLocks[existing.id] === undefined) {
            const matched = existing.versions.find((v) => v.sha256 === snap.sha256)?.number ?? existing.versions.length;
            next = applyCommand(
              next,
              {
                type: 'branch.attachDoc',
                branchId: branch.id,
                docId: existing.id,
                versionNumber: matched,
                kind: 'read',
                turn,
              },
              next.revision,
              'ai',
              randomUUID,
            );
          }
        } else {
          next = applyCommand(
            next,
            {
              type: 'doc.create',
              path: snap.path,
              title: snap.title,
              content: snap.content,
              sha256: snap.sha256,
              branchId: branch.id,
              turn,
              aiGenerated: false,
              originKind: 'user',
              action: 'import',
              note: 'AI 读取工作区参考文档',
            },
            next.revision,
            'user',
            randomUUID,
          );
        }
      }
    }
    return next;
  });
  cacheSessionProject(project);
}

export function installSessionBridge(ctx: Context): void {
  ctx.effect(() => () => {
    cache.clear();
    activeTurns.clear();
  });

  ctx.on('agent/pre-step', async ({ agent, messages, turn, signal }, next) => {
    const cwd = agent.session.header.cwd;
    if (!cwd) return next();
    const current = await readProject(cwd);
    cacheSessionProject(current);
    const tracked =
      current.branches.some((b) => b.sessionId === agent.session.id) ||
      current.pendingSessions?.some((p) => p.sessionId === agent.session.id);
    if (!tracked) return next();
    signal.throwIfAborted();
    activeTurns.set(agent.session.id, turn);
    const userMsgs = messages.filter((message) => message.source.kind === 'user');
    const latestUser = userMsgs.at(-1);
    const questionText = userMsgs
      .map((message) => message.content.filter((part) => part.type === 'text').map((part) => part.text).join('\n'))
      .join('\n')
      .trim();
    await prepareTurn(cwd, agent.session.id, turn, questionText, latestUser ? String(latestUser.id) : undefined);
    signal.throwIfAborted();
    return next();
  });

  ctx.on('agent/turn-stopping', async ({ agent, signal }) => {
    const cwd = agent.session.header.cwd;
    const entry = cache.get(agent.session.id);
    if (!cwd || !entry) return;
    signal.throwIfAborted();
    const turn = activeTurns.get(agent.session.id);
    if (turn === undefined) return;
    const project = await updateProject(cwd, (current) => {
      const branch = current.branches.find((b) => b.sessionId === agent.session.id);
      if (!branch) return current;
      return applyCommand(
        current,
        { type: 'branch.recordTurn', branchId: branch.id, turn },
        current.revision,
        'ai',
        randomUUID,
      );
    });
    cacheSessionProject(project);
  });

  ctx.systemPrompt.context({
    name: 'tracespace:branch',
    order: 250,
    interpolate: false,
    text: ({ agent }) => {
      if (!agent) return '';
      const entry = cache.get(agent.session.id);
      if (!entry) return '';
      const ctxText = branchContext(entry.project, entry.branch.id);
      if (!ctxText) return '';
      const guide = [
        '你正在 TraceSpace（分支式对话与文档版本化工作空间）中协助用户探索。',
        '你可以使用 `tracespace_workspace` 工具：',
        '- 只读检索：`search_branches`（跨分支检索标星/对话/文档）、`read_branch_turn`（读分支详情）、`diff_doc_versions`（对比文档版本）、`inspect_lineage`（查文档演进链与各分支使用情况）；',
        '- 轻整理：`update_branch_summary`（更新本分支标题/一句话进展概要/状态）、`update_star_title`（优化标星轮次的简短结论标题）、`attach_doc` / `detach_doc`（挂载或从当前分支移出文档，不删硬盘原文件与历史快照）；',
        '- 文档落盘：`write_or_update_doc`（将新建或修改后的文档真实写入工作区硬盘并自动登记新版本快照，仅更新当前分支版本锁）；',
        '- 分叉提议：`propose_branch_fork`（当发现讨论偏离当前主线或适合另开分支验证时，在回复下方生成一键确认分叉按钮，由用户确认执行）。',
        '注意：若当前分支锁定了某文档的旧版本（如 v1），且下方已提供该锁定快照正文，请优先以锁定快照作为本分支讨论依据。',
      ].join('\n');
      const full = `${guide}\n\n${ctxText}`;
      return full.length > 160000 ? full.slice(0, 160000) : full;
    },
  });

  ctx.on('tools/result', (exec, result) => {
    const session = exec.agent?.session;
    if (!session?.header.cwd || !cache.has(session.id) || result.isError) return undefined;
    if (exec.name === 'tracespace_workspace') return undefined;
    try {
      const tool = ctx.tools.get(exec.name, exec.agent);
      const completed = tool?.presentResult?.(exec.arguments, result);
      const pending = tool?.presentCall?.(exec.arguments);
      let kind: 'read' | 'edit' | 'search' | 'other' =
        pending?.card === 'diff' ? 'edit' : pending?.card === 'generic' ? (pending.kind === 'read' || pending.kind === 'edit' ? pending.kind : 'other') : 'other';
      let paths: string[] = [];
      if (completed?.card === 'read') {
        kind = 'read';
        paths = [completed.path];
      } else if (completed?.card === 'diff') {
        kind = 'edit';
        paths = completed.diffs.map((item) => item.path);
      } else if (completed?.card === 'search') {
        kind = 'search';
        paths = completed.shape === 'paths' ? completed.paths : completed.files.map((item) => item.path);
      } else if (pending && 'locations' in pending) {
        paths = pending.locations?.map((item) => item.path) ?? [];
      }
      if (paths.length && (kind === 'read' || kind === 'edit')) {
        void recordToolFileAccess(session.header.cwd, session.id, kind, [...new Set(paths)]).catch((cause: unknown) =>
          console.error('[TraceSpace] 自动记录文档演进失败', cause),
        );
      }
    } catch (cause) {
      console.error('[TraceSpace] 文件工具结果解析失败', cause);
    }
    return undefined;
  });

  ctx.on('session/event', (session, event) => {
    if (!session.header.cwd || !cache.has(session.id)) return;
    const rawEvent = event as unknown as {
      seq: number;
      type: string;
      data?: {
        turn?: number;
        message?: { id?: string; content?: Array<{ type?: string; text?: string }> };
      };
    };
    if (rawEvent.type === 'turn/end' && typeof rawEvent.data?.turn === 'number') {
      const turnNum = rawEvent.data.turn;
      void updateProject(session.header.cwd, (current) => {
        const branch = current.branches.find((b) => b.sessionId === session.id);
        if (!branch) return current;
        return applyCommand(
          current,
          { type: 'branch.recordTurn', branchId: branch.id, turn: turnNum, seq: rawEvent.seq },
          current.revision,
          'ai',
          randomUUID,
        );
      }).then(cacheSessionProject).catch(() => {});
    }
    if ((rawEvent.type === 'assistant/message' || rawEvent.type === 'model/response') && rawEvent.data?.message?.content) {
      const text = rawEvent.data.message.content
        .filter((p) => p?.type === 'text' && typeof p.text === 'string')
        .map((p) => p.text!)
        .join('\n')
        .trim();
      const turnNum = rawEvent.data.turn ?? activeTurns.get(session.id);
      if (text && typeof turnNum === 'number') {
        void updateProject(session.header.cwd, (current) => {
          const branch = current.branches.find((b) => b.sessionId === session.id);
          if (!branch) return current;
          return applyCommand(
            current,
            {
              type: 'branch.recordTurn',
              branchId: branch.id,
              turn: turnNum,
              seq: rawEvent.seq,
              messageId: rawEvent.data?.message?.id,
              answer: text.slice(0, 4000),
            },
            current.revision,
            'ai',
            randomUUID,
          );
        }).then(cacheSessionProject).catch(() => {});
      }
    }
  });
}
