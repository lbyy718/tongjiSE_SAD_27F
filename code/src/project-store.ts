import { mkdir, readFile, rename, writeFile, lstat, stat, realpath, open, unlink } from 'node:fs/promises';
import { join, relative, isAbsolute, resolve, dirname } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { TextDecoder } from 'node:util';
import {
  applyCommand,
  decodeProject,
  emptyProject,
  normalizeDocPath,
  type Command,
  type DiskDocStatus,
  type Project,
} from './domain';
import { upgradeProject } from './project-upgrade';

const FILE = 'workspace.json';
const queues = new Map<string, Promise<unknown>>();

export function nodeSha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

async function paths(cwd: string) {
  if (!isAbsolute(cwd)) throw new Error('项目目录必须是绝对路径。');
  const root = await realpath(cwd);
  const directory = join(root, '.tracespace');
  try {
    if ((await lstat(directory)).isSymbolicLink()) throw new Error('项目数据目录不能是符号链接。');
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code !== 'ENOENT') throw cause;
  }
  const file = join(directory, FILE);
  try {
    if ((await lstat(file)).isSymbolicLink()) throw new Error('项目数据文件不能是符号链接。');
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code !== 'ENOENT') throw cause;
  }
  return { root, directory, file };
}

function hasInternalDirSegment(relPath: string): boolean {
  return relPath.split(/[\\/]/).some((part) => part.toLowerCase() === '.tracespace');
}

/** Resolve a workspace-relative path strictly inside cwd (forbids .., absolute, .tracespace, symlinks escaping root). */
async function resolveWorkspaceTarget(cwd: string, relPath: string, allowMissing = false): Promise<{ root: string; normalized: string; target: string }> {
  const normalized = normalizeDocPath(relPath);
  const root = await realpath(cwd);
  const candidate = resolve(root, normalized);
  const rel = relative(root, candidate);
  if (rel === '..' || rel.startsWith(`..${process.platform === 'win32' ? '\\' : '/'}`) || isAbsolute(rel) || hasInternalDirSegment(rel)) {
    throw new Error('只能访问当前项目工作区内的文档文件。');
  }
  if (!allowMissing) {
    const resolved = await realpath(candidate);
    const resolvedRel = relative(root, resolved);
    if (resolvedRel === '..' || resolvedRel.startsWith(`..${process.platform === 'win32' ? '\\' : '/'}`) || isAbsolute(resolvedRel) || hasInternalDirSegment(resolvedRel)) {
      throw new Error('目标文件通过符号链接越出了当前项目目录。');
    }
    return { root, normalized: resolvedRel.replace(/\\/g, '/'), target: resolved };
  }
  // If target already exists (even as a symlink), verify it resolves inside root.
  try {
    const stat = await lstat(candidate);
    if (stat.isSymbolicLink()) {
      const resolved = await realpath(candidate);
      const resolvedRel = relative(root, resolved);
      if (resolvedRel === '..' || resolvedRel.startsWith(`..${process.platform === 'win32' ? '\\' : '/'}`) || isAbsolute(resolvedRel) || hasInternalDirSegment(resolvedRel)) {
        throw new Error('目标文件通过符号链接越出了当前项目目录。');
      }
    }
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code !== 'ENOENT') throw cause;
  }
  // Verify nearest existing ancestor stays inside root
  let probe = dirname(candidate);
  while (probe && probe !== root) {
    try {
      const realProbe = await realpath(probe);
      const probeRel = relative(root, realProbe);
      if (probeRel === '..' || probeRel.startsWith(`..${process.platform === 'win32' ? '\\' : '/'}`) || isAbsolute(probeRel) || hasInternalDirSegment(probeRel)) {
        throw new Error('目标目录越出了当前项目工作区。');
      }
      break;
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code !== 'ENOENT') throw cause;
      const parent = dirname(probe);
      if (parent === probe) break;
      probe = parent;
    }
  }
  return { root, normalized, target: candidate };
}

export async function readProject(cwd: string): Promise<Project> {
  const { file } = await paths(cwd);
  try {
    const raw = await readFile(file, 'utf8');
    const parsed = JSON.parse(raw) as { schema?: number };
    if (parsed?.schema === 1 || parsed?.schema === 2) {
      return updateProject(cwd, (current) => current);
    }
    return decodeProject(raw);
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === 'ENOENT') return emptyProject();
    throw cause;
  }
}

