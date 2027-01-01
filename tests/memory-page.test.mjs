/**
 * The memory panel's page (src/memory-page/) and how the panel server hands it
 * over. The page's own script runs here in a small document (linkedom) with a
 * stand-in application; the server runs for real, over stdio. Invented data.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { parseHTML } from 'linkedom';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { ResultSchema } from '@modelcontextprotocol/sdk/types.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

import { PAGE_TYPE, memoryPage } from '../src/memory-page/page.mjs';
import { AGAIN_MS, ANSWER_MS, CHANGE_MS, FILES_FORMAT, PROTOCOL, RECENT_ASKED, SETTINGS_FORMAT, STATE_FORMAT } from '../src/memory-page/client.mjs';
import { CHANGE_FORMAT, CONTROLS_FORMAT } from '../src/helpers/panel-actions.mjs';
import { CONVENTIONS_FORMAT } from '../src/helpers/panel-conventions.mjs';
import { MEMORY_FORMAT } from '../src/helpers/server-memory.mjs';
import { memoryView } from '../src/helpers/memory-view.mjs';
import { HOOK_GUIDES } from '../src/helpers/panel-actions.mjs';
import { PANEL_STATE_FORMAT } from '../src/helpers/panel-projects.mjs';
import { QUESTION_MS } from '../src/panel-server.mjs';
import { RECENT_FORMAT } from '../src/helpers/recent-files.mjs';

const { html, uri } = memoryPage();
const between = (name) => html.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`))[1];
const script = between('script');
const settle = async () => { for (let i = 0; i < 12; i += 1) await new Promise((r) => { setImmediate(r); }); };

const vault = (more = {}) => ({ name: 'comete', role: 'primary', family: false, kind: 'local', writeTier: 'soft', paused: false, exclusive: false, state: 'not-checked', ...more });
const known = (vaults, label = 'Atelier Comète') => ({ status: 'known', label, vaults });
const files = (...paths) => ({ status: 'found', vault: 'comete', list: 'router-writes', total: paths.length, files: paths.map((p) => ({ path: p, at: '2026-12-28T09:00:00.000Z' })) });
const structured = (state) => ({ content: [{ type: 'text', text: JSON.stringify(state) }], structuredContent: state });

/** What the cards and the place they have measure, which this small document cannot say: 90 folded, 200 unfolded, 40 for a name alone. */
const rooms = new WeakMap();
const ELEMENT = Object.getPrototypeOf(Object.getPrototypeOf(parseHTML(html).document.createElement('article')));
Object.defineProperties(ELEMENT, {
  offsetHeight: { configurable: true, get() { return this.querySelector('.help') ? 200 : this.querySelector('p') ? 90 : 40; } },
  clientHeight: { configurable: true, get() { return this.id.startsWith('cards-') ? [rooms.get(this.ownerDocument) ?? 600].map((room) => (typeof room === 'function' ? room(this) : room))[0] : 0; } },
});

/** What a server says that offers no change: it has no such tool. */
const noControls = { raw: { isError: true, content: [{ type: 'text', text: 'No other tool.' }] } };
const FACTS = {
  read_panel_excerpt: ['excerpt', SETTINGS_FORMAT], read_panel_states: ['states', SETTINGS_FORMAT], read_server_memory: ['memory', MEMORY_FORMAT],
  read_panel_state: ['project', STATE_FORMAT], read_recent_files: ['recent', FILES_FORMAT],
  read_panel_controls: ['controls', SETTINGS_FORMAT], read_panel_conventions: ['conventions', SETTINGS_FORMAT], change_panel_setting: ['change', SETTINGS_FORMAT],
};

/** A page in an application. `project`, `recent`, `controls` and `change` answer its calls; a function may answer late, fail, or give a raw result. */
function open({ project = known([vault()]), recent = files('wiki/a.md'), controls = noControls, conventions, change, states, excerpt, sending = {}, linking = {}, memory = { status: 'not-allowed' }, context = { locale: 'fr-FR' }, capabilities = { serverTools: {} }, initialize, hidden = false } = {}) {
  const { window, document } = parseHTML(html);
  const facts = { project, recent, controls, conventions, change, states, excerpt, memory };
  const sent = [];
  const timers = new Map();
  let serial = 0;
  let listener;
  const told = new Map();
  const parent = {
    postMessage(message, target) {
      const m = JSON.parse(JSON.stringify(message));
      sent.push({ ...m, target });
      if (m.id === undefined || !m.method) return;
      const give = async () => {
        if (m.method === 'ui/initialize') return initialize ? initialize() : { protocolVersion: PROTOCOL, hostCapabilities: capabilities, hostContext: context };
        if (m.method === 'ui/open-link') return typeof linking === 'function' ? linking() : linking;
        if (m.method === 'ui/message') return typeof sending === 'function' ? sending() : sending;
        assert.equal(m.method, 'tools/call');
        const [key, format] = FACTS[m.params.name];
        const value = typeof facts[key] === 'function' ? await facts[key](m.params) : facts[key];
        return value.raw ?? structured({ format, [key]: value });
      };
      give().then((result) => ({ result }), (e) => ({ error: { code: -1, message: e.message } }))
        .then((answer) => listener({ source: parent, data: { jsonrpc: '2.0', id: m.id, ...answer } }));
    },
  };
  Object.assign(document, { hidden });
  const win = {
    document, parent, navigator: { language: 'en-US' },
    addEventListener: (name, fn) => { if (name === 'resize' || name === 'blur') { told.set(name, [...(told.get(name) ?? []), fn]); return; } assert.equal(name, 'message'); listener = fn; },
    setTimeout: (fn, ms) => { serial += 1; timers.set(serial, { fn, ms }); return serial; },
    clearTimeout: (id) => { timers.delete(id); },
  };
  runInNewContext(script, { window: win });
  const text = (id) => document.getElementById(id).textContent;
  return {
    window, document, sent, facts, timers, text,
    calls: () => sent.filter((m) => m.method === 'tools/call').map((m) => m.params),
    say: (data, source = parent) => listener({ source, data: { jsonrpc: '2.0', ...data } }),
    fire(ms) {
      const [id, { fn }] = [...timers].find(([, one]) => one.ms === ms);
      timers.delete(id);
      fn();
    },
    tell: (name) => told.get(name).forEach((fn) => fn()),
    click: (node) => node.dispatchEvent(new window.Event('click', { bubbles: true })),
    turn(hidden) { document.hidden = hidden; document.dispatchEvent(new window.Event('visibilitychange')); },
  };
}

