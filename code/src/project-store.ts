import { mkdir, readFile, rename, writeFile, lstat, realpath, open } from 'node:fs/promises';
import { join, relative, isAbsolute, resolve, dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { TextDecoder } from 'node:util';
import { applyCommand, decodeProject, emptyProject, type Command, type Project } from './domain';
import { upgradeProject } from './project-upgrade';

const FILE = 'workspace.json';
const queues = new Map<string, Promise<unknown>>();
async function paths(cwd: string) {
  if (!isAbsolute(cwd)) throw new Error('项目目录必须是绝对路径。');
  const root = await realpath(cwd);
  const directory = join(root, '.tracespace');
  try { if ((await lstat(directory)).isSymbolicLink()) throw new Error('项目数据目录不能是符号链接。'); }
  catch (cause) { if ((cause as NodeJS.ErrnoException).code !== 'ENOENT') throw cause; }
  const file = join(directory, FILE);
  try { if ((await lstat(file)).isSymbolicLink()) throw new Error('项目数据文件不能是符号链接。'); }
  catch (cause) { if ((cause as NodeJS.ErrnoException).code !== 'ENOENT') throw cause; }
  return { directory, file };
}
export async function readProject(cwd: string): Promise<Project> {
  const { file } = await paths(cwd);
  try {
    const raw = await readFile(file, 'utf8');
    return JSON.parse(raw)?.schema === 1 ? updateProject(cwd, (current) => current) : decodeProject(raw);
  }
  catch (cause) { if ((cause as NodeJS.ErrnoException).code === 'ENOENT') return emptyProject(); throw cause; }
}
export async function changeProject(cwd: string, command: Command, revision: number, author: 'user' | 'ai'): Promise<Project> {
  return changeProjectBatch(cwd, [command], revision, author);
}
export async function changeProjectBatch(cwd: string, commands: readonly Command[], revision: number, author: 'user' | 'ai'): Promise<Project> {
  return updateProject(cwd, (current) => {
    if (current.revision !== revision) throw new Error('工作空间已变化，请刷新后重试。');
    let next = current;
    for (const command of commands) next = applyCommand(next, command, next.revision, author, randomUUID);
    return next;
  });
}
export async function updateProject(cwd: string, update: (current: Project) => Project): Promise<Project> {
  const root = await realpath(cwd);
  const previous = queues.get(root) ?? Promise.resolve();
  const operation = previous.catch(() => {}).then(async () => {
    const { directory, file } = await paths(root);
    await mkdir(directory, { recursive: true });
    const lockPath = join(directory, 'workspace.lock');
    let lock;
    try { lock = await open(lockPath, 'wx'); }
    catch { throw new Error('项目正在由其他进程保存。请稍后重试；异常退出遗留的 workspace.lock 需确认无写入进程后移除。'); }
    let temporary: string | undefined;
    try {
      let raw: string | undefined;
      try { raw = await readFile(file, 'utf8'); }
      catch (cause) { if ((cause as NodeJS.ErrnoException).code !== 'ENOENT') throw cause; }
      const upgrading = raw !== undefined && JSON.parse(raw)?.schema === 1;
      const current = raw === undefined ? emptyProject() : upgrading ? upgradeProject(raw) : decodeProject(raw);
      const next = update(current);
      if (next === current && !upgrading) return current;
      if (upgrading) {
        const backup = join(directory, 'workspace.before-v2.json');
        try { await writeFile(backup, raw!, { encoding: 'utf8', flag: 'wx' }); }
        catch (cause) { if ((cause as NodeJS.ErrnoException).code !== 'EEXIST') throw cause; }
      }
      decodeProject(JSON.stringify(next));
      const serialized = `${JSON.stringify(next, null, 2)}\n`;
      if (Buffer.byteLength(serialized, 'utf8') > 6_000_000) throw new Error('首版项目快照超过 6MB，请减少对象内容；本次更改未保存。');
      temporary = join(directory, `${randomUUID()}.tmp`);
      await writeFile(temporary, serialized, { encoding: 'utf8', flag: 'wx' });
      await rename(temporary, file);
      temporary = undefined;
      return next;
    } finally {
      await lock.close();
      const { unlink } = await import('node:fs/promises');
      await unlink(lockPath);
      if (temporary) await unlink(temporary).catch(() => {});
    }
  });
  queues.set(root, operation);
  try { return await operation; }
  finally { if (queues.get(root) === operation) queues.delete(root); }
}
export async function importFile(cwd: string, path: string): Promise<{ path: string; title: string; content: string }> {
  if (typeof path !== 'string' || !path || path.includes('\0')) throw new Error('文件路径无效。');
  const root = await realpath(cwd);
  const target = await realpath(resolve(root, path));
  const local = relative(root, target);
  if (local === '..' || local.startsWith(`..${process.platform === 'win32' ? '\\' : '/'}`) || isAbsolute(local) || local.split(/[\\/]/).includes('.tracespace')) throw new Error('只能导入当前项目的数据文件。');
  const handle = await open(target, 'r');
  try {
    const before = await handle.stat();
    if (!before.isFile() || before.size > 2_000_000) throw new Error('首版对象导入支持 2MB 以内的 UTF-8 文本文件。');
    const bytes = await handle.readFile();
    const after = await handle.stat();
    if (before.mtimeMs !== after.mtimeMs || before.size !== after.size) throw new Error('文件正在变化，请重新导入。');
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    if (text.includes('\0')) throw new Error('二进制文件暂不支持作为文本对象导入。');
    const normalized = local.replace(/\\/g, '/');
    return { path: normalized, title: normalized.split('/').at(-1)!, content: text };
  } finally { await handle.close(); }
}
export async function ensureProjectDirectory(cwd: string): Promise<string> {
  return dirname((await paths(cwd)).file);
}
