import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('../', import.meta.url));
const { outputFiles: [bundle] } = await build({
  absWorkingDir: root,
  stdin: {
    resolveDir: root,
    contents: `
      export * from './src/client/session-lease.ts';
      export * from './src/client/canvas-viewport.ts';
      export * from './src/diff.ts';
      export * from './src/client/runtime-bus.ts';
      export * from './src/client/input-trigger.ts';
      export * from './src/client/workspace-view-state.ts';
      export * from './src/tracespace-ref.ts';
      export * from './src/domain.ts';
    `,
  },
  bundle: true,
  platform: 'node',
  format: 'esm',
  write: false,
});

const {
  retainRunSession,
  zoomAt,
  fitViewport,
  computeLineDiff,
  formatUnifiedDiff,
  runtimeBus,
  createTraceSpaceInputTriggerSource,
  createTraceSpaceUserTextRule,
  openTraceSpaceRef,
  encodeTraceSpaceRef,
  formatTraceSpaceMention,
  defaultWorkspaceViewState,
  loadPersistedWorkspaceStates,
  pruneViewStateForProject,
  savePersistedWorkspaceStates,
  resolveTraceSpaceRefContext,
  emptyProject,
  applyCommand,
} = await import(`data:text/javascript;base64,${Buffer.from(bundle.contents).toString('base64')}`);

test('canvas zoom preserves cursor anchor and fit includes all content', () => {
  const before = { x: 40, y: -20, zoom: 1 };
  const after = zoomAt(before, 1.8, 200, 120);
  assert.equal((200 - before.x) / before.zoom, (200 - after.x) / after.zoom);
  assert.equal((120 - before.y) / before.zoom, (120 - after.y) / after.zoom);
  assert.equal(zoomAt(before, 20, 0, 0).zoom, 2.5);
  assert.equal(zoomAt(before, 0, 0, 0).zoom, 0.2);
  const fitted = fitViewport([{ x: 60, y: 60 }, { x: 580, y: 60 }], 500, 400);
  assert.ok(fitted.x + 60 * fitted.zoom >= 0);
  assert.ok(fitted.x + 800 * fitted.zoom <= 500);
});

test('line diff highlights added and deleted lines accurately including large files (>700 lines)', () => {
  const lines = computeLineDiff('a\nb\nc', 'a\nb2\nc\nd');
  assert.ok(lines.some((l) => l.kind === 'del' && l.text === 'b'));
  assert.ok(lines.some((l) => l.kind === 'add' && l.text === 'b2'));
  assert.ok(lines.some((l) => l.kind === 'add' && l.text === 'd'));
  const unified = formatUnifiedDiff('v1', 'v2', 'doc@v1', 'doc@v2');
  assert.match(unified, /--- doc@v1/);
  assert.match(unified, /\+\+\+ doc@v2/);

  // Large file (>700 lines) with 1-line edit must keep unchanged lines as 'eq', NOT collapse to delete-all + add-all
  const bigA = Array.from({ length: 720 }, (_, i) => `line-${i}`).join('\n');
  const bigB = bigA.replace('line-360', 'line-360-edited');
  const bigDiff = computeLineDiff(bigA, bigB);
  assert.equal(bigDiff.filter((l) => l.kind === 'del').length, 1);
  assert.equal(bigDiff.filter((l) => l.kind === 'add').length, 1);
  assert.equal(bigDiff.filter((l) => l.kind === 'eq').length, 719);
});

test('unstarred turn @ ref renders as chip, resolves Q&A context, and chip click previews in-place without switching branch', () => {
  let p = applyCommand(emptyProject(), { type: 'branch.create', sessionId: 's1', title: '主线' }, 0, 'user');
  const b1 = p.branches[0].id;
  p = applyCommand(
    p,
    { type: 'branch.recordTurn', branchId: b1, turn: 2, question: '非标星提问', answer: '非标星完整回答正文' },
    p.revision,
    'user',
  );
  const turnRef = encodeTraceSpaceRef({ kind: 'turn', branchId: b1, turn: 2, label: '主线#2' });
  const wire = formatTraceSpaceMention('主线#2', turnRef);
  const rule = createTraceSpaceUserTextRule();
  const hit = rule.match(`请参考 ${wire}`, 0);
  assert.ok(hit);
  assert.equal(hit.data.appearance, 'session');
  const resolved = resolveTraceSpaceRefContext(p, turnRef);
  assert.match(resolved, /kind="branch_turn"/);
  assert.match(resolved, /非标星完整回答正文/);

  // Clicking a branch/turn chip invokes previewReference instead of destructively calling jumpToBranchTurn
  let previewed = '';
  let jumped = false;
  runtimeBus.setHandlers({
    previewReference: (ref) => { previewed = ref; },
    jumpToBranchTurn: () => { jumped = true; },
  });
  assert.equal(openTraceSpaceRef(turnRef), true);
  assert.equal(previewed, turnRef);
  assert.equal(jumped, false);
  runtimeBus.clearHandlers();
});

