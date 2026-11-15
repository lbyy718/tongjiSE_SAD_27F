import { planContext, type Project } from '../domain';

export type Draft = Readonly<{ title: string; goal: string; context: string }>;
export type ConversationDraft = Readonly<{ sessionId: string; workspaceId: string; cwd: string; createdAt: string; planId?: string }>;
export type Version = Readonly<Draft & { id: string; savedAt: string; planId?: string; planVersionId?: string; executionContext?: string }>;
export type SessionStatus = 'blank' | 'running' | 'waiting' | 'idle' | 'error' | 'unavailable';
export type Observation = Readonly<{ status: SessionStatus; at: string }>;
export type Run = Readonly<{ id: string; versionId: string; sessionId: string; createdAt: string; observations: readonly Observation[]; workspaceId?: string; cwd?: string; contextPrepared?: boolean }>;
export type Workspace = Readonly<{ schema: 1; versions: readonly Version[]; runs: readonly Run[]; conversationDrafts?: readonly ConversationDraft[] }>;

export const EMPTY_DRAFT: Draft = { title: '', goal: '', context: '' };
export const STORAGE_KEY = 'dsh-tracespace.workspace.v1';
export const FIELD_LIMIT = { title: 100, goal: 4000, context: 8000 } as const;
const OBSERVATION_LIMIT = 100;
const statuses: readonly SessionStatus[] = ['blank', 'running', 'waiting', 'idle', 'error', 'unavailable'];
const empty: Workspace = { schema: 1, versions: [], runs: [] };

export function sameDraft(left: Draft, right: Draft) {
  return left.title === right.title && left.goal === right.goal && left.context === right.context;
}

export function normalizeDraft(draft: Draft): Draft {
  return { title: draft.title.trim(), goal: draft.goal.trim(), context: draft.context.trim() };
}

function validDraft(value: unknown): value is Draft {
  if (!value || typeof value !== 'object') return false;
  const item = value as Record<keyof Draft, unknown>;
  return (Object.keys(FIELD_LIMIT) as (keyof Draft)[]).every((key) => {
    const text = item[key];
    return typeof text === 'string' && text.length <= FIELD_LIMIT[key] && (key === 'context' || !!text.trim());
  });
}

const id = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 256;
const time = (value: unknown): value is string => typeof value === 'string' && Number.isFinite(Date.parse(value));

export function decodeWorkspace(raw: string | null): Workspace {
  if (raw === null) return empty;
  try {
    const value = JSON.parse(raw) as Workspace;
    if (value?.schema !== 1 || !Array.isArray(value.versions) || !Array.isArray(value.runs)) throw new Error();
    const versionIds = new Set<string>();
    const runIds = new Set<string>();
    const sessionIds = new Set<string>();
    for (const item of value.versions as readonly Version[]) {
      if (!validDraft(item) || !id(item.id) || !time(item.savedAt) || versionIds.has(item.id) ||
          (item.planId !== undefined && !id(item.planId)) || (item.planVersionId !== undefined && !id(item.planVersionId)) ||
          (item.executionContext !== undefined && (typeof item.executionContext !== 'string' || item.executionContext.length > 160000))) throw new Error();
      versionIds.add(item.id);
    }
    for (const item of value.runs as readonly Run[]) {
      if (!id(item?.id) || !id(item.sessionId) || !time(item.createdAt) || !versionIds.has(item.versionId) ||
          (item.workspaceId !== undefined && !id(item.workspaceId)) || (item.cwd !== undefined && typeof item.cwd !== 'string') ||
          (item.contextPrepared !== undefined && typeof item.contextPrepared !== 'boolean') ||
          runIds.has(item.id) || sessionIds.has(item.sessionId) || !Array.isArray(item.observations) ||
          item.observations.length > OBSERVATION_LIMIT || !item.observations.every((entry) =>
            entry && statuses.includes(entry.status) && time(entry.at))) throw new Error();
      runIds.add(item.id);
      sessionIds.add(item.sessionId);
    }
    if (value.conversationDrafts !== undefined && !Array.isArray(value.conversationDrafts)) throw new Error();
    const draftWorkspaces = new Set<string>();
    for (const item of value.conversationDrafts ?? []) {
      if (!id(item.sessionId) || sessionIds.has(item.sessionId) || !id(item.workspaceId) || draftWorkspaces.has(item.workspaceId) || typeof item.cwd !== 'string' || !time(item.createdAt) || (item.planId !== undefined && !id(item.planId))) throw new Error();
      sessionIds.add(item.sessionId); draftWorkspaces.add(item.workspaceId);
    }
    return value;
  } catch {
    throw new Error('TraceSpace 本地记录无法读取或版本不兼容。已保留原记录，不会自动覆盖。');
  }
}

