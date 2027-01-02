/**
 * What the memory panel of another application may do with the OTHER vaults of a
 * project: pause, rights, link, unlink, how far the assistant goes, open, and
 * ask whether they answer. On a fictional config in a temporary folder; no
 * vault is contacted, no application started.
 */
import { after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { run } from '../scripts/panel-project.mjs';
import { applyChange, checkChange, prepareChange, readControls } from '../src/helpers/panel-actions.mjs';
import { askable, panelConventionsSource, readInstallationId, listPanelProjects } from '../src/helpers/panel-projects.mjs';
import { readPanelSettings } from '../src/helpers/panel-settings.mjs';
import { applyOpening, readPanelStates } from '../src/helpers/panel-states.mjs';
import { canonicalWorkspaceKey } from '../src/helpers/workspace-bindings.mjs';
import { pageWords } from '../src/memory-page/page.mjs';

const t = pageWords('fr');
const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'panel-secondary-')));
const home = path.join(root, 'home');
const appData = path.join(home, 'AppData', 'Roaming');
for (const name of ['HOME', 'USERPROFILE']) process.env[name] = home;
process.env.HOMEDRIVE = path.parse(home).root.slice(0, 2);
process.env.HOMEPATH = home.slice(2);
process.env.APPDATA = appData;
process.env.XDG_CONFIG_HOME = path.join(home, '.config');
after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

/** Obsidian's own list of folders, where this platform keeps it. */
const registry = process.platform === 'win32' ? path.join(appData, 'obsidian')
  : process.platform === 'darwin' ? path.join(home, 'Library', 'Application Support', 'obsidian') : path.join(home, '.config', 'obsidian');
fs.mkdirSync(registry, { recursive: true });
const listed = (folders) => fs.writeFileSync(path.join(registry, 'obsidian.json'),
  JSON.stringify({ vaults: Object.fromEntries(folders.map((folder, i) => [`id${i}`, { path: folder }])) }));
listed([]);

const remote = (name, more = {}) => ({ name, baseUrl: `https://${name}.invalid`, apiKey: `fictional-${name}`, ...more });
let serial = 0;

function place({ also = ['jardin', 'verrou', 'pause'], bound = {}, right = 'actions', extra = {}, edit = () => {} } = {}) {
  serial += 1;
  const dir = path.join(root, `p${serial}`);
  const ws = path.join(dir, 'projet');
  fs.mkdirSync(ws, { recursive: true });
  const configPath = path.join(dir, 'config.json');
  const key = canonicalWorkspaceKey(ws);
  const write = (cfg) => fs.writeFileSync(configPath, JSON.stringify(cfg, null, 2));
  const read = () => JSON.parse(fs.readFileSync(configPath, 'utf8'));
  const cfg = {
    portRegistry: {}, vaultNames: {},
    remoteVaults: ['atelier', 'jardin', 'verrou', 'pause', 'ailleurs', 'foyer'].map((name) => remote(name)),
    familyAccess: { vault: 'foyer', allowWorkspaceActivation: true, activeWorkspaces: [] },
    workspaceBindings: { [key]: { vault: 'atelier', also, locked: false, confirmedAt: '2026-01-01', confirmedVia: 'test', alsoLocked: ['verrou'], alsoPaused: ['pause'], ...bound } },
    ...extra,
  };
  edit(cfg, { dir, key });
  write(cfg);
  const owner = (...args) => run(args, configPath);
  const { id } = owner('allow', '--workspace', ws, '--label', 'Projet Comète');
  owner('allow-actions', '--project', id, '--app', 'chatgpt');
  if (right === 'linking') owner('allow-linking', '--project', id, '--app', 'chatgpt');
  const server = { project: id, configPath, application: 'chatgpt' };
  const seal = () => readControls(server).seal;
  return {
    dir, ws, key, id, read, write, owner, server, configPath, seal,
    entry: () => read().workspaceBindings[key],
    said: () => readControls(server).said.controls,
    shown: (name) => readControls(server).said.controls.project.vaults.find((v) => v.name === name) ?? null,
    grant: () => listPanelProjects(read(), { installation: readInstallationId() }).find((p) => p.id === id),
    question: (change) => prepareChange(server, change, seal(), t),
    go: (change, given = seal()) => applyChange(server, change, given).status,
  };
}

const pause = (value, isOn) => ({ action: 'pause', value, isOn });
const of = (action) => (value) => ({ action, value });
const [add, remove, reach, search, count, open] = ['add', 'remove', 'reach', 'search', 'count', 'open'].map(of);
const rightsIn = (vault, value) => ({ action: 'rights', value, vault });