test('custom @ inputTrigger declutters candidates, supports branch drill-down, and serializes compact chip tokens', async () => {
  let p = applyCommand(emptyProject(), { type: 'branch.create', sessionId: 's1', title: '主线', summary: '主线讨论' }, 0, 'user');
  const b1 = p.branches[0].id;
  p = applyCommand(p, { type: 'branch.create', sessionId: 's2', title: '并发方案', summary: '采用 Redis 锁' }, p.revision, 'user');
  const b2 = p.branches[1].id;
  p = applyCommand(p, { type: 'doc.create', path: 'docs/spec.md', content: '锁定快照 v1', branchId: b1 }, p.revision, 'user');
  const d1 = p.documents[0].id;
  p = applyCommand(p, { type: 'doc.saveVersion', docId: d1, content: '锁定快照 v2', branchId: b1 }, p.revision, 'user');
  p = applyCommand(p, { type: 'doc.create', path: 'docs/single.md', content: '单版本文件', branchId: b1 }, p.revision, 'user');
  p = applyCommand(p, { type: 'branch.toggleStar', branchId: b2, turn: 1, starTitle: '核心结论', answer: '采用快照隔离' }, p.revision, 'user');
  runtimeBus.publish({ project: p, activeBranchId: b1, activeSessionId: 's1', diskStatuses: [] });

  const source = createTraceSpaceInputTriggerSource();
  const emptyCandidates = await source.candidates({ sessionId: 's1' }, { query: '', drilled: false, signal: new AbortController().signal });
  assert.ok(emptyCandidates.some((c) => c.section === '标星重点' && c.label === '核心结论'));
  // Other branch appears once with drill: true instead of duplicated summary + full rows
  const branchRows = emptyCandidates.filter((c) => c.section === '分支');
  assert.equal(branchRows.length, 1);
  assert.equal(branchRows[0].drill, true);
  // Multi-version doc appears, single-version unchanged doc is omitted on empty query
  assert.ok(emptyCandidates.some((c) => c.section === '文档快照' && c.name === 'docs/spec.md@v2'));
  assert.ok(!emptyCandidates.some((c) => c.section === '文档快照' && c.name.startsWith('docs/single.md')));

  // Drill into branch exposes summary, full, and branch stars
  const drillRes = source.onPick({ candidate: branchRows[0], session: { sessionId: 's1' }, action: 'drill' });
  assert.equal(drillRes?.continue, true);
  const drilled = await source.candidates(
    { sessionId: 's1' },
    { query: drillRes.text.slice(1), drilled: true, signal: new AbortController().signal },
  );
  assert.ok(drilled.some((c) => c.label === '分支摘要'));
  assert.ok(drilled.some((c) => c.label === '完整对话记录'));
  assert.ok(drilled.some((c) => c.label?.includes('核心结论')));

  // Serialized wire format is compact `@[label](tracespace://...)`, NOT raw XML dump
  const picked = source.onPick({ candidate: emptyCandidates[0], session: { sessionId: 's1' }, action: 'pick' });
  assert.equal(picked?.insert?.source, 'TraceSpace');
  const serialized = await source.codec.serialize(picked.insert.ref, new AbortController().signal);
  assert.match(serialized, /^@\[.*\]\(tracespace:\/\/star\//);
  assert.doesNotMatch(serialized, /<tracespace_ref/);

  // User-text rule matches serialized mention for ReferenceChip rendering, and backend resolver expands full content
  const rule = createTraceSpaceUserTextRule();
  const match = rule.match(`请结合 ${serialized} 继续分析`, 0);
  assert.ok(match);
  assert.equal(match.id, 'tracespace');
  assert.equal(match.data.appearance, 'session');
  const resolved = resolveTraceSpaceRefContext(p, picked.insert.ref);
  assert.match(resolved, /采用快照隔离/);
});

test('session lease delivers ready reference and aborts cleanly on cancel', async () => {
  let resolve;
  const ready = new Promise((r) => { resolve = r; });
  let released = 0;
  let signal;
  const reference = { sessionId: 's1', ready, release() { released++; } };
  const events = [];
  const cancel = retainRunSession(
    {
      retain(_id, opts) {
        assert.equal(opts.source, 'tracespace');
        assert.deepEqual(opts.facets, { conversation: true });
        signal = opts.signal;
        return reference;
      },
    },
    's1',
    (ref) => events.push(ref),
    () => events.push('failed'),
  );
  resolve();
  await ready;
  assert.deepEqual(events, [reference]);
  cancel();
  assert.equal(released, 1);
  assert.equal(signal.aborted, true);
});

test('workspace view state persists independently per workspace and strips transient previews', () => {
  const backing = new Map();
  const storage = {
    getItem: (k) => backing.get(k) ?? null,
    setItem: (k, v) => backing.set(k, v),
  };

  const wsA = {
    ...defaultWorkspaceViewState(),
    leftTabs: [
      { id: 'canvas', kind: 'canvas', title: '探索画布' },
      { id: 'doc:d1', kind: 'doc', docId: 'd1', title: 'cpa_usage_report.py' },
      { id: 'preview:README.md', kind: 'preview', path: 'README.md', title: 'README.md', text: 'raw text' },
    ],
    leftActiveId: 'preview:README.md',
    rightTabs: [{ id: 'inner:b1', kind: 'inner', branchId: 'b1', title: '主线 A' }],
    rightActiveId: 'inner:b1',
    focusedPane: 'right',
    splitRatio: 0.62,
    branchId: 'b1',
    fileExpanded: ['笔记', '课件'],
    fileScope: 'branch',
  };
  const wsB = {
    ...defaultWorkspaceViewState(),
    branchId: 'b2',
    fileExpanded: ['教材'],
  };

  savePersistedWorkspaceStates(
    { version: 1, lastWorkspaceId: 'ws-a', byWorkspace: { 'ws-a': wsA, 'ws-b': wsB } },
    storage,
  );

  const loaded = loadPersistedWorkspaceStates(storage);
  assert.equal(loaded.lastWorkspaceId, 'ws-a');
  assert.deepEqual(
    loaded.byWorkspace['ws-a'].leftTabs.map((t) => t.id),
    ['canvas', 'doc:d1'],
  );
  assert.equal(loaded.byWorkspace['ws-a'].leftActiveId, 'doc:d1');
  assert.equal(loaded.byWorkspace['ws-a'].rightActiveId, 'inner:b1');
  assert.equal(loaded.byWorkspace['ws-a'].focusedPane, 'right');
  assert.equal(loaded.byWorkspace['ws-a'].splitRatio, 0.62);
  assert.deepEqual(loaded.byWorkspace['ws-a'].fileExpanded, ['笔记', '课件']);
  assert.equal(loaded.byWorkspace['ws-a'].fileScope, 'branch');
  assert.deepEqual(
    loaded.byWorkspace['ws-b'].leftTabs.map((t) => t.id),
    ['canvas'],
  );
  assert.deepEqual(loaded.byWorkspace['ws-b'].fileExpanded, ['教材']);
});

test('pruneViewStateForProject drops stale docs and branches while keeping valid ones', () => {
  let p = applyCommand(emptyProject(), { type: 'branch.create', sessionId: 's1', title: '主线 1' }, 0, 'user');
  const b1 = p.branches[0].id;
  p = applyCommand(p, { type: 'doc.create', path: 'docs/a.md', content: 'hi', branchId: b1 }, p.revision, 'user');
  const d1 = p.documents[0].id;

  const dirty = {
    ...defaultWorkspaceViewState(),
    leftTabs: [
      { id: 'canvas', kind: 'canvas', title: '探索画布' },
      { id: `doc:${d1}`, kind: 'doc', docId: d1, title: 'a.md' },
      { id: 'doc:missing', kind: 'doc', docId: 'missing', title: 'gone.md' },
    ],
    leftActiveId: 'doc:missing',
    rightTabs: [{ id: 'inner:missing-br', kind: 'inner', branchId: 'missing-br', title: '已删分支' }],
    rightActiveId: 'inner:missing-br',
    focusedPane: 'right',
    branchId: 'missing-br',
    compareIds: [b1, 'missing-br'],
  };

  const pruned = pruneViewStateForProject(dirty, p);
  assert.deepEqual(pruned.leftTabs.map((t) => t.id), ['canvas', `doc:${d1}`]);
  assert.equal(pruned.leftActiveId, `doc:${d1}`);
  assert.deepEqual(pruned.rightTabs, []);
  assert.equal(pruned.rightActiveId, '');
  assert.equal(pruned.focusedPane, 'left');
  assert.equal(pruned.branchId, '');
  assert.deepEqual(pruned.compareIds, [b1]);
});
