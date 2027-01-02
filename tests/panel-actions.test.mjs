/**
 * Changing a project's settings from the memory panel of another application:
 * the engine (src/helpers/panel-actions.mjs) and the panel server that asks the
 * person, on a fictional config in a temporary folder.
 */
import { after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { vaultMarks } from '../src/helpers/vault-slug.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { ElicitRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { applyChange, checkChange, prepareChange, readControls } from '../src/helpers/panel-actions.mjs';
import { canonicalWorkspaceKey } from '../src/helpers/workspace-bindings.mjs';
import { withPanelSettings } from '../src/helpers/panel-settings.mjs';
import { writeTierFor } from '../src/helpers/vault-reach.mjs';
import { controlsSaid } from '../src/memory-page/client.mjs';
import { PAGE_TYPE, pageWords } from '../src/memory-page/page.mjs';
import { createPanelServer } from '../src/panel-server.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OWNER = path.join(REPO, 'scripts', 'panel-project.mjs');
const t = pageWords('fr');

const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'panel-actions-')));
const home = path.join(root, 'home');
fs.mkdirSync(home);
for (const name of ['HOME', 'USERPROFILE']) process.env[name] = home;
process.env.HOMEDRIVE = path.parse(home).root.slice(0, 2);
process.env.HOMEPATH = home.slice(2);
after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

let serial = 0;
const binding = (vault, also = [], more = {}) => ({ vault, also, locked: false, confirmedAt: '2026-01-01', confirmedVia: 'test', ...more });

/** A project allowed to be shown, and changed from `apps`. */
function place({ bound = binding('atelier', ['jardin', 'verrou', 'pause'], { alsoLocked: ['verrou'], alsoPaused: ['pause'] }), apps = 'chatgpt', extra = {} } = {}) {
  serial += 1;
  const dir = path.join(root, `p${serial}`);
  const ws = path.join(dir, 'projet');
  fs.mkdirSync(ws, { recursive: true });
  const configPath = path.join(dir, 'config.json');
  const key = canonicalWorkspaceKey(ws);
  const write = (cfg) => fs.writeFileSync(configPath, JSON.stringify(cfg, null, 2));
  const read = () => JSON.parse(fs.readFileSync(configPath, 'utf8'));
  write({
    portRegistry: {}, vaultNames: {},
    remoteVaults: ['atelier', 'jardin', 'verrou', 'pause', 'ailleurs', 'foyer'].map((name) => ({ name, baseUrl: `https://${name}.invalid`, apiKey: `fictional-${name}` })),
    familyAccess: { vault: 'foyer', allowWorkspaceActivation: false, activeWorkspaces: [] },
    workspaceBindings: { [key]: bound }, ...extra,
  });
  const owner = (...args) => {
    const { status, stdout, stderr } = spawnSync(process.execPath, [OWNER, ...args], { cwd: dir, encoding: 'utf8', env: { ...process.env, OBSIDIAN_ROUTER_CONFIG: configPath } });
    assert.equal(status, 0, stdout + stderr);
    return JSON.parse(stdout);
  };
  const { id } = owner('allow', '--workspace', ws, '--label', 'Projet Comète');
  if (apps) owner('allow-actions', '--project', id, '--app', apps);
  const server = { project: id, configPath, application: 'chatgpt' };
  return {
    dir, ws, key, id, read, write, owner, server, configPath, env: path.join(ws, '.env'),
    entry: () => read().workspaceBindings[key],
    edit(fn) { const cfg = read(); fn(cfg.workspaceBindings[key], cfg); write(cfg); },
    controls: () => readControls(server),
    go(change, seal = readControls(server).seal) { return applyChange(server, change, seal).status; },
  };
}

const rights = (value) => ({ action: 'rights', value });
const enrich = (value) => ({ action: 'enrichment', value });
const primary = (value, keepOld = true) => ({ action: 'primary', value, keepOld });

test('a first place given to a vault not linked yet, where the search is kept to the linked ones: written, as an added vault is', () => {
  for (const change of [{ action: 'primary', value: 'ailleurs', keepOld: true }, { action: 'add', value: 'ailleurs' }]) {
    const p = place({ bound: binding('atelier', ['jardin'], { searchScope: 'never' }) });
    p.owner('allow-linking', '--project', p.id, '--app', 'chatgpt');
    assert.equal(p.go(change), 'done', change.action);
    assert.ok([p.entry().vault, ...p.entry().also].includes('ailleurs'));
    assert.equal(p.entry().searchScope, 'never');
  }
});

