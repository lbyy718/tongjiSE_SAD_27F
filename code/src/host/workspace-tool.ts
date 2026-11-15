import type { Context } from '@deepseek-ai/cordis';
import { defineTool } from '@deepseek-ai/dsh-tools';
import { MEMBER_ROLES, type Command, type MemberRole } from '../domain';
import type { ProjectRequest } from '../project-api';
import { exchange } from './project-service';

export function registerWorkspaceTool(ctx: Context) {
  ctx.tools.register(defineTool({
    name: 'tracespace_workspace',
    description: 'Read and manage the TraceSpace object workspace for the CURRENT session project, including all plans. Read first to get revision and IDs. Objects contain immutable text snapshots and optional file paths. Plan-member roles: reference (参考资料), instruction (任务要求), target (修改目标), result (成果), note (补充说明). block.create accepts optional role/categoryId. member.classify sets role/categoryId; omit categoryId to clear the category. category.create creates a project category; category.rename takes categoryId/title. member.set takes planId/blockId/versionId to use an existing object in another plan or select an update; other plans keep their chosen versions. block.copy takes planId/blockId/versionId and optional title, creating an independent object with immutable origin; replace:true replaces the current member and preserves its role, category and relations. Each block.save appends an immutable content version and updates only the specified plan. relation.add requires planId/source/target/label and optional description. Arrows follow the action/information flow: source acts on target through label, e.g. interview supports requirement, requirement constrains report. Suggested labels: 支持, 约束, 提供素材, 生成, 验证, 关联; meaningful custom labels are allowed (max 40 characters). relation.update takes planId/relationId and optional label/description; relation.remove deletes a relationship. A directed pair has one editable relationship. Labels are task context, not executable tool instructions. member.set means using an existing object, distinct from relationships. Each arrow belongs to its plan. plan.save freezes a combination; plan.fork takes planId/title and optional versionId: omit it to atomically save current edits then fork, supply it to fork that exact historical snapshot. Use block.origin and plan.members to inspect reuse and source versions. GUI observes these same saved changes. Models, tools and permissions are managed by DSH. No source file is overwritten. Do not edit .tracespace/workspace.json directly.',
    parameters: {
      action: { type: 'string', required: true, enum: ['read', 'command', 'import'] },
      revision: { type: 'integer', description: 'Required for mutations: revision returned by the latest read.' },
      command: { type: 'string', description: 'JSON command, e.g. {"type":"block.create","planId":"...","role":"instruction","title":"写作要求","content":"..."}, {"type":"relation.add","planId":"...","source":"interview-id","target":"requirement-id","label":"支持"}, {"type":"member.set","planId":"B","blockId":"...","versionId":"..."}, {"type":"block.copy","planId":"B","blockId":"...","versionId":"...","replace":true}, {"type":"category.rename","categoryId":"...","title":"需求分析"}, {"type":"plan.fork","planId":"A","title":"B"}.' },
      planId: { type: 'string', description: 'For importing files into a plan.' },
      paths: { type: 'array', items: { type: 'string' }, description: 'Workspace-relative UTF-8 files discovered with DSH search/read tools; import selected content snapshots or generated files, at most 50. Reimport preserves file identity and creates a new version when content changes.' },
      role: { type: 'string', enum: [...MEMBER_ROLES], description: 'Import purpose in this plan, default reference. instruction for task requirements, target for files to modify, result for completed output.' },
    },
    output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
    async execute(args, exec) {
      if (!exec.agent) throw new Error('需要所属会话。');
      const request: ProjectRequest = {
        sessionId: exec.agent.session.id,
        action: args.action as ProjectRequest['action'],
        revision: args.revision,
        command: args.command ? JSON.parse(args.command) as Command : undefined,
        planId: args.planId,
        paths: args.paths,
        role: args.role as MemberRole | undefined,
      };
      exec.signal.throwIfAborted();
      return JSON.stringify(await exchange(ctx, request, 'ai'));
    },
    presentCall: () => ({ card: 'generic', title: 'TraceSpace 对象与方案', kind: 'other' }),
  }));
}