export async function changeProject(cwd: string, command: Command, revision: number, author: 'user' | 'ai'): Promise<Project> {
  return changeProjectBatch(cwd, [command], revision, author);
}

export async function changeProjectBatch(cwd: string, commands: readonly Command[], revision: number, author: 'user' | 'ai'): Promise<Project> {
  return updateProject(cwd, (current) => {
    if (current.revision !== revision) throw new Error('工作空间已变化，请刷新后重试。');
    let next = current;
    for (const command of commands) {
      next = applyCommand(next, command, next.revision, author, randomUUID);
    }
    return next;
  });
}

const LOCK_RETRY_ATTEMPTS = 15;
const LOCK_RETRY_DELAY_MS = 40;
const STALE_LOCK_MS = 15_000;

async function acquireWorkspaceLock(lockPath: string) {
  for (let attempt = 0; attempt < LOCK_RETRY_ATTEMPTS; attempt += 1) {
    try {
      return await open(lockPath, 'wx');
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException)?.code !== 'EEXIST') throw cause;
      try {
        const info = await stat(lockPath);
        if (Date.now() - info.mtimeMs > STALE_LOCK_MS) {
          await unlink(lockPath).catch(() => {});
          continue;
        }
      } catch {
        continue;
      }
      if (attempt < LOCK_RETRY_ATTEMPTS - 1) {
        await new Promise((resolve) => setTimeout(resolve, LOCK_RETRY_DELAY_MS));
      }
    }
  }
  throw new Error('项目正在由其他进程保存。请稍后重试；异常退出遗留的 workspace.lock 需确认无写入进程后移除。');
}

export async function updateProject(cwd: string, update: (current: Project) => Project): Promise<Project> {
  const root = await realpath(cwd);
  const previous = queues.get(root) ?? Promise.resolve();
  const operation = previous.catch(() => {}).then(async () => {
    const { directory, file } = await paths(root);
    await mkdir(directory, { recursive: true });
    const lockPath = join(directory, 'workspace.lock');
    const lock = await acquireWorkspaceLock(lockPath);
    let temporary: string | undefined;
    try {
      let raw: string | undefined;
      try {
        raw = await readFile(file, 'utf8');
      } catch (cause) {
        if ((cause as NodeJS.ErrnoException).code !== 'ENOENT') throw cause;
      }
      const parsedSchema = raw !== undefined ? (JSON.parse(raw) as { schema?: number })?.schema : undefined;
      const upgrading = parsedSchema === 1 || parsedSchema === 2;
      const current = raw === undefined ? emptyProject() : upgrading ? upgradeProject(raw) : decodeProject(raw);
      const next = update(current);
      if (next === current && !upgrading) return current;
      if (upgrading) {
        const backup = join(directory, 'workspace.before-v3.json');
        try {
          await writeFile(backup, raw!, { encoding: 'utf8', flag: 'wx' });
        } catch (cause) {
          if ((cause as NodeJS.ErrnoException).code !== 'EEXIST') throw cause;
        }
      }
      decodeProject(JSON.stringify(next));
      const serialized = `${JSON.stringify(next, null, 2)}\n`;
      if (Buffer.byteLength(serialized, 'utf8') > 12_000_000) {
        throw new Error('项目快照超过 12MB，请精简文档内容；本次更改未保存。');
      }
      temporary = join(directory, `${randomUUID()}.tmp`);
      await writeFile(temporary, serialized, { encoding: 'utf8', flag: 'wx' });
      await rename(temporary, file);
      temporary = undefined;
      return next;
    } finally {
      await lock.close();
      await unlink(lockPath).catch(() => {});
      if (temporary) await unlink(temporary).catch(() => {});
    }
  });
  queues.set(root, operation);
  try {
    return await operation;
  } finally {
    if (queues.get(root) === operation) queues.delete(root);
  }
}