describe('the page', () => {
  test('is one document that loads nothing, and says so itself', () => {
    const policy = html.match(/Content-Security-Policy" content="([^"]+)"/)[1];
    const hash = (text) => createHash('sha256').update(text).digest('base64');
    assert.equal(policy, `default-src 'none'; script-src 'sha256-${hash(script)}'; style-src 'sha256-${hash(between('style'))}'; connect-src 'none'; base-uri 'none'; form-action 'none'`);
    assert.equal(html.split('<script').length, 2);
    // The name of the drawing's own kind of element: an address nobody opens.
    const own = html.replaceAll(/(['"])http:\/\/www\.w3\.org\/2000\/svg\1/g, '');
    assert.doesNotMatch(own, /innerHTML|insertAdjacent|localStorage|sessionStorage|\bfetch\(|https?:|\bimport\b[ (]|^export /m);
    assert.match(uri, /^ui:\/\/obsidian-mcp-router\/memory-[0-9a-f]{16}\.html$/);
  });

  test('reads the formats the server writes, and holds every text it can ask for', () => {
    assert.deepEqual([STATE_FORMAT, FILES_FORMAT, SETTINGS_FORMAT, SETTINGS_FORMAT, SETTINGS_FORMAT], [PANEL_STATE_FORMAT, RECENT_FORMAT, CONTROLS_FORMAT, CONVENTIONS_FORMAT, CHANGE_FORMAT]);
    // The page waits longer than the person is given to answer.
    assert.ok(CHANGE_MS > QUESTION_MS + ANSWER_MS);
    const asked = [...script.matchAll(/\bt\((?:project\.reason === 'config-unreadable' \? )?'([\w.]+)'/g)].map((m) => m[1]);
    assert.ok(asked.length > 25, String(asked.length));
    for (const language of ['fr', 'en']) {
      const texts = JSON.parse(fs.readFileSync(new URL(`../locales/${language}.json`, import.meta.url), 'utf8'));
      for (const key of asked) {
        assert.equal(typeof texts[key], 'string', `${language}: ${key}`);
        assert.ok(script.includes(`${JSON.stringify(key)}:${JSON.stringify(texts[key])}`), `${language}: ${key} is not in the page`);
      }
    }
  });

  test('connects, then asks its three readings and nothing else', async () => {
    const p = open();
    assert.equal(p.document.querySelector('h2').textContent, 'Reading…');
    await settle();
    assert.deepEqual(p.sent.map((m) => m.method), ['ui/initialize', 'ui/notifications/initialized', 'tools/call', 'tools/call', 'tools/call']);
    assert.equal(p.sent[0].params.protocolVersion, PROTOCOL);
    assert.deepEqual(p.calls(), [
      { name: 'read_panel_state', arguments: {} },
      { name: 'read_panel_controls', arguments: {} },
      { name: 'read_recent_files', arguments: { vault: 'comete', list: 'router-writes', limit: RECENT_ASKED } },
    ]);
  });

  test('opens the library, names the vaults as text, and leads to their tab without a call', async () => {
    const p = open({ project: known([vault(), vault({ name: '<b>jardin</b>', role: 'secondary' })]) });
    assert.equal(p.document.getElementById('brain-toggle').hidden, true);
    await settle();
    const toggle = p.document.getElementById('brain-toggle');
    const brain = p.document.getElementById('brain');
    assert.deepEqual([toggle.hidden, brain.hidden, toggle.getAttribute('aria-expanded'), toggle.getAttribute('aria-label')], [false, true, 'false', 'Afficher la bibliothèque : un dessin des vaults de ta mémoire']);
    const before = p.calls().length;
    p.click(toggle);
    assert.deepEqual([brain.hidden, toggle.getAttribute('aria-expanded')], [false, 'true']);
    // Drawn twice, for a wide panel and a narrow one: page.css shows one.
    const books = brain.querySelectorAll('svg .book[data-tab="secondary"]');
    assert.deepEqual([...books].map((n) => [n.querySelector('text').textContent, n.getAttribute('data-tip').split('\n')[0]]), [['<b>jardin</b>', '<b>jardin</b>'], ['<b>jardin</b>', '<b>jardin</b>']]);
    assert.equal(brain.querySelector('b'), null);
    assert.match(brain.querySelector('.legend').textContent, /■/);
    // Drawn anew under the keyboard's focus, the same book keeps it.
    const proto = Object.getPrototypeOf(books[0]);
    const kept = Object.getOwnPropertyDescriptor(proto, 'focus');
    const given = [];
    Object.defineProperty(proto, 'focus', { configurable: true, value() { given.push(this); } });
    Object.defineProperty(p.document, 'activeElement', { configurable: true, get: () => books[0] });
    p.click(books[0].querySelector('rect'));
    if (kept) Object.defineProperty(proto, 'focus', kept); else delete proto.focus;
    delete p.document.activeElement;
    assert.ok(given.length === 1 && given[0] !== books[0] && given[0].closest('svg.wide') && given[0].querySelector('text').textContent === '<b>jardin</b>');
    assert.equal(p.document.querySelector('nav [aria-current]').id, 'tab-secondary');
    assert.equal(brain.hidden, false);
    p.click(toggle);
    assert.equal(brain.hidden, true);
    assert.equal(p.calls().length, before);
  });

  test('draws the primary in the application\'s language, never as open', async () => {
    const p = open();
    await settle();
    assert.equal(p.document.documentElement.lang, 'fr');
    assert.deepEqual([p.text('project-title'), p.text('project-name'), p.text('title')], ['Workspace :', 'Atelier Comète', 'Gestion de la mémoire']);
    assert.equal(p.document.querySelector('.tile h2').textContent, 'comete');
    assert.equal(p.document.querySelector('.dot').className, 'dot unknown');
    // The icon of the right in force, alone; the words are for a screen reader and a pointer.
    assert.equal(p.document.querySelector('.rights').textContent, 'Droit dans le vault principal pour ce workspace :✋');
    assert.equal(p.document.querySelector('.tier').getAttribute('aria-label'), 'Écriture sur accord');
    assert.deepEqual([...p.document.querySelectorAll('.path')].map((n) => n.textContent), ['wiki/a.md']);
    assert.match(p.text('screen'), /État non vérifié/);
    assert.match(p.text('screen'), /Pas encore disponible ici/);
    assert.doesNotMatch(p.text('screen'), /\/vaults/);
    assert.equal(p.text('said'), 'comete : État non vérifié.');
    const english = open({ context: { locale: 'de-DE' } });
    await settle();
    assert.equal(english.text('title'), 'Memory');
  });

  test('a name is text, whatever it holds', async () => {
    const name = '<img src=x onerror=alert(1)>';
    const p = open({ project: known([vault({ name })], name), recent: { ...files(name), vault: name } });
    await settle();
    assert.equal(p.document.querySelectorAll('img').length, 0);
    assert.equal(p.text('project-name'), name);
    assert.equal(p.document.querySelector('.path').textContent, name);
  });

  test('stays neutral, and asks for no file, without a project or a primary', async () => {
    for (const [project, said] of [
      [{ status: 'unknown' }, 'Aucun projet à montrer'],
      [{ status: 'refused', reason: 'not-authorized' }, 'Aucun projet à montrer'],
      [known([vault({ role: 'secondary' })]), null],
    ]) {
      const p = open({ project });
      await settle();
      assert.equal(p.calls().filter((c) => c.name === 'read_recent_files').length, 0, project.status);
      assert.equal(p.document.querySelectorAll('.tile').length, 0);
      assert.doesNotMatch(p.text('screen'), /comete/);
      if (said) assert.equal(p.document.querySelector('h2').textContent, said);
    }
  });

  test('says at once that this view gives no access, instead of waiting', async () => {
    const p = open({ capabilities: {} });
    await settle();
    assert.deepEqual(p.calls(), []);
    assert.match(p.text('screen'), /ne laisse pas le panneau lire le projet.*vue Codex/);
    assert.equal(p.document.querySelectorAll('#screen button').length, 0);
  });

  test('an application that never answers is said to be silent, and Retry asks again', async () => {
    let isMute = true;
    const p = open({ project: () => (isMute ? new Promise(() => {}) : known([vault()])) });
    await settle();
    p.fire(ANSWER_MS);
    await settle();
    assert.match(p.text('screen'), /Le routeur ne répond pas.*pas de réponse dans le délai prévu/);
    isMute = false;
    const [retry] = p.document.querySelectorAll('#screen button');
    p.click(retry);
    assert.equal(p.document.querySelector('h2').textContent, 'Lecture en cours…');
    await settle();
    assert.equal(p.document.querySelector('.tile h2').textContent, 'comete');
    assert.equal(p.sent.filter((m) => m.method === 'ui/initialize').length, 1);
  });

  test('a refusal, an error and an unknown form are never shown as a project', async () => {
    for (const [project, said] of [
      [{ raw: { isError: true, content: [{ type: 'text', text: 'Refusé ici.' }] } }, /Le projet n’a pas pu être lu.*Refusé ici\./],
      [() => { throw new Error('coupé'); }, /Le projet n’a pas pu être lu.*coupé/],
      [{ raw: structured({ format: STATE_FORMAT + 1, project: known([vault()]) }) }, /forme que ce panneau ne connaît pas/],
      [{ raw: { content: [{ type: 'text', text: 'pas du JSON' }] } }, /forme que ce panneau ne connaît pas/],
      ...[
        { status: 'known', label: 'x' }, { status: 'known', vaults: [] }, { ...known([vault()]), status: 'blocked' }, known([null]), known([vault({ name: 7 })]),
        // Only a measure could say these, and this server makes none.
        known([vault({ state: 'open' })]), known([vault({ state: 'closed' })]),
        known([vault({ exclusive: 'false' })]), known([vault({ writeTier: 'all' })]), known([vault({ role: 'owner' })]), known([vault({ paused: undefined })]),
        known([vault(), vault({ name: 'autre' })]),
      ].map((form) => [form, /forme que ce panneau ne connaît pas/]),
    ]) {
      const p = open({ project });
      await settle();
      assert.match(p.text('screen'), said);
      assert.equal(p.document.querySelectorAll('.tile').length, 0);
    }
  });

  test('reads the text when the application hands over nothing else', async () => {
    const p = open({ project: { raw: { content: structured({ format: STATE_FORMAT, project: known([vault()]) }).content } } });
    await settle();
    assert.equal(p.document.querySelector('.tile h2').textContent, 'comete');
  });

  test('files that cannot be shown leave the tile, and another vault\'s are never shown', async () => {
    for (const recent of [{ ...files('secret.md'), vault: 'autre' }, () => { throw new Error('non'); }, { raw: structured({ format: 9, recent: files('secret.md') }) }, { ...files('secret.md'), status: 'short' }, { ...files(), files: null },
      { ...files('secret.md'), list: 'note-dates' }, { ...files('secret.md'), files: [{ path: 'secret.md', at: null }] },
      { ...files('secret.md'), files: [{ path: 'secret.md', at: '2026-02-30T00:00:00.000Z' }] }]) {
      const p = open({ recent });
      await settle();
      assert.equal(p.document.querySelector('.tile h2').textContent, 'comete');
      assert.equal(p.document.querySelectorAll('.files').length, 0);
      assert.doesNotMatch(p.text('screen'), /secret/);
      // Not read is not "none": it can be asked again.
      assert.equal(p.document.querySelectorAll('.tile button').length, 1);
    }
  });

  test('what the server does not say is not drawn either', async () => {
    const plain = open();
    const more = open({ project: { ...known([vault()]), lockedTo: 42, isImported: 'false', inheritedFrom: 'ailleurs' } });
    const none = open({ project: { status: 'unknown', label: 'Ancien projet' } });
    await settle();
    assert.equal(more.text('screen'), plain.text('screen'));
    assert.equal(none.text('project-name'), 'projet inconnu');
  });

  test('the family vault, activated without being bound, does not hide the primary', async () => {
    const p = open({ project: known([vault(), vault({ name: 'famille', role: null, family: true })]) });
    await settle();
    assert.equal(p.document.querySelector('.tile h2').textContent, 'comete');
    assert.equal(p.document.querySelectorAll('.path').length, 1);
  });

  test('an answer after an unusable one is drawn', async () => {
    const p = open({ project: known([null]) });
    await settle();
    p.facts.project = known([vault()]);
    p.fire(AGAIN_MS);
    await settle();
    assert.equal(p.document.querySelector('.tile h2').textContent, 'comete');
  });

  test('files that do not come can be asked again, the tile staying', async () => {
    const p = open({ recent: () => new Promise(() => {}) });
    await settle();
    p.fire(ANSWER_MS);
    await settle();
    p.facts.recent = files('wiki/a.md');
    const [retry] = p.document.querySelectorAll('.tile button');
    p.click(retry);
    assert.equal(p.document.querySelector('.tile h2').textContent, 'comete');
    await settle();
    assert.equal(p.document.querySelectorAll('.path').length, 1);
    assert.equal(p.document.querySelectorAll('.tile button').length, 0);
  });

  test('hidden before or during a reading, it asks nothing more until it is seen', async () => {
    const p = open({ hidden: true });
    await settle();
    assert.equal(p.sent.length, 0);
    let give;
    p.facts.project = () => new Promise((r) => { give = r; });
    p.turn(false);
    await settle();
    assert.equal(p.calls().length, 1);
    p.turn(true);
    give(known([vault()]));
    await settle();
    assert.equal(p.calls().length, 1);
    assert.equal(p.timers.size, 0);
    p.facts.project = known([vault()]);
    p.turn(false);
    await settle();
    assert.equal(p.calls().length, 4);
    let greet;
    const q = open({ initialize: () => new Promise((r) => { greet = r; }) });
    q.turn(true);
    greet({ protocolVersion: PROTOCOL, hostCapabilities: { serverTools: {} } });
    await settle();
    assert.deepEqual(q.calls(), []);
  });

  test('an answer asked before it was hidden is not shown when it comes after the return', async () => {
    const late = [];
    const p = open({ recent: () => new Promise((r) => { late.push(r); }) });
    await settle();
    p.turn(true);
    assert.equal(p.document.querySelectorAll('.tile').length, 0);
    p.facts.project = { status: 'refused', reason: 'not-authorized' };
    p.turn(false);
    late[0](files('wiki/old.md'));
    await settle();
    assert.equal(p.calls().length, 4);
    assert.equal(p.document.querySelector('h2').textContent, 'Aucun projet à montrer');
    assert.doesNotMatch(p.text('screen'), /old|comete/);
    assert.equal([...p.timers.values()].filter((one) => one.ms === AGAIN_MS).length, 1);
  });

  test('greets once, even when hidden and shown meanwhile, and again only after a greeting that failed', async () => {
    let greet;
    const p = open({ initialize: () => new Promise((r) => { greet = r; }) });
    p.turn(true);
    p.turn(false);
    greet({ protocolVersion: PROTOCOL, hostCapabilities: { serverTools: {} } });
    await settle();
    assert.equal(p.sent.filter((m) => m.method === 'ui/initialize').length, 1);
    assert.equal(p.calls().length, 3);
    let said = { hostCapabilities: [] };
    const q = open({ initialize: () => said });
    await settle();
    said = {};
    q.click(q.document.querySelector('#screen button'));
    await settle();
    assert.deepEqual(q.sent.map((m) => m.method), ['ui/initialize', 'ui/initialize']);
    // The application's fault, not the router's.
    assert.doesNotMatch(q.text('screen'), /router/);
    assert.match(q.text('screen'), /could not be read/);
    said = { protocolVersion: PROTOCOL, hostCapabilities: { serverTools: {} } };
    q.click(q.document.querySelector('#screen button'));
    await settle();
    assert.equal(q.document.querySelector('.tile h2').textContent, 'comete');
  });

  test('the files leave as soon as anything of the project changed', async () => {
    const p = open();
    await settle();
    p.facts.recent = () => new Promise(() => {});
    p.facts.project = known([vault({ kind: 'remote' })]);
    p.fire(AGAIN_MS);
    await settle();
    assert.equal(p.document.querySelector('.tile h2').textContent, 'comete');
    assert.equal(p.document.querySelectorAll('.path').length, 0);
  });

  test('reads again while in view: the same vault keeps its files, another one starts empty', async () => {
    const p = open();
    await settle();
    let give;
    p.facts.recent = () => new Promise((r) => { give = r; });
    p.fire(AGAIN_MS);
    await settle();
    assert.equal(p.document.querySelectorAll('.path').length, 1);
    give(files('wiki/b.md', 'wiki/a.md'));
    await settle();
    assert.equal(p.document.querySelectorAll('.path').length, 2);
    p.facts.project = known([vault({ name: 'boreal' })]);
    p.fire(AGAIN_MS);
    await settle();
    assert.equal(p.document.querySelector('.tile h2').textContent, 'boreal');
    assert.equal(p.document.querySelectorAll('.path').length, 0);
  });

  test('the same facts leave the drawing alone', async () => {
    const p = open();
    await settle();
    const tile = p.document.querySelector('.tile');
    p.fire(AGAIN_MS);
    await settle();
    assert.equal(p.calls().length, 6);
    assert.equal(p.document.querySelector('.tile'), tile);
  });

  test('a tab out of view asks nothing; back in view, it reads', async () => {
    const p = open();
    await settle();
    p.turn(true);
    await settle();
    assert.equal(p.calls().length, 3);
    assert.equal(p.timers.size, 0);
    p.turn(false);
    await settle();
    assert.equal(p.calls().length, 6);
  });

  test('the tabs: one at a time, the last one asked for in sight', async () => {
    const p = open();
    await settle();
    const tabs = [...p.document.querySelectorAll('#tabs button')];
    assert.equal(tabs.length, 3);
    assert.deepEqual(tabs.map((one) => one.getAttribute('data-tip')), ['Le vault que l’assistant utilise quand tu n’en nommes aucun.', null, null]);
    // No word at the end of the foot that would say the tab again; here no button stands there either.
    assert.equal(p.document.querySelector('.tile .foot .end').textContent, '');
    p.click(tabs[1]);
    assert.equal(tabs[1].getAttribute('aria-current'), 'true');
    assert.equal(tabs[0].getAttribute('aria-current'), null);
    assert.equal(p.document.querySelectorAll('.tile').length, 0);
    p.click(tabs[0]);
    assert.equal(p.document.querySelectorAll('.tile').length, 1);
  });

  const may = (project, more = {}) => ({
    status: 'allowed', links: true, enrichment: 'ClaudeAsk', reading: 'lecture-1', project, search: 'ask', fixed: [], primaryBeside: 'soft', openable: [], candidates: null,
    counts: { primary: 30, secondary: 3, family: 30 }, hidesFamily: false, hooks: { guides: HOOK_GUIDES, always: ['hot-cache-load'], chosen: [{ name: 'wiki-autocommit', isOn: false, isEverywhere: false }] }, ...more,
  });
  const garden = vault({ name: 'jardin', role: 'secondary' });
  const both = known([vault(), garden]);
  const button = (p, label) => [...p.document.querySelectorAll('#screen button')].find((one) => one.textContent.includes(label));

  test('two books that may not be named are told apart by the keyboard, and by nothing else', async () => {
    const at = new Date().toISOString();
    const p = open({ project: both, controls: may(both, { links: false, library: { since: at, books: [{ name: 'comete', usedAt: at, readAt: at, notes: 1, description: null, tier: null }, { name: null, usedAt: at }, { name: null, usedAt: at }] } }) });
    await settle();
    p.click(p.document.getElementById('brain-toggle'));
    const books = [...p.document.querySelectorAll('#brain svg.wide .book')];
    const tips = books.map((one) => one.getAttribute('data-tip'));
    assert.ok(new Set(tips).size < tips.length, 'two of them say the same');
    assert.equal(new Set(books.map((one) => one.id)).size, books.length);
  });

  test('a pile too high is enlarged by its last line, which the keyboard finds again after another drawing', async () => {
    const at = new Date().toISOString();
    const library = { since: at, books: Array.from({ length: 6 }, (_, i) => ({ name: `v${i}`, usedAt: at, readAt: at, notes: 1, description: null, tier: 'soft' })) };
    const project = known([vault(), vault({ name: 'jardin', role: 'secondary' })]);
    const p = open({ project, controls: may(project, { links: true, library }) });
    await settle();
    p.click(p.document.getElementById('brain-toggle'));
    const more = p.document.querySelector('#brain svg.wide .more');
    assert.deepEqual([more.id, more.getAttribute('tabindex'), more.getAttribute('aria-label')], ['book-wide-more-m1', '0', '+ 3 autres, v3, v4, v5']);
    assert.deepEqual([...p.document.querySelectorAll('#brain .zoom .book')].map((n) => n.querySelector('text').textContent), library.books.map((b) => b.name));
    assert.equal(p.document.querySelector('#brain svg.narrow .more'), null);
    // Drawn anew, what is in the enlarged pile is hidden and refuses the focus until the pile's line has it.
    const proto = Object.getPrototypeOf(more);
    const kept = Object.getOwnPropertyDescriptor(proto, 'focus');
    try {
      for (const [what, tab] of [['.zoom .book:nth-of-type(2)', 'secondary'], ['.zoom', 'main']]) {
        const held = p.document.querySelector(`#brain svg.wide ${what}`);
        const given = [];
        Object.defineProperty(proto, 'focus', { configurable: true, value() { given.push(this); } });
        Object.defineProperty(p.document, 'activeElement', { configurable: true, get: () => held });
        p.click(p.document.querySelector(`#brain svg.wide .book[data-tab="${tab}"]`));
        assert.ok(held.id && !held.isConnected, what);
        assert.deepEqual(given.map((one) => one.id), ['book-wide-more-m1', held.id], what);
        assert.ok(given.every((one) => one.isConnected), what);
      }
    } finally {
      if (kept) Object.defineProperty(proto, 'focus', kept); else delete proto.focus;
      delete p.document.activeElement;
    }
  });

  for (const isByKey of [false, true]) test(`a description being written outlives a drawing asked for by something else, and is saved by ${isByKey ? 'Enter' : 'its button'}`, async () => {
    const project = known([vault()]);
    const say = (description, more) => may(project, { canDescribe: true, library: { since: null, books: [{ name: 'comete', usedAt: null, readAt: null, notes: 1, description, tier: null }] }, ...more });
    const p = open({ project, controls: say('Ancien texte') });
    await settle();
    p.click(p.document.getElementById('describe'));
    const input = () => p.document.getElementById('description');
    assert.deepEqual([input().value, input().tagName, input().rows], ['Ancien texte', 'TEXTAREA', 4]);
    // Pasted: what fits once its spaces are put right is kept whole, and the rest is cut at once.
    for (const [pasted, kept] of [[`Projet  ${'x'.repeat(188)} 2026`, `Projet ${'x'.repeat(188)} 2026`], ['x'.repeat(250), 'x'.repeat(200)], ['Un  mot', 'Un  mot']]) {
      input().value = pasted;
      input().dispatchEvent(new p.window.Event('input', { bubbles: true }));
      assert.equal(input().value, kept);
    }
    const again = async (next) => { const old = input(); p.facts.controls = next; p.fire(AGAIN_MS); await settle(); assert.notEqual(input(), old, 'drawn anew'); };
    input().value = 'Un texte en cours';
    await again(say('Ancien texte', { fixed: ['comete'], library: { since: null, books: [{ name: 'comete', usedAt: null, readAt: null, notes: 900, description: 'Ancien texte', tier: null }, { name: 'jardin', usedAt: null, readAt: null, notes: 9, description: null, tier: null }] } }));
    assert.equal(input().value, 'Un texte en cours');
    await again(say('Écrit ailleurs'));
    assert.equal(input().value, 'Écrit ailleurs');
    // Saved as it may be kept: what is hidden or too long is not a reason to do nothing.
    input().value = ` ${'x'.repeat(199)} suite\u200e`;
    // Shift or not, Enter adds no line; while a character is being composed it is not for the field.
    const enter = (more) => {
      const e = Object.assign(new p.window.Event('keydown', { bubbles: true, cancelable: true }), { key: 'Enter' });
      if (more) Object.defineProperty(e, 'isComposing', { value: true });
      input().dispatchEvent(e);
      return e.defaultPrevented;
    };
    assert.equal(enter(true), false);
    await settle();
    assert.equal(p.calls().some((one) => one.name === 'change_panel_setting'), false);
    if (isByKey) assert.equal(enter(), true);
    else p.click(p.document.getElementById('description-save'));
    await settle();
    const asked = p.calls().filter((one) => one.name === 'change_panel_setting').map((one) => one.arguments);
    assert.equal(asked.length, 1);
    assert.deepEqual([asked[0].action, asked[0].value], ['describe', 'x'.repeat(199)], JSON.stringify(asked));
  });

  describe('a description asked of the AI', () => {
    const project = known([vault()]);
    const controls = may(project, { canDescribe: true, suggestable: ['comete'], library: { since: null, books: [{ name: 'comete', usedAt: null, readAt: null, notes: 9, description: 'Ancien texte', tier: null }] } });
    const FIELD = { serverTools: {}, experimental: { 'obsidian-router/propose': {} } };
    const found = { status: 'found', vault: 'comete', instructions: 'Écris une phrase.', input: 'Pages' };
    const at = async (more) => {
      const p = open({ project, controls, capabilities: FIELD, ...more });
      await settle();
      p.click(p.document.getElementById('describe'));
      const get = (id) => p.document.getElementById(id);
      return { ...p, get, async press() { p.click(get('suggest')); await settle(); }, asked: () => p.calls().filter((one) => one.name === 'read_panel_excerpt').map((one) => one.arguments), saved: () => p.calls().some((one) => one.name === 'change_panel_setting') };
    };

    test('comes in the field, to be corrected: nothing is saved without its own press', async () => {
      const p = await at({ excerpt: { status: 'said', vault: 'comete', text: '« Tout sur la comète. »\nVoilà.' } });
      assert.deepEqual(p.asked(), [], 'nothing before the press');
      await p.press();
      assert.deepEqual(p.asked(), [{ vault: 'comete', language: 'fr' }]);
      assert.equal(p.get('description').value, 'Tout sur la comète.');
      assert.match(p.text('screen'), /Voici une proposition/);
      assert.equal(p.saved(), false);
      p.click(p.get('description-save'));
      await settle();
      assert.equal(p.calls().find((one) => one.name === 'change_panel_setting').arguments.value, 'Tout sur la comète.');
    });

    test('where only the discussion reaches the AI, it is asked there, once, and the field is left as it is', async () => {
      const p = await at({ excerpt: found, capabilities: { serverTools: {}, message: {} } });
      p.get('description').value = 'En cours';
      await p.press();
      const messages = p.sent.filter((m) => m.method === 'ui/message').map((m) => m.params);
      assert.deepEqual(messages, [{ role: 'user', content: [{ type: 'text', text: 'Écris une phrase.\n\nPages' }] }]);
      assert.equal(p.get('description').value, 'En cours');
      assert.match(p.text('screen'), /partie dans la session/);
      const refused = await at({ excerpt: found, capabilities: { serverTools: {}, message: {} }, sending: { isError: true } });
      await refused.press();
      assert.match(refused.text('screen'), /n’a pas pu proposer/);
    });

    test('a page left while the request is on its way says nothing of it afterwards', async () => {
      let sent;
      const p = await at({ excerpt: found, capabilities: { serverTools: {}, message: {} }, sending: () => new Promise((r) => { sent = r; }) });
      await p.press();
      p.turn(true);
      p.turn(false);
      await settle();
      p.click(p.get('describe'));
      sent({});
      await settle();
      assert.ok(p.get('description'));
      assert.doesNotMatch(p.text('screen'), /partie dans la session/);
    });

    test('an application that can do neither shows no button', async () => {
      const p = await at({ capabilities: { serverTools: {} } });
      assert.ok(p.get('description') && !p.get('suggest'));
    });

    test('no proposal, or one about another vault: said, and what was typed stays', async () => {
      for (const [excerpt, words] of [[{ status: 'empty' }, /pas encore de page/], [{ status: 'silent' }, /ne répond pas/], [{ status: 'not-allowed' }, /plus autorisée/],
        [{ status: 'said', vault: 'jardin', text: 'Un jardin.' }, /n’a pas pu proposer/], [{ status: 'said', vault: 'comete', text: '""' }, /n’a pas pu proposer/], [found, /n’a pas pu proposer/], [() => { throw new Error('x'); }, /n’a pas pu proposer/]]) {
        const p = await at({ excerpt });
        p.get('description').value = 'En cours';
        await p.press();
        assert.match(p.text('screen'), words);
        assert.equal(p.get('description').value, 'En cours');
        assert.equal(p.sent.some((m) => m.method === 'ui/message'), false);
      }
    });

    test('while it is written nothing else can be pressed, and a page left since is not written in', async () => {
      let give;
      const p = await at({ excerpt: () => new Promise((r) => { give = r; }) });
      await p.press();
      assert.match(p.text('screen'), /écrit une proposition/);
      assert.ok(p.get('suggest').disabled && p.get('description-save').disabled);
      p.turn(true);
      p.turn(false);
      await settle();
      p.click(p.get('describe'));
      give({ status: 'said', vault: 'comete', text: 'Trop tard.' });
      await settle();
      assert.equal(p.get('description').value, 'Ancien texte');
      assert.doesNotMatch(p.text('screen'), /proposition\./);
    });
  });

  /** Unfold the rights, tick one, confirm. */
  const give = (p, tier) => {
    if (!p.document.getElementById(`tier-${tier}`)) p.click(p.document.getElementById('rights-toggle'));
    p.click(p.document.getElementById(`tier-${tier}`));
    p.click(p.document.getElementById('rights-confirm'));
  };

  test('an icon explains itself: one bubble, for the pointer and for the keyboard, never cut by the edge', async () => {
    const p = open({ project: both, controls: may(both), conventions: { status: 'found', vault: 'comete', guides: 'https://example.invalid/guides/', items: [{ id: 'source-type', isOn: false }] }, capabilities: { serverTools: {}, openLinks: {} } });
    await settle();
    const get = (id) => p.document.getElementById(id);
    const bubble = get('tip');
    const fire = (type, target, more = {}) => target.dispatchEvent(Object.assign(new p.window.Event(type, { bubbles: true }), more));
    const box = (left, top, width, height) => () => ({ left, top, width, height, right: left + width, bottom: top + height });
    Object.defineProperty(p.document.documentElement, 'clientWidth', { value: 400, writable: true });
    Object.defineProperty(p.document.documentElement, 'clientHeight', { value: 300, writable: true });
    bubble.getBoundingClientRect = box(0, 0, 200, 40);
    assert.equal(bubble.hidden, true);
    // What a drawing cannot be asked here: over everything, out of the way of clicks, and not read twice.
    assert.match(html, /#tip \{ position: fixed;[^}]*pointer-events: none;/);
    assert.equal(bubble.getAttribute('aria-hidden'), 'true');

    // The words are those of the common description, on every icon; the application's own bubble would be a second one.
    const texts = JSON.parse(fs.readFileSync(new URL('../locales/fr.json', import.meta.url), 'utf8'));
    const t = (key, values = {}) => Object.entries(values).reduce((text, [name, value]) => text.replaceAll(`{${name}}`, String(value)), texts[key]);
    const { screen, workspace, brain } = memoryView({ project: both, controls: may(both), recent: files('wiki/a.md', 'wiki/b.md') }, { t, now: Date.now() });
    const told = (node) => node.getAttribute('data-tip');
    assert.deepEqual([told(get('workspace-open')), told(get('brain-toggle')), told(p.document.querySelector('.dot')), told(get('rights-toggle')), told(get('door-conventions'))],
      [workspace.tip, brain.label, screen.stateTip, screen.rights.tip, screen.doors[1].tip]);
    assert.equal(told(get('door-primary')), null);

    // At the right edge it stays inside; above when there is room, under otherwise.
    const place = () => [bubble.style.getPropertyValue('left'), bubble.style.getPropertyValue('top')];
    const rights = get('rights-toggle');
    rights.getBoundingClientRect = box(370, 100, 20, 20);
    fire('pointerover', rights);
    assert.deepEqual([bubble.hidden, bubble.textContent, ...place()], [false, screen.rights.tip, '192px', '54px']);
    assert.equal(bubble.style.getPropertyValue('max-width'), '300px');
    p.document.documentElement.clientWidth = 283;
    fire('pointerover', rights);
    assert.equal(bubble.style.getPropertyValue('max-width'), '267px', 'the scrollbar takes its part');
    p.document.documentElement.clientWidth = 400;
    get('brain-toggle').getBoundingClientRect = box(10, 20, 20, 20);
    fire('pointerover', get('brain-toggle'));
    assert.deepEqual([bubble.textContent, ...place()], [brain.label, '8px', '46px']);
    p.document.documentElement.clientHeight = 60;
    fire('pointerover', get('brain-toggle'));
    assert.deepEqual(place(), ['8px', '16px'], 'no room under either: it stays inside');
    fire('pointerover', p.document.querySelector('.path'));
    assert.equal(bubble.hidden, true, 'gone with the pointer');
    // Its name says which right it is; the rest is said once.
    assert.equal(rights.getAttribute('aria-description'), screen.rights.what);
    fire('pointerover', rights);
    p.say({ method: 'ui/notifications/host-context-changed', params: { styles: { variables: { '--font-sans': 'serif' } } } });
    assert.equal(bubble.hidden, true, 'other letters move its icon');
    fire('pointerover', rights, { pointerType: 'touch' });
    assert.equal(bubble.hidden, true, 'a finger has no hover');

    // The keyboard, not a press of the mouse that leaves the focus there.
    for (const isKeyboard of [false, true]) {
      rights.matches = (what) => what === ':focus-visible' && isKeyboard;
      fire('focusin', rights);
      assert.equal(bubble.hidden, !isKeyboard);
    }
    fire('keydown', rights, { key: 'Escape' });
    assert.equal(bubble.hidden, true);
    fire('pointerover', rights);
    p.tell('resize');
    assert.equal(bubble.hidden, true, 'its icon is no longer where the bubble was put');
    for (const [why, leave] of Object.entries({ blur: () => p.tell('blur'), cancelled: () => fire('pointercancel', rights), left: () => fire('pointerout', rights), 'out of view': () => p.turn(false) })) {
      fire('pointerover', rights);
      assert.equal(bubble.hidden, false);
      leave();
      assert.equal(bubble.hidden, true, why);
    }
    await settle();
    fire('pointerover', rights);
    p.click(rights);
    assert.equal(bubble.hidden, true, 'its icon is drawn anew');

    // Drawn again under the keyboard's focus, a part keeps the focus and says nothing more.
    const page = p.document.getElementById('screen');
    const proto = Object.getPrototypeOf(Object.getPrototypeOf(get('rights-toggle')));
    const held = { focus: Object.getOwnPropertyDescriptor(proto, 'focus'), matches: Object.getOwnPropertyDescriptor(proto, 'matches') };
    const given = [];
    Object.defineProperty(proto, 'focus', { configurable: true, value() { given.push(this); this.matches = () => true; fire('focusin', this); } });
    Object.defineProperty(p.document, 'activeElement', { configurable: true, get: () => get('rights-toggle') ?? page });
    p.click(get('rights-toggle'));
    assert.equal(given.length, 1);
    assert.ok(given[0] === get('rights-toggle'), 'the new button, not the screen around it');
    assert.equal(bubble.hidden, true);
    if (held.focus) Object.defineProperty(proto, 'focus', held.focus); else delete proto.focus;
    delete p.document.activeElement;

    p.click(get('door-conventions'));
    await settle();
    // Words of their own: no bubble repeats them.
    assert.deepEqual([told(get('back')), told(get('fold-source-type'))], [null, null]);
    assert.equal(p.document.querySelectorAll('[title]').length, 0);

    // Out of view while a change is on its way: nothing is drawn, and the bubble goes all the same.
    p.click(get('back'));
    if (!get('rights-confirm')) p.click(get('rights-toggle'));
    p.click([...p.document.querySelectorAll('.choices button[aria-pressed]')].find((one) => /Lecture seule/.test(one.textContent)));
    p.click(get('rights-confirm'));
    fire('pointerover', get('workspace-open'));
    const before = get('screen').firstChild;
    p.turn(true);
    assert.deepEqual([get('screen').firstChild === before, bubble.hidden], [true, true]);
    p.turn(false);
    await settle();
  });

  test('the rights: unfolded, one ticked, and nothing sent before the button', async () => {
    const p = open({ project: both, controls: may(both) });
    await settle();
    const count = p.calls().length;
    const lines = () => [...p.document.querySelectorAll('.choices button[aria-pressed]')].map((one) => one.textContent);
    assert.deepEqual(lines(), []);
    const toggle = () => p.document.getElementById('rights-toggle');
    assert.deepEqual([toggle().textContent.trim(), toggle().getAttribute('aria-expanded'), toggle().querySelectorAll('.pencil[aria-hidden] svg path').length], ['✋', 'false', 1]);
    p.click(toggle());
    assert.deepEqual(lines(), ['☐ 🔒 Lecture seule', '☑ ✋ Écriture sur accord', '☐ ✏️ Écriture automatique']);
    assert.equal(p.document.querySelectorAll('.choices p').length, 3);
    assert.equal(p.document.getElementById('rights-confirm'), null, 'nothing to confirm yet');
    p.click(p.document.getElementById('tier-locked'));
    assert.deepEqual(lines().map((one) => one[0]), ['☑', '☐', '☐']);
    assert.equal(p.document.getElementById('rights-confirm').textContent, 'Confirmer le changement');
    assert.deepEqual([toggle().textContent.trim(), toggle().getAttribute('aria-expanded')], ['✋', 'true'], 'the one in force, until it is changed');
    assert.equal(p.document.querySelectorAll('.path').length, 1, 'the last files stay under it');
    p.click(toggle());
    assert.deepEqual([lines(), p.calls().length], [[], count]);
  });

  const rules = (...on) => ({ status: 'found', vault: 'comete', guides: 'https://example.invalid/guides/', items: ['source-type', 'languages', 'log-discipline'].map((id) => ({ id, isOn: on.includes(id) })) });
  const cards = (p) => [...p.document.querySelectorAll('#screen .card')];
  /** What a card says of its state, and of what its switch would do; a screen reader is told that state, and the function. */
  const stateOf = (p, id) => {
    const turning = p.document.getElementById(`turn-${id}`);
    if (turning) assert.deepEqual(['role', 'aria-label'].map((name) => turning.getAttribute(name)), ['switch', p.document.getElementById(`card-${id}`).textContent]);
    return `${p.document.getElementById(`card-${id}`).parentNode.querySelector('.now').textContent} ${turning ? { true: 'Désactiver', false: 'Activer' }[turning.getAttribute('aria-checked')] : '-'}`;
  };
  const turn = (p, id) => p.click(p.document.getElementById(`turn-${id}`));
  const isShut = (p) => cards(p).every((one) => [...one.querySelectorAll('[id^=turn-]')].every((turning) => turning.disabled));
  /** Its page of the guide, under the help its card unfolds. */
  const guide = (p, id) => {
    if (!p.document.getElementById(`guide-${id}`)) p.click(p.document.getElementById(`fold-${id}`));
    p.click(p.document.getElementById(`guide-${id}`));
  };

  test('the conventions: read when they are opened, one card each, and closed by the bar at the foot', async () => {
    const p = open({ project: both, controls: may(both), conventions: rules('log-discipline'), capabilities: { serverTools: {}, openLinks: {} } });
    await settle();
    assert.ok(!p.calls().some((c) => c.name === 'read_panel_conventions'), 'this reading contacts the vault');
    p.click(p.document.getElementById('door-conventions'));
    assert.ok(p.text('screen').includes(JSON.parse(fs.readFileSync(new URL('../locales/fr.json', import.meta.url), 'utf8'))['config.conventions.reading']));
    await settle();
    assert.match(p.text('screen'), /2 sur 4 activées, lues le \d\d\/\d\d/);
    assert.equal(cards(p).length, 4);
    for (const one of cards(p)) assert.ok(one.querySelector('p').textContent.length > 10);
    // Turning the languages on asks which ones, which this page cannot.
    assert.deepEqual(['page-summary', 'log-discipline', 'source-type', 'languages'].map((id) => stateOf(p, id)), ['Toujours activé -', 'Activé Désactiver', 'Désactivé Activer', 'Désactivé -']);
    // A switch shows the state, its knob at the right when on; fainter where it cannot be changed from here; a lock on what is always on.
    const drawn = (id) => { const svg = p.document.getElementById(`card-${id}`).parentNode.querySelector('.state svg'); return [svg.querySelector('circle')?.getAttribute('cx') ?? 'lock', Boolean(svg.querySelector('[opacity]'))]; };
    assert.deepEqual(['page-summary', 'log-discipline', 'source-type', 'languages'].map(drawn), [['lock', false], ['24', false], ['10', false], ['10', true]]);
    assert.equal(Boolean(p.document.getElementById('card-page-summary').parentNode.querySelector('.switch')), false, 'a lock has no switch beside it');
    // The same room whether it can be pressed or not.
    assert.ok(p.document.getElementById('card-languages').parentNode.querySelector('.state span.switch svg'));
    // The same word on several buttons: each says to a screen reader what it is about.
    assert.deepEqual(['turn-source-type', 'fold-source-type'].map((id) => p.document.getElementById(id).getAttribute('aria-label')), ['Sources des pages', 'En savoir plus : Sources des pages']);
    // Folded at first, one help at a time.
    const open2 = () => cards(p).filter((one) => one.querySelector('.help')).map((one) => one.querySelector('h4').textContent);
    assert.deepEqual(open2(), []);
    p.click(p.document.getElementById('fold-languages'));
    assert.deepEqual(open2(), ['Langues']);
    const before = p.calls().length;
    guide(p, 'source-type');
    assert.deepEqual(open2(), ['Sources des pages']);
    assert.equal(p.document.getElementById('fold-source-type').getAttribute('aria-expanded'), 'true');
    assert.match(cards(p).find((one) => one.querySelector('.help')).textContent, /Exemple : .*Lire le guide complet sur GitHub/);
    assert.deepEqual([p.sent.at(-1).params, p.calls().length], [{ url: 'https://example.invalid/guides/source-type.md' }, before]);
    p.click(p.document.getElementById('fold-source-type'));
    assert.deepEqual(open2(), []);
    const back = p.document.querySelector('.foot.pages #back');
    assert.equal(back.textContent, '← Retour');
    assert.equal(p.document.getElementById('door-conventions'), null);
    p.click(back);
    assert.deepEqual([cards(p).length, p.document.querySelectorAll('.path').length], [0, 1]);
    assert.ok(p.document.getElementById('door-conventions'));
  });

  test('more cards than a page holds: the bar under them leads to the others, and never leaves', async () => {
    const ids = Array.from({ length: 14 }, (_, i) => `regle-${String(i).padStart(2, '0')}`);
    const many = (on) => ({ ...rules(), items: ids.map((id) => ({ id, isOn: on.includes(id) })) });
    const p = open({ project: both, controls: may(both), conventions: many([]), change: { status: 'done' }, capabilities: { serverTools: {}, openLinks: {} } });
    rooms.set(p.document, 396);
    await settle();
    await go(p, 'door-conventions');
    // A name these texts do not know is read in words, and its card says so.
    const said = ids.map((id) => id.replace('regle-', 'Regle '));
    assert.match(cards(p)[1].textContent, /ne connaît pas encore cette convention/);
    const names = () => cards(p).map((one) => one.querySelector('h4').textContent);
    const steps = () => [...p.document.querySelectorAll('.foot.pages .steps button')].map((one) => `${one.textContent}${one.disabled ? '-' : ''}${one.hasAttribute('aria-current') ? '*' : ''}`).join(' ');
    assert.deepEqual([names(), steps()], [['Résumé en tête de page', ...said.slice(0, 3)], '‹- 1* 2 3 4 ›']);
    await go(p, 'cards-3');
    assert.deepEqual([names(), steps()], [said.slice(7, 11), '‹ 1 2 3* 4 ›']);
    assert.equal(p.document.getElementById('cards-3').getAttribute('aria-label'), 'Page 3 sur 4');
    await go(p, 'cards-after');
    assert.deepEqual([names(), steps()], [said.slice(11), '‹ 1 2 3 4* ›-']);
    await go(p, 'cards-before');
    // One turned on there: its page stays, with its help.
    p.click(p.document.getElementById('fold-regle-08'));
    p.facts.conventions = many(['regle-08']);
    turn(p, 'regle-08');
    await settle();
    assert.match(p.text('screen'), /C’est changé/);
    assert.deepEqual([names(), stateOf(p, 'regle-08'), cards(p).filter((one) => one.className.includes('used')).length], [said.slice(7, 11), 'Activé Désactiver', 1]);
    // Another page folds it.
    await go(p, 'cards-1');
    await go(p, 'cards-3');
    assert.equal(cards(p).filter((one) => one.className.includes('used')).length, 0);
    // The style that keeps the bar in sight, whatever scrolls above.
    assert.ok(/\.foot\.pages \{ position: sticky; bottom: 0;/.test(html));
  });

  /** The focus as a browser keeps it: an element taken off the page, or that cannot be pressed, holds none. Answers what has it. */
  const focusOf = (p, t) => {
    let held = null;
    const here = () => (held?.isConnected && !held.disabled ? held.id : 'body');
    let proto = Object.getPrototypeOf(p.document.getElementById('screen'));
    while (proto.constructor.name !== 'HTMLElement') proto = Object.getPrototypeOf(proto);
    const kept = Object.getOwnPropertyDescriptor(proto, 'focus');
    Object.defineProperty(proto, 'focus', { configurable: true, value() { if (!this.disabled) held = this; } });
    Object.defineProperty(p.document, 'activeElement', { configurable: true, get: () => (here() === 'body' ? p.document.body : held) });
    t.after(() => { if (kept) Object.defineProperty(proto, 'focus', kept); else delete proto.focus; });
    return here;
  };

  test('the languages turned off by the keyboard: what unfolds their card has the focus, for they are turned on elsewhere', async (t) => {
    const p = open({ project: both, controls: may(both), conventions: rules('languages'), change: { status: 'done' } });
    await settle();
    await go(p, 'door-conventions');
    const here = focusOf(p, t);
    p.document.getElementById('turn-languages').focus();
    p.facts.conventions = rules();
    turn(p, 'languages');
    await settle();
    assert.deepEqual([stateOf(p, 'languages'), here()], ['Désactivé -', 'fold-languages']);
  });

  test('the arrows by the keyboard: at either end, the number of the page has the focus', async (t) => {
    const items = Array.from({ length: 11 }, (_, i) => ({ id: `regle-${i}`, isOn: false }));
    const p = open({ project: both, controls: may(both), conventions: { ...rules(), items } });
    await settle();
    rooms.set(p.document, 396);
    await go(p, 'door-conventions');
    const here = focusOf(p, t);
    const by = async (id) => { p.document.getElementById(id).focus(); await go(p, id); return here(); };
    assert.deepEqual([await by('cards-after'), await by('cards-after'), await by('cards-before'), await by('cards-before')], ['cards-after', 'cards-3', 'cards-before', 'cards-1']);
    // The panel made higher, that page is no more: the number of the one in sight.
    await by('cards-3');
    rooms.set(p.document, 600);
    p.tell('resize');
    assert.equal(here(), 'cards-2');
  });

  test('a panel so low that the whole page scrolls: what an unfolded card takes is no room, and the next page is the next one', async () => {
    const items = Array.from({ length: 10 }, (_, i) => ({ id: `regle-${i}`, isOn: false }));
    const p = open({ project: both, controls: may(both), conventions: { ...rules(), items } });
    await settle();
    // As the style sheet has it there: never less than 150, and as high as what it holds.
    rooms.set(p.document, (list) => Math.max(150, [...list.children].reduce((sum, one) => sum + (one.querySelector('.help') ? 490 : one.offsetHeight), 0)));
    await go(p, 'door-conventions');
    const shown = () => cards(p).map((one) => one.querySelector('h4').textContent);
    const first = shown();
    await go(p, 'cards-2');
    const second = shown();
    await go(p, 'cards-1');
    await go(p, 'fold-page-summary');
    await go(p, 'cards-after');
    assert.deepEqual([first.length, second.length, shown()], [2, 2, second]);
  });

  test('a panel made lower: the card someone is on by the keyboard stays in sight, its button still held', async (t) => {
    const items = Array.from({ length: 10 }, (_, i) => ({ id: `regle-${i}`, isOn: false }));
    const p = open({ project: both, controls: may(both), conventions: { ...rules(), items } });
    await settle();
    await go(p, 'door-conventions');
    const here = focusOf(p, t);
    p.document.getElementById('turn-regle-2').focus();
    rooms.set(p.document, 200);
    p.tell('resize');
    assert.deepEqual([here(), cards(p).length], ['turn-regle-2', 2]);
  });

  test('a panel made lower, a card unfolded: it stays so, and the focus goes to what is left of the card that had it', async (t) => {
    const items = Array.from({ length: 10 }, (_, i) => ({ id: `regle-${i}`, isOn: false }));
    // Three a page: 90 above, 200 for the one unfolded, and a name of 40, with their blanks: 354. Two a page: it alone.
    for (const [room, expected] of [[354, 'turn-regle-1'], [230, 'fold-regle-0']]) {
      const p = open({ project: both, controls: may(both), conventions: { ...rules(), items }, capabilities: { serverTools: {}, openLinks: {} } });
      await settle();
      await go(p, 'door-conventions');
      await go(p, 'fold-regle-0');
      const here = focusOf(p, t);
      p.document.getElementById('turn-regle-1').focus();
      rooms.set(p.document, room);
      p.tell('resize');
      assert.deepEqual([here(), p.document.getElementById('fold-regle-0').getAttribute('aria-expanded')], [expected, 'true']);
    }
  });

  test('another page of cards is read from its first one; the same page drawn again stays where it was', async () => {
    const items = Array.from({ length: 10 }, (_, i) => ({ id: `regle-${i}`, isOn: false }));
    const p = open({ project: both, controls: may(both), conventions: { ...rules(), items }, capabilities: { serverTools: {}, openLinks: {} } });
    rooms.set(p.document, 396);
    await settle();
    await go(p, 'door-conventions');
    const list = () => p.document.querySelector('.files article').closest('.files');
    list().scrollTop = 70;
    await go(p, 'fold-regle-1');
    assert.equal(list().scrollTop, 70);
    await go(p, 'cards-after');
    assert.ok(!list().scrollTop);
    // Too low for a list of its own: the whole page had been scrolled past the first card.
    const seen = [];
    const kept = Object.getOwnPropertyDescriptor(ELEMENT, 'getBoundingClientRect');
    Object.defineProperty(ELEMENT, 'getBoundingClientRect', { configurable: true, writable: true, value() { return { top: -40 }; } });
    ELEMENT.scrollIntoView = function into() { seen.push(this.querySelector('h4').textContent); };
    try {
      await go(p, 'cards-3');
      const first = list().querySelector('h4').textContent;
      await go(p, 'fold-regle-8');
      assert.deepEqual(seen, [first]);
    } finally {
      delete ELEMENT.scrollIntoView;
      if (kept) Object.defineProperty(ELEMENT, 'getBoundingClientRect', kept); else delete ELEMENT.getBoundingClientRect;
    }
  });

  test('a change by the keyboard: its button has the focus again once it can be pressed, unless the person went elsewhere; the guide waits too', async (t) => {
    for (const isElsewhere of [false, true]) {
      let end;
      const p = open({ project: both, controls: may(both), conventions: rules(), change: () => new Promise((r) => { end = r; }), capabilities: { serverTools: {}, openLinks: {} } });
      await settle();
      await go(p, 'door-conventions');
      await go(p, 'fold-source-type');
      const here = focusOf(p, t);
      p.document.getElementById('turn-source-type').focus();
      turn(p, 'source-type');
      assert.deepEqual([here(), p.document.getElementById('guide-source-type').disabled], ['screen', true]);
      if (isElsewhere) p.document.getElementById('brain-toggle').focus();
      p.facts.conventions = rules('source-type');
      end({ status: 'done' });
      await settle();
      assert.deepEqual([here(), p.document.getElementById('guide-source-type').disabled], [isElsewhere ? 'brain-toggle' : 'turn-source-type', false]);
    }
  });

  test('a low panel: fewer cards a page; the one unfolded leaves as many of the others whole as it can, or takes their place', async () => {
    const names = ['wiki-query-first-nudge', 'session-auto-journal', 'wiki-autocommit', 'vault-link-linter'];
    const p = open({ project: both, controls: may(both, { hooks: { guides: HOOK_GUIDES, always: ['hot-cache-load'], chosen: names.map((name) => ({ name, isOn: false, isEverywhere: false })) } }) });
    await settle();
    await go(p, 'workspace-open');
    const low = (room) => { rooms.set(p.document, room); p.tell('resize'); };
    const shown = () => cards(p).map((one) => (one.querySelector('.help') ? 'help' : one.querySelector('p') ? 'whole' : 'name'));
    await go(p, 'part-hooks');
    assert.deepEqual(shown(), ['whole', 'whole', 'whole', 'whole', 'whole']);
    low(396);
    assert.deepEqual(shown(), ['whole', 'whole', 'whole', 'whole']);
    // 4 cards of 90 and 3 blanks of 12: 396.
    low(395);
    assert.deepEqual(shown(), ['whole', 'whole', 'whole']);
    p.click(p.document.getElementById('fold-session-auto-journal'));
    // 90, 40 and 200, with their blanks: 354.
    assert.deepEqual(shown(), ['name', 'whole', 'help']);
    assert.ok(p.document.getElementById('fold-hot-cache-load'), 'the others can still be unfolded');
    low(250);
    // Two a page; 200 and a name of 40, with its blank: 252.
    assert.deepEqual(shown(), ['help']);
    assert.ok(p.document.querySelector('.foot.pages .steps'));
    // Never fewer than two a page: past that, the cards scroll over the bar.
    low(50);
    p.click(p.document.getElementById('fold-session-auto-journal'));
    assert.deepEqual(shown(), ['whole', 'whole']);
  });

  test('the help unfolded: « fold » at the left, its guide with GitHub’s mark at the right', async () => {
    const p = open({ project: both, controls: may(both), conventions: rules(), capabilities: { serverTools: {}, openLinks: {} } });
    await settle();
    await go(p, 'door-conventions');
    await go(p, 'fold-source-type');
    const foot = p.document.getElementById('guide-source-type').closest('.row');
    assert.deepEqual([...foot.querySelectorAll('button')].map((one) => one.textContent), ['▴ Replier l’aide', 'Lire le guide complet sur GitHub']);
    assert.deepEqual([...foot.querySelectorAll('button')].map((one) => one.querySelectorAll('svg').length), [0, 1]);
  });

  test('a convention these texts do not know, where no page can be opened: nothing to unfold', async () => {
    for (const [capabilities, isThere] of [[{ serverTools: {} }, false], [{ serverTools: {}, openLinks: {} }, true]]) {
      const p = open({ project: both, controls: may(both), conventions: { ...rules(), items: [{ id: 'regle-1', isOn: false }] }, capabilities });
      await settle();
      await go(p, 'door-conventions');
      assert.deepEqual([Boolean(p.document.getElementById('fold-regle-1')), Boolean(p.document.getElementById('fold-page-summary'))], [isThere, true]);
    }
  });

  test('a message takes the place of the line above the cards; longer, the lowest card keeps its name alone, and no page moves', async () => {
    const ids = Array.from({ length: 11 }, (_, i) => `regle-${String(i).padStart(2, '0')}`);
    const many = (on) => ({ ...rules(), items: ids.map((id) => ({ id, isOn: on.includes(id) })) });
    const p = open({ project: both, controls: may(both), conventions: many([]), change: { status: 'done' }, capabilities: { serverTools: {}, openLinks: {} } });
    await settle();
    // Four cards fit; under a message, higher than the line it takes the place of, a little less.
    rooms.set(p.document, () => (p.document.querySelector('#screen .said:not([hidden])') ? 370 : p.document.querySelector('#screen [data-about]:not([hidden])') ? 396 : 420));
    await go(p, 'door-conventions');
    await go(p, 'cards-2');
    const shown = () => cards(p).map((one) => one.querySelector('h4').textContent.replace('Regle ', ''));
    assert.deepEqual(shown(), ['03', '04', '05', '06']);
    p.facts.conventions = many(['regle-06']);
    turn(p, 'regle-06');
    await settle();
    assert.match(p.text('screen'), /C’est changé/);
    const names = () => cards(p).filter((one) => !one.querySelector('p')).length;
    assert.deepEqual([shown(), names(), p.document.querySelector('#screen [data-about]').hidden], [['03', '04', '05', '06'], 1, true]);
    await go(p, 'cards-1');
    assert.deepEqual([shown(), /C’est changé/.test(p.text('screen'))], [['Résumé en tête de page', '00', '01', '02'], true]);
    const seen = [...shown()];
    for (const _ of [2, 3]) { await go(p, 'cards-after'); seen.push(...shown()); }
    assert.deepEqual(seen.slice(1), ids.map((id) => id.replace('regle-', '')));
  });

  test('a change that ended is said although its vault, or the project, is no longer shown; not beside another primary', async () => {
    const gone = known([garden]);
    const silent = () => { throw new Error('nothing answers'); };
    const changed = /C’est changé/;
    const next = async (p, project) => {
      p.facts.project = project;
      p.facts.controls = typeof project === 'function' ? project : may(project);
      p.fire(AGAIN_MS);
      await settle();
    };
    // In a secondary: no primary any more, then another one.
    const p = open({ project: both, controls: may(both), conventions: { ...rules(), vault: 'jardin' }, change: () => ({ status: 'done' }) });
    await settle();
    p.click(p.document.getElementById('tab-secondary'));
    await settle();
    p.click(button(p, 'Conventions'));
    await settle();
    p.facts.project = gone;
    p.facts.controls = may(gone);
    turn(p, 'source-type');
    await settle();
    assert.match(p.text('screen'), changed);
    assert.match(p.text('screen'), /ne peut pas être affiché ici/);
    await next(p, known([vault({ name: 'boreal' }), garden]));
    assert.match(p.text('screen'), changed, 'it was not made in the primary');
    // Its settings come after the project: beside it, « changed » waits for them, seen or not on the sentence before.
    const late = open({ project: both, controls: may(both), change: () => ({ status: 'done' }) });
    await settle();
    late.facts.project = silent;
    give(late, 'writable');
    await settle();
    assert.match(late.text('screen'), changed);
    late.facts.project = both;
    late.facts.controls = silent;
    late.fire(AGAIN_MS);
    await settle();
    assert.match(late.text('screen'), /comete/);
    assert.doesNotMatch(late.text('screen'), changed);
    await next(late, both);
    assert.match(late.text('screen'), changed);
    assert.equal(late.calls().filter((c) => c.name === 'change_panel_setting').length, 1);
    // In the primary: the project is not known any more, then it is back.
    for (const [back, isSaid] of [[both, true], [known([vault({ name: 'boreal' }), garden]), false]]) {
      const q = open({ project: both, controls: may(both), change: () => ({ status: 'done' }) });
      await settle();
      q.facts.project = silent;
      give(q, 'writable');
      await settle();
      assert.match(q.text('screen'), changed);
      await next(q, back);
      assert.equal(changed.test(q.text('screen')), isSaid);
    }
  });

  test('a tab left while its change is on its way: said of its vault, whose conventions are not read again', async () => {
    for (const isBack of [false, true]) {
      let end;
      const p = open({ project: both, controls: may(both), conventions: { ...rules(), vault: 'jardin' }, change: () => new Promise((r) => { end = r; }) });
      await settle();
      p.click(p.document.getElementById('tab-secondary'));
      await settle();
      p.click(button(p, 'Conventions'));
      await settle();
      const asked = () => p.calls().filter((c) => c.name === 'read_panel_conventions').length;
      const count = asked();
      turn(p, 'source-type');
      p.click(p.document.getElementById('tab-main'));
      assert.match(p.text('screen'), /comete/);
      assert.match(p.text('screen'), /jardin : Demande envoyée/);
      if (isBack) p.click(p.document.getElementById('tab-secondary'));
      end({ status: 'done' });
      await settle();
      assert.equal(/jardin : C’est changé/.test(p.text('screen')), !isBack);
      assert.match(p.text('screen'), /C’est changé/);
      assert.equal(cards(p).length, 0, 'its page was left');
      assert.equal(asked(), count);
      // A press of the tab in sight takes it away.
      p.click(p.document.getElementById(isBack ? 'tab-secondary' : 'tab-main'));
      assert.doesNotMatch(p.text('screen'), /C’est changé/);
    }
  });

  test('a convention changed: sent once, the cards staying, and « changed » said beside the new state', async () => {
    let end;
    const p = open({ project: both, controls: may(both), conventions: rules(), change: () => new Promise((r) => { end = r; }) });
    await settle();
    p.click(p.document.getElementById('door-conventions'));
    await settle();
    p.click(p.document.getElementById('fold-source-type'));
    assert.deepEqual([p.document.querySelectorAll('.help').length, Boolean(p.document.getElementById('guide-source-type'))], [1, false], 'an application that opens no link is given none');
    turn(p, 'source-type');
    assert.deepEqual(p.calls().at(-1).arguments, { action: 'convention', value: 'source-type', isOn: true, reading: 'lecture-1', language: 'fr' });
    assert.match(p.text('screen'), /Demande envoyée/, 'written on request: it will be asked');
    assert.ok(isShut(p));
    assert.equal(stateOf(p, 'source-type'), 'Désactivé Activer', 'not said to be on before it is');
    const count = p.calls().length;
    turn(p, 'log-discipline');
    assert.equal(p.calls().length, count);
    let say;
    p.facts.conventions = () => new Promise((r) => { say = r; });
    end({ status: 'done' });
    await settle();
    assert.equal(cards(p).length, 4);
    assert.ok(isShut(p));
    assert.doesNotMatch(p.text('screen'), /C’est changé/);
    // Another card unfolded meanwhile would forget that it was done.
    assert.equal(p.document.getElementById('fold-log-discipline').disabled, true);
    say(rules('source-type'));
    await settle();
    assert.match(p.text('screen'), /C’est changé/);
    assert.equal(stateOf(p, 'source-type'), 'Activé Désactiver');
    assert.equal(isShut(p), false);
    // It was said of that vault: beside another one, it would be read as its own.
    const other = known([vault({ name: 'boreal' }), garden]);
    p.facts.project = other;
    p.facts.controls = may(other);
    p.fire(AGAIN_MS);
    await settle();
    assert.match(p.text('screen'), /boreal/);
    assert.doesNotMatch(p.text('screen'), /C’est changé/);
  });

  test('the table left open asks the vault nothing more by itself; a change made there does', async () => {
    const p = open({ project: both, controls: may(both), conventions: rules(), change: { status: 'done' } });
    const asked = () => p.calls().filter((one) => one.name === 'read_panel_conventions').length;
    await settle();
    p.click(p.document.getElementById('door-conventions'));
    await settle();
    assert.equal(asked(), 1);
    p.fire(AGAIN_MS);
    await settle();
    assert.deepEqual([asked(), cards(p).length], [1, 4]);
    p.facts.conventions = rules('source-type');
    turn(p, 'source-type');
    await settle();
    assert.deepEqual([asked(), stateOf(p, 'source-type')], [2, 'Activé Désactiver']);
  });

  test('settings that could not be read: the vault is not asked later by itself, only after a new press', async () => {
    const p = open({ project: both, controls: may(both), conventions: rules() });
    const asked = () => p.calls().filter((one) => one.name === 'read_panel_conventions').length;
    await settle();
    p.facts.controls = { status: 'unreadable' };
    p.click(p.document.getElementById('door-conventions'));
    await settle();
    p.facts.controls = may(both);
    p.fire(AGAIN_MS);
    await settle();
    assert.equal(asked(), 0);
    p.click(p.document.querySelector('.retry'));
    await settle();
    assert.deepEqual([asked(), cards(p).length], [1, 4]);
  });

  test('the conventions opened again are read again before any line is shown', async () => {
    const p = open({ project: both, controls: may(both), conventions: rules() });
    await settle();
    p.click(p.document.getElementById('door-conventions'));
    await settle();
    p.click(p.document.getElementById('back'));
    p.facts.conventions = rules('source-type');
    p.click(p.document.getElementById('door-conventions'));
    assert.equal(cards(p).length, 0);
    await settle();
    assert.equal(stateOf(p, 'source-type'), 'Activé Désactiver');
  });

  test('conventions that cannot be shown: the reason, and no line; another vault\'s are never shown', async () => {
    for (const [conventions, said, canRetry] of [
      [{ status: 'not-allowed' }, /allow-conventions/, false], [{ status: 'silent' }, /n’a pas pu être joint/, true], [{ status: 'failed' }, /n’ont pas pu être lues/, true],
      [{ ...rules(), vault: 'autre' }, /n’ont pas pu être lues/, true], [{ ...rules(), items: [{ id: 'x' }] }, /n’ont pas pu être lues/, true],
      [() => { throw new Error('coupé'); }, /n’ont pas pu être lues/, true], [{ raw: structured({ format: 9, conventions: rules() }) }, /n’ont pas pu être lues/, true],
    ]) {
      const p = open({ project: both, controls: may(both), conventions });
      await settle();
      p.click(p.document.getElementById('door-conventions'));
      await settle();
      assert.match(p.text('screen'), said);
      assert.equal(cards(p).length, 0);
      assert.equal(p.document.querySelectorAll('.retry').length, canRetry ? 1 : 0);
      if (!canRetry) continue;
      p.facts.conventions = rules();
      p.click(p.document.querySelector('.retry'));
      await settle();
      assert.equal(cards(p).length, 4);
    }
    const locked = known([vault({ writeTier: 'locked' }), garden]);
    const p = open({ project: locked, controls: may(locked), conventions: rules() });
    await settle();
    p.click(p.document.getElementById('door-conventions'));
    await settle();
    assert.match(p.text('screen'), /Lecture seule dans ce workspace/);
    assert.deepEqual(['log-discipline', 'source-type', 'languages'].map((id) => stateOf(p, id)), ['Désactivé -', 'Désactivé -', 'Désactivé -']);
  });

  test('offers what the server says may be changed, and sends the press with the reading it was drawn on', async () => {
    let end;
    const p = open({ project: both, controls: may(both), change: () => new Promise((r) => { end = r; }) });
    await settle();
    assert.equal(p.document.querySelectorAll('.rights button').length, 1);
    give(p, 'locked');
    assert.deepEqual(p.calls().at(-1), { name: 'change_panel_setting', arguments: { action: 'rights', value: 'locked', reading: 'lecture-1', language: 'fr' } });
    const count = p.calls().length;
    // Until it ends: nothing to press, no reading, and one change only.
    assert.ok([...p.document.querySelectorAll('.tile button')].every((one) => one.disabled));
    assert.match(p.text('screen'), /Changement en cours/);
    p.click(p.document.getElementById('rights-confirm'));
    assert.ok(![...p.timers.values()].some((one) => one.ms === AGAIN_MS));
    p.turn(true); p.turn(false);
    await settle();
    assert.equal(p.calls().length, count);
    const after = known([vault({ writeTier: 'locked' }), garden]);
    let answer;
    p.facts.project = () => new Promise((r) => { answer = r; });
    p.facts.controls = may(after, { reading: 'lecture-2' });
    end({ status: 'done' });
    await settle();
    // Beside the old state, « changed » would read as false: it waits for the new one.
    assert.doesNotMatch(p.text('screen'), /C’est changé/);
    answer(after);
    await settle();
    assert.match(p.text('screen'), /C’est changé/);
    assert.equal(p.text('said'), 'C’est changé.');
    // Done, it folds back on the new one.
    assert.equal(p.document.getElementById('rights-toggle').textContent.trim(), '🔒');
    give(p, 'soft');
    assert.equal(p.calls().at(-1).arguments.reading, 'lecture-2');
  });

  for (const [what, moreOfPrimary] of [['the rights', {}], ['the primary', { name: 'jardin' }]]) test(`${what}: done, but the settings cannot be read again: « changed » waits until they can`, async () => {
    const p = open({ project: both, controls: may(both), change: { status: 'done' } });
    await settle();
    const after = known([vault({ writeTier: 'locked', ...moreOfPrimary }), garden]);
    p.facts.project = after;
    p.facts.controls = { status: 'unreadable' };
    if (moreOfPrimary.name) {
      p.click(button(p, 'Changer de vault principal'));
      p.click(button(p, 'Choisir'));
    } else give(p, 'locked');
    await settle();
    assert.doesNotMatch(p.text('screen'), /C’est changé/);
    p.facts.controls = may(after, { reading: 'lecture-2' });
    p.fire(AGAIN_MS);
    await settle();
    assert.match(p.text('screen'), /C’est changé/);
    assert.match(p.document.querySelector('.rights .tier').textContent, /🔒/);
  });

  test('the primary is the family vault too: no box to let it go, the reason in its place, and it is kept', async () => {
    const shared = known([vault({ family: true }), garden]);
    const p = open({ project: shared, controls: may(shared), change: { status: 'declined' } });
    await settle();
    p.click(button(p, 'Changer de vault principal'));
    assert.equal(p.document.getElementById('keep-old'), null);
    assert.match(p.text('screen'), /aussi le vault familial/);
    p.click(button(p, 'Choisir'));
    assert.equal(p.calls().at(-1).arguments.keepOld, true);
  });

  test('a linked vault whose link is not changed from here: no box for it, and it is said', async () => {
    const p = open({ project: both, controls: may(both, { settled: ['jardin'] }) });
    await settle();
    p.click(p.document.getElementById('tab-secondary'));
    p.click([...p.document.querySelectorAll('button')].find((b) => /Ajouter ou retirer/.test(b.textContent)));
    assert.match(p.text('screen'), /son lien ne se change pas d’ici/);
  });

  test('the primary is only another name of the family vault: no box to keep it, the reason in its place, and it leaves', async () => {
    const p = open({ project: both, controls: may(both, { primaryBeside: 'never' }), change: { status: 'declined' } });
    await settle();
    p.click(button(p, 'Changer de vault principal'));
    assert.equal(p.document.getElementById('keep-old'), null);
    assert.match(p.text('screen'), /autre nom du vault familial/);
    p.click(button(p, 'Choisir'));
    assert.equal(p.calls().at(-1).arguments.keepOld, false);
  });

  test('the primary: the choice, the old one kept or not, and the page closed once it is done', async () => {
    const p = open({ project: both, controls: may(both), change: { status: 'declined' } });
    await settle();
    p.click(button(p, 'Changer de vault principal'));
    assert.equal(p.document.querySelectorAll('.files').length, 0);
    const box = p.document.getElementById('keep-old');
    assert.equal(box.checked, true);
    p.click(button(p, 'Choisir'));
    assert.deepEqual(p.calls().at(-1).arguments, { action: 'primary', value: 'jardin', keepOld: true, reading: 'lecture-1', language: 'fr' });
    await settle();
    assert.match(p.text('screen'), /Rien n’a changé/);
    assert.ok(button(p, 'Choisir'), 'a no leaves the page as it was');
    const again = p.document.getElementById('keep-old');
    again.checked = false;
    again.dispatchEvent(new p.window.Event('change'));
    p.facts.change = { status: 'done' };
    p.click(button(p, 'Choisir'));
    assert.equal(p.calls().at(-1).arguments.keepOld, false);
    await settle();
    assert.ok(!button(p, 'Choisir'));
  });

  test('the choice is named after its vault, and one prepared for another primary is forgotten', async () => {
    const p = open({ project: both, controls: may(both) });
    await settle();
    p.click(button(p, 'Changer de vault principal'));
    assert.deepEqual([...p.document.querySelectorAll('#pick-list option')].map((o) => o.textContent), ['jardin']);
    // The list, then what becomes of the present primary: never the other way round.
    const order = [...p.document.querySelectorAll('#pick-list, #keep-old, #choose')].map((one) => one.id);
    assert.deepEqual(order, ['pick-list', 'keep-old', 'choose']);
    assert.ok(!button(p, 'Dernière mise à jour'));
    const box = p.document.getElementById('keep-old');
    box.checked = false;
    box.dispatchEvent(new p.window.Event('change'));
    const other = known([vault({ name: 'boreal' }), garden]);
    p.facts.project = other;
    p.facts.controls = may(other);
    p.fire(AGAIN_MS);
    await settle();
    assert.ok(!button(p, 'Choisir'));
    p.click(button(p, 'Changer de vault principal'));
    assert.equal(p.document.getElementById('keep-old').checked, true);
  });

  test('the enrichment of this workspace, behind its own button; the conventions, in the vault\'s tile', async () => {
    const p = open({ project: both, controls: may(both), conventions: { status: 'failed' }, change: { status: 'done' } });
    await settle();
    assert.deepEqual([...p.document.querySelectorAll('nav button')].map((one) => one.textContent), ['Principale', 'Secondaire', 'Family']);
    const gear = p.document.getElementById('workspace-open');
    p.click(gear);
    // The workspace is no memory: its pages take the place of the tabs.
    const pages = () => [p.document.getElementById('tabs').hidden, p.document.getElementById('pages').hidden];
    assert.deepEqual([gear.textContent, gear.getAttribute('aria-current'), ...pages()], ['🛠 Workspace', 'true', true, false]);
    p.click(p.document.getElementById('part-hooks'));
    assert.equal(p.document.getElementById('part-hooks').getAttribute('aria-current'), 'true');
    p.click(p.document.getElementById('part-workspace'));
    const inSight = () => [...p.document.querySelectorAll('.subtabs button')].map((one) => [one.textContent, one.hasAttribute('aria-current')]);
    assert.deepEqual(inSight(), [['✓ Écriture sur accord', true], ['Hybride', false], ['Désactivé', false]]);
    assert.ok(!button(p, 'Changer de vault principal'));
    const before = p.calls().length;
    p.click(p.document.getElementById('enrich-off'));
    assert.equal(p.calls().length, before, 'a tab only shows');
    assert.deepEqual(inSight(), [['✓ Écriture sur accord', false], ['Hybride', false], ['Désactivé', true]]);
    p.click(button(p, 'Choisir ce mode'));
    assert.deepEqual(inSight().map(([, is]) => is), [false, false, true], 'the tabs stay while it is sent');
    const isOff = () => p.document.getElementById('enrich-off').disabled;
    assert.equal(isOff(), true);
    assert.deepEqual(p.calls().at(-1).arguments, { action: 'enrichment', value: 'off', reading: 'lecture-1', language: 'fr' });
    await settle();
    assert.equal(p.document.querySelectorAll('.subtabs button').length, 3);
    p.click(p.document.getElementById('leave'));
    assert.deepEqual(pages(), [false, true]);
    p.click(button(p, 'Conventions'));
    assert.match(p.text('screen'), /tous les workspaces qui l’utilisent/);
    assert.deepEqual([p.document.querySelectorAll('.subtabs').length, Boolean(button(p, 'Changer de vault principal'))], [0, false]);
  });

  test('the vault picked in the list is the one asked for; « Annuler », the arrow and the tab itself lead back', async () => {
    const three = known([vault(), garden, { ...garden, name: 'verger' }]);
    const p = open({ project: three, controls: may(three), change: { status: 'declined' } });
    await settle();
    const files = () => p.document.querySelectorAll('.files').length;
    p.click(button(p, 'Changer de vault principal'));
    const list = p.document.getElementById('pick-list');
    Object.defineProperty(list, 'value', { value: 'verger' });
    list.dispatchEvent(new p.window.Event('change'));
    p.click(p.document.getElementById('choose'));
    assert.equal(p.calls().at(-1).arguments.value, 'verger');
    await settle();
    assert.equal(p.document.querySelector('#pick-list option[selected]').textContent, 'verger', 'a no leaves the page as it was');
    p.click(p.document.getElementById('cancel'));
    assert.equal(files(), 1);
    p.click(button(p, 'Changer de vault principal'));
    // As on the conventions' page: the arrow stands where « Conventions » was.
    assert.deepEqual([files(), Boolean(button(p, 'Conventions'))], [0, false]);
    p.click(p.document.getElementById('back'));
    assert.equal(files(), 1);
    p.click(button(p, 'Changer de vault principal'));
    assert.equal(files(), 0);
    p.click(p.document.getElementById('tab-main'));
    assert.equal(files(), 1);
  });

  test('the last files in the other order', async () => {
    const p = open({ project: both, controls: may(both), recent: files('z.md', 'a.md') });
    await settle();
    const paths = () => [...p.document.querySelectorAll('.path')].map((one) => one.textContent);
    const first = paths();
    p.click(p.document.getElementById('sort'));
    assert.deepEqual([first, paths()], [['z.md', 'a.md'], ['a.md', 'z.md']]);
    p.click(p.document.getElementById('sort'));
    assert.deepEqual(paths(), first);
  });

  test('an answer that never comes, fails or cannot be read is said to be uncertain, and the state is read again', async () => {
    for (const change of [() => new Promise(() => {}), () => { throw new Error('coupé'); }, { status: 'maybe' }, { raw: structured({ format: 9, change: { status: 'done' } }) }]) {
      const p = open({ project: both, controls: may(both), change });
      await settle();
      const before = p.calls().length;
      give(p, 'locked');
      await settle();
      if ([...p.timers.values()].some((one) => one.ms === CHANGE_MS)) { p.fire(CHANGE_MS); await settle(); }
      assert.match(p.text('screen'), /Impossible de savoir/);
      assert.deepEqual(p.calls().slice(before).map((c) => c.name), ['change_panel_setting', 'read_panel_state', 'read_panel_controls', 'read_recent_files']);
    }
  });

  test('how the panel is shown holds without the leave to change it', async () => {
    const shown = { counts: { primary: 1, secondary: 1, family: 1 }, hidesFamily: true };
    for (const [controls, most, isHidden] of [[{ status: 'not-allowed', ...shown }, 1, true], [{ status: 'not-allowed' }, 2, false], [{ status: 'not-allowed', ...shown, counts: { primary: 0 } }, 2, false]]) {
      const p = open({ project: both, controls, recent: files('wiki/a.md', 'wiki/b.md') });
      await settle();
      assert.equal(['a.md', 'b.md'].filter((name) => p.document.body.textContent.includes(name)).length, most, JSON.stringify(controls));
      assert.equal(p.document.getElementById('tab-family').hidden, isHidden, JSON.stringify(controls));
      // Sorting a list of several files changes no setting: it is the one button that may be left.
      assert.deepEqual([...p.document.querySelectorAll('.tile button')].map((b) => b.id), most > 1 ? ['sort'] : []);
    }
  });

  test('what the page cannot check is not offered: no button, today\'s sentence', async () => {
    for (const controls of [noControls, { status: 'not-allowed' }, { status: 'unreadable' }, may(both, { links: 'yes' }), may(both, { reading: undefined }), may(both, { counts: { primary: 0, secondary: 3, family: 30 } }), may(both, { fixed: 'x' }), may(both, { candidates: [{ name: '' }] }), may(both, { search: 'toujours' }), may(both, { hidesFamily: null }), may({ status: 'unknown' }), may(known([null]))]) {
      const p = open({ project: both, controls });
      await settle();
      assert.equal(p.document.querySelector('.tile h2').textContent, 'comete');
      assert.equal(p.document.querySelectorAll('.tile button').length, 0, JSON.stringify(controls));
    }
  });

  test('the project drawn is the one the changes were judged on', async () => {
    const judged = known([vault({ writeTier: 'locked' }), garden]);
    const p = open({ project: both, controls: may(judged) });
    await settle();
    assert.match(p.document.querySelector('.rights .tier').textContent, /🔒/);
  });

  const cellar = vault({ name: 'cave', role: 'secondary' });
  const home = vault({ name: 'foyer', role: null, family: true });
  const many = known([vault(), garden, cellar, vault({ name: 'pause', role: 'secondary', paused: true }), home]);
  const written = ({ arguments: { vault: name } }) => ({ ...files('wiki/People/Camille/a.md', 'wiki/Family/b.md'), vault: name });
  const at = (p, id) => p.document.getElementById(id);
  const go = async (p, id) => { p.click(at(p, id)); await settle(); };
  const lastChange = (p) => p.calls().filter((c) => c.name === 'change_panel_setting').at(-1)?.arguments;
  const readings = (p) => p.calls().filter((c) => c.name === 'read_recent_files').map((c) => c.arguments.vault);

  test('Secondary: read when it is opened, a paused vault and the family left alone', async () => {
    const p = open({ project: many, controls: may(many), recent: written });
    await settle();
    assert.deepEqual(readings(p), ['comete']);
    await go(p, 'tab-secondary');
    assert.deepEqual(readings(p), ['comete', 'comete', 'jardin', 'cave']);
    assert.deepEqual([...p.document.querySelectorAll('.tile h2')].map((n) => n.textContent), ['jardin', 'cave', 'pause']);
    assert.equal(p.document.querySelectorAll('.tile .short li').length, 4);
    assert.doesNotMatch(p.text('screen'), /foyer/);
    await go(p, 'tab-family');
    assert.deepEqual(readings(p).slice(4), ['comete', 'foyer']);
    assert.equal(p.document.querySelector('.tile h2').textContent, 'foyer');
    p.click(at(p, 'who-person:Camille'));
    assert.deepEqual([...p.document.querySelectorAll('.path')].map((n) => n.textContent), ['wiki/People/Camille/a.md']);
    assert.equal(at(p, 'who-person:Camille').getAttribute('aria-pressed'), 'true');
  });

  test('Secondary: another vault\'s files are never shown under this one\'s name', async () => {
    const p = open({ project: many, controls: may(many), recent: ({ arguments: { vault: name } }) => ({ ...files('wiki/a.md'), vault: name === 'cave' ? 'jardin' : name }) });
    await settle();
    await go(p, 'tab-secondary');
    const [, cave] = p.document.querySelectorAll('.tile');
    assert.equal(cave.querySelectorAll('.path').length, 0);
  });

  test('found closed, then its conventions answer: no longer said to be closed', async () => {
    const found = { status: 'found', at: '2026-12-28T10:00:00.000Z', vaults: [{ name: 'boreal', state: 'closed' }, { name: 'jardin', state: 'closed' }] };
    const p = open({ project: many, controls: may(many), recent: written, states: found, conventions: { ...rules(), vault: 'jardin' } });
    await settle();
    await go(p, 'tab-secondary');
    await go(p, 'check');
    await go(p, 'conventions-jardin');
    assert.equal(cards(p).length, 4);
    await go(p, 'back');
    // Closed again, then answering that its rules are where the table cannot read them.
    await go(p, 'check');
    p.facts.conventions = { status: 'elsewhere' };
    await go(p, 'conventions-jardin');
    assert.doesNotMatch(p.text('screen'), /fermé/);
    assert.ok(p.document.querySelector('.retry'));
  });

  test('its conventions answer before any check: shown open, with no time of a check', async () => {
    const p = open({ project: many, controls: may(many), recent: written, conventions: { ...rules(), vault: 'jardin' } });
    await settle();
    await go(p, 'tab-secondary');
    await go(p, 'conventions-jardin');
    await go(p, 'back');
    assert.equal(p.document.querySelectorAll('.tile .dot.ok').length, 1);
    assert.doesNotMatch(p.text('screen'), /État vérifié/);
  });

  test('a vault is asked whether it answers only when the person presses; another project forgets it', async () => {
    const found = { status: 'found', at: '2026-12-28T10:00:00.000Z', vaults: [{ name: 'jardin', state: 'open' }, { name: 'cave', state: 'closed' }] };
    const p = open({ project: many, controls: may(many, { openable: ['cave'] }), recent: written, states: found, change: { status: 'done' } });
    await settle();
    await go(p, 'tab-secondary');
    const dots = () => [...p.document.querySelectorAll('.tile .dot')].map((n) => n.className);
    assert.deepEqual(dots(), ['dot unknown', 'dot unknown', 'dot unknown']);
    assert.ok(!p.calls().some((c) => c.name === 'read_panel_states'));
    p.click(at(p, 'check'));
    assert.equal(at(p, 'check').disabled, true);
    await settle();
    assert.deepEqual(dots(), ['dot ok', 'dot off', 'dot unknown']);
    assert.match(p.text('screen'), /État vérifié le/);
    // Opened: said so, without asking them all again.
    await go(p, 'open-cave');
    assert.deepEqual(lastChange(p), { action: 'open', value: 'cave', reading: 'lecture-1', language: 'fr' });
    assert.deepEqual(dots(), ['dot ok', 'dot ok', 'dot unknown']);
    assert.equal(p.calls().filter((c) => c.name === 'read_panel_states').length, 1);
    p.facts.project = both;
    p.facts.controls = may(both);
    p.fire(AGAIN_MS);
    await settle();
    assert.deepEqual(dots(), ['dot unknown']);
  });

  test('a check that asked no vault is not a check, and the time of one is not that of an opening after it', async () => {
    const p = open({ project: many, controls: may(many, { openable: ['cave'] }), recent: written, states: { status: 'found', at: '2026-12-28T10:00:00.000Z', vaults: [] }, change: { status: 'done' } });
    await settle();
    await go(p, 'tab-secondary');
    await go(p, 'check');
    assert.match(p.document.querySelector('.warning').textContent, /n’a pas pu être vérifié/);
    assert.doesNotMatch(p.text('screen'), /État vérifié/);
    p.facts.states = { status: 'found', at: '2026-12-28T10:00:00.000Z', vaults: [{ name: 'cave', state: 'closed' }, { name: 'jardin', state: 'open' }] };
    await go(p, 'check');
    assert.match(p.text('screen'), /État vérifié le/);
    await go(p, 'open-cave');
    assert.doesNotMatch(p.text('screen'), /État vérifié/);
    assert.equal(p.document.querySelectorAll('.dot.ok').length, 2);
  });

  test('a check that fails, or says something else, changes nothing on screen', async () => {
    for (const states of [() => { throw new Error('non'); }, { status: 'found', at: 'hier', vaults: [] }, { status: 'found', at: '2026-12-28T10:00:00.000Z', vaults: [{ name: 'jardin', state: 'ouvert' }] }, { status: 'not-allowed' }]) {
      const p = open({ project: many, controls: may(many), recent: written, states });
      await settle();
      await go(p, 'tab-secondary');
      await go(p, 'check');
      assert.match(p.document.querySelector('.warning').textContent, /n’a pas pu être vérifié/);
      assert.equal(p.document.querySelectorAll('.dot.ok').length, 0);
    }
  });

  test('Secondary: the rights and the conventions are those of the tile pressed', async () => {
    const asked = [];
    const conventions = ({ arguments: said }) => { asked.push(said); return { status: 'found', vault: said.vault, guides: 'x/', items: [{ id: 'source-type', isOn: false }] }; };
    const p = open({ project: many, controls: may(many), recent: written, conventions, change: { status: 'done' } });
    await settle();
    await go(p, 'tab-secondary');
    p.click(at(p, 'rights-toggle-cave'));
    p.click(at(p, 'tier-writable'));
    await go(p, 'rights-confirm');
    assert.deepEqual(lastChange(p), { action: 'rights', value: 'writable', vault: 'cave', reading: 'lecture-1', language: 'fr' });
    assert.equal(at(p, 'tier-writable'), null, 'folded once done');
    await go(p, 'conventions-jardin');
    assert.deepEqual(asked, [{ vault: 'jardin' }]);
    assert.equal(p.document.querySelector('.tile h2').textContent, 'jardin');
    turn(p, 'source-type');
    await settle();
    assert.deepEqual(lastChange(p), { action: 'convention', value: 'source-type', isOn: true, vault: 'jardin', reading: 'lecture-1', language: 'fr' });
    await go(p, 'back');
    assert.equal(p.document.querySelectorAll('.tile').length, 3);
  });

  test('Add or remove, then Access and search: ticked, moved at once, each sent once, and the page stays', async () => {
    const p = open({ project: many, controls: may(many, { candidates: [{ name: '<i>libre</i>', kind: 'local', isReadOnly: false }, { name: 'normes', kind: 'remote', isReadOnly: true }] }), recent: written, change: { status: 'done' } });
    await settle();
    await go(p, 'tab-secondary');
    p.click(at(p, 'part-link'));
    assert.equal(at(p, 'part-link').getAttribute('aria-current'), 'true');
    assert.equal(at(p, 'part-vaults').getAttribute('aria-current'), null);
    assert.equal(p.document.querySelector('#screen i'), null);
    const tick = (id) => { const box = at(p, id); box.checked = !box.checked; box.dispatchEvent(new p.window.Event('change')); };
    // Nothing ticked: said, and nothing sent.
    p.click(at(p, 'move-right'));
    assert.match(p.document.getElementById('screen').textContent, /Coche d’abord un vault parmi les vaults disponibles/);
    assert.equal(lastChange(p), undefined);
    assert.equal(at(p, 'move-right').getAttribute('aria-label'), 'Ajouter les vaults cochés');
    tick('tick-left-normes');
    tick('tick-left-<i>libre</i>');
    assert.equal(at(p, 'tick-left-normes').checked, true);
    // The search narrows the left list alone, and what is out of sight does not go.
    const search = (said) => { const field = at(p, 'find'); field.value = said; field.dispatchEvent(new p.window.Event('input')); };
    search('NORM');
    assert.deepEqual(['tick-left-<i>libre</i>', 'tick-right-cave'].map((id) => Boolean(at(p, id))), [false, true]);
    assert.equal(at(p, 'find').value, 'NORM');
    search('');
    await go(p, 'move-right');
    assert.deepEqual([lastChange(p).action, lastChange(p).value, lastChange(p).more], ['add', '<i>libre</i>', ['normes']]);
    assert.ok(at(p, 'sheet-link'));
    assert.equal(at(p, 'tick-left-normes').checked, false);
    tick('tick-right-cave');
    await go(p, 'move-left');
    assert.deepEqual([lastChange(p).action, lastChange(p).value, lastChange(p).more], ['remove', 'cave', undefined]);
    p.click(at(p, 'part-access'));
    const never = at(p, 'search-never');
    never.checked = true;
    never.dispatchEvent(new p.window.Event('change'));
    // The mark follows the router's answer, not the press.
    assert.equal(at(p, 'search-never').checked, false);
    await settle();
    assert.deepEqual([lastChange(p).action, lastChange(p).value], ['search', 'never']);
  });

  test('while a change waits for its answer, no page takes its place: it is sent once; the page shown, pressed again, keeps its ticks and its search', async () => {
    let answer;
    const p = open({ project: many, controls: may(many, { candidates: ['cuisine', 'normes'].map((name) => ({ name, kind: 'local', isReadOnly: false })) }), recent: written, change: () => new Promise((r) => { answer = r; }) });
    await settle();
    await go(p, 'tab-secondary');
    p.click(at(p, 'part-link'));
    const tick = (id) => { const box = at(p, id); box.checked = !box.checked; box.dispatchEvent(new p.window.Event('change')); };
    at(p, 'find').value = 'cui';
    at(p, 'find').dispatchEvent(new p.window.Event('input'));
    tick('tick-left-cuisine');
    p.click(at(p, 'part-link'));
    assert.deepEqual([at(p, 'find').value, at(p, 'tick-left-cuisine').checked, at(p, 'tick-left-normes')], ['cui', true, null]);
    await go(p, 'move-right');
    assert.deepEqual(['part-vaults', 'part-access', 'move-right', 'tick-left-cuisine'].map((id) => at(p, id).disabled), [true, true, true, true]);
    for (const id of ['part-link', 'part-access', 'part-vaults', 'move-right']) p.click(at(p, id));
    assert.ok(at(p, 'sheet-link'));
    assert.equal(p.calls().filter((c) => c.name === 'change_panel_setting').length, 1);
    answer({ status: 'declined' });
    await settle();
    assert.equal(at(p, 'tick-left-cuisine').checked, true);
    // Another page and back: the search is over, and the field says so.
    p.click(at(p, 'part-access'));
    p.click(at(p, 'part-link'));
    assert.deepEqual([at(p, 'find').value, Boolean(at(p, 'tick-left-normes'))], ['', true]);
  });

  test('a check asked before the panel was hidden says nothing after the return, and does not end the new one', async () => {
    const late = [];
    const p = open({ project: many, controls: may(many), recent: written, states: () => new Promise((r) => { late.push(r); }) });
    await settle();
    await go(p, 'tab-secondary');
    p.click(at(p, 'check'));
    await settle();
    p.turn(true);
    p.turn(false);
    await settle();
    p.click(at(p, 'check'));
    await settle();
    late[0]({ status: 'found', at: '2026-12-28T10:00:00.000Z', vaults: [{ name: 'jardin', state: 'open' }, { name: 'cave', state: 'open' }] });
    await settle();
    assert.equal(at(p, 'check').disabled, true, 'the second one is still on its way');
    assert.equal(p.document.querySelectorAll('.tile .dot.ok').length, 0);
    late[1]({ status: 'found', at: '2026-12-28T10:01:00.000Z', vaults: [{ name: 'jardin', state: 'open' }] });
    await settle();
    assert.equal(at(p, 'check').disabled, false);
    assert.equal(p.document.querySelectorAll('.tile .dot.ok').length, 1);
  });

  test('another family vault while a change is on its way: said of the former one, whose conventions are not read again', async () => {
    for (const isPrimary of [false, true]) {
      const other = (name) => vault({ name, role: 'secondary', family: true });
      const first = isPrimary ? known([vault({ name: 'foyer', family: true })]) : known([vault(), other('foyer')]);
      const state = { project: first };
      let end;
      const p = open({ project: () => state.project, controls: () => may(state.project), conventions: () => ({ ...rules(), vault: 'foyer' }), change: () => new Promise((r) => { end = r; }) });
      await settle();
      await go(p, 'tab-family');
      p.click(button(p, 'Conventions'));
      await settle();
      const asked = () => p.calls().filter((c) => c.name === 'read_panel_conventions').length;
      const count = asked();
      assert.equal(count, 1);
      turn(p, 'source-type');
      state.project = known([vault({ name: isPrimary ? 'foyer' : 'comete' }), other('cercle')]);
      end({ status: 'done' });
      await settle();
      assert.match(p.text('screen'), /cercle/);
      assert.match(p.text('screen'), /foyer : C’est changé/);
      assert.equal(asked(), count);
    }
  });

  test('the family’s tab gone while it is in sight: the doors of the primary’s tile, drawn in its place, still open', async () => {
    const state = { project: known([vault(), vault({ name: 'foyer', role: 'secondary', family: true })]) };
    const p = open({ project: () => state.project, controls: () => may(state.project, { hidesFamily: true }), conventions: rules() });
    await settle();
    await go(p, 'tab-family');
    assert.match(p.text('screen'), /foyer/);
    state.project = known([vault()]);
    p.turn(true);
    p.turn(false);
    await settle();
    assert.equal(at(p, 'tab-family')?.hidden ?? true, true);
    p.click(button(p, 'Conventions'));
    await settle();
    assert.equal(cards(p).length, 4);
    assert.equal(p.calls().filter((c) => c.name === 'read_panel_conventions').length, 1);
  });

  test('a check whose tab was left ends without a word on the change asked since', async () => {
    for (const fails of [false, true]) {
      let end;
      const p = open({ project: many, controls: may(many), recent: written, change: () => ({ status: 'done' }), states: () => new Promise((r, no) => { end = () => (fails ? no(new Error('lost')) : r({ status: 'found', at: '2026-12-28T10:00:00.000Z', vaults: [{ name: 'jardin', state: 'open' }] })); }) });
      await settle();
      await go(p, 'tab-secondary');
      p.click(at(p, 'check'));
      await settle();
      await go(p, 'tab-main');
      give(p, 'writable');
      await settle();
      assert.match(p.text('screen'), /C’est changé/);
      end();
      await settle();
      assert.match(p.text('screen'), /C’est changé/);
      assert.doesNotMatch(p.text('screen'), /n’a pas pu être vérifié/);
    }
  });

  test('Secondary left while its vaults were being read: the next ones are not asked', async () => {
    let release;
    const p = open({ project: many, controls: may(many), recent: (params) => (params.arguments.vault === 'jardin' ? new Promise((r) => { release = () => r(written(params)); }) : written(params)) });
    await settle();
    await go(p, 'tab-secondary');
    await go(p, 'tab-main');
    release();
    await settle();
    assert.ok(!readings(p).includes('cave'));
  });

  test('the server\'s memory: asked in that tab alone, drawn only when it was measured', async () => {
    const measured = { status: 'measured', totalBytes: 8 * 1024 ** 3, usedBytes: 6 * 1024 ** 3, availableBytes: 2 * 1024 ** 3, low: false };
    const p = open({ project: many, controls: may(many), recent: written, memory: measured });
    await settle();
    assert.ok(!p.calls().some((c) => c.name === 'read_server_memory'));
    await go(p, 'tab-secondary');
    assert.equal(p.document.querySelector('[role=meter]').getAttribute('aria-valuenow'), '75');
    const none = open({ project: many, controls: may(many), recent: written });
    await settle();
    await go(none, 'tab-secondary');
    assert.equal(none.document.querySelector('[role=meter]'), null);
  });

  test('a page of help the application does not open: its address is said, to copy; gone once one opens or the tab is left', async () => {
    const address = `${HOOK_GUIDES}14-guide-des-hooks.md#wiki-autocommit`;
    let answer = () => ({ isError: true });
    const p = open({ project: both, controls: may(both), linking: () => answer(), capabilities: { serverTools: {}, openLinks: {} } });
    await settle();
    await go(p, 'workspace-open');
    await go(p, 'part-hooks');
    const ask = async () => { guide(p, 'wiki-autocommit'); await settle(); };
    const said = () => p.document.querySelector('#screen .warning')?.textContent ?? null;
    const closed = `La page ne s’est pas ouverte. Copie son adresse dans ton navigateur : ${address}`;
    await ask();
    assert.equal(said(), closed);
    // A reading of the settings leaves it there.
    p.fire(AGAIN_MS);
    await settle();
    assert.equal(said(), closed);
    // Nor does a help folded, or unfolded.
    for (const _ of [1, 2]) { await go(p, 'fold-wiki-autocommit'); assert.equal(said(), closed); }
    answer = () => ({});
    await ask();
    assert.equal(said(), null);
    // Refused outright, as isError says it.
    answer = () => { throw new Error('no'); };
    await ask();
    assert.equal(said(), closed);
    await go(p, 'leave');
    assert.equal(said(), null);
    // No answer yet: it may be asking the person, and that is not called a failure.
    await go(p, 'workspace-open');
    await go(p, 'part-hooks');
    answer = () => new Promise(() => {});
    await ask();
    p.fire(ANSWER_MS);
    await settle();
    assert.equal(said(), `L’application n’a pas dit si la page s’est ouverte. Si tu ne la vois pas, copie son adresse dans ton navigateur : ${address}`);
    // Accepted at last, or refused: that answer is still heard.
    for (const [isError, then] of [[false, null], [true, closed]]) {
      let accept;
      answer = () => new Promise((r) => { accept = () => r({ isError }); });
      await ask();
      // Every wait of that length ends, the request's own included if it had one.
      while ([...p.timers.values()].some((one) => one.ms === ANSWER_MS)) p.fire(ANSWER_MS);
      await settle();
      assert.match(said(), /n’a pas dit/);
      accept();
      await settle();
      assert.equal(said(), then);
    }
    // Late, and the tab was left: nothing is said in the next one.
    await go(p, 'leave');
    await go(p, 'workspace-open');
    await go(p, 'part-hooks');
    let end;
    answer = () => new Promise((r) => { end = () => r({ isError: true }); });
    await ask();
    await go(p, 'leave');
    // Nor in the same page, come back to.
    await go(p, 'workspace-open');
    await go(p, 'part-hooks');
    end();
    await settle();
    assert.equal(said(), null);
  });

  test('a help page that fails late takes nothing from how a change ended, and is not said once its page is closed', async () => {
    for (const [status, ended] of [['unsure', /Vérifie les réglages avant de recommencer\./], ['done', /C’est changé\./]]) {
      let fail;
      const p = open({ project: both, controls: may(both), conventions: { status: 'found', vault: 'comete', guides: 'https://example.invalid/guides/', items: ['source-type', 'languages'].map((id) => ({ id, isOn: false })) }, change: { status }, linking: () => new Promise((r) => { fail = () => r({ isError: true }); }), capabilities: { serverTools: {}, openLinks: {} } });
      await settle();
      await go(p, 'door-conventions');
      guide(p, 'source-type');
      turn(p, 'source-type');
      await settle();
      assert.match(p.text('screen'), ended);
      fail();
      await settle();
      assert.match(p.text('screen'), ended);
      assert.match(p.text('screen'), /La page ne s’est pas ouverte\. Copie son adresse dans ton navigateur : https:\/\/example\.invalid\/guides\//);
      assert.doesNotMatch(p.text('screen'), /Détail technique/);
      // Asked again: the former address goes at once. Then the page is closed before the answer.
      guide(p, 'source-type');
      assert.doesNotMatch(p.text('screen'), /ne s’est pas ouverte/);
      assert.match(p.text('screen'), ended);
      await go(p, 'back');
      fail();
      await settle();
      assert.doesNotMatch(p.text('screen'), /ne s’est pas ouverte/);
    }
  });

  test('a page closed by a mere refresh takes its help with it, already said or still awaited, and for good', async () => {
    const closes = {
      'vault paused': (p) => { p.facts.project = { ...both, vaults: both.vaults.map((v) => (v.name === 'jardin' ? { ...v, paused: true } : v)) }; },
      'principal vault only': (p) => { p.facts.project = { ...both, vaults: both.vaults.map((v) => (v.role === 'primary' ? { ...v, exclusive: true } : v)) }; },
    };
    for (const [name, close] of Object.entries(closes)) for (const isSaid of [true, false]) {
      const of = `${name}, ${isSaid ? 'said' : 'awaited'}`;
      let fail;
      const p = open({ project: both, controls: may(both), conventions: { status: 'found', vault: 'jardin', guides: 'https://example.invalid/guides/', items: [{ id: 'source-type', isOn: false }] }, capabilities: { serverTools: {}, openLinks: {} }, linking: () => new Promise((resolve) => { fail = () => resolve({ isError: true }); }) });
      await settle();
      p.click(at(p, 'tab-secondary'));
      await go(p, 'conventions-jardin');
      guide(p, 'source-type');
      if (isSaid) {
        fail();
        await settle();
        assert.match(p.text('screen'), /ne s’est pas ouverte/, of);
      }
      const read = async (change) => {
        change(p);
        p.facts.controls = may(p.facts.project);
        p.fire(AGAIN_MS);
        await settle();
      };
      await read(close);
      // Counted: a whole page printed by a failed comparison exhausts the memory.
      assert.equal(cards(p).length, 0, of);
      assert.doesNotMatch(p.text('screen'), /ne s’est pas ouverte/, of);
      await read(() => { p.facts.project = both; });
      assert.equal(cards(p).length, 2, of);
      if (!isSaid) fail();
      await settle();
      assert.doesNotMatch(p.text('screen'), /ne s’est pas ouverte/, of);
    }
  });

  test('Workspace: the number of files, the hidden tab, and Claude\'s automations to read only', async () => {
    const p = open({ project: both, controls: may(both), change: { status: 'done' }, capabilities: { serverTools: {}, openLinks: {} } });
    await settle();
    p.click(at(p, 'workspace-open'));
    const count = at(p, 'count-secondary');
    for (const [typed, sent] of [['5', 'secondary:5'], ['1000', 'secondary:100'], ['-4', 'secondary:1']]) {
      const field = at(p, 'count-secondary');
      field.value = typed;
      field.dispatchEvent(new p.window.Event('change'));
      await settle();
      assert.deepEqual([lastChange(p).action, lastChange(p).value], ['count', sent]);
    }
    assert.equal(count.value, '3');
    const sentBefore = p.calls().filter((c) => c.name === 'change_panel_setting').length;
    const field = at(p, 'count-secondary');
    field.value = 'abc';
    field.dispatchEvent(new p.window.Event('change'));
    assert.equal(p.calls().filter((c) => c.name === 'change_panel_setting').length, sentBefore);
    await go(p, 'part-hooks');
    assert.deepEqual(['hot-cache-load', 'wiki-autocommit'].map((id) => stateOf(p, id)), ['Toujours activé -', 'Désactivé -']);
    assert.match(p.text('screen'), /ne tournent pas dans cette application/);
    // Each leads to its own section of the guide.
    guide(p, 'wiki-autocommit');
    assert.equal(p.sent.filter((m) => m.method === 'ui/open-link').at(-1).params.url, `${HOOK_GUIDES}14-guide-des-hooks.md#wiki-autocommit`);
    await go(p, 'part-workspace');
    at(p, 'family-hide').dispatchEvent(new p.window.Event('change'));
    await settle();
    assert.deepEqual([lastChange(p).action, lastChange(p).value], ['family-tab', 'hidden']);
    p.facts.controls = may(both, { hidesFamily: true });
    p.fire(AGAIN_MS);
    await settle();
    p.click(at(p, 'leave'));
    assert.deepEqual([...p.document.querySelectorAll('#tabs button')].filter((b) => !b.hidden).map((b) => b.id), ['tab-main', 'tab-secondary']);
    p.click(at(p, 'workspace-open'));
    await go(p, 'part-admin');
    assert.match(p.text('screen'), /ne demande jamais une adresse ou une clé/);
    assert.equal(p.document.querySelectorAll('#screen input').length, 0);
    p.click(at(p, 'part-workspace'));
    assert.ok(at(p, 'count-secondary'));
  });

  test('follows the application\'s look, and refuses any other property', async () => {
    const p = open({ context: { locale: 'fr', theme: 'dark', styles: { variables: { '--color-text-primary': '#abc', '--tile': 'red', color: 'red' } } } });
    await settle();
    const { style } = p.document.documentElement;
    assert.deepEqual([style.getPropertyValue('color-scheme'), style.getPropertyValue('--color-text-primary')], ['dark', '#abc']);
    assert.ok(!style.getPropertyValue('--tile') && !style.getPropertyValue('color'));
    p.say({ method: 'ui/notifications/host-context-changed', params: { locale: 'en-GB', theme: 'light' } });
    assert.equal(p.text('title'), 'Memory');
    assert.equal(style.getPropertyValue('color-scheme'), 'light');
  });

  test('hears the application only, and stops when it is told to', async () => {
    let give;
    const p = open({ recent: () => new Promise((r) => { give = r; }) });
    await settle();
    p.say({ method: 'ui/notifications/host-context-changed', params: { locale: 'en' } }, {});
    p.say({ method: 'ui/resource-teardown', id: 7 }, {});
    assert.equal(p.text('title'), 'Gestion de la mémoire');
    p.say({ method: 'ui/resource-teardown', id: 'end' });
    assert.deepEqual(p.sent.at(-1), { jsonrpc: '2.0', id: 'end', result: {}, target: '*' });
    const count = p.sent.length;
    give(files('wiki/late.md'));
    await settle();
    p.turn(false);
    await settle();
    assert.equal(p.sent.length, count);
    assert.doesNotMatch(p.text('screen'), /late/);
    assert.ok(![...p.timers.values()].some((one) => one.ms === AGAIN_MS));
  });
});

test('told to stop while it is at rest, the page asks nothing more', async () => {
  const p = open();
  await settle();
  p.say({ method: 'ui/resource-teardown', id: 'end' });
  assert.equal(p.timers.size, 0);
  const count = p.sent.length;
  p.turn(false);
  await settle();
  assert.equal(p.sent.length, count);
});

describe('the panel server', () => {
  const UI = { extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: [PAGE_TYPE] } } };
  const READINGS = ['read_panel_state', 'read_project_resume', 'read_recent_files', 'read_server_memory'];

  async function connect(t, capabilities, name = 'test') {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'memory-page-'));
    const client = new Client({ name, version: '1' }, { capabilities });
    t.after(async () => { await client.close(); fs.rmSync(home, { recursive: true, force: true }); });
    await client.connect(new StdioClientTransport({
      command: process.execPath,
      args: [fileURLToPath(new URL('../bin/obsidian-mcp-router.mjs', import.meta.url)), '--panel-project', 'unknown'],
      env: { ...process.env, HOME: home, USERPROFILE: home, HOMEDRIVE: '', HOMEPATH: home, OBSIDIAN_ROUTER_CONFIG: path.join(home, 'config.json') },
      stderr: 'ignore',
    }));
    return client;
  }

  test('hands the page to an application that shows panels', async (t) => {
    const client = await connect(t, UI);
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map((one) => one.name), [...READINGS, 'open_memory_panel']);
    const opening = tools.at(-1);
    assert.equal(opening.annotations.readOnlyHint, true);
    assert.deepEqual(opening._meta, { ui: { visibility: ['app'], resourceUri: uri }, 'openai/ui': { entrypoints: [{ type: 'thread' }] } });
    assert.deepEqual((await client.listResources()).resources.map((r) => [r.uri, r.mimeType]), [[uri, PAGE_TYPE]]);
    const { contents: [page] } = await client.readResource({ uri });
    assert.equal(page.text, html);
    assert.equal(page.mimeType, PAGE_TYPE);
    assert.deepEqual(page._meta, { ui: { csp: { connectDomains: [], resourceDomains: [], frameDomains: [], baseUriDomains: [] } } });
    await assert.rejects(client.readResource({ uri: 'ui://obsidian-mcp-router/other.html' }), /no such resource/);
    const answer = await client.callTool({ name: 'open_memory_panel', arguments: {} });
    assert.deepEqual(answer, { content: [{ type: 'text', text: 'Nothing to report: the application opens the panel itself, for the person.' }] });
    assert.equal((await client.callTool({ name: 'open_memory_panel', arguments: { project: 'x' } })).isError, true);
  });

  test('hands it too to the connection of ChatGPT that lists what can be opened, and announces nothing', async (t) => {
    const client = await connect(t, {}, 'codex-mcp-client');
    assert.ok((await client.listTools()).tools.some((tool) => tool.name === 'open_memory_panel'));
    const { resources } = await client.listResources();
    assert.match((await client.readResource({ uri: resources[0].uri })).contents[0].text, /^<!doctype html>/i);
    // What it says of itself goes before its name.
    const other = await connect(t, { extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: ['text/other'] } } }, 'codex-mcp-client');
    assert.equal((await other.listTools()).tools.length, 4);
  });

  test('answers a method it has not as any server without resources, to one that does not', async (t) => {
    const client = await connect(t, {});
    for (const method of ['resources/list', 'resources/templates/list', 'resources/read']) {
      const said = await client.request({ method, params: {} }, ResultSchema).then(() => null, (e) => [e.code, e.message]);
      const none = await client.request({ method: 'no/such', params: {} }, ResultSchema).then(() => null, (e) => [e.code, e.message]);
      assert.equal(said[0], -32601);
      assert.deepEqual(said, none, method);
    }
  });

  test('offers nothing new to one that does not', async (t) => {
    for (const capabilities of [{}, { extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: ['text/html'] } } }]) {
      const client = await connect(t, capabilities);
      assert.deepEqual(Object.keys(client.getServerCapabilities()), ['tools']);
      assert.deepEqual((await client.listTools()).tools.map((one) => one.name), READINGS);
      assert.equal((await client.callTool({ name: 'open_memory_panel', arguments: {} })).isError, true);
    }
  });
});
