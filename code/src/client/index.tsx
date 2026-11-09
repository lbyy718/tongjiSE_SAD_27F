import { App } from './App';
import { SessionSeat } from './Conversation';
import { SESSION_SLOT, type HostContext, type MainSeatProps } from './host-contract';
import { runController } from './run-controller';
import { workspaceRepo } from './workspace';

export const inject = ['slots', 'sessions'];

function SidebarIcon() {
  return <span aria-hidden="true">◈</span>;
}

export function apply(ctx: HostContext): void {
  const repo = workspaceRepo(() => window.localStorage);
  const runs = runController(repo, ctx.sessions);
  function MainSeat(seat: MainSeatProps) {
    return <App repo={repo} host={{ sessions: ctx.sessions, runs, seat }} />;
  }
  ctx.slots.inject('main', () => ctx.slots.register({
    name: 'main', key: 'tracespace', children: { [SESSION_SLOT]: { kind: 'single', scope: 'session' } },
  }, MainSeat));
  ctx.slots.inject(SESSION_SLOT, () => ctx.slots.register({ name: SESSION_SLOT }, SessionSeat));
  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
    name: 'sidebar.panellist', id: 'tracespace', label: 'TraceSpace', order: 100,
  }, SidebarIcon));
}
