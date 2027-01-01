/**
 * The primary vault's conventions, read and changed from the memory panel of
 * another application (src/helpers/panel-conventions.mjs): on a fictional
 * config in a temporary folder and a stand-in vault kept in memory.
 */
import { after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { ElicitRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { contentSha256 } from '../src/helpers/content-hash.mjs';
import { loadConventionCatalogue } from '../src/helpers/convention-catalogue.mjs';
import { checkChange, readControls, stepsOf } from '../src/helpers/panel-actions.mjs';
import { LOOK_MS, WRITE_MS, readPanelConventions } from '../src/helpers/panel-conventions.mjs';
import { canonicalWorkspaceKey } from '../src/helpers/workspace-bindings.mjs';
import { conventionsSaid } from '../src/memory-page/client.mjs';
import { PAGE_TYPE, pageWords } from '../src/memory-page/page.mjs';
import { createPanelServer } from '../src/panel-server.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const t = pageWords('fr');
const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'panel-conventions-')));
const home = path.join(root, 'home');
fs.mkdirSync(home);
for (const name of ['HOME', 'USERPROFILE']) process.env[name] = home;
process.env.HOMEDRIVE = path.parse(home).root.slice(0, 2);
process.env.HOMEPATH = home.slice(2);
const servers = [];
after(() => {
  for (const s of servers) { s.closeAllConnections(); s.close(); }
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

const START = '# Vault inventé\n\nUne règle à soi.\n';

/** A vault in memory. `before(method, path)` may act first, or answer a status code itself; `null` leaves the request without an answer. */
async function serve() {
  const vault = { files: new Map([['CLAUDE.md', START]]), asked: [], before: () => undefined };
  const server = http.createServer((req, res) => {
    const parts = [];
    req.on('data', (d) => parts.push(d));
    req.on('end', async () => {
      const at = decodeURIComponent(new URL(req.url, 'http://x').pathname);
      const say = (code, body) => { res.statusCode = code; res.setHeader('content-type', 'application/json'); res.end(body === undefined ? '' : JSON.stringify(body)); };
      vault.asked.push(`${req.method} ${at}`);
      const own = await vault.before(req.method, at);
      if (own === null) return undefined;
      if (own) return say(own, { errorCode: own * 100 });
      const body = Buffer.concat(parts).toString('utf8');
      const cas = at.startsWith('/vault-cas/') ? at.slice(11) : null;
      if (cas !== null && req.method === 'PUT') {
        if (!vault.files.has(cas)) return say(409, { reason: 'target-missing' });
        if (contentSha256(vault.files.get(cas)) !== req.headers['if-match-content-sha256']) return say(409, { reason: 'content-changed' });
        vault.files.set(cas, body);
        return say(200, { ok: true, sha256: contentSha256(body) });
      }
      if (req.method === 'GET' && at.endsWith('/')) {
        // As the real one: a folder lists its own entries, and one that is not there is not found.
        const inside = [...vault.files.keys()].filter((file) => `/vault/${file}`.startsWith(at)).map((file) => `/vault/${file}`.slice(at.length).replace(/\/.*$/, '/'));
        return inside.length ? say(200, { files: [...new Set(inside)] }) : say(404, { errorCode: 40400 });
      }
      const name = at.slice('/vault/'.length);
      if (req.method === 'GET' && vault.files.has(name)) { res.setHeader('content-type', 'text/markdown'); return res.end(vault.files.get(name)); }
      if (req.method === 'PUT') { vault.files.set(name, body); return say(204); }
      return say(404, { errorCode: 40400 });
    });
  });
  await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
  servers.push(server);
  vault.base = `http://127.0.0.1:${server.address().port}`;
  vault.writes = () => vault.asked.filter((line) => line.startsWith('PUT'));
  return vault;
}

let serial = 0;
/** A project whose primary is the stand-in vault; `allow`: what its owner allowed. */
async function place({ allow = ['actions', 'conventions'], tier } = {}) {
  serial += 1;
  const dir = path.join(root, `p${serial}`);
  const ws = path.join(dir, 'projet');
  fs.mkdirSync(ws, { recursive: true });
  const vault = await serve();
  const configPath = path.join(dir, 'config.json');
  const key = canonicalWorkspaceKey(ws);
  const read = () => JSON.parse(fs.readFileSync(configPath, 'utf8'));
  const edit = (fn) => { const cfg = read(); fn(cfg.workspaceBindings[key], cfg); fs.writeFileSync(configPath, JSON.stringify(cfg)); };
  fs.writeFileSync(configPath, JSON.stringify({
    portRegistry: {}, vaultNames: {},
    remoteVaults: [{ name: 'atelier', baseUrl: vault.base, apiKey: 'fictional-key' }, { name: 'jardin', baseUrl: 'http://127.0.0.1:1', apiKey: 'fictional-key' }],
    workspaceBindings: { [key]: { vault: 'atelier', also: ['jardin'], locked: false, confirmedAt: '2026-01-01', confirmedVia: 'test', ...(tier ? { primaryTier: { vault: 'atelier', mode: tier } } : {}) } },
  }));
  const owner = (...args) => {
    const { status, stdout, stderr } = spawnSync(process.execPath, [path.join(REPO, 'scripts', 'panel-project.mjs'), ...args], { cwd: dir, encoding: 'utf8', env: { ...process.env, OBSIDIAN_ROUTER_CONFIG: configPath } });
    return { status, stderr, ...JSON.parse(stdout) };
  };
  const { id } = owner('allow', '--workspace', ws, '--label', 'Projet');
  const conventions = (verb, ...more) => owner(`${verb}-conventions`, '--project', id, ...more);
  if (allow.includes('actions')) owner('allow-actions', '--project', id, '--app', 'chatgpt,hermes');
  if (allow.includes('conventions')) conventions('allow', '--vault', 'atelier');
  const server = { project: id, configPath, application: 'chatgpt' };
  const seal = () => readControls(server).seal;
  return {
    dir, ws, id, vault, read, edit, owner, conventions, server, configPath, seal,
    said: async () => (await readPanelConventions(server)).conventions,
    async isOn(name) { return (await this.said()).items.find((c) => c.id === name).isOn; },
    async go(change, given = seal()) {
      const { prepare, apply } = await stepsOf(change);
      const { status, question } = await prepare(server, change, given, t);
      return { asked: question ?? null, status: status ?? (await apply(server, change, given)).status };
    },
  };
}

const turn = (value, isOn) => ({ action: 'convention', value, isOn });

test('a closed shape: one convention, on or off, and nothing else beside it', () => {
  assert.deepEqual(checkChange(turn('source-type', true)), turn('source-type', true));
  // Another vault's than the primary's, named.
  assert.deepEqual(checkChange({ ...turn('source-type', true), vault: 'jardin' }), { ...turn('source-type', true), vault: 'jardin' });
  for (const bad of [{ action: 'convention', value: 'x' }, turn('x', 'true'), { ...turn('x', true), keepOld: true }, { ...turn('x', true), vault: 7 }, { ...turn('x', true), vault: '' }, { action: 'rights', value: 'soft', isOn: true }, turn(7, true)]) {
    assert.equal(checkChange(bad), null, JSON.stringify(bad));
  }
  assert.ok(LOOK_MS + WRITE_MS <= 11000, 'both, with the start of the program, under the 12 seconds the Hermes plugin gives');
});

describe('reading', () => {
  test('needs an authorization of its own, for the vault that is the primary, and contacts nobody before', async () => {
    const p = await place({ allow: ['actions'] });
    assert.deepEqual(await p.said(), { status: 'not-allowed' });
    assert.equal(p.conventions('allow').status, 1);
    assert.deepEqual(p.conventions('allow', '--vault', 'jardin').conventions, ['jardin']);
    assert.deepEqual(await p.said(), { status: 'not-allowed' });
    assert.deepEqual(p.vault.asked, []);
    const allowed = p.conventions('allow', '--vault', 'atelier');
    assert.deepEqual(allowed.conventions, ['atelier', 'jardin']);
    assert.match(allowed.covers, /every workspace and member/);
    const said = await p.said();
    assert.deepEqual(said.items.map((c) => c.id), loadConventionCatalogue().catalogue.filter((c) => !c.retired).map((c) => c.id));
    assert.ok(said.items.every((c) => !c.isOn));
    assert.ok(conventionsSaid(said, 'atelier'), 'what the engine says is what the page accepts');
    assert.equal(conventionsSaid(said, 'jardin'), null);
    assert.deepEqual(p.vault.writes(), []);
    // The recent files are another authorization.
    assert.deepEqual(p.owner('list').projects.find((one) => one.id === p.id).recent, []);
  });

  test('withdrawn, revoked with the project, or for a vault that was replaced: nothing is read', async () => {
    const p = await place();
    const kept = fs.readFileSync(p.configPath, 'utf8');
    for (const undo of [() => p.conventions('revoke'), () => p.conventions('revoke', '--vault', 'atelier'),
      () => { p.owner('revoke', '--project', p.id); p.owner('allow', '--workspace', p.ws); },
      () => p.edit((entry, cfg) => { cfg.remoteVaults[0].baseUrl += '/autre'; }),
      () => p.edit((entry) => { Object.assign(entry, { vault: 'jardin', also: ['atelier'] }); })]) {
      fs.writeFileSync(p.configPath, kept);
      assert.equal((await p.said()).status, 'found', 'control');
      undo();
      const count = p.vault.asked.length;
      assert.deepEqual(await p.said(), { status: 'not-allowed' }, String(undo));
      assert.equal(p.vault.asked.length, count);
    }
  });

  test('revoking the project leaves nothing of it in the settings', async () => {
    const p = await place();
    assert.equal(p.read().panelProjects.projects[p.id].conventions.length, 1, 'control');
    p.owner('revoke', '--project', p.id);
    assert.equal(p.read().panelProjects.projects[p.id].conventions, undefined);
  });

  test('withdrawn while the vault answers: the answer is not given', async () => {
    const p = await place();
    p.vault.before = (method, at) => { if (at === '/vault/CLAUDE.md') p.edit((entry, cfg) => { delete cfg.panelProjects.projects[p.id].conventions; }); };
    assert.deepEqual(await p.said(), { status: 'not-allowed' });
  });

  test('silence, a failure and two files of rules are never shown as conventions turned off', async () => {
    const p = await place();
    p.vault.before = () => null;
    const start = Date.now();
    assert.deepEqual(await p.said(), { status: 'silent' });
    assert.ok(Date.now() - start < LOOK_MS + 2000);
    p.vault.before = () => 500;
    assert.deepEqual(await p.said(), { status: 'failed' });
    p.vault.before = () => undefined;
    assert.equal((await p.said()).status, 'found', 'control');
    p.vault.files.set('wiki-meta/CLAUDE.md', START);
    assert.deepEqual(await p.said(), { status: 'elsewhere' });
    assert.equal((await p.go(turn('source-type', true))).status, 'failed');
    assert.ok(conventionsSaid({ status: 'elsewhere' }, 'atelier'));
    p.vault.files.delete('CLAUDE.md');
    assert.equal((await p.said()).status, 'found', 'control: that other place alone is read');
    // The file the rules are moving to: in force too, and not one the installer writes in.
    p.vault.files.set('wiki-meta/conventions.md', START);
    assert.deepEqual(await p.said(), { status: 'elsewhere' });
    assert.equal((await p.go(turn('source-type', true))).status, 'failed');
    assert.deepEqual(p.vault.writes(), []);
  });
});

describe('changing', () => {
  test('turned on, then off, each after its question: the rest of the file stays, and a copy is kept', async () => {
    const p = await place({ tier: 'writable' });
    const on = await p.go(turn('source-type', true));
    assert.equal(on.status, 'done');
    assert.match(on.asked.title, /^Activer .*atelier/);
    assert.equal(await p.isOn('source-type'), true);
    assert.ok(p.vault.files.get('CLAUDE.md').startsWith(START.trimEnd()));
    const { asked, status } = await p.go(turn('source-type', false));
    assert.equal(status, 'done');
    assert.match(asked.title, /^Désactiver .*atelier/);
    assert.equal(await p.isOn('source-type'), false);
    assert.match(p.vault.files.get('CLAUDE.md'), /Une règle à soi/);
    assert.ok([...p.vault.files.keys()].length > 1, 'a copy of the file as it was');
  });

  test('on a vault where each write is agreed to, the question says so', async () => {
    const linesIn = async (tier) => (await (await place({ tier })).go(turn('source-type', true))).asked.lines.length;
    assert.equal(await linesIn('soft'), await linesIn('writable') + 1);
  });

  test('not allowed, read only, unknown, already so, or a value to choose: nothing is written', async () => {
    const start = `${START}\n`;
    for (const [given, change, status] of [
      [{ allow: ['actions'] }, turn('source-type', true), 'not-allowed'],
      [{ allow: ['conventions'] }, turn('source-type', true), 'not-allowed'],
      [{ tier: 'locked' }, turn('source-type', true), 'refused'],
      [{}, turn('no-such-one', true), 'refused'],
      [{}, turn('source-type', false), 'stale'],
      [{}, turn('languages', true), 'refused'],
    ]) {
      const p = await place(given);
      p.vault.files.set('CLAUDE.md', start);
      assert.equal((await p.go(change)).status, status, JSON.stringify([given, change]));
      assert.deepEqual(p.vault.writes(), []);
      assert.equal(p.vault.files.get('CLAUDE.md'), start);
    }
    const p = await place();
    assert.equal((await p.go(turn('source-type', true), 'x')).status, 'stale');
    assert.deepEqual(p.vault.writes(), []);
  });

  test('withdrawn and given again while the question was asked: the yes was given under the first one', async () => {
    const p = await place({ tier: 'writable' });
    const drawn = p.seal();
    p.conventions('revoke', '--vault', 'atelier');
    p.conventions('allow', '--vault', 'atelier');
    assert.equal((await p.go(turn('source-type', true), drawn)).status, 'stale');
    assert.deepEqual(p.vault.writes(), []);
    const before = p.seal();
    p.conventions('allow', '--vault', 'jardin');
    assert.equal((await p.go(turn('source-type', true), before)).status, 'done', "another vault's authorization is no matter of this one");
  });

  test('withdrawn or moved between the last look and the write: it is not sent', async () => {
    for (const [meanwhile, status] of [
      [(p) => p.edit((entry, cfg) => { delete cfg.panelProjects.projects[p.id].conventions; }), 'not-allowed'],
      [(p) => p.edit((entry, cfg) => { delete cfg.panelProjects.projects[p.id].actions; }), 'not-allowed'],
      [(p) => p.edit((entry) => { entry.primaryTier = { vault: 'atelier', mode: 'locked' }; }), 'stale'],
    ]) {
      const p = await place({ tier: 'writable' });
      let reads = 0;
      // The look before the question, the look before writing, then the tool's own reading.
      p.vault.before = (method, at) => { if (method === 'GET' && at === '/vault/CLAUDE.md') { reads += 1; if (reads === 3) meanwhile(p); } };
      assert.equal((await p.go(turn('source-type', true))).status, status);
      assert.ok(reads >= 3, 'control: the change came in between');
      assert.deepEqual(p.vault.writes(), []);
      assert.equal(p.vault.files.get('CLAUDE.md'), START);
    }
  });

  test('withdrawn between a protected write the vault does not know and the plain one: the second is not sent', async () => {
    const p = await place({ tier: 'writable' });
    p.vault.before = (method, at) => (at.startsWith('/vault-cas/') ? 404 : undefined);
    assert.equal((await p.go(turn('source-type', true))).status, 'done', 'control: the plain write is the way there');
    p.vault.files.set('CLAUDE.md', START);
    p.vault.asked.length = 0;
    p.vault.before = (method, at) => {
      if (!at.startsWith('/vault-cas/')) return undefined;
      p.edit((entry, cfg) => { delete cfg.panelProjects.projects[p.id].conventions; });
      return 404;
    };
    assert.equal((await p.go(turn('source-type', true))).status, 'not-allowed');
    assert.deepEqual(p.vault.writes(), ['PUT /vault-cas/CLAUDE.md']);
    assert.equal(p.vault.files.get('CLAUDE.md'), START);
  });

  test('too late to be checked in time: the write is not sent', async () => {
    const p = await place({ tier: 'writable' });
    p.vault.before = async (method, at) => {
      if (!at.startsWith('/vault-cas/')) return undefined;
      await new Promise((r) => { setTimeout(r, WRITE_MS - 1500); });
      return 404;
    };
    assert.equal((await p.go(turn('source-type', true))).status, 'slow');
    assert.deepEqual(p.vault.writes(), ['PUT /vault-cas/CLAUDE.md']);
  });

  test('turned off where the protected write is missing, or where it is written twice: said for what it is', async () => {
    const p = await place({ tier: 'writable' });
    await p.go(turn('source-type', true));
    const on = p.vault.files.get('CLAUDE.md');
    p.vault.before = (method, at) => (at.startsWith('/vault-cas/') ? 404 : undefined);
    assert.equal((await p.go(turn('source-type', false))).status, 'no-bridge');
    assert.equal(p.vault.files.get('CLAUDE.md'), on);
    // The route is there and will not take this content: the plugin is not to blame.
    p.vault.before = (method, at) => (at.startsWith('/vault-cas/') ? 413 : undefined);
    assert.equal((await p.go(turn('source-type', false))).status, 'failed');
    p.vault.before = () => undefined;
    p.vault.files.set('CLAUDE.md', `${on}\n${on.slice(START.length)}`);
    p.vault.asked.length = 0;
    assert.deepEqual(await p.go(turn('source-type', false)), { asked: null, status: 'twice' });
    assert.deepEqual(p.vault.writes(), []);
    p.vault.files.set('CLAUDE.md', on);
    assert.equal((await p.go(turn('source-type', false))).status, 'done', 'control');
    const client = fs.readFileSync(path.join(REPO, 'src', 'memory-page', 'client.mjs'), 'utf8');
    for (const status of ['no-bridge', 'slow', 'twice']) assert.ok(client.includes(`'${status}'`), status);
  });

  test('a vault too slow for the change leaves no copy behind it', async () => {
    const p = await place({ tier: 'writable' });
    await p.go(turn('source-type', true));
    const held = [...p.vault.files.keys()];
    const given = p.seal();
    p.vault.asked.length = 0;
    const change = turn('source-type', false);
    const { apply } = await stepsOf(change);
    const wait = (ms) => { p.vault.before = () => new Promise((r) => { setTimeout(r, ms); }); };
    // As many readings as before the copy: made to end where there is room to write, and not for the copy too.
    wait(1);
    let reads = 0;
    p.vault.before = (method) => { if (method === 'GET') reads += 1; else if (reads > 0 && !p.reads) p.reads = reads; };
    assert.equal((await apply(p.server, change, given)).status, 'done', 'control: quick enough');
    for (const name of [...p.vault.files.keys()]) if (!held.includes(name)) p.vault.files.delete(name);
    p.vault.before = () => undefined;
    await p.go(turn('source-type', true));
    p.vault.asked.length = 0;
    wait(Math.round((WRITE_MS - 2400) / p.reads));
    assert.equal((await apply(p.server, change, p.seal())).status, 'slow');
    assert.deepEqual(p.vault.writes(), []);
    assert.deepEqual([...p.vault.files.keys()], held);
  });

  test('the application stops waiting sooner than the step would: nothing is sent', async () => {
    const p = await place({ tier: 'writable' });
    p.server.deadlineAt = Date.now() + 1500;
    assert.equal((await p.go(turn('source-type', true))).status, 'slow');
    assert.deepEqual(p.vault.writes(), []);
    p.server.deadlineAt = Date.now() + 12_000;
    assert.equal((await p.go(turn('source-type', true))).status, 'done', 'control');
  });

  test('done by somebody else between the last look and the write: not said to be changed here', async () => {
    const p = await place({ tier: 'writable' });
    await p.go(turn('source-type', true));
    const on = p.vault.files.get('CLAUDE.md');
    p.vault.files.set('CLAUDE.md', START);
    p.vault.asked.length = 0;
    let reads = 0;
    p.vault.before = (method, at) => { if (method === 'GET' && at === '/vault/CLAUDE.md') { reads += 1; if (reads === 3) p.vault.files.set('CLAUDE.md', on); } };
    assert.equal((await p.go(turn('source-type', true))).status, 'stale');
    assert.deepEqual([reads >= 3, p.vault.writes()], [true, []]);
  });

  test('a file changed by somebody else is not written over; a write without an answer is said to be uncertain', async () => {
    const p = await place({ tier: 'writable' });
    p.vault.before = (method, at) => { if (at.startsWith('/vault-cas/')) p.vault.files.set('CLAUDE.md', '# Autre\n'); };
    assert.equal((await p.go(turn('source-type', true))).status, 'stale');
    assert.equal(p.vault.files.get('CLAUDE.md'), '# Autre\n');
    const q = await place({ tier: 'writable' });
    q.vault.before = (method) => (method === 'PUT' ? null : undefined);
    const start = Date.now();
    assert.equal((await q.go(turn('source-type', true))).status, 'unsure');
    assert.ok(Date.now() - start < LOOK_MS + WRITE_MS + 1000);
  });

  test('a copy that cannot be made: nothing is taken out', async () => {
    const p = await place({ tier: 'writable' });
    await p.go(turn('source-type', true));
    const before = p.vault.files.get('CLAUDE.md');
    p.vault.before = (method, at) => (method === 'PUT' && at.startsWith('/vault/') ? 500 : undefined);
    assert.equal((await p.go(turn('source-type', false))).status, 'failed');
    assert.equal(p.vault.files.get('CLAUDE.md'), before);
  });
});

test('through the panel server: the page\'s own tool, the question, then the change', async () => {
  const p = await place({ tier: 'writable' });
  const server = createPanelServer({ project: p.id, configPath: p.configPath, version: 'test', application: 'chatgpt' });
  const client = new Client({ name: 'test', version: '1' }, { capabilities: { extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: [PAGE_TYPE] } }, elicitation: { form: {} } } });
  const asked = [];
  let action = 'decline';
  client.setRequestHandler(ElicitRequestSchema, async ({ params }) => { asked.push(params.message); return { action, content: {} }; });
  const [here, there] = InMemoryTransport.createLinkedPair();
  await server.connect(there);
  await client.connect(here);
  const call = async (name, args = {}) => (await client.callTool({ name, arguments: args })).structuredContent;
  const change = async (isOn) => {
    const { reading } = (await call('read_panel_controls')).controls;
    return (await call('change_panel_setting', { ...turn('source-type', isOn), reading, language: 'fr' })).change.status;
  };
  assert.equal((await call('read_panel_conventions')).conventions.vault, 'atelier');
  // A no, then a yes, whichever way it goes.
  for (const isOn of [true, false]) {
    action = 'decline';
    assert.equal(await change(isOn), 'declined');
    assert.equal(await p.isOn('source-type'), !isOn);
    action = 'accept';
    assert.equal(await change(isOn), 'done');
    assert.equal(await p.isOn('source-type'), isOn);
  }
  assert.equal(asked.length, 4);
});

