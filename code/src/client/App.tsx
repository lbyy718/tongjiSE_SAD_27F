import { useCallback, useEffect, useRef, useState } from 'react';
import { RunConversation, statusLabel } from './Conversation';
import { FileBrowser, type FilePreview } from './FileBrowser';
import { ProjectCanvas, type ProjectApi } from './ProjectCanvas';
import { CategorySettings } from './CategorySettings';
import { RenderedFile } from './RenderedFile';
import { useProject } from './useProject';

import { ResizablePanels } from './ResizablePanels';
import type { HostSessions, HostWorkspace, MainSeatProps, WorkspaceFiles, WorkspaceSource } from './host-contract';
import type { RunController } from './run-controller';
import { EMPTY_DRAFT, FIELD_LIMIT, formatContext, observeSession, registerStartedConversations, type Draft, type SessionStatus, type Version, type Workspace, type WorkspaceRepo } from './workspace';
import styles from './styles.css?inline';
import brandIcon from './assets/tracespace-icon.png';

interface HostProps { sessions: HostSessions; seat: MainSeatProps; runs: RunController; projectApi?: ProjectApi; workspaces?: WorkspaceSource; files?: WorkspaceFiles; openNative?: (sessionId: string) => void; toggleSidebar?: () => void; returns?: { getRunId(): string | undefined; subscribe(listener: () => void): () => void } }
const tabs = ['工作空间', '运行记录', '方案比较', '历史与来源', '协作'] as const;
type Tab = typeof tabs[number];
const friendly = (error: unknown) => error instanceof Error ? error.message : '操作失败，请重试。';
const date = (value: string) => new Date(value).toLocaleString('zh-CN');
const DRAFT_KEY = 'dsh-tracespace.draft.v1';
const NAV_KEY = 'dsh-tracespace.navigation.v1';
const tabIcons = ['workspace', 'history', 'compare', 'sources', 'team'] as const;

function Icon({ name }: { name: typeof tabIcons[number] | 'settings' | 'collapse' | 'expand' | 'plus' | 'more' | 'info' | 'close' }) {
  const paths: Record<typeof name, string> = {
    workspace: 'm3 7 9-4 9 4-9 4-9-4Zm0 5 9 4 9-4M3 17l9 4 9-4',
    history: 'M3 11a9 9 0 1 1 2.5 7M3 4v7h7M12 7v5l3 2',
    compare: 'M4 7h16m-4-4 4 4-4 4M20 17H4m4-4-4 4 4 4',
    sources: 'M7 3h10v18H7zM10 7h4m-4 5h4m-4 5h4',
    team: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2m20 0v-2a4 4 0 0 0-3-3.9M13 3a4 4 0 0 1 0 8M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0',
    settings: 'M9 3h6l1 3 3 1 2 5-2 5-3 1-1 3H9l-1-3-3-1-2-5 2-5 3-1 1-3Zm6 9a3 3 0 1 0-6 0 3 3 0 0 0 6 0',
    collapse: 'm14 6-6 6 6 6', expand: 'm10 6 6 6-6 6', plus: 'M12 5v14M5 12h14',
    more: 'M5 12h.01M12 12h.01M19 12h.01', info: 'M12 11v6m0-10h.01M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0', close: 'm6 6 12 12M6 18 18 6',
  };
  return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]} /></svg>;
}

