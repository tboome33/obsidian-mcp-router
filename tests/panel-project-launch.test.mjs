/**
 * `--panel-project`, through the real launcher, the real server and the real
 * local script, on fictional vaults: what is answered, and what is NOT done.
 */
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createServeHttp } from '../scripts/serve-http.mjs';
import { loadRegistry } from '../src/registry.mjs';
import { projectSaid } from '../src/memory-page/client.mjs';
import { familyAccessForRegistry, familyIdentityCandidates, isFamilyVault, sharesFamilyKeysInConfig, vaultIdentityKeysInConfig, withActivationAllowed, withFamilyVault, withWorkspaceActivation } from '../src/helpers/family-access.mjs';
import { canonicalWorkspaceKey, normalizeBinding, updateConfigBindings, withBinding, withoutUnboundGrants } from '../src/helpers/workspace-bindings.mjs';
import { isPausedSecondary, writeTierFor } from '../src/helpers/vault-reach.mjs';
import { isFullPath } from '../src/helpers/panel-launch.mjs';
import { HOME_VARS, homeSafeEnv } from './_home-safe-spawn.mjs';
import { answerGuard } from './_slow-runner.mjs';
import { parsePanelLaunch } from '../src/helpers/panel-launch.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BIN = path.join(REPO, 'bin', 'obsidian-mcp-router.mjs');
const OWNER = path.join(REPO, 'scripts', 'panel-project.mjs');
const TRIPWIRE = pathToFileURL(path.join(REPO, 'tests', '_effects-tripwire.mjs')).href;
const FAMILY = 'household-notes';
const TOKEN = ['fictional', 'token', 'for', 'tests'].join('-');
const NOBODY = '00000000-0000-4000-8000-000000000000';
const cleanups = [];
after(async () => { for (const c of cleanups.reverse()) await c(); });

const binding = (vault, also = [], extra = {}) => ({ vault, also, locked: false, confirmedAt: '2026-01-01', confirmedVia: 'test', ...extra });

/** Two projects sharing a vault, a config, and vaults that count requests. */
async function place({ bound = binding('work', ['garden']), extra = {} } = {}) {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'panel-project-')));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  let hits = 0;
  const server = http.createServer((req, res) => {
    hits += 1; req.resume();
    res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{"status":"OK","authenticated":true}');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  cleanups.push(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const ws = path.join(dir, 'one'); const ws2 = path.join(dir, 'two');
  fs.mkdirSync(ws); fs.mkdirSync(ws2);
  // What the launch folder says must have no effect at all.
  fs.writeFileSync(path.join(ws2, '.env'), 'OBSIDIAN_ROUTER_DEFAULT_VAULT=extra\nOBSIDIAN_ROUTER_LOCKED=extra\n');
  const configPath = path.join(dir, 'config.json');
  const write = (cfg) => fs.writeFileSync(configPath, JSON.stringify(cfg, null, 2));
  const read = () => JSON.parse(fs.readFileSync(configPath, 'utf8'));
  write({
    portRegistry: {}, vaultNames: {}, vaultReach: 'declared', openVaults: [],
    remoteVaults: ['work', 'garden', 'extra', FAMILY].map((name) => ({ name, baseUrl: `${base}/${name}`, apiKey: `fictional-key-${name}`, timeoutMs: 3000 })),
    familyAccess: { vault: FAMILY, allowWorkspaceActivation: false, activeWorkspaces: [] },
    workspaceBindings: { [canonicalWorkspaceKey(ws)]: bound, [canonicalWorkspaceKey(ws2)]: binding('extra', ['garden']) },
    ...extra,
  });
  const env = (more = {}) => homeSafeEnv(path.join(dir, 'home'), { OBSIDIAN_ROUTER_CONFIG: configPath, ...more });
  const owner = (...args) => {
    const r = spawnSync(process.execPath, [OWNER, ...args], { cwd: dir, encoding: 'utf8', env: env() });
    return { code: r.status, ...JSON.parse(r.stdout) };
  };
  return { dir, ws, ws2, configPath, write, read, env, owner, hits: () => hits };
}

/** The server as an application starts it: from a folder that is ANOTHER project's. */
async function launch(p, args, { cwd = p.ws2, env = {} } = {}) {
  const log = path.join(p.dir, `effects-${Math.random().toString(36).slice(2)}.log`);
  fs.writeFileSync(log, '');
  const child = spawn(process.execPath, [BIN, ...args], {
    cwd, env: p.env({ NODE_OPTIONS: `--import=${TRIPWIRE}`, TRIPWIRE_LOG: log, ...env }), stdio: ['pipe', 'pipe', 'pipe'],
  });
  let out = ''; let err = ''; let n = 0;
  const waiting = new Map();
  child.stderr.on('data', (d) => { err += d; });
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (d) => {
    out += d;
    for (let i = out.indexOf('\n'); i >= 0; i = out.indexOf('\n')) {
      const m = JSON.parse(out.slice(0, i)); out = out.slice(i + 1);
      waiting.get(m.id)?.(m);
    }
  });
  const rpc = (method, params = {}) => new Promise((resolve, reject) => {
    const id = n += 1;
    const stop = answerGuard(child, (why) => reject(new Error(`${why} waiting for ${method}\n${err}`)));
    waiting.set(id, (m) => { stop(); resolve(m); });
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
  });
  const close = async () => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    const gone = new Promise((r) => child.once('exit', r));
    child.kill(); await gone;
  };
  cleanups.push(close);
  const init = await rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
  child.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
  return {
    rpc, close, capabilities: init.result.capabilities,
    state: async () => {
      const r = (await rpc('tools/call', { name: 'read_panel_state', arguments: {} })).result;
      assert.deepEqual(JSON.parse(r.content[0].text), r.structuredContent);
      // Every answer read through here is one the memory page accepts to draw.
      assert.deepEqual(projectSaid(r.structuredContent.project), r.structuredContent.project);
      return r.structuredContent;
    },
    stderr: () => err,
    effects: () => fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)),
  };
}

const REFUSED = { format: 2, project: { status: 'refused', reason: 'not-authorized' } };
const UNKNOWN = { format: 2, project: { status: 'unknown' } };
/** A vault as answered, by default: remote, with the rights of its role, nothing checked. A field given in `more` wins. */
const tile = (name, role, more = {}) => ({
  name, role, family: false, kind: 'remote', writeTier: role === 'secondary' ? 'soft' : 'writable', paused: false, exclusive: false, state: 'not-checked', ...more,
});
const known = (label, primary, secondaries, more = {}) => ({ format: 2, project: { status: 'known', label, vaults: [
  ...(primary ? [tile(primary, 'primary', more)] : []), ...secondaries.map((v) => (typeof v === 'string' ? tile(v, 'secondary', more) : v)),
] } });
const isEffect = (e) => ['write', 'network', 'launch'].includes(e.kind);
const settle = () => new Promise((r) => setTimeout(r, 1500));

