import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { build } from 'esbuild';
import { mkdtemp, mkdir, readFile, writeFile, rm, utimes } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const { outputFiles: [bundle] } = await build({
  absWorkingDir: root,
  stdin: {
    resolveDir: root,
    contents: "export * from './src/domain.ts'; export * from './src/project-store.ts'; export * from './src/session-bridge.ts';",
  },
  bundle: true,
  platform: 'node',
  format: 'esm',
  write: false,
});
const {
  emptyProject,
  applyCommand,
  branchContext,
  classifyBranchDocuments,
  deriveStarTitle,
  plainExcerpt,
  normalizeDocPath,
  sha256Hex,
  readProject,
  changeProject,
  importFile,
  inspectDiskStatuses,
  saveDocEdit,
  syncDocFromDisk,
  restoreDocVersionToDisk,
  createDiskDoc,
  stageSession,
  prepareTurn,
} = await import(`data:text/javascript;base64,${Buffer.from(bundle.contents).toString('base64')}`);

const act = (state, command, author = 'user') => applyCommand(state, command, state.revision, author);

test('pure-JS sha256Hex matches Node crypto SHA-256 bit-for-bit', () => {
  for (const sample of ['', 'hello world', '# 校园自习室预约系统\n中文与 emoji ⭐']) {
    const expected = createHash('sha256').update(sample, 'utf8').digest('hex');
    assert.equal(sha256Hex(sample), expected);
  }
});

