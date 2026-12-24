import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const { outputFiles: [bundle] } = await build({
  absWorkingDir: root,
  stdin: {
    resolveDir: root,
    contents: `
      export * from './src/domain.ts';
      export * from './src/client/workspace/OuterBranchCanvas.tsx';
      export * from './src/client/workspace/InnerBranchCanvas.tsx';
      export * from './src/client/workspace/DocumentTabView.tsx';
      export * from './src/client/workspace/CompareTabView.tsx';
    `,
  },
  bundle: true,
  platform: 'node',
  format: 'cjs',
  write: false,
  external: ['react', 'react/jsx-runtime', '@deepseek-ai/dsh-client-ui-primitives'],
  plugins: [
    {
      name: 'mock-raw',
      setup(b) {
        b.onResolve({ filter: /\?raw$/ }, () => ({ path: 'mock-raw', namespace: 'mock' }));
        b.onLoad({ filter: /.*/, namespace: 'mock' }, () => ({ contents: 'export default "";', loader: 'js' }));
      },
    },
  ],
});

const { createRequire } = await import('node:module');
const require = createRequire(import.meta.url);
const mod = { exports: {} };
new Function('require', 'module', 'exports', bundle.text)(
  (id) => (id === '@deepseek-ai/dsh-client-ui-primitives' ? { MarkdownText: ({ text }) => text, CodeBlock: ({ code }) => code, languageForPath: () => 'markdown' } : require(id)),
  mod,
  mod.exports,
);
const { emptyProject, applyCommand, OuterBranchCanvas, InnerBranchCanvas, DocumentTabView, CompareTabView } = mod.exports;
const act = (p, c, a = 'user') => applyCommand(p, c, p.revision, a);
const noop = () => {};

function sampleProject() {
  let p = act(emptyProject(), { type: 'branch.create', sessionId: 's1', title: '主线 A', summary: '初始需求分析' });
  const brA = p.branches[0].id;
  p = act(p, { type: 'doc.create', path: 'docs/req.md', content: '# V1\n原文', branchId: brA, action: 'import' });
  const docId = p.documents[0].id;
  p = act(p, { type: 'branch.toggleStar', branchId: brA, turn: 1, starTitle: '确认三栏架构' });
  p = act(p, { type: 'branch.create', sessionId: 's2', title: '分支 B', parentId: brA, forkTurn: 1, summary: '并发方案演进' });
  const brB = p.branches[1].id;
  p = act(p, { type: 'doc.saveVersion', docId, content: '# V2\n补充并发限流', branchId: brB, action: 'ai-write' }, 'ai');
  p = act(p, { type: 'doc.create', path: 'docs/arch.md', content: '# 架构设计', branchId: brB, aiGenerated: true, action: 'ai-write' }, 'ai');
  return p;
}

test('OuterBranchCanvas, InnerBranchCanvas, DocumentTabView (L1 dirty banner), and CompareTabView render cleanly', () => {
  const project = sampleProject();
  const [brA, brB] = project.branches;
  const doc = project.documents[0];

  const outerHtml = renderToStaticMarkup(
    createElement(OuterBranchCanvas, {
      project,
      activeBranchId: brA.id,
      compareIds: [brA.id, brB.id],
      hideArchived: false,
      onToggleHideArchived: noop,
      onToggleCompare: noop,
      onOpenCompare: noop,
      onSelectBranch: noop,
      onEnterBranch: noop,
      onNewMainBranch: noop,
      onUpdateBranch: noop,
      onDeleteBranch: noop,
    }),
  );
  assert.match(outerHtml, /主线 A/);
  assert.match(outerHtml, /第 1 轮分叉/);
  assert.match(outerHtml, /对比分支 \(2\/2\)/);

  const innerHtml = renderToStaticMarkup(
    createElement(InnerBranchCanvas, {
      project,
      branch: brB,
      diskStatuses: [],
      onBackOuter: noop,
      onOpenDoc: noop,
      onCiteDoc: noop,
      onCiteStar: noop,
      onUpdateBranch: noop,
      onUpdateStarTitle: noop,
      onToggleStar: noop,
      onJumpToTurn: noop,
      onStarToDoc: noop,
      onRemoveCrossRef: noop,
      onCreateDoc: noop,
    }),
  );
  assert.match(innerHtml, /本分支原地迭代文档/);
  assert.match(innerHtml, /v1 → v2/);
  assert.match(innerHtml, /本分支新建产出文档/);
  assert.match(innerHtml, /arch\.md/);

  const docHtml = renderToStaticMarkup(
    createElement(DocumentTabView, {
      project,
      doc,
      diskStatus: { docId: doc.id, path: doc.path, exists: true, diskSha256: 'external-hash', latestVersion: 2, diskContent: '# Typora' },
      activeBranch: brA,
      onSaveEdit: async () => {},
      onSyncFromDisk: async () => {},
      onRestoreToDisk: async () => {},
      onLockVersion: noop,
      onCiteDoc: noop,
      onSwitchBranch: noop,
      onJumpToTurn: noop,
    }),
  );
  assert.match(docHtml, /磁盘已变更（尚未存为新版本）/);
  assert.match(docHtml, /存为 v3/);

  const cmpHtml = renderToStaticMarkup(
    createElement(CompareTabView, {
      project,
      branchA: brA,
      branchB: brB,
      activeBranch: brA,
      onOpenDocDiff: noop,
      onCiteStarToActive: noop,
      onAttachDocToActive: noop,
      onSelectBranch: noop,
    }),
  );
  assert.match(cmpHtml, /文档版本差异矩阵/);
  assert.match(cmpHtml, /查看 v1 ↔ v2 Diff/);
  assert.match(cmpHtml, /确认三栏架构/);
});
