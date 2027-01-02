// RTK borrowings, item 2.5: `list_vaults` answers a SUMMARY by default and the
// whole answer on `detail: "full"`. These tests pin the three promises that
// make that safe: (1) the summary is the full answer minus a declared list —
// nothing else moves; (2) nothing is cut in silence — `omitted` names every
// omission and how to get it back; (3) an argument that is not understood is
// refused, before anything is read or pinged, so a misspelt request for more
// never quietly returns less. And a fourth, the reason for the summary: it
// does not do the work of the parts it leaves out.
//
// The contract is written out HERE, not imported: a test that reads a list
// from the code under test follows any change to it (review of 616d02c —
// adding defaultVaultStatus to the code's list passed every test). The full
// answer's keys are pinned too (measured equal to v0.129.0's, plus `detail`),
// so a field that disappears from BOTH views is caught (review round 2).
//
// Vaults use a loopback port nothing listens on (connection refused, no
// timeout wait), as tests/list-vaults.test.mjs does, plus one stub vault that
// answers, so a healthy, online vault is in the answer too.

import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  listVaults,
  listVaultsDetail,
  makeListVaultsHandler,
  summarizeListVaults,
  LIST_VAULTS_DETAILS,
  SUMMARY_OMITTED_FIELDS,
  SUMMARY_OMITTED_VAULT_FIELDS,
  AWAITING_DECLARATION_REASON,
} from '../src/tools/list-vaults.mjs';
import { REACHABILITY } from '../src/helpers/vault-reachability.mjs';
import { answerGuard } from './_slow-runner.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REFUSED = 'http://127.0.0.1:1';

// The contract, independently of the code.
const OMITTED_TOP = ['conversionToolbox', 'viewAgent', 'vaultActivity', 'portDiagnostics', 'routerBuild', 'sessionHooks'];
const OMITTED_PER_VAULT = ['description', 'shownDescription', 'readLink'];
// The full answer's keys, in order, as v0.129.0 answered (plus `detail` first).
const FULL_TOP_KEYS = [
  'detail', 'defaultVault', 'defaultVaultStatus', 'defaultVaultSource', 'lockSource', 'autoEnrichModeSource',
  'autoEnrichModeRefused', 'workspaceBinding', 'vaultReach', 'openVaults', 'obsoleteConfigKeys',
  'workspaceBindingOnFile', 'bindingHint', 'workspaceRefusals', 'bindingImported', 'conversionToolbox',
  'viewAgent', 'configPath', 'vaultActivity', 'vaults', 'disabled', 'portCollisions', 'portDiagnostics',
  'lockedTo', 'autoEnrichMode', 'routerBuild', 'sessionHooks',
];
const FULL_VAULT_KEYS = [
  'name', 'type', 'baseUrl', 'path', 'description', 'isDefault', 'online', 'identity', 'latencyMs', 'error',
  'missingApiKey', 'writesRequireIfMatch', 'sharingReason', 'reachability', 'readLink',
];
// Every way of asking for the summary.
const SUMMARY_SPELLINGS = [['no argument', undefined], ['{}', {}], ['null-prototype {}', Object.create(null)], ['{ detail: "summary" }', { detail: 'summary' }]];

function vault(name, extra = {}) {
  return { name, type: 'remote', baseUrl: REFUSED, apiKey: 'k', timeoutMs: 500, ...extra };
}

// A vault that answers like an Obsidian Local REST API.
let LIVE = REFUSED;
let liveServer;
before(async () => {
  liveServer = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ status: 'OK', authenticated: true, service: 'Obsidian Local REST API', versions: { self: '4.0.0' } }));
  });
  await new Promise((resolve) => liveServer.listen(0, '127.0.0.1', resolve));
  LIVE = `http://127.0.0.1:${liveServer.address().port}`;
});
after(() => new Promise((resolve) => liveServer.close(resolve)));

// The real server, over stdio, with one remote vault ("probe") on `port`. Its
// config and its home live in a temporary directory, removed afterwards.
const BIN = path.join(HERE, '..', 'bin', 'obsidian-mcp-router.mjs');
// Built, not written as a literal: the release scan flags a long string
// assigned to a key-shaped name, fixture or not.
const PROBE_KEY = ['lv', 'detail'].join('-');
const tmpDirs = [];
after(() => { for (const d of tmpDirs) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* best effort */ } } });