describe('the shapes', () => {
  test('are a closed list, each with its own parts', () => {
    for (const change of [pause('jardin', true), add('jardin'), remove('jardin'), reach('primary'), search('never'), count('primary:1'), count('family:100'),
      open('jardin'), rightsIn('jardin', 'soft'), { ...add('jardin'), more: ['cave'] }, { ...remove('jardin'), more: ['cave', 'pause'] }, { action: 'family-tab', value: 'hidden' }, { action: 'family', value: 'off' }]) assert.deepEqual(checkChange(change), change);
    for (const bad of [{ action: 'pause', value: 'jardin' }, add(''), { ...add('jardin'), isOn: true }, { ...add('jardin'), more: [] }, { ...add('jardin'), more: 'cave' }, { ...add('jardin'), more: [''] }, { ...pause('jardin', true), more: ['cave'] },
      { ...add('jardin'), more: Array.from({ length: 201 }, (_, i) => `v${i}`) }, reach('all'), search('yes'), count('primary:0'), count('primary:101'),
      count('primary:1.5'), count('other:3'), count('primary:03'), rightsIn('', 'soft'),
      // Claude's own: never asked for by another application.
      { action: 'family', value: 'on' }, { action: 'family-vault', value: 'jardin' }, { action: 'hook', value: 'wiki-autocommit', isOn: true }]) {
      assert.equal(checkChange(bad), null, JSON.stringify(bad));
    }
  });
});

describe('a secondary', () => {
  test('paused after a question, a limit to it may be lost, then taken back, with the rights it had', () => {
    const p = place({ bound: { alsoWritable: ['jardin'] } });
    assert.match(p.question(pause('jardin', true)).question.title, /« jardin » en pause/);
    assert.equal(p.go(pause('jardin', true)), 'done');
    assert.deepEqual([...p.entry().alsoPaused].sort(), ['jardin', 'pause']);
    assert.match(p.question(pause('jardin', false)).question.title, /Reprendre « jardin »/);
    assert.equal(p.go(pause('jardin', false)), 'done');
    assert.deepEqual([p.entry().alsoPaused, p.entry().alsoWritable, p.entry().alsoLocked], [['pause'], ['jardin'], ['verrou']]);
    assert.equal(p.go(pause('jardin', false)), 'refused', 'not paused');
  });

  test('its rights change alone', () => {
    const p = place();
    assert.equal(p.go(rightsIn('jardin', 'locked')), 'done');
    assert.deepEqual([...p.entry().alsoLocked].sort(), ['jardin', 'verrou']);
    assert.match(p.question(rightsIn('jardin', 'writable')).question.title, /« jardin »/);
    assert.equal(p.go(rightsIn('jardin', 'writable')), 'done');
    assert.deepEqual([p.entry().alsoLocked, p.entry().alsoWritable, p.entry().primaryTier], [['verrou'], ['jardin'], undefined]);
    assert.equal(p.go(rightsIn('jardin', 'soft')), 'done');
    assert.ok(!(p.entry().alsoWritable ?? []).includes('jardin'));
    assert.equal(p.go(rightsIn('ailleurs', 'soft')), 'refused', 'not one of this project');
  });

  test('rights written for the whole computer are said, and not offered', () => {
    const p = place({ extra: { alsoLocked: ['jardin'] } });
    assert.deepEqual(p.said().fixed, ['jardin']);
    assert.equal(p.go(rightsIn('jardin', 'writable')), 'refused');
  });

  test('unlinked: the vault, its registration and the hidden link stay', () => {
    const p = place({ also: ['jardin', 'verrou', 'foyer'] });
    const { remoteVaults } = p.read();
    assert.match(p.question(remove('jardin')).question.lines[0], /ses notes ne sont pas effacés/);
    assert.equal(p.go(remove('jardin')), 'done');
    assert.deepEqual(p.entry().also, ['verrou', 'foyer']);
    assert.deepEqual(p.read().remoteVaults, remoteVaults);
    assert.equal(p.shown('jardin'), null);
    for (const name of ['atelier', 'foyer', 'ailleurs']) assert.equal(p.go(remove(name)), 'refused', name);
  });
});

