import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, readFile, writeFile, unlink, rmdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { Context } from '@deepseek-ai/cordis';
import { apply } from '../lib/index.js';

test('AI tool mutates the same project store through the owning Session', async () => {
  const directory = await mkdtemp(join(fileURLToPath(new URL('../', import.meta.url)), '.host-tool-test-'));
  const ctx = new Context();
  let tool;
  let contextProvider;
  const session = { id: 'session-test', header: { cwd: directory } };
  ctx.provide('sessions', { get: (id) => id === 'session-test' ? session : undefined });
  ctx.provide('sessionPersistence', { stat: async () => undefined });
  ctx.provide('systemPrompt', { context: (provider) => { contextProvider = provider; return () => {}; } });
  ctx.provide('tools', { register: (definition) => { tool = definition; return () => {}; }, get: (name) => name === 'read' ? { presentResult: () => ({ card: 'read', path: 'report.md', lines: [] }) } : tool });
  ctx.provide('typert', { register: () => () => {} });
  const fiber = ctx.plugin({ name: 'tracespace-test', apply });
  let saved = false;
  try {
    await fiber;
    assert.equal(tool.name, 'tracespace_workspace');
    const exec = { agent: { session: { id: 'session-test' } }, signal: new AbortController().signal };
    const initial = JSON.parse(await tool.execute({ action: 'read' }, exec));
    const created = JSON.parse(await tool.execute({ action: 'command', revision: initial.project.revision, command: JSON.stringify({ type: 'plan.create', title: 'AI 创建的方案' }) }, exec));
    saved = true;
    const planId = created.project.plans[0].id;
    const updated = JSON.parse(await tool.execute({ action: 'command', revision: created.project.revision, command: JSON.stringify({ type: 'block.create', planId, kind: 'instruction', title: '要求', content: '保留材料来源' }) }, exec));
    assert.equal(updated.project.blocks[0].versions[0].author, 'ai');
    const disk = JSON.parse(await readFile(join(directory, '.tracespace', 'workspace.json'), 'utf8'));
    assert.deepEqual(disk, updated.project);
    await assert.rejects(tool.execute({ action: 'read' }, { signal: exec.signal }), /所属会话/);
    await assert.rejects(tool.execute({ action: 'command', revision: 0, command: JSON.stringify({ type: 'plan.create', title: '过期操作' }) }, exec), /已变化/);
    await writeFile(join(directory, 'report.md'), '# Original\n');
    let imported = JSON.parse(await tool.execute({ action: 'import', revision: updated.project.revision, planId, paths: ['report.md'], role: 'target' }, exec));
    const fileId = imported.project.blocks.at(-1).id;
    assert.equal(imported.project.plans[0].members.at(-1).role, 'target');
    await writeFile(join(directory, 'report.md'), '# Revised\n');
    imported = JSON.parse(await tool.execute({ action: 'import', revision: imported.project.revision, planId, paths: ['report.md'], role: 'result' }, exec));
    assert.equal(imported.project.blocks.filter((block) => block.id === fileId).length, 1);
    assert.equal(imported.project.blocks.at(-1).versions.length, 2);
    assert.equal(imported.project.plans[0].members.at(-1).role, 'result');
    await ctx.get('tracespace').exchange(JSON.stringify({ sessionId: 'session-test', action: 'bind', planId }));
    const message = { id: 'user-message', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '直接检查项目' }] };
    const decision = await ctx.waterfall('agent/pre-step', { agent: { session }, messages: [message], turn: 1, step: 1, signal: exec.signal, modelSelection: { provider: 'test', model: 'test' } }, async () => ({ kind: 'enter', messages: [message] }));
    assert.equal(decision.kind, 'enter');
    const recorded = JSON.parse(await readFile(join(directory, '.tracespace', 'workspace.json'), 'utf8'));
    assert.equal(recorded.sessions[0].messages[0].text, '直接检查项目');
    assert.equal(recorded.sessions[0].turns.length, 1);
    assert.match(contextProvider.text({ agent: { session } }), /直接处理用户任务/);
    await ctx.parallel('tools/result', { ...exec, agent: { session }, name: 'read', callId: 'read-report', arguments: {} }, { isError: false, value: {}, content: [] });
    await ctx.serial('agent/turn-stopping', { agent: { session }, turn: 1, signal: exec.signal });
    const accessed = JSON.parse(await readFile(join(directory, '.tracespace', 'workspace.json'), 'utf8'));
    assert.deepEqual(accessed.sessions[0].accesses[0].paths, ['report.md']);
    assert.equal(accessed.sessions[0].accesses[0].kind, 'read');
  } finally {
    await fiber.dispose();
    await unlink(join(directory, 'report.md')).catch((cause) => { if (cause.code !== 'ENOENT') throw cause; });
    if (saved) { await unlink(join(directory, '.tracespace', 'workspace.json')); await rmdir(join(directory, '.tracespace')); }
    await rmdir(directory);
  }
});