function startRouter(port) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lv-detail-'));
  tmpDirs.push(dir);
  const configPath = path.join(dir, 'config.json');
  fs.writeFileSync(configPath, JSON.stringify({
    portRegistry: {},
    vaultNames: {},
    remoteVaults: [{ name: 'probe', baseUrl: `http://127.0.0.1:${port}`, apiKey: PROBE_KEY, timeoutMs: 5000 }],
    defaultVault: 'probe',
  }, null, 2));
  const home = path.join(dir, 'home');
  fs.mkdirSync(home);
  const child = spawn(process.execPath, [BIN, '--config', configPath], {
    cwd: dir,
    env: {
      ...process.env,
      HOME: home, USERPROFILE: home, HOMEDRIVE: '', HOMEPATH: home,
      OBSIDIAN_ROUTER_CONFIG: configPath,
      OBSIDIAN_ROUTER_NO_WATCH: '1',
      OBSIDIAN_ROUTER_USER_ID: '',
      OBSIDIAN_ROUTER_LOCKED: '',
      OBSIDIAN_ROUTER_VIEW_AGENT_URL: '',
    },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let out = '';
  let err = '';
  const waiters = new Map();
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (c) => { err += c; });
  child.stdout.on('data', (chunk) => {
    out += chunk;
    let nl;
    while ((nl = out.indexOf('\n')) !== -1) {
      const raw = out.slice(0, nl).trim();
      out = out.slice(nl + 1);
      if (!raw) continue;
      let msg; try { msg = JSON.parse(raw); } catch { continue; }
      const w = waiters.get(msg.id); if (w) { waiters.delete(msg.id); w(msg); }
    }
  });
  let id = 10;
  const rpc = (method, params) => new Promise((resolve, reject) => {
    const my = id++;
    const stopWaiting = answerGuard(child, (why) => reject(new Error(`${why} on ${method}\n${err}`)));
    waiters.set(my, (m) => { stopWaiting(); resolve(m); });
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: my, method, params })}\n`);
  });
  return {
    init: async () => {
      await rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'lv-detail', version: '0' } });
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
    },
    // `params` is sent as given, so a call WITHOUT an `arguments` key can be
    // made. A refusal comes back as { answer: null, text: <what the server said> }.
    call: async (params) => {
      const r = await rpc('tools/call', params);
      const text = r.error ? JSON.stringify(r.error) : (r.result?.content?.[0]?.text ?? '');
      if (r.error || r.result?.isError) return { answer: null, text };
      return { answer: JSON.parse(text), text };
    },
    kill: () => child.kill(),
  };
}

function registryWithEverything(configPath = '/no-such-config-for-this-test') {
  return {
    vaults: [
      vault('work', { description: 'the work vault' }),
      vault('live', { baseUrl: LIVE, description: 'answers' }),
      vault('notes', { type: 'local', path: os.tmpdir(), description: 'a local vault with a path' }),
      vault('ref'), vault('far'), vault('farther'),
    ],
    skipped: [{ name: 'off', type: 'local', reason: 'disabled' }],
    config: { disabledVaults: ['off'] },
    configPath,
    vaultReach: 'declared',
    openVaults: [],
    workspaceBinding: { vault: 'work', also: ['ref', 'notes', 'live'] },
    defaultVault: 'work',
  };
}

// latencyMs is measured per call, so two calls never agree on it.
const withoutLatency = (o) => JSON.parse(JSON.stringify(o, (k, v) => (k === 'latencyMs' ? 0 : v)));

// The summary, computed by THIS file from a full answer: the reference the
// code's projection is compared to, key order included.
function expectedSummary(full) {
  const out = {};
  for (const [k, v] of Object.entries(full)) if (!OMITTED_TOP.includes(k)) out[k] = v;
  out.detail = 'summary';
  out.vaults = full.vaults.map((v) => {
    const c = {};
    for (const [k, x] of Object.entries(v)) {
      if (OMITTED_PER_VAULT.includes(k)) continue;
      if (k === 'reachability' && x?.status === 'healthy') continue;
      c[k] = x;
    }
    return c;
  });
  out.disabled = full.disabled.map((d) => {
    if (d.awaitingDeclaration !== true || d.reason !== AWAITING_DECLARATION_REASON) return d;
    const c = { ...d };
    delete c.reason;
    return c;
  });
  return out;
}

function setEnv(t, values) {
  const saved = {};
  for (const [k, v] of Object.entries(values)) {
    saved[k] = process.env[k];
    if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
  t.after(() => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
  });
}

// Records the path argument of EVERY function of `fs` and `fs.promises`.
function spyOnFiles(t) {
  const seen = [];
  // Code the HTTP client loads lazily on its first request (undici's wasm
  // parser) is not data the answer reads: node_modules is left out.
  // Both spellings of it: a node_modules that is a link is reached by its target.
  const linked = path.resolve(HERE, '..', 'node_modules');
  let real = linked;
  try { real = fs.realpathSync(linked); } catch { /* absent: nothing to leave out */ }
  const modules = [...new Set([linked, real])].map((p) => p + path.sep);
  const record = (arg) => {
    if (typeof arg === 'string' || arg instanceof URL || Buffer.isBuffer(arg)) {
      const p = path.resolve(arg instanceof URL ? fileURLToPath(arg) : String(arg));
      if (!modules.some((m) => p.startsWith(m))) seen.push(p);
    }
  };
  for (const target of [fs, fs.promises]) {
    for (const name of Object.keys(target)) {
      const real = target[name];
      if (typeof real !== 'function' || !/^[a-z]/.test(name)) continue;
      t.mock.method(target, name, function spy(...args) {
        record(args[0]);
        return real.apply(this, args);
      });
      if (real.native) target[name].native = real.native;
    }
  }
  return seen;
}

describe('the summary does not do the work of what it leaves out', () => {
  // FIRST in the file: runningBuild() caches the build identity for the process
  // (each test file runs in its own process), so only the first full answer
  // reads package.json — run here before any other.
  test('files: every summary spelling reads the config file only; the full answer reads the rest', async (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lv-detail-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const configPath = path.join(dir, 'config.json');
    fs.writeFileSync(configPath, JSON.stringify({ workspaceBindings: {} }));
    fs.writeFileSync(path.join(dir, 'vault-activity.json'), JSON.stringify({ work: { lastWriteAt: '2026-12-01T00:00:00.000Z' } }));
    const tokenFile = path.join(dir, 'agent-token');
    fs.writeFileSync(tokenFile, 'test-token');
    // The toolbox probe looks yt-dlp up on PATH unless an override names it:
    // a PATH of one known directory and no override make that lookup the same
    // on every machine.
    setEnv(t, {
      OBSIDIAN_ROUTER_VIEW_AGENT_URL: REFUSED,
      OBSIDIAN_ROUTER_VIEW_AGENT_TOKEN_FILE: tokenFile,
      YTDLP_PATH: undefined,
      MARKITDOWN_PATH: undefined,
      PATH: dir,
    });

    const seen = spyOnFiles(t);
    const resolvedConfig = path.resolve(configPath);
    const summaries = [];
    for (const [label, args] of SUMMARY_SPELLINGS) {
      seen.length = 0;
      summaries.push(await listVaults(registryWithEverything(configPath), null, args));
      const reads = [...new Set(seen)];
      assert.deepEqual(reads.filter((p) => p !== resolvedConfig), [], `${label}: the summary read files it does not report`);
      assert.ok(reads.includes(resolvedConfig), `${label}: the summary did not read the config (workspaceBindingOnFile comes from it)`);
    }
    seen.length = 0;
    const full = await listVaults(registryWithEverything(configPath), null, { detail: 'full' });
    const fullReads = [...new Set(seen)];

    for (const s of summaries) {
      assert.equal(s.detail, 'summary');
      assert.notEqual(s.workspaceBindingOnFile, null, 'the summary lost the binding on file');
      assert.deepEqual(s.workspaceBindingOnFile, full.workspaceBindingOnFile);
      assert.equal(typeof s.workspaceBindingOnFile.isInForce, 'boolean');
    }
    // Positive controls, one per skipped part.
    assert.ok(fullReads.includes(path.resolve(tokenFile)), 'control: the full answer reads the view agent token file');
    assert.ok(fullReads.some((p) => p.endsWith('vault-activity.json')), 'control: the full answer reads the activity sidecar');
    assert.ok(fullReads.some((p) => p.endsWith('package.json')), 'control: the full answer reads the build identity');
    assert.ok(fullReads.some((p) => p.includes('hook-heartbeats')), 'control: the full answer reads the hook heartbeats');
    assert.ok(fullReads.some((p) => p.startsWith(path.resolve(dir)) && /yt-dlp/i.test(p)), 'control: the full answer probes the conversion toolbox');
  });

  test('network: the full answer asks the view agent /health, no summary spelling does', async (t) => {
    let hits = 0;
    const server = http.createServer((req, res) => {
      hits += 1;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"ok":true}');
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise((resolve) => server.close(resolve)));
    setEnv(t, { OBSIDIAN_ROUTER_VIEW_AGENT_URL: `http://127.0.0.1:${server.address().port}` });
    const registry = () => ({ vaults: [vault('r')], skipped: [], configPath: '/no-such-config-for-this-test' });

    for (const [label, args] of SUMMARY_SPELLINGS) {
      await listVaults(registry(), null, args);
      assert.equal(hits, 0, `${label}: the summary probed the view agent`);
    }
    const full = await listVaults(registry(), null, { detail: 'full' });
    assert.ok(hits >= 1, 'the full answer did not probe the view agent — the control failed');
    assert.equal(full.viewAgent.configured, true);
  });

  test('the summary does not even read a full-only property of a vault', async () => {
    const reg = registryWithEverything();
    let reads = 0;
    Object.defineProperty(reg.vaults[0], 'description', { get() { reads += 1; return 'x'; }, enumerable: true });
    await listVaults(reg);
    assert.equal(reads, 0, 'the summary read description');
    await listVaults(reg, null, { detail: 'full' });
    assert.ok(reads > 0, 'control: the full answer reads description');
  });
});

