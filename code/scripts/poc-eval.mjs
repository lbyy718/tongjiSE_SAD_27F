import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, stat, writeFile, rm, utimes } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { Context } from '@deepseek-ai/cordis';
import { apply } from '../lib/index.js';

const codeRoot = fileURLToPath(new URL('../', import.meta.url));
const repoRoot = resolve(codeRoot, '..');
const demoWorkspace = join(repoRoot, 'HW3', '演示视频', 'demo_workspace');
const outDir = join(repoRoot, 'HW3', 'poc');

const { outputFiles: [bundle] } = await build({
  absWorkingDir: codeRoot,
  stdin: {
    resolveDir: codeRoot,
    contents: [
      "export * from './src/domain.ts';",
      "export * from './src/diff.ts';",
      "export * from './src/project-store.ts';",
      "export * from './src/tracespace-ref.ts';",
    ].join('\n'),
  },
  bundle: true,
  platform: 'node',
  format: 'esm',
  write: false,
});

const mod = await import(`data:text/javascript;base64,${Buffer.from(bundle.contents).toString('base64')}`);
const {
  branchContext,
  sha256Hex,
  computeLineDiff,
  readProject,
  changeProject,
  importFile,
  createDiskDoc,
  inspectDiskStatuses,
  saveDocEdit,
  syncDocFromDisk,
  restoreDocVersionToDisk,
  encodeTraceSpaceRef,
  formatTraceSpaceMention,
  extractTraceSpaceRefs,
  resolveTraceSpaceRefContext,
} = mod;

function percentile(values, p) {
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number(sorted[idx].toFixed(3));
}

function makeMarkdownDoc(lineCount, variant = 0) {
  const lines = [];
  for (let i = 1; i <= lineCount; i++) {
    if (i % 25 === 1) {
      lines.push(`## 第 ${Math.ceil(i / 25)} 节 规则与约束说明`);
    } else if (variant > 0 && i % 20 === 7) {
      lines.push(`- [修订 v${variant}] 第 ${i} 条：高峰时段入座后需在 15 分钟内完成二维码与校园网校验。`);
    } else if (variant > 0 && i % 40 === 19) {
      continue;
    } else {
      lines.push(`- 第 ${i} 条：系统保留当前分支锁定的文档快照，并按需比对工作区磁盘正文差异。`);
    }
    if (variant > 0 && i % 50 === 12) {
      lines.push(`  - 补充条目（v${variant}）：记录当前规则生效范围及对应版本编号。`);
    }
  }
  return lines.join('\n') + '\n';
}