export async function importFile(cwd: string, filePath: string): Promise<{ path: string; title: string; content: string; sha256: string }> {
  const { normalized, target } = await resolveWorkspaceTarget(cwd, filePath, false);
  const handle = await open(target, 'r');
  try {
    const before = await handle.stat();
    if (!before.isFile() || before.size > 2_000_000) {
      throw new Error('文档导入支持 2MB 以内的 UTF-8 文本文件。');
    }
    const bytes = await handle.readFile();
    const after = await handle.stat();
    if (before.mtimeMs !== after.mtimeMs || before.size !== after.size) {
      throw new Error('文件正在变化，请重新导入。');
    }
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    if (text.includes('\0')) throw new Error('二进制文件暂不支持作为文本文档导入。');
    return {
      path: normalized,
      title: normalized.split('/').at(-1)!,
      content: text,
      sha256: nodeSha256(text),
    };
  } finally {
    await handle.close();
  }
}

/** Atomically write UTF-8 text to a workspace-relative path strictly inside cwd. */
export async function writeDiskFile(cwd: string, filePath: string, content: string): Promise<{ path: string; sha256: string }> {
  if (typeof content !== 'string' || content.length > 2_000_000) {
    throw new Error('写入文档内容超过 2MB 上限。');
  }
  const { normalized, target } = await resolveWorkspaceTarget(cwd, filePath, true);
  await mkdir(dirname(target), { recursive: true });
  const tempPath = `${target}.${randomUUID().slice(0, 8)}.tracespace.tmp`;
  try {
    await writeFile(tempPath, content, { encoding: 'utf8', flag: 'wx' });
    await rename(tempPath, target);
  } catch (cause) {
    await unlink(tempPath).catch(() => {});
    throw cause;
  }
  return { path: normalized, sha256: nodeSha256(content) };
}

/** Read current disk content & sha256 if file exists and is valid UTF-8 text. Distinguishes ENOENT from read errors. */
export async function readDiskFileIfExists(
  cwd: string,
  filePath: string,
): Promise<
  | { exists: false }
  | { exists: true; content: string; sha256: string }
  | { exists: true; unreadableReason: string }
> {
  try {
    const { content, sha256 } = await importFile(cwd, filePath);
    return { exists: true, content, sha256 };
  } catch (cause) {
    const code = (cause as NodeJS.ErrnoException)?.code;
    if (code === 'ENOENT' || code === 'ENOTDIR') return { exists: false };
    return { exists: true, unreadableReason: cause instanceof Error ? cause.message : String(cause) };
  }
}

/** Inspect all tracked documents in a Project against the real workspace disk (L1 Disk Drift detection). */
export async function inspectDiskStatuses(cwd: string, project: Project, includeDiffContent = true): Promise<DiskDocStatus[]> {
  return Promise.all(
    project.documents.map(async (doc): Promise<DiskDocStatus> => {
      const latestVersion = doc.versions.length;
      const disk = await readDiskFileIfExists(cwd, doc.path);
      if (!disk.exists) {
        return { docId: doc.id, path: doc.path, exists: false, latestVersion };
      }
      if ('unreadableReason' in disk) {
        return { docId: doc.id, path: doc.path, exists: true, latestVersion };
      }
      const matched = doc.versions.find((v) => v.sha256 === disk.sha256)?.number;
      const includeContent = includeDiffContent && matched === undefined && disk.content.length <= 200_000;
      return {
        docId: doc.id,
        path: doc.path,
        exists: true,
        diskSha256: disk.sha256,
        matchedVersion: matched,
        latestVersion,
        ...(includeContent ? { diskContent: disk.content } : {}),
      };
    }),
  );
}

