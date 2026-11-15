import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('../', import.meta.url));
const { outputFiles: [bundle] } = await build({
  absWorkingDir: root,
  stdin: { resolveDir: root, contents: `
    export * from './src/client/workspace.ts';
    export * from './src/client/run-controller.ts';
    export * from './src/client/session-lease.ts';
    export * from './src/client/materials.ts';
    export * from './src/client/canvas-viewport.ts';
  ` },
  bundle: true, platform: 'node', format: 'esm', write: false,
});
const { workspaceRepo, saveVersion, addRun, observeSession, formatContext, STORAGE_KEY, runController, retainRunSession, materialPaths, materialNotes, materialContext, zoomAt, fitViewport, registerStartedConversations } =
  await import(`data:text/javascript;base64,${Buffer.from(bundle.contents).toString('base64')}`);

test('canvas zoom preserves cursor anchor and fit includes all content', () => {
  const before = { x: 40, y: -20, zoom: 1 };
  const after = zoomAt(before, 1.8, 200, 120);
  assert.equal((200 - before.x) / before.zoom, (200 - after.x) / after.zoom);
  assert.equal((120 - before.y) / before.zoom, (120 - after.y) / after.zoom);
  assert.equal(zoomAt(before, 20, 0, 0).zoom, 2.5);
  assert.equal(zoomAt(before, 0, 0, 0).zoom, .2);
  const fitted = fitViewport([{ x: 60, y: 60 }, { x: 580, y: 60 }], 500, 400);
  assert.ok(fitted.x + 60 * fitted.zoom >= 0);
  assert.ok(fitted.x + 800 * fitted.zoom <= 500);
});
const at = '2026-11-09T12:00:00.000Z';
const draft = { title: 'Plan A', goal: 'Goal A', context: 'A reference' };
const run = { id: 'run-a', versionId: 'v1', sessionId: 'session-a', createdAt: at };
const seeded = (repo = workspaceRepo()) => {
  repo.update((data) => saveVersion(data, draft, 'v1', at));
  return repo;
};
const memoryStorage = () => {
  const rows = new Map();
  return { getItem: (key) => rows.get(key) ?? null, setItem: (key, value) => rows.set(key, value) };
};
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};

test('a fresh repository restores runs, status, and their original version after an edit', () => {
  const storage = memoryStorage();
  const repo = seeded(workspaceRepo(() => storage));
  repo.update((data) => addRun(data, run));
  repo.update((data) => observeSession(data, run.id, run.sessionId, 'blank', at));
  repo.update((data) => saveVersion(data, { ...draft, goal: 'Goal B', context: '' }, 'v2', at));
  const restored = workspaceRepo(() => storage).read();
  assert.deepEqual(restored, repo.read());
  assert.deepEqual(restored.versions.map((v) => v.goal), ['Goal A', 'Goal B']);
  assert.equal(restored.runs[0].sessionId, run.sessionId);
  assert.deepEqual(restored.runs[0].observations, [{ status: 'blank', at }]);
  const snapshot = restored.versions.find((v) => v.id === restored.runs[0].versionId);
  assert.match(formatContext(snapshot), /Goal A[\s\S]*A reference/);
  assert.doesNotMatch(formatContext(snapshot), /Goal B/);
});

test('corrupt and incompatible storage is preserved and blocks writes', () => {
  const storage = memoryStorage();
  const repo = workspaceRepo(() => storage);
  for (const bad of ['{invalid', '{"schema":2}', JSON.stringify({ schema: 1, versions: [], runs: [run] })]) {
    storage.setItem(STORAGE_KEY, bad);
    assert.throws(() => repo.read(), /已保留原记录/);
    assert.throws(() => repo.update((data) => saveVersion(data, draft, 'v1', at)), /已保留原记录/);
    assert.equal(storage.getItem(STORAGE_KEY), bad);
  }
});

test('run mappings are unique and tied to existing versions', () => {
  const data = addRun(seeded().read(), run);
  assert.equal(addRun(data, run), data, 'saving the same mapping is idempotent');
  assert.throws(() => addRun(data, { ...run, id: 'run-b' }), /唯一/);
  assert.throws(() => addRun(data, { ...run, sessionId: 'session-b' }), /唯一/);
  assert.throws(() => addRun(data, { ...run, id: 'run-b', sessionId: 'session-b', versionId: 'missing' }), /唯一/);
});