// ============================================================
// PoC-1: Demo workspace invariant verification + schema 2 -> 3 migration
// ============================================================
async function runPoc1() {
  const demoProject = await readProject(demoWorkspace);
  assert.equal(demoProject.schema, 3);

  const uniqueSessions = new Set(demoProject.branches.map((b) => b.sessionId));
  assert.equal(uniqueSessions.size, demoProject.branches.length, 'branches must map 1:1 to DSH sessions');

  const diskChecks = [];
  for (const doc of demoProject.documents) {
    const diskContent = await readFile(join(demoWorkspace, doc.path), 'utf8');
    const diskHash = createHash('sha256').update(diskContent, 'utf8').digest('hex');
    const diskLf = diskContent.replace(/\r\n/g, '\n');
    const latestVer = doc.versions[doc.versions.length - 1];
    const snapLf = latestVer.content.replace(/\r\n/g, '\n');
    assert.equal(sha256Hex(diskContent), diskHash);
    diskChecks.push({
      path: doc.path,
      versionCount: doc.versions.length,
      latestVersion: latestVer.number,
      rawSha256Matches: latestVer.sha256 === diskHash,
      lfNormalizedMatches: snapLf === diskLf,
      hasCrlfOnDisk: diskContent.includes('\r\n'),
      lineageCount: doc.versions.filter((v) => Boolean(v.lineage)).length,
    });
  }

  const branchSummary = demoProject.branches.map((b) => {
    const locks = {};
    for (const [docId, ver] of Object.entries(b.docLocks)) {
      const doc = demoProject.documents.find((d) => d.id === docId);
      if (doc) locks[doc.path] = ver;
    }
    return {
      title: b.title,
      status: b.status,
      hasParent: Boolean(b.parentId),
      forkTurn: b.forkTurn ?? null,
      starredCount: b.starredTurns.length,
      crossRefCount: b.crossRefs.length,
      turnSnapshotCount: b.turnSnapshots.length,
      docLocks: locks,
    };
  });

  // Verify schema 2 -> schema 3 migration latency and lossless backup
  const migDir = await mkdtemp(join(tmpdir(), 'ts-poc-mig-'));
  let migrationMs = 0;
  let backupExact = false;
  let idempotentRevision = false;
  try {
    await mkdir(join(migDir, '.tracespace'), { recursive: true });
    const legacy = {
      schema: 2,
      revision: 4,
      blocks: [
        {
          id: 'blk-req',
          versions: [
            { id: 'bv-1', blockId: 'blk-req', number: 1, title: '需求说明', content: '# 需求 v1\n', path: '需求说明.md', savedAt: '2026-11-15T00:00:00.000Z', author: 'user' },
            { id: 'bv-2', blockId: 'blk-req', number: 2, title: '需求说明', content: '# 需求 v2\n新增约束\n', path: '需求说明.md', savedAt: '2026-11-16T00:00:00.000Z', author: 'user' },
          ],
        },
      ],
      plans: [
        {
          id: 'plan-a',
          title: '方案 A',
          members: [{ blockId: 'blk-req', versionId: 'bv-1', x: 0, y: 0, role: 'reference' }],
          relations: [],
          versions: [],
        },
        {
          id: 'plan-b',
          title: '方案 B',
          members: [{ blockId: 'blk-req', versionId: 'bv-2', x: 0, y: 0, role: 'reference' }],
          relations: [],
          versions: [],
        },
      ],
      sessions: [
        { sessionId: 'sess-a', planId: 'plan-a', messages: [], turns: [], events: [] },
        { sessionId: 'sess-b', planId: 'plan-b', messages: [], turns: [], events: [] },
      ],
    };
    const raw = JSON.stringify(legacy);
    await writeFile(join(migDir, '.tracespace', 'workspace.json'), raw, 'utf8');
    const t0 = performance.now();
    const upgraded = await readProject(migDir);
    migrationMs = Number((performance.now() - t0).toFixed(3));
    assert.equal(upgraded.schema, 3);
    assert.equal(upgraded.branches.length, 2);
    assert.equal(upgraded.documents.length, 1);
    assert.equal(upgraded.documents[0].versions.length, 2);
    const backupRaw = await readFile(join(migDir, '.tracespace', 'workspace.before-v3.json'), 'utf8');
    backupExact = backupRaw === raw;
    const secondRead = await readProject(migDir);
    idempotentRevision = secondRead.revision === upgraded.revision;
  } finally {
    await rm(migDir, { recursive: true, force: true });
  }

  return {
    demoWorkspace: {
      schema: demoProject.schema,
      revision: demoProject.revision,
      branchCount: demoProject.branches.length,
      documentCount: demoProject.documents.length,
      oneToOneSessionMapping: true,
      diskChecks,
      branches: branchSummary,
    },
    schemaMigration: {
      migrationMs,
      backupExact,
      idempotentRevision,
      entitiesBefore: 4,
      entitiesAfter: 2,
    },
  };
}