describe('another vault linked from the panel', () => {
  test('changing the project does not tell the names of the others: that is allowed apart', () => {
    const p = place();
    assert.equal(p.said().candidates, null);
    assert.ok(!JSON.stringify(p.said()).includes('ailleurs'));
    assert.equal(p.go(add('ailleurs')), 'refused');
    // Nor does a star tell one of them.
    const starred = place({ extra: { panelSettings: { version: 1, workspaces: {}, favourites: ['ailleurs', 'jardin'] } } });
    assert.deepEqual(starred.said().favourites, ['jardin']);
    assert.ok(!JSON.stringify(starred.said()).includes('ailleurs'));
    // Only on top of the first, for the same application.
    assert.throws(() => p.owner('allow-linking', '--project', p.id, '--app', 'hermes'), /allow-actions/);
    p.owner('allow-linking', '--project', p.id, '--app', 'chatgpt');
    assert.deepEqual(p.said().candidates, [{ name: 'ailleurs', kind: 'remote', isReadOnly: false }]);
    p.owner('revoke-actions', '--project', p.id, '--app', 'chatgpt');
    p.owner('allow-actions', '--project', p.id, '--app', 'chatgpt');
    assert.equal(p.said().candidates, null, 'withdrawn with it');
  });

  test('never offers the family vault, under any name, nor one that is off or would be writable at once', () => {
    const p = place({
      right: 'linking',
      extra: {
        remoteVaults: [...['atelier', 'jardin', 'verrou', 'pause', 'ailleurs', 'foyer', 'libre'].map((n) => remote(n)),
          remote('double', { baseUrl: 'https://foyer.invalid' }), remote('coupe', { enabled: false })],
        alsoWritable: ['libre'],
      },
    });
    assert.deepEqual(p.said().candidates.map((v) => v.name), ['ailleurs']);
    for (const name of ['foyer', 'double', 'coupe', 'libre', 'inconnu', 'jardin', 'atelier']) assert.equal(p.go(add(name)), 'refused', name);
  });

  test('in both lists of the computer, the strictest holds: offered, read-only', () => {
    const p = place({ right: 'linking', extra: { alsoWritable: ['ailleurs'], alsoLocked: ['ailleurs'] } });
    assert.deepEqual(p.said().candidates.map((v) => [v.name, v.isReadOnly]), [['ailleurs', true]]);
  });

  test('shows that one alone, and asks for agreement before writing in it', () => {
    const p = place({ right: 'linking' });
    p.edit = null;
    const { lines } = p.question(add('ailleurs')).question;
    assert.match(lines.join(' '), /ton accord à chaque fois.*chaque application autorisée/);
    // Linked by someone else meanwhile, and not allowed: it stays out.
    const cfg = p.read(); cfg.remoteVaults.push(remote('grenier')); cfg.workspaceBindings[p.key].also.push('grenier'); p.write(cfg);
    assert.equal(p.go(add('ailleurs')), 'done');
    assert.deepEqual(p.entry().also, ['jardin', 'verrou', 'pause', 'grenier', 'ailleurs']);
    assert.equal(p.shown('ailleurs').writeTier, 'soft');
    assert.equal(p.shown('grenier'), null);
    assert.deepEqual([p.grant().recent ?? [], p.grant().conventions ?? []], [[], []]);
  });

  test('several at once: one question that names them, one write; refused whole when one may not go', () => {
    const p = place({ right: 'linking', edit: (cfg) => { cfg.remoteVaults.push(remote('normes')); cfg.alsoLocked = ['normes']; } });
    const both = { ...add('ailleurs'), more: ['normes'] };
    const { title, lines } = p.question(both).question;
    assert.match(title, /ces 2 vaults/);
    assert.match(lines.join('\n'), /« ailleurs », « normes »/);
    assert.match(lines.join('\n'), /Exception, en lecture seule : « normes »/);
    const before = p.entry();
    for (const bad of [{ ...add('ailleurs'), more: ['jardin'] }, { ...add('ailleurs'), more: ['foyer'] }, { ...add('ailleurs'), more: ['ailleurs'] }]) assert.equal(p.go(bad), 'refused', JSON.stringify(bad));
    assert.deepEqual(p.entry(), before);
    assert.equal(p.go(both), 'done');
    assert.deepEqual(p.entry().also, ['jardin', 'verrou', 'pause', 'ailleurs', 'normes']);
    assert.deepEqual(['ailleurs', 'normes'].map((name) => p.shown(name)?.writeTier), ['soft', 'locked']);
    // Taken away together: the one left keeps its place, and nothing of theirs stays.
    assert.equal(p.go({ ...remove('ailleurs'), more: ['verrou', 'pause'] }), 'done');
    assert.deepEqual([p.entry().also, p.entry().alsoLocked ?? [], p.entry().alsoPaused ?? []], [['jardin', 'normes'], [], []]);
    assert.deepEqual(['ailleurs', 'verrou', 'jardin'].map((name) => Boolean(p.shown(name))), [false, false, true]);
  });

  test('the project\'s entry moved under the question, even for a vault this panel does not show: nothing is written', () => {
    const p = place({ right: 'linking' });
    const seal = p.seal();
    const cfg = p.read();
    cfg.workspaceBindings[p.key].also.push('ailleurs');
    p.write(cfg);
    const moved = p.seal();
    assert.equal(p.shown('ailleurs'), null, 'not shown here');
    assert.equal(p.go(remove('jardin'), seal), 'stale');
    // Its rights alone.
    cfg.workspaceBindings[p.key].alsoLocked = ['verrou', 'ailleurs'];
    p.write(cfg);
    assert.equal(p.go({ ...remove('jardin'), more: ['pause'] }, moved), 'stale');
    assert.deepEqual(p.entry().also, ['jardin', 'verrou', 'pause', 'ailleurs']);
  });

  test('one of them became another name of the family\'s vault under the question, by a third name: nothing is written, whatever the right', () => {
    for (const right of ['linking', 'actions']) {
      const at = path.join(os.tmpdir(), 'invented-shared-folder');
      const p = place({ right, edit: (cfg) => { cfg.remoteVaults.find((v) => v.name === 'jardin').localPath = at; } });
      const seal = p.seal();
      const cfg = p.read();
      cfg.remoteVaults.push({ ...cfg.remoteVaults.find((v) => v.name === 'foyer'), name: 'pont', localPath: at });
      p.write(cfg);
      assert.equal(p.go({ ...remove('jardin'), more: ['pause'] }, seal), 'stale', right);
      assert.equal(p.shown('jardin'), null, right);
      assert.equal(p.go(remove('jardin')), 'refused', right);
      assert.deepEqual(p.entry().also, ['jardin', 'verrou', 'pause']);
    }
  });

  test('the same by the http port the config keeps; and nothing moves while the family\'s settings cannot be read', () => {
    const folder = path.join(os.tmpdir(), 'invented-family-folder');
    const target = path.join(os.tmpdir(), 'invented-local-vault');
    for (const right of ['linking', 'actions']) {
      const p = place({ right, edit: (cfg) => {
        cfg.remoteVaults = cfg.remoteVaults.filter((v) => v.name !== 'jardin').map((v) => (v.name === 'foyer' ? { ...v, localPath: folder } : v));
        cfg.portRegistry = { ...cfg.portRegistry, [target]: { https: 32124, http: 32123 } };
        cfg.vaultNames = { ...cfg.vaultNames, [target]: 'jardin' };
      } });
      const seal = p.seal();
      const cfg = p.read();
      p.write({ ...cfg, remoteVaults: [...cfg.remoteVaults, { name: 'pont', baseUrl: 'http://127.0.0.1:32123', localPath: folder, apiKey: 'fictional-key' }] });
      // Told so now: what was asked before is asked again, and neither is offered any more.
      assert.deepEqual(p.said().settled, ['jardin'], right);
      for (const [given, status] of [[seal, 'stale'], [undefined, 'refused']]) {
        assert.equal(p.go({ ...remove('jardin'), more: ['pause'] }, given), status, right);
        for (const keepOld of [true, false]) assert.equal(p.go({ action: 'primary', value: 'jardin', keepOld }, given), status, right);
      }
      for (const familyAccess of ['foyer', { vault: 'foyer', activeWorkspaces: 'all' }]) {
        p.write({ ...cfg, familyAccess });
        assert.equal(p.go(remove('jardin'), seal), 'not-allowed', right);
      }
      p.write(cfg);
      assert.equal(p.go(remove('jardin'), seal), 'done', right);
    }
  });

  test('what had been allowed of it before does not come back when it is linked again', () => {
    const p = place({ right: 'linking' });
    p.owner('allow-recent', '--project', p.id, '--vault', 'jardin');
    p.owner('allow-conventions', '--project', p.id, '--vault', 'jardin');
    p.owner('allow-recent', '--project', p.id, '--vault', 'verrou');
    assert.equal(p.go(remove('jardin')), 'done');
    assert.equal(p.go(add('jardin')), 'done');
    assert.ok(p.shown('jardin'));
    const kept = p.read().panelProjects.projects[p.id];
    assert.deepEqual([kept.recent.map((r) => r.name), kept.conventions.map((r) => r.name)], [['verrou'], []]);
  });

  test('unlinked by something else than a panel, then linked again from one: the same', () => {
    const p = place({ right: 'linking' });
    p.owner('allow-recent', '--project', p.id, '--vault', 'jardin');
    const cfg = p.read(); cfg.workspaceBindings[p.key].also = ['verrou', 'pause']; p.write(cfg);
    assert.equal(p.read().panelProjects.projects[p.id].recent.length, 1);
    assert.equal(p.go(add('jardin')), 'done');
    assert.deepEqual(p.read().panelProjects.projects[p.id].recent, []);
  });

  test('the family vault under a name only its own files tell: a local vault served at the port of another entry', () => {
    const p = place({
      right: 'linking',
      edit(cfg, { dir }) {
        const plugin = path.join(dir, 'maison', '.obsidian', 'plugins', 'obsidian-local-rest-api');
        fs.mkdirSync(plugin, { recursive: true });
        fs.writeFileSync(path.join(plugin, 'data.json'), JSON.stringify({ port: 45100, insecurePort: 46100, enableInsecureServer: true, apiKey: 'fictional' }));
        // The config still holds the ports of before.
        cfg.portRegistry = { [path.join(dir, 'maison')]: { https: 45900, http: 46900 } };
        cfg.remoteVaults.push(remote('second', { baseUrl: 'http://localhost:46100' }));
        cfg.familyAccess.vault = 'maison';
      },
    });
    assert.ok(p.said().candidates.some((v) => v.name === 'ailleurs'));
    assert.ok(!p.said().candidates.some((v) => ['maison', 'second'].includes(v.name)));
    // At the port the config still holds, a write would refuse it: it is not offered either.
    const old = place({
      right: 'linking',
      edit(cfg, { dir }) {
        const plugin = path.join(dir, 'maison', '.obsidian', 'plugins', 'obsidian-local-rest-api');
        fs.mkdirSync(plugin, { recursive: true });
        fs.writeFileSync(path.join(plugin, 'data.json'), JSON.stringify({ port: 45100, insecurePort: 46100, enableInsecureServer: true, apiKey: 'fictional' }));
        cfg.portRegistry = { [path.join(dir, 'maison')]: { https: 45900, http: 46900 } };
        cfg.remoteVaults.push(remote('second', { baseUrl: 'http://localhost:46900' }));
        cfg.familyAccess.vault = 'maison';
      },
    });
    assert.deepEqual(old.said().candidates.map((v) => v.name).filter((name) => ['ailleurs', 'second', 'maison'].includes(name)), ['ailleurs']);
    assert.equal(old.go(add('second')), 'refused');
    assert.equal(old.go(add('ailleurs')), 'done');
    // From one to the next: another vault of this computer is served at the family's ports, and a third stands at the port the config still holds for that one.
    const chain = place({
      right: 'linking',
      edit(cfg, { dir }) {
        for (const name of ['maison', 'grange']) {
          const plugin = path.join(dir, name, '.obsidian', 'plugins', 'obsidian-local-rest-api');
          fs.mkdirSync(plugin, { recursive: true });
          fs.writeFileSync(path.join(plugin, 'data.json'), JSON.stringify({ port: 45100, insecurePort: 46100, enableInsecureServer: true, apiKey: 'fictional' }));
        }
        cfg.portRegistry = { [path.join(dir, 'maison')]: { https: 45100, http: 46100 }, [path.join(dir, 'grange')]: { https: 45111, http: 46111 } };
        cfg.remoteVaults.push(remote('second', { baseUrl: 'http://localhost:46111' }));
        cfg.familyAccess.vault = 'maison';
      },
    });
    assert.deepEqual(chain.said().candidates.map((v) => v.name).filter((name) => ['ailleurs', 'grange', 'second', 'maison'].includes(name)), ['ailleurs']);
    assert.equal(chain.go(add('second')), 'refused');
    assert.equal(chain.go(add('ailleurs')), 'done');
    // The primary told so too: not kept beside another.
    const q = place({
      right: 'linking',
      edit(cfg, { dir }) {
        cfg.portRegistry = { [path.join(dir, 'maison')]: { https: 45900, http: 46900 } };
        cfg.remoteVaults = cfg.remoteVaults.map((v) => (v.name === 'atelier' ? remote('atelier', { baseUrl: 'http://localhost:46100' }) : v));
        cfg.familyAccess.vault = 'maison';
      },
    });
    assert.equal(q.said().primaryBeside, 'soft');
    // Its port changed in its own settings since the project was allowed.
    const plugin = path.join(q.dir, 'maison', '.obsidian', 'plugins', 'obsidian-local-rest-api');
    const seal = q.seal();
    fs.mkdirSync(plugin, { recursive: true });
    fs.writeFileSync(path.join(plugin, 'data.json'), JSON.stringify({ port: 45100, insecurePort: 46100, enableInsecureServer: true, apiKey: 'fictional' }));
    assert.ok(q.shown('atelier'));
    assert.equal(q.said().primaryBeside, 'never');
    assert.equal(q.go({ action: 'primary', value: 'jardin', keepOld: true }, seal), 'stale');
    assert.equal(q.go({ action: 'primary', value: 'jardin', keepOld: true }), 'refused');
    assert.equal(q.go({ action: 'primary', value: 'jardin', keepOld: false }), 'done');
    assert.equal(p.go(add('second')), 'refused');
  });

  test('nor when it is linked again elsewhere: what was allowed of a vault goes with its link', () => {
    const p = place();
    p.owner('allow-recent', '--project', p.id, '--vault', 'jardin');
    assert.equal(p.go(remove('jardin')), 'done');
    const cfg = p.read(); cfg.workspaceBindings[p.key].also.push('jardin'); p.write(cfg);
    assert.equal(p.shown('jardin'), null);
    const kept = p.read().panelProjects.projects[p.id];
    assert.deepEqual([kept.recent, kept.grant.vaults.map((v) => v.name).includes('jardin')], [[], false]);
    // The primary replaced and not kept leaves in the same way; kept, it stays.
    assert.equal(p.go({ action: 'primary', value: 'verrou', keepOld: false }), 'refused', 'a strict one is not promoted');
    const q = place();
    assert.equal(q.go({ action: 'primary', value: 'jardin', keepOld: true }), 'done');
    assert.ok(q.shown('atelier'));
    const r = place();
    r.owner('allow-recent', '--project', r.id, '--vault', 'atelier');
    assert.equal(r.go({ action: 'primary', value: 'jardin', keepOld: false }), 'done');
    const left = r.read().panelProjects.projects[r.id];
    assert.deepEqual([left.recent, left.grant.vaults.some((v) => v.name === 'atelier')], [[], false]);
    // The family's too, read-only here: let go, it would stay in use without that right. Kept, it has it still.
    const s = place({ bound: { primaryTier: { vault: 'atelier', mode: 'locked' } }, edit: (cfg, { key }) => { cfg.familyAccess = { vault: 'atelier', allowWorkspaceActivation: true, activeWorkspaces: [key] }; } });
    assert.equal(s.go({ action: 'primary', value: 'jardin', keepOld: false }), 'refused');
    assert.equal(s.entry().vault, 'atelier');
    assert.equal(s.go({ action: 'primary', value: 'jardin', keepOld: true }), 'done');
    assert.deepEqual([s.entry().vault, s.entry().also.includes('atelier'), s.entry().alsoLocked.includes('atelier')], ['jardin', true, true]);
    // Another name of it, by the http port alone: it leaves, and is not kept.
    const o = place({ edit: (cfg, { dir }) => {
      const target = path.join(dir, 'atelier-dossier');
      cfg.portRegistry = { [target]: { https: 32124, http: 32123 } };
      cfg.vaultNames = { [target]: 'atelier' };
      cfg.remoteVaults = [...cfg.remoteVaults.filter((v) => v.name !== 'atelier').map((v) => (v.name === 'foyer' ? { ...v, localPath: path.join(dir, 'foyer-dossier') } : v))];
    } });
    assert.equal(o.said().primaryBeside, 'soft');
    const shut = o.read();
    o.write({ ...shut, remoteVaults: [...shut.remoteVaults, { name: 'pont', baseUrl: 'http://127.0.0.1:32123', localPath: path.join(o.dir, 'foyer-dossier'), apiKey: 'fictional-key' }] });
    assert.ok(o.shown('atelier'));
    assert.equal(o.said().primaryBeside, 'never');
    assert.equal(o.go({ action: 'primary', value: 'jardin', keepOld: true }), 'refused');
    assert.equal(o.go({ action: 'primary', value: 'jardin', keepOld: false }), 'done');
  });

  test('another vault behind the name since it was shown: nothing is written', () => {
    const p = place({ right: 'linking' });
    const seal = p.seal();
    const cfg = p.read(); cfg.remoteVaults.find((v) => v.name === 'ailleurs').baseUrl = 'https://autre.invalid'; p.write(cfg);
    assert.equal(p.go(add('ailleurs'), seal), 'stale');
    assert.ok(!p.entry().also.includes('ailleurs'));
  });

  test('works under a search set to never: it is the person who links', () => {
    const p = place({ right: 'linking', bound: { searchScope: 'never' } });
    assert.equal(p.go(add('ailleurs')), 'done');
    assert.equal(p.entry().searchScope, 'never');
  });
});