test('observations reject stale sessions, skip repeats and keep only the last 100 changes', () => {
  let data = addRun(seeded().read(), run);
  assert.equal(observeSession(data, run.id, 'session-b', 'running', at), data);
  data = observeSession(data, run.id, run.sessionId, 'blank', at);
  assert.equal(observeSession(data, run.id, run.sessionId, 'blank', at), data);
  for (let i = 0; i < 100; i++) data = observeSession(data, run.id, run.sessionId, i % 2 ? 'idle' : 'running', at);
  assert.equal(data.runs[0].observations.length, 100);
  assert.equal(data.runs[0].observations[0].status, 'running');
  assert.equal(data.runs[0].observations.at(-1).status, 'idle');
});

test('preparing a conversation reuses the workspace draft without creating a run', async () => {
  const storage = memoryStorage();
  const repo = workspaceRepo(() => storage);
  let creates = 0;
  const controller = runController(repo, { async create() { return `draft-${++creates}`; } });
  const workspace = { workspaceId: 'workspace-a', cwd: root };
  const first = await controller.prepare(workspace, 'plan-a');
  const second = await controller.prepare(workspace, 'plan-b');
  assert.equal(first.sessionId, second.sessionId);
  assert.equal(creates, 1);
  assert.deepEqual(repo.read().runs, []);
  assert.deepEqual(repo.read().versions, []);
  const restored = workspaceRepo(() => storage);
  await runController(restored, { create: () => assert.fail('must restore') }).prepare(workspace);
  assert.equal(restored.read().conversationDrafts.length, 1);
});

test('preparing a conversation retries a failed local write with the same session', async () => {
  const storage = memoryStorage();
  let writable = false;
  let creates = 0;
  const repo = workspaceRepo(() => ({ ...storage, setItem(key, value) { if (!writable) throw new Error('full'); storage.setItem(key, value); } }));
  const controller = runController(repo, { async create() { creates++; return 'draft-a'; } });
  const workspace = { workspaceId: 'workspace-a', cwd: root };
  await assert.rejects(controller.prepare(workspace), /无法保存/);
  writable = true;
  await controller.prepare(workspace);
  assert.equal(creates, 1);
});

test('first fixed turn registers one run and preserves its original plan version', async () => {
  const repo = workspaceRepo();
  const controller = runController(repo, { async create() { return 'draft-a'; } });
  await controller.prepare({ workspaceId: 'workspace-a', cwd: root });
  const project = { schema: 1, revision: 1, blocks: [], plans: [{ id: 'plan-a', title: '任务', members: [], relations: [], versions: [{ id: 'fixed-a', number: 1, savedAt: at, members: [], relations: [] }] }], sessions: [{ sessionId: 'draft-a', planId: 'plan-a', messages: [], events: [], turns: [{ turn: 0, planVersionId: 'fixed-a', messageIds: [], at }] }] };
  const before = repo.read();
  assert.equal(registerStartedConversations(before, { ...project, sessions: [] }), before);
  const next = repo.update((current) => registerStartedConversations(current, project));
  assert.equal(next.runs.length, 1);
  assert.equal(next.versions[0].planVersionId, 'fixed-a');
  assert.equal(next.conversationDrafts.length, 0);
  assert.equal(registerStartedConversations(next, project), next);
});

test('run creation needs a saved version and refuses a concurrent create', async () => {
  const repo = seeded();
  const creating = deferred();
  let calls = 0;
  const controller = runController(repo, { create: () => { calls++; return creating.promise; } });
  await assert.rejects(controller.start('missing'), /先保存/);
  assert.equal(calls, 0);
  const first = controller.start('v1');
  await assert.rejects(controller.start('v1'), /正在创建/);
  creating.resolve('session-a');
  const result = await first;
  assert.equal(calls, 1);
  assert.equal(result.data.runs[0].sessionId, 'session-a');
  assert.equal(result.data.runs[0].id, result.runId);
  assert.equal(controller.busy, false);
});

test('a DSH creation failure leaves no run; retry is permitted', async () => {
  const repo = seeded();
  let calls = 0;
  const controller = runController(repo, { async create() {
    if (++calls === 1) throw new Error('transport');
    return 'session-a';
  } });
  await assert.rejects(controller.start('v1'), /未能创建会话/);
  assert.deepEqual(repo.read().runs, []);
  assert.equal(controller.pending, false);
  await controller.start('v1');
  assert.equal(repo.read().runs.length, 1);
});

