import { projectContribution } from '../remote';
import { decodeProject, type Command, type DiskDocStatus } from '../domain';
import type { ProjectApi, ProjectResult } from '../project-api';
import { App } from './App';
import { TraceSpaceTurnTail, TraceSpaceUserAction } from './chat-slots';
import { SessionSeat } from './Conversation';
import { SESSION_SLOT, type HostContext, type MainSeatProps } from './host-contract';
import { createTraceSpaceInputTriggerSource } from './input-trigger';
import { runtimeBus } from './runtime-bus';
import brandIcon from './assets/tracespace-icon.png';

export const inject = [
  'slots',
  'sessions',
  'workspaces',
  'remote',
  'remote.workspaceFiles',
  'layout',
  'uiWorkspace',
];

function SidebarIcon() {
  return (
    <img
      src={brandIcon}
      alt=""
      width={16}
      height={16}
      style={{ display: 'block', objectFit: 'contain', borderRadius: 3 }}
    />
  );
}

export function apply(ctx: HostContext): void {
  let mounted: Promise<() => void> | undefined;
  const ready = () =>
    (mounted ??= ctx.remote?.$mount
      ? ctx.remote.$mount(projectContribution)
      : Promise.reject(new Error('宿主业务接口装载不可用。')));
  ctx.effect?.(() => {
    void ready().catch(() => {});
    return () => {
      void mounted?.then((release) => release()).catch(() => {});
    };
  });

  async function exchange(request: object): Promise<ProjectResult> {
    await ready();
    const remote = ctx.get?.('remote.tracespace') as NonNullable<HostContext['remote']>['tracespace'];
    if (!remote) throw new Error('TraceSpace 远程服务尚未就绪。');
    const result = await remote.exchange(JSON.stringify(request));
    if (!result.ok) throw new Error(result.error.message ?? 'TraceSpace 工作空间操作失败');
    const value = JSON.parse(result.value) as {
      project: unknown;
      location: string;
      diskStatuses?: DiskDocStatus[];
      backedUpVersion?: number;
    };
    return {
      project: decodeProject(JSON.stringify(value.project)),
      location: value.location,
      diskStatuses: value.diskStatuses ?? [],
      backedUpVersion: value.backedUpVersion,
    };
  }

  const projectApi: ProjectApi = {
    read: (sessionId) => exchange({ sessionId, action: 'read' }),
    stage: (sessionId, options) => exchange({ sessionId, action: 'stage', ...options }),
    command: (sessionId: string, command: Command, revision: number) =>
      exchange({ sessionId, action: 'command', command, revision }),
    import: (sessionId, branchId, paths, revision) =>
      exchange({ sessionId, action: 'import', branchId, paths, revision }),
    saveDoc: (sessionId, params) => exchange({ sessionId, action: 'saveDoc', ...params }),
    syncDiskDoc: (sessionId, params) => exchange({ sessionId, action: 'syncDiskDoc', ...params }),
    restoreDoc: (sessionId, params) => exchange({ sessionId, action: 'restoreDoc', ...params }),
    createDoc: (sessionId, params) => exchange({ sessionId, action: 'createDoc', ...params }),
  };

  async function renameSession(sessionId: string, title: string) {
    const controller = new AbortController();
    const reference = ctx.sessions.retain(sessionId, { source: 'tracespace', signal: controller.signal });
    try {
      await reference.ready;
      const result = await reference.binding?.session.rename(title);
      if (result && !result.ok) throw new Error(result.error?.message ?? '会话命名失败');
    } finally {
      reference.release();
    }
  }

  async function sendPrompt(sessionId: string, text: string) {
    const controller = new AbortController();
    const reference = ctx.sessions.retain(sessionId, { source: 'tracespace', signal: controller.signal });
    try {
      await reference.ready;
      const promptFn = reference.binding?.session.prompt;
      if (!promptFn) throw new Error('当前宿主版本不支持自动发送改写提问。');
      const result = await promptFn([{ type: 'text', text }], 'queue', controller.signal);
      if (!result.ok) throw new Error(result.error?.message ?? '自动发送新提问失败');
    } finally {
      reference.release();
    }
  }

  function scrollToTurn(sessionId: string, turn: number, seq?: number) {
    const doScroll = () => {
      const container = document.querySelector(`[data-tracespace-session="${CSS.escape(sessionId)}"]`);
      const target = container?.querySelector(`[data-turn-tail="${turn}"]`);
      if (target) {
        target.scrollIntoView({ behavior: 'smooth', block: 'center' });
        target.classList.add('ts-turn-flash');
        window.setTimeout(() => target.classList.remove('ts-turn-flash'), 1200);
        return true;
      }
      return false;
    };
    if (doScroll()) return;
    const liveSession = ctx.sessions.binding?.(sessionId)?.session;
    if (seq !== undefined && liveSession?.loadThrough) {
      void liveSession.loadThrough(seq).then(() => {
        window.setTimeout(() => doScroll(), 120);
      });
    }
  }

  const navigation = new Set<() => void>();
  let requestedSessionId: string | undefined;
  const returns = {
    getSessionId: () => {
      const id = requestedSessionId;
      requestedSessionId = undefined;
      return id;
    },
    subscribe: (listener: () => void) => {
      navigation.add(listener);
      return () => {
        navigation.delete(listener);
      };
    },
  };

  function ReturnToTraceSpace({ sessionId }: { sessionId: string }) {
    if (!runtimeBus.isTrackedSession(sessionId)) return null;
    return (
      <button
        type="button"
        title="返回 TraceSpace 分支画布与文档版本工作台"
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: '5px',
          height: '26px',
          padding: '0 9px',
          borderRadius: '6px',
          border: '1px solid rgba(22, 135, 121, 0.28)',
          background: 'rgba(22, 135, 121, 0.08)',
          color: '#0f6b60',
          fontSize: '12px',
          fontWeight: 500,
          lineHeight: 1,
          cursor: 'pointer',
          whiteSpace: 'nowrap',
        }}
        onClick={() => {
          requestedSessionId = sessionId;
          for (const listener of navigation) listener();
          ctx.layout?.selectPanel('tracespace');
        }}
      >
        <img src={brandIcon} alt="" width={14} height={14} style={{ display: 'block', borderRadius: 2 }} />
        <span>在 TraceSpace 中打开</span>
      </button>
    );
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
    return (
      <App
        host={{
          sessions: ctx.sessions,
          seat,
          projectApi,
          workspaces: ctx.workspaces?.list,
          files,
          returns,
          openNative: (sessionId: string) => ctx.uiWorkspace?.openSession(sessionId),
          toggleSidebar: () => ctx.layout?.toggleSidebar(),
          renameSession,
          sendPrompt,
          scrollToTurn,
        }}
      />
    );
  }

  ctx.slots.inject('main', () =>
    ctx.slots.register(
      {
        name: 'main',
        key: 'tracespace',
        children: { [SESSION_SLOT]: { kind: 'single', scope: 'session' } },
      },
      MainSeat,
    ),
  );
  ctx.slots.inject(SESSION_SLOT, () => ctx.slots.register({ name: SESSION_SLOT }, SessionSeat));
  ctx.slots.inject('sidebar.panellist', () =>
    ctx.slots.register({ name: 'sidebar.panellist', id: 'tracespace', label: 'TraceSpace', order: 100 }, SidebarIcon),
  );
  ctx.slots.inject('conversation.session.header.actions', () =>
    ctx.slots.register(
      { name: 'conversation.session.header.actions', id: 'tracespace.return', order: 100 },
      ReturnToTraceSpace,
    ),
  );

  // DSH 0.3.0-rc.4 native chat slots (strictly scoped to TraceSpace sessions)
  ctx.slots.inject('conversation.chat.turnTail', () =>
    ctx.slots.register({ name: 'conversation.chat.turnTail', id: 'tracespace.turn-tail', order: 20 }, TraceSpaceTurnTail),
  );
  ctx.slots.inject('conversation.chat.user-actions', () =>
    ctx.slots.register({ name: 'conversation.chat.user-actions', id: 'tracespace.rewrite', order: 20 }, TraceSpaceUserAction),
  );

  // Custom multi-granularity `@` source (⭐ starred turns / 📄 doc versions / 🌿 branches)
  ctx.effect?.(() => {
    const triggers = (ctx.get?.('inputTriggers') ?? ctx.inputTriggers) as HostContext['inputTriggers'];
    if (!triggers?.registerSource) return () => {};
    try {
      return triggers.registerSource(createTraceSpaceInputTriggerSource());
    } catch {
      return () => {};
    }
  });
}