describe('how far the assistant goes', () => {
  test('the primary alone, then the linked ones again, after a question', () => {
    const p = place();
    assert.deepEqual(p.question(reach('primary')), { question: null });
    assert.equal(p.go(reach('primary')), 'done');
    assert.equal(p.entry().locked, true);
    assert.deepEqual(p.entry().also, ['jardin', 'verrou', 'pause']);
    assert.ok(p.question(reach('linked')).question);
    assert.equal(p.go(reach('linked')), 'done');
    assert.equal(p.entry().locked, false);
  });

  test('searching beyond: more asks, less does not', () => {
    const p = place();
    assert.equal(p.said().search, 'ask');
    assert.ok(p.question(search('auto')).question);
    assert.deepEqual(p.question(search('never')), { question: null });
    assert.equal(p.go(search('never')), 'done');
    assert.equal(p.entry().searchScope, 'never');
    assert.ok(p.question(search('ask')).question);
    assert.equal(p.go(search('ask')), 'done');
    assert.equal(p.said().search, 'ask');
  });
});

describe('what the panel shows', () => {
  test('how many files, and the Family tab: per workspace, the same for every application', () => {
    const p = place();
    assert.deepEqual([p.said().counts, p.said().hidesFamily], [{ primary: 10, secondary: 10, family: 10 }, false]);
    assert.equal(p.go(count('secondary:7')), 'done');
    assert.equal(p.go({ action: 'family-tab', value: 'hidden' }), 'done');
    assert.deepEqual([p.said().counts, p.said().hidesFamily], [{ primary: 10, secondary: 7, family: 10 }, true]);
    assert.equal(p.go(count('secondary:7')), 'refused', 'already so');
    assert.deepEqual(readPanelSettings(p.read(), path.join(p.ws, 'dessous')).counts.secondary, 10);
    assert.deepEqual(p.entry().also, ['jardin', 'verrou', 'pause']);
  });

  test('a block this version does not know reads as the defaults and is not written over', () => {
    const p = place({ extra: { panelSettings: { version: 9, theirs: true } } });
    assert.equal(p.said().counts.primary, 10);
    assert.notEqual(p.go(count('primary:5')), 'done');
    assert.deepEqual(p.read().panelSettings, { version: 9, theirs: true });
  });
});

