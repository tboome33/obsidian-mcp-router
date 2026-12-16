// RTK borrowings, item 2.5: `list_vaults` answers a SUMMARY by default and the
// whole answer on `detail: "full"`. These tests pin the three promises that
// make that safe: (1) the summary is the full answer minus a declared list —
// nothing else moves; (2) nothing is cut in silence — `omitted` names every
// omission and how to get it back; (3) an argument that is not understood is
// refused, so a misspelt request for more never quietly returns less.
//
// Vaults use a loopback port nothing listens on (connection refused, no
// timeout wait), as tests/list-vaults.test.mjs does.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

import {
  listVaults,
  listVaultsDetail,
  summarizeListVaults,
  LIST_VAULTS_DETAILS,
  SUMMARY_OMITTED_FIELDS,
  SUMMARY_OMITTED_VAULT_FIELDS,
  AWAITING_DECLARATION_REASON,
} from '../src/tools/list-vaults.mjs';

const REFUSED = 'http://127.0.0.1:1';

function vault(name, extra = {}) {
  return { name, type: 'remote', baseUrl: REFUSED, apiKey: 'k', timeoutMs: 500, ...extra };
}

function registryWithEverything() {
  return {
    vaults: [vault('work', { description: 'the work vault' }), vault('ref'), vault('far'), vault('farther')],
    skipped: [{ name: 'off', type: 'local', reason: 'disabled' }],
    config: { disabledVaults: ['off'] },
    configPath: '/no-such-config-for-this-test',
    vaultReach: 'declared',
    openVaults: [],
    workspaceBinding: { vault: 'work', also: ['ref'] },
    defaultVault: 'work',
  };
}

describe('listVaultsDetail — the only argument, validated before any ping', () => {
  test('no argument, an empty object, or detail undefined → "summary"', () => {
    assert.equal(listVaultsDetail(undefined), 'summary');
    assert.equal(listVaultsDetail(null), 'summary');
    assert.equal(listVaultsDetail({}), 'summary');
    assert.equal(listVaultsDetail({ detail: undefined }), 'summary');
  });

  test('each declared view is accepted as itself', () => {
    assert.deepEqual([...LIST_VAULTS_DETAILS], ['summary', 'full']);
    for (const d of LIST_VAULTS_DETAILS) assert.equal(listVaultsDetail({ detail: d }), d);
  });

  test('anything else is refused, naming what was wrong', () => {
    assert.throws(() => listVaultsDetail({ detail: 'FULL' }), /`detail` must be one of "summary", "full" \(got "FULL"\)/);
    assert.throws(() => listVaultsDetail({ detail: true }), /must be one of/);
    assert.throws(() => listVaultsDetail({ detail: null }), /must be one of/);
    assert.throws(() => listVaultsDetail({ details: 'full' }), /unknown argument "details"/);
    assert.throws(() => listVaultsDetail({ [Symbol('x')]: 1 }), /unknown argument/);
    assert.throws(() => listVaultsDetail('full'), /arguments must be an object/);
    assert.throws(() => listVaultsDetail(['full']), /arguments must be an object/);
  });

  test('a refused argument stops listVaults before it does anything', async () => {
    await assert.rejects(() => listVaults(registryWithEverything(), null, { detail: 'verbose' }), /must be one of/);
  });
});