/** Run an async project update + optional disk side effect inside the per-workspace serialized queue. */
async function updateProjectWithDisk<T>(
  cwd: string,
  task: (current: Project) => Promise<{ next: Project; result: T }>,
): Promise<T> {
  const root = await realpath(cwd);
  const previous = queues.get(root) ?? Promise.resolve();
  const operation = previous.catch(() => {}).then(async () => {
    const { directory, file } = await paths(root);
    await mkdir(directory, { recursive: true });
    const lockPath = join(directory, 'workspace.lock');
    const lock = await acquireWorkspaceLock(lockPath);
    let temporary: string | undefined;
    try {
      let raw: string | undefined;
      try {
        raw = await readFile(file, 'utf8');
      } catch (cause) {
        if ((cause as NodeJS.ErrnoException).code !== 'ENOENT') throw cause;
      }
      const parsedSchema = raw !== undefined ? (JSON.parse(raw) as { schema?: number })?.schema : undefined;
      const upgrading = parsedSchema === 1 || parsedSchema === 2;
      const current = raw === undefined ? emptyProject() : upgrading ? upgradeProject(raw) : decodeProject(raw);
      const { next, result } = await task(current);
      if (next !== current || upgrading) {
        if (upgrading) {
          const backup = join(directory, 'workspace.before-v3.json');
          try {
            await writeFile(backup, raw!, { encoding: 'utf8', flag: 'wx' });
          } catch (cause) {
            if ((cause as NodeJS.ErrnoException).code !== 'EEXIST') throw cause;
          }
        }
        decodeProject(JSON.stringify(next));
        const serialized = `${JSON.stringify(next, null, 2)}\n`;
        if (Buffer.byteLength(serialized, 'utf8') > 12_000_000) {
          throw new Error('项目快照超过 12MB，请精简文档内容；本次更改未保存。');
        }
        temporary = join(directory, `${randomUUID()}.tmp`);
        await writeFile(temporary, serialized, { encoding: 'utf8', flag: 'wx' });
        await rename(temporary, file);
        temporary = undefined;
      }
      return result;
    } finally {
      await lock.close();
      await unlink(lockPath).catch(() => {});
      if (temporary) await unlink(temporary).catch(() => {});
    }
  });
  queues.set(root, operation);
  try {
    return await operation;
  } finally {
    if (queues.get(root) === operation) queues.delete(root);
  }
}

/**
 * L1 Rule 1: Save edited document snapshot and optionally write to disk (serialized under workspace lock).
 */
export async function saveDocEdit(
  cwd: string,
  params: { docId: string; branchId: string; content: string; writeToDisk: boolean; turn?: number; revision?: number; author: 'user' | 'ai'; note?: string },
): Promise<Project> {
  const digest = nodeSha256(params.content);
  return updateProjectWithDisk(cwd, async (current) => {
    if (params.revision !== undefined && current.revision !== params.revision) throw new Error('工作空间已变化，请刷新后重试。');
    const doc = current.documents.find((d) => d.id === params.docId);
    if (!doc) throw new Error('目标文档不存在。');
    let next = current;
    if (params.writeToDisk) {
      // If disk has unsaved external edits before overwriting, preserve a backup snapshot first.
      const disk = await readDiskFileIfExists(cwd, doc.path);
      if (disk.exists && !('unreadableReason' in disk) && !doc.versions.some((v) => v.sha256 === disk.sha256)) {
        next = applyCommand(
          next,
          {
            type: 'doc.saveVersion',
            docId: params.docId,
            branchId: params.branchId,
            content: disk.content,
            sha256: disk.sha256,
            updateBranchLock: false,
            originKind: 'backup',
            action: 'backup',
            note: params.author === 'ai' ? 'AI 覆写硬盘前的自动兜底快照' : '保存覆写硬盘前的自动兜底快照',
          },
          next.revision,
          'user',
          randomUUID,
        );
      }
    }
    next = applyCommand(
      next,
      {
        type: 'doc.saveVersion',
        docId: params.docId,
        branchId: params.branchId,
        turn: params.turn,
        content: params.content,
        sha256: digest,
        updateBranchLock: true,
        originKind: params.author,
        action: params.author === 'ai' ? 'ai-write' : 'edit',
        note: params.note,
      },
      next.revision,
      params.author,
      randomUUID,
    );
    if (params.writeToDisk) {
      await writeDiskFile(cwd, doc.path, params.content);
    }
    return { next, result: next };
  });
}

/**
 * L1 Rule 3: Snapshot external disk edits into v(N+1) and update the active branch lock.
 */
export async function syncDocFromDisk(
  cwd: string,
  params: { docId: string; branchId: string; revision: number },
): Promise<Project> {
  return updateProjectWithDisk(cwd, async (stored) => {
    if (stored.revision !== params.revision) throw new Error('工作空间已变化，请刷新后重试。');
    const doc = stored.documents.find((d) => d.id === params.docId);
    if (!doc) throw new Error('目标文档不存在。');
    const disk = await importFile(cwd, doc.path);
    const next = applyCommand(
      stored,
      {
        type: 'doc.saveVersion',
        docId: params.docId,
        branchId: params.branchId,
        content: disk.content,
        sha256: disk.sha256,
        updateBranchLock: true,
        originKind: 'user',
        action: 'disk-sync',
        note: '同步外部编辑器改盘内容',
      },
      stored.revision,
      'user',
      randomUUID,
    );
    return { next, result: next };
  });
}