describe('what may be asked', () => {
  test('a closed list of shapes', () => {
    for (const change of [rights('locked'), enrich('off'), primary('jardin', false)]) assert.deepEqual(checkChange(change), change);
    for (const bad of [null, [], 'rights', {}, rights('all'), rights(undefined), enrich('FullAuto'), enrich('hybrid'), { action: 'primary', value: 'jardin' },
      { ...rights('soft'), keepOld: true }, { ...rights('soft'), isOn: true }, { action: 'delete', value: 'jardin' }, { action: 'toString', value: 'x' }]) {
      assert.equal(checkChange(bad), null, JSON.stringify(bad));
    }
  });

  test('what the engine says is what the page accepts, and never the seal', () => {
    const { said, seal } = place().controls();
    assert.match(seal, /^[0-9a-f]{64}$/);
    assert.ok(!JSON.stringify(said).includes(seal));
    const { controls, project } = controlsSaid({ ...said.controls, reading: 'r' });
    // All of it but the project, which is handed over beside.
    const { project: judged, ...rest } = said.controls;
    assert.deepEqual(controls, { ...rest, hooks: { ...rest.hooks, canChange: false }, reading: 'r' });
    assert.ok(controls.hooks.always.length > 0 && controls.hooks.chosen.length > 0);
    assert.match(controls.hooks.guides, /\/docs\/features\/$/);
    assert.deepEqual(project.vaults.map((v) => v.name), judged.vaults.map((v) => v.name));
    assert.equal(project.vaults[0].name, 'atelier');
  });

  test('the library: a vault outside the project is named only where its name may be told, and reading one takes no change back', () => {
    const p = place();
    const names = () => p.controls().said.controls.library.books.map((b) => b.name);
    assert.ok(names().includes('jardin') && names().includes(null));
    assert.ok(!JSON.stringify(p.controls().said).includes('ailleurs') && !JSON.stringify(p.controls().said).includes('foyer'));
    p.owner('allow-linking', '--project', p.id, '--app', 'chatgpt');
    assert.ok(names().includes('ailleurs') && !names().includes(null) && !names().includes('foyer'));
    const { seal } = p.controls();
    // A vault that may be linked, on another path of the same server: what was shown has moved.
    const was = fs.readFileSync(p.configPath);
    p.edit((entry, cfg) => { cfg.remoteVaults.find((v) => v.name === 'ailleurs').baseUrl += '//'; });
    assert.notEqual(p.controls().seal, seal);
    fs.writeFileSync(p.configPath, was);
    fs.writeFileSync(path.join(p.dir, 'vault-use.json'), JSON.stringify({ version: 1, since: '2026-01-01T00:00:00.000Z', vaults: {} }));
    assert.equal(p.controls().seal, seal);
  });

  test('a description written elsewhere meanwhile is not written over unseen', () => {
    const p = place();
    const { seal } = p.controls();
    assert.equal(p.go({ action: 'describe', value: 'Écrit ailleurs.' }), 'done');
    assert.notEqual(p.controls().seal, seal);
  });

  test('a vault of the project is described, the primary when none is named, and no other', () => {
    const p = place();
    const kept = (name) => p.read().remoteVaults.find((v) => v.name === name).shownDescription;
    assert.equal(p.go({ action: 'describe', value: 'Les plans.' }), 'done');
    assert.equal(p.go({ action: 'describe', value: 'Les semis.', vault: 'jardin' }), 'done');
    assert.deepEqual([kept('atelier'), kept('jardin')], ['Les plans.', 'Les semis.']);
    assert.equal(p.controls().said.controls.library.books.find((b) => b.name === 'jardin').description, 'Les semis.');
    assert.notEqual(p.go({ action: 'describe', value: 'Non.', vault: 'ailleurs' }), 'done');
    assert.equal(checkChange({ action: 'describe', value: 'deux\nlignes' }), null);
    assert.equal(p.go({ action: 'describe', value: '' }), 'done');
    assert.equal(kept('atelier'), undefined);
  });
});

describe('who may ask', () => {
  test('only an application the person allowed, for this project, until withdrawn', () => {
    const p = place({ apps: null });
    const shown = { counts: { primary: 10, secondary: 10, family: 10 }, hidesFamily: false };
    assert.deepEqual(p.controls().said.controls, { status: 'not-allowed', ...shown });
    // Chosen in another application: this one shows the same, without the leave to change it.
    fs.writeFileSync(p.configPath, JSON.stringify(withPanelSettings(p.read(), p.ws, { counts: { primary: 1 }, hidesFamily: true })));
    assert.deepEqual(p.controls().said.controls, { status: 'not-allowed', counts: { ...shown.counts, primary: 1 }, hidesFamily: true });
    // Nothing of a project this panel may not show.
    assert.deepEqual(readControls({ ...p.server, project: randomUUID() }).said.controls, { status: 'not-allowed' });
    p.owner('allow-actions', '--project', p.id, '--app', 'hermes');
    assert.equal(p.controls().said.controls.status, 'not-allowed');
    assert.equal(readControls({ ...p.server, application: 'hermes' }).said.controls.status, 'allowed');
    for (const application of [null, 'claude', 'constructor']) assert.equal(readControls({ ...p.server, application }).said.controls.status, 'not-allowed');
    p.owner('allow-actions', '--project', p.id, '--app', 'chatgpt');
    const { seal } = p.controls();
    p.owner('revoke-actions', '--project', p.id, '--app', 'chatgpt');
    const before = fs.readFileSync(p.configPath, 'utf8');
    assert.equal(p.go(rights('soft'), seal), 'not-allowed');
    assert.equal(fs.readFileSync(p.configPath, 'utf8'), before);
    // Withdrawn and given again: another authorization, so another reading.
    p.owner('allow-actions', '--project', p.id, '--app', 'chatgpt');
    assert.equal(p.go(rights('soft'), seal), 'stale');
    p.owner('revoke', '--project', p.id);
    assert.equal(p.controls().said.controls.status, 'not-allowed');
  });

  test('another project\'s seal opens nothing', () => {
    const one = place(); const two = place();
    assert.equal(two.go(rights('soft'), one.controls().seal), 'stale');
    for (const seal of [undefined, null, '', 'x']) assert.equal(applyChange(two.server, rights('soft'), seal).status, 'stale');
  });
});

