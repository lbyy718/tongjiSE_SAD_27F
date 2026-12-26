import { randomUUID } from 'node:crypto';
import { isAbsolute, relative } from 'node:path';
import type { Context } from '@deepseek-ai/cordis';
import type {} from '@deepseek-ai/dsh-agent';
import type {} from '@deepseek-ai/dsh-system-prompt';
import { applyCommand, branchContext, type Branch, type DiskDocStatus, type Project } from './domain';
import { importFile, inspectDiskStatuses, readProject, updateProject } from './project-store';
import { extractTraceSpaceRefs, parseTraceSpaceRefUri, resolveTraceSpaceRefContext } from './tracespace-ref';

const cache = new Map<string, { cwd?: string; project: Project; branch: Branch; diskStatuses?: DiskDocStatus[] }>();
const activeTurns = new Map<string, number>();
const sessionMentionRefs = new Map<string, string[]>();
const pendingFileOps = new Map<string, Promise<unknown>>();

export function cacheSessionProject(project: Project, cwd?: string, diskStatuses?: DiskDocStatus[]): void {
  const validSessionIds = new Set(project.branches.map((b) => b.sessionId));
  if (cwd) {
    for (const [sid, entry] of cache.entries()) {
      if (entry.cwd === cwd && !validSessionIds.has(sid)) {
        cache.delete(sid);
        activeTurns.delete(sid);
        sessionMentionRefs.delete(sid);
      }
    }
  }
  for (const branch of project.branches) {
    const prev = cache.get(branch.sessionId);
    cache.set(branch.sessionId, {
      cwd: cwd ?? prev?.cwd,
      project,
      branch,
      diskStatuses: diskStatuses ?? prev?.diskStatuses,
    });
  }
}

export function getActiveTurn(sessionId: string): number | undefined {
  return activeTurns.get(sessionId);
}

function enqueueSessionFileOp(sessionId: string, op: () => Promise<void>): Promise<void> {
  const prev = pendingFileOps.get(sessionId) ?? Promise.resolve();
  const next = prev
    .catch(() => {})
    .then(op)
    .finally(() => {
      if (pendingFileOps.get(sessionId) === next) pendingFileOps.delete(sessionId);
    });
  pendingFileOps.set(sessionId, next);
  return next;
}

async function flushSessionFileOps(sessionId: string): Promise<void> {
  const pending = pendingFileOps.get(sessionId);
  if (pending) {
    await pending.catch(() => {});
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
  cacheSessionProject(project, cwd);
  return project;
}

export async function prepareTurn(
  cwd: string,
  sessionId: string,
  turn: number,
  questionText: string,
  messageId?: string,
): Promise<Project> {
  const sentMentions = extractTraceSpaceRefs(questionText);
  const project = await updateProject(cwd, (stored) => {
    let current = stored;
    const pending = current.pendingSessions?.find((item) => item.sessionId === sessionId);
    let branch = current.branches.find((item) => item.sessionId === sessionId);

    if (!branch && pending) {
      const derivedTitle = pending.title?.trim() || questionText.trim().split('\n')[0].slice(0, 60) || '新对话分支';
      let inheritedLocks: Record<string, number> | undefined;
      if (pending.parentBranchId) {
        const parent = current.branches.find((b) => b.id === pending.parentBranchId);
        if (parent) {
          if (pending.forkKind === 'rewrite' && pending.forkTurn === 1) {
            inheritedLocks = {};
          } else if (pending.forkTurn !== undefined) {
            const snapTurn = pending.forkKind === 'rewrite' ? pending.forkTurn - 1 : pending.forkTurn;
            const snap = parent.turnSnapshots.find((t) => t.turn === snapTurn);
            inheritedLocks = snap ? { ...snap.docLocks } : { ...parent.docLocks };
          }
        }
      }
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
          docLocks: inheritedLocks,
        },
        current.revision,
        'user',
        randomUUID,
      );
      branch = current.branches.find((item) => item.sessionId === sessionId);
    }

    if (!branch) return current;
    current = applyCommand(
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

    // Record cross-branch references only when actually sent in a user message
    for (const mention of sentMentions) {
      const parsed = parseTraceSpaceRefUri(mention.ref);
      if (!parsed || parsed.kind === 'doc') continue;
      if (parsed.branchId === branch.id) continue;
      if (!current.branches.some((b) => b.id === parsed.branchId)) continue;
      const isTurn = parsed.kind === 'star' || parsed.kind === 'turn';
      current = applyCommand(
        current,
        {
          type: 'branch.addCrossRef',
          branchId: branch.id,
          targetBranchId: parsed.branchId,
          kind: isTurn ? 'turn' : parsed.kind,
          turn: isTurn ? parsed.turn : undefined,
          label: mention.label,
        },
        current.revision,
        'user',
        randomUUID,
      );
    }
    return current;
  });
  const diskStatuses = await inspectDiskStatuses(cwd, project, false).catch(() => undefined);
  cacheSessionProject(project, cwd, diskStatuses);
  return project;
}