// ============================================================
// PoC-2: L1 Isolation, External Disk Drift, Restore Fallback, Stale Lock & Command Guard
// ============================================================
async function runPoc2() {
  const dir = await mkdtemp(join(tmpdir(), 'ts-poc-l1-'));
  try {
    const filePath = join(dir, '座位规则.md');
    const v1Text = '# 座位规则 v1\n- 15 分钟内签到\n- 信用分初始 100 分\n';
    const v2Text = '# 座位规则 v2\n- 15 分钟内扫码签到\n- 提前离座立即释放\n- 信用分初始 100 分\n';
    const extText = '# 座位规则（外部编辑未入版）\n- 禁止蓝牙信标\n- 仅限二维码与校园网校验\n';

    let p = await changeProject(dir, { type: 'branch.create', sessionId: 's-a', title: '主线 A' }, 0, 'user');
    const brA = p.branches[0].id;
    p = await createDiskDoc(dir, { path: '座位规则.md', content: v1Text, branchId: brA, revision: p.revision, author: 'user' });
    const docId = p.documents[0].id;

    // Fork Branch B and update doc to v2 on disk
    p = await changeProject(dir, { type: 'branch.create', sessionId: 's-b', title: '分支 B', parentId: brA, forkTurn: 1 }, p.revision, 'user');
    const brB = p.branches[1].id;
    p = await saveDocEdit(dir, { docId, branchId: brB, content: v2Text, note: '分支 B 修订', writeToDisk: true, revision: p.revision, author: 'user' });

    // Verify Branch A remains locked at v1 while disk holds v2, with 0 disk write on inspection
    const statBefore = await stat(filePath);
    const diskHashBefore = sha256Hex(await readFile(filePath, 'utf8'));
    const brALockedVer = p.branches.find((b) => b.id === brA).docLocks[docId];
    const brASnapshot = p.documents[0].versions.find((v) => v.number === brALockedVer).content;
    const statusesForA = await inspectDiskStatuses(dir, p, true);
    const ctxForA = branchContext(p, brA, statusesForA);
    const statAfter = await stat(filePath);
    const diskHashAfter = sha256Hex(await readFile(filePath, 'utf8'));

    assert.equal(brALockedVer, 1);
    assert.equal(brASnapshot, v1Text);
    assert.equal(diskHashBefore, sha256Hex(v2Text));
    assert.equal(diskHashAfter, diskHashBefore);
    assert.equal(statAfter.mtimeMs, statBefore.mtimeMs);
    assert.match(ctxForA, /15 分钟内签到/);

    // Simulate 10 external disk modifications -> verify 10/10 drift detection
    let driftDetected = 0;
    for (let i = 1; i <= 10; i++) {
      await writeFile(filePath, `${extText}<!-- trial ${i} -->\n`, 'utf8');
      const st = (await inspectDiskStatuses(dir, p, false)).find((s) => s.docId === docId);
      if (st && st.exists && st.matchedVersion === undefined) driftDetected++;
    }
    await writeFile(filePath, extText, 'utf8');

    // Explicit restore v1 to disk -> must auto-save fallback backup of unsaved extText BEFORE writing v1
    const restored = await restoreDocVersionToDisk(dir, { docId, versionNumber: 1, branchId: brA, revision: p.revision });
    p = restored.project;
    const diskAfterRestore = await readFile(filePath, 'utf8');
    const fallbackVer = p.documents[0].versions.find((v) => v.number === restored.backedUpVersion);
    assert.equal(diskAfterRestore, v1Text);
    assert.equal(fallbackVer?.originKind, 'backup');
    assert.equal(fallbackVer?.content, extText);

    // Sync disk change cleanly after another external edit
    const v4Text = '# 座位规则 v4\n- 同步外部修改测试\n';
    await writeFile(filePath, v4Text, 'utf8');
    p = await syncDocFromDisk(dir, { docId, branchId: brB, revision: p.revision });
    assert.equal(p.branches.find((b) => b.id === brB).docLocks[docId], 4);

    // Stale lock recovery (>15s old workspace.lock)
    const lockPath = join(dir, '.tracespace', 'workspace.lock');
    await writeFile(lockPath, 'stale-pid', 'utf8');
    const oldTime = new Date(Date.now() - 20_000);
    await utimes(lockPath, oldTime, oldTime);
    const tLock0 = performance.now();
    p = await changeProject(dir, { type: 'branch.update', branchId: brA, summary: '验证陈旧锁恢复' }, p.revision, 'user');
    const staleLockRecoveryMs = Number((performance.now() - tLock0).toFixed(3));

    // Security guard: path traversal blocked & AI unsafe command blocked
    let pathTraversalBlocked = false;
    try {
      await importFile(dir, '../outside-secret.md');
    } catch {
      pathTraversalBlocked = true;
    }

    let unsafeAiCommandBlocked = false;
    const ctx = new Context();
    let tool;
    const session = { id: 's-a', header: { cwd: dir } };
    ctx.provide('sessions', { get: (id) => (id === 's-a' ? session : undefined) });
    ctx.provide('sessionPersistence', { stat: async () => undefined });
    ctx.provide('systemPrompt', { context: () => () => {} });
    ctx.provide('tools', {
      register: (def) => { tool = def; return () => {}; },
      get: () => tool,
    });
    ctx.provide('typert', { register: () => () => {} });
    const fiber = ctx.plugin({ name: 'ts-poc-guard', apply });
    await fiber;
    try {
      await tool.execute(
        { action: 'command', command: JSON.stringify({ type: 'branch.delete', branchId: brA }) },
        { agent: { session: { id: 's-a' } }, signal: new AbortController().signal },
      );
    } catch {
      unsafeAiCommandBlocked = true;
    }
    await fiber.dispose();

    return {
      branchAIsolatedToV1WhileDiskV2: true,
      zeroDiskWriteOnBranchSwitch: true,
      branchAContextInlinesLockedV1: true,
      externalDriftTrials: 10,
      externalDriftDetected: driftDetected,
      restoreFallbackVersion: restored.backedUpVersion,
      restoreFallbackBackupPreserved: true,
      restoreDiskMatchesV1: diskAfterRestore === v1Text,
      staleLockRecovered: true,
      staleLockRecoveryMs,
      pathTraversalBlocked,
      unsafeAiCommandBlocked,
    };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

// ============================================================
// PoC-3: Large-doc Myers Diff latency + Workspace JSON scaling benchmark
// ============================================================
async function runPoc3() {
  const sizes = [50, 200, 500, 1000, 2000];
  const diffBenchmarks = [];
  for (const lines of sizes) {
    const before = makeMarkdownDoc(lines, 0);
    const after = makeMarkdownDoc(lines, 2);
    computeLineDiff(before, after);
    const samples = [];
    let added = 0;
    let deleted = 0;
    let reconstructedExact = true;
    for (let i = 0; i < 20; i++) {
      const t0 = performance.now();
      const diff = computeLineDiff(before, after);
      samples.push(performance.now() - t0);
      if (i === 0) {
        added = diff.filter((d) => d.kind === 'add').length;
        deleted = diff.filter((d) => d.kind === 'del').length;
        const rebuilt = diff.filter((d) => d.kind !== 'del').map((d) => d.text).join('\n') + '\n';
        reconstructedExact = rebuilt === after;
      }
    }
    diffBenchmarks.push({
      lines,
      p50Ms: percentile(samples, 50),
      p95Ms: percentile(samples, 95),
      addedLines: added,
      deletedLines: deleted,
      reconstructedExact,
    });
  }

  const branchCounts = [2, 5, 10, 20];
  const storageScaling = [];
  for (const count of branchCounts) {
    const dir = await mkdtemp(join(tmpdir(), `ts-poc-scale-${count}-`));
    try {
      let p = await changeProject(dir, { type: 'branch.create', sessionId: 's-1', title: '主线 1' }, 0, 'user');
      const rootId = p.branches[0].id;
      for (let d = 1; d <= 5; d++) {
        const docName = `docs/doc_${d}.md`;
        p = await createDiskDoc(dir, { path: docName, content: makeMarkdownDoc(100, 0), branchId: rootId, revision: p.revision, author: 'user' });
        const docId = p.documents[p.documents.length - 1].id;
        p = await saveDocEdit(dir, { docId, branchId: rootId, content: makeMarkdownDoc(100, 1), note: 'v2', writeToDisk: false, revision: p.revision, author: 'user' });
        p = await saveDocEdit(dir, { docId, branchId: rootId, content: makeMarkdownDoc(100, 2), note: 'v3', writeToDisk: false, revision: p.revision, author: 'user' });
      }
      for (let b = 2; b <= count; b++) {
        p = await changeProject(
          dir,
          { type: 'branch.create', sessionId: `s-${b}`, title: `分支 ${b}`, parentId: rootId, forkTurn: 1 },
          p.revision,
          'user',
        );
      }
      for (const br of p.branches) {
        for (let t = 1; t <= 6; t++) {
          p = await changeProject(
            dir,
            {
              type: 'branch.recordTurn',
              branchId: br.id,
              turn: t,
              question: `第 ${t} 轮关于自习室预约规则的约束核查提问`,
              answer: `第 ${t} 轮回答摘要：核对锁定版本并输出差异分析结果，确保与其他分支隔离。`,
            },
            p.revision,
            'user',
          );
        }
      }
      const writeSamples = [];
      for (let w = 1; w <= 10; w++) {
        const t0 = performance.now();
        p = await changeProject(
          dir,
          { type: 'branch.update', branchId: rootId, summary: `阶段概要更新 #${w}` },
          p.revision,
          'user',
        );
        writeSamples.push(performance.now() - t0);
      }
      const wsStat = await stat(join(dir, '.tracespace', 'workspace.json'));
      storageScaling.push({
        branches: count,
        documents: p.documents.length,
        totalVersions: p.documents.reduce((s, d) => s + d.versions.length, 0),
        workspaceJsonKB: Number((wsStat.size / 1024).toFixed(1)),
        writeP50Ms: percentile(writeSamples, 50),
        writeP95Ms: percentile(writeSamples, 95),
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  return { diffBenchmarks, storageScaling };
}

// ============================================================
// PoC-4: @ Compact Chip vs Old Inline XML + Multi-turn Dedup + Compact `read` Tool
// ============================================================
async function runPoc4() {
  const demoProject = await readProject(demoWorkspace);
  const brA = demoProject.branches[0];
  const brB = demoProject.branches[1];
  const docReq = demoProject.documents.find((d) => d.path === '需求说明.md');
  const docRule = demoProject.documents.find((d) => d.path === '座位规则.md');
  const docFinal = demoProject.documents.find((d) => d.path === '最终方案.md');

  const refSpecs = [
    { kind: 'star', branchId: brA.id, turn: brA.starredTurns[0]?.turn ?? 1, label: `${brA.title}#1★`, starTitle: brA.starredTurns[0]?.starTitle ?? '重点' },
    { kind: 'doc', docId: docReq.id, path: docReq.path, versionNumber: 2, label: '需求说明.md@v2' },
    { kind: 'doc', docId: docRule.id, path: docRule.path, versionNumber: 2, label: '座位规则.md@v2' },
    { kind: 'branch-summary', branchId: brB.id, label: `${brB.title}（摘要）` },
    { kind: 'doc', docId: docFinal.id, path: docFinal.path, versionNumber: 1, label: '最终方案.md@v1' },
  ];

  const bubbleComparison = [];
  for (const k of [1, 3, 5]) {
    const picked = refSpecs.slice(0, k);
    const userPrompt = '请结合以上引用内容，检查是否存在规则冲突并给出修订建议。';
    const compactMentions = picked.map((spec) => formatTraceSpaceMention(spec.label, encodeTraceSpaceRef(spec)));
    const newBubble = `${compactMentions.join(' ')} ${userPrompt}`;
    const expandedBlocks = picked.map((spec) => resolveTraceSpaceRefContext(demoProject, encodeTraceSpaceRef(spec)) ?? '');
    const oldBubble = `${expandedBlocks.join('\n\n')}\n\n${userPrompt}`;
    const reductionPct = Number((((oldBubble.length - newBubble.length) / oldBubble.length) * 100).toFixed(1));
    bubbleComparison.push({
      refCount: k,
      oldInlineChars: oldBubble.length,
      newChipChars: newBubble.length,
      reductionPct,
    });
  }

  const uniqueRefs = refSpecs.slice(0, 3).map((spec) => formatTraceSpaceMention(spec.label, encodeTraceSpaceRef(spec)));
  const fourTurnText = [
    `Turn 1: ${uniqueRefs[0]} ${uniqueRefs[1]} 请先核对这两项。`,
    `Turn 2: ${uniqueRefs[1]} ${uniqueRefs[2]} 对比规则变化。`,
    `Turn 3: ${uniqueRefs[0]} ${uniqueRefs[2]} 再次确认旧结论。`,
    `Turn 4: ${uniqueRefs[0]} ${uniqueRefs[1]} 综合生成终稿。`,
  ].join('\n');
  const deduped = extractTraceSpaceRefs(fourTurnText);
  const totalExpandedWithoutDedup = [0, 1, 1, 2, 0, 2, 0, 1]
    .map((idx) => (resolveTraceSpaceRefContext(demoProject, encodeTraceSpaceRef(refSpecs[idx])) ?? '').length)
    .reduce((a, b) => a + b, 0);
  const totalExpandedWithDedup = deduped
    .map((item) => (resolveTraceSpaceRefContext(demoProject, item.ref) ?? '').length)
    .reduce((a, b) => a + b, 0);

  async function measureCompactRead(workspaceDir, sessionId) {
    const fullRaw = await readFile(join(workspaceDir, '.tracespace', 'workspace.json'), 'utf8');
    const ctx = new Context();
    let tool;
    const session = { id: sessionId, header: { cwd: workspaceDir } };
    ctx.provide('sessions', { get: (id) => (id === sessionId ? session : undefined) });
    ctx.provide('sessionPersistence', { stat: async () => undefined });
    ctx.provide('systemPrompt', { context: () => () => {} });
    ctx.provide('tools', { register: (def) => { tool = def; return () => {}; }, get: () => tool });
    ctx.provide('typert', { register: () => () => {} });
    const fiber = ctx.plugin({ name: 'ts-poc-read', apply });
    await fiber;
    const compactStr = await tool.execute(
      { action: 'read' },
      { agent: { session: { id: sessionId } }, signal: new AbortController().signal },
    );
    await fiber.dispose();
    return {
      fullWorkspaceChars: fullRaw.length,
      compactReadChars: compactStr.length,
      reductionPct: Number((((fullRaw.length - compactStr.length) / fullRaw.length) * 100).toFixed(1)),
    };
  }

  const readDemo = await measureCompactRead(demoWorkspace, brA.sessionId);

  const largeDir = await mkdtemp(join(tmpdir(), 'ts-poc-read10-'));
  let readLarge;
  try {
    let p = await changeProject(largeDir, { type: 'branch.create', sessionId: 's-1', title: '主线 1' }, 0, 'user');
    const rootId = p.branches[0].id;
    for (let d = 1; d <= 5; d++) {
      const docName = `docs/spec_${d}.md`;
      p = await createDiskDoc(largeDir, { path: docName, content: makeMarkdownDoc(120, 0), branchId: rootId, revision: p.revision, author: 'user' });
      const docId = p.documents[p.documents.length - 1].id;
      p = await saveDocEdit(largeDir, { docId, branchId: rootId, content: makeMarkdownDoc(120, 1), note: 'v2', writeToDisk: false, revision: p.revision, author: 'user' });
      p = await saveDocEdit(largeDir, { docId, branchId: rootId, content: makeMarkdownDoc(120, 2), note: 'v3', writeToDisk: false, revision: p.revision, author: 'user' });
    }
    for (let b = 2; b <= 10; b++) {
      p = await changeProject(largeDir, { type: 'branch.create', sessionId: `s-${b}`, title: `分支 ${b}`, parentId: rootId, forkTurn: 1 }, p.revision, 'user');
    }
    readLarge = await measureCompactRead(largeDir, 's-1');
  } finally {
    await rm(largeDir, { recursive: true, force: true });
  }

  return {
    bubbleComparison,
    multiTurnDedup: {
      rawMentionsAcross4Turns: 8,
      uniqueInjectedRefs: deduped.length,
      withoutDedupChars: totalExpandedWithoutDedup,
      withDedupChars: totalExpandedWithDedup,
      contextSavedPct: Number((((totalExpandedWithoutDedup - totalExpandedWithDedup) / totalExpandedWithoutDedup) * 100).toFixed(1)),
    },
    compactReadComparison: {
      demoWorkspace: readDemo,
      tenBranchWorkspace: readLarge,
    },
  };
}

const results = {
  generatedAt: new Date().toISOString(),
  nodeVersion: process.version,
  poc1: await runPoc1(),
  poc2: await runPoc2(),
  poc3: await runPoc3(),
  poc4: await runPoc4(),
};

await mkdir(outDir, { recursive: true });
await writeFile(join(outDir, 'poc_results.json'), JSON.stringify(results, null, 2), 'utf8');
console.log(JSON.stringify(results, null, 2));