test('retry after local write failure preserves the original session and version', async () => {
  const storage = memoryStorage();
  let writable = true;
  const repo = seeded(workspaceRepo(() => ({ ...storage, setItem(key, value) {
    if (!writable) throw new Error('storage failure');
    storage.setItem(key, value);
  } })));
  let calls = 0;
  const controller = runController(repo, { async create() { calls++; return 'session-a'; } });
  writable = false;
  await assert.rejects(controller.start('v1'), /无法保存/);
  assert.equal(controller.pending, true);
  assert.deepEqual(repo.read().runs, []);
  writable = true;
  const result = await controller.start();
  assert.equal(result.data.runs[0].sessionId, 'session-a');
  assert.equal(result.data.runs[0].versionId, 'v1');
  assert.equal(calls, 1);
  assert.equal(controller.pending, false);
});

function lease(returnedId = 'session-a') {
  const opening = deferred();
  let released = 0;
  let signal;
  const reference = { sessionId: returnedId, ready: opening.promise, release() { released++; } };
  const events = [];
  const cancel = retainRunSession({ retain(id, options) {
    assert.equal(id, 'session-a');
    assert.equal(options.source, 'tracespace');
    signal = options.signal;
    return reference;
  } }, 'session-a', (held) => events.push(held), () => events.push('failed'));
  return { opening, cancel, events, reference, signal, released: () => released };
}

test('failed plan binding retries the same session and keeps native input empty', async () => {
  let creates = 0;
  let bound = false;
  const repo = seeded();
  const controller = runController(repo, { async create() { creates++; return 'session-a'; } }, undefined, async (sessionId, versionId) => {
    assert.equal(sessionId, 'session-a');
    assert.equal(versionId, 'v1');
    if (!bound) throw new Error('binding unavailable');
  });
  await assert.rejects(controller.start('v1'), /binding unavailable/);
  assert.equal(controller.pending, true);
  assert.equal(repo.read().runs.length, 0);
  bound = true;
  const result = await controller.start();
  assert.equal(creates, 1);
  assert.equal(result.data.runs[0].contextPrepared, true);
});
test('a ready lease delivers the correct reference and releases exactly once', async () => {
  const item = lease();
  item.opening.resolve();
  await item.opening.promise;
  assert.deepEqual(item.events, [item.reference]);
  item.cancel();
  item.cancel();
  assert.equal(item.released(), 1);
});

test('switching while opening aborts the lease and ignores late readiness', async () => {
  const item = lease();
  item.cancel();
  item.opening.resolve();
  await item.opening.promise;
  assert.equal(item.signal.aborted, true);
  assert.deepEqual(item.events, []);
  assert.equal(item.released(), 1);
});

test('materials preserve notes, deduplicate paths and support batch removal', () => {
  const context = materialContext(['docs/a.md', 'docs/b.md', 'docs/a.md'], 'Only cite the sources');
  assert.deepEqual(materialPaths(context), ['docs/a.md', 'docs/b.md']);
  assert.equal(materialNotes(context), 'Only cite the sources');
  assert.equal(materialContext(materialPaths(context).filter((path) => path !== 'docs/a.md'), materialNotes(context)), '文件：docs/b.md\nOnly cite the sources');
});

test('attempt records workspace and prepares a recognizable native title', async () => {
  let created;
  let named;
  const controller = runController(seeded(), { async create(options) { created = options; return 'session-a'; } }, async (id, title) => { named = [id, title]; });
  const result = await controller.start('v1', { workspaceId: 'workspace-a', cwd: 'D:/project' });
  assert.deepEqual(created, { workspaceId: 'workspace-a', cwd: 'D:/project' });
  assert.deepEqual(named, ['session-a', '[TraceSpace] Plan A · v1']);
  assert.equal(result.data.runs[0].contextPrepared, false);
  assert.equal(result.data.runs[0].workspaceId, 'workspace-a');
});

test('title failure preserves the created attempt and returns a warning', async () => {
  const repo = seeded();
  const controller = runController(repo, { async create() { return 'session-a'; } }, async () => { throw new Error('offline'); });
  const result = await controller.start('v1');
  assert.equal(repo.read().runs.length, 1);
  assert.match(result.warning, /标题设置失败/);
});

test('failed and mismatched leases do not bind and release exactly once', async () => {
  const failed = lease();
  failed.opening.reject(new Error('closed'));
  await assert.rejects(failed.opening.promise, /closed/);
  const mismatch = lease('session-b');
  mismatch.opening.resolve();
  await mismatch.opening.promise;
  for (const item of [failed, mismatch]) {
    item.cancel();
    assert.deepEqual(item.events, ['failed']);
    assert.equal(item.released(), 1);
  }
});
