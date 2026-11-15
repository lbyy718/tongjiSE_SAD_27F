import { useCallback, useEffect, useRef, useState } from 'react';
import { RunConversation, statusLabel } from './Conversation';
import { FileBrowser, type FilePreview } from './FileBrowser';
import { ProjectCanvas, type ProjectApi } from './ProjectCanvas';
import { CategorySettings } from './CategorySettings';
import { RenderedFile } from './RenderedFile';
import { useProject } from './useProject';
import { planContext } from '../domain';
import { ResizablePanels } from './ResizablePanels';
import type { HostSessions, HostWorkspace, MainSeatProps, WorkspaceFiles, WorkspaceSource } from './host-contract';
import type { RunController } from './run-controller';
import { EMPTY_DRAFT, FIELD_LIMIT, formatContext, observeSession, type Draft, type SessionStatus, type Version, type Workspace, type WorkspaceRepo } from './workspace';
import styles from './styles.css?inline';
import brandIcon from './assets/tracespace-icon.png';

interface HostProps { sessions: HostSessions; seat: MainSeatProps; runs: RunController; projectApi?: ProjectApi; workspaces?: WorkspaceSource; files?: WorkspaceFiles; openNative?: (sessionId: string) => void; toggleSidebar?: () => void; returns?: { getRunId(): string | undefined; subscribe(listener: () => void): () => void } }
const tabs = ['工作空间', '运行记录', '方案比较', '历史与来源', '协作'] as const;
type Tab = typeof tabs[number];
const friendly = (error: unknown) => error instanceof Error ? error.message : '操作失败，请重试。';
const date = (value: string) => new Date(value).toLocaleString('zh-CN');
const DRAFT_KEY = 'dsh-tracespace.draft.v1';

function restoreDraft(fallback: Draft, enabled: boolean): { draft: Draft; workspaceId: string } {
  if (enabled) {
    try {
      const value = JSON.parse(window.localStorage.getItem(DRAFT_KEY) ?? 'null');
      if (value && (Object.keys(FIELD_LIMIT) as (keyof Draft)[]).every((key) => typeof value.draft?.[key] === 'string' && value.draft[key].length <= FIELD_LIMIT[key])) {
        return { draft: value.draft, workspaceId: typeof value.workspaceId === 'string' ? value.workspaceId : '' };
      }
    } catch { /* Existing saved versions remain available. */ }
  }
  return { draft: fallback, workspaceId: '' };
}

