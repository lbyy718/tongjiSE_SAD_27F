import { useEffect, useRef, useState } from 'react';
import { SESSION_SLOT, type HostSessions, type MainSeatProps, type SessionReference, type SessionSeatProps } from './host-contract';
import { retainRunSession } from './session-lease';
import type { SessionStatus } from './workspace';

export const statusLabel: Record<SessionStatus, string> = {
  blank: '空白会话', running: 'DSH 执行中', waiting: '等待人工操作',
  idle: 'DSH 空闲', error: 'DSH 报告错误', unavailable: '会话不可用',
};

export function SessionSeat({ sessionId, useSession, useSessionStatus, useInput, inputActions, renderFactorySlot, bridge }: SessionSeatProps) {
  const snapshot = useSession((value) => value);
  const waiting = useSessionStatus((value) => value.get(sessionId)?.pendingInteraction != null);
  const unavailable = snapshot.removed || snapshot.openState === 'error';
  const status = unavailable ? 'unavailable' : waiting ? 'waiting' : snapshot.running ? 'running' :
    snapshot.promptError != null ? 'error' : snapshot.blank ? 'blank' : 'idle';
  const observe = bridge.observe;
  const [note, setNote] = useState('');
  const input = useInput?.((value) => value);
  const attempted = useRef(false);
  useEffect(() => {
    if (!bridge.prepare || attempted.current || unavailable || snapshot.openState !== 'open' || !input || input.phase !== 'plain') return;
    const timer = window.setTimeout(() => {
      if (input.draft.includes(bridge.context) || !snapshot.blank) {
        attempted.current = true; bridge.prepared?.(); return;
      }
      if (input.draft.trim() || input.attachmentIds.length) {
        setNote('已保留现有草稿。可在尝试详情中补充方案上下文。');
        attempted.current = true; return;
      }
      try {
        if (inputActions.insertText(bridge.context, inputActions.captureInsertion())) {
          attempted.current = true;
          bridge.prepared?.();
          setNote('材料与要求已准备好，检查后发送。');
        } else { attempted.current = true; setNote('上下文准备未完成，请在详情中重试。'); }
      } catch { attempted.current = true; setNote('上下文准备失败，请在详情中重试。'); }
    }, 150);
    return () => window.clearTimeout(timer);
  }, [bridge.prepare, bridge.context, bridge.prepared, snapshot.openState, snapshot.blank, unavailable, input, inputActions]);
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

  useEffect(() => {
    bridge.registerContextAction?.(!unavailable && snapshot.openState === 'open' && bridge.context ? insertContext : undefined);
    return () => bridge.registerContextAction?.(undefined);
  }, [bridge.registerContextAction, bridge.context, unavailable, snapshot.openState, inputActions]);

  return <>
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