describe('the rights', () => {
  test('are written for the primary, and the rest of the entry is as it was', () => {
    const p = place();
    const { primaryTier, ...before } = p.entry();
    assert.equal(primaryTier, undefined);
    assert.equal(p.go(rights('locked')), 'done');
    const { primaryTier: after, ...rest } = p.entry();
    assert.deepEqual(after, { vault: 'atelier', mode: 'locked' });
    for (const k of Object.keys(before).filter((one) => !one.startsWith('confirmed'))) assert.deepEqual(rest[k], before[k], k);
    assert.equal(p.go(rights('writable')), 'done');
    assert.ok(!p.entry().primaryTier);
  });

  test('ask only where they widen', () => {
    const p = place();
    const question = (change) => prepareChange(p.server, change, p.controls().seal, t);
    assert.deepEqual(question(rights('locked')), { question: null });
    p.go(rights('locked'));
    assert.match(question(rights('soft')).question.lines[0], /après ton accord/);
    assert.match(question(rights('writable')).question.lines[0], /sans te demander/);
    assert.deepEqual(question(rights('locked')), { status: 'refused' }, 'already so');
  });
});

describe('what was shown has moved', () => {
  for (const [what, edit] of [
    ['the rights', (entry) => { entry.primaryTier = { vault: 'atelier', mode: 'soft' }; }],
    ['the primary', (entry) => { entry.vault = 'jardin'; entry.also = ['atelier']; }],
    ['a secondary\'s rights', (entry) => { entry.alsoWritable = ['jardin']; }],
    ['a secondary gone', (entry) => { entry.also = ['verrou', 'pause']; }],
    ['another vault behind the same name', (entry, cfg) => { cfg.remoteVaults.find((v) => v.name === 'atelier').baseUrl = 'https://autre.invalid'; }],
    ['another vault behind a secondary\'s name', (entry, cfg) => { cfg.remoteVaults.find((v) => v.name === 'jardin').baseUrl = 'https://autre.invalid'; }],
    ['another path of the same server, two slashes apart', (entry, cfg) => { cfg.remoteVaults.find((v) => v.name === 'jardin').baseUrl += '//'; }],
  ]) {
    test(`${what}: nothing is written`, () => {
      const p = place();
      const { seal } = p.controls();
      p.edit(edit);
      const before = fs.readFileSync(p.configPath, 'utf8');
      for (const change of [rights('locked'), enrich('off'), primary('jardin')]) {
        assert.equal(prepareChange(p.server, change, seal, t).status, 'stale');
        assert.equal(p.go(change, seal), 'stale');
      }
      assert.equal(fs.readFileSync(p.configPath, 'utf8'), before);
      assert.ok(!fs.existsSync(p.env));
    });
  }

  test('the same names and rights, with another entry in service under one name: nothing is written', () => {
    const remote = (name, more = {}) => ({ name, baseUrl: `https://${more.at ?? name}.invalid`, apiKey: `fictional-${name}`, enabled: more.enabled ?? true });
    const p = place({ extra: { remoteVaults: [remote('atelier'), remote('jardin'), remote('jardin', { at: 'ancien', enabled: false }), remote('verrou'), remote('pause'), remote('foyer')] } });
    const { seal, said } = p.controls();
    p.edit((entry, cfg) => { for (const r of cfg.remoteVaults.filter((v) => v.name === 'jardin')) r.enabled = !r.enabled; });
    const { marks: _was, ...seen } = said.controls;
    const { marks: _now, ...after } = p.controls().said.controls;
    assert.deepEqual(after, seen, 'nothing the person sees tells the two apart');
    assert.equal(p.go(primary('jardin'), seal), 'stale');
    assert.equal(p.entry().vault, 'atelier');
  });

  test('each vault told has a mark: another one once its name is given to another vault, and nothing of its address', () => {
    const p = place();
    const marks = () => new Map(p.controls().said.controls.marks.map((one) => [one.name, one.mark]));
    const [before, again] = [marks(), marks()];
    assert.deepEqual(before, again);
    assert.deepEqual([...before.keys()].sort(), p.controls().said.controls.project.vaults.map((v) => v.name).sort());
    for (const [name, mark] of before) {
      assert.match(mark, /^[0-9a-f]{64}$/);
      // The mark the router keeps is made of the address alone: neither it nor its bare hash, which a guess could find again, is handed over.
      const kept = vaultMarks(p.read())[name];
      for (const guess of [kept, JSON.stringify(kept)]) assert.ok(![guess, createHash('sha256').update(guess).digest('hex')].includes(mark));
    }
    p.edit((entry, cfg) => { cfg.remoteVaults.find((v) => v.name === 'jardin').baseUrl = 'https://neuf.invalid'; });
    const after = marks();
    assert.deepEqual([...before].filter(([name, mark]) => after.get(name) !== mark).map(([name]) => name), ['jardin']);
  });

  test('the enrichment of the folder counts too', () => {
    const p = place();
    const { seal } = p.controls();
    fs.writeFileSync(p.env, 'OBSIDIAN_ROUTER_AUTO_ENRICH=off\n');
    assert.equal(p.go(rights('locked'), seal), 'stale');
  });

  test('the enrichment written by one of the router\'s own tools at the last moment: it stays', async () => {
    const p = place();
    // It holds the file's own lock, not the config's, and ends while the change waits for that lock.
    const other = `import fs from 'node:fs';
      import { takeDotenvLock } from ${JSON.stringify(new URL('../src/helpers/dotenv-writer.mjs', import.meta.url).href)};
      const release = takeDotenvLock(process.argv[1]);
      process.stdout.write('held');
      setTimeout(() => { fs.writeFileSync(process.argv[1], 'OBSIDIAN_ROUTER_AUTO_ENRICH=off\\n'); release(); }, 600);`;
    const child = spawn(process.execPath, ['--input-type=module', '-e', other, p.env], { stdio: ['ignore', 'pipe', 'inherit'] });
    await once(child.stdout, 'data');
    assert.equal(p.go(enrich('Hybrid')), 'stale');
    assert.equal(fs.readFileSync(p.env, 'utf8'), 'OBSIDIAN_ROUTER_AUTO_ENRICH=off\n');
    if (child.exitCode === null) await once(child, 'exit');
  });

  test('two windows on the same reading: the second one changes nothing', () => {
    const p = place();
    const { seal } = p.controls();
    assert.equal(p.go(rights('locked'), seal), 'done');
    assert.equal(p.go(rights('soft'), seal), 'stale');
    assert.equal(p.entry().primaryTier.mode, 'locked');
  });

  test('another entry of the config does not stand in the way', () => {
    const p = place();
    const { seal } = p.controls();
    p.edit((entry, cfg) => { cfg.workspaceBindings[canonicalWorkspaceKey(path.join(p.dir, 'autre'))] = binding('ailleurs'); });
    assert.equal(p.go(rights('locked'), seal), 'done');
    assert.equal(Object.keys(p.read().workspaceBindings).length, 2);
  });
});

