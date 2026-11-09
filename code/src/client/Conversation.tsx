import { useEffect, useState } from 'react';
import { SESSION_SLOT, type HostSessions, type MainSeatProps, type SessionReference, type SessionSeatProps } from './host-contract';
import { retainRunSession } from './session-lease';
import type { SessionStatus } from './workspace';

export const statusLabel: Record<SessionStatus, string> = {
  blank: '空白会话', running: 'DSH 执行中', waiting: '等待人工操作',
  idle: 'DSH 空闲（不代表成功）', error: 'DSH 报告错误', unavailable: '会话不可用',
};

export function SessionSeat({ sessionId, useSession, useSessionStatus, inputActions, renderFactorySlot, bridge }: SessionSeatProps) {
  const snapshot = useSession((value) => value);
  const waiting = useSessionStatus((value) => value.get(sessionId)?.pendingInteraction != null);
  const unavailable = snapshot.removed || snapshot.openState === 'error';
  const status = unavailable ? 'unavailable' : waiting ? 'waiting' : snapshot.running ? 'running' :
    snapshot.promptError != null ? 'error' : snapshot.blank ? 'blank' : 'idle';
  const observe = bridge.observe;
  const [note, setNote] = useState('');
  useEffect(() => {
    if (unavailable || snapshot.openState === 'open') observe(sessionId, status);
  }, [observe, sessionId, snapshot.openState, status, unavailable]);

  function insertContext() {
    try {
      setNote(inputActions.insertText(bridge.context, inputActions.captureInsertion())
        ? '已插入草稿，尚未发送。' : '当前草稿不可编辑，请稍后重试。');
    } catch {
      setNote('未能插入草稿。请确认 DSH 对话编辑器可用。');
    }
  }

  return <>
    <div className="ts-chat-actions">
      <span className="ts-tag" role="status">{snapshot.openState === 'loading' ? '连接中' : statusLabel[status]}</span>
      <button className="ts-button" type="button" onClick={insertContext} disabled={unavailable || snapshot.openState !== 'open'}>将快照上下文插入草稿</button>
    </div>
    {note && <p className="ts-note" role="status">{note}</p>}
    {unavailable ? <p className="ts-empty" role="alert">DSH 会话已删除或连接异常。历史映射保留，不会自动替换会话。</p> :
      <div className="ts-native-chat">
        {renderFactorySlot('conversation.content', { variant: 'embedded', phase: 'active', hero: false }, {
          fallback: <p className="ts-empty" role="alert">DSH 原生对话组件不可用，请确认宿主版本及对话插件已启用。</p>,
        })}
      </div>}
  </>;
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
  useEffect(() => retainRunSession(sessions, sessionId, setResult, () => {
    setResult('failed');
    observe(sessionId, 'unavailable');
  }), [sessions, sessionId, observe]);

  if (result === 'failed') return <p className="ts-empty" role="alert">无法打开原 DSH 会话。请检查连接或重试；不会改绑到其他会话。</p>;
  if (!result || result.sessionId !== sessionId) return <p className="ts-empty" role="status">正在连接此运行的 DSH 会话…</p>;
  const { SessionProvider, renderSlot } = seat;
  return <SessionProvider session={result}>{renderSlot(SESSION_SLOT, { bridge })}</SessionProvider>;
}
