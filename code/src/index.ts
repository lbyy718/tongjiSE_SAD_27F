import { Service, type Context } from '@deepseek-ai/cordis';
import { bindTypertRemote, type RemoteInvocation } from '@deepseek-ai/dsh-typert-protocol';
import { defineTool } from '@deepseek-ai/dsh-tools';
import { projectRemote } from './remote';
import { changeProject, importFile, readProject, updateProject } from './project-store';
import { applyCommand, MEMBER_ROLES, type MemberRole, type Command } from './domain';
import { bindSession, cacheSessionProject, installSessionBridge, stageSession } from './session-bridge';

export const name = 'tracespace';
export const inject = ['typert', 'tools', 'sessions', 'sessionPersistence', 'systemPrompt'];
import type {} from '@deepseek-ai/dsh-typert-registry';
import type {} from '@deepseek-ai/dsh-session-persistence';
type Host = Context;
interface Request { sessionId: string; action: 'read' | 'command' | 'import' | 'bind' | 'stage'; revision?: number; command?: Command; planId?: string; paths?: string[]; role?: MemberRole }

async function exchange(ctx: Host, request: Request, author: 'user' | 'ai') {
  if (!request || typeof request.sessionId !== 'string') throw new Error('缺少会话身份。');
  const sessionId = request.sessionId as Parameters<Host['sessions']['get']>[0];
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
    const snapshots = await Promise.all(request.paths.map((path) => importFile(cwd, path)));
    const role = request.role ?? 'reference';
    if (!MEMBER_ROLES.includes(role)) throw new Error('导入用途无效。');
    project = await updateProject(cwd, (current) => {
      if (current.revision !== request.revision) throw new Error('工作空间已变化，请刷新后重试。');
      let next = current;
      const act = (command: Command) => { next = applyCommand(next, command, next.revision, author); };
      for (const snapshot of snapshots) {
        const plan = next.plans.find((item) => item.id === request.planId);
        if (!plan) throw new Error('方案不存在。');
        const block = next.blocks.find((item) => ['file', 'material'].includes(item.kind) && item.versions.at(-1)?.path === snapshot.path);
        let blockId: string;
        if (block) {
          blockId = block.id;
          if (!plan.members.some((item) => item.blockId === blockId)) act({ type: 'member.set', planId: plan.id, blockId, versionId: block.versions.at(-1)!.id });
          const selected = next.plans.find((item) => item.id === plan.id)!.members.find((item) => item.blockId === blockId)!;
          if (block.versions.find((item) => item.id === selected.versionId)?.content !== snapshot.content) act({ type: 'block.save', planId: plan.id, blockId, ...snapshot });
        } else {
          act({ type: 'block.create', planId: plan.id, kind: 'file', ...snapshot });
          blockId = next.blocks.at(-1)!.id;
        }
        act({ type: 'member.classify', planId: plan.id, blockId, role, categoryId: plan.members.find((item) => item.blockId === blockId)?.categoryId });
      }
      return next;
    });
  } else if (request.action === 'stage' && author === 'user') {
    project = await stageSession(cwd, request.sessionId, request.planId);
  } else if (request.action === 'bind' && author === 'user') {
    if (!request.planId) throw new Error('缺少关联方案。');
    project = await bindSession(cwd, request.sessionId, request.planId);
  } else throw new Error('不支持的项目操作。');
  cacheSessionProject(project);
  return { project, location: `${cwd.replace(/[\\/]$/, '')}/.tracespace/workspace.json` };
}

class TraceSpaceService extends Service {
  readonly typertRemote = bindTypertRemote(this, 'tracespace');
  constructor(ctx: Host) { super(ctx, 'tracespace'); }
  async exchange(raw: string): Promise<string> {
    const invocation = this.ctx.invocation as RemoteInvocation | undefined;
    if (invocation && invocation.peer.principal.kind !== 'owner') throw new Error('对象工作空间首版仅允许本机所有者访问。');
    return JSON.stringify(await exchange(this.ctx as Host, JSON.parse(raw) as Request, 'user'));
  }
}

export function apply(ctx: Host): void {
  new TraceSpaceService(ctx);
  installSessionBridge(ctx);
  ctx.effect(() => ctx.typert.register({ package: 'dsh-tracespace', face: 'host', schemas: [], invocations: projectRemote.descriptors, model: { services: [], events: [], objects: [] } }));
  ctx.tools.register(defineTool({
    name: 'tracespace_workspace',
    description: 'Read and manage the TraceSpace object workspace for the CURRENT session project. Read first to get revision and object/plan IDs. Content kinds: file, text, rule; legacy kinds remain readable. Roles belong to plan members: reference, target, result, note. Create project categories with {"type":"category.create","title":"Decision"}, then set a member role/category with {"type":"member.classify","planId":"...","blockId":"...","role":"target","categoryId":"..."}. Models, actual tools and permissions are managed by DSH. Each block.save creates an immutable content version; member.set selects a version; relation.add uses reference/modify/produce; plan.save freezes a combination; plan.fork derives from a saved combination. Use command JSON matching the operation. GUI observes these same saved changes. No source file is overwritten. Do not edit .tracespace/workspace.json directly.',
    parameters: {
      action: { type: 'string', required: true, enum: ['read', 'command', 'import'] },
      revision: { type: 'integer', description: 'Required for mutations: revision returned by the latest read.' },
      command: { type: 'string', description: 'JSON command, e.g. {"type":"plan.create","title":"A"}, {"type":"block.create","planId":"...","kind":"instruction","title":"要求","content":"..."}, {"type":"relation.add","planId":"...","source":"block-id","target":"block-id","kind":"reference"}, {"type":"plan.save","planId":"..."}.' },
      planId: { type: 'string', description: 'For importing files into a plan.' },
      paths: { type: 'array', items: { type: 'string' }, description: 'Workspace-relative UTF-8 files discovered with DSH search/read tools; import selected content snapshots or generated files, at most 50. Reimport preserves file identity and creates a new version when content changes.' },
      role: { type: 'string', enum: ['reference', 'target', 'result', 'note'], description: 'Import purpose in this plan, default reference. Use target for files to modify and result for completed output.' },
    },
    output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
    async execute(args, exec) {
      if (!exec.agent) throw new Error('需要所属会话。');
      const sessionId = exec.agent.session.id;
      const request: Request = { sessionId, action: args.action as Request['action'], revision: args.revision, command: args.command ? JSON.parse(args.command) as Command : undefined, planId: args.planId, paths: args.paths, role: args.role as MemberRole | undefined };
      exec.signal.throwIfAborted();
      return JSON.stringify(await exchange(ctx, request, 'ai'));
    },
    presentCall: () => ({ card: 'generic', title: 'TraceSpace 对象与方案', kind: 'other' }),
  }));
}