export function App({ repo, host }: { repo: WorkspaceRepo; host?: HostProps }) {
  const [initial] = useState(() => {
    try { return { data: repo.read(), error: '' }; }
    catch (error) { return { data: undefined, error: friendly(error) }; }
  });
  const [restored] = useState(() => restoreDraft(initial.data?.versions.at(-1) ?? EMPTY_DRAFT, !!host));
  const [data, setData] = useState<Workspace | undefined>(initial.data);
  const [draft, setDraft] = useState<Draft>(restored.draft);
  const [workspaceId, setWorkspaceId] = useState(restored.workspaceId);
  const [workspaces, setWorkspaces] = useState<readonly HostWorkspace[]>(() => host?.workspaces?.getSnapshot().items ?? []);
  const [activeId, setActiveId] = useState(initial.data?.runs.at(-1)?.id);
  const [tab, setTab] = useState<Tab>('工作空间');
  const [view, setView] = useState<'canvas' | 'file'>('canvas');
  const [preview, setPreview] = useState<FilePreview>();
  const [filesOpen, setFilesOpen] = useState(true);
  const [settings, setSettings] = useState(false);
  const [error, setError] = useState(initial.error);
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState(0);
  const bootstrap = useRef<{ workspaceId: string; sessionId: string } | undefined>(undefined);
  const selectedWorkspace = workspaces.find((item) => item.workspaceId === workspaceId) ?? workspaces[0];
  const active = data?.runs.find((run) => run.id === activeId);
  const snapshot = data?.versions.find((version) => version.id === active?.versionId);
  const fileSession = active && selectedWorkspace?.sessionIds.includes(active.sessionId) ? active.sessionId : selectedWorkspace?.sessionIds[0];
  const objects = useProject(host?.projectApi, fileSession, setError);
  const objectPlan = objects.plan;
  const selectedPaths = objectPlan?.members.map((member) => objects.project.blocks.find((block) => block.id === member.blockId)?.versions.find((version) => version.id === member.versionId)?.path).filter((path): path is string => !!path) ?? [];
  const task = objects.project.sessions?.find((item) => item.sessionId === active?.sessionId);
  const runId = active?.id;
  const observe = useCallback((sessionId: string, status: SessionStatus) => {
    if (!runId) return;
    try { setData(repo.update((current) => observeSession(current, runId, sessionId, status, new Date().toISOString()))); }
    catch (cause) { setError(friendly(cause)); }
  }, [repo, runId]);

  useEffect(() => {
    const source = host?.workspaces;
    if (!source) return;
    const sync = () => setWorkspaces(source.getSnapshot().items);
    sync();
    return source.subscribe(sync);
  }, [host?.workspaces]);
  useEffect(() => {
    if (!host || !data) return;
    try { window.localStorage.setItem(DRAFT_KEY, JSON.stringify({ draft, workspaceId })); }
    catch { setError('草稿保存失败，请保存方案版本后再离开页面。'); }
  }, [draft, workspaceId, !!host, !!data]);

  async function start() {
    if (!host || busy || objects.busy || !data || (!host.runs.pending && !selectedWorkspace)) return;
    setError(''); setBusy(true);
    try {
      let version: Version | undefined;
      let existingSessionId: string | undefined;
      if (!host.runs.pending) {
        if (!host.projectApi || !selectedWorkspace) throw new Error('工作区业务服务尚未连接。');
        let identity = fileSession;
        if (!identity) {
          if (bootstrap.current?.workspaceId !== selectedWorkspace.workspaceId) bootstrap.current = { workspaceId: selectedWorkspace.workspaceId, sessionId: await host.sessions.create({ workspaceId: selectedWorkspace.workspaceId, cwd: selectedWorkspace.path }) };
          identity = bootstrap.current.sessionId;
          existingSessionId = identity;
        }
        let result = await host.projectApi.read(identity);
        let planId = result.project.plans.find((item) => item.id === objectPlan?.id)?.id ?? result.project.plans.at(-1)?.id;
        if (!planId) {
          result = await host.projectApi.command(identity, { type: 'plan.create', title: `对话任务 ${new Date().toLocaleString('zh-CN')}` }, result.project.revision);
          planId = result.project.plans.at(-1)!.id;
        }
        const { project } = await host.projectApi.command(identity, { type: 'plan.save', planId }, result.project.revision);
        objects.setPlanId(planId);
        const plan = project.plans.find((item) => item.id === planId)!;
        const fixed = plan.versions.at(-1)!;
        const executionContext = planContext(project, plan.id, fixed.id);
        if (executionContext.length > 160000) throw new Error('方案固定内容过大，请减少本次输入；首版不自动发送大体积材料。');
        const existing = repo.read().versions.find((item) => item.planVersionId === fixed.id);
        version = existing ?? { id: crypto.randomUUID(), savedAt: new Date().toISOString(), title: plan.title.slice(0, FIELD_LIMIT.title), goal: '使用固定对象版本与关系执行任务', context: `${fixed.members.length} 个固定对象 · ${fixed.relations.length} 条关系`, planId: plan.id, planVersionId: fixed.id, executionContext };
        if (!existing) { const item = version; setData(repo.update((current) => ({ ...current, versions: [...current.versions, item] }))); }
      }
      const workspace = selectedWorkspace && { workspaceId: selectedWorkspace.workspaceId, cwd: selectedWorkspace.path };
      const next = await host.runs.start(version?.id, workspace, existingSessionId);
      bootstrap.current = undefined;
      setData(next.data); setActiveId(next.runId); setError(next.warning); setTab('工作空间');
    } catch (cause) { setError(friendly(cause)); }
    finally { setBusy(false); }
  }
  function reference(paths: readonly string[]) {
    void objects.importPaths(paths).then(() => setError('')).catch((cause: unknown) => setError(friendly(cause)));
  }
  function removeReferences(paths: readonly string[]) {
    if (!objectPlan) return;
    const blockIds = objectPlan.members.filter((member) => {
      const version = objects.project.blocks.find((block) => block.id === member.blockId)?.versions.find((item) => item.id === member.versionId);
      return !!version?.path && paths.includes(version.path);
    }).map((item) => item.blockId);
    void objects.execute({ type: 'member.remove', planId: objectPlan.id, blockIds }).catch((cause: unknown) => setError(friendly(cause)));
  }
  function chooseRun(id: string) {
    const current = repo.read();
    const run = current.runs.find((item) => item.id === id);
    const version = current.versions.find((item) => item.id === run?.versionId);
    if (!run || !version) return;
    setData(current); setActiveId(id); setDraft(version); if (version.planId) objects.setPlanId(version.planId); setWorkspaceId(run.workspaceId ?? workspaces.find((item) => item.sessionIds.includes(run.sessionId))?.workspaceId ?? workspaceId); setTab('工作空间');
  }
  useEffect(() => {
    const returns = host?.returns;
    if (!returns) return;
    const sync = () => { const id = returns.getRunId(); if (id) chooseRun(id); };
    sync();
    return returns.subscribe(sync);
  }, [host?.returns, workspaces]);
  const prepared = useCallback(() => {
    if (!runId) return;
    try { setData(repo.update((current) => ({ ...current, runs: current.runs.map((run) => run.id === runId ? { ...run, contextPrepared: true } : run) }))); }
    catch (cause) { setError(friendly(cause)); }
  }, [repo, runId]);
  function openVersion(version: Version) {
    setDraft(version);
    if (version.planId) objects.setPlanId(version.planId);
    else setError('这是旧版表单快照，仅在历史中保留；对象方案请在画布中新建，不会把文件路径冒充内容快照。');
    setTab('工作空间'); setView('canvas');
  }
  const versionIndex = (id: string) => (data?.versions.findIndex((version) => version.id === id) ?? -1) + 1;

  return <div className="ts-app" data-testid="tracespace-root">
    <style>{styles}</style>
    <header className="ts-header">
      {host?.toggleSidebar && <button className="ts-icon-button" aria-label="收起或展开 DSH 侧栏" title="收起或展开 DSH 侧栏" onClick={host.toggleSidebar}>☰</button>}
      <div className="ts-brand"><img className="ts-logo" src={brandIcon} alt="" width={36} height={36} /><div>TraceSpace<small>任务工作空间</small></div></div>
      <label className="ts-workspace-select"><span>工作区</span><select aria-label="DSH 工作区" value={selectedWorkspace?.workspaceId ?? ''} onChange={(event) => { setWorkspaceId(event.target.value); setPreview(undefined); }}>
        {!workspaces.length && <option value="">{host ? '等待宿主工作区' : '网页预览'}</option>}
        {workspaces.map((item) => <option key={item.workspaceId} value={item.workspaceId}>{item.title}</option>)}
      </select></label>
      <div className="ts-header-actions"><span className="ts-save-state">{objects.busy ? '正在保存…' : `项目修订 ${objects.project.revision}`}</span></div>
    </header>
    <nav className="ts-tabs" aria-label="TraceSpace 功能">{tabs.map((item) => <button key={item} className={tab === item ? 'ts-tab ts-selected' : 'ts-tab'} aria-current={tab === item ? 'page' : undefined} onClick={() => setTab(item)}>{item}{item === '运行记录' && !!data?.runs.length && <span>{data.runs.length}</span>}</button>)}
      <button className="ts-settings-button" aria-expanded={settings} onClick={() => setSettings((value) => !value)}>项目设置</button>
    </nav>
    {error && <p className="ts-error ts-banner" role="alert">{error}</p>}
    {settings && <section className="ts-settings"><strong>当前工作区</strong><p>{selectedWorkspace?.path ?? '请在 DSH 中添加工作区。'}</p><p>模型、凭据与工具权限沿用 DSH。方案和运行记录保存在本机。</p><CategorySettings project={objects.project} busy={objects.busy || !objects.ready} onCommand={objects.execute} onError={setError} /><button className="ts-button" onClick={() => setSettings(false)}>收起</button></section>}
    {snapshot && <div className="ts-draft-notice">每轮对话开始前自动保存关联方案；探索中可继续补充材料，历史轮次保留原输入。</div>}
    {!data ? <div className="ts-placeholder">本地记录未加载，编辑与开始尝试已停用。</div> : <ResizablePanels
      files={tab === '工作空间' && filesOpen ? <aside className="ts-files" aria-label="项目文件"><FileBrowser key={selectedWorkspace?.workspaceId ?? 'preview'} files={host?.files} seat={host?.seat} sessionId={fileSession} current={preview?.path} onPreview={(file) => { setPreview(file); setView('file'); }} onReference={reference} references={selectedPaths} onRemove={removeReferences} onCollapse={() => setFilesOpen(false)} /></aside> : undefined}
      content={<section className="ts-content" aria-label={tab}>
        {tab === '工作空间' ? <>
          <div className="ts-content-toolbar"><div className="ts-view-switch">{!filesOpen && <button className="ts-button" onClick={() => setFilesOpen(true)}>显示文件</button>}<button aria-pressed={view === 'canvas'} onClick={() => setView('canvas')}>画布</button><button aria-pressed={view === 'file'} onClick={() => setView('file')}>文件预览</button></div></div>
          {view === 'canvas' ? <ProjectCanvas project={objects.project} plan={objectPlan} busy={objects.busy || !objects.ready} onCommand={async (command) => { await objects.execute(command); setError(''); }} onPlan={objects.setPlanId} onError={setError} onSettings={() => setSettings(true)} /> : <div className="ts-preview">{preview ? <><div className="ts-preview-heading"><strong title={preview.path}>{preview.path}</strong><button className="ts-button" onClick={() => reference([preview.path])}>加入方案参考</button></div><RenderedFile file={preview} />{!preview.eof && <p className="ts-note">当前预览前 300 行。</p>}</> : <div className="ts-placeholder"><span>▤</span><h2>选择一个文件</h2><p>从左侧浏览项目，点击文本文件查看内容。</p></div>}</div>}
          <footer className="ts-statusbar"><span>{selectedWorkspace?.title ?? 'DSH 工作区'} · {view === 'canvas' ? '方案编辑' : '只读预览'}</span><span>{objects.location}</span></footer>
        </> : <div className="ts-page"><span className="ts-eyebrow">TRACESPACE</span><h1>{tab}</h1>
          {tab === '运行记录' && <><p className="ts-note">选择运行，在右侧继续它对应的原生对话。状态显示最近一次观测。</p>{!data.runs.length ? <div className="ts-placeholder"><span>▷</span><h2>还没有运行</h2><p>先保存方案，再创建会话。创建运行和插入草稿都不会发送消息。</p><button className="ts-button" onClick={() => setTab('工作空间')}>编辑方案</button></div> : <ul className="ts-runs">{[...data.runs].reverse().map((run) => { const version = data.versions.find((item) => item.id === run.versionId); const last = run.observations.at(-1); return <li key={run.id}><button className="ts-run" aria-pressed={activeId === run.id} onClick={() => chooseRun(run.id)}><strong>v{versionIndex(run.versionId)} · {version?.title}</strong><span>{date(run.createdAt)}</span><small>{last ? `${statusLabel[last.status]} · ${date(last.at)}` : '尚未观测'}</small></button></li>; })}</ul>}</>}
          {tab === '历史与来源' && <><p className="ts-note">对象内容版本与方案组合分别保存。对象编辑和派生在画布完成；下方保留旧版表单／会话输入快照。</p><ul className="ts-history">{objects.project.plans.flatMap((plan) => plan.versions.map((version) => <li key={version.id}><div><strong>{plan.title} · 方案 v{version.number}</strong><p>{version.members.length} 个固定对象版本 · {date(version.savedAt)}</p></div><button className="ts-button" onClick={() => { objects.setPlanId(plan.id); setTab('工作空间'); setView('canvas'); }}>查看方案</button></li>))}</ul>{!data.versions.length ? <p>保存方案后，这里会出现版本与运行关联。</p> : <ul className="ts-history">{[...data.versions].reverse().map((version) => <li key={version.id}><div><strong>v{versionIndex(version.id)} · {version.title}</strong><p>{date(version.savedAt)} · {data.runs.filter((run) => run.versionId === version.id).length} 次运行</p></div><button className="ts-button" onClick={() => openVersion(version)}>打开版本</button></li>)}</ul>}</>}
          {tab === '方案比较' && <div className="ts-placeholder"><span>⇄</span><h2>保留每次尝试，再检查差异</h2><p>当前已有 {data.versions.length} 个方案版本。文件与方案差异比较待实现。</p><button className="ts-button" onClick={() => setTab('历史与来源')}>查看现有版本</button></div>}
          {tab === '协作' && <div className="ts-placeholder"><span>♧</span><h2>围绕固定方案接续工作</h2><p>团队分享、评论与发布待接入共享服务。</p><p>当前方案与运行记录保存在本机。</p></div>}
        </div>}
      </section>}
      chat={<aside className="ts-chat" aria-label="DSH 原生对话"><div className="ts-pane-heading"><strong>当前尝试</strong><button className="ts-button" onClick={() => void start()} disabled={!host || busy || objects.busy || (!host.runs.pending && !selectedWorkspace)}>{busy ? '准备中…' : host?.runs.pending ? '重试保存' : '＋ 新对话'}</button>{!!data.runs.length && <select className="ts-run-select" aria-label="当前尝试" value={activeId ?? ''} onChange={(event) => chooseRun(event.target.value)}>{[...data.runs].filter((run) => (run.workspaceId ? run.workspaceId === selectedWorkspace?.workspaceId : !selectedWorkspace || selectedWorkspace.sessionIds.includes(run.sessionId)) || run.id === activeId).reverse().map((run) => <option key={run.id} value={run.id}>{data.versions.find((item) => item.id === run.versionId)?.title} · v{versionIndex(run.versionId)} · {date(run.createdAt)}</option>)}</select>}</div>
        {host && active && snapshot ? <><details className="ts-snapshot"><summary>尝试详情 · v{versionIndex(snapshot.id)}</summary><p>{snapshot.goal}</p>{snapshot.context && <pre>{snapshot.context}</pre>}<p>{date(active.createdAt)}</p><p className="ts-note">会话 ID：{active.sessionId}</p>{task && <><p>{task.turns.length} 轮固定输入 · {task.events.length} 条宿主事件</p>{!!task.accesses?.length && <details><summary>实际文件访问（{task.accesses.length}）</summary><ul>{task.accesses.map((access) => <li key={access.callId}>{access.kind} · {access.tool}<pre>{access.paths.join('\n')}</pre></li>)}</ul></details>}{task.messages.map((message) => <div key={message.id}><strong>原始要求</strong><pre>{message.text}</pre></div>)}{task.error && <p role="alert" className="ts-error">{task.error}</p>}<ul>{task.events.filter((event) => event.tool || event.type === 'turn/end').slice(-12).map((event) => <li key={event.seq}>#{event.seq} · {event.tool ?? `第 ${event.turn} 轮`} · {event.status ?? event.type}</li>)}</ul></>}{host.openNative && <button className="ts-button" onClick={() => host.openNative?.(active.sessionId)}>在 DSH 中打开</button>} <button className="ts-button" onClick={() => setRetry((value) => value + 1)}>重新连接对话</button></details><RunConversation key={`${active.sessionId}:${retry}`} sessions={host.sessions} seat={host.seat} sessionId={active.sessionId} bridge={{ context: formatContext(snapshot), observe, prepare: active.contextPrepared === false, prepared }} /></> : <div className="ts-chat-empty"><div className="ts-chat-orbit"><img src={brandIcon} alt="" width={62} height={62} /></div><h2>直接描述你的任务</h2><p>点击右上角“新对话”，让 AI 搜索工作区、组织材料并完成任务；也可以先在画布准备内容。</p><small>当前方案会自动保存，任务材料可随探索补充。</small>{!host && <p className="ts-note">当前为独立网页预览，请在 DSH 内使用会话。</p>}</div>}
      </aside>} /> }
  </div>;
}