test('the project is the one given at launch, never the launch folder, and nothing is written, contacted or started', async () => {
  const p = await place();
  const { id, vaults } = p.owner('allow', '--workspace', p.ws, '--label', 'Garden project');
  assert.deepEqual(vaults, ['work', 'garden']);
  const before = fs.readFileSync(p.configPath, 'utf8');
  const s = await launch(p, ['--panel-project', id]);
  assert.deepEqual(await s.state(), known('Garden project', 'work', ['garden']));
  await settle();
  const effects = s.effects();
  assert.deepEqual(effects.filter(isEffect), []);
  // The detector sees reads too: the config, and nothing from the launch folder.
  assert.ok(effects.some((e) => e.what.includes(p.configPath)), 'the config read was not seen');
  assert.deepEqual(effects.filter((e) => e.what.includes(p.ws2)), []);
  assert.equal(p.hits(), 0);
  assert.equal(fs.readFileSync(p.configPath, 'utf8'), before);
  for (const secret of ['Garden', 'work', 'garden', p.dir]) assert.ok(!s.stderr().includes(secret), s.stderr());
});

test('control: the full router, started the same way, does write, connect and read that folder', async () => {
  const p = await place();
  const s = await launch(p, ['--config', p.configPath]);
  await s.rpc('tools/call', { name: 'list_vaults', arguments: {} });
  await settle();
  const effects = s.effects();
  for (const kind of ['write', 'network']) assert.ok(effects.some((e) => e.kind === kind), `no ${kind} seen`);
  assert.ok(effects.some((e) => e.kind === 'read' && e.what.includes(path.join(p.ws2, '.env'))));
  assert.ok(p.hits() > 0);
  assert.ok((await s.rpc('tools/list')).result.tools.length > 40, 'without the flag, every tool is there');
});

test('unknown or badly formed project: one neutral answer, and the config is not even opened', async () => {
  const p = await place();
  for (const value of ['unknown', 'Garden project', '../config.json']) {
    const s = await launch(p, ['--panel-project', value]);
    assert.deepEqual(await s.state(), UNKNOWN);
    assert.deepEqual(s.effects().filter((e) => e.what.includes(p.configPath)), []);
    await s.close();
  }
});

