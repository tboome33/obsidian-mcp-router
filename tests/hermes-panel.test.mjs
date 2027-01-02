/**
 * The memory panel in Hermes Desktop (src/hermes-panel/): the plugin's desktop
 * half in a stand-in for Hermes, with the router's real page inside its frame;
 * its Python half with the two modules Hermes provides replaced by stand-ins;
 * the closed list of questions, through the real program; and the command that
 * writes the plugin. Invented data. It proves nothing of the real application.
 */
import { after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { parseHTML } from 'linkedom';

import { FILES } from '../scripts/hermes-panel.mjs';
import { CONVENTION_GUIDES } from '../src/helpers/panel-conventions.mjs';
import { HOOK_GUIDES } from '../src/helpers/panel-actions.mjs';
import { ANSWER_MS, CHANGE_MS, PROPOSE_MS } from '../src/memory-page/client.mjs';
import { memoryPage } from '../src/memory-page/page.mjs';

const REPO = fileURLToPath(new URL('..', import.meta.url));
const HOME = path.join(REPO, 'src', 'hermes-panel');
const PLUGIN = path.join(HOME, 'obsidian-router-panel');
const ASK = path.join(HOME, 'ask.mjs');
const PROJECT = '11111111-2222-4333-8444-555555555555';
const { html } = memoryPage();
const source = fs.readFileSync(path.join(PLUGIN, 'desktop', 'plugin.js'), 'utf8');
const settle = async () => { for (let i = 0; i < 20; i += 1) await new Promise((r) => { setImmediate(r); }); };

const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'hermes-panel-')));
after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
const homeEnv = { HOME: root, USERPROFILE: root, HOMEDRIVE: '', HOMEPATH: root };
const folder = (name) => { const dir = path.join(root, name); fs.mkdirSync(dir, { recursive: true }); return dir; };

// ── A stand-in for React: the four hooks the plugin uses ───────────────────

function react() {
  const seen = new Map();
  let current;
  let slot;
  const hook = (make) => { const at = slot; slot += 1; return current.hooks[at] ??= make(); };
  const changed = (before, now) => !before || now.some((v, i) => v !== before[i]);
  const effect = (fn, deps) => {
    const mine = hook(() => ({}));
    if (changed(mine.deps, deps)) { mine.deps = deps; current.due.push(() => { mine.end?.(); mine.end = fn(); }); }
  };
  const lib = {
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children: children.flat() }),
    useRef: (value) => hook(() => ({ current: value })),
    useState: (value) => { const mine = hook(() => ({ value })); return [mine.value, (next) => { mine.value = next; }]; },
    useEffect: effect,
    useLayoutEffect: effect,
  };
  const draw = (element, at, live, due, host) => {
    if (element === null || typeof element !== 'object') return element;
    if (typeof element.type !== 'function') {
      return { ...element, node: host(element), children: element.children.map((child, i) => draw(child, `${at}/${i}`, live, due, host)) };
    }
    const id = `${at}:${element.type.name}:${element.props.key ?? ''}`;
    if (!seen.has(id)) seen.set(id, { hooks: [] });
    live.add(id);
    current = seen.get(id); current.due = due; slot = 0;
    return draw(element.type(element.props), id, live, due, host);
  };
  return {
    lib,
    render(element, host) {
      const live = new Set(); const due = [];
      const tree = draw(element, '', live, due, host);
      for (const [id, gone] of seen) if (!live.has(id)) { seen.delete(id); for (const h of gone.hooks) h.end?.(); }
      for (const run of due) run();
      return tree;
    },
  };
}

const flat = (node) => (node && typeof node === 'object' ? [node, ...node.children.flatMap(flat)] : []);
const words = (node) => (typeof node === 'string' ? node : node?.children?.map(words).join(' ') ?? '');

