// RTK borrowings, item 2.5: `list_vaults` answers a SUMMARY by default and the
// whole answer on `detail: "full"`. These tests pin the three promises that
// make that safe: (1) the summary is the full answer minus a declared list —
// nothing else moves; (2) nothing is cut in silence — `omitted` names every
// omission and how to get it back; (3) an argument that is not understood is
// refused, before anything is read or pinged, so a misspelt request for more
// never quietly returns less. And a fourth, the reason for the summary: it
// does not do the work of the parts it leaves out.
//
// The omitted lists are written out HERE, not imported: a test that reads the
// list from the code under test would follow any change to it (review of
// 616d02c — adding defaultVaultStatus to the code's list passed every test).
//
// Vaults use a loopback port nothing listens on (connection refused, no
// timeout wait), as tests/list-vaults.test.mjs does.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  listVaults,
  listVaultsDetail,
  summarizeListVaults,
  LIST_VAULTS_DETAILS,
  SUMMARY_OMITTED_FIELDS,
  SUMMARY_OMITTED_VAULT_FIELDS,
  AWAITING_DECLARATION_REASON,
} from '../src/tools/list-vaults.mjs';
import { REACHABILITY } from '../src/helpers/vault-reachability.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REFUSED = 'http://127.0.0.1:1';

// The contract, independently of the code.
const OMITTED_TOP = ['conversionToolbox', 'viewAgent', 'vaultActivity', 'portDiagnostics', 'routerBuild', 'sessionHooks'];
const OMITTED_PER_VAULT = ['description', 'readLink'];
// Fields the server itself reads from the answer, which no summary may drop.
const NEVER_OMITTED = ['defaultVault', 'defaultVaultStatus', 'vaults', 'disabled', 'configPath', 'workspaceBinding'];

function vault(name, extra = {}) {
  return { name, type: 'remote', baseUrl: REFUSED, apiKey: 'k', timeoutMs: 500, ...extra };
}