test('only the four readings exist: no other tool, no resource, no argument', async () => {
  const p = await place();
  const { id } = p.owner('allow', '--workspace', p.ws, '--label', 'Garden project');
  const s = await launch(p, ['--panel-project', id]);
  assert.deepEqual(Object.keys(s.capabilities), ['tools']);
  const { tools } = (await s.rpc('tools/list')).result;
  assert.deepEqual(tools.map((t) => t.name), ['read_panel_state', 'read_project_resume', 'read_recent_files', 'read_server_memory']);
  // Every word an answer can hold is explained to the model that reads it.
  for (const word of ['role', 'family', 'kind', 'writeTier', 'paused', 'exclusive', 'state', '"writable"', '"soft"', '"locked"',
    '"not-checked"', '"disabled"', '"incomplete"', '"unknown"', '"refused"', '"not-authorized"', '"config-unreadable"']) {
    assert.ok(tools[0].description.includes(word), word);
  }
  assert.match(tools[0].description, /nothing here proves that a vault answers or that a write would succeed/);
  assert.match(tools[0].description, /never present the vault as open, closed or unreachable/);
  assert.match(tools[0].description, /family \(true/);
  const call = async (name, args) => (await s.rpc('tools/call', { name, arguments: args })).result;
  const real = await call('list_vaults', {});
  assert.equal(real.isError, true);
  assert.deepEqual(await call('no_such_tool', {}), real);
  assert.deepEqual(await call('write_file', { vault: 'work', path: 'a.md', content: 'x' }), real);
  const other = await call('read_panel_state', { project: NOBODY });
  assert.equal(other.isError, true);
  assert.ok(!JSON.stringify(other).includes(NOBODY));
  for (const method of ['resources/list', 'resources/read', 'prompts/list']) {
    assert.equal((await s.rpc(method, { uri: 'obsidian://work' })).error?.code, -32601, method);
  }
  assert.equal(p.hits(), 0);
});

test('checked at every call: withdrawn, unreadable, allowed again, on a running server', async () => {
  const p = await place();
  const { id } = p.owner('allow', '--workspace', p.ws, '--label', 'Garden project');
  const s = await launch(p, ['--panel-project', id]);
  const full = known('Garden project', 'work', ['garden']);
  assert.deepEqual(await s.state(), full);
  assert.equal(p.owner('revoke', '--project', id).allowed, false);
  assert.deepEqual(await s.state(), REFUSED);
  // An invented id gets the very same answer.
  assert.deepEqual(await (await launch(p, ['--panel-project', NOBODY])).state(), REFUSED);
  assert.equal(p.owner('allow', '--workspace', p.ws).id, id, 'the id of a project never changes');
  assert.deepEqual(await s.state(), full);
  const good = fs.readFileSync(p.configPath, 'utf8');
  const unreadable = { format: 2, project: { status: 'refused', reason: 'config-unreadable' } };
  for (const bad of ['{ "panelProjects": ', 'null', JSON.stringify({ ...p.read(), familyAccess: { vault: 5 } })]) {
    fs.writeFileSync(p.configPath, bad);
    assert.deepEqual(await s.state(), unreadable);
  }
  fs.rmSync(p.configPath);
  assert.deepEqual(await s.state(), unreadable);
  fs.writeFileSync(p.configPath, good);
  assert.deepEqual(await s.state(), full);
});

test('a vault added later is not shown, a removed one goes, and removed then added again it must be allowed again', async () => {
  const p = await place();
  const { id } = p.owner('allow', '--workspace', p.ws, '--label', 'Garden project');
  const s = await launch(p, ['--panel-project', id]);
  const bind = (vault, also) => updateConfigBindings(p.configPath, (cfg) => withBinding(cfg, p.ws, binding(vault, also)));
  bind('work', ['garden', 'extra']);
  assert.deepEqual(await s.state(), known('Garden project', 'work', ['garden']));
  assert.deepEqual(p.owner('list').projects[0].waiting, ['extra'], 'the person is told, on their computer');
  bind('work', []);
  assert.deepEqual(await s.state(), known('Garden project', 'work', []));
  bind('work', ['garden']);
  assert.deepEqual(await s.state(), known('Garden project', 'work', []));
  p.owner('allow', '--workspace', p.ws);
  assert.deepEqual(await s.state(), known('Garden project', 'work', ['garden']));
  // An allowed secondary that becomes the primary is shown as such; a primary
  // not allowed is not named, and the rest stays readable.
  bind('garden', ['work']);
  assert.deepEqual(await s.state(), known('Garden project', 'garden', ['work']));
  bind('extra', ['garden']);
  assert.deepEqual(await s.state(), known('Garden project', null, ['garden']));
});

test('a name given to another vault is not covered by the authorization', async () => {
  const p = await place();
  const { id } = p.owner('allow', '--workspace', p.ws, '--label', 'Garden project');
  const s = await launch(p, ['--panel-project', id]);
  const cfg = p.read();
  cfg.remoteVaults.find((v) => v.name === 'garden').baseUrl += '-other';
  p.write(cfg);
  assert.deepEqual(await s.state(), known('Garden project', 'work', []));
  // Same address but for the case of its path: a server may hold two vaults.
  const again = p.read();
  again.remoteVaults.find((v) => v.name === 'garden').baseUrl = again.remoteVaults.find((v) => v.name === 'garden').baseUrl.replace('/garden-other', '/GARDEN');
  p.write(again);
  assert.deepEqual(await s.state(), known('Garden project', 'work', []));
});

test('a family vault not activated there leaves no trace: same answer as without it', async () => {
  const p = await place();
  const { id } = p.owner('allow', '--workspace', p.ws, '--label', 'Garden project');
  const s = await launch(p, ['--panel-project', id]);
  const key = canonicalWorkspaceKey(p.ws);
  const set = (b, activeWorkspaces = []) => {
    const cfg = p.read();
    cfg.workspaceBindings[key] = b;
    cfg.familyAccess = { vault: FAMILY, allowWorkspaceActivation: activeWorkspaces.length > 0, activeWorkspaces };
    p.write(cfg);
  };
  const answer = async () => JSON.stringify(await s.state());

  const without = await answer();
  set(binding('work', ['garden', FAMILY]));
  const listed = p.owner('allow', '--workspace', p.ws);
  assert.deepEqual(listed.vaults, ['work', 'garden']);
  assert.ok(!JSON.stringify([listed, p.owner('list')]).includes(FAMILY));
  assert.equal(await answer(), without);
  // As the primary: like a project whose primary is not allowed.
  set(binding(FAMILY, ['garden']));
  const hiddenPrimary = await answer();
  set(binding('extra', ['garden']));
  assert.equal(await answer(), hiddenPrimary);
  // Control: activated there AND allowed, it is named; deactivated, gone at the next call.
  set(binding('work', ['garden', FAMILY]), [key]);
  assert.equal(await answer(), without, 'activation alone is not the authorization');
  assert.deepEqual(p.owner('allow', '--workspace', p.ws).vaults, ['work', 'garden', FAMILY]);
  assert.ok((await answer()).includes(FAMILY));
  set(binding('work', ['garden', FAMILY]));
  assert.equal(await answer(), without);
});

test('two projects sharing a vault stay apart, and one is not shown with the other\'s id', async () => {
  const p = await place();
  const one = p.owner('allow', '--workspace', p.ws, '--label', 'One');
  const two = p.owner('allow', '--workspace', p.ws2, '--label', 'Two');
  assert.notEqual(one.id, two.id);
  assert.deepEqual(await (await launch(p, ['--panel-project', one.id])).state(), known('One', 'work', ['garden']));
  assert.deepEqual(await (await launch(p, ['--panel-project', two.id], { cwd: p.ws })).state(), known('Two', 'extra', ['garden']));
});

test('an authorization does not follow the config to another computer', async () => {
  const p = await place();
  const { id } = p.owner('allow', '--workspace', p.ws, '--label', 'Garden project');
  const two = p.owner('allow', '--workspace', p.ws2, '--label', 'Two');
  const s = await launch(p, ['--panel-project', id]);
  assert.equal((await s.state()).project.status, 'known');
  const file = path.join(p.dir, 'home', '.obsidian-mcp-router', 'panel-installation.id');
  const here = fs.readFileSync(file, 'utf8');
  // Another computer that never allowed anything, then one that did.
  fs.rmSync(file);
  assert.deepEqual(await s.state(), REFUSED);
  assert.deepEqual(p.owner('list').projects.map((x) => x.allowed), [false, false]);
  assert.equal(p.owner('allow', '--workspace', p.ws).id, id);
  assert.notEqual(fs.readFileSync(file, 'utf8'), here);
  assert.equal((await s.state()).project.status, 'known');
  // The other project is still on file, with its name, and still to be allowed here.
  const other = p.owner('list').projects.find((x) => x.id === two.id);
  assert.deepEqual([other.label, other.allowed], ['Two', false]);
});

test('each vault is described from the settings, by the router\'s own rule, and none is contacted', async () => {
  const off = path.resolve('/vaults', 'off'); const on = path.resolve('/vaults', 'on');
  const names = ['garden', 'extra', 'third', 'fourth', 'here', 'turned-off'];
  const p = await place({
    bound: binding('work', names, {
      locked: true, primaryTier: { vault: 'work', mode: 'soft' }, alsoWritable: ['garden', 'extra'], alsoLocked: ['here'], alsoPaused: ['garden'],
    }),
    extra: { portRegistry: { [on]: 27124, [off]: 27126 }, vaultNames: { [on]: 'here', [off]: 'turned-off' } },
  });
  const cfg = p.read();
  const remote = (name, more) => ({ name, baseUrl: `${cfg.remoteVaults[0].baseUrl}-${name}`, apiKey: 'fictional-key', ...more });
  p.write({
    ...cfg, remoteVaults: [...cfg.remoteVaults, remote('third', { enabled: false }), remote('fourth')],
    // Turned off by its folder for one, by its name for the other.
    disabledVaults: [off, 'fourth'], alsoLocked: ['extra'], alsoWritable: ['third', 'work'],
  });
  const { id } = p.owner('allow', '--workspace', p.ws, '--label', 'All');
  const s = await launch(p, ['--panel-project', id]);
  const state = await s.state();
  assert.deepEqual(state.project.vaults, [
    tile('work', 'primary', { writeTier: 'soft', exclusive: true }),
    tile('garden', 'secondary', { writeTier: 'writable', paused: true }),
    tile('extra', 'secondary', { writeTier: 'locked' }),
    tile('third', 'secondary', { writeTier: 'writable', state: 'disabled' }),
    tile('fourth', 'secondary', { state: 'disabled' }),
    tile('here', 'secondary', { kind: 'local', writeTier: 'locked' }),
    tile('turned-off', 'secondary', { kind: 'local', state: 'disabled' }),
  ]);
  // The router itself, on the same config: same rights, same vaults left out.
  const registry = { ...await loadRegistry({ configPath: p.configPath }), workspaceBinding: normalizeBinding(p.read().workspaceBindings[canonicalWorkspaceKey(p.ws)]) };
  for (const v of state.project.vaults) {
    assert.equal(v.writeTier, writeTierFor(v.name, registry) ?? 'writable', v.name);
    assert.equal(v.paused, isPausedSecondary(v.name, registry), v.name);
    const loaded = registry.vaults.find((x) => x.name === v.name);
    assert.equal(v.state === 'disabled', !loaded, v.name);
    if (loaded) assert.equal(v.kind, loaded.type, v.name);
  }
  // Read again at each call.
  updateConfigBindings(p.configPath, (c) => withBinding(c, p.ws, binding('work', ['garden'])));
  assert.deepEqual((await s.state()).project.vaults, [
    tile('work', 'primary', { writeTier: 'soft' }), tile('garden', 'secondary', { paused: true }),
  ]);
  await settle();
  assert.deepEqual(s.effects().filter(isEffect), []);
  assert.deepEqual(s.effects().filter((e) => e.what.includes(on) || e.what.includes(off)), [], 'no vault folder is looked at');
  assert.equal(p.hits(), 0);
  for (const secret of [off, on, 'fictional-key', '127.0.0.1']) assert.ok(!JSON.stringify(state).includes(secret), secret);
});

test('two entries under one name: the first one the settings leave on is described', async () => {
  const folder = path.resolve('/vaults', 'old');
  const local = { portRegistry: { [folder]: 27124 }, vaultNames: { [folder]: 'work' } };
  const p = await place({ bound: binding('work') });
  const base = p.read();
  const remote = base.remoteVaults.find((v) => v.name === 'work');
  const nameOnly = { name: 'work' };
  const cases = [
    ['old folder turned off, new address', { ...local, disabledVaults: [folder], remoteVaults: [remote] }, 'remote', 'not-checked'],
    ['both on: the local one comes first', { ...local, remoteVaults: [remote] }, 'local', 'not-checked'],
    ['the name turned off covers both', { ...local, disabledVaults: ['work'], remoteVaults: [remote] }, 'local', 'disabled'],
    ['remote turned off, beside a damaged entry', { remoteVaults: [{ ...remote, enabled: false }, nameOnly] }, 'remote', 'disabled'],
    ['no key', { remoteVaults: [{ ...remote, apiKey: undefined }] }, 'remote', 'incomplete'],
    ['no address', { remoteVaults: [{ ...nameOnly, apiKey: 'fictional-key', localPath: folder }] }, 'remote', 'incomplete'],
  ];
  for (const [what, more, kind, state] of cases) {
    p.write({ ...base, ...more });
    const { id } = p.owner('allow', '--workspace', p.ws, '--label', 'One');
    const s = await launch(p, ['--panel-project', id]);
    assert.deepEqual((await s.state()).project.vaults, [tile('work', 'primary', { kind, state })], what);
    const loaded = (await loadRegistry({ configPath: p.configPath })).vaults.find((v) => v.name === 'work');
    assert.equal(loaded?.type ?? 'none', state === 'not-checked' ? kind : 'none', `the router: ${what}`);
    await s.close();
  }
});

test('cold start: nothing is done before the first call, not even reading the config', async () => {
  const p = await place();
  const { id } = p.owner('allow', '--workspace', p.ws, '--label', 'Garden project');
  const s = await launch(p, ['--panel-project', id]);
  await s.rpc('tools/list');
  await settle();
  const effects = s.effects();
  assert.deepEqual(effects.filter((e) => isEffect(e) || e.what.includes(p.configPath)), []);
  assert.ok(effects.some((e) => e.kind === 'env'), 'the detector was not there');
  assert.equal(p.hits(), 0);
});

test('a hidden vault changes nothing in the answer, whatever the settings say of it', async () => {
  const p = await place({ bound: binding('work', ['garden']) });
  const { id } = p.owner('allow', '--workspace', p.ws, '--label', 'Garden project');
  const s = await launch(p, ['--panel-project', id]);
  const key = canonicalWorkspaceKey(p.ws);
  const base = p.read();
  const answer = async (bound, more = {}) => {
    p.write({ ...base, workspaceBindings: { ...base.workspaceBindings, [key]: bound }, ...more });
    return JSON.stringify(await s.state());
  };
  const without = await answer(binding('work', ['garden']));
  const none = { panelProjects: base.panelProjects };
  // 'extra' is not allowed there; the family vault is not activated there.
  for (const hidden of ['extra', FAMILY]) {
    assert.equal(await answer(binding('work', ['garden', hidden], { alsoLocked: [hidden], alsoPaused: [hidden] })), without, hidden);
    assert.equal(await answer(binding('work', ['garden']), { alsoLocked: [hidden], alsoWritable: [hidden], disabledVaults: [hidden], openVaults: [hidden] }), without, hidden);
    // Hidden as the primary: neither its lock nor its rights are told.
    const quiet = await answer(binding(hidden, ['garden']));
    assert.equal(await answer(binding(hidden, ['garden'], { locked: true, primaryTier: { vault: hidden, mode: 'locked' } })), quiet, hidden);
    assert.ok(!quiet.includes(hidden) && !quiet.includes('"primary"'));
  }
  // No family vault at all, against one that is not activated: same words.
  const { familyAccess: _, ...cfg } = base;
  p.write({ ...cfg, ...none, panelProjects: undefined });
  const other = p.owner('allow', '--workspace', p.ws, '--label', 'Garden project');
  assert.equal(JSON.stringify(await (await launch(p, ['--panel-project', other.id])).state()), without);
});

test('the family vault activated there is shown without being bound, once allowed, and must be allowed again after a deactivation', async () => {
  const p = await place();
  const { id } = p.owner('allow', '--workspace', p.ws, '--label', 'Garden project');
  const s = await launch(p, ['--panel-project', id]);
  const change = (fn) => updateConfigBindings(p.configPath, fn);
  const activate = (on, ws = p.ws) => change((cfg) => withWorkspaceActivation(cfg, ws, on));
  const plain = known('Garden project', 'work', ['garden']);
  const family = (role = null) => known('Garden project', 'work', ['garden', tile(FAMILY, role, { family: true })]);
  change((cfg) => withActivationAllowed(cfg, true));
  activate(true, p.ws2);
  assert.deepEqual(p.owner('allow', '--workspace', p.ws).vaults, ['work', 'garden'], 'activated in another project');
  activate(true);
  assert.deepEqual(await s.state(), plain, 'activation alone is not the authorization');
  assert.deepEqual(p.owner('list').projects[0].waiting, [FAMILY]);
  assert.deepEqual(p.owner('allow', '--workspace', p.ws).vaults, ['work', 'garden', FAMILY]);
  assert.deepEqual(await s.state(), family());
  // Kept by a change that has nothing to do with it, bound afterwards included.
  change((cfg) => withBinding(cfg, p.ws2, binding('extra', [])));
  assert.deepEqual(await s.state(), family());
  change((cfg) => withBinding(cfg, p.ws, binding('work', ['garden', FAMILY])));
  assert.deepEqual(await s.state(), family('secondary'));
  // Deactivated then activated again, bound or not: asked again.
  for (const also of [['garden', FAMILY], ['garden']]) {
    change((cfg) => withBinding(cfg, p.ws, binding('work', also)));
    p.owner('allow', '--workspace', p.ws);
    assert.ok(JSON.stringify(await s.state()).includes(FAMILY));
    activate(false);
    assert.deepEqual(await s.state(), plain);
    activate(true);
    assert.deepEqual(await s.state(), plain, also.join());
  }
  // A project that uses only the family vault can be allowed; not once deactivated.
  change((cfg) => ({ ...cfg, workspaceBindings: {} }));
  assert.deepEqual(p.owner('allow', '--workspace', p.ws).vaults, [FAMILY]);
  assert.deepEqual((await s.state()).project.vaults, [tile(FAMILY, null, { family: true })]);
  activate(false);
  assert.deepEqual((await s.state()).project.vaults, []);
  assert.match(p.owner('allow', '--workspace', p.ws).error, /Bind one first/);
});

test('a mistake in the flag never starts the full router', async () => {
  const p = await place();
  const cases = [['--panel-project'], ['--panel-project='], ['--panel-project', ''], ['--panel-project', '--config', p.configPath],
    ['--panel-project', 'unknown', '--panel-project', 'unknown'], ['--panel-project', 'unknown', '--no-watch'],
    ['--attach', 'work', '--panel-project', 'unknown'], ['--plugin-installs', '--panel-project', 'unknown'], ['--help', '--panel-project', 'unknown'],
    ['--panel-project', 'unknown', '--config', 'config.json'], ['--config', p.configPath, '--panel-project']];
  for (const args of cases) {
    const r = spawnSync(process.execPath, [BIN, ...args], { cwd: p.ws2, env: p.env(), input: '', encoding: 'utf8' });
    assert.equal(r.status, 2, `${args.join(' ')} → ${r.status} ${r.stderr}`);
    // Stopped before the launch folder's own file was read.
    assert.ok(!r.stderr.includes('.env'), r.stderr);
  }
  // A host whose own setting is a relative path is refused too.
  const r = spawnSync(process.execPath, [BIN, '--panel-project', 'unknown'], { cwd: p.dir, env: p.env({ OBSIDIAN_ROUTER_CONFIG: 'config.json' }), input: '', encoding: 'utf8' });
  assert.equal(r.status, 2);
  // On Windows a path without its drive depends on the drive one starts from.
  for (const [file, full] of [['\\config.json', false], ['/config.json', false], ['C:config.json', false], ['C:\\config.json', true], ['c:/config.json', true], ['\\\\server\\share\\config.json', true]]) {
    assert.equal(isFullPath(file, path.win32), full, file);
  }
  assert.ok(isFullPath('/config.json', path.posix) && !isFullPath('config.json', path.posix));
});

test('the local script refuses what it cannot do safely, and writes nothing then', async () => {
  const p = await place({ bound: binding(FAMILY) });
  const before = fs.readFileSync(p.configPath, 'utf8');
  const nowhere = path.join(p.dir, 'home');
  for (const args of [['allow', '--workspace', 'two', '--label', 'x'], ['allow', '--workspace', p.ws2], ['allow', '--workspace', nowhere, '--label', 'x'],
    ['allow', '--workspace', p.ws, '--label', 'only a hidden vault'], ['allow', '--workspace', p.ws2, '--label', 'two\nlines'],
    ['allow', '--workspace', p.ws2, '--label', 'x'.repeat(81)], ['revoke', '--project', NOBODY], ['revoke'], ['open'], [], ['list', '--workspace', p.ws]]) {
    const r = p.owner(...args);
    assert.equal(r.code, 1, args.join(' '));
    assert.ok(r.error && !r.error.includes(FAMILY), r.error);
  }
  assert.equal(fs.readFileSync(p.configPath, 'utf8'), before);
  // A relative config setting, which the servers refuse, is refused here too.
  const relative = spawnSync(process.execPath, [OWNER, 'allow', '--workspace', p.ws2, '--label', 'x'], { cwd: p.dir, encoding: 'utf8', env: p.env({ OBSIDIAN_ROUTER_CONFIG: 'config.json' }) });
  assert.equal(relative.status, 1);
  assert.match(JSON.parse(relative.stdout).error, /absolute/);
  assert.equal(fs.readFileSync(p.configPath, 'utf8'), before);
  p.write({ ...p.read(), panelProjects: { version: 2, projects: {} } });
  const newer = fs.readFileSync(p.configPath, 'utf8');
  assert.equal(p.owner('allow', '--workspace', p.ws2, '--label', 'Two').code, 1);
  assert.equal(fs.readFileSync(p.configPath, 'utf8'), newer);
});

test('a git worktree: the binding of its main checkout, without reading the worktree at each call', async () => {
  const p = await place();
  const git = (...a) => {
    const r = spawnSync('git', ['-C', p.ws, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...a], { encoding: 'utf8', env: p.env() });
    assert.equal(r.status, 0, r.stderr);
  };
  git('init', '-q'); git('commit', '-q', '--allow-empty', '-m', 'x');
  const tree = path.join(p.dir, 'tree');
  git('worktree', 'add', '-q', tree);
  const { id } = p.owner('allow', '--workspace', tree, '--label', 'Tree');
  const s = await launch(p, ['--panel-project', id]);
  assert.deepEqual(await s.state(), known('Tree', 'work', ['garden']));
  assert.deepEqual(s.effects().filter((e) => e.what.includes(tree)), []);
  // Its own binding, once it has one, wins; a vault the person did not allow stays out.
  updateConfigBindings(p.configPath, (cfg) => withBinding(cfg, tree, binding('work', ['extra'])));
  assert.deepEqual(await s.state(), known('Tree', 'work', []));

  // An entry the router would not pass on to a worktree is not shown either.
  const cfg = p.read();
  delete cfg.workspaceBindings[canonicalWorkspaceKey(tree)];
  p.write(cfg);
  assert.equal(p.owner('allow', '--workspace', tree).id, id);
  assert.deepEqual(await s.state(), known('Tree', 'work', ['garden']));
  cfg.panelProjects = p.read().panelProjects;
  cfg.workspaceBindings[canonicalWorkspaceKey(p.ws)].primaryTier = { vault: 'work', mode: 'not-a-mode' };
  p.write(cfg);
  assert.deepEqual(await s.state(), known('Tree', null, []));
});

test('a binding stored under a relative folder is never followed', async () => {
  const p = await place();
  const { id } = p.owner('allow', '--workspace', p.ws, '--label', 'One');
  const cfg = p.read();
  cfg.workspaceBindings.one = cfg.workspaceBindings[canonicalWorkspaceKey(p.ws)];
  delete cfg.workspaceBindings[canonicalWorkspaceKey(p.ws)];
  p.write(cfg);
  for (const cwd of [p.dir, p.ws2]) {
    assert.deepEqual(await (await launch(p, ['--panel-project', id], { cwd })).state(), known('One', null, []));
  }
  assert.equal(p.owner('allow', '--workspace', p.ws).code, 1);
});

test('another family vault withdraws the authorization, and choosing the first one again does not bring it back', async () => {
  const p = await place();
  const { id } = p.owner('allow', '--workspace', p.ws, '--label', 'One');
  const other = p.owner('allow', '--workspace', p.ws2, '--label', 'Two');
  const s = await launch(p, ['--panel-project', id]);
  const choose = (vault) => updateConfigBindings(p.configPath, (cfg) => ({ ...cfg, familyAccess: { ...cfg.familyAccess, vault } }));
  // Another setting of the block changes nothing.
  updateConfigBindings(p.configPath, (cfg) => ({ ...cfg, familyAccess: { ...cfg.familyAccess, allowWorkspaceActivation: true } }));
  assert.equal((await s.state()).project.status, 'known');
  choose('extra');
  assert.deepEqual(await s.state(), REFUSED);
  choose(FAMILY);
  assert.deepEqual(await s.state(), REFUSED);
  assert.deepEqual(p.owner('list').projects.map((x) => [x.id, x.label, x.allowed]), [[id, 'One', false], [other.id, 'Two', false]]);
  p.owner('allow', '--workspace', p.ws);
  assert.deepEqual(await s.state(), known('One', 'work', ['garden']));
});

test('over HTTP: the same answer, for that project only; of the HTTP server\'s environment, only the address of the dedicated server', { timeout: 20000 }, async () => {
  const p = await place();
  const { id } = p.owner('allow', '--workspace', p.ws, '--label', 'Garden project');
  const agentAsked = [];
  const agent = http.createServer((req, res) => {
    agentAsked.push([req.url, req.headers['x-view-token']]);
    res.end('{"totalBytes":1000,"availableBytes":400}');
  });
  await new Promise((r) => agent.listen(0, '127.0.0.1', r));
  const address = `http://127.0.0.1:${agent.address().port}`;
  p.owner('allow-server-memory', '--project', id, '--server', address);
  // The token file stays empty: the one of the computer running the tests is never read.
  const given = {
    OBSIDIAN_ROUTER_CONFIG: p.configPath, OBSIDIAN_ROUTER_HTTP_TOKEN: TOKEN, OBSIDIAN_ROUTER_VIEW_AGENT_URL: address,
    OBSIDIAN_ROUTER_VIEW_AGENT_TOKEN: 'fictional-token', OBSIDIAN_ROUTER_VIEW_AGENT_TOKEN_FILE: '',
  };
  const saved = Object.fromEntries(Object.keys(given).map((n) => [n, process.env[n]]));
  Object.assign(process.env, given);
  const log = path.join(p.dir, 'http-effects.log');
  const stack = createServeHttp({
    token: TOKEN, port: 0, panelProject: id, childCwd: p.ws2, log: () => {},
    childEnv: { ...Object.fromEntries(HOME_VARS.map((n) => [n, p.env()[n] ?? ''])), NODE_OPTIONS: `--import=${TRIPWIRE}`, TRIPWIRE_LOG: log },
  });
  cleanups.push(() => {
    agent.closeAllConnections(); agent.close();
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  });
  const { port } = await stack.listen();
  const client = new Client({ name: 'test', version: '1' });
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${TOKEN}` } },
    }));
    assert.deepEqual((await client.listTools()).tools.map((t) => t.name), ['read_panel_state', 'read_project_resume', 'read_recent_files', 'read_server_memory']);
    const { structuredContent } = await client.callTool({ name: 'read_panel_state', arguments: {} });
    assert.deepEqual(structuredContent, known('Garden project', 'work', ['garden']));
    assert.deepEqual(projectSaid(structuredContent.project), structuredContent.project);
    const effects = fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
    assert.deepEqual(effects.filter(isEffect), []);
    const names = JSON.parse(effects.find((e) => e.kind === 'env').what);
    assert.deepEqual(names.filter((n) => n.startsWith('OBSIDIAN_ROUTER_')).sort(), ['OBSIDIAN_ROUTER_VIEW_AGENT_TOKEN', 'OBSIDIAN_ROUTER_VIEW_AGENT_TOKEN_FILE', 'OBSIDIAN_ROUTER_VIEW_AGENT_URL']);
    assert.deepEqual(agentAsked, []);
    assert.equal((await client.callTool({ name: 'read_server_memory', arguments: {} })).structuredContent.memory.usedBytes, 600);
    assert.deepEqual(agentAsked, [['/memory', 'fictional-token']]);
  } finally { await client.close(); stack.server.closeAllConnections(); await stack.close(); }
  process.env.OBSIDIAN_ROUTER_CONFIG = 'config.json';
  assert.throws(() => createServeHttp({ token: TOKEN, port: 0, panelProject: id }), /absolute/);
  // On the command line: a wrong value stops it before it listens.
  for (const args of [['--panel-project'], ['--panel-project', id, '--panel-project', id]]) {
    const r = spawnSync(process.execPath, [path.join(REPO, 'scripts', 'serve-http.mjs'), ...args], { env: p.env(), encoding: 'utf8', timeout: 20000 });
    assert.equal(r.status, 2, r.stderr);
  }
});

test('over HTTP, a mistake that swallows the flag does not start the full router', () => {
  for (const args of [['--port', '--panel-project', '--port', '27301'], ['--session-timeout-min', '--panel-project', '--session-timeout-min', '5'], ['--panel-project=unknown']]) {
    const r = spawnSync(process.execPath, [path.join(REPO, 'scripts', 'serve-http.mjs'), ...args], {
      env: homeSafeEnv(fs.realpathSync.native(os.tmpdir()), { OBSIDIAN_ROUTER_HTTP_TOKEN: '' }), encoding: 'utf8', timeout: 15000,
    });
    assert.equal(r.status, 2, `${args.join(' ')} → ${r.status} ${r.stderr}`);
  }
});

test('unusable dependencies: it stops and says so, it never installs anything', async () => {
  const p = await place();
  const copy = path.join(p.dir, 'install');
  for (const d of ['bin', 'src']) fs.cpSync(path.join(REPO, d), path.join(copy, d), { recursive: true });
  fs.copyFileSync(path.join(REPO, 'package.json'), path.join(copy, 'package.json'));
  // Damaged rather than absent: a copy in a parent folder must not be found.
  const sdk = path.join(copy, 'node_modules', '@modelcontextprotocol', 'sdk');
  fs.mkdirSync(sdk, { recursive: true });
  fs.writeFileSync(path.join(sdk, 'package.json'), '{"name":"@modelcontextprotocol/sdk","version":"0.0.0","exports":{}}');
  const log = path.join(p.dir, 'install-effects.log');
  fs.writeFileSync(log, '');
  const r = spawnSync(process.execPath, [path.join(copy, 'bin', 'obsidian-mcp-router.mjs'), '--panel-project', 'unknown'], {
    cwd: p.ws2, env: p.env({ NODE_OPTIONS: `--import=${TRIPWIRE}`, TRIPWIRE_LOG: log }), input: '', encoding: 'utf8',
  });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /panel server could not start \(ERR_/);
  const effects = fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  assert.deepEqual(effects.filter(isEffect), []);
  assert.deepEqual(fs.readdirSync(sdk), ['package.json']);
});

const LOCAL = { kind: 'local' };
const HOMELY = tile('homely', 'secondary', { ...LOCAL, family: true });

test('local vaults: a reading looks at no vault folder; another name of the family folder is never allowed', async () => {
  const p = await place();
  const folder = (name) => { const d = path.join(p.dir, 'vaults', name); fs.mkdirSync(d, { recursive: true }); return d; };
  const [work, home] = [folder('w'), folder('h')];
  const linked = path.join(p.dir, 'vaults', 'link');
  fs.symlinkSync(home, linked, 'junction');
  const cfg = p.read();
  const key = canonicalWorkspaceKey(p.ws);
  const set = (family) => p.write({ ...p.read(), familyAccess: { vault: family, allowWorkspaceActivation: false, activeWorkspaces: [] } });
  p.write({
    ...cfg, remoteVaults: [],
    portRegistry: { [work]: 27124, [home]: 27126, [linked]: 27128 },
    vaultNames: { [work]: 'work', [home]: 'homely', [linked]: 'other-name' },
    workspaceBindings: { [key]: binding('work', ['homely', 'other-name']) },
  });
  set('homely');
  const { id, vaults } = p.owner('allow', '--workspace', p.ws, '--label', 'Local');
  assert.deepEqual(vaults, ['work'], 'the linked folder is the family vault under another name');
  const s = await launch(p, ['--panel-project', id]);
  assert.deepEqual(await s.state(), known('Local', 'work', [], LOCAL));
  assert.deepEqual(s.effects().filter((e) => e.what.toLowerCase().includes(`${path.sep}vaults`) || e.what.includes('/vaults')), []);
  assert.ok(s.effects().some((e) => e.kind === 'look'), 'the detector saw no lookup at all');

  // Allowed while ordinary, then declared the family vault: nothing is shown
  // until the person allows the project again, linked name included.
  set(null);
  assert.deepEqual(await s.state(), REFUSED);
  assert.deepEqual(p.owner('allow', '--workspace', p.ws).vaults, ['work', 'homely', 'other-name']);
  assert.deepEqual(await s.state(), known('Local', 'work', ['homely', 'other-name'], LOCAL));
  set('homely');
  assert.deepEqual(await s.state(), REFUSED);
  p.owner('allow', '--workspace', p.ws);
  assert.deepEqual(await s.state(), known('Local', 'work', [], LOCAL));
});

test('local vaults: one that takes the family vault\'s port after the authorization is no longer named', async () => {
  const p = await place();
  const [work, home, other] = ['w', 'h', 'x'].map((n) => path.join(p.dir, 'vaults', n));
  const cfg = {
    ...p.read(), remoteVaults: [],
    portRegistry: { [work]: 27124, [home]: 27126, [other]: 27128 },
    vaultNames: { [work]: 'work', [home]: 'homely', [other]: 'other' },
    workspaceBindings: { [canonicalWorkspaceKey(p.ws)]: binding('work', ['homely', 'other']) },
    familyAccess: { vault: 'homely', allowWorkspaceActivation: false, activeWorkspaces: [] },
  };
  p.write(cfg);
  const { id } = p.owner('allow', '--workspace', p.ws, '--label', 'Local');
  const s = await launch(p, ['--panel-project', id]);
  assert.deepEqual(await s.state(), known('Local', 'work', ['other'], LOCAL));
  for (const ports of [{ [other]: 27126 }, { [home]: 27128 }]) {
    p.write({ ...p.read(), portRegistry: { ...cfg.portRegistry, ...ports } });
    assert.deepEqual(await s.state(), known('Local', 'work', [], LOCAL));
  }
  // Activated here, the family vault goes by its own name, never by another.
  p.write({ ...p.read(), portRegistry: cfg.portRegistry, familyAccess: { ...cfg.familyAccess, allowWorkspaceActivation: true, activeWorkspaces: [canonicalWorkspaceKey(p.ws)] } });
  assert.deepEqual(p.owner('allow', '--workspace', p.ws).vaults, ['work', 'homely', 'other']);
  assert.deepEqual(await s.state(), known('Local', 'work', [HOMELY, 'other'], LOCAL));
  p.write({ ...p.read(), portRegistry: { ...cfg.portRegistry, [other]: 27126 } });
  assert.deepEqual(await s.state(), known('Local', 'work', [HOMELY], LOCAL));
  p.write({ ...p.read(), familyAccess: cfg.familyAccess });
  // An ordinary port change keeps the vault.
  p.write({ ...p.read(), portRegistry: { ...cfg.portRegistry, [other]: 27140 } });
  assert.deepEqual(await s.state(), known('Local', 'work', ['other'], LOCAL));
});

test('a damaged computer id is said, with the way out; a relative folder in the block is refused', async () => {
  const p = await place();
  const file = path.join(p.dir, 'home', '.obsidian-mcp-router', 'panel-installation.id');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '');
  const before = fs.readFileSync(p.configPath, 'utf8');
  const r = p.owner('allow', '--workspace', p.ws, '--label', 'Garden project');
  assert.equal(r.code, 1);
  assert.ok(r.error.includes(file) && /Delete it/.test(r.error), r.error);
  assert.equal(fs.readFileSync(p.configPath, 'utf8'), before);
  fs.rmSync(file);
  const { id } = p.owner('allow', '--workspace', p.ws, '--label', 'Garden project');
  const s = await launch(p, ['--panel-project', id]);
  assert.equal((await s.state()).project.status, 'known');
  for (const field of ['workspace', 'bindingKey']) {
    const cfg = p.read();
    cfg.panelProjects.projects[id][field] = '.';
    p.write(cfg);
    assert.deepEqual(await s.state(), REFUSED);
    cfg.panelProjects.projects[id][field] = canonicalWorkspaceKey(p.ws);
    p.write(cfg);
    assert.equal((await s.state()).project.status, 'known');
  }
});

test('the family vault registered a second time as a remote one is recognised by any address of this computer', async () => {
  const p = await place();
  const [work, home] = ['w', 'h'].map((n) => path.join(p.dir, 'vaults', n));
  const at = (baseUrl) => p.write({
    ...p.read(), portRegistry: { [work]: { https: 27124, http: 27123 }, [home]: { https: 27126, http: 27125 } }, vaultNames: { [work]: 'work', [home]: 'homely' },
    remoteVaults: [{ name: 'second', baseUrl, apiKey: 'fictional-key' }],
    workspaceBindings: { [canonicalWorkspaceKey(p.ws)]: binding('work', ['second']) },
    familyAccess: { vault: 'homely', allowWorkspaceActivation: false, activeWorkspaces: [] },
  });
  for (const own of ['https://127.0.0.1:27126', 'http://127.0.0.1:27125', 'https://localhost:27126', 'http://LOCALHOST:27125/', 'https://[::1]:27126']) {
    at(own);
    assert.deepEqual(p.owner('allow', '--workspace', p.ws, '--label', 'Local').vaults, ['work'], own);
  }
  // The port the family vault really uses, when the config keeps an old one.
  const settings = (folder, port, insecurePort, enableInsecureServer) => {
    const plugin = path.join(folder, '.obsidian', 'plugins', 'obsidian-local-rest-api');
    fs.mkdirSync(plugin, { recursive: true });
    fs.writeFileSync(path.join(plugin, 'data.json'), JSON.stringify({ port, insecurePort, enableInsecureServer, apiKey: 'fictional-key' }));
  };
  const allowed = () => p.owner('allow', '--workspace', p.ws, '--label', 'Local').vaults;
  settings(home, 27126, 27155, true);
  at('http://localhost:27155');
  assert.deepEqual(allowed(), ['work']);
  assert.deepEqual(p.owner('list').projects[0].waiting, []);
  at('http://localhost:27125');
  assert.deepEqual(allowed(), ['work', 'second'], 'the old number is somebody else');
  settings(home, 27126, 27155, false);
  at('http://localhost:27155');
  assert.deepEqual(allowed(), ['work', 'second'], 'switched off: not this vault');
  fs.renameSync(path.join(home, '.obsidian'), path.join(home, 'unused'));
  // Two local vaults that keep the same http number are still two vaults.
  at('https://192.0.2.1:1');
  p.write({ ...p.read(), portRegistry: { [work]: { https: 27124, http: 27123 }, [home]: { https: 27126, http: 27123 } } });
  assert.deepEqual(p.owner('allow', '--workspace', p.ws, '--label', 'Local').vaults, ['work', 'second']);
  // The other way round: the family vault is the remote entry.
  at('http://localhost:27123');
  p.write({ ...p.read(), familyAccess: { vault: 'second', allowWorkspaceActivation: false, activeWorkspaces: [] } });
  assert.equal(p.owner('allow', '--workspace', p.ws, '--label', 'Local').code, 1, 'work is that same vault');
  // Another vault of this computer, and the same port elsewhere, stay ordinary.
  for (const other of ['http://localhost:27140', 'https://192.0.2.1:27126', 'https://127.0.0.1:27125', 'https://127.0.0.2:27126']) {
    at(other);
    const { id, vaults } = p.owner('allow', '--workspace', p.ws, '--label', 'Local');
    assert.deepEqual(vaults, ['work', 'second'], other);
    // The address changes to the family vault's afterwards.
    if (other.endsWith('27140')) {
      const s = await launch(p, ['--panel-project', id]);
      assert.deepEqual(await s.state(), known('Local', 'work', [tile('second', 'secondary')], LOCAL));
      p.write({ ...p.read(), remoteVaults: [{ name: 'second', baseUrl: 'http://localhost:27125', apiKey: 'fictional-key' }] });
      assert.deepEqual(await s.state(), known('Local', 'work', [], LOCAL));
    }
  }
});

test('a folder written for another system: same vault from any drive, and its projects are left alone here', () => {
  const foreign = path.sep === '\\' ? '/srv/notes' : 'C:\\notes';
  const cfg = { remoteVaults: [{ name: 'work', baseUrl: 'https://notes.example.invalid', apiKey: 'fictional-key', localPath: foreign }] };
  const keys = vaultIdentityKeysInConfig(cfg, 'work');
  assert.deepEqual(keys.filter((k) => k.startsWith('path:')), [`path:${foreign}`]);

  const grant = { at: 'now', installation: NOBODY, family: null, vaults: [{ name: 'work', identity: 'x' }] };
  const project = { workspace: foreign, bindingKey: foreign, label: 'Elsewhere', grant };
  const there = { ...cfg, workspaceBindings: { [foreign]: binding('work') }, panelProjects: { version: 1, projects: { [NOBODY]: project } } };
  assert.equal(withoutUnboundGrants(there), there);
  // Its binding taken out from here withdraws it like any other.
  assert.deepEqual(withoutUnboundGrants({ ...there, workspaceBindings: {} }, there).panelProjects.projects[NOBODY].grant.vaults, []);
  // Another family vault still withdraws it.
  const chosen = withoutUnboundGrants({ ...there, familyAccess: { vault: 'homely', allowWorkspaceActivation: false, activeWorkspaces: [] } }, there);
  assert.equal(chosen.panelProjects.projects[NOBODY].grant, null);
});

test('the same rule on the loaded vaults: a served http port counts against a remote entry, never between local ones', () => {
  const cfg = { familyAccess: { vault: 'homely', allowWorkspaceActivation: false, activeWorkspaces: [] } };
  const local = (name, port, insecurePort, httpEnabled = true) => ({ name, type: 'local', path: path.resolve('/vaults', name), baseUrl: `https://127.0.0.1:${port}`, insecurePort, httpEnabled });
  const remote = { name: 'second', type: 'remote', baseUrl: 'http://localhost:27123' };
  const aliases = (...vaults) => familyAccessForRegistry(cfg, familyIdentityCandidates(vaults)).aliases;
  assert.deepEqual(aliases(local('homely', 27126, 27123), local('work', 27124, 27123), remote), ['second']);
  assert.deepEqual(aliases(local('homely', 27126, 27123, false), remote), []);
  assert.deepEqual(aliases({ ...remote, name: 'homely' }, local('work', 27124, 27123), local('other', 27128, 27125)), ['work']);
  // Three names of one vault: the family one by https, the third by http.
  const byHttps = { name: 'homely', type: 'remote', baseUrl: 'https://localhost:27124' };
  assert.deepEqual(aliases(byHttps, local('work', 27124, 27123), remote, local('other', 27128, 27123)), ['work', 'second']);
});

test('the family vault disabled in the router still has its other name recognised, by the port it really uses', async () => {
  const p = await place();
  const home = path.join(p.dir, 'vaults', 'h');
  const plugin = path.join(home, '.obsidian', 'plugins', 'obsidian-local-rest-api');
  fs.mkdirSync(plugin, { recursive: true });
  p.write({
    portRegistry: { [home]: { https: 27126, http: 27125 } }, vaultNames: { [home]: 'homely' }, disabledVaults: ['homely'],
    remoteVaults: [{ name: 'second', baseUrl: 'http://localhost:27155', apiKey: 'fictional-key' }], vaultReach: 'all',
    familyAccess: { vault: 'homely', allowWorkspaceActivation: false, activeWorkspaces: [] },
  });
  for (const enableInsecureServer of [true, false]) {
    fs.writeFileSync(path.join(plugin, 'data.json'), JSON.stringify({ port: 27126, insecurePort: 27155, enableInsecureServer, apiKey: 'fictional-key' }));
    const registry = await loadRegistry({ configPath: p.configPath });
    assert.equal(isFamilyVault('second', registry), enableInsecureServer);
  }
});

test('the config alone never closes a vault for the http number it keeps', () => {
  const work = path.resolve('/vaults', 'work');
  const cfg = {
    portRegistry: { [work]: { https: 27124, http: 27123 } }, vaultNames: { [work]: 'work' }, openVaults: ['work'],
    remoteVaults: [{ name: 'second', baseUrl: 'http://localhost:27123', apiKey: 'fictional-key' }],
  };
  assert.deepEqual(withFamilyVault(cfg, 'second').openVaults, ['work']);
});

test('a folder of the family vault written for another system does not take the launch drive', { skip: path.sep !== '\\' && 'Windows only' }, () => {
  const drive = path.parse(process.cwd()).root;
  const cfg = {
    familyAccess: { vault: 'homely', allowWorkspaceActivation: false, activeWorkspaces: [] },
    remoteVaults: [{ name: 'homely', baseUrl: 'https://a.example.invalid', localPath: '/srv/notes' }, { name: 'work', baseUrl: 'https://b.example.invalid', localPath: `${drive}srv\\notes` }],
  };
  assert.equal(sharesFamilyKeysInConfig(cfg, 'work'), false);
});

test('--panel-app names one known application, once, and says nothing by itself', () => {
  const project = ['--panel-project', 'unknown'];
  assert.deepEqual(parsePanelLaunch([...project, '--panel-app', 'chatgpt']), { project: 'unknown', configPath: null, application: 'chatgpt' });
  assert.deepEqual(parsePanelLaunch(project), { project: 'unknown', configPath: null });
  for (const wrong of [['--panel-app'], ['--panel-app', 'hermes'], ['--panel-app', 'ChatGPT'], ['--panel-app=chatgpt'], ['--panel-app', '--config'], ['--panel-app', 'chatgpt', '--panel-app', 'chatgpt']]) {
    const { error, ...rest } = parsePanelLaunch([...project, ...wrong]);
    assert.ok(error, wrong.join(' '));
    assert.deepEqual(rest, {}, 'an error, and no server');
  }
});
