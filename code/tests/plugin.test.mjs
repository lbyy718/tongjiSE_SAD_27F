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

function load() {
  const rows = [];
  vm.runInNewContext(script, {
    window: {
      __ModuleLoader__: { load: (row) => rows.push(row) },
      localStorage: { getItem: () => null, setItem: () => {} },
    },
  });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, pkg.name);
  const requested = [];
  const plugin = rows[0].factory((id) => {
    requested.push(id);
    assert.ok(['react', 'react/jsx-runtime', '@deepseek-ai/dsh-client-ui-primitives'].includes(id));
    if (id === '@deepseek-ai/dsh-client-ui-primitives') {
      return {
        MarkdownText: () => null,
        CodeBlock: () => null,
        languageForPath: () => 'text',
        ReferenceChip: ({ appearance, label }) => createElement('span', { 'data-ref-chip': appearance }, label),
      };
    }
    return require(id);
  });
  return { plugin, requested };
}

function register(plugin, extraCtx = {}) {
  const registrations = [];
  const lifetimes = [];
  const triggers = [];
  const userTextRules = [];
  plugin.apply({
    sessions: { create: unexpected, retain: unexpected },
    effect: (fn) => fn(),
    inputTriggers: {
      registerSource(src) {
        triggers.push(src);
        return () => {};
      },
    },
    uiConversation: {
      userText: {
        register(rule) {
          userTextRules.push(rule);
          return () => {};
        },
      },
    },
    slots: {
      inject(name, setup) { lifetimes.push({ slot: name, setup }); },
      register(options, component) { registrations.push({ options, component }); },
    },
    ...extraCtx,
  });
  assert.equal(registrations.length, 0, 'must wait for the slot declaration lifetime');
  assert.deepEqual(
    lifetimes.map((row) => row.slot),
    [
      'main',
      slot,
      'sidebar.panellist',
      'conversation.session.header.actions',
      'conversation.chat.turnTail',
      'conversation.chat.user-actions',
      'conversation.user.text.node',
    ],
  );
  for (const lifetime of lifetimes) lifetime.setup();
  return { registrations, triggers, userTextRules };
}

test('lazy factory loads with only host React and primitives externals', () => {
  const { plugin, requested } = load();
  assert.equal(typeof plugin.apply, 'function');
  assert.ok(Array.isArray(plugin.inject), 'Cordis 4 client plugin inject must be a plain service-name array');
  assert.ok(plugin.inject.includes('slots') && plugin.inject.includes('uiConversation'));
  assert.ok(requested.includes('react/jsx-runtime'));
});

test('registers main, session child, sidebar, return action, chat slots, inline chip renderer, and custom @ inputTrigger source', () => {
  const { registrations, triggers, userTextRules } = register(load().plugin);
  assert.equal(registrations.length, 7);
  assert.equal(triggers.length, 1);
  assert.equal(triggers[0].trigger, '@');
  assert.equal(triggers[0].name, 'TraceSpace');
  assert.equal(userTextRules.length, 1);
  assert.equal(userTextRules[0].id, 'tracespace');
  const chipEntry = registrations.find((r) => r.options.name === 'conversation.user.text.node');
  assert.equal(chipEntry.options.key, 'tracespace');
  const chipHtml = renderToStaticMarkup(
    createElement(chipEntry.component, {
      node: {
        id: 'tracespace',
        start: 0,
        end: 20,
        data: { label: '主线（摘要）', ref: 'tracespace://branch-summary/b1', appearance: 'session' },
      },
      raw: '@[主线（摘要）](tracespace://branch-summary/b1)',
      interactive: true,
    }),
  );
  assert.match(chipHtml, /data-ref-chip="session"/);
  assert.match(chipHtml, /主线（摘要）/);
  const [page, session, sidebar] = registrations.map((entry) => entry.options);
  assert.equal(page.name, 'main');
  assert.equal(page.key, 'tracespace');
  assert.equal(session.name, slot);
  assert.equal(sidebar.id, 'tracespace');
});

test('initial page renders 3-column workbench with pinned 探索画布 tab and style tag', () => {
  const { registrations } = register(load().plugin);
  const html = renderToStaticMarkup(createElement(registrations[0].component));
  assert.match(html, /TraceSpace/);
  assert.match(html, /探索画布/);
  assert.match(html, /对话分支拓扑/);
  assert.match(html, /分支详情/);
  assert.match(html, /<style>/);
});

test('chat slots return null for untracked DSH native sessions (zero pollution)', () => {
  const { registrations } = register(load().plugin);
  const turnTail = registrations.find((r) => r.options.name === 'conversation.chat.turnTail').component;
  const userAction = registrations.find((r) => r.options.name === 'conversation.chat.user-actions').component;
  assert.equal(renderToStaticMarkup(createElement(turnTail, { sessionId: 'ordinary-native', turn: 1, seq: 10 })), '');
  assert.equal(renderToStaticMarkup(createElement(userAction, { sessionId: 'ordinary-native', messageId: 'm1' })), '');
});

test('session child mounts embedded DSH conversation and guards removed sessions', () => {
  const { registrations } = register(load().plugin);
  const sessionComp = registrations.find((r) => r.options.name === slot).component;
  const calls = [];
  const okHtml = renderToStaticMarkup(
    createElement(sessionComp, {
      sessionId: 's1',
      useSession: (sel) => sel({ openState: 'open', blank: true, running: false, removed: false, promptError: null }),
      useSessionStatus: (sel) => sel(new Map()),
      inputActions: { captureInsertion: unexpected, insertText: unexpected },
      bridge: { context: '', observe: unexpected },
      renderFactorySlot(name, opts, { fallback }) {
        calls.push([name, { ...opts }]);
        return fallback;
      },
    }),
  );
  assert.deepEqual(calls, [['conversation.content', { variant: 'embedded', phase: 'active', hero: false }]]);
  assert.match(okHtml, /data-tracespace-session="s1"/);

  const removedHtml = renderToStaticMarkup(
    createElement(sessionComp, {
      sessionId: 's1',
      useSession: (sel) => sel({ openState: 'open', blank: false, running: false, removed: true, promptError: null }),
      useSessionStatus: (sel) => sel(new Map()),
      inputActions: { captureInsertion: unexpected, insertText: unexpected },
      bridge: { context: '', observe: unexpected },
      renderFactorySlot: unexpected,
    }),
  );
  assert.match(removedHtml, /不会自动替换会话/);
});

test('manifest declares 0.3.0-rc.4 chat and input-trigger injections and CSS stays strictly scoped', async () => {
  for (const dep of [
    '@deepseek-ai/dsh-client-ui-conversation',
    '@deepseek-ai/dsh-client-ui-chat',
    '@deepseek-ai/dsh-client-ui-input-trigger',
  ]) {
    assert.ok(pkg.dsh.client.inject.includes(dep));
  }
  const css = await readFile(new URL('src/client/styles.css', root), 'utf8');
  assert.match(css, /\.ts-native-chat div:has\(> nav\):has\(\+ \[data-chat-aside\]\)/);
  assert.match(css, /\.ts-native-chat \[data-turn-tail\] \[data-clock="end"\] > button:nth-of-type\(n \+ 2\):last-of-type/);
  assert.doesNotMatch(css, /(?:^|\})\s*(?:html|body|#root)\b/m);
});