function toWorkspaceRelative(cwd: string, rawPath: string): string {
  const trimmed = rawPath.trim();
  if (!trimmed) return trimmed;
  if (isAbsolute(trimmed)) {
    return relative(cwd, trimmed).replace(/\\/g, '/');
  }
  return trimmed;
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
  for (const rawPath of paths.slice(0, 20)) {
    const relPath = toWorkspaceRelative(cwd, rawPath);
    if (!relPath || relPath.startsWith('..')) continue;
    try {
      snapshots.push(await importFile(cwd, relPath));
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
  cacheSessionProject(project, cwd);
}

export function installSessionBridge(ctx: Context): void {
  ctx.effect(() => () => {
    cache.clear();
    activeTurns.clear();
    sessionMentionRefs.clear();
    pendingFileOps.clear();
  });

  ctx.on('agent/pre-step', async ({ agent, messages, turn, signal }, next) => {
    const cwd = agent.session.header.cwd;
    if (!cwd) return next();
    const current = await readProject(cwd);
    const diskStatuses = await inspectDiskStatuses(cwd, current, false).catch(() => undefined);
    cacheSessionProject(current, cwd, diskStatuses);
    const tracked =
      current.branches.some((b) => b.sessionId === agent.session.id) ||
      current.pendingSessions?.some((p) => p.sessionId === agent.session.id);
    if (!tracked) return next();
    signal.throwIfAborted();
    activeTurns.set(agent.session.id, turn);
    const userMsgs = messages.filter((message) => message.source.kind === 'user');
    const latestUser = userMsgs.at(-1);
    const allUserText = userMsgs
      .map((message) => message.content.filter((part) => part.type === 'text').map((part) => part.text).join('\n'))
      .join('\n')
      .trim();
    const latestUserText = latestUser
      ? latestUser.content.filter((part) => part.type === 'text').map((part) => part.text).join('\n').trim()
      : allUserText;

    // Only refresh mention refs when this step carries user messages;
    // subsequent steps in the same turn (after tool calls) receive messages: [] and MUST preserve Step 1 refs.
    if (userMsgs.length > 0) {
      const refs = extractTraceSpaceRefs(allUserText).map((item) => item.ref);
      if (refs.length > 0) sessionMentionRefs.set(agent.session.id, refs);
      else sessionMentionRefs.delete(agent.session.id);
    }

    await prepareTurn(cwd, agent.session.id, turn, latestUserText, latestUser ? String(latestUser.id) : undefined);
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
    await flushSessionFileOps(agent.session.id);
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
    cacheSessionProject(project, cwd);
  });

  ctx.systemPrompt.context({
    name: 'tracespace:branch',
    order: 250,
    interpolate: false,
    text: ({ agent }) => {
      if (!agent) return '';
      const entry = cache.get(agent.session.id);
      if (!entry) return '';
      const ctxText = branchContext(entry.project, entry.branch.id, entry.diskStatuses);
      if (!ctxText) return '';
      const guide = [
        '你正在 TraceSpace（分支式对话与文档版本化工作空间）中协助用户探索。',
        '你可以使用 `tracespace_workspace` 工具：',
        '- 只读检索：`read`（轻量工作区总览）、`search_branches`（跨分支检索标星/对话/文档及历史版本）、`read_branch_turn`（读分支详情）、`diff_doc_versions`（对比文档版本）、`inspect_lineage`（查文档演进链与各分支使用情况）；',
        '- 轻整理：`update_branch_summary`（更新本分支标题/一句话进展概要/状态）、`update_star_title`（优化标星轮次的简短结论标题）、`attach_doc` / `detach_doc`（挂载或从当前分支移出文档，不删硬盘原文件与历史快照）；',
        '- 文档落盘：`write_or_update_doc`（将新建或修改后的文档真实写入工作区硬盘并自动登记新版本快照，仅更新当前分支版本锁）；',
        '- 分叉提议：`propose_branch_fork`（当发现讨论偏离当前主线或适合另开分支验证时，在回复下方生成一键确认分叉按钮，由用户确认执行）。',
        '注意：若当前分支锁定了某文档的旧版本（如 v1）或磁盘发生外部变更，下方已提供该锁定快照正文，请优先以锁定快照作为本分支讨论依据。',
      ].join('\n');
      const refs = sessionMentionRefs.get(agent.session.id) ?? [];
      let refSection = '';
      if (refs.length > 0) {
        const blocks: string[] = [];
        let total = 0;
        let dropped = 0;
        for (const ref of refs) {
          const resolved = resolveTraceSpaceRefContext(entry.project, ref);
          if (!resolved) continue;
          if (total + resolved.length > 60000) {
            dropped += 1;
            continue;
          }
          blocks.push(resolved);
          total += resolved.length;
        }
        if (dropped > 0) {
          blocks.push(`<!-- 其余 ${dropped} 项 @ 引用因超过 60000 字符上限未展开，可用 tracespace_workspace 按需查阅 -->`);
        }
        if (blocks.length > 0) {
          refSection = `\n\n## 用户在对话中通过 @ 引用的 TraceSpace 上下文\n\n${blocks.join('\n\n')}`;
        }
      }
      const full = `${guide}\n\n${ctxText}${refSection}`;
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
        const uniquePaths = [...new Set(paths)];
        void enqueueSessionFileOp(session.id, () =>
          recordToolFileAccess(session.header.cwd!, session.id, kind, uniquePaths),
        ).catch((cause: unknown) => console.error('[TraceSpace] 自动记录文档演进失败', cause));
      }
    } catch (cause) {
      console.error('[TraceSpace] 文件工具结果解析失败', cause);
    }
    return undefined;
  });

  ctx.on('session/event', (session, event) => {
    if (!session.header.cwd || !cache.has(session.id)) return;
    const cwd = session.header.cwd;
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
      sessionMentionRefs.delete(session.id);
      void flushSessionFileOps(session.id)
        .then(() =>
          updateProject(cwd, (current) => {
            const branch = current.branches.find((b) => b.sessionId === session.id);
            if (!branch) return current;
            return applyCommand(
              current,
              { type: 'branch.recordTurn', branchId: branch.id, turn: turnNum, seq: rawEvent.seq },
              current.revision,
              'ai',
              randomUUID,
            );
          }),
        )
        .then((project) => cacheSessionProject(project, cwd))
        .catch(() => {});
    }
    if ((rawEvent.type === 'assistant/message' || rawEvent.type === 'model/response') && rawEvent.data?.message?.content) {
      const text = rawEvent.data.message.content
        .filter((p) => p?.type === 'text' && typeof p.text === 'string')
        .map((p) => p.text!)
        .join('\n')
        .trim();
      const turnNum = rawEvent.data.turn ?? activeTurns.get(session.id);
      if (text && typeof turnNum === 'number') {
        void flushSessionFileOps(session.id)
          .then(() =>
            updateProject(cwd, (current) => {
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
            }),
          )
          .then((project) => cacheSessionProject(project, cwd))
          .catch(() => {});
      }
    }
  });
}
