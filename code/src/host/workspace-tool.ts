import { randomUUID } from 'node:crypto';
import type { Context } from '@deepseek-ai/cordis';
import { defineTool } from '@deepseek-ai/dsh-tools';
import {
  applyCommand,
  branchStatusLabel,
  normalizeDocPath,
  type BranchStatus,
  type Command,
} from '../domain';
import { formatUnifiedDiff } from '../diff';
import { createDiskDoc, importFile, inspectDiskStatuses, readDiskFileIfExists, readProject, saveDocEdit, updateProject } from '../project-store';
import { cacheSessionProject, getActiveTurn } from '../session-bridge';
import { resolveSessionCwd } from './project-service';

const AI_ALLOWED_COMMANDS = new Set<Command['type']>([
  'branch.update',
  'branch.layout',
  'branch.attachDoc',
  'branch.detachDoc',
  'branch.setDocLock',
  'branch.toggleStar',
  'branch.updateStarTitle',
  'branch.addCrossRef',
  'branch.removeCrossRef',
  'branch.proposeFork',
  'branch.resolveForkProposal',
]);

function normalizeOptionalPath(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || !raw.trim()) return undefined;
  return normalizeDocPath(raw);
}

export function registerWorkspaceTool(ctx: Context) {
  ctx.tools.register(
    defineTool({
      name: 'tracespace_workspace',
      description: [
        'TraceSpace 分支式对话与文档版本化工作空间工具（人机共治）。支持动作：',
        '- read: 读取当前项目的轻量结构总览（全部分支元数据/锁/标星/轮次计数、文档版本列表与磁盘同步状态，不含大段文档正文；查正文请用 read_branch_turn / diff_doc_versions 或原生文件读取）。',
        '- search_branches: 跨分支按关键词检索分支标题/概要、标星重点、历史轮次摘要与文档所有历史版本。',
        '- read_branch_turn: 读取指定分支（branchId）的概要、锁定文档、标星轮次及轮次快照。',
        '- diff_doc_versions: 对比同一文档两个版本（docId/path + fromVersion + toVersion）的行级差异。',
        '- inspect_lineage: 查看某文档完整版本演进链及哪些分支正在锁定哪个版本。',
        '- update_branch_summary: 更新指定分支（默认当前分支）的 title / summary / status(exploring|adopted|archived)。',
        '- update_star_title: 更新某标星轮次的简短结论标题（如该轮未标星会自动标星）。',
        '- attach_doc: 将工作区已有文件或文档快照（docId/path，可选 versionNumber）挂载并锁定到指定分支（默认当前分支）。',
        '- detach_doc: 将文档（docId/path）从指定分支（默认当前分支）的文档锁中移出（不删硬盘原文件与历史快照）。',
        '- write_or_update_doc: 将文档真实写入工作区硬盘并自动生成不可变快照 v(N+1)，仅更新当前分支版本锁。',
        '- propose_branch_fork: 当讨论偏离主线或适合单独探索时，在当前轮次底部生成一键确认的分叉提议按钮。',
        '- command: 执行允许的轻整理 Command JSON（自动按最新 revision 原子执行，禁止删除分支或伪造会话）。',
        '请勿直接编辑 .tracespace/workspace.json。',
      ].join('\n'),
      parameters: {
        action: {
          type: 'string',
          required: true,
          enum: [
            'read',
            'search_branches',
            'read_branch_turn',
            'diff_doc_versions',
            'inspect_lineage',
            'update_branch_summary',
            'update_star_title',
            'attach_doc',
            'detach_doc',
            'write_or_update_doc',
            'propose_branch_fork',
            'command',
          ],
        },
        query: { type: 'string', description: 'search_branches 的检索关键词。' },
        branchId: { type: 'string', description: '目标分支 ID（省略时默认当前会话绑定的分支）。' },
        docId: { type: 'string', description: '目标文档 ID（也可用 path 定位）。' },
        path: { type: 'string', description: '工作区相对路径，如 docs/plan.md。' },
        title: { type: 'string', description: '分支标题或文档标题。' },
        summary: { type: 'string', description: '分支一句话进展概要。' },
        status: { type: 'string', enum: ['exploring', 'adopted', 'archived'], description: '分支生命周期状态。' },
        turn: { type: 'integer', description: '轮次号（1-based）。' },
        starTitle: { type: 'string', description: '标星轮次的简短结论标题。' },
        fromVersion: { type: 'integer', description: 'diff_doc_versions 起始版本号。' },
        toVersion: { type: 'integer', description: 'diff_doc_versions 目标版本号。' },
        versionNumber: { type: 'integer', description: 'attach_doc 要锁定的文档版本号（省略则默认最新版）。' },
        content: { type: 'string', description: 'write_or_update_doc 的完整文档正文（UTF-8）。' },
        note: { type: 'string', description: '版本演进说明。' },
        suggestedTitle: { type: 'string', description: 'propose_branch_fork 建议的新分支名。' },
        reason: { type: 'string', description: 'propose_branch_fork 建议分叉的原因。' },
        revision: { type: 'integer', description: '已自动忽略，command 动作会自动使用最新 revision。' },
        command: { type: 'string', description: 'command 动作的 JSON 字符串。' },
      },
      output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
      async execute(args, exec) {
        if (!exec.agent) throw new Error('需要所属会话。');
        exec.signal.throwIfAborted();
        const sessionId = exec.agent.session.id;
        const cwd = await resolveSessionCwd(ctx, sessionId);
        const action = String(args.action);

        if (action === 'read') {
          const project = await readProject(cwd);
          const diskStatuses = await inspectDiskStatuses(cwd, project, false);
          cacheSessionProject(project, cwd, diskStatuses);
          const currentBranch = project.branches.find((b) => b.sessionId === sessionId);
          return JSON.stringify({
            schema: project.schema,
            revision: project.revision,
            currentBranchId: currentBranch?.id,
            branches: project.branches.map((b) => ({
              id: b.id,
              title: b.title,
              status: b.status,
              summary: b.summary,
              parentId: b.parentId,
              forkTurn: b.forkTurn,
              forkKind: b.forkKind,
              docLocks: b.docLocks,
              starredTurns: b.starredTurns.map((s) => ({ turn: s.turn, starTitle: s.starTitle })),
              crossRefCount: b.crossRefs.length,
              turnCount: b.turnSnapshots.length,
              updatedAt: b.updatedAt,
            })),
            documents: project.documents.map((d) => ({
              id: d.id,
              path: d.path,
              title: d.title,
              aiGenerated: d.aiGenerated,
              versionCount: d.versions.length,
              latestSavedAt: d.versions.at(-1)?.savedAt,
              latestAuthor: d.versions.at(-1)?.author,
            })),
            diskStatuses: diskStatuses.map((s) => ({
              docId: s.docId,
              path: s.path,
              exists: s.exists,
              matchedVersion: s.matchedVersion,
              latestVersion: s.latestVersion,
            })),
            hint: '以上为轻量总览（不含文档正文）；如需查看某分支轮次或文档差异，请调用 read_branch_turn / diff_doc_versions / inspect_lineage。',
          });
        }

        if (action === 'command') {
          if (!args.command) throw new Error('command 动作需要提供有效的 JSON 命令。');
          const parsedCmd = JSON.parse(String(args.command)) as Command;
          if (!parsedCmd || typeof parsedCmd.type !== 'string' || !AI_ALLOWED_COMMANDS.has(parsedCmd.type)) {
            throw new Error(`AI 工具不允许执行命令 ${String(parsedCmd?.type ?? '(未知)')}，结构性创建/删除分支请由用户在界面确认。`);
          }
          const updated = await updateProject(cwd, (current) =>
            applyCommand(current, parsedCmd, current.revision, 'ai', randomUUID),
          );
          const diskStatuses = await inspectDiskStatuses(cwd, updated, false);
          cacheSessionProject(updated, cwd, diskStatuses);
          return JSON.stringify({ ok: true, revision: updated.revision, commandType: parsedCmd.type });
        }

        const project = await readProject(cwd);
        const currentBranch = project.branches.find((b) => b.sessionId === sessionId);
        let targetBranch = currentBranch;
        if (args.branchId !== undefined && String(args.branchId).trim() !== '') {
          const requestedId = String(args.branchId).trim();
          const found = project.branches.find((b) => b.id === requestedId);
          if (!found) throw new Error(`未找到目标分支：${requestedId}`);
          targetBranch = found;
        }

        if (action === 'search_branches') {
          const q = String(args.query ?? '').trim().toLowerCase();
          if (!q) throw new Error('search_branches 需要提供非空关键词 query。');
          const hits: Array<Record<string, unknown>> = [];
          for (const branch of project.branches) {
            if (branch.title.toLowerCase().includes(q) || branch.summary.toLowerCase().includes(q)) {
              hits.push({
                kind: 'branch',
                branchId: branch.id,
                branchTitle: branch.title,
                status: branchStatusLabel[branch.status],
                summary: branch.summary,
              });
            }
            const starredTurnNums = new Set<number>();
            for (const star of branch.starredTurns) {
              if (
                star.starTitle.toLowerCase().includes(q) ||
                (star.question ?? '').toLowerCase().includes(q) ||
                (star.answer ?? '').toLowerCase().includes(q)
              ) {
                starredTurnNums.add(star.turn);
                hits.push({
                  kind: 'starred_turn',
                  branchId: branch.id,
                  branchTitle: branch.title,
                  turn: star.turn,
                  starTitle: star.starTitle,
                  excerpt: (star.answer || star.question || '').slice(0, 240),
                });
              }
            }
            for (const snap of branch.turnSnapshots) {
              if (starredTurnNums.has(snap.turn)) continue;
              if (
                (snap.question ?? '').toLowerCase().includes(q) ||
                (snap.answer ?? '').toLowerCase().includes(q)
              ) {
                hits.push({
                  kind: 'turn',
                  branchId: branch.id,
                  branchTitle: branch.title,
                  turn: snap.turn,
                  question: snap.question?.slice(0, 160),
                  answer: snap.answer?.slice(0, 240),
                });
              }
            }
          }
          for (const doc of project.documents) {
            const metaHit = doc.path.toLowerCase().includes(q) || doc.title.toLowerCase().includes(q);
            const matchedVersions = doc.versions.filter((v) => v.content.toLowerCase().includes(q));
            if (matchedVersions.length > 0) {
              for (let i = matchedVersions.length - 1; i >= 0; i--) {
                const ver = matchedVersions[i];
                const idx = ver.content.toLowerCase().indexOf(q);
                const start = Math.max(0, idx - 60);
                hits.push({
                  kind: 'document',
                  docId: doc.id,
                  path: doc.path,
                  versionNumber: ver.number,
                  latestVersion: doc.versions.length,
                  excerpt: ver.content.slice(start, start + 240),
                });
              }
            } else if (metaHit) {
              const latest = doc.versions.at(-1);
              hits.push({
                kind: 'document',
                docId: doc.id,
                path: doc.path,
                versionNumber: doc.versions.length,
                latestVersion: doc.versions.length,
                excerpt: (latest?.content ?? '').slice(0, 240),
              });
            }
          }
          return JSON.stringify({ query: args.query, total: hits.length, hits: hits.slice(0, 30) });
        }

        if (action === 'read_branch_turn') {
          if (!targetBranch) throw new Error('未找到目标分支。');
          const lockedDocs = Object.entries(targetBranch.docLocks).map(([docId, version]) => {
            const doc = project.documents.find((d) => d.id === docId);
            return { docId, path: doc?.path, lockedVersion: version, latestVersion: doc?.versions.length };
          });
          const turnNum = typeof args.turn === 'number' ? args.turn : undefined;
          return JSON.stringify({
            branchId: targetBranch.id,
            title: targetBranch.title,
            status: targetBranch.status,
            summary: targetBranch.summary,
            lockedDocs,
            starredTurns: turnNum ? targetBranch.starredTurns.filter((s) => s.turn === turnNum) : targetBranch.starredTurns,
            turnSnapshots: turnNum ? targetBranch.turnSnapshots.filter((t) => t.turn === turnNum) : targetBranch.turnSnapshots,
          });
        }

        if (action === 'diff_doc_versions') {
          const normPath = normalizeOptionalPath(args.path);
          const doc =
            (args.docId ? project.documents.find((d) => d.id === String(args.docId)) : undefined) ??
            (normPath ? project.documents.find((d) => d.path === normPath) : undefined);
          if (!doc) throw new Error('未找到目标文档。');
          const toVerNum = Number(args.toVersion ?? doc.versions.length);
          const fromVerNum = Number(args.fromVersion ?? Math.max(1, toVerNum - 1));
          const vFrom = doc.versions.find((v) => v.number === fromVerNum);
          const vTo = doc.versions.find((v) => v.number === toVerNum);
          if (!vFrom || !vTo) throw new Error('指定的文档版本号不存在。');
          return formatUnifiedDiff(vFrom.content, vTo.content, `${doc.path}@v${fromVerNum}`, `${doc.path}@v${toVerNum}`);
        }

        if (action === 'inspect_lineage') {
          const normPath = normalizeOptionalPath(args.path);
          const doc =
            (args.docId ? project.documents.find((d) => d.id === String(args.docId)) : undefined) ??
            (normPath ? project.documents.find((d) => d.path === normPath) : undefined);
          if (!doc) throw new Error('未找到目标文档。');
          const disk = await readDiskFileIfExists(cwd, doc.path);
          const diskStatus = !disk.exists
            ? { docId: doc.id, path: doc.path, exists: false, latestVersion: doc.versions.length }
            : 'unreadableReason' in disk
              ? { docId: doc.id, path: doc.path, exists: true, latestVersion: doc.versions.length, unreadableReason: disk.unreadableReason }
              : {
                  docId: doc.id,
                  path: doc.path,
                  exists: true,
                  diskSha256: disk.sha256,
                  matchedVersion: doc.versions.find((v) => v.sha256 === disk.sha256)?.number,
                  latestVersion: doc.versions.length,
                };
          const usedByBranches = project.branches
            .filter((b) => b.docLocks[doc.id] !== undefined)
            .map((b) => ({ branchId: b.id, branchTitle: b.title, lockedVersion: b.docLocks[doc.id], status: b.status }));
          return JSON.stringify({
            docId: doc.id,
            path: doc.path,
            diskStatus,
            versions: doc.versions.map((v) => ({
              number: v.number,
              savedAt: v.savedAt,
              author: v.author,
              originKind: v.originKind,
              lineage: v.lineage,
              sha256: v.sha256.slice(0, 12),
            })),
            usedByBranches,
          });
        }

        if (action === 'update_branch_summary') {
          if (!targetBranch) throw new Error('当前会话尚未绑定分支。');
          const updated = await updateProject(cwd, (current) =>
            applyCommand(
              current,
              {
                type: 'branch.update',
                branchId: targetBranch.id,
                title: args.title ? String(args.title) : undefined,
                summary: args.summary !== undefined ? String(args.summary) : undefined,
                status: args.status as BranchStatus | undefined,
              },
              current.revision,
              'ai',
              randomUUID,
            ),
          );
          cacheSessionProject(updated, cwd);
          const nextBranch = updated.branches.find((b) => b.id === targetBranch.id)!;
          return JSON.stringify({ ok: true, branchId: nextBranch.id, title: nextBranch.title, summary: nextBranch.summary, status: nextBranch.status });
        }

        if (action === 'update_star_title') {
          if (!targetBranch) throw new Error('当前会话尚未绑定分支。');
          const turnNum = Number(args.turn);
          const starTitle = String(args.starTitle ?? '').trim();
          if (!Number.isSafeInteger(turnNum) || turnNum < 1 || !starTitle) {
            throw new Error('update_star_title 需要有效的 turn 与 starTitle。');
          }
          const updated = await updateProject(cwd, (current) => {
            const branch = current.branches.find((b) => b.id === targetBranch.id);
            if (!branch) throw new Error('分支不存在。');
            const already = branch.starredTurns.some((s) => s.turn === turnNum);
            return applyCommand(
              current,
              already
                ? { type: 'branch.updateStarTitle', branchId: branch.id, turn: turnNum, starTitle }
                : { type: 'branch.toggleStar', branchId: branch.id, turn: turnNum, starTitle },
              current.revision,
              'ai',
              randomUUID,
            );
          });
          cacheSessionProject(updated, cwd);
          return JSON.stringify({ ok: true, branchId: targetBranch.id, turn: turnNum, starTitle });
        }

        if (action === 'attach_doc') {
          if (!targetBranch) throw new Error('当前会话尚未绑定分支。');
          const normPath = normalizeOptionalPath(args.path);
          const existingDoc =
            (args.docId ? project.documents.find((d) => d.id === String(args.docId)) : undefined) ??
            (normPath ? project.documents.find((d) => d.path === normPath) : undefined);

          let imported: { path: string; title: string; content: string; sha256: string } | undefined;
          if (!existingDoc) {
            if (!normPath) throw new Error('attach_doc 需要提供 docId 或工作区相对路径 path。');
            imported = await importFile(cwd, normPath);
          }

          const updated = await updateProject(cwd, (current) => {
            const branch = current.branches.find((b) => b.id === targetBranch.id);
            if (!branch) throw new Error('目标分支不存在。');
            const doc =
              (args.docId ? current.documents.find((d) => d.id === String(args.docId)) : undefined) ??
              (imported ? current.documents.find((d) => d.path === imported.path) : undefined) ??
              (normPath ? current.documents.find((d) => d.path === normPath) : undefined);
            if (doc) {
              const ver = typeof args.versionNumber === 'number' ? args.versionNumber : doc.versions.length;
              return applyCommand(
                current,
                { type: 'branch.attachDoc', branchId: branch.id, docId: doc.id, versionNumber: ver, kind: 'attach' },
                current.revision,
                'ai',
                randomUUID,
              );
            }
            if (!imported) throw new Error('目标文档不存在。');
            return applyCommand(
              current,
              {
                type: 'doc.create',
                path: imported.path,
                title: imported.title,
                content: imported.content,
                sha256: imported.sha256,
                branchId: branch.id,
                aiGenerated: false,
                originKind: 'user',
                action: 'import',
                note: 'AI 挂载工作区文档',
              },
              current.revision,
              'user',
              randomUUID,
            );
          });
          cacheSessionProject(updated, cwd);
          const finalDoc = updated.documents.find(
            (d) => (args.docId && d.id === String(args.docId)) || d.path === (imported?.path ?? normPath),
          );
          const lockedVersion = finalDoc ? updated.branches.find((b) => b.id === targetBranch.id)?.docLocks[finalDoc.id] : undefined;
          return JSON.stringify({ ok: true, branchId: targetBranch.id, docId: finalDoc?.id, path: finalDoc?.path, lockedVersion });
        }

        if (action === 'detach_doc') {
          if (!targetBranch) throw new Error('当前会话尚未绑定分支。');
          const normPath = normalizeOptionalPath(args.path);
          let detachedDoc: { id: string; path: string } | undefined;
          const updated = await updateProject(cwd, (current) => {
            const branch = current.branches.find((b) => b.id === targetBranch.id);
            if (!branch) throw new Error('目标分支不存在。');
            const doc =
              (args.docId ? current.documents.find((d) => d.id === String(args.docId)) : undefined) ??
              (normPath ? current.documents.find((d) => d.path === normPath) : undefined);
            if (!doc) throw new Error('未找到目标文档，请检查 docId 或 path。');
            detachedDoc = { id: doc.id, path: doc.path };
            return applyCommand(
              current,
              { type: 'branch.detachDoc', branchId: branch.id, docId: doc.id },
              current.revision,
              'ai',
              randomUUID,
            );
          });
          cacheSessionProject(updated, cwd);
          return JSON.stringify({
            ok: true,
            branchId: targetBranch.id,
            docId: detachedDoc?.id,
            path: detachedDoc?.path,
            note: '已从当前分支解除挂载（硬盘原文件与历史快照均已保留）',
          });
        }

        if (action === 'write_or_update_doc') {
          if (!currentBranch) throw new Error('当前会话尚未绑定分支。');
          const content = args.content;
          if (typeof content !== 'string') throw new Error('write_or_update_doc 需要提供文档正文 content。');
          const normPath = normalizeOptionalPath(args.path);
          const turnNum = typeof args.turn === 'number' ? args.turn : getActiveTurn(sessionId);
          const existing =
            (args.docId ? project.documents.find((d) => d.id === String(args.docId)) : undefined) ??
            (normPath ? project.documents.find((d) => d.path === normPath) : undefined);

          let updated;
          if (existing) {
            updated = await saveDocEdit(cwd, {
              docId: existing.id,
              branchId: currentBranch.id,
              content,
              writeToDisk: true,
              turn: turnNum,
              author: 'ai',
              note: args.note ? String(args.note) : 'AI 生成并升版文档',
            });
          } else {
            if (!normPath) throw new Error('新建文档需要提供相对路径 path。');
            updated = await createDiskDoc(cwd, {
              path: normPath,
              title: args.title ? String(args.title) : undefined,
              content,
              branchId: currentBranch.id,
              turn: turnNum,
              author: 'ai',
              note: args.note ? String(args.note) : 'AI 新建并落盘文档',
            });
          }
          cacheSessionProject(updated, cwd);
          const finalDoc = updated.documents.find((d) => (existing ? d.id === existing.id : d.path === normPath));
          if (!finalDoc) throw new Error('文档写入后未能定位快照记录。');
          const lockedVersion = updated.branches.find((b) => b.id === currentBranch.id)?.docLocks[finalDoc.id] ?? finalDoc.versions.length;
          return JSON.stringify({
            ok: true,
            docId: finalDoc.id,
            path: finalDoc.path,
            version: lockedVersion,
            totalVersions: finalDoc.versions.length,
            branchId: currentBranch.id,
          });
        }

        if (action === 'propose_branch_fork') {
          if (!currentBranch) throw new Error('当前会话尚未绑定分支。');
          const rawTurn = args.turn ?? getActiveTurn(sessionId) ?? Math.max(1, currentBranch.turnSnapshots.at(-1)?.turn ?? 1);
          const turnNum = Number(rawTurn);
          if (!Number.isSafeInteger(turnNum) || turnNum < 1) {
            throw new Error('propose_branch_fork 需要大于等于 1 的整数 turn。');
          }
          const suggestedTitle = String(args.suggestedTitle ?? '').trim();
          const reason = String(args.reason ?? '').trim();
          if (!suggestedTitle || !reason) throw new Error('propose_branch_fork 需要 suggestedTitle 和 reason。');
          const updated = await updateProject(cwd, (current) =>
            applyCommand(
              current,
              {
                type: 'branch.proposeFork',
                branchId: currentBranch.id,
                turn: turnNum,
                suggestedTitle,
                reason,
              },
              current.revision,
              'ai',
              randomUUID,
            ),
          );
          cacheSessionProject(updated, cwd);
          return JSON.stringify({ ok: true, branchId: currentBranch.id, turn: turnNum, suggestedTitle, reason });
        }

        throw new Error(`不支持的操作：${action}`);
      },
      presentCall: (args) => ({
        card: 'generic',
        title: `TraceSpace · ${String(args?.action ?? '工作空间')}`,
        kind: 'other',
      }),
    }),
  );
}