describe('the family vault', () => {
  test('chosen or not, not in use here: the two are answered in the same words', () => {
    const chosen = place();
    const none = place({ extra: { familyAccess: undefined, remoteVaults: ['atelier', 'jardin', 'verrou', 'pause', 'ailleurs'].map((n) => remote(n)) } });
    const plain = (p) => { const { project, hooks, ...rest } = p.said(); return [rest, project.vaults]; };
    assert.deepEqual(plain(chosen), plain(none));
    assert.equal(chosen.go({ action: 'family', value: 'off' }), 'refused');
  });

  test('in use, its access can be cut from there, and nothing else of it', () => {
    const p = place({ edit: (cfg, { key }) => { cfg.familyAccess.activeWorkspaces = [key]; } });
    assert.equal(p.shown('foyer').family, true);
    assert.match(p.question({ action: 'family', value: 'off' }).question.title, /Couper l’accès au vault familial/);
    assert.equal(p.go({ action: 'family', value: 'off' }), 'done');
    assert.deepEqual(p.read().familyAccess, { vault: 'foyer', allowWorkspaceActivation: true, activeWorkspaces: [] });
    assert.equal(p.shown('foyer'), null);
  });
});

describe('what is said is what will be', () => {
  test('one read only for the whole computer is linked as such, and the question says so', () => {
    const p = place({ right: 'linking', extra: { alsoLocked: ['ailleurs'] } });
    assert.deepEqual(p.said().candidates, [{ name: 'ailleurs', kind: 'remote', isReadOnly: true }]);
    assert.match(p.question(add('ailleurs')).question.lines[0], /jamais y écrire/);
    assert.equal(p.go(add('ailleurs')), 'done');
    assert.equal(p.shown('ailleurs').writeTier, 'locked');
  });

  test('kept to its primary, the project asks nothing of the conventions of another vault', () => {
    const p = place();
    p.owner('allow-conventions', '--project', p.id, '--vault', 'jardin');
    const source = () => panelConventionsSource(p.read(), p.id, { installation: readInstallationId(), vault: 'jardin' });
    assert.ok(source().target, 'control');
    const cfg = p.read(); cfg.workspaceBindings[p.key].locked = true; p.write(cfg);
    assert.deepEqual(source(), { status: 'unusable' });
  });
});