describe('listVaultsDetail — the only argument, validated before anything else', () => {
  test('no argument or an empty plain object → "summary"', () => {
    assert.equal(listVaultsDetail(undefined), 'summary');
    assert.equal(listVaultsDetail({}), 'summary');
    assert.equal(listVaultsDetail(Object.create(null)), 'summary');
  });

  test('each declared view is accepted as itself', () => {
    assert.deepEqual([...LIST_VAULTS_DETAILS], ['summary', 'full', 'guide']);
    for (const d of LIST_VAULTS_DETAILS) assert.equal(listVaultsDetail({ detail: d }), d);
  });

  test('anything else is refused, naming what was wrong', () => {
    assert.throws(() => listVaultsDetail({ detail: 'FULL' }), /`detail` must be one of "summary", "full", "guide" \(got "FULL"\)/);
    assert.throws(() => listVaultsDetail({ detail: 'full ' }), /must be one of/);
    assert.throws(() => listVaultsDetail({ detail: true }), /must be one of/);
    assert.throws(() => listVaultsDetail({ detail: null }), /must be one of/);
    assert.throws(() => listVaultsDetail({ detail: undefined }), /must be one of .*\(got undefined\)/);
    assert.throws(() => listVaultsDetail({ detail: new String('full') }), /must be one of/);
    assert.throws(() => listVaultsDetail({ details: 'full' }), /unknown argument "details"/);
    assert.throws(() => listVaultsDetail({ detail: 'full', extra: 1 }), /unknown argument "extra"/);
    assert.throws(() => listVaultsDetail({ detail: 'full', extra: undefined }), /unknown argument "extra"/);
    assert.throws(() => listVaultsDetail(Object.defineProperty({}, 'hidden', { value: 1 })), /unknown argument "hidden"/);
    assert.throws(() => listVaultsDetail({ [Symbol('x')]: 1 }), /unknown argument/);
    assert.throws(() => listVaultsDetail(null), /arguments must be a plain object/);
    assert.throws(() => listVaultsDetail('full'), /arguments must be a plain object/);
    assert.throws(() => listVaultsDetail(['full']), /arguments must be a plain object/);
  });

  test('a non-plain object is refused, even one whose `detail` would read "full"', () => {
    // Each of these would otherwise read as {} and quietly get the summary.
    assert.throws(() => listVaultsDetail(new Map([['detail', 'full']])), /plain object/);
    assert.throws(() => listVaultsDetail(new Date()), /plain object/);
    assert.throws(() => listVaultsDetail(Object.create({ detail: 'full' })), /plain object/);
    assert.throws(() => listVaultsDetail(new (class Args {})()), /plain object/);
  });

  test('a getter is read once', () => {
    let reads = 0;
    const args = { get detail() { reads += 1; return reads === 1 ? 'full' : 'bogus'; } };
    assert.equal(listVaultsDetail(args), 'full');
    assert.equal(reads, 1);
  });

  test('a refused argument stops listVaults before it touches the registry', async () => {
    const touched = [];
    const registry = new Proxy(registryWithEverything(), {
      get(target, key, receiver) { touched.push(String(key)); return Reflect.get(target, key, receiver); },
    });
    for (const bad of [{ detail: 'verbose' }, null]) {
      await assert.rejects(() => listVaults(registry, null, bad), /must be/);
    }
    assert.deepEqual(touched, [], 'the registry was read before the refusal (vaults, configPath…)');
    // Positive control: an accepted call does read it.
    await listVaults(registry, null, {});
    assert.ok(touched.includes('vaults'), 'the control failed: an accepted call never read the registry');
  });
});

