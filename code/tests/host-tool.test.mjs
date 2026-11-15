import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, readFile, unlink, rmdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { Context } from '@deepseek-ai/cordis';
import { apply } from '../lib/index.js';

test('AI tool mutates the same project store through the owning Session', async () => {
  const directory = await mkdtemp(join(fileURLToPath(new URL('../', import.meta.url)), '.host-tool-test-'));
  const ctx = new Context();
  let tool;
  ctx.provide('sessions', { get: (id) => id === 'session-test' ? { header: { cwd: directory } } : undefined });
  ctx.provide('sessionPersistence', { stat: async () => undefined });
  ctx.provide('tools', { register: (definition) => { tool = definition; return () => {}; } });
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
  } finally {
    await fiber.dispose();
    if (saved) { await unlink(join(directory, '.tracespace', 'workspace.json')); await rmdir(join(directory, '.tracespace')); }
    await rmdir(directory);
  }
});
