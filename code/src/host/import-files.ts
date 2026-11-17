import { applyCommand, MEMBER_ROLES, type Command, type MemberRole } from '../domain';
import { importFile, updateProject } from '../project-store';

export async function importProjectFiles(cwd: string, planId: string, paths: string[], revision: number, author: 'user' | 'ai', purpose: MemberRole = 'reference') {
  const snapshots = await Promise.all(paths.map((path) => importFile(cwd, path)));
  if (!MEMBER_ROLES.includes(purpose)) throw new Error('导入用途无效。');
  return updateProject(cwd, (current) => {
    if (current.revision !== revision) throw new Error('工作空间已变化，请刷新后重试。');
    let next = current;
    const act = (command: Command) => { next = applyCommand(next, command, next.revision, author); };
    for (const snapshot of snapshots) {
      const plan = next.plans.find((item) => item.id === planId);
      if (!plan) throw new Error('方案不存在。');
      const block = next.blocks.find((item) => !item.origin && item.versions.at(-1)?.path === snapshot.path);
      let blockId: string;
      if (block) {
        blockId = block.id;
        if (!plan.members.some((item) => item.blockId === blockId)) act({ type: 'member.set', planId, blockId, versionId: block.versions.at(-1)!.id });
        const selected = next.plans.find((item) => item.id === planId)!.members.find((item) => item.blockId === blockId)!;
        if (block.versions.find((item) => item.id === selected.versionId)?.content !== snapshot.content) act({ type: 'block.save', planId, blockId, ...snapshot });
      } else {
        act({ type: 'block.create', planId, role: purpose, ...snapshot });
        blockId = next.blocks.at(-1)!.id;
      }
      act({ type: 'member.classify', planId, blockId, role: purpose, categoryId: plan.members.find((item) => item.blockId === blockId)?.categoryId });
    }
    return next;
  });
}