function registryWithEverything(configPath = '/no-such-config-for-this-test') {
  return {
    vaults: [
      vault('work', { description: 'the work vault' }),
      vault('notes', { type: 'local', path: os.tmpdir(), description: 'a local vault with a path' }),
      vault('ref'), vault('far'), vault('farther'),
    ],
    skipped: [{ name: 'off', type: 'local', reason: 'disabled' }],
    config: { disabledVaults: ['off'] },
    configPath,
    vaultReach: 'declared',
    openVaults: [],
    workspaceBinding: { vault: 'work', also: ['ref', 'notes'] },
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

describe('the summary does not do the work of what it leaves out', () => {
  // FIRST in the file: runningBuild() caches the build identity for the process,
  // so only the first full answer reads package.json — run here before any other.
  // Every file the two views touch, through the fs functions the helpers use.
  // The summary may read the config file (disabled vaults, binding on file)
  // and nothing else; the full answer reads more — that is the positive
  // control that the spy sees the reads at all.
  test('files: the summary reads the config file only; the full answer reads the rest', async (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lv-detail-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const configPath = path.join(dir, 'config.json');
    fs.writeFileSync(configPath, JSON.stringify({ workspaceBindings: {} }));
    fs.writeFileSync(path.join(dir, 'vault-activity.json'), JSON.stringify({ work: { lastWriteAt: '2026-12-01T00:00:00.000Z' } }));
    const tokenFile = path.join(dir, 'agent-token');
    fs.writeFileSync(tokenFile, 'test-token');
    const saved = { url: process.env.OBSIDIAN_ROUTER_VIEW_AGENT_URL, token: process.env.OBSIDIAN_ROUTER_VIEW_AGENT_TOKEN_FILE };
    process.env.OBSIDIAN_ROUTER_VIEW_AGENT_URL = REFUSED;
    process.env.OBSIDIAN_ROUTER_VIEW_AGENT_TOKEN_FILE = tokenFile;
    t.after(() => {
      for (const [k, v] of [['OBSIDIAN_ROUTER_VIEW_AGENT_URL', saved.url], ['OBSIDIAN_ROUTER_VIEW_AGENT_TOKEN_FILE', saved.token]]) {
        if (v === undefined) delete process.env[k]; else process.env[k] = v;
      }
    });

    const seen = [];
    for (const name of ['readFileSync', 'existsSync', 'statSync', 'lstatSync', 'readdirSync', 'accessSync', 'openSync']) {
      const real = fs[name];
      t.mock.method(fs, name, function spy(...args) {
        seen.push(path.resolve(String(args[0])));
        return real.apply(this, args);
      });
    }
    const resolvedConfig = path.resolve(configPath);

    await listVaults(registryWithEverything(configPath));
    const summaryReads = [...new Set(seen)];
    seen.length = 0;
    await listVaults(registryWithEverything(configPath), null, { detail: 'full' });
    const fullReads = [...new Set(seen)];

    assert.deepEqual(summaryReads.filter((p) => p !== resolvedConfig), [], 'the summary read files it does not report');
    // Positive controls, one per skipped part.
    assert.ok(fullReads.includes(path.resolve(tokenFile)), 'control: the full answer reads the view agent token file');
    assert.ok(fullReads.some((p) => p.endsWith('vault-activity.json')), 'control: the full answer reads the activity sidecar');
    assert.ok(fullReads.some((p) => p.endsWith('package.json')), 'control: the full answer reads the build identity');
    assert.ok(fullReads.some((p) => p.includes('hook-heartbeats')), 'control: the full answer reads the hook heartbeats');
    assert.ok(fullReads.some((p) => /yt-dlp/i.test(p)), 'control: the full answer probes the conversion toolbox');
    assert.ok(fullReads.length > summaryReads.length + 3, `control: the full answer reads more (${fullReads.length} vs ${summaryReads.length})`);
  });

  test('network: the full answer asks the view agent /health, the summary does not', async (t) => {
    let hits = 0;
    const server = http.createServer((req, res) => {
      hits += 1;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"ok":true}');
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise((resolve) => server.close(resolve)));
    const saved = process.env.OBSIDIAN_ROUTER_VIEW_AGENT_URL;
    process.env.OBSIDIAN_ROUTER_VIEW_AGENT_URL = `http://127.0.0.1:${server.address().port}`;
    t.after(() => {
      if (saved === undefined) delete process.env.OBSIDIAN_ROUTER_VIEW_AGENT_URL;
      else process.env.OBSIDIAN_ROUTER_VIEW_AGENT_URL = saved;
    });
    const registry = () => ({ vaults: [vault('r')], skipped: [], configPath: '/no-such-config-for-this-test' });

    await listVaults(registry());
    assert.equal(hits, 0, 'the summary probed the view agent');
    const full = await listVaults(registry(), null, { detail: 'full' });
    assert.ok(hits >= 1, 'the full answer did not probe the view agent — the control failed');
    assert.equal(full.viewAgent.configured, true);
  });
});

describe('listVaultsDetail — the only argument, validated before anything else', () => {
  test('no argument or an empty object → "summary"', () => {
    assert.equal(listVaultsDetail(undefined), 'summary');
    assert.equal(listVaultsDetail(null), 'summary');
    assert.equal(listVaultsDetail({}), 'summary');
    assert.equal(listVaultsDetail(Object.create(null)), 'summary');
  });

  test('each declared view is accepted as itself', () => {
    assert.deepEqual([...LIST_VAULTS_DETAILS], ['summary', 'full']);
    for (const d of LIST_VAULTS_DETAILS) assert.equal(listVaultsDetail({ detail: d }), d);
  });

  test('anything else is refused, naming what was wrong', () => {
    assert.throws(() => listVaultsDetail({ detail: 'FULL' }), /`detail` must be one of "summary", "full" \(got "FULL"\)/);
    assert.throws(() => listVaultsDetail({ detail: 'full ' }), /must be one of/);
    assert.throws(() => listVaultsDetail({ detail: true }), /must be one of/);
    assert.throws(() => listVaultsDetail({ detail: null }), /must be one of/);
    assert.throws(() => listVaultsDetail({ detail: undefined }), /must be one of .*\(got undefined\)/);
    assert.throws(() => listVaultsDetail({ detail: new String('full') }), /must be one of/);
    assert.throws(() => listVaultsDetail({ details: 'full' }), /unknown argument "details"/);
    assert.throws(() => listVaultsDetail({ detail: 'full', extra: 1 }), /unknown argument "extra"/);
    assert.throws(() => listVaultsDetail(Object.defineProperty({}, 'hidden', { value: 1 })), /unknown argument "hidden"/);
    assert.throws(() => listVaultsDetail({ [Symbol('x')]: 1 }), /unknown argument/);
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
    await assert.rejects(() => listVaults(registry, null, { detail: 'verbose' }), /must be one of/);
    assert.deepEqual(touched, [], 'the registry was read before the refusal (vaults, configPath…)');
    // Positive control: an accepted call does read it.
    await listVaults(registry, null, {});
    assert.ok(touched.includes('vaults'), 'the control failed: an accepted call never read the registry');
  });

  test('the MCP handler checks the arguments before it reads the shared config', () => {
    // src/index.mjs's handler is not exported; its source is the thing to pin.
    const src = fs.readFileSync(path.join(HERE, '..', 'src', 'index.mjs'), 'utf8');
    const start = src.indexOf('  list_vaults: ');
    assert.ok(start > 0, 'the list_vaults handler was not found in src/index.mjs');
    const body = src.slice(start, src.indexOf('\n  list_files:', start));
    const check = body.indexOf('listVaultsDetail(args)');
    const config = body.indexOf('sharedVaultConfig()');
    assert.ok(check > 0 && config > 0, `handler shape changed:\n${body}`);
    assert.ok(check < config, 'the handler reads the shared config before it checks the arguments');
  });
});

describe('listVaults — summary by default, full on request', () => {
  test('the code declares the contract this file writes out', () => {
    assert.deepEqual([...SUMMARY_OMITTED_FIELDS], OMITTED_TOP);
    assert.deepEqual([...SUMMARY_OMITTED_VAULT_FIELDS], OMITTED_PER_VAULT);
    for (const k of NEVER_OMITTED) assert.equal(OMITTED_TOP.includes(k), false, `${k} must stay in the summary`);
  });

  test('the summary is exactly the full answer minus the declared fields, key order included', async () => {
    const full = withoutLatency(await listVaults(registryWithEverything(), null, { detail: 'full' }));
    const summary = withoutLatency(await listVaults(registryWithEverything()));

    assert.equal(full.detail, 'full');
    assert.equal('omitted' in full, false, 'the full answer omits nothing, so it has no `omitted`');
    for (const k of OMITTED_TOP) assert.ok(k in full, `the full answer carries ${k}`);
    for (const k of NEVER_OMITTED) assert.ok(k in summary, `the summary lost ${k}`);
    // The local vault carries its path, the field wiki-ingest reads.
    assert.equal(full.vaults.find((v) => v.name === 'notes').path, os.tmpdir());

    const { omitted, ...rest } = summary;
    assert.ok(omitted, 'the summary says what it left out');
    assert.equal(JSON.stringify(rest), JSON.stringify(expectedSummary(full)));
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
  const fullAnswer = () => ({
    detail: 'full',
    defaultVault: 'v-healthy',
    defaultVaultStatus: { name: 'v-healthy', online: true },
    vaults: statuses.map((status) => ({
      name: `v-${status}`,
      online: status === 'healthy',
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

  test('every reachability status is covered, and only "healthy" is dropped', () => {
    assert.ok(statuses.length >= 6, `REACHABILITY lists ${statuses.length} statuses`);
    const s = summarizeListVaults(fullAnswer());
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