describe('a project linked by another folder\'s settings', () => {
  test('nothing about its vaults can be changed', () => {
    const p = place({ right: 'linking' });
    const inside = path.join(p.ws, 'dessous');
    fs.mkdirSync(inside);
    const cfg = p.read(); delete cfg.workspaceBindings[p.key]; cfg.workspaceBindings[canonicalWorkspaceKey(p.dir)] = { vault: 'atelier', also: ['jardin'], locked: false, confirmedAt: '2026-01-01', confirmedVia: 'test' }; p.write(cfg);
    for (const change of [pause('jardin', true), add('ailleurs'), remove('jardin'), reach('primary'), search('never')]) assert.notEqual(p.go(change), 'done', change.action);
  });
});

const endpointFor = async () => ({ baseUrl: 'https://127.0.0.1:1', apiKey: 'fictional' });

describe('do they answer', () => {
  const state = (p) => p.said().project;

  test('one request to each vault in use, none to a paused one', async () => {
    const p = place();
    const asked = [];
    const ping = async ({ name }) => { asked.push(name); return { identity: name === 'jardin' ? 'confirmed' : name === 'verrou' ? 'rejected' : 'unreachable' }; };
    const { states } = await readPanelStates({ ...p.server, ping, findLocal: endpointFor });
    assert.deepEqual(asked.sort(), ['atelier', 'jardin', 'verrou']);
    assert.deepEqual(states.vaults, [{ name: 'atelier', state: 'unreachable' }, { name: 'jardin', state: 'open' }, { name: 'verrou', state: 'unreachable' }]);
    assert.ok(!Number.isNaN(Date.parse(states.at)));
  });

  test('Claude\'s hooks: none set is none on; a file that cannot be read says nothing', () => {
    const p = place();
    const file = path.join(p.dir, 'workspace-hooks.json');
    assert.ok(p.said().hooks.chosen.every((h) => !h.isOn));
    for (const said of ['{ broken', 'null', '{ "version": 2, "workspaces": {} }', '{ "version": 1, "workspaces": [] }', '{ "version": 1, "workspaces": { "x": { "hooks": "tous" } } }']) {
      fs.writeFileSync(file, said);
      assert.equal(p.said().hooks, null, said);
    }
    fs.rmSync(file);
    // Nor do Claude's own settings, in a form that is not theirs: which hooks are on everywhere is not known.
    const settings = path.join(home, '.claude', 'settings.json');
    fs.mkdirSync(path.dirname(settings), { recursive: true });
    for (const [said, isKnown] of [['null', false], ['[]', false], ['\uFEFF{"hooks":{}}', true]]) {
      fs.writeFileSync(settings, said);
      assert.equal(p.said().hooks !== null, isKnown, said);
    }
    fs.rmSync(settings);
  });

  test('restricted to its primary, only that one is contacted', () => {
    const p = place();
    p.go(reach('primary'));
    assert.deepEqual(askable({ state: state(p), isRestricted: true }).map((v) => v.name), ['atelier']);
  });

  test('restricted to a primary this panel does not show: the others are not contacted either', async () => {
    const p = place();
    const cfg = p.read(); cfg.workspaceBindings[p.key].locked = true;
    const held = cfg.panelProjects.projects[p.id].grant; held.vaults = held.vaults.filter((v) => v.name !== 'atelier'); p.write(cfg);
    assert.equal(p.shown('atelier'), null);
    assert.ok(p.shown('jardin'));
    let calls = 0;
    const { states } = await readPanelStates({ ...p.server, findLocal: endpointFor, ping: async () => { calls += 1; return { identity: 'confirmed' }; } });
    assert.deepEqual([states.vaults, calls], [[], 0]);
  });

  test('not allowed, or withdrawn while they were asked: nothing is said', async () => {
    const p = place();
    assert.deepEqual((await readPanelStates({ ...p.server, application: 'hermes' })).states, { status: 'not-allowed' });
    const ping = async () => { p.owner('revoke-actions', '--project', p.id); return { identity: 'confirmed' }; };
    assert.equal((await readPanelStates({ ...p.server, ping })).states.vaults, undefined);
  });
});

