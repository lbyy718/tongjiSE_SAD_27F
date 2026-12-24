import {
  decodeProject,
  normalizeDocPath,
  sha256Hex,
  type Branch,
  type DocumentRecord,
  type Project,
} from './domain';

interface LegacyBlockVersion {
  id: string;
  blockId: string;
  number: number;
  title: string;
  content: string;
  path?: string;
  savedAt: string;
  author: 'user' | 'ai';
}
interface LegacyBlock {
  id: string;
  versions: LegacyBlockVersion[];
  origin?: { blockId: string; versionId: string };
}
interface LegacyMember {
  blockId: string;
  versionId: string;
  role?: string;
}
interface LegacyPlan {
  id: string;
  title: string;
  parent?: { planId: string; versionId: string };
  members: LegacyMember[];
  versions: Array<{ id: string; number: number; savedAt: string; members: LegacyMember[] }>;
}
interface LegacySessionTask {
  sessionId: string;
  planId: string;
  messages?: Array<{ id: string; text: string; at: string }>;
  turns?: Array<{ turn: number; planVersionId: string; messageIds: string[]; at: string }>;
}
interface LegacyProject {
  schema: 1 | 2;
  revision: number;
  blocks: LegacyBlock[];
  plans: LegacyPlan[];
  sessions?: LegacySessionTask[];
  pendingSessions?: Array<{ sessionId: string; planId?: string }>;
}

/** Upgrade legacy schema 1 or 2 workspace.json into schema 3 without losing content or session mappings. */
export function upgradeProject(raw: string): Project {
  const legacy = JSON.parse(raw) as LegacyProject;
  if ((legacy?.schema !== 1 && legacy?.schema !== 2) || !Array.isArray(legacy.blocks) || !Array.isArray(legacy.plans)) {
    throw new Error('待升级项目格式无效，已保留原文件。');
  }

  const now = new Date().toISOString();
  const usedPaths = new Set<string>();
  const blockToDocId = new Map<string, string>();
  const versionIdToNumber = new Map<string, number>();
  const documents: DocumentRecord[] = [];

  for (const block of legacy.blocks) {
    if (!block?.versions?.length) continue;
    const last = block.versions.at(-1)!;
    const rawPath = last.path?.trim() || `legacy/${last.title.replace(/[\\/:*?"<>|]/g, '_').slice(0, 60) || block.id}.md`;
    let candidatePath: string;
    try {
      candidatePath = normalizeDocPath(rawPath);
    } catch {
      candidatePath = `legacy/${block.id}.md`;
    }
    let uniquePath = candidatePath;
    let suffix = 2;
    while (usedPaths.has(uniquePath)) {
      const dot = candidatePath.lastIndexOf('.');
      uniquePath = dot > 0 ? `${candidatePath.slice(0, dot)}_${suffix}${candidatePath.slice(dot)}` : `${candidatePath}_${suffix}`;
      suffix += 1;
    }
    usedPaths.add(uniquePath);

    const doc: DocumentRecord = {
      id: block.id,
      path: uniquePath,
      title: last.title || uniquePath.split('/').at(-1)!,
      aiGenerated: block.versions[0]?.author === 'ai',
      versions: block.versions.map((ver, index) => {
        const num = index + 1;
        versionIdToNumber.set(ver.id, num);
        return {
          id: ver.id,
          docId: block.id,
          number: num,
          content: ver.content,
          sha256: sha256Hex(ver.content),
          savedAt: ver.savedAt || now,
          author: ver.author === 'ai' ? 'ai' : 'user',
          originKind: ver.author === 'ai' ? 'ai' : 'user',
          lineage: {
            action: index === 0 ? 'import' : ver.author === 'ai' ? 'ai-write' : 'edit',
            note: '自旧版工作区迁移',
          },
        };
      }),
    };
    blockToDocId.set(block.id, doc.id);
    documents.push(doc);
  }

  const planToBranchId = new Map<string, string>();
  const branches: Branch[] = [];
  const usedSessions = new Set<string>();

  for (let i = 0; i < legacy.plans.length; i++) {
    const plan = legacy.plans[i];
    const boundSession = legacy.sessions?.find((s) => s.planId === plan.id && !usedSessions.has(s.sessionId));
    const sessionId = boundSession?.sessionId ?? `legacy-plan-${plan.id}`;
    usedSessions.add(sessionId);

    const docLocks: Record<string, number> = {};
    for (const member of plan.members ?? []) {
      const docId = blockToDocId.get(member.blockId);
      const verNum = versionIdToNumber.get(member.versionId);
      if (docId && verNum) docLocks[docId] = verNum;
    }

    const savedAt = plan.versions?.at(-1)?.savedAt || now;
    const branch: Branch = {
      id: plan.id,
      sessionId,
      title: plan.title || `迁移分支 ${i + 1}`,
      summary: '从旧版方案工作区迁移',
      status: 'exploring',
      x: 48 + (i % 3) * 320,
      y: 48 + Math.floor(i / 3) * 200,
      createdAt: savedAt,
      updatedAt: savedAt,
      docLocks,
      docAccesses: Object.entries(docLocks).map(([docId, toVersion]) => ({
        docId,
        kind: 'attach',
        toVersion,
        at: savedAt,
      })),
      starredTurns: [],
      crossRefs: [],
      turnSnapshots: (boundSession?.turns ?? []).map((t) => ({
        turn: t.turn,
        question: t.messageIds
          .map((id) => boundSession?.messages?.find((m) => m.id === id)?.text ?? '')
          .filter(Boolean)
          .join('\n') || undefined,
        docLocks: { ...docLocks },
        at: t.at || savedAt,
      })),
      forkProposals: [],
    };
    planToBranchId.set(plan.id, branch.id);
    branches.push(branch);
  }

  for (const plan of legacy.plans) {
    if (plan.parent?.planId) {
      const child = branches.find((b) => b.id === plan.id);
      const parentId = planToBranchId.get(plan.parent.planId);
      if (child && parentId && parentId !== child.id) {
        child.parentId = parentId;
      }
    }
  }

  const project: Project = {
    schema: 3,
    revision: (legacy.revision ?? 0) + 1,
    documents,
    branches,
    pendingSessions: legacy.pendingSessions?.map((p) => ({
      sessionId: p.sessionId,
      branchId: p.planId ? planToBranchId.get(p.planId) : undefined,
    })),
  };

  return decodeProject(JSON.stringify(project));
}
