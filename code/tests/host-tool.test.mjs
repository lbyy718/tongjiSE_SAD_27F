import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { Context } from '@deepseek-ai/cordis';
import { apply } from '../lib/index.js';

test('AI tracespace_workspace tool supports search, summary/star updates, real disk doc write, and fork proposal', async () => {
  const directory = await mkdtemp(join(fileURLToPath(new URL('../', import.meta.url)), '.host-tool-v3-'));
  const ctx = new Context();
  let tool;
  let contextProvider;
  const session = { id: 'session-test', header: { cwd: directory } };
  ctx.provide('sessions', { get: (id) => (id === 'session-test' ? session : undefined) });
  ctx.provide('sessionPersistence', { stat: async () => undefined });
  ctx.provide('systemPrompt', { context: (provider) => { contextProvider = provider; return () => {}; } });
  ctx.provide('tools', {
    register: (definition) => { tool = definition; return () => {}; },
    get: (name) => (name === 'read' ? { presentResult: () => ({ card: 'read', path: 'notes.md', lines: [] }) } : tool),
  });
  ctx.provide('typert', { register: () => () => {} });
  const fiber = ctx.plugin({ name: 'tracespace-test', apply });

  try {
    await fiber;
    assert.equal(tool.name, 'tracespace_workspace');
    const exec = { agent: { session: { id: 'session-test' } }, signal: new AbortController().signal };

    // Create branch via host service
    const svc = ctx.get('tracespace');
    const initial = JSON.parse(await svc.exchange(JSON.stringify({ sessionId: 'session-test', action: 'read' })));
    const created = JSON.parse(
      await svc.exchange(
        JSON.stringify({
          sessionId: 'session-test',
          action: 'command',
          revision: initial.project.revision,
          command: { type: 'branch.create', sessionId: 'session-test', title: '主线探索' },
        }),
      ),
    );
    const branchId = created.project.branches[0].id;

    // AI writes a real document to disk
    const written = JSON.parse(
      await tool.execute(
        { action: 'write_or_update_doc', path: 'docs/arch.md', content: '# 架构方案 v1\n采用三栏布局\n', note: 'AI 初稿' },
        exec,
      ),
    );
    assert.equal(written.ok, true);
    assert.equal(written.version, 1);
    assert.equal(await readFile(join(directory, 'docs/arch.md'), 'utf8'), '# 架构方案 v1\n采用三栏布局\n');

    // AI updates same document to v2
    const updated = JSON.parse(
      await tool.execute(
        { action: 'write_or_update_doc', path: 'docs/arch.md', content: '# 架构方案 v2\n采用三栏布局 + L1 快照隔离\n', note: '补充 L1' },
        exec,
      ),
    );
    assert.equal(updated.version, 2);

    // AI diffs v1 vs v2
    const diffText = await tool.execute({ action: 'diff_doc_versions', path: 'docs/arch.md', fromVersion: 1, toVersion: 2 }, exec);
    assert.match(diffText, /L1 快照隔离/);

    // AI updates summary, star title, and proposes a fork
    await tool.execute({ action: 'update_branch_summary', summary: '已完成三栏与 L1 架构定稿', status: 'adopted' }, exec);
    await tool.execute({ action: 'update_star_title', turn: 1, starTitle: '确定 L1 零冲突隔离' }, exec);
    await tool.execute({ action: 'propose_branch_fork', turn: 1, suggestedTitle: '并发压测验证', reason: '适合独立开分支压测' }, exec);

    // Cross-branch search finds star and doc
    const searchRes = JSON.parse(await tool.execute({ action: 'search_branches', query: '零冲突' }, exec));
    assert.ok(searchRes.total >= 1);

    // Inspect lineage
    const lineage = JSON.parse(await tool.execute({ action: 'inspect_lineage', path: 'docs/arch.md' }, exec));
    assert.equal(lineage.versions.length, 2);
    assert.equal(lineage.usedByBranches[0].branchId, branchId);

    // Verify systemPrompt context & pre-step + tools/result hook
    await writeFile(join(directory, 'notes.md'), '# 外部笔记\n');
    const message = { id: 'm1', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '继续细化方案' }] };
    await ctx.waterfall(
      'agent/pre-step',
      { agent: { session }, messages: [message], turn: 2, step: 1, signal: exec.signal, modelSelection: { provider: 'test', model: 'test' } },
      async () => ({ kind: 'enter', messages: [message] }),
    );
    const revAfterStep1 = JSON.parse(await readFile(join(directory, '.tracespace', 'workspace.json'), 'utf8')).revision;
    await ctx.waterfall(
      'agent/pre-step',
      { agent: { session }, messages: [message], turn: 2, step: 2, signal: exec.signal, modelSelection: { provider: 'test', model: 'test' } },
      async () => ({ kind: 'enter', messages: [message] }),
    );
    const revAfterStep2 = JSON.parse(await readFile(join(directory, '.tracespace', 'workspace.json'), 'utf8')).revision;
    assert.equal(revAfterStep2, revAfterStep1, 'unchanged pre-step should not bump revision');

    assert.match(contextProvider.text({ agent: { session } }), /TraceSpace/);
    await ctx.parallel('tools/result', { ...exec, agent: { session }, name: 'read', callId: 'c1', arguments: {} }, { isError: false, value: {}, content: [] });
    await new Promise((r) => setTimeout(r, 80));

    // AI can detach and re-attach a doc without stale revision failures
    const detached = JSON.parse(await tool.execute({ action: 'detach_doc', path: 'notes.md' }, exec));
    assert.equal(detached.ok, true);
    const afterDetach = JSON.parse(await readFile(join(directory, '.tracespace', 'workspace.json'), 'utf8'));
    const notesDoc = afterDetach.documents.find((d) => d.path === 'notes.md');
    assert.ok(notesDoc, 'snapshot must remain after detach');
    assert.equal(afterDetach.branches[0].docLocks[notesDoc.id], undefined);

    const reattached = JSON.parse(await tool.execute({ action: 'attach_doc', path: 'notes.md' }, exec));
    assert.equal(reattached.ok, true);
    assert.equal(reattached.lockedVersion, 1);

    const finalDisk = JSON.parse(await readFile(join(directory, '.tracespace', 'workspace.json'), 'utf8'));
    assert.ok(finalDisk.documents.some((d) => d.path === 'notes.md'));
    assert.equal(finalDisk.branches[0].forkProposals.length, 1);
  } finally {
    await fiber.dispose();
    await rm(directory, { recursive: true, force: true });
  }
});
