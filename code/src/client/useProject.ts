import { useCallback, useEffect, useRef, useState } from 'react';
import {
  applyCommand,
  emptyProject,
  sha256Hex,
  type Command,
  type DiskDocStatus,
  type Project,
} from '../domain';
import type { ProjectApi } from '../project-api';

function buildPreviewProject(): { project: Project; diskStatuses: DiskDocStatus[] } {
  const now = new Date().toISOString();
  const reqV1 = '# 校园自习室预约系统 · 需求草案\n\n- 支持按教学楼/时间段预约座位\n- 支持扫码签到与超时释放\n- 暂未区分高峰期抢座限流策略';
  const reqV2 = '# 校园自习室预约系统 · 需求定稿\n\n- 支持按教学楼/时间段预约座位\n- 支持扫码签到与 15 分钟超时释放\n- 高峰期启用排队候补 + Redis 分布式锁防超卖';
  const archV1 = '# 并发预约架构方案（分支 B 产出）\n\n1. 采用 Redis Lua 原子脚本校验座位状态\n2. 异步落库 MySQL 预约流水表\n3. 签到超时由延迟队列自动回收';
  const d1v1 = sha256Hex(reqV1);
  const d1v2 = sha256Hex(reqV2);
  const d2v1 = sha256Hex(archV1);

  const project: Project = {
    schema: 3,
    revision: 4,
    documents: [
      {
        id: 'doc-req',
        path: 'docs/requirements.md',
        title: 'requirements.md',
        aiGenerated: false,
        versions: [
          { id: 'v1', docId: 'doc-req', number: 1, content: reqV1, sha256: d1v1, savedAt: now, author: 'user', originKind: 'user', lineage: { branchId: 'br-a', action: 'import' } },
          { id: 'v2', docId: 'doc-req', number: 2, content: reqV2, sha256: d1v2, savedAt: now, author: 'ai', originKind: 'ai', lineage: { branchId: 'br-b', turn: 2, action: 'ai-write', note: '补充高峰期限流与超时释放规则' } },
        ],
      },
      {
        id: 'doc-arch',
        path: 'docs/concurrency-arch.md',
        title: 'concurrency-arch.md',
        aiGenerated: true,
        versions: [
          { id: 'v3', docId: 'doc-arch', number: 1, content: archV1, sha256: d2v1, savedAt: now, author: 'ai', originKind: 'ai', lineage: { branchId: 'br-b', turn: 2, action: 'ai-write', note: '输出高并发防超卖方案' } },
        ],
      },
    ],
    branches: [
      {
        id: 'br-a',
        sessionId: 'preview-session-a',
        title: '主线 · 需求梳理',
        summary: '完成核心预约场景与状态机拆解，锁定初始需求草案 v1',
        status: 'exploring',
        x: 48,
        y: 64,
        createdAt: now,
        updatedAt: now,
        docLocks: { 'doc-req': 1 },
        docAccesses: [{ docId: 'doc-req', kind: 'attach', toVersion: 1, at: now }],
        starredTurns: [
          { turn: 1, starTitle: '明确 15 分钟未签到自动释放与信用分约束', question: '自习室占座怎么治理？', answer: '建议采用扫码签到 + 15 分钟超时自动释放 + 违约累计冷却。', starredAt: now },
        ],
        crossRefs: [],
        turnSnapshots: [
          { turn: 1, question: '自习室占座怎么治理？', answer: '建议采用扫码签到 + 15 分钟超时自动释放 + 违约累计冷却。', docLocks: { 'doc-req': 1 }, at: now },
        ],
        forkProposals: [],
      },
      {
        id: 'br-b',
        sessionId: 'preview-session-b',
        title: '分支 B · Redis 并发防超卖',
        summary: '基于主线第 1 轮分叉，迭代需求至 v2 并产出高并发架构文档',
        status: 'adopted',
        parentId: 'br-a',
        forkTurn: 1,
        forkKind: 'branch',
        x: 388,
        y: 44,
        createdAt: now,
        updatedAt: now,
        docLocks: { 'doc-req': 2, 'doc-arch': 1 },
        docAccesses: [
          { docId: 'doc-req', kind: 'write', fromVersion: 1, toVersion: 2, turn: 2, at: now },
          { docId: 'doc-arch', kind: 'create', toVersion: 1, turn: 2, at: now },
        ],
        starredTurns: [
          { turn: 2, starTitle: 'Redis Lua 原子锁 + 延迟队列回收，QPS 满足期末压测', question: '早 8 点抢座高峰怎么防止同一座位被两人同时订到？', answer: '使用 Redis Lua 原子锁占座，再异步落库 MySQL，15 分钟未签到由延迟队列释放。', starredAt: now },
        ],
        crossRefs: [],
        turnSnapshots: [
          { turn: 2, question: '早 8 点抢座高峰怎么防止同一座位被两人同时订到？', answer: '使用 Redis Lua 原子锁占座，再异步落库 MySQL，15 分钟未签到由延迟队列释放。', docLocks: { 'doc-req': 2, 'doc-arch': 1 }, at: now },
        ],
        forkProposals: [],
      },
    ],
  };

  const diskStatuses: DiskDocStatus[] = [
    { docId: 'doc-req', path: 'docs/requirements.md', exists: true, diskSha256: d1v2, matchedVersion: 2, latestVersion: 2 },
    { docId: 'doc-arch', path: 'docs/concurrency-arch.md', exists: true, diskSha256: d2v1, matchedVersion: 1, latestVersion: 1 },
  ];
  return { project, diskStatuses };
}