export function saveVersion(data: Workspace, draft: Draft, versionId: string, savedAt: string): Workspace {
  const clean = normalizeDraft(draft);
  if (!validDraft(clean)) throw new Error('请填写有效的方案名称与任务目标。');
  if (data.versions.at(-1) && sameDraft(data.versions.at(-1)!, clean)) return data;
  if (!id(versionId) || data.versions.some((version) => version.id === versionId)) throw new Error('版本标识重复或无效。');
  return { ...data, versions: [...data.versions, { ...clean, id: versionId, savedAt }] };
}

export function addRun(data: Workspace, run: Omit<Run, 'observations'>): Workspace {
  const prior = data.runs.find((item) => item.id === run.id);
  if (prior?.sessionId === run.sessionId && prior.versionId === run.versionId) return data;
  if (!id(run.id) || !id(run.sessionId) || prior || data.runs.some((item) => item.sessionId === run.sessionId) ||
      !data.versions.some((version) => version.id === run.versionId)) throw new Error('无法建立唯一的运行与会话关联。');
  return { ...data, runs: [...data.runs, { ...run, observations: [] }] };
}

export function registerStartedConversations(data: Workspace, project: Project): Workspace {
  let next = data;
  for (const pending of data.conversationDrafts ?? []) {
    const task = project.sessions?.find((item) => item.sessionId === pending.sessionId);
    const turn = task?.turns[0];
    const plan = project.plans.find((item) => item.id === task?.planId);
    const fixed = plan?.versions.find((item) => item.id === turn?.planVersionId);
    if (!task || !turn || !plan || !fixed) continue;
    const executionContext = planContext(project, plan.id, fixed.id);
    if (executionContext.length > 160000) throw new Error('方案固定内容过大，请减少本次材料。');
    let version = next.versions.find((item) => item.planVersionId === fixed.id);
    if (!version) {
      version = { id: crypto.randomUUID(), savedAt: fixed.savedAt, title: plan.title.slice(0, FIELD_LIMIT.title), goal: '使用固定对象版本与关系执行任务', context: `${fixed.members.length} 项固定内容 · ${fixed.relations.length} 条关联`, planId: plan.id, planVersionId: fixed.id, executionContext };
      next = { ...next, versions: [...next.versions, version] };
    }
    if (!next.runs.some((item) => item.sessionId === pending.sessionId)) next = addRun(next, { id: crypto.randomUUID(), versionId: version.id, sessionId: pending.sessionId, createdAt: turn.at, workspaceId: pending.workspaceId, cwd: pending.cwd, contextPrepared: true });
    next = { ...next, conversationDrafts: next.conversationDrafts?.filter((item) => item.sessionId !== pending.sessionId) };
  }
  return next;
}

export function observeSession(data: Workspace, runId: string, sessionId: string, status: SessionStatus, at: string): Workspace {
  const item = data.runs.find((run) => run.id === runId && run.sessionId === sessionId);
  if (!item || item.observations.at(-1)?.status === status) return data;
  const updated = { ...item, observations: [...item.observations, { status, at }].slice(-OBSERVATION_LIMIT) };
  return { ...data, runs: data.runs.map((run) => run === item ? updated : run) };
}

export interface WorkspaceRepo {
  read(): Workspace;
  update(change: (current: Workspace) => Workspace): Workspace;
}

/** Only TraceSpace metadata is written. DSH owns transcripts, tool events and approvals. */
export function workspaceRepo(getStorage?: () => Pick<Storage, 'getItem' | 'setItem'>): WorkspaceRepo {
  let memory = empty;
  function read() {
    if (!getStorage) return memory;
    return decodeWorkspace(getStorage().getItem(STORAGE_KEY));
  }
  return {
    read,
    update(change) {
      const current = read();
      const next = change(current);
      if (current === next) return current;
      if (!getStorage) memory = next;
      else {
        try { getStorage().setItem(STORAGE_KEY, JSON.stringify(next)); }
        catch { throw new Error('无法保存 TraceSpace 记录。请检查本地存储是否可用或空间是否充足。'); }
      }
      return next;
    },
  };
}

export function formatContext(version: Version): string {
  if (version.executionContext) return version.executionContext;
  return `【TraceSpace 方案 · ${version.title}】\n任务目标：${version.goal}${version.context ? `\n参考材料与说明：\n${version.context}\n请先使用文件工具读取上面列出的参考文件，再依据其内容完成任务。路径相对于本次会话工作区；读取失败时说明具体文件与原因。` : ''}\n\n请根据上述目标开始。`;
}
