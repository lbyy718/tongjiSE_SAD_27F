import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const { outputFiles: [bundle] } = await build({
  absWorkingDir: root,
  stdin: { resolveDir: root, contents: "export * from './src/client/canvas/RelationEditor.tsx'; export * from './src/client/canvas/ObjectLibrary.tsx'; export * from './src/client/canvas/PlanHistory.tsx'; export * from './src/domain.ts';" },
  bundle: true, platform: 'node', format: 'cjs', write: false, external: ['react', 'react/jsx-runtime'],
});
const { createRequire } = await import('node:module');
const require = createRequire(import.meta.url);
const module = { exports: {} };
new Function('require', 'module', 'exports', bundle.text)(require, module, module.exports);
const { RelationEditor, ObjectLibrary, PlanHistory, applyCommand, emptyProject } = module.exports;
const act = (project, command) => applyCommand(project, command, project.revision, 'user');
const unexpected = () => assert.fail('rendering must not mutate data');

test('relationship editor uses action-direction suggestions without reading-prefix narration', () => {
  const html = renderToStaticMarkup(createElement(RelationEditor, {
    relation: { source: 'interview', target: 'requirement' },
    optionsId: 'relationships', busy: false,
    titleOf: (id) => id === 'interview' ? '访谈记录' : '任务要求',
    onSave: unexpected, onDelete: unexpected, onClose: unexpected,
  }));
  for (const label of ['支持', '约束', '提供素材', '生成', '验证', '关联']) assert.ok(html.includes(label));
  assert.doesNotMatch(html, /读作|>依赖<|>参考</);
  assert.match(html, /创建关系/);
  assert.match(html, /required/);
});

test('extracted library and history preserve object selection and relationship snapshots', () => {
  let project = act(emptyProject(), { type: 'plan.create', title: '方案' });
  const planId = project.plans[0].id;
  project = act(project, { type: 'block.create', planId, title: '访谈', content: '原文' });
  project = act(project, { type: 'block.create', planId, title: '要求', content: '约束' });
  project = act(project, { type: 'relation.add', planId, source: project.blocks[0].id, target: project.blocks[1].id, label: '支持' });
  project = act(project, { type: 'plan.save', planId });
  const props = { project, plan: project.plans[0], busy: false, act: unexpected };
  const library = renderToStaticMarkup(createElement(ObjectLibrary, props));
  assert.match(library, /使用已有对象/);
  assert.match(library, /创建独立副本/);
  const history = renderToStaticMarkup(createElement(PlanHistory, props));
  assert.ok(history.includes('原文'));
  assert.ok(history.includes('支持'));
  assert.match(history, /从此版派生/);
});
