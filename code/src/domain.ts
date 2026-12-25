export const BRANCH_STATUSES = ['exploring', 'adopted', 'archived'] as const;
export type BranchStatus = typeof BRANCH_STATUSES[number];

export const branchStatusLabel: Record<BranchStatus, string> = {
  exploring: '探索中',
  adopted: '已采纳',
  archived: '已归档',
};

export type DocOriginKind = 'user' | 'ai' | 'backup';
export type DocLineageAction = 'import' | 'edit' | 'ai-write' | 'restore' | 'disk-sync' | 'backup' | 'create';

export interface DocLineage {
  branchId?: string;
  turn?: number;
  action: DocLineageAction;
  note?: string;
}

export interface DocVersion {
  id: string;
  docId: string;
  number: number;
  content: string;
  sha256: string;
  savedAt: string;
  author: 'user' | 'ai';
  originKind?: DocOriginKind;
  lineage?: DocLineage;
}

export interface DocumentRecord {
  id: string;
  path: string;
  title: string;
  aiGenerated?: boolean;
  versions: DocVersion[];
}

export interface StarredTurn {
  turn: number;
  seq?: number;
  messageId?: string;
  starTitle: string;
  question?: string;
  answer?: string;
  starredAt: string;
}

export type CrossRefKind = 'branch-summary' | 'branch-full' | 'turn' | 'doc-version';

export interface CrossRef {
  id: string;
  targetBranchId: string;
  kind: CrossRefKind;
  turn?: number;
  docId?: string;
  versionNumber?: number;
  label: string;
  createdAt: string;
}

export interface BranchDocAccess {
  docId: string;
  kind: 'read' | 'write' | 'create' | 'attach';
  fromVersion?: number;
  toVersion: number;
  turn?: number;
  at: string;
}

export interface TurnSnapshot {
  turn: number;
  seq?: number;
  messageId?: string;
  question?: string;
  answer?: string;
  docLocks: Record<string, number>;
  at: string;
}

export interface ForkProposal {
  id: string;
  turn: number;
  seq?: number;
  suggestedTitle: string;
  reason: string;
  createdAt: string;
  acceptedBranchId?: string;
  dismissed?: boolean;
}

export interface Branch {
  id: string;
  sessionId: string;
  title: string;
  summary: string;
  status: BranchStatus;
  parentId?: string;
  forkTurn?: number;
  forkAtSeq?: number;
  forkKind?: 'branch' | 'rewrite';
  x: number;
  y: number;
  createdAt: string;
  updatedAt: string;
  docLocks: Record<string, number>;
  docAccesses: BranchDocAccess[];
  starredTurns: StarredTurn[];
  crossRefs: CrossRef[];
  turnSnapshots: TurnSnapshot[];
  forkProposals?: ForkProposal[];
}

export interface PendingSession {
  sessionId: string;
  branchId?: string;
  parentBranchId?: string;
  forkTurn?: number;
  forkAtSeq?: number;
  forkKind?: 'branch' | 'rewrite';
  title?: string;
}

export interface Project {
  schema: 3;
  revision: number;
  documents: DocumentRecord[];
  branches: Branch[];
  pendingSessions?: PendingSession[];
}

export interface DiskDocStatus {
  docId: string;
  path: string;
  exists: boolean;
  diskSha256?: string;
  matchedVersion?: number;
  latestVersion: number;
  diskContent?: string;
}

