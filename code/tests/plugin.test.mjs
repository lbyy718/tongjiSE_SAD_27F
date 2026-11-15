import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import test from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';

const require = createRequire(import.meta.url);
const root = new URL('../', import.meta.url);
const pkg = JSON.parse(await readFile(new URL('package.json', root), 'utf8'));
const script = await readFile(new URL('lib/client.js', root), 'utf8');
const slot = 'tracespace.session';
const unexpected = () => assert.fail('unexpected host operation');

function load(storage = { getItem: () => null, setItem: unexpected }) {
  const rows = [];
  vm.runInNewContext(script, { window: {
    __ModuleLoader__: { load: (row) => rows.push(row) },
    localStorage: storage,
  } });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, pkg.name);
  const requested = [];
  const plugin = rows[0].factory((id) => {
    requested.push(id);
    assert.ok(['react', 'react/jsx-runtime', '@deepseek-ai/dsh-client-ui-primitives'].includes(id));
    if (id === '@deepseek-ai/dsh-client-ui-primitives') return { MarkdownText: () => null, CodeBlock: () => null, languageForPath: () => 'text' };
    return require(id);
  });
  return { plugin, requested };
}

// Fake registry and SSR, not a DSH runtime test.
function register(plugin) {
  const registrations = [];
  const lifetimes = [];
  plugin.apply({ sessions: { create: unexpected, retain: unexpected }, slots: {
    inject(slot, setup) { lifetimes.push({ slot, setup }); },
    register(options, component) { registrations.push({ options, component }); },
  } });
  assert.equal(registrations.length, 0, 'must wait for the slot declaration lifetime');
  assert.deepEqual(lifetimes.map((row) => row.slot), ['main', slot, 'sidebar.panellist', 'conversation.session.header.actions']);
  for (const lifetime of lifetimes) lifetime.setup();
  return registrations;
}

test('lazy factory loads with only host React externals', () => {
  const { plugin, requested } = load();
  assert.equal(typeof plugin.apply, 'function');
  assert.deepEqual(Array.from(plugin.inject), ['slots', 'sessions', 'workspaces', 'remote', 'remote.workspaceFiles', 'layout', 'uiWorkspace']);
  assert.ok(requested.includes('react/jsx-runtime'));
});

test('main and sidebar share a panel id; conversation is a session-scoped child', () => {
  const entries = register(load().plugin);
  assert.equal(entries.length, 4);
  const [page, session, sidebar] = entries.map((entry) => entry.options);
  assert.equal(page.name, 'main');
  assert.equal(page.key, 'tracespace');
  assert.deepEqual(JSON.parse(JSON.stringify(page.children)), { [slot]: { kind: 'single', scope: 'session' } });
  assert.equal(session.name, slot);
  assert.equal(sidebar.name, 'sidebar.panellist');
  assert.equal(sidebar.id, page.key);
  assert.equal(sidebar.label, 'TraceSpace');
});

test('native session return action navigates only on explicit click', () => {
  const data = { schema: 1, versions: [{ id: 'version-a', title: 'A', goal: 'Task', context: '', savedAt: '2026-11-15T00:00:00.000Z' }], runs: [{ id: 'run-a', versionId: 'version-a', sessionId: 'session-a', createdAt: '2026-11-15T00:00:00.000Z', observations: [] }] };
  const { plugin } = load({ getItem: () => JSON.stringify(data), setItem: unexpected });
  const entries = [];
  let navigations = 0;
  plugin.apply({ sessions: { create: unexpected, retain: unexpected, list: { subscribe: unexpected } }, layout: { selectPanel: () => { navigations++; } }, slots: { inject(_name, setup) { setup(); }, register(options, component) { entries.push({ options, component }); } } });
  const action = entries.find((entry) => entry.options.id === 'tracespace.return').component;
  const element = action({ sessionId: 'session-a' });
  assert.equal(navigations, 0);
  assert.equal(element.props.children, '在 TraceSpace 中打开');
  element.props.onClick();
  assert.equal(navigations, 1);
  assert.equal(action({ sessionId: 'ordinary' }), null);
});