test('through what the Hermes plugin starts: nothing is changed before the yes', async () => {
  const p = await place({ tier: 'writable' });
  await p.go(turn('source-type', true));
  const ask = async (question) => {
    const child = spawn(process.execPath, [path.join(REPO, 'src', 'hermes-panel', 'ask.mjs'), '--panel-project', p.id, '--config', p.configPath], { stdio: ['pipe', 'pipe', 'inherit'] });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stdin.end(JSON.stringify(question));
    await new Promise((r) => { child.on('close', r); });
    return JSON.parse(out);
  };
  assert.equal((await ask({ conventions: true })).said.conventions.items.find((c) => c.id === 'source-type').isOn, true);
  const { seal } = await ask({ controls: true });
  const sent = { change: turn('source-type', false), seal, language: 'fr' };
  const first = await ask({ ...sent, confirmed: false });
  assert.equal(first.said.change.status, 'confirm');
  assert.match(first.question.title, /atelier/);
  assert.equal(await p.isOn('source-type'), true);
  assert.equal((await ask({ ...sent, confirmed: true, until: Date.now() })).said.change.status, 'failed', 'nobody waits any more');
  assert.equal(await p.isOn('source-type'), true);
  assert.equal((await ask({ ...sent, confirmed: true, until: Date.now() + 12_000 })).said.change.status, 'done');
  assert.equal(await p.isOn('source-type'), false);
});
