import type { Context } from '@deepseek-ai/cordis';
import type {} from '@deepseek-ai/dsh-agent';
import type {} from '@deepseek-ai/dsh-system-prompt';
import { applyCommand, planContext, type FileAccess, type Project, type SessionTask, type TaskEvent, type TaskMessage } from './domain';
import { readProject, updateProject } from './project-store';

const cache = new Map<string, { project: Project; task: SessionTask }>();
export function cacheSessionProject(project: Project): void {
  for (const task of project.sessions ?? []) cache.set(task.sessionId, { project, task });
}
export async function bindSession(cwd: string, sessionId: string, planId: string): Promise<Project> {
  const project = await updateProject(cwd, (current) => {
    if (!current.plans.some((plan) => plan.id === planId)) throw new Error('关联方案不存在。');
    const existing = current.sessions?.find((task) => task.sessionId === sessionId);
    if (existing) {
      if (existing.planId !== planId) throw new Error('会话已经关联其他方案。');
      return current;
    }
    return { ...current, revision: current.revision + 1, sessions: [...current.sessions ?? [], { sessionId, planId, messages: [], turns: [], events: [] }] };
  });
  cacheSessionProject(project);
  return project;
}
export async function stageSession(cwd: string, sessionId: string, planId?: string): Promise<Project> {
  return updateProject(cwd, (current) => {
    if (current.sessions?.some((item) => item.sessionId === sessionId)) return current;
    if (planId && !current.plans.some((item) => item.id === planId)) throw new Error('关联方案不存在。');
    const pending = current.pendingSessions?.find((item) => item.sessionId === sessionId);
    if (pending && pending.planId === planId) return current;
    return { ...current, revision: current.revision + 1, pendingSessions: [...current.pendingSessions?.filter((item) => item.sessionId !== sessionId) ?? [], { sessionId, planId }] };
  });
}
export async function prepareTurn(cwd: string, sessionId: string, turn: number, messages: TaskMessage[]): Promise<Project> {
  const project = await updateProject(cwd, (stored) => {
    let current = stored;
    const pending = current.pendingSessions?.find((item) => item.sessionId === sessionId);
    if (pending && !current.sessions?.some((item) => item.sessionId === sessionId)) {
      let planId = pending.planId;
      if (!planId) {
        const title = messages.find((item) => item.text.trim())?.text.trim().split('\n')[0].slice(0, 100) || '新任务';
        current = applyCommand(current, { type: 'plan.create', title }, current.revision, 'user');
        planId = current.plans.at(-1)!.id;
      }
      current = { ...current, revision: current.revision + 1, pendingSessions: current.pendingSessions?.filter((item) => item.sessionId !== sessionId), sessions: [...current.sessions ?? [], { sessionId, planId, messages: [], turns: [], events: [] }] };
    }
    const task = current.sessions?.find((item) => item.sessionId === sessionId);
    if (!task) return current;
    const existing = task.turns.find((item) => item.turn === turn);
    if (existing) {
      if (!messages.some((message) => !task.messages.some((item) => item.id === message.id))) return current;
      const updated = structuredClone(current);
      const target = updated.sessions!.find((item) => item.sessionId === sessionId)!;
      for (const message of messages) if (!target.messages.some((item) => item.id === message.id)) {
        target.messages.push(message);
        target.turns.find((item) => item.turn === turn)!.messageIds.push(message.id);
      }
      updated.revision++;
      return updated;
    }
    let next = applyCommand(current, { type: 'plan.save', planId: task.planId }, current.revision, 'user');
    next = structuredClone(next);
    const target = next.sessions!.find((item) => item.sessionId === sessionId)!;
    for (const message of messages) if (!target.messages.some((item) => item.id === message.id)) target.messages.push(message);
    const fixed = next.plans.find((item) => item.id === task.planId)!.versions.at(-1)!;
    target.turns.push({ turn, planVersionId: fixed.id, messageIds: messages.map((item) => item.id), at: new Date().toISOString() });
    target.error = undefined;
    next.revision++;
    return next;
  });
  cacheSessionProject(project);
  return project;
}
export async function recordEvent(cwd: string, sessionId: string, event: TaskEvent): Promise<void> {
  const project = await updateProject(cwd, (current) => {
    const task = current.sessions?.find((item) => item.sessionId === sessionId);
    if (!task || task.events.some((item) => item.seq === event.seq)) return current;
    const next = structuredClone(current);
    next.sessions!.find((item) => item.sessionId === sessionId)!.events.push(event);
    return next;
  });
  cacheSessionProject(project);
}
export async function recordAccess(cwd: string, sessionId: string, access: FileAccess): Promise<void> {
  const project = await updateProject(cwd, (current) => {
    const task = current.sessions?.find((item) => item.sessionId === sessionId);
    if (!task || task.accesses?.some((item) => item.callId === access.callId)) return current;
    const next = structuredClone(current);
    const target = next.sessions!.find((item) => item.sessionId === sessionId)!;
    (target.accesses ??= []).push(access);
    return next;
  });
  cacheSessionProject(project);
}
export function installSessionBridge(ctx: Context): void {
  ctx.effect(() => () => cache.clear());
  ctx.on('agent/pre-step', async ({ agent, messages, turn, signal }, next) => {
    const cwd = agent.session.header.cwd;
    if (!cwd) return next();
    const current = await readProject(cwd);
    cacheSessionProject(current);
    if (!current.sessions?.some((task) => task.sessionId === agent.session.id) && !current.pendingSessions?.some((task) => task.sessionId === agent.session.id)) return next();
    signal.throwIfAborted();
    const original = messages.filter((message) => message.source.kind === 'user').map((message) => ({ id: String(message.id), text: message.content.filter((part) => part.type === 'text').map((part) => part.text).join('\n'), at: new Date().toISOString() }));
    await prepareTurn(cwd, agent.session.id, turn, original);
    signal.throwIfAborted();
    return next();
  });
  ctx.on('agent/turn-stopping', async ({ agent, signal }) => {
    const cwd = agent.session.header.cwd;
    const entry = cache.get(agent.session.id);
    if (!cwd || !entry) return;
    signal.throwIfAborted();
    const project = await updateProject(cwd, (current) => applyCommand(current, { type: 'plan.save', planId: entry.task.planId }, current.revision, 'ai'));
    cacheSessionProject(project);
  });
  ctx.systemPrompt.context({
    name: 'tracespace:task', order: 250, interpolate: false,
    text: ({ agent }) => {
      if (!agent) return '';
      const entry = cache.get(agent.session.id);
      if (!entry) return '';
      const plan = entry.project.plans.find((item) => item.id === entry.task.planId)!;
      const turn = entry.task.turns.at(-1);
      const versionId = turn?.planVersionId ?? plan.versions.at(-1)?.id;
      const fixed = versionId ? planContext(entry.project, plan.id, versionId) : '';
      if (fixed.length > 160000) throw new Error('当前方案上下文超过 160000 字符，请减少本次材料。');
      return `TraceSpace 当前任务方案：${plan.id}。直接处理用户任务，使用 DSH 搜索和阅读工作区，自行发现相关文件。用户手选材料是可选的。用 tracespace_workspace 读取 revision，将选定材料和成果导入当前方案，按需要设置 reference（参考资料）/instruction（任务要求）/target（修改目标）/result（成果）/note（补充说明）用途及自定义分类。通过 category.create/category.rename 创建和改名分类，member.classify 修改对象在方案中的用途与分类；member.set 使用已有对象的具体版本，block.copy 创建保留来源的独立副本，replace:true 将当前引用改为副本并保留连线。relation.add 必须指定 label，表达 source 通过该关系对 target 产生作用，例如访谈记录支持要求、要求约束报告；可用支持、约束、提供素材、生成、验证、关联或用户自定义名称，description 补充说明；relation.update 编辑名称或说明，relation.remove 删除关系。使用已有对象与对象间关系是独立操作，界面与这些命令一致。各方案独立采用对象版本，更新某方案时保留其他方案的原版本。每轮探索完成保存方案。工具、模型与审批由 DSH 管理。原始要求已经关联到会话，无需逐句创建提示词卡。导入表示选定内容快照，实际访问另由宿主工具事件记录。\n\n${fixed}`;
    },
  });
  ctx.on('tools/result', (exec, result) => {
    const session = exec.agent?.session;
    if (!session?.header.cwd || !cache.has(session.id) || result.isError) return undefined;
    try {
      const tool = ctx.tools.get(exec.name, exec.agent);
      const completed = tool?.presentResult?.(exec.arguments, result);
      const pending = tool?.presentCall?.(exec.arguments);
      let kind = pending?.card === 'diff' ? 'edit' : pending?.card === 'generic' ? pending.kind ?? 'other' : 'other';
      let paths: string[] = [];
      if (completed?.card === 'read') { kind = 'read'; paths = [completed.path]; }
      else if (completed?.card === 'diff') { kind = 'edit'; paths = completed.diffs.map((item) => item.path); }
      else if (completed?.card === 'search') { kind = 'search'; paths = completed.shape === 'paths' ? completed.paths : completed.files.map((item) => item.path); }
      else if (pending && 'locations' in pending) paths = pending.locations?.map((item) => item.path) ?? [];
      if (paths.length) void recordAccess(session.header.cwd, session.id, { callId: exec.callId, tool: exec.name, kind, paths: [...new Set(paths)], at: new Date().toISOString() }).catch((cause: unknown) => console.error('[TraceSpace] 文件访问记录保存失败', cause));
    } catch (cause) { console.error('[TraceSpace] 文件访问展示契约读取失败', cause); }
    return undefined;
  });
  ctx.on('session/event', (session, event) => {
    if (!session.header.cwd || !cache.has(session.id)) return;
    if (!['tool/call', 'tool/result', 'turn/end', 'request/context'].includes(event.type)) return;
    let reference: TaskEvent = { seq: event.seq, type: event.type };
    if (event.type === 'tool/call') reference = { ...reference, turn: event.data.turn, tool: event.data.name, callId: event.data.callId };
    if (event.type === 'tool/result') reference = { ...reference, turn: event.data.turn, callId: event.data.message.toolCallId, status: event.data.message.isError ? 'error' : 'completed' };
    if (event.type === 'turn/end') reference = { ...reference, turn: event.data.turn, status: event.data.reason.kind };
    void recordEvent(session.header.cwd, session.id, reference).catch((cause: unknown) => {
      const entry = cache.get(session.id);
      if (entry) entry.task.error = cause instanceof Error ? cause.message : String(cause);
      console.error('[TraceSpace] 事件关联保存失败', cause);
    });
  });
}