describe('listVaults — summary by default, full on request', () => {
  test('the summary is the full answer minus the declared fields, and nothing else differs', async () => {
    const full = await listVaults(registryWithEverything(), null, { detail: 'full' });
    const summary = await listVaults(registryWithEverything());

    assert.equal(full.detail, 'full');
    assert.equal(summary.detail, 'summary');
    assert.equal('omitted' in full, false, 'the full answer omits nothing, so it has no `omitted`');

    for (const key of SUMMARY_OMITTED_FIELDS) {
      assert.ok(key in full, `the full answer carries ${key}`);
      assert.equal(key in summary, false, `the summary leaves out ${key}`);
    }

    // Every other top-level field is carried unchanged, except the two lists
    // the summary slims (checked below). vaultActivity is left out above.
    const keep = Object.keys(full).filter(
      (k) => !SUMMARY_OMITTED_FIELDS.includes(k) && !['detail', 'vaults', 'disabled'].includes(k),
    );
    assert.ok(keep.length > 10, `the comparison covers the kept fields (${keep.length})`);
    for (const k of keep) assert.deepEqual(summary[k], full[k], `${k} differs between the two views`);
    assert.deepEqual(
      Object.keys(summary).filter((k) => k !== 'omitted').sort(),
      Object.keys(full).filter((k) => !SUMMARY_OMITTED_FIELDS.includes(k)).sort(),
      'the summary invents no field but `omitted`',
    );
  });

  test('per vault: description and readLink go, every other field stays', async () => {
    const full = await listVaults(registryWithEverything(), null, { detail: 'full' });
    const summary = await listVaults(registryWithEverything(), null, { detail: 'summary' });
    assert.deepEqual(summary.vaults.map((v) => v.name), full.vaults.map((v) => v.name));
    const fullWork = full.vaults.find((v) => v.name === 'work');
    const sumWork = summary.vaults.find((v) => v.name === 'work');
    assert.equal(fullWork.description, 'the work vault');
    assert.ok(fullWork.readLink, 'the full answer carries readLink');
    for (const k of SUMMARY_OMITTED_VAULT_FIELDS) assert.equal(k in sumWork, false, `summary vault carries ${k}`);
    // A refused port is not healthy, so its diagnosis is the explanation and stays.
    assert.notEqual(fullWork.reachability.status, 'healthy');
    assert.deepEqual(sumWork.reachability, fullWork.reachability);
    for (const k of ['online', 'identity', 'writesRequireIfMatch', 'missingApiKey', 'isDefault', 'baseUrl', 'type']) {
      assert.deepEqual(sumWork[k], fullWork[k], `summary vault lost ${k}`);
    }
  });

  test('disabled: an awaiting-declaration entry loses only its shared sentence, said once in `omitted`', async () => {
    const full = await listVaults(registryWithEverything(), null, { detail: 'full' });
    const summary = await listVaults(registryWithEverything());
    const fullAwaiting = full.disabled.filter((d) => d.awaitingDeclaration === true);
    assert.equal(fullAwaiting.length, 2, 'far and farther await a declaration');
    for (const d of fullAwaiting) assert.equal(d.reason, AWAITING_DECLARATION_REASON);

    assert.deepEqual(summary.disabled.map((d) => d.name), full.disabled.map((d) => d.name));
    for (const d of summary.disabled) {
      const twin = full.disabled.find((x) => x.name === d.name);
      if (twin.awaitingDeclaration) {
        assert.equal('reason' in d, false, `${d.name}: the shared sentence is not repeated`);
        assert.deepEqual({ ...d, reason: twin.reason }, twin, `${d.name}: nothing but reason moved`);
      } else {
        assert.deepEqual(d, twin, `${d.name}: an entry with its own reason is untouched`);
      }
    }
    assert.equal(summary.omitted.awaitingDeclarationReason, AWAITING_DECLARATION_REASON);
  });

  test('`omitted` names every omission and how to get it back', async () => {
    const summary = await listVaults(registryWithEverything());
    assert.deepEqual(summary.omitted.fields, [...SUMMARY_OMITTED_FIELDS]);
    for (const k of SUMMARY_OMITTED_VAULT_FIELDS) assert.ok(summary.omitted.vaultFields.includes(k));
    assert.ok(summary.omitted.vaultFields.some((f) => f.startsWith('reachability')));
    assert.match(summary.omitted.howToGetAll, /"detail": "full"/);
  });

  test('the summary is smaller than the full answer for the same registry', async () => {
    const full = await listVaults(registryWithEverything(), null, { detail: 'full' });
    const summary = await listVaults(registryWithEverything());
    assert.ok(JSON.stringify(summary).length < JSON.stringify(full).length);
  });
});

describe('summarizeListVaults — the projection itself', () => {
  const healthy = { status: 'healthy', diagnostics: [], suggestedActions: [] };
  const broken = { status: 'unreachable', diagnostics: [{ kind: 'x' }], suggestedActions: [] };
  const fullAnswer = () => ({
    detail: 'full',
    defaultVault: 'a',
    vaults: [
      { name: 'a', online: true, description: 'd', readLink: { available: true }, reachability: healthy },
      { name: 'b', online: false, reachability: broken },
    ],
    disabled: [
      { name: 'c', type: 'local', reason: 'disabled', awaitingDeclaration: false },
      { name: 'd', type: 'remote', reason: 'a different sentence', awaitingDeclaration: true },
    ],
    conversionToolbox: {}, viewAgent: {}, vaultActivity: {}, portDiagnostics: [], routerBuild: {}, sessionHooks: {},
  });

  test('a healthy vault loses its reachability, an unhealthy one keeps it', () => {
    const s = summarizeListVaults(fullAnswer());
    assert.equal('reachability' in s.vaults[0], false);
    assert.deepEqual(s.vaults[1].reachability, broken);
  });

  test('only the exact shared sentence is factored out; any other reason stays', () => {
    const s = summarizeListVaults(fullAnswer());
    assert.equal(s.disabled[1].reason, 'a different sentence');
    assert.equal(s.omitted.awaitingDeclarationReason, null, 'nothing was factored out, so nothing is said');
  });

  test('the input is not modified', () => {
    const input = fullAnswer();
    const before = JSON.stringify(input);
    summarizeListVaults(input);
    assert.equal(JSON.stringify(input), before);
  });
});

describe('the summary does not wait on the view agent', () => {
  test('a remote vault and a configured agent: the full answer asks /health, the summary does not', async (t) => {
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
    // Positive control: the same registry and agent DO get probed for the full answer.
    const full = await listVaults(registry(), null, { detail: 'full' });
    assert.ok(hits >= 1, 'the full answer did not probe the view agent — the control failed');
    assert.equal(full.viewAgent.configured, true);
  });
});