/** Hermes, with the plugin registered in it. `rest` answers the plugin's backend. */
function hermes({ rest, request, locale = 'fr', code = source, colours = { '--ui-text-primary': 'rgb(1, 2, 3)' } } = {}) {
  const atom = (value) => ({ get: () => value, set: (next) => { value = next; } });
  const state = { focusedSessionOwner: atom({ connectionId: 'pc', profile: 'comete' }), connectionId: atom('pc'), profile: atom('comete'), focusedSessionId: atom('session-1') };
  const visible = atom(true);
  const asked = [];
  const opened = [];
  const listeners = new Set();
  const observers = new Set();
  const drawn = { is: true, watching: new Set() };
  const waits = new Map();
  const { lib, render } = react();
  const frames = new Map();
  let pane;

  const window = {
    addEventListener: (name, fn) => { assert.equal(name, 'message'); listeners.add(fn); },
    removeEventListener: (name, fn) => listeners.delete(fn),
  };
  const dark = { is: false };
  const seen = { isMinimised: false, told: new Set() };
  const context = {
    window, console,
    getComputedStyle: (node) => ({
      getPropertyValue: (name) => colours[name] ?? '',
      get color() { return colours[/^var\((.+)\)$/.exec(node.style.color)?.[1]] ?? ''; },
    }),
    document: {
      get hidden() { return seen.isMinimised; },
      addEventListener: (name, fn) => { assert.equal(name, 'visibilitychange'); seen.told.add(fn); },
      removeEventListener: (name, fn) => seen.told.delete(fn),
      documentElement: { classList: { contains: () => dark.is } },
    },
    MutationObserver: class { constructor(fn) { this.fn = fn; } observe() { observers.add(this); } disconnect() { observers.delete(this); } },
    IntersectionObserver: class {
      constructor(fn) { this.tell = () => fn([{ isIntersecting: !drawn.is }, { isIntersecting: drawn.is }]); }
      observe(node) { assert.ok(node); drawn.watching.add(this); this.tell(); }
      disconnect() { drawn.watching.delete(this); }
    },
    encodeURIComponent,
    setTimeout: (fn, ms) => { waits.set(fn, ms); return fn; }, clearTimeout: (fn) => waits.delete(fn),
    sdk: {
      Button: 'button', SandboxedFrame: 'frame', Dialog: 'dialog', DialogContent: 'div', DialogDescription: 'div', DialogFooter: 'div', DialogHeader: 'div', DialogTitle: 'h2',
      host: { state, ...(request ? { request } : {}), paneVisibility: (id) => { assert.equal(id, 'obsidian-router-panel:pane'); return visible; } },
      useI18n: () => ({ locale }), useValue: (one) => one.get(),
    },
    react: lib,
  };
  runInNewContext(code
    .replace(/^import \{(.+)\} from '@hermes\/plugin-sdk'$/m, 'const {$1} = sdk')
    .replace(/^import \{(.+)\} from 'react'$/m, (all, names) => `const {${names.replace(' as ', ': ')}} = react`)
    .replace('export default', 'globalThis.plugin ='), context);
  context.plugin.register({
    register: (one) => { pane = one; },
    rest: async (...call) => { asked.push(call); return rest(call[1].body, call[0]); },
    os: { openExternal: async (url) => { opened.push(url); return true; } },
  });

  /** The page itself, run in its own document, as a frame would. */
  function openFrame(props) {
    assert.match(props.src, /^data:text\/html;charset=utf-8,/);
    const { document } = parseHTML(decodeURIComponent(props.src.slice(props.src.indexOf(',') + 1)));
    Object.assign(document, { hidden: false });
    let hear;
    const timers = new Map();
    const contentWindow = { postMessage: (data) => { if (frames.get(props.src)?.on) hear?.({ source: parent, data: structuredClone(data) }); } };
    const parent = { postMessage: (data) => { for (const fn of [...listeners]) fn({ source: contentWindow, data: structuredClone(data) }); } };
    return {
      on: true, document, contentWindow, timers,
      start: () => runInNewContext(/<script>([\s\S]*)<\/script>/.exec(document.toString())[1], { window: {
        document, parent, navigator: { language: 'en' }, addEventListener: (name, fn) => { if (name === 'message') hear = fn; },
        setTimeout: (fn, ms) => { timers.set(fn, ms); return fn; }, clearTimeout: (fn) => timers.delete(fn),
      } }),
    };
  }

  const probe = { style: { color: '' } };
  const app = {
    state, visible, drawn, minimise(is) { seen.isMinimised = is; for (const fn of [...seen.told]) fn(); }, seen, asked, opened, waits, observers, listeners, dark, pane: () => pane, frame: null,
    draw() {
      let shown = null; let isNew = false;
      const tree = render(pane.render(), (element) => {
        if (element.type === 'frame') {
          if (!app.frame) { app.frame = openFrame(element.props); frames.set(element.props.src, app.frame); isNew = true; }
          shown = app.frame;
          element.props.ref.current = app.frame;
        } else if (element.props.ref) element.props.ref.current = probe;
        return null;
      });
      if (!shown && app.frame) { app.frame.on = false; app.frame = null; }
      if (isNew) app.frame.start();
      return tree;
    },
    async settled() { let tree; for (let i = 0; i < 4; i += 1) { tree = app.draw(); await settle(); } return tree; },
    /** Anything a page could post, from this page or from elsewhere. */
    post: (data, from = app.frame.contentWindow) => { for (const fn of [...listeners]) fn({ source: from, data }); },
  };
  return app;
}

const vault = { name: 'atelier', role: 'primary', family: false, kind: 'local', writeTier: 'soft', paused: false, exclusive: false, state: 'not-checked' };
const said = (value) => ({ result: { content: [], structuredContent: { format: value.format, ...value } } });
const answers = (label = 'Atelier Comète') => (body) => {
  if (body.page) return { page: html };
  if (body.tool === 'read_panel_state') return said({ format: 2, project: { status: 'known', label, vaults: [vault] } });
  if (body.tool === 'read_panel_controls') return { result: { isError: true, content: [] } };
  return said({ format: 1, recent: { status: 'found', vault: 'atelier', list: 'router-writes', total: 1, files: [{ path: 'wiki/comete.md', at: '2026-12-28T09:00:00.000Z' }] } });
};
const text = (app) => app.frame.document.getElementById('screen').textContent;
/** The project the page in the frame is about: its settings say it, behind the gear; the page is then put back. */
const projectIn = (app) => {
  const { document } = app.frame;
  const press = (id) => document.getElementById(id).dispatchEvent(new document.defaultView.Event('click', { bubbles: true }));
  press('workspace-open');
  const name = document.querySelector('.context strong').textContent;
  press('leave');
  return name;
};