function diskStatusesEqual(a: readonly DiskDocStatus[], b: readonly DiskDocStatus[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i];
    const y = b[i];
    if (
      x.docId !== y.docId ||
      x.path !== y.path ||
      x.exists !== y.exists ||
      x.diskSha256 !== y.diskSha256 ||
      x.matchedVersion !== y.matchedVersion ||
      x.latestVersion !== y.latestVersion ||
      x.diskContent !== y.diskContent
    ) {
      return false;
    }
  }
  return true;
}

export function useProject(
  api: ProjectApi | undefined,
  sessionId: string | undefined,
  onError: (message: string) => void,
  preferredBranchId?: string,
  watchChanges?: (sessionId: string, onChange: () => void) => () => void,
) {
  const initialPreview = useRef(api ? undefined : buildPreviewProject());
  const [project, setProject] = useState<Project>(() => initialPreview.current?.project ?? emptyProject());
  const [diskStatuses, setDiskStatuses] = useState<DiskDocStatus[]>(() => initialPreview.current?.diskStatuses ?? []);
  const [location, setLocation] = useState(api ? '' : '网页预览 · 内存演示数据');
  const [branchId, setBranchId] = useState(() => initialPreview.current?.project.branches[0]?.id ?? '');
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(!api);
  const [loadedSessionId, setLoadedSessionId] = useState<string | undefined>(api ? undefined : 'preview');
  const [saveErrorText, setSaveErrorText] = useState('');
  const saveError = Boolean(saveErrorText);
  const current = useRef(project);
  const currentStatuses = useRef(diskStatuses);
  const currentLocation = useRef(location);
  const generation = useRef(0);
  const locked = useRef(false);
  const preferredBranchRef = useRef(preferredBranchId);
  preferredBranchRef.current = preferredBranchId;

  const receive = useCallback((value: Project, statuses: DiskDocStatus[], path?: string, force = false) => {
    const sameProject = !force && value.revision === current.current.revision && value.branches.length === current.current.branches.length && value.documents.length === current.current.documents.length;
    const sameStatuses = !force && diskStatusesEqual(statuses, currentStatuses.current);
    const samePath = path === undefined || path === currentLocation.current;
    if (sameProject && sameStatuses && samePath) return;

    if (!sameProject) {
      current.current = value;
      setProject(value);
    }
    if (!sameStatuses) {
      currentStatuses.current = statuses;
      setDiskStatuses(statuses);
    }
    if (path !== undefined && path !== currentLocation.current) {
      currentLocation.current = path;
      setLocation(path);
    }
    setBranchId((id) => {
      if (id && value.branches.some((b) => b.id === id)) return id;
      const pref = preferredBranchRef.current;
      if (pref && value.branches.some((b) => b.id === pref)) return pref;
      const real = value.branches.find((b) => !b.sessionId.startsWith('legacy-plan-'));
      return real?.id ?? value.branches[0]?.id ?? '';
    });
  }, []);

  const refresh = useCallback(async () => {
    if (!api || !sessionId || locked.current) return;
    try {
      const result = await api.read(sessionId);
      if (locked.current || result.project.revision < current.current.revision) return;
      receive(result.project, result.diskStatuses, result.location);
      setReady(true);
      setLoadedSessionId(sessionId);
      setSaveErrorText('');
    } catch (cause) {
      onError(cause instanceof Error ? cause.message : String(cause));
    }
  }, [api, sessionId, receive, onError]);

  useEffect(() => {
    const scope = ++generation.current;
    locked.current = false;
    setBusy(false);
    setSaveErrorText('');
    if (!api) {
      setReady(true);
      setLoadedSessionId('preview');
      return;
    }
    if (!sessionId) {
      setReady(false);
      setLoadedSessionId(undefined);
      receive(emptyProject(), [], '', true);
      return;
    }
    // Preserve already-committed project when transitioning from empty-workspace bootstrap (undefined -> first sid)
    const alreadyHasSession = current.current.branches.some((b) => b.sessionId === sessionId);
    if (!alreadyHasSession) {
      setReady(false);
      setLoadedSessionId(undefined);
      receive(emptyProject(), [], '', true);
    } else {
      setReady(true);
      setLoadedSessionId(sessionId);
    }
    let reading = false;
    let reported = false;
    let debounceTimer: number | undefined;
    async function sync() {
      if (reading || locked.current) return;
      reading = true;
      try {
        const result = await api!.read(sessionId!);
        if (generation.current !== scope || locked.current || result.project.revision < current.current.revision) return;
        receive(result.project, result.diskStatuses, result.location);
        setReady(true);
        setLoadedSessionId(sessionId);
        setSaveErrorText('');
        reported = true;
      } catch (cause) {
        if (generation.current === scope && !reported) {
          onError(cause instanceof Error ? cause.message : String(cause));
          reported = true;
        }
      } finally {
        reading = false;
      }
    }
    const triggerDebouncedSync = () => {
      if (debounceTimer !== undefined) window.clearTimeout(debounceTimer);
      debounceTimer = window.setTimeout(() => {
        debounceTimer = undefined;
        void sync();
      }, 250);
    };
    void sync();
    const unwatch = watchChanges?.(sessionId, triggerDebouncedSync);
    const interval = window.setInterval(() => void sync(), 2500);
    const focus = () => void sync();
    window.addEventListener('focus', focus);
    return () => {
      generation.current++;
      if (debounceTimer !== undefined) window.clearTimeout(debounceTimer);
      unwatch?.();
      window.clearInterval(interval);
      window.removeEventListener('focus', focus);
    };
  }, [api, sessionId, receive, onError, watchChanges]);

  async function runMutation<T extends { project: Project; diskStatuses: DiskDocStatus[]; location: string }>(
    fn: (rev: number, effectiveSessionId: string) => Promise<T>,
    overrideSessionId?: string,
  ): Promise<T> {
    if (locked.current) throw new Error('正在保存，请稍候。');
    const effectiveSessionId = overrideSessionId ?? sessionId;
    if (api && (!effectiveSessionId || (!ready && !overrideSessionId))) {
      throw new Error('工作空间服务尚未就绪，请检查工作区会话。');
    }
    locked.current = true;
    setBusy(true);
    const scope = generation.current;
    try {
      let baseRev = current.current.revision;
      if (api && overrideSessionId && (!ready || loadedSessionId !== overrideSessionId)) {
        const latest = await api.read(overrideSessionId);
        if (scope === generation.current) {
          receive(latest.project, latest.diskStatuses, latest.location);
          baseRev = latest.project.revision;
        }
      }
      const result = await fn(baseRev, effectiveSessionId ?? '');
      if (scope === generation.current) {
        receive(result.project, result.diskStatuses, result.location);
        setReady(true);
        if (effectiveSessionId) setLoadedSessionId(effectiveSessionId);
        setSaveErrorText('');
      }
      return result;
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause);
      if (api && effectiveSessionId && scope === generation.current && message.includes('工作空间已变化')) {
        try {
          const latest = await api.read(effectiveSessionId);
          if (scope === generation.current) {
            receive(latest.project, latest.diskStatuses, latest.location);
            const retried = await fn(latest.project.revision, effectiveSessionId);
            if (scope === generation.current) {
              receive(retried.project, retried.diskStatuses, retried.location);
              setReady(true);
              setLoadedSessionId(effectiveSessionId);
              setSaveErrorText('');
            }
            return retried;
          }
        } catch (retryCause) {
          if (scope === generation.current) {
            setSaveErrorText(retryCause instanceof Error ? retryCause.message : String(retryCause));
          }
          throw retryCause;
        }
      }
      if (scope === generation.current) setSaveErrorText(message);
      throw cause;
    } finally {
      if (scope === generation.current) {
        locked.current = false;
        setBusy(false);
      }
    }
  }

  async function execute(command: Command, overrideSessionId?: string) {
    const res = await runMutation(async (rev, sid) => {
      if (api) return api.command(sid, command, rev);
      const next = applyCommand(current.current, command, rev, 'user');
      return { project: next, diskStatuses, location };
    }, overrideSessionId);
    if (command.type === 'branch.create') {
      const created = res.project.branches.at(-1);
      if (created) setBranchId(created.id);
    }
    return res.project;
  }

  async function importPaths(targetBranchId: string, paths: readonly string[]) {
    if (!api || !sessionId) throw new Error('请在 DSH 桌面端导入项目文件。');
    const res = await runMutation((rev) => api.import(sessionId, targetBranchId, paths, rev));
    return res.project;
  }

  async function saveDoc(params: { docId: string; branchId: string; content: string; writeToDisk: boolean; note?: string }) {
    const res = await runMutation(async (rev) => {
      if (api) return api.saveDoc(sessionId!, { ...params, revision: rev });
      const next = applyCommand(
        current.current,
        {
          type: 'doc.saveVersion',
          docId: params.docId,
          branchId: params.branchId,
          content: params.content,
          sha256: sha256Hex(params.content),
          updateBranchLock: true,
          action: 'edit',
          note: params.note,
        },
        rev,
        'user',
      );
      const doc = next.documents.find((d) => d.id === params.docId)!;
      const nextStatuses = params.writeToDisk
        ? diskStatuses.map((s) => (s.docId === doc.id ? { ...s, diskSha256: doc.versions.at(-1)!.sha256, matchedVersion: doc.versions.length, latestVersion: doc.versions.length, diskContent: undefined } : s))
        : diskStatuses;
      return { project: next, diskStatuses: nextStatuses, location };
    });
    return res.project;
  }

  async function syncDiskDoc(params: { docId: string; branchId: string }) {
    if (!api || !sessionId) throw new Error('网页预览不支持磁盘同步。');
    const res = await runMutation((rev) => api.syncDiskDoc(sessionId, { ...params, revision: rev }));
    return res.project;
  }

  async function restoreDoc(params: { docId: string; versionNumber: number; branchId?: string }) {
    if (!api || !sessionId) throw new Error('网页预览不支持硬盘写入恢复。');
    return runMutation((rev) => api.restoreDoc(sessionId, { ...params, revision: rev }));
  }

  async function createDoc(params: { path: string; title?: string; content: string; branchId?: string; turn?: number; note?: string }) {
    const res = await runMutation(async (rev) => {
      if (api) return api.createDoc(sessionId!, { ...params, revision: rev });
      const next = applyCommand(
        current.current,
        {
          type: 'doc.create',
          path: params.path,
          title: params.title,
          content: params.content,
          sha256: sha256Hex(params.content),
          branchId: params.branchId,
          turn: params.turn,
          action: 'create',
          note: params.note,
        },
        rev,
        'user',
      );
      return { project: next, diskStatuses, location };
    });
    return res.project;
  }

  const branch = project.branches.find((b) => b.id === branchId);
  const isSessionLoaded = !api || (ready && Boolean(sessionId) && loadedSessionId === sessionId);

  return {
    project,
    diskStatuses,
    location,
    branchId,
    setBranchId,
    branch,
    busy,
    ready,
    isSessionLoaded,
    saveError,
    saveErrorText,
    refresh,
    execute,
    importPaths,
    saveDoc,
    syncDiskDoc,
    restoreDoc,
    createDoc,
  };
}
