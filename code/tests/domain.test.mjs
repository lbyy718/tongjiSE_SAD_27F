import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';
import { mkdtemp, readFile, writeFile, readdir, unlink, rmdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../', import.meta.url));
const { outputFiles: [bundle] } = await build({ absWorkingDir: root, stdin: { resolveDir: root, contents: "export * from './src/domain.ts'; export * from './src/project-store.ts'; export * from './src/session-bridge.ts';" }, bundle: true, platform: 'node', format: 'esm', write: false });
const { emptyProject, applyCommand, planContext, readProject, changeProject, changeProjectBatch, importFile, bindSession, stageSession, prepareTurn, recordEvent } = await import(`data:text/javascript;base64,${Buffer.from(bundle.contents).toString('base64')}`);
const act = (state, command) => applyCommand(state, command, state.revision, 'user');
function seeded() {
  let state = act(emptyProject(), { type: 'plan.create', title: 'A' });
  const planId = state.plans[0].id;
  state = act(state, { type: 'block.create', planId, kind: 'material', title: '访谈', content: '原材料' });
  return { state, planId, blockId: state.blocks[0].id };
}
test('a staged conversation creates its plan only at the first fixed turn', async () => {
  const cwd = await mkdtemp(join(root, '../tmp/staged-conversation-'));
  try {
    const staged = await stageSession(cwd, 'draft-a');
    assert.equal(staged.plans.length, 0);
    assert.equal(staged.sessions?.length ?? 0, 0);
    assert.equal((await stageSession(cwd, 'draft-a')).revision, staged.revision);
    const project = await prepareTurn(cwd, 'draft-a', 0, [{ id: 'message-a', text: '整理当前课程需求', at: '2026-11-15T00:00:00.000Z' }]);
    assert.equal(project.plans.length, 1);
    assert.equal(project.plans[0].title, '整理当前课程需求');
    assert.equal(project.pendingSessions.length, 0);
    assert.equal(project.sessions[0].turns.length, 1);
    const repeated = await prepareTurn(cwd, 'draft-a', 0, [{ id: 'message-a', text: '整理当前课程需求', at: '2026-11-15T00:00:00.000Z' }]);
    assert.equal(repeated.revision, project.revision);
    assert.equal(repeated.plans.length, 1);
  } finally {
    await unlink(join(cwd, '.tracespace/workspace.json'));
    await rmdir(join(cwd, '.tracespace'));
    await rmdir(cwd);
  }
});

test('object edits preserve old object and plan versions', () => {
  let { state, planId, blockId } = seeded();
  state = act(state, { type: 'plan.save', planId });
  const fixed = state.plans[0].versions[0];
  state = act(state, { type: 'block.save', planId, blockId, title: '访谈', content: '新材料' });
  assert.equal(state.blocks[0].versions.length, 2);
  assert.equal(state.plans[0].versions[0].members[0].versionId, fixed.members[0].versionId);
  assert.match(planContext(state, planId, fixed.id), /原材料/);
  assert.doesNotMatch(planContext(state, planId, fixed.id), /新材料/);
});
test('fork selects exact saved versions and drag only changes layout', () => {
  let { state, planId, blockId } = seeded();
  state = act(state, { type: 'plan.save', planId });
  const versionId = state.plans[0].versions[0].id;
  state = act(state, { type: 'member.move', planId, blockId, x: 400, y: 200 });
  state = act(state, { type: 'plan.save', planId });
  assert.equal(state.plans[0].versions.length, 1);
  state = act(state, { type: 'plan.fork', planId, versionId, title: 'B' });
  assert.deepEqual(state.plans[1].parent, { planId, versionId });
  assert.equal(state.plans[1].members[0].versionId, state.plans[0].versions[0].members[0].versionId);
});
test('custom categories and per-plan roles preserve saved history', () => {
  let { state, planId, blockId } = seeded();
  state = act(state, { type: 'plan.save', planId });
  const fixed = state.plans[0].versions[0];
  state = act(state, { type: 'category.create', title: '决策' });
  const categoryId = state.categories[0].id;
  state = act(state, { type: 'member.classify', planId, blockId, role: 'target', categoryId });
  state = act(state, { type: 'plan.save', planId });
  assert.equal(state.plans[0].versions.length, 2);
  assert.equal(fixed.members[0].role, undefined);
  assert.equal(state.plans[0].versions[1].members[0].categoryId, categoryId);
  assert.match(planContext(state, planId, state.plans[0].versions[1].id), /修改目标 · 决策/);
  state = act(state, { type: 'plan.fork', planId, versionId: fixed.id, title: 'B' });
  assert.equal(state.plans[1].members[0].role, undefined);
  assert.throws(() => act(state, { type: 'member.classify', planId, blockId, role: 'target', categoryId: 'missing' }), /分类不存在/);
  const reused = act(state, { type: 'category.create', title: '决策' });
  assert.equal(reused.revision, state.revision);
});
test('new file, text and rule content accepts independent roles', () => {
  let state = act(emptyProject(), { type: 'plan.create', title: '新模型' });
  for (const kind of ['file', 'text', 'rule']) state = act(state, { type: 'block.create', planId: state.plans[0].id, kind, title: kind, content: '内容' });
  assert.deepEqual(state.blocks.map((item) => item.kind), ['file', 'text', 'rule']);
});
test('invalid edges and stale writes are rejected without mutating input', () => {
  const { state, planId, blockId } = seeded();
  assert.throws(() => act(state, { type: 'relation.add', planId, source: blockId, target: blockId, kind: 'reference' }), /关系无效/);
  assert.throws(() => applyCommand(state, { type: 'plan.save', planId }, 0, 'ai'), /已变化/);
  assert.equal(state.plans[0].relations.length, 0);
});
test('file-backed store preserves snapshots, rejects stale and rolls back batch errors', async () => {
  const directory = await mkdtemp(join(root, '.domain-test-'));
  try {
    await writeFile(join(directory, 'source.md'), '# Original\n');
    const imported = await importFile(directory, 'source.md');
    let state = await changeProject(directory, { type: 'plan.create', title: 'A' }, 0, 'user');
    const planId = state.plans[0].id;
    state = await changeProject(directory, { type: 'block.create', planId, kind: 'material', ...imported }, state.revision, 'user');
    await writeFile(join(directory, 'source.md'), '# Changed\n');
    assert.equal((await readProject(directory)).blocks[0].versions[0].content, '# Original\n');
    await assert.rejects(changeProject(directory, { type: 'plan.save', planId }, 0, 'ai'), /已变化/);
    const prior = await readFile(join(directory, '.tracespace', 'workspace.json'), 'utf8');
    await assert.rejects(changeProjectBatch(directory, [{ type: 'block.create', planId, kind: 'instruction', title: '要求', content: 'x' }, { type: 'relation.add', planId, source: 'missing', target: 'also-missing', kind: 'reference' }], state.revision, 'ai'), /关系无效/);
    assert.equal(await readFile(join(directory, '.tracespace', 'workspace.json'), 'utf8'), prior);
    assert.deepEqual((await readdir(join(directory, '.tracespace'))).sort(), ['workspace.json']);
    await assert.rejects(importFile(directory, '../package.json'), /当前项目/);
    state = await bindSession(directory, 'session-a', planId);
    state = await prepareTurn(directory, 'session-a', 1, [{ id: 'message-a', text: '直接分析项目', at: '2026-11-15T00:00:00.000Z' }]);
    const first = state.sessions[0].turns[0].planVersionId;
    assert.equal(state.sessions[0].messages[0].text, '直接分析项目');
    state = await changeProject(directory, { type: 'block.save', planId, blockId: state.blocks[0].id, title: '资料新版', content: '新版内容' }, state.revision, 'user');
    state = await prepareTurn(directory, 'session-a', 2, [{ id: 'message-b', text: '继续修订', at: '2026-11-15T00:01:00.000Z' }]);
    assert.notEqual(state.sessions[0].turns[1].planVersionId, first);
    assert.equal(state.sessions[0].turns[0].planVersionId, first);
    const revision = state.revision;
    await recordEvent(directory, 'session-a', { seq: 5, type: 'tool/call', tool: 'read' });
    await recordEvent(directory, 'session-a', { seq: 5, type: 'tool/call', tool: 'read' });
    state = await readProject(directory);
    assert.equal(state.sessions[0].events.length, 1);
    assert.equal(state.revision, revision);
    await assert.rejects(bindSession(directory, 'session-a', 'missing'), /方案不存在/);
  } finally {
    await unlink(join(directory, 'source.md'));
    await unlink(join(directory, '.tracespace', 'workspace.json'));
    await rmdir(join(directory, '.tracespace'));
    await rmdir(directory);
  }
});