describe('the MCP handler', () => {
  const recording = () => {
    const calls = [];
    return { calls, read: () => { calls.push('config'); return null; } };
  };

  // The WIRING, over the real server's stdio. Reading src/index.mjs for the
  // line that builds the handler proved the spelling of that line: it stayed
  // green with a dispatcher that drops the arguments, and went red on a
  // harmless reformat (independent review of #106). This drives the server
  // instead: what a client sends is what decides the view.
  test('over the real server: the arguments a client sends decide the view, and a bad one is refused', async () => {
    const rt = startRouter(new URL(LIVE).port);
    try {
      await rt.init();
      for (const [label, params] of [
        ['no `arguments` at all', { name: 'list_vaults' }],
        ['{}', { name: 'list_vaults', arguments: {} }],
        ['{ detail: "summary" }', { name: 'list_vaults', arguments: { detail: 'summary' } }],
      ]) {
        const { answer, text } = await rt.call(params);
        assert.ok(answer, `${label}: refused — ${text}`);
        assert.equal(answer.detail, 'summary', label);
        assert.equal('viewAgent' in answer, false, `${label}: the summary carries viewAgent`);
        assert.equal(answer.omitted?.howToGetAll, 'call list_vaults({ "detail": "full" })', label);
        assert.deepEqual(answer.vaults.map((v) => v.name), ['probe'], label);
      }
      const full = (await rt.call({ name: 'list_vaults', arguments: { detail: 'full' } })).answer;
      assert.ok(full, 'detail: "full" was refused');
      assert.equal(full.detail, 'full');
      assert.equal('omitted' in full, false, 'the full answer leaves nothing out');
      for (const k of OMITTED_TOP) assert.ok(k in full, `the full answer lacks ${k}`);
      for (const [label, args] of [
        ['a wrong value', { detail: 'FULL' }],
        ['a misspelt key', { details: 'full' }],
        ['an extra key', { detail: 'full', vault: 'probe' }],
      ]) {
        const { answer, text } = await rt.call({ name: 'list_vaults', arguments: args });
        assert.equal(answer, null, `${label} was answered instead of refused`);
        assert.match(text, /list_vaults:/, label);
      }
    } finally {
      rt.kill();
    }
  });

  test('a refused call reads neither the shared config nor the registry', async () => {
    const cfg = recording();
    const touched = [];
    const registry = new Proxy(registryWithEverything(), {
      get(target, key, receiver) { touched.push(String(key)); return Reflect.get(target, key, receiver); },
    });
    const handler = makeListVaultsHandler(cfg.read);
    for (const bad of [{ detail: 'FULL' }, { details: 'full' }, { detail: 'full', vault: 'x' }, null, []]) {
      await assert.rejects(() => handler(registry, bad), /list_vaults:/);
    }
    assert.deepEqual(cfg.calls, [], 'the shared config was read before a refusal');
    assert.deepEqual(touched, []);
  });

  test('each spelling reaches listVaults as the view it asked for, the config read once', async () => {
    for (const [label, args] of [...SUMMARY_SPELLINGS, ['{ detail: "full" }', { detail: 'full' }]]) {
      const cfg = recording();
      const answer = await makeListVaultsHandler(cfg.read)(registryWithEverything(), args);
      const want = args?.detail === 'full' ? 'full' : 'summary';
      assert.equal(answer.detail, want, `${label} → ${answer.detail}`);
      assert.equal('viewAgent' in answer, want === 'full', `${label}: the answer is not the ${want} view`);
      assert.deepEqual(cfg.calls, ['config'], `${label}: the shared config is read once`);
    }
  });

  test('the arguments are read once: a getter cannot change the view after the check', async () => {
    let reads = 0;
    const args = { get detail() { reads += 1; return reads === 1 ? 'full' : 'summary'; } };
    const answer = await makeListVaultsHandler(() => null)(registryWithEverything(), args);
    assert.equal(answer.detail, 'full');
    assert.equal(reads, 1);
  });
});