describe('the enrichment', () => {
  test('goes in the project\'s folder, the other lines untouched', () => {
    const p = place();
    fs.writeFileSync(p.env, '# à moi\nAUTRE=1\nOBSIDIAN_ROUTER_AUTO_ENRICH=Hybrid\nFIN="x y"\n');
    assert.equal(p.controls().said.controls.enrichment, 'Hybrid');
    assert.equal(p.go(enrich('off')), 'done');
    assert.equal(fs.readFileSync(p.env, 'utf8'), '# à moi\nAUTRE=1\nOBSIDIAN_ROUTER_AUTO_ENRICH=off\nFIN="x y"\n');
    assert.equal(p.controls().said.controls.enrichment, 'off');
    fs.rmSync(p.env);
    assert.equal(p.go(enrich('Hybrid')), 'done');
    assert.equal(p.controls().said.controls.enrichment, 'Hybrid');
  });

  test('asks only for the mode that saves by itself', () => {
    const p = place();
    fs.writeFileSync(p.env, 'OBSIDIAN_ROUTER_AUTO_ENRICH=off\n');
    const question = (value) => prepareChange(p.server, enrich(value), p.controls().seal, t).question;
    assert.equal(question('ClaudeAsk'), null);
    assert.match(question('Hybrid').lines.join(' '), /sans te demander/);
  });

  test('is not offered where its file is not a plain one, or the folder is gone; the links stay', () => {
    const p = place();
    fs.mkdirSync(p.env);
    assert.deepEqual([p.controls().said.controls.enrichment, p.controls().said.controls.links], [null, true]);
    assert.equal(p.go(enrich('off')), 'refused');
    fs.rmdirSync(p.env);
    fs.rmdirSync(p.ws);
    assert.equal(p.controls().said.controls.enrichment, null);
  });

  test('is not offered where its file is a link, whose target stays as it is', (ctx) => {
    const p = place();
    const target = path.join(p.dir, 'autre.env');
    fs.writeFileSync(target, 'AUTRE=1\n');
    try { fs.symlinkSync(target, p.env, 'file'); } catch (err) { ctx.skip(`cannot create a link on this machine (${err.code})`); return; }
    assert.equal(p.controls().said.controls.enrichment, null);
    assert.equal(p.go(enrich('off')), 'refused');
    assert.equal(fs.readFileSync(target, 'utf8'), 'AUTRE=1\n');
  });

  test('is not offered in the person\'s own home', () => {
    const p = place();
    fs.cpSync(path.join(home, '.obsidian-mcp-router'), path.join(p.ws, '.obsidian-mcp-router'), { recursive: true });
    const kept = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
    Object.assign(process.env, { HOME: p.ws, USERPROFILE: p.ws });
    try {
      assert.deepEqual([p.controls().said.controls.status, p.controls().said.controls.enrichment], ['allowed', null]);
      assert.equal(p.go(enrich('off')), 'refused');
    } finally {
      Object.assign(process.env, kept);
    }
    assert.equal(p.controls().said.controls.enrichment, 'ClaudeAsk');
  });

  test('works without a primary to change', () => {
    const p = place();
    p.edit((entry) => { entry.vault = 'ailleurs'; });
    assert.equal(p.go(enrich('off')), 'done');
    assert.equal(p.go(rights('locked')), 'refused', 'a primary that may not be named here is not changed from here');
    assert.equal(p.go(primary('jardin')), 'refused');
  });
});