/**
 * L1 Rule 4: Explicitly restore a historical snapshot vN onto disk.
 * Always validates revision under lock, refuses to overwrite unreadable files without backup,
 * and saves an automatic backup snapshot if current disk content is unsaved.
 */
export async function restoreDocVersionToDisk(
  cwd: string,
  params: { docId: string; versionNumber: number; branchId?: string; revision: number },
): Promise<{ project: Project; backedUpVersion?: number }> {
  return updateProjectWithDisk(cwd, async (stored) => {
    if (stored.revision !== params.revision) throw new Error('工作空间已变化，请刷新后重试。');
    const doc = stored.documents.find((d) => d.id === params.docId);
    if (!doc) throw new Error('目标文档不存在。');
    const targetVer = doc.versions.find((v) => v.number === params.versionNumber);
    if (!targetVer) throw new Error(`文档版本 v${params.versionNumber} 不存在。`);

    const disk = await readDiskFileIfExists(cwd, doc.path);
    if (disk.exists && 'unreadableReason' in disk) {
      throw new Error(`无法读取当前硬盘文件进行兜底备份，已中止覆写以防丢数据：${disk.unreadableReason}`);
    }

    let next = stored;
    let backedUpVersion: number | undefined;
    if (disk.exists && !doc.versions.some((v) => v.sha256 === disk.sha256)) {
      next = applyCommand(
        stored,
        {
          type: 'doc.saveVersion',
          docId: params.docId,
          branchId: params.branchId,
          content: disk.content,
          sha256: disk.sha256,
          updateBranchLock: false,
          originKind: 'backup',
          action: 'backup',
          note: `恢复 v${params.versionNumber} 到硬盘前的自动兜底快照`,
        },
        stored.revision,
        'user',
        randomUUID,
      );
      backedUpVersion = next.documents.find((d) => d.id === params.docId)?.versions.length;
    }

    await writeDiskFile(cwd, doc.path, targetVer.content);
    return { next, result: { project: next, backedUpVersion } };
  });
}

/** Create a brand-new real file on disk and register it in TraceSpace (validated under lock before touching disk). */
export async function createDiskDoc(
  cwd: string,
  params: { path: string; title?: string; content: string; branchId?: string; turn?: number; revision?: number; author: 'user' | 'ai'; note?: string },
): Promise<Project> {
  const normalized = normalizeDocPath(params.path);
  const digest = nodeSha256(params.content);
  return updateProjectWithDisk(cwd, async (stored) => {
    if (params.revision !== undefined && stored.revision !== params.revision) throw new Error('工作空间已变化，请刷新后重试。');
    let next = stored;
    const existingDisk = await readDiskFileIfExists(cwd, normalized);
    if (existingDisk.exists && 'unreadableReason' in existingDisk) {
      throw new Error(`目标路径已有不可读文件，已中止覆盖：${existingDisk.unreadableReason}`);
    }
    const existingDoc = stored.documents.find((d) => d.path === normalized);
    if (existingDisk.exists && !existingDoc && existingDisk.sha256 !== digest) {
      // Preserve pre-existing untracked disk file as v1 backup before writing new content.
      next = applyCommand(
        next,
        {
          type: 'doc.create',
          path: normalized,
          title: params.title,
          content: existingDisk.content,
          sha256: existingDisk.sha256,
          branchId: params.branchId,
          originKind: 'backup',
          action: 'backup',
          note: '新建落盘覆盖已有同名文件前的自动兜底快照',
        },
        next.revision,
        'user',
        randomUUID,
      );
    }
    next = applyCommand(
      next,
      {
        type: 'doc.create',
        path: normalized,
        title: params.title,
        content: params.content,
        sha256: digest,
        branchId: params.branchId,
        turn: params.turn,
        aiGenerated: params.author === 'ai',
        originKind: params.author,
        action: params.author === 'ai' ? 'ai-write' : 'create',
        note: params.note,
      },
      next.revision,
      params.author,
      randomUUID,
    );
    await writeDiskFile(cwd, normalized, params.content);
    return { next, result: next };
  });
}

export async function ensureProjectDirectory(cwd: string): Promise<string> {
  return dirname((await paths(cwd)).file);
}
