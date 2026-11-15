import { useEffect } from 'react';
import { projectContribution } from '../remote';
import { decodeProject, type Command } from '../domain';
import type { ProjectApi } from './ProjectCanvas';
import { App } from './App';
import { SessionSeat } from './Conversation';
import { SESSION_SLOT, type HostContext, type MainSeatProps } from './host-contract';
import { runController } from './run-controller';
import { workspaceRepo } from './workspace';
import brandIcon from './assets/tracespace-icon.png';

export const inject = ['slots', 'sessions', 'workspaces', 'remote', 'remote.workspaceFiles', 'layout', 'uiWorkspace'];

function SidebarIcon() {
  return <img src={brandIcon} alt="" width={16} height={16} style={{ display: 'block', objectFit: 'contain', borderRadius: 3 }} />;
}

export function apply(ctx: HostContext): void {
  const repo = workspaceRepo(() => window.localStorage);
  let mounted: Promise<() => void> | undefined;
  const ready = () => mounted ??= ctx.remote?.$mount ? ctx.remote.$mount(projectContribution) : Promise.reject(new Error('宿主业务接口装载不可用。'));
  ctx.effect?.(() => { void ready().catch(() => {}); return () => { void mounted?.then((release) => release()).catch(() => {}); }; });
  async function exchange(request: object) {
    await ready();
    const remote = ctx.get?.('remote.tracespace') as NonNullable<HostContext['remote']>['tracespace'];
    if (!remote) throw new Error('对象远程服务尚未就绪。');
    const result = await remote.exchange(JSON.stringify(request));
    if (!result.ok) throw new Error(result.error.message ?? '对象工作空间操作失败');
    const value = JSON.parse(result.value) as { project: unknown; location: string };
    return { project: decodeProject(JSON.stringify(value.project)), location: value.location };
  }
  const projectApi: ProjectApi = {
    read: (sessionId) => exchange({ sessionId, action: 'read' }),
    bind: (sessionId, planId) => exchange({ sessionId, action: 'bind', planId }),
    command: (sessionId: string, command: Command, revision: number) => exchange({ sessionId, action: 'command', command, revision }),
    import: (sessionId, planId, paths, revision) => exchange({ sessionId, action: 'import', planId, paths, revision }),
  };
  const navigation = new Set<() => void>();
  let requestedRunId: string | undefined;
  const rename = async (sessionId: string, title: string) => {
    const controller = new AbortController();
    const reference = ctx.sessions.retain(sessionId, { source: 'tracespace', signal: controller.signal });
    try {
      await reference.ready;
      const result = await reference.binding?.session.rename(title);
      if (!result?.ok) throw new Error(result?.error?.message ?? '会话命名失败');
    } finally { reference.release(); }
  };
  const runs = runController(repo, ctx.sessions, rename, async (sessionId, versionId) => {
    const version = repo.read().versions.find((item) => item.id === versionId);
    if (!version?.planId) throw new Error('该输入没有关联对象方案。');
    await projectApi.bind(sessionId, version.planId);
  });
  const returns = {
    getRunId: () => { const id = requestedRunId; requestedRunId = undefined; return id; },
    subscribe: (listener: () => void) => { navigation.add(listener); return () => { navigation.delete(listener); }; },
  };
  function openRun(runId: string) {
    requestedRunId = runId;
    for (const listener of navigation) listener();
    ctx.layout?.selectPanel('tracespace');
  }
  ctx.effect?.(() => {
    const list = ctx.sessions.list;
    const panels = ctx.layout?.panelInfo;
    if (!list || !panels) return () => {};
    let timer: number | undefined;
    const check = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (panels.getSnapshot().activePanelId !== null) return;
        const state = list.getSnapshot();
        const sessionId = state.ids.find((id) => (state.byId[id]?.retainedBy.mainView ?? 0) > 0);
        if (!sessionId) return;
        try { const run = repo.read().runs.find((item) => item.sessionId === sessionId); if (run) openRun(run.id); } catch { return; }
      }, 0);
    };
    const unlist = list.subscribe(check);
    const unpanel = panels.subscribe(check);
    return () => { unlist(); unpanel(); window.clearTimeout(timer); };
  });
  function ReturnToTraceSpace({ sessionId }: { sessionId: string }) {
    let runId: string | undefined;
    try { runId = repo.read().runs.find((run) => run.sessionId === sessionId)?.id; } catch { /* Leave the native conversation available. */ }
    function open() {
      if (!runId) return;
      openRun(runId);
    }
    useEffect(() => {
      if (!runId) return;
      const timer = window.setTimeout(open, 0);
      return () => window.clearTimeout(timer);
    }, [runId]);
    return runId ? <button type="button" onClick={open}>在 TraceSpace 中打开</button> : null;
  }
  const remoteFiles = ctx.remote?.workspaceFiles;
  const files = remoteFiles && {
    async list(...args: Parameters<import('./host-contract').WorkspaceFiles['list']>) {
      const result = await remoteFiles.list(...args);
      if (!result.ok) throw new Error(result.error.message ?? result.error.code ?? '目录读取失败');
      return result.value;
    },
    async read(...args: Parameters<import('./host-contract').WorkspaceFiles['read']>) {
      const result = await remoteFiles.read(...args);
      if (!result.ok) throw new Error(result.error.message ?? result.error.code ?? '文件读取失败');
      return result.value;
    },
  };
  function MainSeat(seat: MainSeatProps) {
    return <App repo={repo} host={{ sessions: ctx.sessions, runs, seat, projectApi, workspaces: ctx.workspaces?.list, files, returns, openNative: (sessionId: string) => ctx.uiWorkspace?.openSession(sessionId), toggleSidebar: () => ctx.layout?.toggleSidebar() }} />;
  }
  ctx.slots.inject('main', () => ctx.slots.register({
    name: 'main', key: 'tracespace', children: { [SESSION_SLOT]: { kind: 'single', scope: 'session' } },
  }, MainSeat));
  ctx.slots.inject(SESSION_SLOT, () => ctx.slots.register({ name: SESSION_SLOT }, SessionSeat));
  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
    name: 'sidebar.panellist', id: 'tracespace', label: 'TraceSpace', order: 100,
  }, SidebarIcon));
  ctx.slots.inject('conversation.session.header.actions', () => ctx.slots.register({ name: 'conversation.session.header.actions', id: 'tracespace.return', order: 100 }, ReturnToTraceSpace));
}