export type Command =
  | {
      type: 'branch.create';
      sessionId: string;
      title: string;
      summary?: string;
      status?: BranchStatus;
      parentId?: string;
      forkTurn?: number;
      forkAtSeq?: number;
      forkKind?: 'branch' | 'rewrite';
      docLocks?: Record<string, number>;
      x?: number;
      y?: number;
    }
  | {
      type: 'branch.update';
      branchId: string;
      title?: string;
      summary?: string;
      status?: BranchStatus;
      x?: number;
      y?: number;
    }
  | {
      type: 'branch.layout';
      positions: Record<string, { x: number; y: number }>;
    }
  | { type: 'branch.delete'; branchId: string }
  | { type: 'branch.attachDoc'; branchId: string; docId: string; versionNumber?: number; kind?: 'read' | 'attach'; turn?: number }
  | { type: 'branch.detachDoc'; branchId: string; docId: string }
  | { type: 'branch.setDocLock'; branchId: string; docId: string; versionNumber: number }
  | {
      type: 'branch.toggleStar';
      branchId: string;
      turn: number;
      seq?: number;
      messageId?: string;
      starTitle?: string;
      question?: string;
      answer?: string;
    }
  | { type: 'branch.updateStarTitle'; branchId: string; turn: number; starTitle: string }
  | {
      type: 'branch.addCrossRef';
      branchId: string;
      targetBranchId: string;
      kind: CrossRefKind;
      label: string;
      turn?: number;
      docId?: string;
      versionNumber?: number;
    }
  | { type: 'branch.removeCrossRef'; branchId: string; refId: string }
  | { type: 'branch.proposeFork'; branchId: string; turn: number; seq?: number; suggestedTitle: string; reason: string }
  | { type: 'branch.resolveForkProposal'; branchId: string; proposalId: string; acceptedBranchId?: string; dismissed?: boolean }
  | {
      type: 'branch.recordTurn';
      branchId: string;
      turn: number;
      seq?: number;
      messageId?: string;
      question?: string;
      answer?: string;
    }
  | {
      type: 'doc.create';
      path: string;
      title?: string;
      content: string;
      sha256?: string;
      branchId?: string;
      turn?: number;
      aiGenerated?: boolean;
      originKind?: DocOriginKind;
      action?: DocLineageAction;
      note?: string;
    }
  | {
      type: 'doc.saveVersion';
      docId: string;
      content: string;
      sha256?: string;
      branchId?: string;
      turn?: number;
      updateBranchLock?: boolean;
      originKind?: DocOriginKind;
      action?: DocLineageAction;
      note?: string;
    };

export const emptyProject = (): Project => ({
  schema: 3,
  revision: 0,
  documents: [],
  branches: [],
});

/** Pure-JS SHA-256 hex digest (UTF-8), identical to Node crypto.createHash('sha256'). */
const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

export function sha256Hex(input: string): string {
  const bytes = new TextEncoder().encode(input);
  const bitLen = bytes.length * 8;
  const paddedLen = (((bytes.length + 9 + 63) >> 6) << 6);
  const buf = new Uint8Array(paddedLen);
  buf.set(bytes);
  buf[bytes.length] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;
  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const s0 = ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^ ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^ (w[i - 15] >>> 3);
      const s1 = ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^ ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + K[i] + w[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + temp1) >>> 0;
      d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
  }
  return [h0, h1, h2, h3, h4, h5, h6, h7].map((n) => n.toString(16).padStart(8, '0')).join('');
}

export function normalizeDocPath(raw: string): string {
  const replaced = raw.trim().replace(/\\/g, '/').replace(/\/+/g, '/');
  if (!replaced || replaced.includes('\0') || replaced.startsWith('/') || /^[a-zA-Z]:/.test(replaced)) {
    throw new Error(`文档路径无效：${raw}`);
  }
  const parts = replaced.split('/').filter((part) => part.length > 0 && part !== '.');
  if (parts.length === 0 || parts.some((part) => part === '..' || part.toLowerCase() === '.tracespace')) {
    throw new Error(`文档路径无效：${raw}`);
  }
  return parts.join('/');
}

