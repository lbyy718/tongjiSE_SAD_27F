import { useCallback, useEffect, useRef, useState } from 'react';
import { applyCommand, emptyProject, type Command, type Project } from '../domain';
import type { ProjectApi } from './ProjectCanvas';

export function useProject(api: ProjectApi | undefined, sessionId: string | undefined, onError: (message: string) => void) {
  const [project, setProject] = useState<Project>(emptyProject);
  const [location, setLocation] = useState('网页预览 · 内存数据');
  const [planId, setPlanId] = useState('');
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(!api);
  const [saveError, setSaveError] = useState(false);
  const current = useRef(project);
  const generation = useRef(0);
  const locked = useRef(false);
  const receive = useCallback((value: Project, path?: string) => {
    current.current = value;
    setProject(value);
    if (path) setLocation(path);
    setPlanId((id) => value.plans.some((plan) => plan.id === id) ? id : value.plans.at(-1)?.id ?? '');
  }, []);
  useEffect(() => {
    const scope = ++generation.current;
    locked.current = false; setBusy(false); setReady(!api); setSaveError(false);
    if (!api || !sessionId) { receive(emptyProject()); return; }
    receive(emptyProject());
    let reading = false;
    let reported = false;
    async function sync() {
      if (reading || locked.current) return;
      reading = true;
      try {
        const result = await api!.read(sessionId!);
        if (generation.current !== scope || locked.current || result.project.revision < current.current.revision) return;
        if (JSON.stringify(result.project) !== JSON.stringify(current.current) || !reported) receive(result.project, result.location);
        setReady(true); reported = true;
      } catch (cause) { if (generation.current === scope && !reported) { onError(cause instanceof Error ? cause.message : String(cause)); reported = true; } }
      finally { reading = false; }
    }
    void sync();
    const interval = window.setInterval(() => void sync(), 1500);
    const focus = () => void sync();
    window.addEventListener('focus', focus);
    return () => { generation.current++; window.clearInterval(interval); window.removeEventListener('focus', focus); };
  }, [api, sessionId, receive]);
  async function execute(command: Command) {
    if (locked.current) throw new Error('正在保存，请稍候。');
    if (api && (!sessionId || !ready)) throw new Error('对象服务尚未加载，请检查工作区会话。');
    locked.current = true; setBusy(true);
    const scope = generation.current;
    try {
      const before = current.current;
      const result = api ? await api.command(sessionId!, command, before.revision) : { project: applyCommand(before, command, before.revision, 'user'), location };
      if (scope === generation.current) {
        receive(result.project, result.location); setSaveError(false);
        if (command.type === 'plan.create' || command.type === 'plan.fork') setPlanId(result.project.plans.at(-1)!.id);
      }
      return result.project;
    } catch (cause) { if (scope === generation.current) setSaveError(true); throw cause; }
    finally { if (scope === generation.current) { locked.current = false; setBusy(false); } }
  }
  async function importPaths(paths: readonly string[]) {
    if (!api || !sessionId) throw new Error('请在 DSH 中导入项目文件。');
    if (!planId) throw new Error('请先创建对象方案。');
    if (locked.current) throw new Error('正在保存，请稍候。');
    locked.current = true; setBusy(true);
    const scope = generation.current;
    try {
      const result = await api.import(sessionId, planId, paths, current.current.revision);
      if (scope === generation.current) { receive(result.project, result.location); setSaveError(false); }
    } catch (cause) { if (scope === generation.current) setSaveError(true); throw cause; }
    finally { if (scope === generation.current) { locked.current = false; setBusy(false); } }
  }
  return { project, location, planId, setPlanId, plan: project.plans.find((plan) => plan.id === planId), busy, ready, saveError, execute, importPaths };
}
