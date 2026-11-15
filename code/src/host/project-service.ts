import { Service, type Context } from '@deepseek-ai/cordis';
import { bindTypertRemote, type RemoteInvocation } from '@deepseek-ai/dsh-typert-protocol';
import type {} from '@deepseek-ai/dsh-session-persistence';
import { changeProject, readProject } from '../project-store';
import type { ProjectRequest, ProjectResult } from '../project-api';
import { bindSession, cacheSessionProject, stageSession } from '../session-bridge';
import { importProjectFiles } from './import-files';

export async function exchange(ctx: Context, request: ProjectRequest, author: 'user' | 'ai'): Promise<ProjectResult> {
  if (!request || typeof request.sessionId !== 'string') throw new Error('缺少会话身份。');
  const sessionId = request.sessionId as Parameters<Context['sessions']['get']>[0];
  const header = ctx.sessions.get(sessionId)?.header ?? (await ctx.sessionPersistence.stat(sessionId))?.header;
  if (!header?.cwd) throw new Error('该会话没有项目工作目录。');
  const cwd = header.cwd;
  let project;
  if (request.action === 'read') project = await readProject(cwd);
  else if (request.action === 'command') {
    if (!request.command || !Number.isSafeInteger(request.revision)) throw new Error('缺少命令或预期版本。');
    project = await changeProject(cwd, request.command, request.revision!, author);
  } else if (request.action === 'import') {
    if (!request.planId || !Array.isArray(request.paths) || !request.paths.length || request.paths.length > 50 || !Number.isSafeInteger(request.revision)) throw new Error('导入需要方案、1–50 个文件和预期版本。');
    project = await importProjectFiles(cwd, request.planId, request.paths, request.revision!, author, request.role);
  } else if (request.action === 'stage' && author === 'user') {
    project = await stageSession(cwd, request.sessionId, request.planId);
  } else if (request.action === 'bind' && author === 'user') {
    if (!request.planId) throw new Error('缺少关联方案。');
    project = await bindSession(cwd, request.sessionId, request.planId);
  } else throw new Error('不支持的项目操作。');
  cacheSessionProject(project);
  return { project, location: `${cwd.replace(/[\\/]$/, '')}/.tracespace/workspace.json` };
}

export class TraceSpaceService extends Service {
  readonly typertRemote = bindTypertRemote(this, 'tracespace');
  constructor(ctx: Context) { super(ctx, 'tracespace'); }
  async exchange(raw: string): Promise<string> {
    const invocation = this.ctx.invocation as RemoteInvocation | undefined;
    if (invocation && invocation.peer.principal.kind !== 'owner') throw new Error('对象工作空间首版仅允许本机所有者访问。');
    return JSON.stringify(await exchange(this.ctx, JSON.parse(raw) as ProjectRequest, 'user'));
  }
}
