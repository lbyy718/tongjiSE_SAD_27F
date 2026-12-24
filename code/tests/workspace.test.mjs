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

test('line diff highlights added and deleted lines accurately', () => {
  const lines = computeLineDiff('a\nb\nc', 'a\nb2\nc\nd');
  assert.ok(lines.some((l) => l.kind === 'del' && l.text === 'b'));
  assert.ok(lines.some((l) => l.kind === 'add' && l.text === 'b2'));
  assert.ok(lines.some((l) => l.kind === 'add' && l.text === 'd'));
  const unified = formatUnifiedDiff('v1', 'v2', 'doc@v1', 'doc@v2');
  assert.match(unified, /--- doc@v1/);
  assert.match(unified, /\+\+\+ doc@v2/);
});

test('custom @ inputTrigger source surfaces starred turns, doc versions, and serializes pinned content', async () => {
  let p = applyCommand(emptyProject(), { type: 'branch.create', sessionId: 's1', title: '主线' }, 0, 'user');
  const b1 = p.branches[0].id;
  p = applyCommand(p, { type: 'doc.create', path: 'docs/spec.md', content: '锁定快照正文', branchId: b1 }, p.revision, 'user');
  p = applyCommand(p, { type: 'branch.toggleStar', branchId: b1, turn: 1, starTitle: '核心结论', answer: '采用快照隔离' }, p.revision, 'user');
  runtimeBus.publish({ project: p, activeBranchId: b1, activeSessionId: 's1' });

  const source = createTraceSpaceInputTriggerSource();
  const candidates = await source.candidates({ sessionId: 's1' }, { query: '', drilled: false, signal: new AbortController().signal });
  assert.ok(candidates.some((c) => c.section?.includes('标星') && c.label === '核心结论'));
  assert.ok(candidates.some((c) => c.section?.includes('文档') && c.name === 'docs/spec.md@v1'));

  const picked = source.onPick({ candidate: candidates[0], session: { sessionId: 's1' }, action: 'pick' });
  assert.equal(picked?.insert?.source, 'TraceSpace');
  const serialized = await source.codec.serialize(picked.insert.ref, new AbortController().signal);
  assert.match(serialized, /采用快照隔离/);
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
