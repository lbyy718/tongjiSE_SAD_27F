import { useMemo, useState, useSyncExternalStore } from 'react';
import { plainExcerpt } from '../domain';
import type {
  ChatAsideSlotProps,
  ChatNodeLike,
  TurnNavigationItem,
  TurnTailSlotProps,
  UserActionSlotProps,
} from './host-contract';
import { runtimeBus } from './runtime-bus';

const EMPTY_NAV: readonly TurnNavigationItem[] = [];

function useBusState() {
  return useSyncExternalStore(runtimeBus.subscribe, runtimeBus.getState, runtimeBus.getState);
}

function extractTurnNumber(turn: unknown): number | undefined {
  if (typeof turn === 'number' && Number.isFinite(turn)) return turn;
  if (turn && typeof turn === 'object') {
    const rec = turn as { turn?: unknown; index?: unknown; number?: unknown };
    if (typeof rec.turn === 'number' && Number.isFinite(rec.turn)) return rec.turn;
    if (typeof rec.index === 'number' && Number.isFinite(rec.index)) return rec.index;
    if (typeof rec.number === 'number' && Number.isFinite(rec.number)) return rec.number;
  }
  return undefined;
}

function extractNodeText(node: ChatNodeLike | undefined): string {
  if (!node?.data) return '';
  if (typeof node.data.text === 'string' && node.data.text.trim()) return node.data.text.trim();
  const content = node.data.content;
  if (typeof content === 'string') return content.trim();
  if (Array.isArray(content)) {
    return content
      .map((part) => (part && typeof part === 'object' && typeof (part as { text?: unknown }).text === 'string' ? (part as { text: string }).text : ''))
      .filter(Boolean)
      .join('\n')
      .trim();
  }
  return '';
}

function IconBranch() {
  return (
    <svg className="ts-slot-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <line x1="6" y1="3" x2="6" y2="15" />
      <circle cx="18" cy="6" r="3" />
      <circle cx="6" cy="18" r="3" />
      <path d="M18 9a9 9 0 0 1-9 9" />
    </svg>
  );
}