describe('the pane in Hermes', () => {
  test('the list of the plugins does not say that it only reads', () => {
    const lines = fs.readFileSync(path.join(PLUGIN, 'plugin.yaml'), 'utf8').trim().split(/\r?\n/);
    // Values without quotes: a colon and a space, or a sharp, in one of them, and Hermes reads no manifest at all.
    for (const line of lines) assert.match(line, /^[a-z_]+: (?!.*(?:: | #|:$))[\w].*$/);
    const said = lines.find((line) => line.startsWith('description: '));
    assert.doesNotMatch(said, /read[- ]only/i);
    assert.match(said, /rights.*settings/);
  });

  test('shows the router\'s own page, in the isolated frame, with the project in it', async () => {
    const app = hermes({ rest: answers() });
    const tree = await app.settled();
    assert.equal(app.pane().area, 'panes');
    const [frame] = flat(tree).filter((one) => one.type === 'frame');
    assert.deepEqual(Object.keys(frame.props).sort(), ['ref', 'src', 'title']);
    assert.equal(decodeURIComponent(frame.props.src.slice(frame.props.src.indexOf(',') + 1)), html);
    assert.equal(projectIn(app), 'Atelier Comète');
    assert.match(text(app), /atelier/);
    assert.match(text(app), /comete/);
    assert.deepEqual(app.asked.map(([where, { method, body, timeoutMs }]) => [where, method, body.page ? 'page' : body.tool, timeoutMs < ANSWER_MS]), [
      ['/ask', 'POST', 'page', true], ['/ask', 'POST', 'read_panel_state', true], ['/ask', 'POST', 'read_panel_controls', true], ['/ask', 'POST', 'read_recent_files', true],
    ]);
  });

  test('passes on what the page may ask and nothing else', async () => {
    const app = hermes({ rest: answers() });
    await app.settled();
    const count = app.asked.length;
    const heard = [];
    app.frame.contentWindow.postMessage = (data) => heard.push(data);
    for (const [method, params] of [
      ['tools/call', { name: 'read_project_resume' }], ['tools/call', { name: 'write_file' }], ['tools/call', undefined],
      ['ui/message', { role: 'user' }], ['ui/open-link', { url: 'https://example.invalid' }], ['resources/read', { uri: 'x' }],
    ]) app.post({ jsonrpc: '2.0', id: heard.length + 1, method, params });
    await settle();
    assert.equal(app.asked.length, count);
    assert.deepEqual(heard.map((one) => one.error?.message), Array(6).fill('This panel cannot do that.'));
  });

  test('opens the guide of a convention or of a hook in the person\'s browser, and no other address', async () => {
    const app = hermes({ rest: answers() });
    await app.settled();
    const heard = [];
    app.frame.contentWindow.postMessage = (data) => heard.push(data);
    const guide = `${CONVENTION_GUIDES}source-type.md`;
    const hook = `${HOOK_GUIDES}14-guide-des-hooks.en.md#wiki-autocommit`;
    const all = [guide, guide.replace('.md', '.en.md'), hook, hook.replace('.en', '')];
    const others = [hook.replace('14-', '12-'), `${hook}&x`, guide.replace('main', 'autre'), `${CONVENTION_GUIDES}../../../../x.md`, `${guide}?x=1`, `${guide}\nhttps://example.invalid`, guide.replace('https', 'file'), [guide], undefined];
    for (const url of [...all, ...others]) app.post({ jsonrpc: '2.0', id: heard.length + 1, method: 'ui/open-link', params: { url } });
    await settle();
    assert.deepEqual(app.opened, all);
    assert.deepEqual(heard.filter((one) => one.result).map((one) => one.result.isError), all.map(() => false));
    assert.equal(heard.filter((one) => one.error).length, others.length);
  });

  test('hears its own page only', async () => {
    const app = hermes({ rest: answers() });
    await app.settled();
    const count = app.asked.length;
    const call = { jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'read_panel_state' } };
    app.post(call, { postMessage() { assert.fail('answered a stranger'); } });
    app.post(call, null);
    app.post({ ...call, jsonrpc: undefined });
    await settle();
    assert.equal(app.asked.length, count);
  });

  test('another agent in front: the page goes, and the other agent\'s is asked for', async () => {
    let label = 'Atelier Comète';
    const app = hermes({ rest: (body) => answers(label)(body) });
    await app.settled();
    const before = app.frame;
    label = 'Jardin Boréal';
    app.state.focusedSessionOwner.set({ connectionId: 'pc', profile: 'boreal' });
    app.draw();
    assert.ok(!app.frame);
    await app.settled();
    assert.ok(app.frame !== before);
    assert.equal(projectIn(app), 'Jardin Boréal');
    assert.doesNotMatch(app.frame.document.toString(), /Comète/);
    assert.equal(app.listeners.size, 1);
    assert.equal(app.observers.size, 1);
  });

  test('the same agent name on another machine is another agent', async () => {
    const app = hermes({ rest: answers() });
    await app.settled();
    app.state.focusedSessionOwner.set({ connectionId: 'server', profile: 'comete' });
    app.draw();
    assert.ok(!app.frame);
  });

  test('an agent that just came in front is never asked by the page of the one before', async () => {
    const app = hermes({ rest: answers() });
    await app.settled();
    const count = app.asked.length;
    app.state.focusedSessionOwner.set({ connectionId: 'pc', profile: 'boreal' }); // not redrawn yet
    app.post({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'read_panel_state' } });
    await settle();
    assert.equal(app.asked.length, count);
  });

  test('an answer that comes after the change of agent is dropped', async () => {
    let give;
    const app = hermes({ rest: (body) => (body.tool === 'read_recent_files' ? new Promise((r) => { give = r; }) : answers()(body)) });
    await app.settled();
    const heard = [];
    app.frame.contentWindow.postMessage = (data) => heard.push(data);
    app.state.focusedSessionOwner.set({ connectionId: 'pc', profile: 'boreal' });
    give(answers()({ tool: 'read_recent_files' }));
    await settle();
    assert.deepEqual(heard, []);
  });

  test('a conversation whose agent Hermes cannot tell shows no project and asks nothing', async () => {
    const app = hermes({ rest: answers() });
    await app.settled();
    const page = app.frame;
    const count = app.asked.length;
    app.state.focusedSessionOwner.set(null); // the window's own agent is still « comete »
    app.post({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'read_panel_state' } }, page.contentWindow);
    const tree = await app.settled();
    assert.ok(!app.frame);
    assert.match(words(tree), /Aucun projet affiché/);
    assert.equal(app.asked.length, count);
    app.state.focusedSessionOwner.set({ connectionId: 'pc', profile: 'boreal' });
    await app.settled();
    assert.equal(app.asked.length, count + 4);
  });

  test('an opening that never ends says so, can be tried again, and its late answer is dropped', async () => {
    const waiting = [];
    const app = hermes({ rest: () => new Promise((r) => { waiting.push(r); }) });
    assert.match(words(await app.settled()), /Ouverture/);
    const [[end, ms]] = app.waits;
    assert.ok(ms <= ANSWER_MS);
    end();
    waiting[0]({ page: html });
    const tree = await app.settled();
    assert.match(words(tree), /ne répond pas/);
    flat(tree).find((one) => one.type === 'button').props.onClick();
    await app.settled();
    waiting[1]({ page: html });
    await app.settled();
    assert.ok(app.frame);
  });

  test('a page that never starts is said too, and can be tried again', async () => {
    let page = '<!doctype html><script>0</script>';
    const app = hermes({ rest: (body) => (body.page ? { page } : answers()(body)) });
    await app.settled();
    assert.ok(app.frame);
    [...app.waits.keys()][0]();
    const tree = await app.settled();
    assert.match(words(tree), /ne répond pas/);
    page = html;
    flat(tree).find((one) => one.type === 'button').props.onClick();
    await app.settled();
    assert.equal(projectIn(app), 'Atelier Comète');
  });

  test('a window minimised while it opens is no failure: the limit counts from when it is seen again', async () => {
    const app = hermes({ rest: (body) => (body.page ? { page: '<!doctype html><script>0</script>' } : answers()(body)) });
    await app.settled();
    const [before] = app.waits.keys();
    app.minimise(true);
    assert.equal(app.waits.size, 0);
    app.minimise(false);
    const [after] = app.waits.keys();
    assert.ok(after !== before);
    assert.equal(app.waits.size, 1);
    after();
    assert.match(words(await app.settled()), /ne répond pas/);
    assert.equal(app.seen.told.size, 0);
  });

  test('a page that opened stays open: the limit of the opening is over', async () => {
    const app = hermes({ rest: answers() });
    app.draw(); // drawn once, the pane learns that it is on screen
    app.draw();
    const [limit] = app.waits.keys();
    await app.settled();
    const { frame } = app;
    assert.ok(frame);
    assert.equal(app.waits.size, 0);
    limit(); // even if it came all the same
    await app.settled();
    assert.ok(app.frame === frame);
    assert.equal(app.asked.length, 4);
  });

  test('out of view there is no page and nothing is asked; back in view it reads', async () => {
    const app = hermes({ rest: answers() });
    app.visible.set(false);
    assert.ok((await app.settled()) === null);
    assert.equal(app.asked.length, 0);
    app.visible.set(true);
    await app.settled();
    assert.equal(app.asked.length, 4);
    app.visible.set(false);
    await app.settled();
    assert.ok(!app.frame);
    assert.equal(app.listeners.size, 0);
  });

  test('behind Hermes\' settings, where the pane is kept but not drawn, there is no page either', async () => {
    const app = hermes({ rest: answers() });
    app.drawn.is = false;
    await app.settled();
    assert.equal(app.asked.length, 0, 'already behind them when it comes');
    app.drawn.is = true;
    for (const one of app.drawn.watching) one.tell();
    await app.settled();
    assert.equal(app.asked.length, 4);
    app.drawn.is = false;
    for (const one of app.drawn.watching) one.tell();
    await app.settled();
    assert.ok(!app.frame);
    assert.equal(app.listeners.size, 0);
    app.drawn.is = true;
    for (const one of app.drawn.watching) one.tell();
    await app.settled();
    assert.equal(app.asked.length, 8);
    app.visible.set(false);
    await app.settled();
    assert.equal(app.drawn.watching.size, 0);
  });

  describe('a description asked of Hermes\' own AI', () => {
    const call = { jsonrpc: '2.0', id: 51, method: 'tools/call', params: { name: 'read_panel_excerpt', arguments: { vault: 'atelier', language: 'fr', instructions: 'Autre chose' } } };
    const excerpt = { status: 'found', vault: 'atelier', instructions: 'Écris une phrase.', input: 'Pages' };
    const setup = async (request, given = excerpt) => {
      const requests = [];
      const app = hermes({
        request: request && (async (...args) => { requests.push(args); return request(app); }),
        rest: (body) => (body.tool === 'read_panel_excerpt' ? said({ format: 1, excerpt: given }) : answers()(body)),
      });
      await app.settled();
      const heard = [];
      app.frame.contentWindow.postMessage = (data) => heard.push(data);
      return { app, requests, async press() { app.post(call); await settle(); return heard.at(-1)?.result?.structuredContent.excerpt; } };
    };

    test('the page gets the sentence alone, and what is asked is the backend\'s, in the conversation\'s own model', async () => {
      const p = await setup(() => ({ text: 'Tout sur la comète.' }));
      assert.deepEqual(JSON.parse(JSON.stringify(await p.press())), { status: 'said', vault: 'atelier', text: 'Tout sur la comète.' });
      const [[method, params, limit]] = p.requests;
      assert.equal(p.requests.length, 1);
      assert.equal(method, 'llm.oneshot');
      assert.deepEqual(JSON.parse(JSON.stringify(params)), { profile: 'comete', session_id: 'session-1', instructions: 'Écris une phrase.', input: 'Pages', max_tokens: 1024 });
      assert.ok(limit + ANSWER_MS < PROPOSE_MS);
      p.app.state.focusedSessionId.set(null);
      await p.press();
      assert.ok(!('session_id' in p.requests[1][1]));
      assert.equal(p.requests[1][1].profile, 'comete', 'never the one the window started with');
    });

    test('this computer\'s own Hermes, which has no name for the window, is asked too', async () => {
      const p = await setup(() => ({ text: 'Oui.' }));
      p.app.state.connectionId.set(null);
      p.app.state.focusedSessionOwner.set({ connectionId: 'local', profile: 'comete' });
      await p.app.settled();
      const heard = [];
      p.app.frame.contentWindow.postMessage = (data) => heard.push(data);
      p.app.post(call);
      await settle();
      assert.equal(heard[0].result.structuredContent.excerpt.status, 'said');
    });

    test('nothing goes to the AI of another machine, nor when nothing was read', async () => {
      const p = await setup(() => ({ text: 'Oui.' }));
      p.app.state.connectionId.set('server');
      assert.equal((await p.press()).status, 'failed');
      const q = await setup(() => ({ text: 'Oui.' }), { status: 'not-allowed' });
      assert.equal((await q.press()).status, 'not-allowed');
      assert.deepEqual([p.requests, q.requests], [[], []]);
    });

    test('a refusal, an empty answer and an older Hermes give no sentence, and none of Hermes\' own words', async () => {
      for (const request of [() => { throw new Error('http://interne.invalid'); }, () => ({ text: ' ' }), () => null, undefined]) {
        assert.deepEqual(JSON.parse(JSON.stringify(await (await setup(request)).press())), { status: 'failed' });
      }
    });

    test('the window goes to another machine: the page starts afresh, without the button', async () => {
      const { app } = await setup(() => ({ text: 'Oui.' }));
      const before = app.frame;
      app.state.connectionId.set('server');
      app.draw();
      await app.settled();
      assert.ok(app.frame && app.frame !== before);
      const heard = [];
      app.frame.contentWindow.postMessage = (data) => heard.push(data);
      app.post({ jsonrpc: '2.0', id: 1, method: 'ui/initialize', params: { protocolVersion: 'x' } });
      await settle();
      assert.equal(heard[0].result.hostCapabilities.experimental, undefined);
    });

    test('the page is told that it can be asked, only where it can', async () => {
      for (const [request, machine] of [[() => ({}), 'pc'], [undefined, 'pc'], [() => ({}), 'server']]) {
        const { app } = await setup(request);
        app.state.connectionId.set(machine);
        const heard = [];
        app.frame.contentWindow.postMessage = (data) => heard.push(data);
        app.post({ jsonrpc: '2.0', id: 1, method: 'ui/initialize', params: { protocolVersion: 'x' } });
        await settle();
        assert.equal(Boolean(heard[0].result.hostCapabilities.experimental?.['obsidian-router/propose']), Boolean(request) && machine === 'pc');
      }
    });
  });

  describe('a change that needs a yes', () => {
    const question = { title: 'Passer « atelier » ?', lines: ['Il pourra écrire.', 'Sans demander.'], yes: 'Oui, changer', no: 'Annuler' };
    const change = { jsonrpc: '2.0', id: 41, method: 'tools/call', params: { name: 'change_panel_setting', arguments: { action: 'rights', value: 'writable', reading: 'r', language: 'fr' } } };
    const ended = (status) => ({ result: { structuredContent: { format: 1, change: { status } } } });
    const setup = async () => {
      const app = hermes({ rest: (body, where) => {
        if (where === '/answer') return ended(body.yes ? 'done' : 'declined');
        return body.tool === 'change_panel_setting' ? { confirm: { operation: 'op-1', question } } : answers()(body);
      } });
      await app.settled();
      const heard = [];
      app.frame.contentWindow.postMessage = (data) => heard.push(JSON.parse(JSON.stringify(data)));
      app.post(change);
      const tree = await app.settled();
      const dialog = () => flat(app.draw()).find((one) => one.type === 'dialog');
      return { app, heard, tree, dialog, buttons: () => flat(dialog()).filter((one) => one.type === 'button'), answered: () => app.asked.filter(([where]) => where === '/answer').map(([, { body }]) => ({ ...body })) };
    };

    test('is asked in Hermes\' own window, Cancel in focus, and the page is told only the end', async () => {
      const { app, heard, dialog, buttons, answered } = await setup();
      assert.match(words(dialog()), /Passer « atelier » \?.*Il pourra écrire\..*Sans demander\..*Annuler.*Oui, changer/);
      assert.deepEqual(buttons().map((one) => one.props.autoFocus === true), [true, false]);
      assert.deepEqual([heard, answered()], [[], []]);
      buttons()[1].props.onClick();
      await app.settled();
      assert.deepEqual(answered(), [{ operation: 'op-1', yes: true }]);
      assert.deepEqual(heard, [{ jsonrpc: '2.0', id: 41, result: ended('done').result }]);
      assert.ok(!JSON.stringify(heard).includes('op-1'));
      assert.ok(!dialog());
      assert.equal(app.waits.size, 0);
    });

    test('Cancel, Escape and the delay are three ways to change nothing', async () => {
      for (const [act, status] of [
        [({ buttons }) => buttons()[0].props.onClick(), 'declined'],
        [({ dialog }) => dialog().props.onOpenChange(false), 'declined'],
        [({ app }) => { const [[end, ms]] = app.waits; assert.ok(ms > ANSWER_MS && ms + 2 * 14_000 < CHANGE_MS); end(); }, 'no-answer'],
      ]) {
        const it = await setup();
        act(it);
        await it.app.settled();
        assert.deepEqual(it.answered(), [{ operation: 'op-1', yes: false }]);
        assert.equal(it.heard[0].result.structuredContent.change.status, status);
        assert.ok(!it.dialog());
      }
    });

    test('a page cannot answer it, nor ask a second one', async () => {
      const { app, heard, answered } = await setup();
      for (const params of [{ name: 'answer', arguments: { operation: 'op-1', yes: true } }, { name: '/answer', arguments: { yes: true } }]) app.post({ ...change, id: 42, params });
      app.post({ ...change, id: 43, params: { ...change.params, arguments: { ...change.params.arguments, confirmed: true } } });
      await app.settled();
      assert.deepEqual(answered(), []);
      assert.deepEqual(heard.filter((one) => one.id === 42).map((one) => one.error.message), Array(2).fill('This panel cannot do that.'));
      assert.equal(heard.find((one) => one.id === 43).result.structuredContent.change.status, 'busy');
    });

    test('another agent in front, or the pane gone, before the yes: it is sent to nobody', async () => {
      for (const leave of [(app) => app.state.focusedSessionOwner.set({ connectionId: 'pc', profile: 'boreal' }), (app) => app.visible.set(false)]) {
        const { app, buttons, answered, dialog } = await setup();
        const [, accept] = buttons();
        leave(app);
        accept.props.onClick(); // pressed before Hermes drew again
        await app.settled();
        if (!app.visible.get()) assert.ok(!dialog());
        else assert.deepEqual(answered(), []);
      }
      const { app, buttons, answered, dialog } = await setup();
      const [, accept] = buttons();
      app.state.focusedSessionOwner.set({ connectionId: 'pc', profile: 'boreal' });
      await app.settled();
      assert.ok(!dialog());
      accept.props.onClick();
      await app.settled();
      assert.deepEqual(answered(), []);
    });
  });

  test('a backend that does not answer is said in plain words, never in its own, and can be tried again', async () => {
    let isUp = false;
    const app = hermes({ rest: (body) => { if (!isUp) throw new Error('502 at /private/place'); return answers()(body); } });
    let tree = await app.settled();
    assert.match(words(tree), /ne répond pas pour cet agent/);
    assert.doesNotMatch(words(tree), /private/);
    isUp = true;
    flat(tree).find((one) => one.type === 'button').props.onClick();
    tree = await app.settled();
    assert.equal(projectIn(app), 'Atelier Comète');
  });

  test('a reading that fails gives the page no word of the backend', async () => {
    const app = hermes({ rest: (body) => { if (body.page) return { page: html }; throw new Error('502 at /private/place'); } });
    await app.settled();
    const heard = [];
    app.frame.contentWindow.postMessage = (data) => heard.push(data);
    app.post({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'read_panel_state' } });
    await settle();
    assert.deepEqual(JSON.parse(JSON.stringify(heard)), [{ jsonrpc: '2.0', id: 9, error: { code: -32000, message: '' } }]);
  });

  test('gives the page Hermes\' language, theme and colours, and says when they change', async () => {
    const app = hermes({ rest: answers(), locale: 'en' });
    await app.settled();
    const { documentElement, getElementById } = app.frame.document;
    assert.equal(getElementById.call(app.frame.document, 'title').textContent, 'Memory');
    assert.equal(documentElement.style.getPropertyValue('--color-text-primary'), 'rgb(1, 2, 3)');
    assert.equal(documentElement.style.getPropertyValue('color-scheme'), 'light');
    app.dark.is = true;
    for (const one of app.observers) one.fn();
    assert.equal(documentElement.style.getPropertyValue('color-scheme'), 'dark');
  });

  test('imports what Hermes allows, and reaches nothing else', () => {
    assert.deepEqual([...source.matchAll(/^import .+ from '([^']+)'/gm)].map((m) => m[1]), ['@hermes/plugin-sdk', 'react']);
    assert.doesNotMatch(source, /hermesDesktop|fetch\(|WebSocket|Storage|\bimport\(|innerHTML|eval\(/);
  });
});

describe('the closed list of questions', () => {
  const configPath = path.join(folder('router'), 'config.json');
  fs.writeFileSync(configPath, '{}');
  const ask = (input, args = ['--panel-project', 'unknown', '--config', configPath]) => spawnSync(process.execPath, [ASK, ...args], {
    input: typeof input === 'string' ? input : JSON.stringify(input), encoding: 'utf8', env: { ...process.env, ...homeEnv }, timeout: 60_000,
  });

  test('gives the page, and the readings of the panel server', () => {
    assert.equal(JSON.parse(ask({ page: true }).stdout).page, html);
    const { result } = JSON.parse(ask({ tool: 'read_panel_state' }).stdout);
    assert.deepEqual(result.structuredContent.project, { status: 'unknown' });
    assert.ok(JSON.parse(ask({ tool: 'read_recent_files', arguments: { vault: 'atelier', list: 'router-writes', limit: 5 } }).stdout).result.structuredContent.recent);
  });

  test('the most vaults one change moves are carried, whatever their names: refused for the project, never for their length', () => {
    for (const letter of ['x', '\u00e9', '\u{1f33f}']) {
      const names = Array.from({ length: 201 }, (_, i) => `${i}-${letter.repeat(150)}`);
      const [value, ...more] = names;
      // As the plugin writes it: every letter that is not plain is a code.
      const asked = JSON.stringify({ change: { action: 'add', value, more }, seal: 'x'.repeat(64), language: 'fr', confirmed: false }).replace(/[\u0080-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
      const { status, stdout } = ask(asked);
      assert.deepEqual([status, JSON.parse(stdout || 'null')?.said.change], [0, { status: 'not-allowed' }]);
    }
  });

  for (const [name, input, args] of [
    ['another tool of that server', { tool: 'read_project_resume' }],
    ['the list that contacts the vault', { tool: 'read_recent_files', arguments: { vault: 'atelier', list: 'note-dates', limit: 5 } }],
    ['no list at all', { tool: 'read_recent_files', arguments: { vault: 'atelier' } }],
    ['the opening tool', { tool: 'open_memory_panel' }],
    ['no question', {}], ['null', 'null'], ['a text that is not JSON', '{'],
    ['a question too long', { tool: 'read_panel_state', arguments: { pad: 'x'.repeat(1_000_000) } }],
    ['no project', { page: true }, []],
    ['a relative config', { page: true }, ['--panel-project', 'unknown', '--config', 'private-name.json']],
  ]) {
    test(`refuses ${name}, without a word of it`, () => {
      const { status, stdout, stderr } = ask(input, args);
      assert.equal(status, 1);
      assert.equal(stdout, '');
      assert.equal(stderr, "[obsidian-mcp-router] The panel's question was not answered (error).\n");
    });
  }
});

describe('the command that writes the plugin', () => {
  const configPath = path.join(folder('router'), 'config.json');
  const write = (to, project = PROJECT, more = [], config = configPath) => {
    const { status, stdout } = spawnSync(process.execPath, [path.join(REPO, 'scripts', 'hermes-panel.mjs'), '--project', project, '--to', to, ...more], {
      encoding: 'utf8', env: { ...process.env, ...homeEnv, OBSIDIAN_ROUTER_CONFIG: config }, cwd: root, timeout: 60_000,
    });
    return { status, ...JSON.parse(stdout) };
  };

  test('writes the plugin and the one project, and again over its own copy', () => {
    const to = folder('agent/plugins');
    assert.equal(write(to).status, 0);
    const at = path.join(to, 'obsidian-router-panel');
    fs.writeFileSync(path.join(at, 'desktop', 'plugin.js'), 'old');
    const other = PROJECT.replace(/^1/, '9');
    assert.equal(write(to, other).status, 0);
    for (const name of FILES) assert.deepEqual(fs.readFileSync(path.join(at, name)), fs.readFileSync(path.join(PLUGIN, name)), name);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(at, 'panel.json'), 'utf8')), { writtenBy: 'obsidian-mcp-router scripts/hermes-panel.mjs', node: process.execPath, ask: ASK, project: other, config: configPath });
    const there = fs.readdirSync(at, { recursive: true, withFileTypes: true }).filter((one) => one.isFile()).length;
    assert.equal(there, FILES.length + 1);
  });

  test('refuses someone else\'s plugin, a link, and anything unclear, and writes nothing', (t) => {
    const theirs = folder('theirs');
    fs.writeFileSync(path.join(folder('theirs/obsidian-router-panel'), 'panel.json'), '{"node":"theirs"}');
    assert.match(write(theirs).error, /not written by this command/);
    assert.deepEqual(fs.readdirSync(path.join(theirs, 'obsidian-router-panel')), ['panel.json']);
    fs.rmSync(path.join(theirs, 'obsidian-router-panel', 'panel.json'));
    assert.match(write(theirs).error, /not written by this command/);
    const empty = folder('empty');
    assert.match(write(empty, 'unknown').error, /--project must/);
    assert.match(write('empty').error, /--to must/); // there, but from this folder only
    assert.match(write(path.join(root, 'absent')).error, /--to must/);
    assert.match(write(empty, PROJECT, ['--to', empty]).error, /expected/);
    assert.match(write(empty, PROJECT, [], 'config.json').error, /OBSIDIAN_ROUTER_CONFIG/);
    assert.deepEqual(fs.readdirSync(empty), []);
    const linked = folder('linked');
    const ours = folder('ours');
    write(ours);
    try { fs.symlinkSync(path.join(ours, 'obsidian-router-panel'), path.join(linked, 'obsidian-router-panel'), 'junction'); } catch { t.diagnostic('links cannot be made here: that refusal was not tried'); return; }
    assert.match(write(linked).error, /not written by this command/);
    // A folder of this command's, one of whose own parts became a link.
    const parts = folder('parts');
    write(parts);
    fs.rmSync(path.join(parts, 'obsidian-router-panel', 'desktop'), { recursive: true });
    fs.symlinkSync(theirs, path.join(parts, 'obsidian-router-panel', 'desktop'), 'junction');
    assert.match(write(parts).error, /holds a link/);
    assert.deepEqual(fs.readdirSync(theirs), ['obsidian-router-panel']);
  });
});

const python = ['python3', 'python'].find((name) => /^Python 3/.test(spawnSync(name, ['--version'], { encoding: 'utf8' }).stdout ?? ''));

describe('the Python half', { skip: python ? false : 'no Python 3 on this machine' }, () => {
  const stand = folder('stand-ins');
  fs.writeFileSync(path.join(stand, 'fastapi.py'), 'class HTTPException(Exception):\n    def __init__(self, code, detail):\n        self.code, self.detail = code, detail\n\nclass APIRouter:\n    def post(self, path):\n        assert path in ("/ask", "/answer")\n        return lambda f: f\n');
  fs.writeFileSync(path.join(stand, 'hermes_constants.py'), 'import os\ndef get_hermes_home():\n    return os.environ["AGENT_HOME"]\n');
  fs.writeFileSync(path.join(stand, 'drive.py'), 'import importlib.util, json, sys\nspec = importlib.util.spec_from_file_location("api", sys.argv[1])\napi = importlib.util.module_from_spec(spec); spec.loader.exec_module(api)\nif len(sys.argv) > 2: api.LIMIT_SECONDS = float(sys.argv[2])\ntry: print(json.dumps({"answer": api.ask(json.load(sys.stdin))}))\nexcept api.HTTPException as e: print(json.dumps({"code": e.code, "detail": e.detail}))\n');
  const agent = folder('agents/one');
  const at = folder('agents/one/plugins/obsidian-router-panel');
  fs.cpSync(PLUGIN, at, { recursive: true });
  const configPath = path.join(folder('router'), 'config.json');
  const settings = (more) => fs.writeFileSync(path.join(at, 'panel.json'), JSON.stringify({ node: process.execPath, ask: ASK, project: 'unknown', config: configPath, ...more }));
  const ask = (body, { home = agent, limit = [] } = {}) => {
    const { stdout, stderr } = spawnSync(python, [path.join(stand, 'drive.py'), path.join(at, 'dashboard', 'plugin_api.py'), ...limit], {
      input: JSON.stringify(body), encoding: 'utf8', timeout: 60_000,
      env: { ...process.env, ...homeEnv, PYTHONPATH: stand, PYTHONDONTWRITEBYTECODE: '1', PYTHONUTF8: '1', AGENT_HOME: home, FICTIONAL_KEY: 'not-for-the-router', OBSIDIAN_ROUTER_VIEW_AGENT_URL: 'http://127.0.0.1:1' },
    });
    assert.ok(stdout, stderr);
    return JSON.parse(stdout);
  };
  const program = (name, code) => { const file = path.join(root, name); fs.writeFileSync(file, code); return file; };

  test('hands the question over and the answer back', () => {
    settings();
    assert.equal(ask({ page: true }).answer.page, html);
    assert.deepEqual(ask({ tool: 'read_panel_state' }).answer.result.structuredContent.project, { status: 'unknown' });
  });

  test('answers no other agent than the one it was put in', () => {
    settings();
    assert.deepEqual(ask({ page: true }, { home: folder('agents/two') }), { code: 403, detail: 'This panel was not installed for this agent.' });
  });

  test('gives the program none of the other variables', () => {
    settings({ ask: program('env.mjs', 'process.stdin.resume().on("end", () => console.log(JSON.stringify({ names: Object.keys(process.env) })));') });
    const { names } = ask({}).answer;
    assert.ok(names.length > 0);
    // Without it, the server's memory could never be asked from there.
    assert.ok(names.includes('OBSIDIAN_ROUTER_VIEW_AGENT_URL'));
    assert.ok(!names.some((name) => /FICTIONAL|AGENT_HOME|^PATH$|PYTHON/i.test(name)), names.join());
  });

  test('says when it will stop waiting, its own start included', () => {
    settings({ ask: program('until.mjs', 'let s = ""; process.stdin.on("data", (d) => { s += d; }).on("end", () => console.log(s));') });
    const before = Date.now();
    const { until } = ask({ page: true }, { limit: ['8'] }).answer;
    assert.ok(until >= before + 8000 && until <= Date.now() + 8000, String(until - before));
  });

  test('a program that fails, says something else, is absent or is too slow: one same sentence', () => {
    const failed = { code: 502, detail: 'The router did not answer.' };
    settings();
    assert.deepEqual(ask({ tool: 'write_file' }), failed);
    settings({ ask: program('exit.mjs', 'console.log("{}"); process.exitCode = 3;') });
    assert.deepEqual(ask({}), failed);
    settings({ ask: program('words.mjs', 'console.log("private words");') });
    assert.deepEqual(ask({}), failed);
    settings({ ask: program('list.mjs', 'console.log("[]");') });
    assert.deepEqual(ask({}), failed);
    settings({ node: path.join(root, 'absent') });
    assert.deepEqual(ask({}), failed);
    settings({ ask: program('slow.mjs', 'setTimeout(() => console.log("{}"), 30000);') });
    assert.deepEqual(ask({}, { limit: ['1'] }), failed);
    fs.rmSync(path.join(at, 'panel.json'));
    assert.deepEqual(ask({}), failed);
  });
});