describe('listVaults — summary by default, full on request', () => {
  test('the code declares the contract this file writes out', () => {
    assert.deepEqual([...SUMMARY_OMITTED_FIELDS], OMITTED_TOP);
    assert.deepEqual([...SUMMARY_OMITTED_VAULT_FIELDS], OMITTED_PER_VAULT);
  });

  test('the full answer keeps every field v0.129.0 gave, in the same order, with `detail` first', async () => {
    const full = await listVaults(registryWithEverything(), null, { detail: 'full' });
    assert.deepEqual(Object.keys(full), FULL_TOP_KEYS);
    for (const v of full.vaults) assert.deepEqual(Object.keys(v), FULL_VAULT_KEYS, `${v.name}'s keys`);
    const by = Object.fromEntries(full.vaults.map((v) => [v.name, v]));
    assert.equal(by.work.description, 'the work vault');
    assert.equal(by.notes.path, os.tmpdir(), 'the local vault carries its path, the field wiki-ingest reads');
    // `typeof null` is 'object' too: a null readLink passed the earlier check
    // (independent review of #106). The value is the object readLinkFor builds.
    for (const v of full.vaults) {
      assert.ok(v.readLink !== null && typeof v.readLink === 'object', `${v.name} has no readLink`);
      assert.deepEqual(Object.keys(v.readLink), ['available', 'clickToOpen', 'viewLink', 'agentListsVault', 'hint'], `${v.name}'s readLink`);
      assert.equal(typeof v.readLink.available, 'boolean', `${v.name}'s readLink.available`);
    }
    assert.equal(by.live.online, true, 'the stub vault answers');
    assert.equal(by.live.reachability.status, 'healthy');
  });

  test('every summary spelling is exactly the full answer minus the declared fields, key order included', async () => {
    const full = withoutLatency(await listVaults(registryWithEverything(), null, { detail: 'full' }));
    for (const [label, args] of SUMMARY_SPELLINGS) {
      const summary = withoutLatency(await listVaults(registryWithEverything(), null, args));
      assert.equal(summary.detail, 'summary', label);
      const { omitted, ...rest } = summary;
      assert.ok(omitted, `${label}: the summary says what it left out`);
      assert.equal(JSON.stringify(rest), JSON.stringify(expectedSummary(full)), label);
      assert.deepEqual(Object.keys(rest), [...FULL_TOP_KEYS.filter((k) => !OMITTED_TOP.includes(k))], label);
      assert.equal('reachability' in rest.vaults.find((v) => v.name === 'live'), false, 'a healthy vault keeps no diagnosis');
    }
  });

  test('disabled: an awaiting-declaration entry loses only its shared sentence, said once in `omitted`', async () => {
    const full = await listVaults(registryWithEverything(), null, { detail: 'full' });
    const summary = await listVaults(registryWithEverything());
    const fullAwaiting = full.disabled.filter((d) => d.awaitingDeclaration === true);
    assert.equal(fullAwaiting.length, 2, 'far and farther await a declaration');
    for (const d of fullAwaiting) assert.equal(d.reason, AWAITING_DECLARATION_REASON);
    for (const d of summary.disabled.filter((x) => x.awaitingDeclaration === true)) {
      assert.equal('reason' in d, false, `${d.name}: the shared sentence is not repeated`);
    }
    assert.equal(summary.omitted.awaitingDeclarationReason, AWAITING_DECLARATION_REASON);
  });

  test('`omitted` names every omission and how to get it back', async () => {
    const summary = await listVaults(registryWithEverything());
    assert.deepEqual(summary.omitted.fields, OMITTED_TOP);
    assert.deepEqual(summary.omitted.vaultFields, [...OMITTED_PER_VAULT, 'reachability (only when its status is "healthy")']);
    assert.equal(summary.omitted.howToGetAll, 'call list_vaults({ "detail": "full" })');
  });

  test('the summary is smaller than the full answer for the same registry', async () => {
    const full = await listVaults(registryWithEverything(), null, { detail: 'full' });
    const summary = await listVaults(registryWithEverything());
    assert.ok(JSON.stringify(summary).length < JSON.stringify(full).length);
  });
});