function IconStar({ filled }: { filled?: boolean }) {
  return (
    <svg className="ts-slot-ico" viewBox="0 0 24 24" fill={filled ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
    </svg>
  );
}

function IconAt() {
  return (
    <svg className="ts-slot-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="4" />
      <path d="M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-3.92 7.94" />
    </svg>
  );
}

function IconSnapshot() {
  return (
    <svg className="ts-slot-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <polyline points="14 2 14 8 20 8" />
      <circle cx="12" cy="14" r="3" />
      <polyline points="12 12.6 12 14 13 14.6" />
    </svg>
  );
}

function IconRewrite() {
  return (
    <svg className="ts-slot-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.121 2.121 0 1 1 3 3L7 19l-4 1 1-4 12.5-12.5z" />
    </svg>
  );
}

/**
 * Rendered at the bottom of each completed turn inside DSH ChatView.
 * Strictly gated to TraceSpace-tracked sessions so DSH native chat remains untouched.
 */
export function TraceSpaceTurnTail({ sessionId, turn, seq, useChat }: TurnTailSlotProps) {
  const bus = useBusState();
  const turnNum = extractTurnNumber(turn);
  const navItems = useChat?.((snap) => snap.navigation?.items() ?? EMPTY_NAV) ?? EMPTY_NAV;
  if (!turnNum || !bus.isTraceSpaceActive || !runtimeBus.isTrackedSession(sessionId)) return null;

  const branch = bus.project.branches.find((b) => b.sessionId === sessionId);
  if (!branch) return null;

  const star = branch.starredTurns.find((s) => s.turn === turnNum);
  const navItem = navItems.find((item) => item.turn === turnNum);
  const proposals = (branch.forkProposals ?? []).filter(
    (p) => p.turn === turnNum && !p.dismissed && !p.acceptedBranchId,
  );
  const handlers = runtimeBus.getHandlers();

  const [forkBusy, setForkBusy] = useState(false);

  function triggerFork(action: () => unknown) {
    if (forkBusy) return;
    setForkBusy(true);
    void Promise.resolve(action()).finally(() => {
      window.setTimeout(() => setForkBusy(false), 600);
    });
  }

  return (
    <div className="ts-turn-tail-bar" data-ts-turn-bar={turnNum}>
      <div className="ts-turn-tail-actions">
        <button
          type="button"
          className="ts-slot-btn primary"
          disabled={forkBusy}
          title="保留截至本轮的对话与文档版本锁，在探索画布长出新分支"
          onClick={() => triggerFork(() => handlers.forkFromTurn?.(sessionId, turnNum, seq))}
        >
          <IconBranch />
          <span>{forkBusy ? '分叉中…' : '从这里分支'}</span>
        </button>
        <button
          type="button"
          className={`ts-slot-btn ${star ? 'starred' : ''}`}
          title={star ? `已标星：${star.starTitle}（点击取消）` : '标星此轮重点，自动同步到分支详情与边缘导航'}
          onClick={() =>
            handlers.toggleStar?.(sessionId, turnNum, seq, undefined, navItem?.prompt, navItem?.response)
          }
        >
          <IconStar filled={Boolean(star)} />
          <span>{star ? '已标星' : '标星'}</span>
        </button>
        <button
          type="button"
          className="ts-slot-btn"
          title="将本轮插入右侧输入框作为 @ 引用"
          onClick={() => handlers.citeTurn?.(sessionId, turnNum, star?.starTitle, navItem?.response)}
        >
          <IconAt />
          <span>引用此轮</span>
        </button>
        <button
          type="button"
          className="ts-slot-btn"
          title="查看本轮结束时锁定的所有文档快照版本"
          onClick={() => handlers.openTurnSnapshot?.(sessionId, turnNum)}
        >
          <IconSnapshot />
          <span>本轮快照</span>
        </button>
      </div>

      {proposals.map((proposal) => (
        <div key={proposal.id} className="ts-fork-proposal">
          <div className="ts-fork-proposal-text">
            <strong>AI 建议分叉：</strong>
            <span>{proposal.reason}</span>
          </div>
          <div className="ts-fork-proposal-acts">
            <button
              type="button"
              className="ts-slot-btn proposal-accept"
              disabled={forkBusy}
              onClick={() => triggerFork(() => handlers.acceptForkProposal?.(sessionId, { ...proposal, seq: proposal.seq ?? seq }))}
            >
              <IconBranch />
              <span>{forkBusy ? '正在分叉…' : `从第 ${turnNum} 轮新建分支：${proposal.suggestedTitle}`}</span>
            </button>
            <button
              type="button"
              className="ts-slot-btn"
              onClick={() => handlers.dismissForkProposal?.(sessionId, proposal.id)}
            >
              <span>忽略</span>
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * Rendered next to durable user messages inside DSH ChatView: provides "✎ 改写并分支".
 */
export function TraceSpaceUserAction({ sessionId, messageId, useChat }: UserActionSlotProps) {
  const bus = useBusState();
  const navItems = useChat?.((snap) => snap.navigation?.items() ?? EMPTY_NAV) ?? EMPTY_NAV;
  const nodesSnapshot = useChat?.((snap) => snap.nodes);
  const turnsSnapshot = useChat?.((snap) => snap.timeline?.turns);

  if (!bus.isTraceSpaceActive || !runtimeBus.isTrackedSession(sessionId)) return null;

  const nodes = nodesSnapshot?.values?.() ?? [];
  const matched = nodes.find((n) => n?.data?.messageId === messageId);
  const rawPromptText = extractNodeText(matched);
  const directTurn = extractTurnNumber(matched?.location?.turn) ?? extractTurnNumber(matched?.data?.turn);
  const fallbackNavMatch =
    directTurn === undefined && rawPromptText
      ? navItems.find((i) => i.prompt && rawPromptText.startsWith(i.prompt.replace(/…$/, '')))
      : undefined;
  const turnNum = directTurn ?? fallbackNavMatch?.turn;
  const navMatch = turnNum !== undefined ? navItems.find((i) => i.turn === turnNum) : fallbackNavMatch;
  const text = rawPromptText || navMatch?.prompt || '';

  let prevSeq: number | undefined;
  if (turnNum !== undefined && turnNum > 1) {
    if (turnsSnapshot) {
      const prevTurn = turnsSnapshot.get(turnNum - 1);
      prevSeq = prevTurn?.end?.seq;
    }
    if (prevSeq === undefined && matched?.anchorSeq !== undefined && matched.anchorSeq > 1) {
      prevSeq = matched.anchorSeq - 1;
    }
    if (prevSeq === undefined) {
      const branch = bus.project.branches.find((b) => b.sessionId === sessionId);
      prevSeq = branch?.turnSnapshots.find((s) => s.turn === turnNum - 1)?.seq;
    }
  }

  return (
    <button
      type="button"
      className="ts-user-rewrite-btn"
      title="继承该提问之前的历史与文档锁，改写提问开启独立新分支"
      onClick={() =>
        runtimeBus.getHandlers().requestRewriteAndFork?.(
          sessionId,
          messageId,
          text,
          prevSeq,
          turnNum,
        )
      }
    >
      <IconRewrite />
      <span>改写并分支</span>
    </button>
  );
}

/**
 * Unified TraceSpace turn rail mounted directly inside `.ts-native-chat`.
 * Merges live ChatSnapshot.navigation, host turnOutline projection, and persisted TraceSpace turn snapshots.
 * Native TurnNavigator is hidden strictly inside `.ts-native-chat` via scoped CSS.
 */
export function TraceSpaceTurnRail({ sessionId, useChat, useProjection }: ChatAsideSlotProps) {
  const bus = useBusState();
  const navItems = useChat?.((snap) => snap.navigation?.items() ?? EMPTY_NAV) ?? EMPTY_NAV;
  const timelineTurns = useChat?.((snap) => snap.timeline?.turns);
  const rawOutline = useProjection?.('turnOutline');
  const [hoverTurn, setHoverTurn] = useState<number | null>(null);

  const branch = bus.project.branches.find((b) => b.sessionId === sessionId);

  const railItems = useMemo(() => {
    const byTurn = new Map<number, { turn: number; prompt: string; response: string; seq?: number }>();

    // 1. Host turnOutline projection (includes inherited/unloaded turns)
    const outlineArr = Array.isArray(rawOutline)
      ? rawOutline
      : rawOutline && typeof rawOutline === 'object' && Array.isArray((rawOutline as { turns?: unknown[] }).turns)
        ? (rawOutline as { turns: unknown[] }).turns
        : [];
    for (const raw of outlineArr) {
      if (!raw || typeof raw !== 'object') continue;
      const item = raw as { turn?: unknown; seq?: unknown; prompt?: unknown; response?: unknown };
      if (typeof item.turn === 'number' && Number.isSafeInteger(item.turn)) {
        byTurn.set(item.turn, {
          turn: item.turn,
          prompt: typeof item.prompt === 'string' ? item.prompt : '',
          response: typeof item.response === 'string' ? item.response : '',
          seq: typeof item.seq === 'number' ? item.seq : undefined,
        });
      }
    }

    // 2. Persisted TraceSpace turn snapshots & starred turns
    if (branch) {
      for (const snap of branch.turnSnapshots) {
        const cur = byTurn.get(snap.turn);
        byTurn.set(snap.turn, {
          turn: snap.turn,
          prompt: cur?.prompt || snap.question || '',
          response: cur?.response || snap.answer || '',
          seq: cur?.seq ?? snap.seq,
        });
      }
      for (const star of branch.starredTurns) {
        const cur = byTurn.get(star.turn);
        byTurn.set(star.turn, {
          turn: star.turn,
          prompt: cur?.prompt || star.question || '',
          response: cur?.response || star.answer || '',
          seq: cur?.seq ?? star.seq,
        });
      }
    }

    // 3. Live loaded ChatSnapshot.navigation items (richest live previews)
    for (const item of navItems) {
      const cur = byTurn.get(item.turn);
      const endSeq = timelineTurns?.get(item.turn)?.end?.seq;
      byTurn.set(item.turn, {
        turn: item.turn,
        prompt: item.prompt || cur?.prompt || '',
        response: item.response || cur?.response || '',
        seq: endSeq ?? cur?.seq,
      });
    }

    return [...byTurn.values()].sort((a, b) => a.turn - b.turn);
  }, [rawOutline, branch, navItems, timelineTurns]);

  if (!runtimeBus.isTrackedSession(sessionId) || !branch || railItems.length === 0) return null;

  const starByTurn = new Map(branch.starredTurns.map((s) => [s.turn, s]));
  const hovered = hoverTurn !== null ? railItems.find((i) => i.turn === hoverTurn) : undefined;
  const hoveredStar = hoverTurn !== null ? starByTurn.get(hoverTurn) : undefined;

  return (
    <div
      className="ts-aside-minimap-wrap"
      onPointerLeave={() => setHoverTurn(null)}
      aria-label="TraceSpace 轮次与标星导航"
    >
      <div className="ts-aside-minimap">
        {railItems.map((item) => {
          const star = starByTurn.get(item.turn);
          return (
            <button
              key={item.turn}
              type="button"
              className={`ts-mdot ${star ? 'starred' : ''}`}
              aria-label={star ? `跳转到标星第 ${item.turn} 轮：${star.starTitle}` : `跳转到第 ${item.turn} 轮`}
              onPointerEnter={() => setHoverTurn(item.turn)}
              onFocus={() => setHoverTurn(item.turn)}
              onBlur={() => setHoverTurn(null)}
              onClick={() => runtimeBus.getHandlers().scrollSessionToTurn?.(sessionId, item.turn, item.seq)}
            >
              {star ? '★' : ''}
            </button>
          );
        })}
      </div>

      {hovered && (
        <div className="ts-minimap-pop" role="tooltip">
          <div className="ts-mp-head">
            <span>第 {hovered.turn} 轮</span>
            {hoveredStar && <span className="ts-mp-star">★ {hoveredStar.starTitle}</span>}
          </div>
          {hovered.prompt && <div className="ts-mp-q">{plainExcerpt(hovered.prompt, 120)}</div>}
          {hovered.response && <div className="ts-mp-a">{plainExcerpt(hovered.response, 180)}</div>}
        </div>
      )}
    </div>
  );
}