test('legacy schema 2 workspace upgrades once to schema 3 with workspace.before-v3.json backup', async () => {
  const cwd = await mkdtemp(join(root, '.upgrade-v3-'));
  try {
    await changeProject(cwd, { type: 'branch.create', sessionId: 'init', title: 'init' }, 0, 'user');
    const legacy = {
      schema: 2,
      revision: 3,
      blocks: [
        {
          id: 'blk-1',
          versions: [
            { id: 'bv-1', blockId: 'blk-1', number: 1, title: '需求', content: '# V1\n', path: 'docs/req.md', savedAt: '2026-11-15T00:00:00.000Z', author: 'user' },
          ],
        },
      ],
      plans: [
        {
          id: 'plan-1',
          title: '旧主线',
          members: [{ blockId: 'blk-1', versionId: 'bv-1', x: 0, y: 0, role: 'reference' }],
          relations: [],
          versions: [],
        },
      ],
      sessions: [{ sessionId: 'sess-legacy', planId: 'plan-1', messages: [], turns: [], events: [] }],
    };
    const raw = JSON.stringify(legacy);
    await writeFile(join(cwd, '.tracespace', 'workspace.json'), raw);
    const upgraded = await readProject(cwd);
    assert.equal(upgraded.schema, 3);
    assert.equal(upgraded.branches.length, 1);
    assert.equal(upgraded.branches[0].sessionId, 'sess-legacy');
    assert.equal(upgraded.documents.length, 1);
    assert.equal(upgraded.documents[0].path, 'docs/req.md');
    assert.equal(upgraded.branches[0].docLocks['blk-1'], 1);
    assert.equal(await readFile(join(cwd, '.tracespace', 'workspace.before-v3.json'), 'utf8'), raw);
    assert.equal((await readProject(cwd)).revision, upgraded.revision);
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});

test('inner 3-column classification keeps inputs, in-place iterations, and newly created docs disjoint', () => {
  let p = act(emptyProject(), { type: 'branch.create', sessionId: 's-a', title: '主线 A' });
  const brA = p.branches[0].id;
  p = act(p, { type: 'doc.create', path: 'docs/input.md', content: 'ref v1', branchId: brA, action: 'import' });
  p = act(p, { type: 'doc.create', path: 'docs/spec.md', content: 'spec v1', branchId: brA, action: 'import' });
  const specId = p.documents.find((d) => d.path === 'docs/spec.md').id;

  p = act(p, { type: 'branch.create', sessionId: 's-b', title: '分支 B', parentId: brA, forkTurn: 1 });
  const brB = p.branches[1].id;
  p = act(p, { type: 'doc.saveVersion', docId: specId, content: 'spec v2', branchId: brB, action: 'ai-write' }, 'ai');
  p = act(p, { type: 'doc.create', path: 'docs/output.md', content: 'new out', branchId: brB, aiGenerated: true, action: 'ai-write' }, 'ai');

  const buckets = classifyBranchDocuments(p, p.branches[1]);
  assert.deepEqual(buckets.inputs.map((x) => x.doc.path), ['docs/input.md']);
  assert.deepEqual(buckets.iterated.map((x) => `${x.doc.path}:${x.fromVersion}->${x.toVersion}`), ['docs/spec.md:1->2']);
  assert.deepEqual(buckets.created.map((x) => x.doc.path), ['docs/output.md']);
  // Even after parent branch A attaches child B's newly created output doc, B must keep it classified as created
  const outDocId = p.documents.find((d) => d.path === 'docs/output.md').id;
  p = act(p, { type: 'branch.attachDoc', branchId: brA, docId: outDocId, versionNumber: 1 });
  const bucketsAfterAttach = classifyBranchDocuments(p, p.branches[1]);
  assert.deepEqual(bucketsAfterAttach.created.map((x) => x.doc.path), ['docs/output.md']);
  // Branch A still locks spec v1 (L1 branch isolation)
  assert.equal(p.branches[0].docLocks[specId], 1);
  assert.equal(p.branches[1].docLocks[specId], 2);
});

test('L1 rules: external disk drift detection, sync to v2, and restore v1 with automatic unsaved backup', async () => {
  const cwd = await mkdtemp(join(root, '.l1-test-'));
  try {
    let p = await changeProject(cwd, { type: 'branch.create', sessionId: 's-1', title: '分支 1' }, 0, 'user');
    const br1 = p.branches[0].id;
    p = await createDiskDoc(cwd, { path: 'docs/plan.md', content: '# V1\n', branchId: br1, revision: p.revision, author: 'user' });
    const docId = p.documents[0].id;
    assert.equal(await readFile(join(cwd, 'docs/plan.md'), 'utf8'), '# V1\n');

    // External editor modifies file on disk (Disk Drift)
    await writeFile(join(cwd, 'docs/plan.md'), '# Edited in Typora\n');
    let statuses = await inspectDiskStatuses(cwd, p, true);
    assert.equal(statuses[0].exists, true);
    assert.equal(statuses[0].matchedVersion, undefined);
    assert.equal(statuses[0].diskContent, '# Edited in Typora\n');

    // Sync external disk change as v2
    p = await syncDocFromDisk(cwd, { docId, branchId: br1, revision: p.revision });
    assert.equal(p.documents[0].versions.length, 2);
    assert.equal(p.branches[0].docLocks[docId], 2);

    // Edit again externally (unsaved), then restore v1 to disk -> must auto-save v3 backup BEFORE writing v1!
    await writeFile(join(cwd, 'docs/plan.md'), '# Unsaved Typora Work\n');
    const restored = await restoreDocVersionToDisk(cwd, { docId, versionNumber: 1, branchId: br1, revision: p.revision });
    assert.equal(restored.backedUpVersion, 3);
    assert.equal(restored.project.documents[0].versions[2].originKind, 'backup');
    assert.equal(restored.project.documents[0].versions[2].content, '# Unsaved Typora Work\n');
    assert.equal(await readFile(join(cwd, 'docs/plan.md'), 'utf8'), '# V1\n');

    // Snapshot-only edit does not overwrite disk
    p = await saveDocEdit(cwd, { docId, branchId: br1, content: '# Snapshot Only\n', writeToDisk: false, revision: restored.project.revision, author: 'user' });
    assert.equal(p.documents[0].versions.length, 4);
    assert.equal(await readFile(join(cwd, 'docs/plan.md'), 'utf8'), '# V1\n');
    await assert.rejects(importFile(cwd, '../package.json'), /路径无效|当前项目/);
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});

test('staged session materializes into a branch on first prepared turn and stars stay editable', async () => {
  const cwd = await mkdtemp(join(root, '.staged-v3-'));
  try {
    await stageSession(cwd, 'sess-draft');
    const p1 = await prepareTurn(cwd, 'sess-draft', 1, '请帮我分析架构选型', 'm-1');
    assert.equal(p1.branches.length, 1);
    assert.equal(p1.branches[0].title, '请帮我分析架构选型');
    const brId = p1.branches[0].id;
    let p2 = await changeProject(cwd, { type: 'branch.toggleStar', branchId: brId, turn: 1, answer: '采用 L1 快照隔离方案。后续可扩展 Worktree。' }, p1.revision, 'user');
    assert.equal(p2.branches[0].starredTurns.length, 1);
    assert.match(p2.branches[0].starredTurns[0].starTitle, /L1 快照隔离/);
    p2 = await changeProject(cwd, { type: 'branch.updateStarTitle', branchId: brId, turn: 1, starTitle: 'L1 零冲突隔离定稿' }, p2.revision, 'user');
    assert.equal(p2.branches[0].starredTurns[0].starTitle, 'L1 零冲突隔离定稿');
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});

test('path hardening, unknown command rejection, disk-drift v1 inline injection, and safe createDiskDoc backup', async () => {
  assert.equal(normalizeDocPath('./docs//sub/./plan.md'), 'docs/sub/plan.md');
  assert.throws(() => normalizeDocPath('C:\\Windows\\win.ini'), /路径无效/);
  assert.throws(() => normalizeDocPath('.TRACESPACE/workspace.json'), /路径无效/);
  assert.throws(() => act(emptyProject(), { type: 'doc.unknownOp' }), /未知命令类型/);

  // L1 Rule 3: when v1 is locked and disk drifted externally, branchContext must inline v1 snapshot content
  let p = act(emptyProject(), { type: 'branch.create', sessionId: 's-drift', title: '旧版讨论' });
  const brId = p.branches[0].id;
  p = act(p, { type: 'doc.create', path: 'docs/spec.md', content: '锁定旧版关键内容XYZ', branchId: brId, action: 'import' });
  const docId = p.documents[0].id;
  const ctxWithDrift = branchContext(p, brId, [
    { docId, path: 'docs/spec.md', exists: true, diskSha256: 'other-hash', latestVersion: 1 },
  ]);
  assert.match(ctxWithDrift, /锁定旧版关键内容XYZ/);

  // createDiskDoc validates revision BEFORE touching disk and backs up pre-existing untracked files
  const cwd = await mkdtemp(join(root, '.safe-create-'));
  try {
    let stored = await changeProject(cwd, { type: 'branch.create', sessionId: 's-safe', title: '安全测试' }, 0, 'user');
    const bId = stored.branches[0].id;
    await writeFile(join(cwd, 'existing.md'), '已有外部内容');
    await assert.rejects(
      createDiskDoc(cwd, { path: 'existing.md', content: '新内容', branchId: bId, revision: 999, author: 'user' }),
      /工作空间已变化/,
    );
    assert.equal(await readFile(join(cwd, 'existing.md'), 'utf8'), '已有外部内容', 'failed revision must not clobber disk');

    stored = await createDiskDoc(cwd, { path: 'existing.md', content: '新内容', branchId: bId, revision: stored.revision, author: 'user' });
    const doc = stored.documents.find((d) => d.path === 'existing.md');
    assert.equal(doc.versions.length, 2);
    assert.equal(doc.versions[0].originKind, 'backup');
    assert.equal(doc.versions[0].content, '已有外部内容');
    assert.equal(doc.versions[1].content, '新内容');
    assert.equal(await readFile(join(cwd, 'existing.md'), 'utf8'), '新内容');
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});

test('forked branches inherit parent turnSnapshots, star titles strip file URLs, user save backs up drift, and stale locks recover', async () => {
  // 1. Markdown file links (including truncated ones) are stripped from star titles & excerpts
  const raw = '依据 [需求文档](<D:/Antigravity-Hub/docs/requirements.md#L1-L5>) 和 [架构草案](<D:/Antig…';
  assert.equal(deriveStarTitle(raw, '', 1).includes('D:/'), false);
  assert.equal(plainExcerpt(raw, 120).includes('D:/'), false);
  assert.match(plainExcerpt(raw, 120), /需求文档.*架构草案/);

  // 2. Child branch inherits parent turnSnapshots up to forkTurn (and < forkTurn for rewrite)
  let p = act(emptyProject(), { type: 'branch.create', sessionId: 's-parent', title: '父分支' });
  const parentId = p.branches[0].id;
  p = act(p, { type: 'branch.recordTurn', branchId: parentId, turn: 1, seq: 10, question: 'Q1', answer: 'A1' });
  p = act(p, { type: 'branch.recordTurn', branchId: parentId, turn: 2, seq: 20, question: 'Q2', answer: 'A2' });
  p = act(p, {
    type: 'branch.create',
    sessionId: 's-child',
    title: '子分支',
    parentId,
    forkTurn: 1,
    forkAtSeq: 10,
    forkKind: 'branch',
  });
  const child = p.branches.find((b) => b.sessionId === 's-child');
  assert.deepEqual(child.turnSnapshots.map((s) => s.turn), [1]);
  assert.equal(child.turnSnapshots[0].answer, 'A1');

  p = act(p, {
    type: 'branch.create',
    sessionId: 's-rewrite',
    title: '改写分支',
    parentId,
    forkTurn: 2,
    forkAtSeq: 10,
    forkKind: 'rewrite',
  });
  const rewrite = p.branches.find((b) => b.sessionId === 's-rewrite');
  assert.deepEqual(rewrite.turnSnapshots.map((s) => s.turn), [1]);

  // 3. Stale workspace.lock recovery + user saveDocEdit backs up unsaved external edits
  const cwd = await mkdtemp(join(root, '.stale-lock-'));
  try {
    await mkdir(join(cwd, '.tracespace'), { recursive: true });
    const lockPath = join(cwd, '.tracespace', 'workspace.lock');
    await writeFile(lockPath, 'stale');
    const oldTime = new Date(Date.now() - 30_000);
    await utimes(lockPath, oldTime, oldTime);

    let stored = await changeProject(cwd, { type: 'branch.create', sessionId: 's-lock', title: '锁恢复' }, 0, 'user');
    const bId = stored.branches[0].id;
    stored = await createDiskDoc(cwd, { path: 'docs/a.md', content: 'v1', branchId: bId, revision: stored.revision, author: 'user' });
    const docId = stored.documents[0].id;
    await writeFile(join(cwd, 'docs/a.md'), '外部编辑器未存改动');
    stored = await saveDocEdit(cwd, {
      docId,
      branchId: bId,
      content: '用户编辑保存 v3',
      writeToDisk: true,
      revision: stored.revision,
      author: 'user',
    });
    const doc = stored.documents[0];
    assert.equal(doc.versions.length, 3);
    assert.equal(doc.versions[1].originKind, 'backup');
    assert.equal(doc.versions[1].content, '外部编辑器未存改动');
    assert.equal(doc.versions[2].content, '用户编辑保存 v3');
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});
