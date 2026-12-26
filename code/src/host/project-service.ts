import { join } from 'node:path';
import { Service, type Context } from '@deepseek-ai/cordis';
import type { RemoteInvocation, TypertGatewayBinding } from '@deepseek-ai/dsh-typert-protocol';
import type {} from '@deepseek-ai/dsh-session-persistence';
import {
  changeProject,
  createDiskDoc,
  inspectDiskStatuses,
  readProject,
  restoreDocVersionToDisk,
  saveDocEdit,
  syncDocFromDisk,
} from '../project-store';
import type { ProjectRequest, ProjectResult } from '../project-api';
import { cacheSessionProject, stageSession } from '../session-bridge';
import { importProjectFiles } from './import-files';

export async function resolveSessionCwd(ctx: Context, sessionIdRaw: string): Promise<string> {
  const sessionId = sessionIdRaw as Parameters<Context['sessions']['get']>[0];
  const header = ctx.sessions.get(sessionId)?.header ?? (await ctx.sessionPersistence.stat(sessionId))?.header;
  if (!header?.cwd) throw new Error('该会话没有项目工作目录。');
  return header.cwd;
}

export async function exchange(ctx: Context, request: ProjectRequest, author: 'user' | 'ai'): Promise<ProjectResult> {
  if (!request || typeof request.sessionId !== 'string') throw new Error('缺少会话身份。');
  const cwd = await resolveSessionCwd(ctx, request.sessionId);
  let project;
  let backedUpVersion: number | undefined;

  if (request.action === 'read') {
    project = await readProject(cwd);
  } else if (request.action === 'command') {
    if (!request.command || !Number.isSafeInteger(request.revision)) throw new Error('缺少命令或预期版本。');
    project = await changeProject(cwd, request.command, request.revision!, author);
  } else if (request.action === 'import') {
    if (!request.branchId || !Array.isArray(request.paths) || !request.paths.length || request.paths.length > 50 || !Number.isSafeInteger(request.revision)) {
      throw new Error('导入需要分支、1–50 个文件和预期版本。');
    }
    project = await importProjectFiles(cwd, request.branchId, request.paths, request.revision!, author);
  } else if (request.action === 'stage' && author === 'user') {
    project = await stageSession(cwd, request.sessionId, {
      branchId: request.branchId,
      parentBranchId: request.parentBranchId,
      forkTurn: request.forkTurn,
      forkAtSeq: request.forkAtSeq,
      forkKind: request.forkKind,
      title: request.title,
    });
  } else if (request.action === 'saveDoc') {
    if (!request.docId || !request.branchId || typeof request.content !== 'string' || !Number.isSafeInteger(request.revision)) {
      throw new Error('保存文档需要文档 ID、分支 ID、正文和预期版本。');
    }
    project = await saveDocEdit(cwd, {
      docId: request.docId,
      branchId: request.branchId,
      content: request.content,
      writeToDisk: request.writeToDisk !== false,
      revision: request.revision!,
      author,
      note: request.note,
    });
  } else if (request.action === 'syncDiskDoc') {
    if (!request.docId || !request.branchId || !Number.isSafeInteger(request.revision)) {
      throw new Error('同步磁盘文档需要文档 ID、分支 ID 和预期版本。');
    }
    project = await syncDocFromDisk(cwd, {
      docId: request.docId,
      branchId: request.branchId,
      revision: request.revision!,
    });
  } else if (request.action === 'restoreDoc') {
    if (!request.docId || !Number.isSafeInteger(request.versionNumber) || !Number.isSafeInteger(request.revision)) {
      throw new Error('恢复文档到硬盘需要文档 ID、版本号和预期版本。');
    }
    const restored = await restoreDocVersionToDisk(cwd, {
      docId: request.docId,
      versionNumber: request.versionNumber!,
      branchId: request.branchId,
      revision: request.revision!,
    });
    project = restored.project;
    backedUpVersion = restored.backedUpVersion;
  } else if (request.action === 'createDoc') {
    if (!request.path || typeof request.content !== 'string' || !Number.isSafeInteger(request.revision)) {
      throw new Error('新建落盘文档需要路径、正文和预期版本。');
    }
    project = await createDiskDoc(cwd, {
      path: request.path,
      title: request.title,
      content: request.content,
      branchId: request.branchId,
      turn: request.turn,
      revision: request.revision!,
      author,
      note: request.note,
    });
  } else {
    throw new Error('不支持的项目操作。');
  }

  const diskStatuses = await inspectDiskStatuses(cwd, project, true);
  cacheSessionProject(project, cwd, diskStatuses);
  return {
    project,
    location: join(cwd, '.tracespace', 'workspace.json'),
    diskStatuses,
    ...(backedUpVersion !== undefined ? { backedUpVersion } : {}),
  };
}

export class TraceSpaceService extends Service {
  readonly typertRemote: TypertGatewayBinding<this>;
  constructor(ctx: Context) {
    super(ctx, 'tracespace');
    this.typertRemote = Object.freeze({ service: this, serviceKey: 'tracespace', namespace: 'tracespace' });
  }
  async exchange(raw: string): Promise<string> {
    let invocation: RemoteInvocation | undefined;
    try { invocation = this.ctx.get('invocation') as RemoteInvocation | undefined; } catch { /* direct unit test call */ }
    if (invocation && invocation.peer.principal.kind !== 'owner') {
      throw new Error('TraceSpace 工作空间仅允许本机所有者访问。');
    }
    return JSON.stringify(await exchange(this.ctx, JSON.parse(raw) as ProjectRequest, 'user'));
  }
}
