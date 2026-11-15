import { decodeProject, type MemberRole, type Project } from './domain';

interface PreviousGraph {
  members: Project['plans'][number]['members'];
  relations: Array<{ id: string; source: string; target: string; kind?: string; description?: string }>;
}
interface PreviousProject extends Omit<Project, 'schema' | 'blocks' | 'plans'> {
  schema: 1;
  blocks: Array<Project['blocks'][number] & { kind?: string }>;
  plans: Array<Omit<Project['plans'][number], 'members' | 'relations' | 'versions'> & PreviousGraph & { versions: Array<PreviousGraph & { id: string; number: number; savedAt: string }> }>;
}
export function upgradeProject(raw: string): Project {
  const previous = JSON.parse(raw) as PreviousProject;
  if (previous?.schema !== 1 || !Array.isArray(previous.blocks) || !Array.isArray(previous.plans)) throw new Error('待升级项目格式无效，已保留原文件。');
  const roles = new Map(previous.blocks.map((block) => {
    const role: MemberRole = ['instruction', 'rule', 'tool'].includes(block.kind ?? '') ? 'instruction' : block.kind === 'target' ? 'target' : block.kind === 'artifact' ? 'result' : ['file', 'material'].includes(block.kind ?? '') ? 'reference' : 'note';
    return [block.id, role];
  }));
  const graph = (value: PreviousGraph) => ({
    members: value.members.map((member) => ({ ...member, role: member.role ?? roles.get(member.blockId) ?? 'note' })),
    relations: value.relations.map(({ kind, ...relation }) => ({ ...relation, description: relation.description ?? (kind === 'modify' ? '修改目标' : kind === 'produce' ? '产物' : undefined) })),
  });
  const project = {
    ...previous, schema: 2, revision: previous.revision + 1,
    blocks: previous.blocks.map(({ kind: _kind, ...block }) => block),
    plans: previous.plans.map((plan) => ({ ...plan, ...graph(plan), versions: plan.versions.map((version) => ({ ...version, ...graph(version) })) })),
  };
  return decodeProject(JSON.stringify(project));
}
