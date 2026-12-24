import { randomUUID } from 'node:crypto';
import { applyCommand, type Command } from '../domain';
import { importFile, updateProject } from '../project-store';

export async function importProjectFiles(
  cwd: string,
  branchId: string,
  paths: string[],
  revision: number,
  author: 'user' | 'ai',
) {
  const snapshots = await Promise.all(paths.map((filePath) => importFile(cwd, filePath)));
  return updateProject(cwd, (current) => {
    if (current.revision !== revision) throw new Error('工作空间已变化，请刷新后重试。');
    let next = current;
    const act = (command: Command) => {
      next = applyCommand(next, command, next.revision, author, randomUUID);
    };
    for (const snapshot of snapshots) {
      if (!next.branches.some((item) => item.id === branchId)) throw new Error('目标分支不存在。');
      const existing = next.documents.find((doc) => doc.path === snapshot.path);
      if (existing) {
        const latest = existing.versions.at(-1)!;
        if (latest.sha256 !== snapshot.sha256) {
          act({
            type: 'doc.saveVersion',
            docId: existing.id,
            content: snapshot.content,
            sha256: snapshot.sha256,
            branchId,
            updateBranchLock: true,
            originKind: author,
            action: 'import',
            note: '重新导入更新后的磁盘文件',
          });
        } else {
          act({
            type: 'branch.attachDoc',
            branchId,
            docId: existing.id,
            versionNumber: latest.number,
            kind: 'attach',
          });
        }
      } else {
        act({
          type: 'doc.create',
          path: snapshot.path,
          title: snapshot.title,
          content: snapshot.content,
          sha256: snapshot.sha256,
          branchId,
          aiGenerated: false,
          originKind: author,
          action: 'import',
        });
      }
    }
    return next;
  });
}