test('initial page has no session and does not create one or enable the run button', () => {
  const [page] = register(load().plugin);
  const html = renderToStaticMarkup(createElement(page.component));
  assert.match(html, /TraceSpace/);
  assert.match(html, /任务工作空间/);
  assert.match(html, /直接描述你的任务/);
  assert.match(html, /<style>/);
  assert.match(html, /<button[^>]*aria-label="新对话"[^>]*disabled/);
  assert.match(html, /aria-label="展开导航"/);
  assert.doesNotMatch(html, /class="ts-tabs"|项目修订|当前尝试/);
  assert.doesNotMatch(html, />开始尝试<|>保存方案组合<|收起文件区 ‹/);
});

function renderSession(patch = {}) {
  const [, session] = register(load().plugin);
  const calls = [];
  const html = renderToStaticMarkup(createElement(session.component, {
    sessionId: 'selected-session',
    useSession: (select) => select({ openState: 'open', blank: true, running: false, removed: false, ...patch }),
    useSessionStatus: (select) => select(new Map([['other-session', { pendingInteraction: {} }]])),
    inputActions: { captureInsertion: unexpected, insertText: unexpected },
    bridge: { context: 'draft text', observe: unexpected },
    renderFactorySlot(name, options, { fallback }) {
      calls.push([name, { ...options }]);
      return fallback;
    },
  }));
  return { html, calls };
}

test('session child requests the embedded DSH factory and ignores another session’s status', () => {
  const { html, calls } = renderSession();
  assert.deepEqual(calls, [['conversation.content', { variant: 'embedded', phase: 'active', hero: false }]]);
  assert.doesNotMatch(html, /空白会话|上下文操作/);
  assert.doesNotMatch(html, /等待人工操作/);
  assert.match(html, /DSH 原生对话组件不可用/);
});

test('removed session disables context insertion and does not mount a substitute', () => {
  const { html, calls } = renderSession({ removed: true });
  assert.deepEqual(calls, []);
  assert.match(html, /不会自动替换会话/);
  assert.doesNotMatch(html, /补充方案上下文到草稿/);
});

test('manifest exports, host entry and bundle patch are present', async () => {
  assert.equal(pkg.dsh.client.platform, 'web');
  assert.equal(pkg.engines.dsh, undefined);
  for (const id of ['dsh-api-session-controller', 'dsh-client-ui-session', 'dsh-client-ui-conversation']) {
    assert.ok(pkg.dsh.client.inject.includes(`@deepseek-ai/${id}`));
  }
  for (const name of ['.', './client']) {
    assert.ok((await readFile(new URL(pkg.exports[name], root), 'utf8')).length > 0);
  }
  const host = await import(new URL(pkg.exports['.'], root));
  assert.equal(typeof host.apply, 'function');
  const patch = await readFile(new URL(pkg.dsh.bundle.patch, root), 'utf8');
  assert.match(patch, new RegExp(`name: ${pkg.name}`));
});

test('embedded page owns its viewport and scrolling; preview defines its own height', async () => {
  const css = await readFile(new URL('src/client/styles.css', root), 'utf8');
  const ownRoot = css.match(/^\.ts-app\s*\{([^}]+)\}/)?.[1] || '';
  assert.match(ownRoot, /(?:^|;)\s*height:\s*100%\s*;/);
  assert.match(ownRoot, /min-height:\s*0\s*;/);
  assert.match(ownRoot, /overflow:\s*hidden\s*;/);
  assert.match(css, /\.ts-native-chat\s*\{[^}]*flex:\s*1\s*;/);
  assert.doesNotMatch(css, /(?:^|\})\s*(?:html|body|#root)\b/m);
  const preview = await readFile(new URL('index.html', root), 'utf8');
  assert.match(preview, /id="root" style="height:100%"/);
});