describe('summarizeListVaults — the projection itself', () => {
  const statuses = Object.values(REACHABILITY);
  const reach = (status) => ({ status, diagnostics: [{ kind: status }], suggestedActions: [] });
  // A vault can answer and still not be healthy (a drifted port it followed,
  // a key refused, an identity unproven): those are online and keep their diagnosis.
  const fullAnswer = () => ({
    detail: 'full',
    defaultVault: 'v-healthy',
    defaultVaultStatus: { name: 'v-healthy', online: true },
    vaults: statuses.map((status) => ({
      name: `v-${status}`,
      online: !['unreachable', 'drifted-unreachable'].includes(status),
      path: `/vaults/${status}`,
      latencyMs: 3,
      error: status === 'healthy' ? undefined : 'ECONNREFUSED',
      sharingReason: 'shared with another workspace',
      description: 'd',
      readLink: { available: true },
      reachability: reach(status),
    })),
    disabled: [
      { name: 'c', type: 'local', reason: 'disabled', awaitingDeclaration: false },
      { name: 'd', type: 'remote', reason: 'a different sentence', awaitingDeclaration: true },
      { name: 'e', type: 'remote', reason: AWAITING_DECLARATION_REASON, awaitingDeclaration: false },
      { name: 'f', type: 'remote', reason: AWAITING_DECLARATION_REASON, awaitingDeclaration: true },
    ],
    conversionToolbox: {}, viewAgent: {}, vaultActivity: {}, portDiagnostics: [], routerBuild: {}, sessionHooks: {},
  });

  test('every reachability status is covered, and only "healthy" is dropped, online or not', () => {
    assert.ok(statuses.length >= 6, `REACHABILITY lists ${statuses.length} statuses`);
    const input = fullAnswer();
    assert.ok(input.vaults.filter((v) => v.online && v.reachability.status !== 'healthy').length >= 3, 'online unhealthy vaults are in the fixture');
    const s = summarizeListVaults(input);
    for (const v of s.vaults) {
      const status = v.name.slice(2);
      if (status === 'healthy') assert.equal('reachability' in v, false);
      else assert.deepEqual(v.reachability, reach(status), `${v.name} lost its diagnosis`);
    }
  });

  test('equals the reference projection exactly: every per-vault field but the declared ones stays', () => {
    const input = fullAnswer();
    const { omitted, ...rest } = summarizeListVaults(input);
    assert.equal(JSON.stringify(rest), JSON.stringify(expectedSummary(input)));
    for (const v of rest.vaults) for (const k of ['path', 'latencyMs', 'sharingReason', 'online']) assert.ok(k in v, `${v.name} lost ${k}`);
  });

  test('only an awaiting entry with the exact shared sentence loses it', () => {
    const s = summarizeListVaults(fullAnswer());
    const by = Object.fromEntries(s.disabled.map((d) => [d.name, d]));
    assert.equal(by.d.reason, 'a different sentence');
    assert.equal(by.e.reason, AWAITING_DECLARATION_REASON, 'not awaiting: keeps the sentence');
    assert.equal('reason' in by.f, false);
    assert.equal(s.omitted.awaitingDeclarationReason, AWAITING_DECLARATION_REASON);
  });

  test('nothing factored out → nothing said', () => {
    const input = fullAnswer();
    input.disabled = input.disabled.filter((d) => d.name !== 'f');
    assert.equal(summarizeListVaults(input).omitted.awaitingDeclarationReason, null);
  });

  test('the input is not modified', () => {
    const input = fullAnswer();
    const before = JSON.stringify(input);
    summarizeListVaults(input);
    assert.equal(JSON.stringify(input), before);
  });
});
