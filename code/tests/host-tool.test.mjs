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

    // Verify compact `read` omits full document bodies, and `search_branches` finds historical v1 text
    const compactRead = JSON.parse(await tool.execute({ action: 'read' }, exec));
    assert.equal(compactRead.documents.length, 1);
    assert.equal(compactRead.documents[0].versions, undefined, 'compact read must not dump full document contents');
    assert.equal(compactRead.documents[0].versionCount, 2);

    // Search finds historical v1-only text even after v2 changed it
    await tool.execute(
      { action: 'write_or_update_doc', path: './docs//arch.md', content: '# 架构方案 v3\n全新架构内容\n', note: '重写' },
      exec,
    );
    const histSearch = JSON.parse(await tool.execute({ action: 'search_branches', query: 'L1 快照隔离' }, exec));
    assert.ok(histSearch.hits.some((h) => h.kind === 'document' && h.versionNumber === 2));

    // Security & safety: command whitelist blocks branch.delete; invalid branchId throws instead of mutating current branch
    await assert.rejects(
      tool.execute({ action: 'command', command: JSON.stringify({ type: 'branch.delete', branchId }) }, exec),
      /不允许执行命令/,
    );
    await assert.rejects(
      tool.execute({ action: 'update_branch_summary', branchId: 'non-existent-id', summary: '错改' }, exec),
      /未找到目标分支/,
    );

    // Inspect lineage
    const lineage = JSON.parse(await tool.execute({ action: 'inspect_lineage', path: './docs/arch.md' }, exec));
    assert.equal(lineage.versions.length, 3);
    assert.equal(lineage.usedByBranches[0].branchId, branchId);

    // Create a second branch so we can verify real-send crossRef recording + deduplication
    const created2 = JSON.parse(
      await svc.exchange(
        JSON.stringify({
          sessionId: 'session-test',
          action: 'command',
          revision: JSON.parse(await readFile(join(directory, '.tracespace', 'workspace.json'), 'utf8')).revision,
          command: { type: 'branch.create', sessionId: 'session-other', title: '对比分支' },
        }),
      ),
    );
    const otherBranchId = created2.project.branches[1].id;

    // Verify systemPrompt context & pre-step + silent @ mention resolution + real-send crossRef recording
    await writeFile(join(directory, 'notes.md'), '# 外部笔记\n');
    const docId = JSON.parse(await readFile(join(directory, '.tracespace', 'workspace.json'), 'utf8')).documents[0].id;
    const message = {
      id: 'm1',
      role: 'user',
      source: { kind: 'user' },
      content: [{
        type: 'text',
        text: `请对照 @[arch.md@v1](tracespace://doc/${docId}/v1) 和 @[对比分支（摘要）](tracespace://branch-summary/${otherBranchId}) 继续细化方案`,
      }],
    };
    await ctx.waterfall(
      'agent/pre-step',
      { agent: { session }, messages: [message], turn: 2, step: 1, signal: exec.signal, modelSelection: { provider: 'test', model: 'test' } },
      async () => ({ kind: 'enter', messages: [message] }),
    );
    const savedAfterStep1 = JSON.parse(await readFile(join(directory, '.tracespace', 'workspace.json'), 'utf8'));
    const revAfterStep1 = savedAfterStep1.revision;
    assert.equal(savedAfterStep1.branches[0].crossRefs.length, 1);
    assert.equal(savedAfterStep1.branches[0].crossRefs[0].targetBranchId, otherBranchId);
    assert.equal(savedAfterStep1.branches[0].crossRefs[0].kind, 'branch-summary');
    // Step 2 in real DSH carries messages: [] after tool calls; @ mention context MUST stay preserved!
    await ctx.waterfall(
      'agent/pre-step',
      { agent: { session }, messages: [], turn: 2, step: 2, signal: exec.signal, modelSelection: { provider: 'test', model: 'test' } },
      async () => ({ kind: 'enter', messages: [] }),
    );
    const revAfterStep2 = JSON.parse(await readFile(join(directory, '.tracespace', 'workspace.json'), 'utf8')).revision;
    assert.equal(revAfterStep2, revAfterStep1, 'unchanged pre-step should not bump revision');

    const promptCtx = contextProvider.text({ agent: { session } });
    assert.match(promptCtx, /TraceSpace/);
    assert.match(promptCtx, /<tracespace_ref kind="document_version" path="docs\/arch\.md" version="v1">/);
    assert.match(promptCtx, /# 架构方案 v1/);
    assert.match(promptCtx, /<tracespace_ref kind="branch_summary" branch="对比分支"/);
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