describe('opening a local vault', () => {
  const local = () => place({
    also: ['armoire', 'jardin'],
    edit(cfg, { dir }) {
      for (const name of ['armoire', 'inconnue']) fs.mkdirSync(path.join(dir, name));
      cfg.portRegistry = Object.fromEntries(['armoire', 'inconnue'].map((name, i) => [path.join(dir, name), { https: 45000 + i, http: 46000 + i }]));
      cfg.workspaceBindings[Object.keys(cfg.workspaceBindings)[0]].also.push('inconnue');
      listed([path.join(dir, 'armoire')]);
    },
  });
  const steps = (p, { up = 1, ...more } = {}) => {
    const launched = []; let calls = 0;
    return {
      launched,
      server: {
        ...p.server, waitMs: 2500, findLocal: async () => ({ baseUrl: 'https://127.0.0.1:1', apiKey: 'fictional' }),
        ping: async () => { calls += 1; return { identity: calls > up ? 'confirmed' : 'unreachable' }; },
        launch: (id) => { launched.push(id); return { launched: true }; }, ...more,
      },
    };
  };

  test('only one that Obsidian itself lists, by its own id', async () => {
    const p = local();
    assert.deepEqual(p.said().openable, ['armoire']);
    const { server, launched } = steps(p);
    assert.deepEqual(await applyOpening(server, open('armoire'), p.seal()), { status: 'done' });
    assert.deepEqual(launched, ['id0']);
    for (const name of ['inconnue', 'jardin', 'foyer']) assert.equal((await applyOpening(server, open(name), p.seal())).status, 'refused', name);
    assert.equal(launched.length, 1);
  });

  test('already answering: nothing is started; no answer in time: said as such', async () => {
    const p = local();
    const already = steps(p, { up: 0 });
    assert.equal((await applyOpening(already.server, open('armoire'), p.seal())).status, 'done');
    assert.equal(already.launched.length, 0);
    const silent = steps(p, { up: Infinity });
    assert.equal((await applyOpening(silent.server, open('armoire'), p.seal())).status, 'opening');
    const broken = steps(p, { launch: () => ({ launched: false }) });
    assert.equal((await applyOpening(broken.server, open('armoire'), p.seal())).status, 'failed');
  });

  test('restricted to its primary, no other is opened', () => {
    const p = local();
    const cfg = p.read(); cfg.workspaceBindings[p.key].locked = true; p.write(cfg);
    assert.deepEqual(p.said().openable, []);
  });

  test('withdrawn once it was started: the vault is not contacted again', async () => {
    const p = local();
    let calls = 0;
    const { server } = steps(p, {
      ping: async () => { calls += 1; return { identity: calls > 1 ? 'confirmed' : 'unreachable' }; },
      launch: () => { p.owner('revoke-actions', '--project', p.id); return { launched: true }; },
    });
    assert.equal((await applyOpening(server, open('armoire'), p.seal())).status, 'opening');
    assert.equal(calls, 1);
  });

  test('withdrawn while an address is looked for: that vault is not contacted', async () => {
    const p = local();
    const asked = [];
    let isLookedFor = false;
    const findLocal = async () => { isLookedFor = true; p.owner('revoke-actions', '--project', p.id); return endpointFor(); };
    const { states } = await readPanelStates({ ...p.server, findLocal, ping: async ({ name }) => { asked.push(name); return { identity: 'confirmed' }; } });
    assert.deepEqual([isLookedFor, states.status, asked.includes('armoire')], [true, 'not-allowed', false]);
  });

  test('an answer that comes after the delay is not told as open', async () => {
    const ping = async () => { await new Promise((done) => { setTimeout(done, 400); }); return { identity: 'confirmed' }; };
    const { states } = await readPanelStates({ ...local().server, timeoutMs: 200, findLocal: endpointFor, ping });
    assert.equal(states.vaults.find((v) => v.name === 'armoire').state, 'closed');
  });

  test('withdrawn while its address is looked for: it is not contacted', async () => {
    const p = local();
    let calls = 0;
    const s = steps(p, { ping: async () => { calls += 1; return { identity: 'confirmed' }; } });
    const findLocal = async (...given) => { p.owner('revoke-actions', '--project', p.id); return endpointFor(...given); };
    assert.equal((await applyOpening({ ...s.server, findLocal }, open('armoire'), p.seal())).status, 'not-allowed');
    assert.equal(calls, 0);
  });

  test('withdrawn during the very answer that says it is open: not said to be done', async () => {
    const p = local();
    const late = steps(p, { ping: async () => { p.owner('revoke-actions', '--project', p.id); return { identity: 'confirmed' }; } });
    assert.equal((await applyOpening(late.server, open('armoire'), p.seal())).status, 'not-allowed');
    const q = local();
    let calls = 0;
    const after = steps(q, { ping: async () => { calls += 1; if (calls === 1) return { identity: 'unreachable' }; q.owner('revoke-actions', '--project', q.id); return { identity: 'confirmed' }; } });
    assert.equal((await applyOpening(after.server, open('armoire'), q.seal())).status, 'opening');
  });

  test('withdrawn while it was asked: nothing is started', async () => {
    const p = local();
    const { server, launched } = steps(p, { ping: async () => { p.owner('revoke-actions', '--project', p.id); return { identity: 'unreachable' }; } });
    assert.equal((await applyOpening(server, open('armoire'), p.seal())).status, 'not-allowed');
    assert.equal(launched.length, 0);
    assert.equal((await applyOpening(server, open('armoire'), randomUUID())).status, 'not-allowed');
  });
});