describe('another primary', () => {
  test('the old one stays as a secondary, or leaves; the other settings hold', () => {
    const p = place();
    assert.equal(p.go(primary('jardin')), 'done');
    let entry = p.entry();
    assert.equal(entry.vault, 'jardin');
    assert.deepEqual([...entry.also].sort(), ['atelier', 'pause', 'verrou']);
    assert.deepEqual([entry.alsoLocked, entry.alsoPaused], [['verrou'], ['pause']]);
    assert.equal(writeTierFor(entry, 'atelier') ?? 'soft', 'soft');
    assert.equal(entry.confirmedVia, 'panel');
    const q = place();
    assert.equal(q.go(primary('jardin', false)), 'done');
    entry = q.entry();
    assert.deepEqual([entry.vault, [...entry.also].sort()], ['jardin', ['pause', 'verrou']]);
  });

  test('the primary kept beside another: its rights for the whole computer are said, and moved under the question, nothing is written', () => {
    for (const [lists, said] of [[{}, 'soft'], [{ alsoWritable: ['atelier'] }, 'writable'], [{ alsoLocked: ['atelier'], alsoWritable: ['atelier'] }, 'locked']]) {
      const p = place({ extra: lists });
      const { seal } = p.controls();
      assert.equal(p.controls().said.controls.primaryBeside, said);
      assert.match(prepareChange(p.server, primary('jardin'), seal, t).question.lines.at(-1), { soft: /demander ton accord/, writable: /sans te demander/, locked: /en lecture seule/ }[said]);
      p.edit((entry, cfg) => { cfg.alsoWritable = said === 'soft' ? ['atelier'] : []; cfg.alsoLocked = []; });
      assert.equal(p.go(primary('jardin'), seal), 'stale');
      assert.equal(p.entry().vault, 'atelier');
    }
  });

  test('a read-only primary that is kept stays read-only', () => {
    const p = place();
    p.go(rights('locked'));
    assert.match(prepareChange(p.server, primary('jardin'), p.controls().seal, t).question.lines[1], /toujours en lecture seule/);
    assert.equal(p.go(primary('jardin')), 'done');
    assert.ok(p.entry().alsoLocked.includes('atelier'));
    assert.equal(p.controls().said.controls.project.vaults.find((v) => v.name === 'atelier').writeTier, 'locked');
    // And the new one keeps the right it had here: that of the former primary does not pass to it.
    assert.equal(p.controls().said.controls.project.vaults.find((v) => v.name === 'jardin').writeTier, 'soft');
  });

  test('only a secondary the panel shows and the assistant may write in', () => {
    const p = place();
    const before = fs.readFileSync(p.configPath, 'utf8');
    for (const name of ['verrou', 'pause', 'ailleurs', 'foyer', 'atelier', 'inconnu', 'Jardin', '']) assert.equal(p.go(primary(name)), 'refused', name);
    assert.equal(fs.readFileSync(p.configPath, 'utf8'), before);
    const only = place({ bound: binding('atelier', ['jardin'], { locked: true }) });
    assert.equal(only.go(primary('jardin')), 'refused', 'a project held to its primary');
  });

  test('a link that may not be named here is kept, and not told', () => {
    const p = place({ bound: binding('atelier', ['jardin', 'foyer']) });
    const { said, seal } = p.controls();
    assert.ok(!JSON.stringify(said).includes('foyer'));
    assert.equal(p.go(primary('jardin'), seal), 'done');
    assert.ok(p.entry().also.includes('foyer'));
  });

  test('an entry that must be repaired, or stored twice, is not written over', () => {
    const p = place();
    p.edit((entry) => { entry.also = [...entry.also, entry.also[0]]; });
    const before = fs.readFileSync(p.configPath, 'utf8');
    assert.equal(p.controls().said.controls.links, false);
    for (const change of [rights('locked'), primary('jardin')]) assert.equal(p.go(change), 'refused');
    assert.equal(fs.readFileSync(p.configPath, 'utf8'), before);
    const twice = place();
    twice.edit((entry, cfg) => { cfg.workspaceBindings[process.platform === 'win32' ? twice.key.toUpperCase() : `${twice.key}/`] = structuredClone(entry); });
    assert.equal(twice.controls().said.controls.links ?? false, false);
    assert.notEqual(twice.go(rights('locked')), 'done');
  });
});