/** Strip common Markdown syntax for clean single-line UI previews and search snippets. */
export function plainExcerpt(text: string | undefined, maxLen = 140): string {
  if (!text) return '';
  const cleaned = text
    .replace(/```[\s\S]*?```/g, ' [代码片段] ')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\((?:<[^>]+>|[^)]+)\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*$/g, '$1')
    .replace(/\(<[^)>\n]*[….]*$/g, '')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/(\*\*|__|\*|~~)/g, '')
    .replace(/^>\s?/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen)}…` : cleaned;
}

/** Accurate human-readable origin label for a document snapshot version. */
export function docOriginLabel(ver: DocVersion | undefined): { badge: string; short: string } {
  if (!ver) return { badge: '工作区读取', short: '读取' };
  if (ver.originKind === 'backup' || ver.lineage?.action === 'backup') {
    return { badge: '兜底备份', short: '备份' };
  }
  if (ver.lineage?.action === 'import') {
    return { badge: '工作区读取', short: '读取' };
  }
  if (ver.lineage?.action === 'disk-sync') {
    return { badge: '磁盘同步', short: '同步' };
  }
  if (ver.originKind === 'ai' || ver.author === 'ai' || ver.lineage?.action === 'ai-write') {
    return { badge: 'AI 生成', short: 'AI' };
  }
  return { badge: '用户保存', short: '用户' };
}

export function deriveStarTitle(answer?: string, question?: string, turn?: number): string {
  const source = plainExcerpt(answer || question || '', 400);
  if (!source) return turn ? `第 ${turn} 轮要点` : '标星重点';
  const sentence = source.split(/[。！？!?\n]/).find((part) => part.trim().length >= 4)?.trim() || source;
  return sentence.length > 28 ? `${sentence.slice(0, 28)}…` : sentence;
}

const textRequired = (value: unknown, label: string, max = 200): string => {
  if (typeof value !== 'string' || !value.trim() || value.length > max) {
    throw new Error(`${label}不能为空且最多 ${max} 字符。`);
  }
  return value.trim();
};

const textOptional = (value: unknown, label: string, max = 1000): string => {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string' || value.length > max) {
    throw new Error(`${label}必须是最多 ${max} 字符的文本。`);
  }
  return value.trim();
};

const contentValue = (value: unknown): string => {
  if (typeof value !== 'string' || value.length > 2_000_000) {
    throw new Error('文档内容必须是最多 200 万字符的文本。');
  }
  return value;
};

export function decodeProject(raw: string): Project {
  const value = JSON.parse(raw) as Project;
  if (
    value?.schema !== 3 ||
    !Number.isSafeInteger(value.revision) ||
    value.revision < 0 ||
    !Array.isArray(value.documents) ||
    !Array.isArray(value.branches)
  ) {
    throw new Error('TraceSpace 工作空间（schema 3）格式无效，已保留原文件。');
  }

  const docIds = new Set<string>();
  const docPaths = new Set<string>();
  const docVersionCounts = new Map<string, number>();

  for (const doc of value.documents) {
    if (!doc || typeof doc.id !== 'string' || !doc.id || docIds.has(doc.id)) {
      throw new Error('文档标识无效或重复。');
    }
    const normalizedPath = normalizeDocPath(doc.path);
    if (docPaths.has(normalizedPath)) {
      throw new Error(`文档路径重复：${normalizedPath}`);
    }
    textRequired(doc.title, '文档名称');
    if (!Array.isArray(doc.versions) || doc.versions.length === 0) {
      throw new Error('文档必须包含至少一个内容快照版本。');
    }
    const verIds = new Set<string>();
    doc.versions.forEach((ver, index) => {
      if (
        !ver ||
        typeof ver.id !== 'string' ||
        !ver.id ||
        verIds.has(ver.id) ||
        ver.docId !== doc.id ||
        ver.number !== index + 1 ||
        typeof ver.sha256 !== 'string' ||
        !ver.sha256 ||
        !Number.isFinite(Date.parse(ver.savedAt)) ||
        !['user', 'ai'].includes(ver.author)
      ) {
        throw new Error(`文档 ${doc.path} 的版本记录无效。`);
      }
      contentValue(ver.content);
      verIds.add(ver.id);
    });
    docIds.add(doc.id);
    docPaths.add(normalizedPath);
    docVersionCounts.set(doc.id, doc.versions.length);
  }

  const branchIds = new Set<string>();
  const sessionIds = new Set<string>();
  for (const branch of value.branches) {
    if (!branch || typeof branch.id !== 'string' || !branch.id || branchIds.has(branch.id)) {
      throw new Error('分支标识无效或重复。');
    }
    if (typeof branch.sessionId !== 'string' || !branch.sessionId || sessionIds.has(branch.sessionId)) {
      throw new Error('分支绑定的 DSH 会话标识无效或重复。');
    }
    textRequired(branch.title, '分支名称');
    if (typeof branch.summary !== 'string' || branch.summary.length > 1000) {
      throw new Error('分支概要无效。');
    }
    if (!BRANCH_STATUSES.includes(branch.status)) {
      throw new Error('分支状态无效。');
    }
    if (!Number.isFinite(branch.x) || !Number.isFinite(branch.y)) {
      throw new Error('分支坐标无效。');
    }
    if (!Number.isFinite(Date.parse(branch.createdAt)) || !Number.isFinite(Date.parse(branch.updatedAt))) {
      throw new Error('分支时间戳无效。');
    }
    if (!branch.docLocks || typeof branch.docLocks !== 'object') {
      throw new Error('分支文档版本锁无效。');
    }
    for (const [docId, verNum] of Object.entries(branch.docLocks)) {
      const maxVer = docVersionCounts.get(docId);
      if (!maxVer || !Number.isSafeInteger(verNum) || verNum < 1 || verNum > maxVer) {
        throw new Error(`分支 ${branch.title} 锁定了无效文档版本。`);
      }
    }
    if (!Array.isArray(branch.docAccesses) || !Array.isArray(branch.starredTurns) || !Array.isArray(branch.crossRefs) || !Array.isArray(branch.turnSnapshots)) {
      throw new Error('分支演进或标星结构无效。');
    }
    branchIds.add(branch.id);
    sessionIds.add(branch.sessionId);
  }

  for (const branch of value.branches) {
    if (branch.parentId && (branch.parentId === branch.id || !branchIds.has(branch.parentId))) {
      throw new Error(`分支 ${branch.title} 的父分支引用无效。`);
    }
  }

  return value;
}

function nextBranchPosition(project: Project, parentId?: string): { x: number; y: number } {
  if (parentId) {
    const parent = project.branches.find((b) => b.id === parentId);
    if (parent) {
      const siblings = project.branches.filter((b) => b.parentId === parentId).length;
      return { x: parent.x + 330, y: parent.y + siblings * 185 };
    }
  }
  const roots = project.branches.filter((b) => !b.parentId).length;
  return { x: 48, y: 48 + roots * 210 };
}

export function applyCommand(
  project: Project,
  command: Command,
  expectedRevision: number,
  author: 'user' | 'ai',
  idFactory: () => string = () => crypto.randomUUID(),
): Project {
  if (project.revision !== expectedRevision) {
    throw new Error('工作空间已变化，请刷新后重试。');
  }
  const next = structuredClone(project);
  const now = new Date().toISOString();

  const findBranch = (branchId: string): Branch => {
    const branch = next.branches.find((item) => item.id === branchId);
    if (!branch) throw new Error('目标分支不存在。');
    return branch;
  };
  const findDoc = (docId: string): DocumentRecord => {
    const doc = next.documents.find((item) => item.id === docId);
    if (!doc) throw new Error('目标文档不存在。');
    return doc;
  };

  if (command.type === 'branch.create') {
    if (next.branches.some((item) => item.sessionId === command.sessionId)) {
      throw new Error('该 DSH 会话已绑定分支。');
    }
    if (command.parentId && !next.branches.some((item) => item.id === command.parentId)) {
      throw new Error('父分支不存在。');
    }
    const parent = command.parentId ? next.branches.find((item) => item.id === command.parentId) : undefined;
    const locks: Record<string, number> = {};
    const seedLocks = command.docLocks ?? parent?.docLocks ?? {};
    for (const [docId, ver] of Object.entries(seedLocks)) {
      const doc = next.documents.find((item) => item.id === docId);
      if (doc && ver >= 1 && ver <= doc.versions.length) {
        locks[docId] = ver;
      }
    }
    const pos = nextBranchPosition(next, command.parentId);
    const inheritedSnapshots: TurnSnapshot[] = parent
      ? parent.turnSnapshots
          .filter((snap) => {
            if (command.forkTurn === undefined) return true;
            return command.forkKind === 'rewrite' ? snap.turn < command.forkTurn : snap.turn <= command.forkTurn;
          })
          .map((snap) => ({
            ...snap,
            docLocks: { ...snap.docLocks },
          }))
      : [];
    const branch: Branch = {
      id: idFactory(),
      sessionId: textRequired(command.sessionId, '会话标识', 256),
      title: textRequired(command.title, '分支名称'),
      summary: textOptional(command.summary, '分支概要', 1000) || (parent ? `从「${parent.title}」分叉探索` : '新对话探索主线'),
      status: command.status ?? 'exploring',
      parentId: command.parentId,
      forkTurn: command.forkTurn,
      forkAtSeq: command.forkAtSeq,
      forkKind: command.forkKind,
      x: command.x ?? pos.x,
      y: command.y ?? pos.y,
      createdAt: now,
      updatedAt: now,
      docLocks: locks,
      docAccesses: Object.entries(locks).map(([docId, toVersion]) => ({
        docId,
        kind: 'attach',
        toVersion,
        at: now,
      })),
      starredTurns: [],
      crossRefs: [],
      turnSnapshots: inheritedSnapshots,
      forkProposals: [],
    };
    next.branches.push(branch);
    if (next.pendingSessions) {
      next.pendingSessions = next.pendingSessions.filter((item) => item.sessionId !== branch.sessionId);
    }
  } else if (command.type === 'branch.update') {
    const branch = findBranch(command.branchId);
    if (command.title !== undefined) branch.title = textRequired(command.title, '分支名称');
    if (command.summary !== undefined) branch.summary = textOptional(command.summary, '分支概要', 1000);
    if (command.status !== undefined) {
      if (!BRANCH_STATUSES.includes(command.status)) throw new Error('分支状态无效。');
      branch.status = command.status;
    }
    if (command.x !== undefined && Number.isFinite(command.x)) branch.x = command.x;
    if (command.y !== undefined && Number.isFinite(command.y)) branch.y = command.y;
    branch.updatedAt = now;
  } else if (command.type === 'branch.layout') {
    let changed = false;
    for (const [bId, pos] of Object.entries(command.positions)) {
      const target = next.branches.find((item) => item.id === bId);
      if (!target || !pos) continue;
      if (Number.isFinite(pos.x) && Number.isFinite(pos.y) && (target.x !== pos.x || target.y !== pos.y)) {
        target.x = pos.x;
        target.y = pos.y;
        changed = true;
      }
    }
    if (!changed) return project;
  } else if (command.type === 'branch.delete') {
    const target = findBranch(command.branchId);
    next.branches = next.branches.filter((item) => item.id !== target.id);
    for (const branch of next.branches) {
      if (branch.parentId === target.id) {
        branch.parentId = target.parentId;
        delete branch.forkTurn;
        delete branch.forkAtSeq;
      }
      branch.crossRefs = branch.crossRefs.filter((ref) => ref.targetBranchId !== target.id);
    }
    if (next.pendingSessions) {
      next.pendingSessions = next.pendingSessions.map((pending) =>
        pending.parentBranchId === target.id
          ? { ...pending, parentBranchId: target.parentId, forkTurn: undefined, forkAtSeq: undefined }
          : pending,
      );
    }
  } else if (command.type === 'branch.attachDoc') {
    const branch = findBranch(command.branchId);
    const doc = findDoc(command.docId);
    const ver = command.versionNumber ?? doc.versions.length;
    if (ver < 1 || ver > doc.versions.length) throw new Error('指定文档版本不存在。');
    branch.docLocks[doc.id] = ver;
    branch.docAccesses.push({
      docId: doc.id,
      kind: command.kind ?? 'attach',
      toVersion: ver,
      turn: command.turn,
      at: now,
    });
    branch.updatedAt = now;
  } else if (command.type === 'branch.detachDoc') {
    const branch = findBranch(command.branchId);
    delete branch.docLocks[command.docId];
    branch.updatedAt = now;
  } else if (command.type === 'branch.setDocLock') {
    const branch = findBranch(command.branchId);
    const doc = findDoc(command.docId);
    if (command.versionNumber < 1 || command.versionNumber > doc.versions.length) {
      throw new Error('指定文档版本不存在。');
    }
    const prev = branch.docLocks[doc.id];
    branch.docLocks[doc.id] = command.versionNumber;
    if (prev !== command.versionNumber) {
      branch.docAccesses.push({
        docId: doc.id,
        kind: prev ? 'read' : 'attach',
        fromVersion: prev,
        toVersion: command.versionNumber,
        at: now,
      });
    }
    branch.updatedAt = now;
  } else if (command.type === 'branch.toggleStar') {
    const branch = findBranch(command.branchId);
    const existingIdx = branch.starredTurns.findIndex((item) => item.turn === command.turn);
    if (existingIdx >= 0) {
      branch.starredTurns.splice(existingIdx, 1);
    } else {
      const snap = branch.turnSnapshots.find((item) => item.turn === command.turn);
      const question = snap?.question || command.question;
      const answer = snap?.answer || command.answer;
      const starTitle = textOptional(command.starTitle, '标星短标题', 120) || deriveStarTitle(answer, question, command.turn);
      branch.starredTurns.push({
        turn: command.turn,
        seq: command.seq ?? snap?.seq,
        messageId: command.messageId ?? snap?.messageId,
        starTitle,
        question,
        answer,
        starredAt: now,
      });
      branch.starredTurns.sort((a, b) => a.turn - b.turn);
    }
    branch.updatedAt = now;
  } else if (command.type === 'branch.updateStarTitle') {
    const branch = findBranch(command.branchId);
    const star = branch.starredTurns.find((item) => item.turn === command.turn);
    if (!star) throw new Error('该轮尚未标星。');
    star.starTitle = textRequired(command.starTitle, '标星短标题', 120);
    branch.updatedAt = now;
  } else if (command.type === 'branch.addCrossRef') {
    const branch = findBranch(command.branchId);
    findBranch(command.targetBranchId);
    const duplicate = branch.crossRefs.some(
      (item) =>
        item.targetBranchId === command.targetBranchId &&
        item.kind === command.kind &&
        item.turn === command.turn &&
        item.docId === command.docId &&
        item.versionNumber === command.versionNumber,
    );
    if (duplicate) return project;
    branch.crossRefs.push({
      id: idFactory(),
      targetBranchId: command.targetBranchId,
      kind: command.kind,
      turn: command.turn,
      docId: command.docId,
      versionNumber: command.versionNumber,
      label: textRequired(command.label, '引用标签', 160),
      createdAt: now,
    });
    branch.updatedAt = now;
  } else if (command.type === 'branch.removeCrossRef') {
    const branch = findBranch(command.branchId);
    branch.crossRefs = branch.crossRefs.filter((item) => item.id !== command.refId);
    branch.updatedAt = now;
  } else if (command.type === 'branch.proposeFork') {
    const branch = findBranch(command.branchId);
    branch.forkProposals ??= [];
    branch.forkProposals.push({
      id: idFactory(),
      turn: command.turn,
      seq: command.seq,
      suggestedTitle: textRequired(command.suggestedTitle, '建议分支名', 100),
      reason: textRequired(command.reason, '分叉理由', 400),
      createdAt: now,
    });
    branch.updatedAt = now;
  } else if (command.type === 'branch.resolveForkProposal') {
    const branch = findBranch(command.branchId);
    const proposal = branch.forkProposals?.find((item) => item.id === command.proposalId);
    if (!proposal) throw new Error('分叉提议不存在。');
    if (command.acceptedBranchId) proposal.acceptedBranchId = command.acceptedBranchId;
    if (command.dismissed !== undefined) proposal.dismissed = command.dismissed;
    branch.updatedAt = now;
  } else if (command.type === 'branch.recordTurn') {
    const branch = findBranch(command.branchId);
    const existing = branch.turnSnapshots.find((item) => item.turn === command.turn);
    const sameLocks = (a: Record<string, number>, b: Record<string, number>) => {
      const aKeys = Object.keys(a);
      const bKeys = Object.keys(b);
      return aKeys.length === bKeys.length && aKeys.every((k) => a[k] === b[k]);
    };
    if (existing) {
      let changed = false;
      if (command.seq !== undefined && existing.seq !== command.seq) { existing.seq = command.seq; changed = true; }
      if (command.messageId !== undefined && existing.messageId !== command.messageId) { existing.messageId = command.messageId; changed = true; }
      if (command.question !== undefined && command.question.trim() && existing.question !== command.question) { existing.question = command.question; changed = true; }
      if (command.answer !== undefined && command.answer.trim() && existing.answer !== command.answer) { existing.answer = command.answer; changed = true; }
      if (!sameLocks(existing.docLocks, branch.docLocks)) { existing.docLocks = { ...branch.docLocks }; changed = true; }
      const star = branch.starredTurns.find((item) => item.turn === command.turn);
      if (star) {
        if (command.seq !== undefined && star.seq !== command.seq) { star.seq = command.seq; changed = true; }
        if (command.question && star.question !== command.question) { star.question = command.question; changed = true; }
        if (command.answer && star.answer !== command.answer) { star.answer = command.answer; changed = true; }
      }
      if (!changed) return project;
      existing.at = now;
    } else {
      branch.turnSnapshots.push({
        turn: command.turn,
        seq: command.seq,
        messageId: command.messageId,
        question: command.question,
        answer: command.answer,
        docLocks: { ...branch.docLocks },
        at: now,
      });
      branch.turnSnapshots.sort((a, b) => a.turn - b.turn);
      const star = branch.starredTurns.find((item) => item.turn === command.turn);
      if (star) {
        if (command.seq !== undefined) star.seq = command.seq;
        if (command.question) star.question = command.question;
        if (command.answer) star.answer = command.answer;
      }
    }
    branch.updatedAt = now;
  } else if (command.type === 'doc.create') {
    const normalizedPath = normalizeDocPath(command.path);
    const existing = next.documents.find((item) => item.path === normalizedPath);
    const text = contentValue(command.content);
    const digest = command.sha256 || sha256Hex(text);
    if (existing) {
      const latest = existing.versions.at(-1)!;
      if (latest.sha256 !== digest) {
        const verNum = existing.versions.length + 1;
        existing.versions.push({
          id: idFactory(),
          docId: existing.id,
          number: verNum,
          content: text,
          sha256: digest,
          savedAt: now,
          author,
          originKind: command.originKind ?? author,
          lineage: {
            branchId: command.branchId,
            turn: command.turn,
            action: command.action ?? (author === 'ai' ? 'ai-write' : 'edit'),
            note: command.note,
          },
        });
      }
      if (command.branchId) {
        const branch = findBranch(command.branchId);
        const prev = branch.docLocks[existing.id];
        const toVersion = existing.versions.length;
        branch.docLocks[existing.id] = toVersion;
        branch.docAccesses.push({
          docId: existing.id,
          kind: prev && prev !== toVersion ? 'write' : prev ? 'read' : 'attach',
          fromVersion: prev,
          toVersion,
          turn: command.turn,
          at: now,
        });
        branch.updatedAt = now;
      }
    } else {
      const docId = idFactory();
      const title = textOptional(command.title, '文档名称', 200) || normalizedPath.split('/').at(-1)!;
      const doc: DocumentRecord = {
        id: docId,
        path: normalizedPath,
        title,
        aiGenerated: command.aiGenerated ?? author === 'ai',
        versions: [
          {
            id: idFactory(),
            docId,
            number: 1,
            content: text,
            sha256: digest,
            savedAt: now,
            author,
            originKind: command.originKind ?? author,
            lineage: {
              branchId: command.branchId,
              turn: command.turn,
              action: command.action ?? (author === 'ai' ? 'ai-write' : 'import'),
              note: command.note,
            },
          },
        ],
      };
      next.documents.push(doc);
      if (command.branchId) {
        const branch = findBranch(command.branchId);
        branch.docLocks[docId] = 1;
        const isNewOutput = command.action === 'create' || command.action === 'ai-write' || command.aiGenerated === true;
        branch.docAccesses.push({
          docId,
          kind: isNewOutput ? 'create' : 'attach',
          toVersion: 1,
          turn: command.turn,
          at: now,
        });
        branch.updatedAt = now;
      }
    }
  } else if (command.type === 'doc.saveVersion') {
    const doc = findDoc(command.docId);
    const text = contentValue(command.content);
    const digest = command.sha256 || sha256Hex(text);
    const existingMatch = doc.versions.find((v) => v.sha256 === digest);
    let targetVerNum: number;
    if (existingMatch && command.action !== 'backup') {
      targetVerNum = existingMatch.number;
    } else {
      targetVerNum = doc.versions.length + 1;
      doc.versions.push({
        id: idFactory(),
        docId: doc.id,
        number: targetVerNum,
        content: text,
        sha256: digest,
        savedAt: now,
        author,
        originKind: command.originKind ?? author,
        lineage: {
          branchId: command.branchId,
          turn: command.turn,
          action: command.action ?? (author === 'ai' ? 'ai-write' : 'edit'),
          note: command.note,
        },
      });
    }
    if (command.branchId && command.updateBranchLock !== false) {
      const branch = findBranch(command.branchId);
      const prev = branch.docLocks[doc.id];
      branch.docLocks[doc.id] = targetVerNum;
      const isWriteAction =
        command.action === 'ai-write' || command.action === 'edit' || command.action === 'disk-sync';
      branch.docAccesses.push({
        docId: doc.id,
        kind: (prev && prev !== targetVerNum) || isWriteAction ? 'write' : 'attach',
        fromVersion: prev,
        toVersion: targetVerNum,
        turn: command.turn,
        at: now,
      });
      branch.updatedAt = now;
    }
  } else {
    throw new Error(`未知命令类型：${String((command as { type?: unknown }).type ?? '')}`);
  }

  next.revision += 1;
  return next;
}

/** Classify each locked document of a branch into the 3 inner-canvas columns (no duplicates). */
export interface BranchDocBuckets {
  inputs: Array<{ doc: DocumentRecord; version: number }>;
  iterated: Array<{ doc: DocumentRecord; fromVersion: number; toVersion: number }>;
  created: Array<{ doc: DocumentRecord; version: number }>;
}

export function classifyBranchDocuments(project: Project, branch: Branch): BranchDocBuckets {
  const parent = branch.parentId ? project.branches.find((b) => b.id === branch.parentId) : undefined;
  const parentForkTurn =
    branch.forkTurn !== undefined
      ? branch.forkKind === 'rewrite'
        ? branch.forkTurn - 1
        : branch.forkTurn
      : undefined;
  const parentForkSnap =
    parent && parentForkTurn !== undefined && parentForkTurn >= 1
      ? parent.turnSnapshots.find((s) => s.turn === parentForkTurn)
      : undefined;
  const inputs: BranchDocBuckets['inputs'] = [];
  const iterated: BranchDocBuckets['iterated'] = [];
  const created: BranchDocBuckets['created'] = [];

  for (const [docId, lockedVer] of Object.entries(branch.docLocks)) {
    const doc = project.documents.find((d) => d.id === docId);
    if (!doc) continue;
    const accesses = branch.docAccesses.filter((a) => a.docId === docId);
    const v1 = doc.versions[0];
    const createdHere =
      accesses.some((a) => a.kind === 'create') ||
      (v1?.lineage?.branchId === branch.id &&
        (v1.lineage.action === 'create' || v1.lineage.action === 'ai-write'));

    if (createdHere) {
      created.push({ doc, version: lockedVer });
      continue;
    }

    const writeAccesses = accesses.filter((a) => a.kind === 'write');
    const inheritedVer =
      parentForkSnap?.docLocks[docId] ??
      parent?.docLocks[docId] ??
      accesses[0]?.fromVersion ??
      accesses[0]?.toVersion ??
      lockedVer;
    const modifiedHere =
      writeAccesses.length > 0 ||
      doc.versions.some(
        (v) =>
          v.number > 1 &&
          v.number <= lockedVer &&
          v.lineage?.branchId === branch.id &&
          (v.lineage.action === 'edit' || v.lineage.action === 'ai-write' || v.lineage.action === 'disk-sync'),
      );

    const fromVer = (writeAccesses[0]?.fromVersion ?? Math.min(inheritedVer, lockedVer)) || 1;
    const lockedVersionByBranch = doc.versions.find(
      (v) =>
        v.number === lockedVer &&
        v.number > 1 &&
        v.lineage?.branchId === branch.id &&
        (v.lineage.action === 'edit' || v.lineage.action === 'ai-write' || v.lineage.action === 'disk-sync'),
    );
    if (modifiedHere && (fromVer !== lockedVer || Boolean(lockedVersionByBranch))) {
      iterated.push({ doc, fromVersion: fromVer, toVersion: lockedVer });
      continue;
    }

    inputs.push({ doc, version: lockedVer });
  }

  return { inputs, iterated, created };
}

/** Build dynamic system prompt context for the active branch. */
export function branchContext(project: Project, branchId: string, diskStatuses?: readonly DiskDocStatus[]): string {
  const branch = project.branches.find((item) => item.id === branchId);
  if (!branch) return '';
  const statusByDoc = new Map((diskStatuses ?? []).map((item) => [item.docId, item]));
  const lines: string[] = [];
  lines.push(`当前分支：${branch.title}（ID: ${branch.id}，状态：${branchStatusLabel[branch.status]}）`);
  if (branch.summary) lines.push(`当前进展概要：${branch.summary}`);
  if (branch.parentId) {
    const parent = project.branches.find((item) => item.id === branch.parentId);
    if (parent) {
      lines.push(`来源分叉：继承自「${parent.title}」${branch.forkTurn ? `第 ${branch.forkTurn} 轮` : ''}`);
    }
  }
  const lockedEntries = Object.entries(branch.docLocks);
  if (lockedEntries.length) {
    lines.push('\n【当前分支已锁定的文档快照（L1 逻辑隔离）】');
    for (const [docId, verNum] of lockedEntries) {
      const doc = project.documents.find((d) => d.id === docId);
      const ver = doc?.versions.find((v) => v.number === verNum);
      if (!doc || !ver) continue;
      const latestNum = doc.versions.length;
      const disk = statusByDoc.get(docId);
      const diskDrifted = Boolean(disk && (!disk.exists || disk.matchedVersion !== verNum));
      const behindSnapshot = latestNum > verNum;
      const note = diskDrifted
        ? `（注意：本分支锁定 v${verNum}，但工作区硬盘当前内容与 v${verNum} 不一致${!disk?.exists ? '（磁盘文件已缺失）' : disk?.matchedVersion ? `（硬盘当前为 v${disk.matchedVersion}）` : '（硬盘有未存版本的外部修改）'}，请严格以本分支锁定快照 v${verNum} 为准）`
        : behindSnapshot
          ? `（注意：本分支锁定 v${verNum}，工作区最新为 v${latestNum}，请优先以本分支锁定快照为准）`
          : '';
      lines.push(`- ${doc.path} [v${verNum}]${note}`);
      if ((behindSnapshot || diskDrifted) && ver.content.length <= 24000) {
        lines.push(`  <<< ${doc.path}@v${verNum} 快照正文 >>>\n${ver.content}\n  <<< 结束 >>>`);
      }
    }
  }
  if (branch.starredTurns.length) {
    lines.push('\n【本分支已标星重点轮次】');
    for (const star of branch.starredTurns) {
      lines.push(`- 第 ${star.turn} 轮 ★ ${star.starTitle}`);
    }
  }
  if (branch.crossRefs.length) {
    lines.push('\n【跨分支引用】');
    for (const ref of branch.crossRefs) {
      lines.push(`- ${ref.label}`);
    }
  }
  const others = project.branches.filter((b) => b.id !== branch.id && b.status !== 'archived');
  if (others.length) {
    lines.push('\n【同项目其他活跃分支（可用 tracespace_workspace 只读检索）】');
    for (const other of others) {
      lines.push(`- ${other.title}（id: ${other.id}，${branchStatusLabel[other.status]}，标星 ${other.starredTurns.length} 条）：${other.summary}`);
    }
  }
  return lines.join('\n');
}
