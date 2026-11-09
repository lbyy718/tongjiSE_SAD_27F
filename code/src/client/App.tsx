import { useCallback, useState } from 'react';
import { RunConversation, statusLabel } from './Conversation';
import type { HostSessions, MainSeatProps } from './host-contract';
import type { RunController } from './run-controller';
import { EMPTY_DRAFT, FIELD_LIMIT, formatContext, normalizeDraft, observeSession, sameDraft, saveVersion, type Draft, type SessionStatus, type Workspace, type WorkspaceRepo } from './workspace';
import styles from './styles.css?inline';

interface HostProps { sessions: HostSessions; seat: MainSeatProps; runs: RunController }
const friendly = (error: unknown) => error instanceof Error ? error.message : '操作失败，请重试。';
const date = (value: string) => new Date(value).toLocaleString('zh-CN');

export function App({ repo, host }: { repo: WorkspaceRepo; host?: HostProps }) {
  const [initial] = useState(() => {
    try { return { data: repo.read(), error: '' }; }
    catch (error) { return { data: undefined, error: friendly(error) }; }
  });
  const [data, setData] = useState<Workspace | undefined>(initial.data);
  const [draft, setDraft] = useState<Draft>(initial.data?.versions.at(-1) ?? EMPTY_DRAFT);
  const [activeId, setActiveId] = useState(initial.data?.runs.at(-1)?.id);
  const [error, setError] = useState(initial.error);
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState(0);
  const latest = data?.versions.at(-1);
  const active = data?.runs.find((run) => run.id === activeId);
  const snapshot = data?.versions.find((version) => version.id === active?.versionId);
  const saved = latest && sameDraft(latest, normalizeDraft(draft));
  const valid = draft.title.trim() !== '' && draft.goal.trim() !== '';
  const runId = active?.id;
  const observe = useCallback((sessionId: string, status: SessionStatus) => {
    if (!runId) return;
    try { setData(repo.update((current) => observeSession(current, runId, sessionId, status, new Date().toISOString()))); }
    catch (cause) { setError(friendly(cause)); }
  }, [repo, runId]);

  function save() {
    setError('');
    try {
      const next = repo.update((current) => saveVersion(current, draft, crypto.randomUUID(), new Date().toISOString()));
      setData(next);
      setDraft(next.versions.at(-1)!);
    } catch (cause) { setError(friendly(cause)); }
  }

  async function start() {
    if (!host || busy || (!host.runs.pending && !saved)) return;
    setError('');
    setBusy(true);
    try {
      const next = await host.runs.start(latest?.id);
      setData(next.data);
      setActiveId(next.runId);
    } catch (cause) { setError(friendly(cause)); }
    finally { setBusy(false); }
  }

  function edit(field: keyof Draft, value: string) {
    setDraft((current) => ({ ...current, [field]: value }));
  }

  return <div className="ts-app" data-testid="tracespace-root">
    <style>{styles}</style>
    <header className="ts-header">
      <div className="ts-brand"><span className="ts-logo" aria-hidden="true">◈</span> TraceSpace</div>
      <span className="ts-tag">{host ? 'DSH 插件' : '网页预览 · 不连接 DSH'}</span>
    </header>
    <main className="ts-main">
      <h1>任务工作空间</h1>
      <p className="ts-note">保存方案快照，为每次运行绑定独立的 DSH 会话。创建运行和插入草稿都不会发送消息。</p>
      {error && <p className="ts-error" role="alert">{error}</p>}
      {!data ? <p>本地记录未加载，编辑与创建运行已停用。</p> : <div className="ts-grid">
        <div className="ts-stack">
          <section className="ts-card" aria-label="任务方案">
            <h2>任务方案</h2>
            <form onSubmit={(event) => { event.preventDefault(); save(); }}>
              <label>方案名称<input required maxLength={FIELD_LIMIT.title} value={draft.title} onChange={(event) => edit('title', event.target.value)} /></label>
              <label>任务目标<textarea required maxLength={FIELD_LIMIT.goal} rows={3} value={draft.goal} onChange={(event) => edit('goal', event.target.value)} /></label>
              <label>参考上下文（可选）<textarea maxLength={FIELD_LIMIT.context} rows={4} value={draft.context} onChange={(event) => edit('context', event.target.value)} /></label>
              <div className="ts-actions">
                <button className="ts-button" type="submit" disabled={!valid || saved || busy}>保存方案版本</button>
                <button className="ts-button ts-primary" type="button" onClick={() => void start()} disabled={!host || busy || (!host.runs.pending && !saved)}>
                  {busy ? '正在创建…' : host?.runs.pending ? '重试保存运行' : '创建运行'}
                </button>
                <span className="ts-note">{saved ? '已保存' : '编辑未保存'}</span>
              </div>
            </form>
            <p className="ts-note">{host ? '新会话使用 DSH 的默认工作目录。' : '预览中的方案仅存在内存；在 DSH 中才能创建运行。'}</p>
            {!!data.versions.length && <details className="ts-details">
              <summary>历史方案版本（{data.versions.length}）</summary>
              <ul>{data.versions.map((version, index) => <li key={version.id}>v{index + 1} · {version.title} · {date(version.savedAt)}</li>).reverse()}</ul>
            </details>}
          </section>
          <section className="ts-card" aria-label="运行记录">
            <h2>运行记录</h2>
            {!data.runs.length ? <p className="ts-note">还没有运行。先保存方案，再创建会话。</p> : <ul className="ts-runs">
              {[...data.runs].reverse().map((run) => {
                const index = data.versions.findIndex((version) => version.id === run.versionId);
                const last = run.observations.at(-1);
                return <li key={run.id}><button className="ts-button ts-run" type="button" aria-pressed={activeId === run.id} onClick={() => setActiveId(run.id)}>
                  <strong>v{index + 1} · {data.versions[index]?.title}</strong><span>{date(run.createdAt)} · {last ? statusLabel[last.status] : '未观测'}</span>
                </button></li>;
              })}
            </ul>}
          </section>
        </div>
        <div className="ts-stack">
          <section className="ts-card" aria-label="运行快照与状态">
            <h2>运行快照</h2>
            {snapshot && active ? <>
              <h3>{snapshot.title}</h3><p className="ts-pre">{snapshot.goal}</p>
              {snapshot.context && <details className="ts-details"><summary>参考上下文</summary><p className="ts-pre">{snapshot.context}</p></details>}
              <details className="ts-details"><summary>DSH 状态记录（{active.observations.length}）</summary>
                <p className="ts-note">只记录本页观察到的状态，不是完整的执行审计。</p>
                <ol>{[...active.observations].reverse().map((entry, index) => <li key={index}>{date(entry.at)} · {statusLabel[entry.status]}</li>)}</ol>
              </details>
            </> : <p className="ts-note">选择一条运行可查看其固定版本，之后编辑方案不会改写这条记录。</p>}
          </section>
          <section className="ts-card ts-chat" aria-label="DSH 原生对话">
            <div className="ts-chat-title"><h2>DSH 原生对话</h2>{host && active && <button className="ts-button" type="button" onClick={() => setRetry((n) => n + 1)}>重新连接</button>}</div>
            {host && active && snapshot ? <RunConversation key={`${active.sessionId}:${retry}`} sessions={host.sessions} seat={host.seat}
              sessionId={active.sessionId} bridge={{ context: formatContext(snapshot), observe }} /> :
              <p className="ts-empty">{host ? '选择运行后，在这里继续对应会话。' : '请在真实 DSH 内使用原生对话；此页不模拟回复。'}</p>}
          </section>
        </div>
      </div>}
    </main>
  </div>;
}