test('a config that cannot be read, or written now, says so and changes nothing', () => {
  const p = place();
  const { seal } = p.controls();
  const good = fs.readFileSync(p.configPath, 'utf8');
  fs.writeFileSync(p.configPath, '{');
  assert.deepEqual(p.controls(), { said: { format: 1, controls: { status: 'unreadable' } }, seal: null });
  assert.equal(prepareChange(p.server, rights('locked'), seal, t).status, 'failed');
  assert.equal(p.go(rights('locked'), seal), 'failed');
  assert.equal(fs.readFileSync(p.configPath, 'utf8'), '{');
  fs.writeFileSync(p.configPath, good);
  assert.equal(p.go(rights('locked'), seal), 'done');
});

/** The panel server and an application connected to it. `answer`: how the person answers its question. */
async function connect(p, { application = 'chatgpt', panels = true, answer, questionMs, name = 'test-app' } = {}) {
  const server = createPanelServer({ project: p.id, configPath: p.configPath, version: 'test', application, ...(questionMs ? { questionMs } : {}) });
  const client = new Client({ name, version: '1' }, { capabilities: {
    ...(panels ? { extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: [PAGE_TYPE] } } } : {}), ...(answer ? { elicitation: { form: {} } } : {}),
  } });
  const asked = [];
  if (answer) client.setRequestHandler(ElicitRequestSchema, async ({ params }) => { asked.push(params); return answer(params); });
  const [here, there] = InMemoryTransport.createLinkedPair();
  await server.connect(there);
  await client.connect(here);
  const call = async (tool, args = {}) => (await client.callTool({ name: tool, arguments: args }));
  return {
    asked, call, client,
    names: async () => (await client.listTools()).tools.map((one) => one.name),
    reading: async () => (await call('read_panel_controls')).structuredContent.controls.reading,
    change: async (change, reading) => (await call('change_panel_setting', { ...change, reading, language: 'fr' })).structuredContent.change.status,
  };
}
const yes = () => ({ action: 'accept', content: {} });
const PAGE_TOOLS = ['read_panel_controls', 'read_panel_conventions', 'read_panel_states', 'read_panel_excerpt', 'change_panel_setting'];