function navigationExpanded() {
  try { return window.localStorage.getItem(NAV_KEY) === 'expanded'; } catch { return false; }
}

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
  const [navExpanded, setNavExpanded] = useState(navigationExpanded);
  const [chatPanel, setChatPanel] = useState<'history' | 'details'>();
  const [draftSessionId, setDraftSessionId] = useState<string>();
  const [stagedSessionId, setStagedSessionId] = useState<string>();
  const [sessionState, setSessionState] = useState<{ sessionId: string; status: SessionStatus }>();
  const starting = useRef(false);
  const [contextAction, setContextAction] = useState<(() => void)>();
  const registerContextAction = useCallback((action: (() => void) | undefined) => setContextAction(() => action), []);
  const selectedWorkspace = workspaces.find((item) => item.workspaceId === workspaceId) ?? workspaces[0];
  const visibleRuns = data?.runs.filter((run) => run.workspaceId ? run.workspaceId === selectedWorkspace?.workspaceId : !!selectedWorkspace?.sessionIds.includes(run.sessionId)) ?? [];
  const pendingDraft = data?.conversationDrafts?.find((item) => item.workspaceId === selectedWorkspace?.workspaceId);
  const activeDraft = pendingDraft?.sessionId === draftSessionId ? pendingDraft : undefined;
  const active = !activeDraft ? visibleRuns.find((run) => run.id === activeId) : undefined;
  const conversationId = activeDraft?.sessionId ?? active?.sessionId;
  const snapshot = data?.versions.find((version) => version.id === active?.versionId);
  const fileSession = conversationId ?? selectedWorkspace?.sessionIds[0];
  const objects = useProject(host?.projectApi, fileSession, setError);
  const objectPlan = objects.plan;
  const selectedPaths = objectPlan?.members.map((member) => objects.project.blocks.find((block) => block.id === member.blockId)?.versions.find((version) => version.id === member.versionId)?.path).filter((path): path is string => !!path) ?? [];
  const task = objects.project.sessions?.find((item) => item.sessionId === conversationId);
  const runId = active?.id;
  const status = sessionState && sessionState.sessionId === conversationId ? sessionState.status : active?.observations.at(-1)?.status;
  const isBlank = !!activeDraft || status === 'blank';
  const observe = useCallback((sessionId: string, value: SessionStatus) => {
    setSessionState((current) => current?.sessionId === sessionId && current.status === value ? current : { sessionId, status: value });
    if (!runId) return;
    try { setData(repo.update((current) => observeSession(current, runId, sessionId, value, new Date().toISOString()))); }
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

  useEffect(() => {
    try { window.localStorage.setItem(NAV_KEY, navExpanded ? 'expanded' : 'collapsed'); } catch { /* Keep the current layout. */ }
  }, [navExpanded]);
  useEffect(() => {
    if (conversationId) return;
    if (pendingDraft) setDraftSessionId(pendingDraft.sessionId);
    else if (visibleRuns.length) setActiveId(visibleRuns.at(-1)!.id);
  }, [conversationId, pendingDraft?.sessionId, selectedWorkspace?.workspaceId, visibleRuns.at(-1)?.id]);
  useEffect(() => {
    if (!activeDraft || !host?.projectApi) return;
    let cancelled = false;
    void host.projectApi.stage(activeDraft.sessionId, activeDraft.planId).then(() => {
      if (!cancelled) setStagedSessionId(activeDraft.sessionId);
    }).catch((cause: unknown) => { if (!cancelled) setError(friendly(cause)); });
    return () => { cancelled = true; };
  }, [activeDraft?.sessionId, host?.projectApi, retry]);
  useEffect(() => {
    if (!data || !objects.ready) return;
    try {
      const next = repo.update((current) => registerStartedConversations(current, objects.project));
      if (next !== data) setData(next);
      if (draftSessionId && !next.conversationDrafts?.some((item) => item.sessionId === draftSessionId)) {
        const run = next.runs.find((item) => item.sessionId === draftSessionId);
        if (run) { setActiveId(run.id); setDraftSessionId(undefined); }
      }
    } catch (cause) { setError(friendly(cause)); }
  }, [objects.project, objects.ready, draftSessionId]);

  async function start() {
    if (!host || starting.current || busy || objects.busy || !data || !selectedWorkspace || isBlank || (conversationId && !status)) return;
    starting.current = true; setError(''); setBusy(true);
    try {
      if (host.runs.pending) {
        const next = await host.runs.start();
        setData(next.data); setActiveId(next.runId); setError(next.warning);
      } else {
        if (!host.projectApi) throw new Error('工作区业务服务尚未连接。');
        const blank = [...visibleRuns].reverse().find((item) => item.observations.at(-1)?.status === 'blank');
        if (blank) { chooseRun(blank.id); return; }
        const entry = await host.runs.prepare({ workspaceId: selectedWorkspace.workspaceId, cwd: selectedWorkspace.path }, objectPlan?.id);
        setData(repo.read()); setDraftSessionId(entry.sessionId); setActiveId(undefined); setStagedSessionId(undefined);
      }
      setChatPanel(undefined); setTab('工作空间');
    } catch (cause) { setError(friendly(cause)); }
    finally { starting.current = false; setBusy(false); }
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
    setData(current); setActiveId(id); setDraftSessionId(undefined); setChatPanel(undefined); setDraft(version); if (version.planId) objects.setPlanId(version.planId); setWorkspaceId(run.workspaceId ?? workspaces.find((item) => item.sessionIds.includes(run.sessionId))?.workspaceId ?? workspaceId); setTab('工作空间');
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
      <div className="ts-header-actions"><span className="ts-save-state" role="status">{objects.busy ? '保存中…' : objects.saveError ? '保存失败' : !objects.ready ? '正在连接…' : host ? '✓ 已保存' : '网页预览'}</span></div>
    </header>
    {error && <p className="ts-error ts-banner" role="alert">{error}</p>}
    <div className={`ts-shell ${navExpanded ? 'ts-nav-expanded' : ''}`}>
      <nav className="ts-navigation" aria-label="TraceSpace 功能">
        <div className="ts-nav-heading"><span className="ts-nav-label">导航</span><button className="ts-icon-button" aria-label={navExpanded ? '收起导航' : '展开导航'} title={navExpanded ? '收起导航' : '展开导航'} aria-expanded={navExpanded} onClick={() => setNavExpanded((value) => !value)}><Icon name={navExpanded ? 'collapse' : 'expand'} /></button></div>
        <div className="ts-nav-items">{tabs.map((item, index) => <button key={item} className={`ts-nav-item ${tab === item && !settings ? 'ts-selected' : ''}`} aria-label={item} title={item} aria-current={tab === item && !settings ? 'page' : undefined} onClick={() => { setTab(item); setSettings(false); }}><Icon name={tabIcons[index]} /><span className="ts-nav-label">{item}</span>{item === '运行记录' && !!data?.runs.length && <span className="ts-nav-count">{data.runs.length}</span>}</button>)}</div>
        <button className={`ts-nav-item ts-nav-settings ${settings ? 'ts-selected' : ''}`} aria-label="项目设置" title="项目设置" aria-expanded={settings} onClick={() => setSettings((value) => !value)}><Icon name="settings" /><span className="ts-nav-label">项目设置</span></button>
      </nav>
      <div className="ts-main-area">
    {settings && <section className="ts-settings" aria-label="项目设置"><div className="ts-detail-heading"><strong>项目设置</strong><button className="ts-icon-button" aria-label="关闭项目设置" onClick={() => setSettings(false)}><Icon name="close" /></button></div><p>{selectedWorkspace?.path ?? '请在 DSH 中添加工作区。'}</p><p>模型、凭据与工具权限沿用 DSH。方案和运行记录保存在本机。</p><CategorySettings project={objects.project} busy={objects.busy || !objects.ready} onCommand={objects.execute} onError={setError} /><details><summary>技术详情</summary><p>内部数据修订号：{objects.project.revision}</p><p>{objects.location}</p></details></section>}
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
      chat={<aside className="ts-chat" aria-label="DSH 原生对话">
        <div className="ts-chat-heading"><strong>对话</strong><div className="ts-chat-toolbar">
          <button className="ts-icon-button" aria-label="对话历史" title="对话历史" aria-expanded={chatPanel === 'history'} onClick={() => setChatPanel((value) => value === 'history' ? undefined : 'history')}><Icon name="history" /></button>
          <span title={isBlank ? '已在新对话中' : '新对话'}><button className="ts-icon-button" aria-label={isBlank ? '已在新对话中' : '新对话'} title={isBlank ? '已在新对话中' : '新对话'} onClick={() => void start()} disabled={!host || busy || objects.busy || !selectedWorkspace || isBlank || (!!conversationId && !status)}><Icon name="plus" /></button></span>
          <button className="ts-icon-button" aria-label="对话详情与操作" title="对话详情与操作" aria-expanded={chatPanel === 'details'} onClick={() => setChatPanel((value) => value === 'details' ? undefined : 'details')}><Icon name="more" /></button>
        </div></div>
        <button className="ts-chat-plan" title="查看对话详情" onClick={() => setChatPanel((value) => value === 'details' ? undefined : 'details')}><span>关联方案：{objects.project.plans.find((item) => item.id === (task?.planId ?? activeDraft?.planId ?? snapshot?.planId))?.title ?? (activeDraft ? '首次发送时创建' : snapshot?.title ?? '尚未关联')}</span><Icon name="info" /></button>
        {chatPanel && <section className="ts-chat-panel" aria-label={chatPanel === 'history' ? '对话历史' : '对话详情'} onKeyDown={(event) => { if (event.key === 'Escape') setChatPanel(undefined); }}>
          <div className="ts-detail-heading"><strong>{chatPanel === 'history' ? '对话历史' : '对话详情'}</strong><button className="ts-icon-button" aria-label="关闭对话面板" onClick={() => setChatPanel(undefined)}><Icon name="close" /></button></div>
          {chatPanel === 'history' ? <>{pendingDraft && <button className="ts-chat-history-item" onClick={() => { setDraftSessionId(pendingDraft.sessionId); setActiveId(undefined); setChatPanel(undefined); }}><strong>新对话</strong><small>待发送 · 保留草稿</small></button>}{!visibleRuns.length && !pendingDraft && <p className="ts-note">当前工作区还没有对话。</p>}{[...visibleRuns].reverse().map((run) => <button className="ts-chat-history-item" key={run.id} aria-pressed={activeId === run.id && !activeDraft} onClick={() => chooseRun(run.id)}><strong>{data.versions.find((item) => item.id === run.versionId)?.title}</strong><small>{date(run.createdAt)} · {run.observations.at(-1) ? statusLabel[run.observations.at(-1)!.status] : '等待连接'}</small></button>)}</> : <>
            <p className="ts-note">{activeDraft ? '首次发送后保存为一次尝试。' : '每轮请求前保存关联方案，历史轮次保留原输入。'}</p>
            <p className="ts-note">当前状态：{status ? statusLabel[status] : '等待连接'}</p>
            {snapshot && <><p>{snapshot.goal}</p>{snapshot.context && <pre>{snapshot.context}</pre>}<button className="ts-button" disabled={!contextAction} onClick={() => { contextAction?.(); setChatPanel(undefined); }}>补充方案上下文到草稿</button></>}
            {active && <p>{date(active.createdAt)}</p>}
            {task && <><p>{task.turns.length} 轮固定输入 · {task.events.length} 条宿主事件</p>{!!task.accesses?.length && <details><summary>实际文件访问（{task.accesses.length}）</summary><ul>{task.accesses.map((access) => <li key={access.callId}>{access.kind} · {access.tool}<pre>{access.paths.join('\n')}</pre></li>)}</ul></details>}{task.messages.map((message) => <div key={message.id}><strong>原始要求</strong><pre>{message.text}</pre></div>)}{task.error && <p role="alert" className="ts-error">{task.error}</p>}<details><summary>宿主事件</summary><ul>{task.events.filter((event) => event.tool || event.type === 'turn/end').slice(-12).map((event) => <li key={event.seq}>#{event.seq} · {event.tool ?? `第 ${event.turn} 轮`} · {event.status ?? event.type}</li>)}</ul></details></>}
            {conversationId && <div className="ts-detail-actions">{host?.openNative && <button className="ts-button" onClick={() => host.openNative?.(conversationId)}>在 DSH 中打开</button>}<button className="ts-button" onClick={() => { setRetry((value) => value + 1); setChatPanel(undefined); }}>重新连接对话</button><details><summary>技术详情</summary><p>会话 ID：{conversationId}</p></details></div>}
          </>}
        </section>}
        {host && conversationId ? activeDraft && stagedSessionId !== conversationId ? <div className="ts-chat-empty"><p>正在准备对话…</p><button className="ts-button" onClick={() => setRetry((value) => value + 1)}>重试连接</button></div> : <RunConversation key={`${conversationId}:${retry}`} sessions={host.sessions} seat={host.seat} sessionId={conversationId} bridge={{ context: snapshot ? formatContext(snapshot) : '', observe, prepare: active?.contextPrepared === false, prepared, registerContextAction }} /> : <div className="ts-chat-empty"><div className="ts-chat-orbit"><img src={brandIcon} alt="" width={62} height={62} /></div><h2>直接描述你的任务</h2><p>新建对话，提出任务或引用画布中的内容。</p><button className="ts-button ts-primary" onClick={() => void start()} disabled={!host || busy || !selectedWorkspace}>{busy ? '准备中…' : '新对话'}</button><small>首次发送后保存为一次尝试。</small>{!host && <p className="ts-note">当前为独立网页预览，请在 DSH 内使用会话。</p>}</div>}
      </aside>} /> }
      </div>
    </div>
  </div>;
}
