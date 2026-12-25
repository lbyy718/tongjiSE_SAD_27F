import { useEffect, useRef, useState } from 'react';
import { TraceSpaceTurnRail } from './chat-slots';
import { SESSION_SLOT, type HostSessions, type MainSeatProps, type SessionReference, type SessionSeatProps } from './host-contract';
import { retainRunSession } from './session-lease';
import type { SessionStatus } from './workspace';

export const statusLabel: Record<SessionStatus, string> = {
  blank: '空白会话',
  running: 'DSH 执行中',
  waiting: '等待人工操作',
  idle: 'DSH 空闲',
  error: 'DSH 报告错误',
  unavailable: '会话不可用',
};

export function SessionSeat({
  sessionId,
  useSession,
  useSessionStatus,
  useChat,
  useProjection,
  useInput,
  inputActions,
  renderFactorySlot,
  bridge,
}: SessionSeatProps) {
  const snapshot = useSession((value) => value);
  const waiting = useSessionStatus((value) => value.get(sessionId)?.pendingInteraction != null);
  const inputSnapshot = useInput?.((value) => value);
  const unavailable = snapshot.removed || snapshot.openState === 'error';
  const status: SessionStatus = unavailable
    ? 'unavailable'
    : waiting
      ? 'waiting'
      : snapshot.running
        ? 'running'
        : snapshot.promptError != null
          ? 'error'
          : snapshot.blank
            ? 'blank'
            : 'idle';

  const observe = bridge.observe;
  const [note, setNote] = useState('');
  const inputActionsRef = useRef(inputActions);
  inputActionsRef.current = inputActions;
  const inputSnapshotRef = useRef(inputSnapshot);
  inputSnapshotRef.current = inputSnapshot;

  useEffect(() => {
    if (unavailable || snapshot.openState === 'open') observe(sessionId, status);
  }, [observe, sessionId, snapshot.openState, status, unavailable]);

  useEffect(() => {
    const canInsert = !unavailable && snapshot.openState === 'open';
    bridge.registerInsertAction?.(
      canInsert
        ? (text: string) => {
            try {
              const actions = inputActionsRef.current;
              const ok = actions.insertText(text, actions.captureInsertion());
              if (!ok) setNote('当前草稿不可编辑，请稍后重试。');
              return ok;
            } catch {
              setNote('未能插入引用文本，请确认 DSH 输入框处于可编辑状态。');
              return false;
            }
          }
        : undefined,
    );
    bridge.registerInsertReferenceAction?.(
      canInsert
        ? (item) => {
            try {
              const actions = inputActionsRef.current;
              const cur = inputSnapshotRef.current;
              if (actions.setDraft && cur && cur.phase === 'plain') {
                const existingText = cur.draft ?? '';
                const existingRefs = (cur.occurrences ?? []).map((r) => ({
                  source: r.source,
                  ref: r.ref,
                  offset: r.offset,
                  length: r.length,
                  label: r.label,
                  clipboardText: r.clipboardText,
                  ...(r.appearance !== undefined ? { appearance: r.appearance } : {}),
                  ...(r.invalid !== undefined ? { invalid: r.invalid } : {}),
                }));
                const needsSpace = existingText.length > 0 && !/\s$/.test(existingText);
                const prefix = needsSpace ? `${existingText} ` : existingText;
                const offset = prefix.length;
                const wire = item.clipboardText;
                actions.setDraft({
                  text: `${prefix}${wire} `,
                  references: [
                    ...existingRefs,
                    {
                      source: 'TraceSpace',
                      ref: item.ref,
                      offset,
                      length: wire.length,
                      label: item.label,
                      appearance: item.appearance,
                      clipboardText: wire,
                    },
                  ],
                  ...(cur.claim?.token ? { command: { token: cur.claim.token } } : {}),
                });
                return true;
              }
              const ok = actions.insertText(`${item.clipboardText} `, actions.captureInsertion());
              if (!ok) setNote('当前草稿不可编辑，请稍后重试。');
              return ok;
            } catch {
              try {
                const actions = inputActionsRef.current;
                const ok = actions.insertText(`${item.clipboardText} `, actions.captureInsertion());
                if (!ok) setNote('当前草稿不可编辑，请稍后重试。');
                return ok;
              } catch {
                setNote('未能插入引用，请确认 DSH 输入框处于可编辑状态。');
                return false;
              }
            }
          }
        : undefined,
    );
    return () => {
      bridge.registerInsertAction?.(undefined);
      bridge.registerInsertReferenceAction?.(undefined);
    };
  }, [bridge.registerInsertAction, bridge.registerInsertReferenceAction, unavailable, snapshot.openState]);

  useEffect(() => {
    if (!note) return;
    const timer = window.setTimeout(() => setNote(''), 3500);
    return () => window.clearTimeout(timer);
  }, [note]);

  return (
    <>
      {note && <p className="ts-note" role="status">{note}</p>}
      {unavailable ? (
        <p className="ts-empty" role="alert">DSH 会话已删除或连接异常。历史分支与文档快照已保留，不会自动替换会话。</p>
      ) : (
        <div className="ts-native-chat" data-tracespace-session={sessionId}>
          {renderFactorySlot(
            'conversation.content',
            { variant: 'embedded', phase: 'active', hero: false },
            {
              fallback: <p className="ts-empty" role="alert">DSH 原生对话组件不可用，请确认宿主版本及对话插件已启用。</p>,
            },
          )}
          <TraceSpaceTurnRail sessionId={sessionId} useChat={useChat} useProjection={useProjection} />
        </div>
      )}
    </>
  );
}

interface ConversationProps {
  sessions: HostSessions;
  seat: MainSeatProps;
  sessionId: string;
  bridge: SessionSeatProps['bridge'];
}

/** Parent keys this component by Session identity and remounts it on explicit retry. */
export function RunConversation(props: ConversationProps) {
  const { sessionId, sessions, seat, bridge } = props;
  const [result, setResult] = useState<SessionReference | 'failed'>();
  const observe = bridge.observe;
  useEffect(
    () =>
      retainRunSession(sessions, sessionId, setResult, () => {
        setResult('failed');
        observe(sessionId, 'unavailable');
      }),
    [sessions, sessionId, observe],
  );

  if (result === 'failed') {
    return <p className="ts-empty" role="alert">无法打开原 DSH 会话。请检查连接或重试；不会改绑到其他会话。</p>;
  }
  if (!result || result.sessionId !== sessionId) {
    return <p className="ts-empty" role="status">正在连接此分支的 DSH 会话…</p>;
  }
  const { SessionProvider, renderSlot } = seat;
  return <SessionProvider session={result}>{renderSlot(SESSION_SLOT, { bridge })}</SessionProvider>;
}