describe('the panel server', () => {
  test('offers the page\'s tools only to an application named at launch that shows panels', async () => {
    const p = place();
    const full = await connect(p);
    assert.deepEqual((await full.names()).slice(-PAGE_TOOLS.length), PAGE_TOOLS);
    const { tools } = await full.client.listTools();
    for (const one of tools.filter(({ name }) => PAGE_TOOLS.includes(name))) assert.deepEqual(one._meta.ui.visibility, ['app'], one.name);
    // Not named, not showing panels, or a mere name: the tools are not there, and calling them says no more than for an invented one.
    for (const given of [{ application: null }, { panels: false }, { panels: false, name: 'codex-mcp-client' }]) {
      const s = await connect(p, given);
      assert.ok(!(await s.names()).some((one) => PAGE_TOOLS.includes(one)), JSON.stringify(given));
      const invented = await s.call('no_such_tool');
      assert.equal(invented.isError, true);
      for (const one of PAGE_TOOLS) assert.deepEqual(await s.call(one, one === 'change_panel_setting' ? { ...rights('locked'), reading: 'x' } : {}), invented);
    }
  });

  test('a narrowing is made without a question, a widening only after a yes', async () => {
    const p = place();
    let said = { action: 'decline' };
    const s = await connect(p, { answer: () => said });
    assert.equal(await s.change(rights('locked'), await s.reading()), 'done');
    assert.equal(s.asked.length, 0);
    for (const no of [{ action: 'decline' }, { action: 'cancel' }]) {
      said = no;
      assert.equal(await s.change(rights('writable'), await s.reading()), 'declined');
    }
    assert.equal(p.entry().primaryTier.mode, 'locked');
    said = yes();
    assert.equal(await s.change(rights('writable'), await s.reading()), 'done');
    assert.ok(!p.entry().primaryTier);
    assert.match(s.asked.at(-1).message, /atelier[\s\S]*sans te demander/);
  });

  test('no way to ask, or no answer in time: nothing changes, and a late yes is worth nothing', async () => {
    const p = place();
    const mute = await connect(p);
    assert.equal(await mute.change(enrich('Hybrid'), await mute.reading()), 'cannot-ask');
    let answerLate;
    const slow = await connect(p, { answer: () => new Promise((r) => { answerLate = () => r(yes()); }), questionMs: 60 });
    assert.equal(await slow.change(enrich('Hybrid'), await slow.reading()), 'no-answer');
    answerLate();
    await new Promise((r) => { setTimeout(r, 50); });
    assert.ok(!fs.existsSync(p.env));
  });

  test('withdrawn, or moved, while the question is on screen: the yes changes nothing', async () => {
    for (const [meanwhile, status] of [
      [(p) => p.owner('revoke-actions', '--project', p.id), 'not-allowed'],
      [(p) => p.edit((entry) => { entry.primaryTier = { vault: 'atelier', mode: 'locked' }; }), 'stale'],
      [(p) => p.edit((entry, cfg) => { cfg.remoteVaults.find((v) => v.name === 'jardin').baseUrl = 'https://autre.invalid'; }), 'stale'],
    ]) {
      const p = place();
      const s = await connect(p, { answer: () => { meanwhile(p); return yes(); } });
      assert.equal(await s.change(primary('jardin'), await s.reading()), status);
      assert.equal(p.entry().vault, 'atelier');
    }
  });

  test('one question at a time, and a reading it never gave is no reading', async () => {
    const p = place();
    let give;
    const s = await connect(p, { answer: () => new Promise((r) => { give = r; }) });
    const reading = await s.reading();
    const first = s.change(primary('jardin'), reading);
    while (!give) await new Promise((r) => { setImmediate(r); });
    assert.equal(await s.change(rights('locked'), reading), 'busy');
    give({ action: 'decline' });
    assert.equal(await first, 'declined');
    assert.equal(await s.change(rights('locked'), 'invented'), 'stale');
    assert.equal(await s.change(rights('locked'), undefined), 'stale');
    assert.equal(await s.change({ ...rights('locked'), confirmed: true }, reading), 'refused');
    // Another connection's reading is not one of this server's.
    const other = await connect(p);
    assert.equal(await s.change(rights('locked'), await other.reading()), 'stale');
  });
});

const python = ['python3', 'python'].find((name) => /^Python 3/.test(spawnSync(name, ['--version'], { encoding: 'utf8' }).stdout ?? ''));

/** Several requests to one backend of the Hermes plugin, which keeps its state between them. `$reading` and `$operation`: what it last gave. */
const DRIVE = `import importlib.util, json, sys
spec = importlib.util.spec_from_file_location("api", sys.argv[1])
api = importlib.util.module_from_spec(spec); spec.loader.exec_module(api)
known, said = {}, []
def filled(value):
    if isinstance(value, dict): return {k: filled(v) for k, v in value.items()}
    return known.get(value, value) if isinstance(value, str) else value
for name, body in json.load(sys.stdin):
    if name == "wait":
        api.time.monotonic = lambda real=api.time.monotonic, more=body: real() + more
        continue
    if name == "edit":
        open(body["path"], "w", encoding="utf-8").write(body["text"])
        continue
    try: answer = getattr(api, name)(filled(body))
    except api.HTTPException as e: answer = {"code": e.code}
    controls = answer.get("result", {}).get("structuredContent", {}).get("controls", {})
    if "reading" in controls: known["$reading"] = controls["reading"]
    if "confirm" in answer: known["$operation"] = answer["confirm"]["operation"]
    said.append(answer)
print(json.dumps(said))
`;

describe('the plugin of Hermes, its backend included', { skip: python ? false : 'no Python 3 on this machine' }, () => {
  const stand = path.join(root, 'stand-ins');
  fs.mkdirSync(stand);
  fs.writeFileSync(path.join(stand, 'fastapi.py'), 'class HTTPException(Exception):\n    def __init__(self, code, detail):\n        self.code, self.detail = code, detail\n\nclass APIRouter:\n    def post(self, path):\n        return lambda f: f\n');
  fs.writeFileSync(path.join(stand, 'hermes_constants.py'), 'import os\ndef get_hermes_home():\n    return os.environ["AGENT_HOME"]\n');
  fs.writeFileSync(path.join(stand, 'drive.py'), DRIVE);
  const drive = (p, ...requests) => {
    const agent = path.join(p.dir, 'agent');
    const at = path.join(agent, 'plugins', 'obsidian-router-panel');
    fs.cpSync(path.join(REPO, 'src', 'hermes-panel', 'obsidian-router-panel'), at, { recursive: true });
    fs.writeFileSync(path.join(at, 'panel.json'), JSON.stringify({ node: process.execPath, ask: path.join(REPO, 'src', 'hermes-panel', 'ask.mjs'), project: p.id, config: p.configPath }));
    const { stdout, stderr } = spawnSync(python, [path.join(stand, 'drive.py'), path.join(at, 'dashboard', 'plugin_api.py')], {
      input: JSON.stringify(requests), encoding: 'utf8', timeout: 90_000,
      env: { ...process.env, PYTHONPATH: stand, PYTHONDONTWRITEBYTECODE: '1', PYTHONUTF8: '1', AGENT_HOME: agent },
    });
    assert.ok(stdout, stderr);
    return JSON.parse(stdout);
  };
  const controls = ['ask', { tool: 'read_panel_controls' }];
  const press = (change, more = {}) => ['ask', { tool: 'change_panel_setting', arguments: { ...change, reading: '$reading', language: 'fr', ...more } }];
  const answer = (yes, more = {}) => ['answer', { operation: '$operation', yes, ...more }];
  const status = (said) => said.result?.structuredContent.change?.status;

  test('a widening waits for the yes, given once, for that very change', () => {
    const p = place({ apps: 'hermes' });
    p.edit((entry) => { entry.primaryTier = { vault: 'atelier', mode: 'locked' }; });
    const [read, asked, early, wrong, made, twice] = drive(p, controls, press(rights('soft')),
      ['answer', { yes: true }], ['answer', { operation: 'invented', yes: true }], answer(true), answer(true));
    assert.equal(read.result.structuredContent.controls.status, 'allowed');
    assert.ok(!JSON.stringify(read).includes('seal'));
    assert.ok(!asked.result);
    assert.match(asked.confirm.question.title, /atelier/);
    assert.deepEqual([early, wrong, made, twice].map(status), ['no-answer', 'no-answer', 'done', 'no-answer']);
    assert.equal(p.entry().primaryTier.mode, 'soft');
  });

  test('a narrowing needs none; a no, another request, or the delay leaves nothing to say yes to', () => {
    const p = place({ apps: 'hermes' });
    const said = drive(p, controls, press(rights('locked')), controls,
      press(rights('writable')), answer(false), answer(true),
      press(enrich('Hybrid')), press(primary('inconnu')), answer(true),
      press(enrich('Hybrid')), ['wait', 51], answer(true),
      press(enrich('Hybrid')), answer('true'));
    assert.deepEqual(said.map((one) => (one.confirm ? 'asks' : status(one) ?? 'reads')),
      ['reads', 'done', 'reads', 'asks', 'declined', 'no-answer', 'asks', 'refused', 'no-answer', 'asks', 'no-answer', 'asks', 'declined']);
    assert.equal(p.entry().primaryTier.mode, 'locked');
    assert.ok(!fs.existsSync(p.env));
  });

  test('moved while the question is on screen, not allowed, or a reading never given', () => {
    const p = place({ apps: 'hermes' });
    const moved = p.read();
    moved.workspaceBindings[p.key].primaryTier = { vault: 'atelier', mode: 'locked' };
    const said = drive(p, controls, press(primary('jardin')), ['edit', { path: p.configPath, text: JSON.stringify(moved) }], answer(true),
      press(rights('locked'), { reading: 'invented' }), press(rights('locked'), { confirmed: true }), press(rights('locked'), { reading: 7 }));
    assert.deepEqual(said.slice(2).map(status), ['stale', 'stale', 'refused', 'stale']);
    assert.equal(p.entry().vault, 'atelier');
    const other = place({ apps: 'chatgpt' });
    assert.equal(drive(other, controls)[0].result.structuredContent.controls.status, 'not-allowed');
  });
});

test('Hermes\' assistant gets no way to change a setting: none of these tools is in the server it is given', async () => {
  const p = place({ apps: 'chatgpt,hermes' });
  // The command line `hermes-panel.mjs` and the documentation give Hermes: the project alone.
  for (const given of [{ application: null }, { application: null, panels: false }]) {
    const s = await connect(p, given);
    assert.deepEqual((await s.names()).filter((one) => /control|convention|change|set|write/.test(one)), []);
  }
  const { stderr, status } = spawnSync(process.execPath, [path.join(REPO, 'bin', 'obsidian-mcp-router.mjs'), '--panel-project', p.id, '--panel-app', 'hermes', '--config', p.configPath], { encoding: 'utf8', input: '', timeout: 30_000 });
  assert.notEqual(status, 0, 'the server refuses to be started as Hermes\' with changes');
  assert.ok(stderr.length > 0);
});
