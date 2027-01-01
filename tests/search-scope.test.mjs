/**
 * SEARCH SCOPE — `vault: "*"` needs the user's yes in a bound workspace, and
 * `vault: "@bound"` searches the bound vaults in one call.
 *
 * The incident (2026-11-22): in a workspace bound to `nasbox` + `HOMELAB`, an
 * agent fanned a search out to all thirteen reachable vaults and reported a
 * closed, unrelated vault as "not verified". The rule: in a bound workspace,
 * search the bound vaults; "*" is the exception, after an explicit yes.
 *
 * Two layers are tested:
 *   - the pure scope decision (helpers/search-scope.mjs), on literal registries;
 *   - the real router (bin/), spawned against fake vault servers that RECORD
 *     every request, so "this vault was not searched" is a measurement.
 */

import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { bindingEntryDigest, canonicalWorkspaceKey, normalizeBinding, withBinding, readBinding } from '../src/helpers/workspace-bindings.mjs';
import { setSearchScopeMode } from '../src/tools/set-search-scope-mode.mjs';
import {
  resolveSearchScope, scopeReport, fanOut, plainSearchFailureOf, entriesForValidityMerge, defaultFailureOf,
  forbiddenNamedSearch, namedSearchForbidden,
} from '../src/helpers/search-scope.mjs';
import { buildRemoteVaultEntry } from '../src/helpers/remote-config.mjs';
import { buildProvisionPlan } from '../scripts/vault-plan.mjs';
import { registerRemoteVaultTool } from '../src/tools/register-remote-vault.mjs';
import { searchSmartTool } from '../src/tools/search-smart.mjs';
import { provisionVaultTool } from '../src/tools/provision-vault.mjs';
import { classifyError } from '../src/error-classify.mjs';
import { warmOpenPrefix } from '../src/index.mjs';
import { homeSafeEnv } from './_home-safe-spawn.mjs';
import { answerGuard } from './_slow-runner.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BIN = path.join(REPO, 'bin', 'obsidian-mcp-router.mjs');
const API_KEY = 'search-scope-e2e-key';

const tmpDirs = [];
const servers = [];
after(() => {
  for (const s of servers) { try { s.close(); } catch { /* best effort */ } }
  for (const d of tmpDirs) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* best effort */ } }
});

// ---------------------------------------------------------------------------
// Pure layer
// ---------------------------------------------------------------------------

const v = (name, extra = {}) => ({ name, ...extra });

function registry({ binding = null, vaults = ['p', 's1', 's2', 'x'], lockedVault = null, vaultReach = null, openVaults = [] } = {}) {
  return {
    vaults: vaults.map((n) => (typeof n === 'string' ? v(n) : n)),
    workspaceBinding: binding,
    lockedVault,
    vaultReach,
    openVaults,
  };
}

const BOUND = { vault: 'p', also: ['s1', 's2'], alsoPaused: [] };

describe('resolveSearchScope — the decision', () => {
  test('a plain vault name, or none, is not this module\'s business', () => {
    assert.equal(resolveSearchScope(undefined, registry({ binding: BOUND })), null);
    assert.equal(resolveSearchScope('p', registry({ binding: BOUND })), null);
  });

  test('bound workspace + "*" without consent → refused, naming the bound vaults, "@bound" and the question', () => {
    let err;
    try { resolveSearchScope('*', registry({ binding: BOUND }), { toolName: 'search' }); } catch (e) { err = e; }
    assert.ok(err, 'expected a refusal');
    assert.equal(err.code, 'ERR_ALL_VAULTS_NEEDS_CONSENT');
    assert.match(err.message, /"p" \(primary\) \+ "s1", "s2"/);
    assert.match(err.message, /search\(\{ vault: "@bound"/);
    assert.match(err.message, /Do you want me to search all declared and reachable vaults\?/);
    assert.match(err.message, /confirmAllVaults: true/);
    assert.match(err.message, /\(4 here\)/, 'the count of reachable vaults is stated');
    assert.deepEqual(classifyError(err), { errorCategory: 'permission', isRetryable: false });
  });

  test('a binding with 100 secondaries: the instructions survive the error channel\'s cut', () => {
    const also = Array.from({ length: 100 }, (_, i) => `reference-secondary-${i}`);
    let err;
    try {
      resolveSearchScope('*', registry({ binding: { vault: 'p', also }, vaults: ['p', ...also] }), { toolName: 'search' });
    } catch (e) { err = e; }
    // The dispatcher renders at most 2000 characters of a message.
    const rendered = err.message.slice(0, 2000);
    assert.match(rendered, /vault: "@bound"/);
    assert.match(rendered, /Do you want me to search all declared and reachable vaults\?/);
    assert.match(rendered, /confirmAllVaults: true/);
    assert.match(rendered, /and 92 more/);
  });

  test('confirmAllVaults must be exactly true — a truthy string is not consent', () => {
    assert.throws(() => resolveSearchScope('*', registry({ binding: BOUND }), { confirmAllVaults: 'true' }), /confirmAllVaults/);
    assert.throws(() => resolveSearchScope('*', registry({ binding: BOUND }), { confirmAllVaults: 1 }), /confirmAllVaults/);
  });

  test('bound workspace + "*" WITH consent → every reachable vault', () => {
    const plan = resolveSearchScope('*', registry({ binding: BOUND }), { confirmAllVaults: true });
    assert.equal(plan.scope, 'all');
    assert.deepEqual(plan.candidates.map((c) => c.name), ['p', 's1', 's2', 'x']);
    assert.deepEqual(plan.boundNames, ['p', 's1', 's2']);
    assert.deepEqual(plan.skipped, []);
  });

  test('accepted "*": a bound vault it could not query (no key) is named, like in "@bound"', () => {
    const plan = resolveSearchScope('*', registry({
      binding: BOUND,
      vaults: ['p', 's1', v('s2', { missingApiKey: true }), 'x'],
    }), { confirmAllVaults: true });
    assert.deepEqual(plan.candidates.map((c) => c.name), ['p', 's1', 'x']);
    assert.deepEqual(plan.skipped.map((s) => [s.vault, s.reason]), [['s2', 'missing-api-key']]);
    const r = scopeReport(plan, plan.candidates.map((c) => ({ vault: c.name, matches: [] })), []);
    assert.match(r.coverageWarning, /"s2"/);
  });

  test('duplicate names, the first keyless: an accepted "*" reaches the second and does NOT call the name skipped', () => {
    const plan = resolveSearchScope('*', registry({
      binding: { vault: 'p', also: [] },
      vaults: [v('p', { missingApiKey: true, id: 'first' }), v('p', { id: 'second' })],
    }), { confirmAllVaults: true });
    assert.deepEqual(plan.candidates.map((c) => c.id), ['second']);
    assert.deepEqual(plan.skipped, []);
  });

  test('two registered entries share a name: "@bound" takes the FIRST, like naming it does', () => {
    const first = v('p', { id: 'first' });
    const second = v('p', { id: 'second' });
    const plan = resolveSearchScope('@bound', registry({ binding: { vault: 'p', also: [] }, vaults: [first, second] }));
    assert.equal(plan.candidates.length, 1);
    assert.equal(plan.candidates[0].id, 'first');
  });

  test('unbound workspace + "*" → unchanged: no refusal, every reachable vault', () => {
    const plan = resolveSearchScope('*', registry());
    assert.equal(plan.scope, 'all');
    assert.deepEqual(plan.candidates.map((c) => c.name), ['p', 's1', 's2', 'x']);
    assert.deepEqual(plan.boundNames, []);
  });

  test('"*" still honours reachability (vaultReach: "declared")', () => {
    const plan = resolveSearchScope('*', registry({ binding: BOUND, vaultReach: 'declared' }), { confirmAllVaults: true });
    assert.deepEqual(plan.candidates.map((c) => c.name), ['p', 's1', 's2']);
  });

  test('"@bound" → primary + secondaries, nothing outside the binding, even an openVault', () => {
    const plan = resolveSearchScope('@bound', registry({ binding: BOUND, vaultReach: 'declared', openVaults: ['x'] }));
    assert.equal(plan.scope, 'bound');
    assert.deepEqual(plan.candidates.map((c) => c.name), ['p', 's1', 's2']);
    assert.deepEqual(plan.skipped, []);
  });

  test('"@bound" leaves out a paused secondary, a not-loaded one and one with no key — and names each', () => {
    const plan = resolveSearchScope('@bound', registry({
      binding: { vault: 'p', also: ['s1', 's2', 'ghost', 'nokey'], alsoPaused: ['s2'] },
      vaults: ['p', 's1', 's2', v('nokey', { missingApiKey: true })],
    }));
    assert.deepEqual(plan.candidates.map((c) => c.name), ['p', 's1']);
    assert.deepEqual(plan.skipped.map((s) => [s.vault, s.reason]), [['s2', 'paused'], ['ghost', 'not-loaded'], ['nokey', 'missing-api-key']]);
    assert.deepEqual(plan.boundNames, ['p', 's1', 's2', 'ghost', 'nokey'], 'every bound vault — a failure of any of them is a gap');
  });

  test('"@bound" in an unbound workspace → refused as a validation error, pointing at the alternatives', () => {
    let err;
    try { resolveSearchScope('@bound', registry()); } catch (e) { err = e; }
    assert.equal(err?.code, 'ERR_NO_BINDING_FOR_BOUND_SEARCH');
    assert.match(err.message, /no vault binding/);
    assert.deepEqual(classifyError(err), { errorCategory: 'validation', isRetryable: false });
  });

  test('a locked session refuses both fan-outs', () => {
    for (const value of ['*', '@bound']) {
      assert.throws(
        () => resolveSearchScope(value, registry({ binding: BOUND, lockedVault: 'p' }), { confirmAllVaults: true }),
        /Locked to vault "p"/,
      );
    }
  });

  test('the lock refusal\'s remedy survives the 2000-character cut, whatever the vault name', () => {
    let err;
    try { resolveSearchScope('*', registry({ binding: BOUND, lockedVault: 'x'.repeat(2400) })); } catch (e) { err = e; }
    const rendered = err.message.slice(0, 2000);
    assert.match(rendered, /omit `vault` to search it/);
    assert.match(rendered, /unlock_vaults/);
  });
});

describe('fanOut — failures come from the operation, names from the candidate', () => {
  test('a payload cannot rename its entry IN THE SCOPE REPORT, and an empty error message still counts as a failure', async () => {
    const { perVault, failures } = await fanOut([v('outside'), v('quiet'), v('p')], async (c) => {
      if (c.name === 'outside') return { vault: 'p', error: 'offline' }; // a lying payload
      if (c.name === 'quiet') throw new Error('');
      return { matches: [] };
    });
    // The WIRE is exactly what the tools always produced (an unbound "*" must
    // not change by a byte): payload keys win, the rejection keeps its "".
    assert.deepEqual(perVault, [{ vault: 'p', error: 'offline' }, { vault: 'quiet', error: '' }, { vault: 'p', matches: [] }]);
    // The FAILURES are named after the candidate, with a readable text.
    assert.deepEqual(failures.map((f) => f.vault), ['outside', 'quiet']);
    assert.ok(failures[1].error.length > 0, 'an empty message is replaced, never dropped');
    const r = scopeReport({ scope: 'all', skipped: [], boundNames: ['p'] }, perVault, failures);
    assert.deepEqual(r.unanswered, [], 'bound "p" answered: the lying payload did not put it in the gap');
    assert.deepEqual(r.unansweredOutsideBinding.map((f) => f.vault), ['outside', 'quiet']);
  });

  test('an answer that did not answer: `error: ""` in a payload, and a plain-search 200 that is not a list', async () => {
    const semantic = await fanOut([v('p')], async () => ({ error: '' }));
    assert.deepEqual(semantic.failures.map((f) => f.vault), ['p'], 'an empty error key is still an error');
    const plain = await fanOut([v('p'), v('q')], async (c) => ({
      matches: c.name === 'p' ? { error: 'index unavailable' } : [],
    }), plainSearchFailureOf);
    assert.deepEqual(plain.failures, [{ vault: 'p', error: 'index unavailable' }]);
    const r = scopeReport({ scope: 'bound', candidates: [v('p'), v('q')], skipped: [], boundNames: ['p', 'q'] }, plain.perVault, plain.failures);
    assert.match(r.coverageWarning, /"p"/);
  });
});

describe('round 3 — the scope report cannot break the response, nor miss a non-answer', () => {
  test('an error object whose toString is not a function never throws; an unbound "*" (report:false) computes nothing', async () => {
    const weird = { error: { toString: 'label' } };
    const scoped = await fanOut([v('p')], async () => weird);
    assert.equal(scoped.failures.length, 1);
    assert.equal(typeof scoped.failures[0].error, 'string');
    const unbound = await fanOut([v('p')], async () => weird, undefined, { report: false });
    assert.deepEqual(unbound.failures, []);
    assert.deepEqual(unbound.perVault, [{ vault: 'p', error: { toString: 'label' } }], 'the wire entry is untouched');
  });

  test('each layer holds on its own: defaultFailureOf turns an odd error body into text without throwing', () => {
    // fanOut ALSO wraps failureOf; this pins the inner layer by itself, so
    // neither can be removed on the strength of the other.
    assert.equal(typeof defaultFailureOf({ error: { toString: 'label' } }), 'string');
    assert.equal(typeof plainSearchFailureOf({ matches: { error: { toString: 'label' } } }), 'string');
  });

  test('search_smart: a 200 with no list of results is a failure in a scoped search — and invisible on the wire', async () => {
    const reg = {
      ...registry({ binding: { vault: 'p', also: [] }, vaults: ['p'] }),
      resolveVault: (n) => ({ name: n }),
    };
    const deps = { searchSmart: async () => ({ status: 'warming' }), getNote: async () => { throw new Error('none'); } };
    const out = await searchSmartTool(reg, { vault: '@bound', query: 'q', tier: 'semantic' }, deps);
    assert.deepEqual(out.unanswered.map((u) => u.vault), ['p']);
    assert.match(out.coverageWarning, /"p"/);
    const wire = JSON.parse(JSON.stringify(out.perVault[0]));
    assert.equal(wire.vault, 'p');
    assert.ok(!Object.keys(wire).some((k) => /result-list/i.test(k)), 'no marker leaks into the JSON');
  });

  test('duplicate names in an accepted "*": one entry answered, one failed → partial, not a gap', () => {
    const plan = { scope: 'all', candidates: [v('p', { id: 1 }), v('p', { id: 2 })], skipped: [], boundNames: ['p'] };
    const r = scopeReport(plan, [], [{ vault: 'p', error: 'down' }]);
    assert.deepEqual(r.unanswered, [{ vault: 'p', error: 'down', partial: true }]);
    assert.equal(r.coverageWarning, null);
  });

  test('the lock refusal keeps its permission category', () => {
    let err;
    try { resolveSearchScope('@bound', registry({ binding: BOUND, lockedVault: 'p' })); } catch (e) { err = e; }
    assert.deepEqual(classifyError(err), { errorCategory: 'permission', isRetryable: false });
  });
});

describe('entriesForValidityMerge — a skipped corpus is unexamined, never "nothing more"', () => {
  test('a skipped bound vault reaches the merge as an error entry; unbound adds nothing', () => {
    const wire = [{ vault: 'p', validitySummary: {} }];
    assert.deepEqual(entriesForValidityMerge({ skipped: [] }, wire), wire);
    const merged = entriesForValidityMerge({ skipped: [{ vault: 'k', reason: 'missing-api-key' }] }, wire);
    assert.equal(merged.length, 2);
    assert.equal(merged[1].vault, 'k');
    assert.ok(merged[1].error);
  });
});

describe('scopeReport — what a silent vault means', () => {
  test('unbound "*" adds nothing: the response shape is unchanged', () => {
    assert.deepEqual(scopeReport({ scope: 'all', skipped: [], boundNames: [] }, [{ vault: 'x', error: 'ECONNREFUSED' }], [{ vault: 'x', error: 'ECONNREFUSED' }]), {});
  });

  test('"@bound": a skipped or silent bound vault is a stated gap', () => {
    const r = scopeReport(
      { scope: 'bound', candidates: [v('p'), v('s1')], skipped: [{ vault: 's2', reason: 'paused', detail: '…' }], boundNames: ['p', 's1', 's2'] },
      [{ vault: 'p', matches: [] }, { vault: 's1', error: 'ECONNREFUSED' }],
      [{ vault: 's1', error: 'ECONNREFUSED' }],
    );
    assert.equal(r.scope, 'bound');
    assert.deepEqual(r.searched, ['p', 's1']);
    assert.deepEqual(r.unanswered, [{ vault: 's1', error: 'ECONNREFUSED' }]);
    assert.match(r.coverageWarning, /INCOMPLETE: 2 bound vault/);
    assert.match(r.coverageWarning, /"s1"/);
    assert.match(r.coverageWarning, /"s2"/);
  });

  test('"@bound" with every vault answering carries no warning', () => {
    const r = scopeReport({ scope: 'bound', candidates: [v('p')], skipped: [], boundNames: ['p'] }, [{ vault: 'p', matches: [] }], []);
    assert.equal(r.coverageWarning, null);
  });

  test('accepted "*" in a bound workspace: a silent OUTSIDE vault is not a gap, a silent BOUND vault is', () => {
    const r = scopeReport(
      { scope: 'all', skipped: [], boundNames: ['p', 's1'] },
      [{ vault: 'p', matches: [] }, { vault: 's1', error: 'boom' }, { vault: 'family', error: 'ECONNREFUSED' }],
      [{ vault: 's1', error: 'boom' }, { vault: 'family', error: 'ECONNREFUSED' }],
    );
    assert.deepEqual(r.unanswered, [{ vault: 's1', error: 'boom' }]);
    assert.deepEqual(r.unansweredOutsideBinding, [{ vault: 'family', error: 'ECONNREFUSED' }]);
    assert.match(r.coverageNote, /NOT a gap/);
    assert.match(r.coverageWarning, /"s1"/);
    assert.doesNotMatch(r.coverageWarning, /family/);
  });
});

describe('warmOpenPrefix — warms exactly what the search would query', () => {
  const reg = (binding) => ({
    ...registry({ binding }),
    vaults: ['p', 's1', 's2', 'x'].map((n) => ({ name: n, insecurePort: 27100 })),
    resolveVault: (n) => ({ name: n, insecurePort: 27100 }),
  });

  test('a refused "*" (bound, no consent) warms nothing', async () => {
    const asked = [];
    await warmOpenPrefix(reg(BOUND), { vault: '*' }, async (vv) => { asked.push(vv.name); return '/x/'; });
    assert.deepEqual(asked, []);
  });

  test('"@bound" warms the bound vaults only', async () => {
    const asked = [];
    await warmOpenPrefix(reg(BOUND), { vault: '@bound' }, async (vv) => { asked.push(vv.name); return '/x/'; });
    assert.deepEqual(asked.sort(), ['p', 's1', 's2']);
  });

  test('for any OTHER tool, "@bound" is a literal name: get_file warms the vault it will read, not the binding', async () => {
    const asked = [];
    await warmOpenPrefix(reg(BOUND), { vault: '@bound' }, async (vv) => { asked.push(vv.name); return '/x/'; }, 'get_file');
    assert.deepEqual(asked, ['@bound']);
  });
});

describe('reserved names', () => {
  test('setup-vault.mjs --init-reference on a folder named "@bound" fails before writing any config', () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'reserved-cli-'));
    tmpDirs.push(home);
    const target = path.join(home, '@bound');
    fs.mkdirSync(path.join(target, '.obsidian'), { recursive: true });
    const configPath = path.join(home, 'cfg.json');
    const r = spawnSync(process.execPath, [path.join(REPO, 'scripts', 'setup-vault.mjs'), '--init-reference', target], {
      encoding: 'utf8',
      env: homeSafeEnv(path.join(home, 'h'), { OBSIDIAN_ROUTER_CONFIG: configPath }),
      timeout: 30000,
    });
    assert.notEqual(r.status, 0);
    assert.match(`${r.stdout}${r.stderr}`, /is reserved/);
    assert.equal(fs.existsSync(configPath), false, 'a config was written before the refusal');
  });

  test('provision_vault refuses a plan that carries the reserved-name warning — the mutating run never starts', async () => {
    let ran = false;
    await assert.rejects(
      () => provisionVaultTool({}, { path: path.join(os.tmpdir(), '@bound') }, {
        runDryRunPlan: async () => ({
          path: path.join(os.tmpdir(), '@bound'),
          context: { knownRoots: [os.tmpdir()] },
          warnings: [{ code: 'reserved-name', message: 'Vault name "@bound" is reserved' }],
        }),
        runProvision: async () => { ran = true; return {}; },
      }),
      /Refused: Vault name "@bound" is reserved/,
    );
    assert.equal(ran, false);
  });

  test('the remote-config builder and the provisioning plan refuse / flag the two selectors', () => {
    for (const name of ['*', '@bound']) {
      assert.throws(() => buildRemoteVaultEntry({ name, port: 27100, apiKey: 'k' }), /réservé/);
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reserved-plan-'));
      tmpDirs.push(dir);
      const plan = buildProvisionPlan({ vaultPath: path.join(dir, 'vault'), opts: { name }, cfg: {} });
      assert.ok(plan.warnings.some((w) => w.code === 'reserved-name'), `${name}: ${JSON.stringify(plan.warnings)}`);
    }
  });

  test('register_remote_vault refuses "*" and "@bound" before touching anything', async () => {
    for (const name of ['*', '@bound']) {
      await assert.rejects(
        () => registerRemoteVaultTool({ configPath: path.join(os.tmpdir(), 'never-written.json') }, { name, baseUrl: 'http://127.0.0.1:1', apiKey: 'k' }),
        /is reserved/,
      );
    }
  });
});

// ---------------------------------------------------------------------------
// Real router layer
// ---------------------------------------------------------------------------

/** A fake vault that answers every search with one hit naming itself. */
async function startFakeVault(name) {
  const seen = [];
  const server = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      const url = decodeURIComponent(req.url);
      seen.push({ method: req.method, url });
      if (url === '/') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ status: 'OK' }));
        return;
      }
      if (url.startsWith('/search/smart')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ results: [{ path: `${name}.md`, score: 0.9, text: `hit in ${name}`, breadcrumbs: name }] }));
        return;
      }
      if (url.startsWith('/search')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify([{ filename: `${name}.md`, score: 1, matches: [{ match: { start: 0, end: 4 }, context: `hit in ${name}` }] }]));
        return;
      }
      res.writeHead(404).end();
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  servers.push(server);
  const searches = () => seen.filter((r) => r.url.startsWith('/search')).length;
  return { port: server.address().port, seen, searches };
}

/** A port nothing listens on: bound, then released. */
/**
 * A port nothing listens on, and that stays so. NOT one the system handed out
 * and took back: a test file running in parallel can be given that same port a
 * moment later, and the "closed" vault then answers (seen on CI).
 * 20000-29999 is below the range `listen(0)` draws from (32768 up on Linux,
 * 49152 up on Windows and macOS). Binding it proves nobody holds it now.
 */
async function closedPort() {
  for (let attempt = 0; attempt < 50; attempt++) {
    const port = 20000 + Math.floor(Math.random() * 10000);
    const s = http.createServer();
    const free = await new Promise((resolve) => {
      s.once('error', () => resolve(false));
      s.listen(port, '127.0.0.1', () => resolve(true));
    });
    if (!free) continue;
    await new Promise((r) => s.close(r));
    return port;
  }
  throw new Error('no closed port found in 20000-29999');
}

function writeConfig(ports, { bound = true, insecurePort } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'search-scope-e2e-'));
  tmpDirs.push(dir);
  const configPath = path.join(dir, 'config.json');
  const remote = (name) => ({ name, baseUrl: `http://127.0.0.1:${ports[name]}`, apiKey: API_KEY, timeoutMs: 3000, ...(insecurePort ? { insecurePort } : {}) });
  const key = canonicalWorkspaceKey(dir);
  fs.writeFileSync(configPath, JSON.stringify({
    portRegistry: {},
    vaultNames: {},
    remoteVaults: Object.keys(ports).map(remote),
    defaultVault: 'primary',
    // The incident's shape: reachability open (every vault answers), so the
    // only thing standing between the agent and the whole fleet is the scope.
    workspaceBindings: bound
      ? {
        [key]: {
          vault: 'primary',
          also: ['sec', 'paused', 'closed'],
          alsoPaused: ['paused'],
          alsoWritable: ['sec', 'paused', 'closed'],
          locked: false,
          confirmedAt: '2026-11-22',
          confirmedVia: 'test',
        },
      }
      : {},
  }, null, 2), 'utf8');
  return { dir, configPath };
}

/** The host's VAULT_* definitions would add real endpoints to a fixture fleet (Codex, round 7). */
function withoutHostVaults(env) {
  return Object.fromEntries(Object.entries(env).filter(([k]) => !/^VAULT_/i.test(k)));
}

function startRouter({ configPath, cwd }) {
  const child = spawn(process.execPath, [BIN, '--config', configPath], {
    cwd,
    env: withoutHostVaults(homeSafeEnv(path.join(cwd, 'home'), {
      OBSIDIAN_ROUTER_NO_WATCH: '1',
      MD_ALLOWED_PATHS: cwd,
      OBSIDIAN_ROUTER_LOCKED: '',
      OBSIDIAN_ROUTER_VIEW_AGENT_URL: '',
      OBSIDIAN_ROUTER_USER_ID: '',
    })),
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  const waiters = new Map();
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (c) => { stderr += c; });
  child.stdout.on('data', (chunk) => {
    stdout += chunk;
    let nl;
    while ((nl = stdout.indexOf('\n')) !== -1) {
      const raw = stdout.slice(0, nl).trim();
      stdout = stdout.slice(nl + 1);
      if (!raw) continue;
      let msg;
      try { msg = JSON.parse(raw); } catch { continue; }
      const w = waiters.get(msg.id);
      if (w) { waiters.delete(msg.id); w(msg); }
    }
  });
  const send = (msg) => child.stdin.write(`${JSON.stringify(msg)}\n`);
  const call = (id, method, params) => new Promise((resolve, reject) => {
    const stopWaiting = answerGuard(child, (why) => reject(new Error(`${why} waiting for ${method}\n--- router stderr ---\n${stderr}`)));
    waiters.set(id, (m) => { stopWaiting(); resolve(m); });
    send({ jsonrpc: '2.0', id, method, params });
  });
  return { call, send, kill: () => child.kill() };
}

async function handshake(rt) {
  await rt.call(1, 'initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'search-scope-e2e', version: '0' } });
  rt.send({ jsonrpc: '2.0', method: 'notifications/initialized' });
}

const textOf = (res) => (res.result?.content || []).map((c) => c.text || '').join('\n');

/**
 * primary, sec, paused (bound) + outside, outsideClosed (not bound); "closed"
 * is bound and down. "@bound" is a vault REGISTERED under the selector's
 * spelling (hand-edited config), outside the binding: a search selector must
 * never read it as a name.
 */
async function fleet() {
  const vaults = {
    primary: await startFakeVault('primary'),
    sec: await startFakeVault('sec'),
    paused: await startFakeVault('paused'),
    outside: await startFakeVault('outside'),
    '@bound': await startFakeVault('literal-at-bound'),
    '*': await startFakeVault('literal-star'),
  };
  const ports = {
    primary: vaults.primary.port,
    sec: vaults.sec.port,
    paused: vaults.paused.port,
    closed: await closedPort(),
    outside: vaults.outside.port,
    outsideClosed: await closedPort(),
    '@bound': vaults['@bound'].port,
    '*': vaults['*'].port,
  };
  return { vaults, ports };
}

const settle = () => new Promise((r) => setTimeout(r, 500));
const totalRequests = (vaults) => Object.fromEntries(Object.entries(vaults).map(([n, fv]) => [n, fv.seen.length]));

describe('E2E: search scope through the real router', () => {
  test('search size-budget arguments are refused before ANY vault is contacted (click-to-open warm-up included)', async () => {
    const { vaults, ports } = await fleet();
    // A declared link port and a cold cache: the dispatcher's click-to-open
    // warm-up would contact the vaults before the handler runs (Codex, review
    // 1 of the phase-3 budget).
    const { dir, configPath } = writeConfig(ports, { insecurePort: 27999 });
    const rt = startRouter({ configPath, cwd: dir });
    try {
      await handshake(rt);
      await settle();
      const before = totalRequests(vaults);
      const refused = [
        [2, { vault: '@bound', query: 'needle', fileOffset: 1 }, /fileOffset applies to one vault/],
        [3, { vault: '@bound', query: 'needle', maxResponseChars: -1 }, /maxResponseChars must be a whole number/],
        [4, { vault: 'primary', query: 'needle', maxMatchesPerFile: 1.5 }, /maxMatchesPerFile must be a whole number/],
        [6, { vault: 'primary', query: '' }, /Missing required argument: query/],
      ];
      for (const [id, args, why] of refused) {
        const res = await rt.call(id, 'tools/call', { name: 'search', arguments: args });
        const text = textOf(res);
        assert.equal(res.result?.isError, true, text);
        assert.match(text, why);
        assert.match(text, /Category: validation/);
      }
      await settle();
      assert.deepEqual(totalRequests(vaults), before, 'a refused search reached a vault');

      // POSITIVE CONTROL: the same "@bound" search, valid, moves the counters.
      const ok = await rt.call(5, 'tools/call', { name: 'search', arguments: { vault: '@bound', query: 'needle' } });
      assert.notEqual(ok.result?.isError, true, textOf(ok));
      await settle();
      assert.ok(totalRequests(vaults).primary > before.primary, 'the instrument did not move on an allowed call');
    } finally { rt.kill(); }
  });

  test('bound workspace: "*" without consent is refused, readable, and searches nothing', async () => {
    const { vaults, ports } = await fleet();
    const { dir, configPath } = writeConfig(ports);
    const rt = startRouter({ configPath, cwd: dir });
    try {
      await handshake(rt);
      // Let start-up traffic (pings, maintenance) finish, then measure EVERY
      // request — a refused call must not reach any vault, for any purpose.
      await settle();
      const before = totalRequests(vaults);
      for (const [id, tool] of [[2, 'search'], [3, 'search_smart']]) {
        const res = await rt.call(id, 'tools/call', { name: tool, arguments: { vault: '*', query: 'needle' } });
        const text = textOf(res);
        assert.equal(res.result?.isError, true, text);
        assert.match(text, new RegExp(`${tool}: vault "\\*" is refused in a workspace that has a vault binding`));
        assert.match(text, /"primary" \(primary\) \+ "sec", "closed"/, 'names the bound vaults, the paused one excluded');
        assert.match(text, /vault: "@bound"/);
        assert.match(text, /Do you want me to search all declared and reachable vaults\?/);
        assert.match(text, /Category: permission/);
      }
      await settle();
      assert.deepEqual(totalRequests(vaults), before, 'a refused call reached a vault (the one registered as "*" included)');

      // POSITIVE CONTROL: the counter does see a call that is allowed — a
      // search_smart naming one vault moves it (search + first-contact work).
      const ok = await rt.call(4, 'tools/call', { name: 'search_smart', arguments: { vault: 'outside', query: 'needle', tier: 'semantic' } });
      assert.notEqual(ok.result?.isError, true, textOf(ok));
      await settle();
      assert.ok(totalRequests(vaults).outside > before.outside, 'the instrument did not move on an allowed call — it measures nothing');
    } finally { rt.kill(); }
  });

  test('bound workspace: "*" WITH consent passes; an outside vault that is down is not presented as a gap', async () => {
    const { vaults, ports } = await fleet();
    const { dir, configPath } = writeConfig(ports);
    const rt = startRouter({ configPath, cwd: dir });
    try {
      await handshake(rt);
      const res = await rt.call(2, 'tools/call', { name: 'search', arguments: { vault: '*', query: 'needle', confirmAllVaults: true } });
      assert.notEqual(res.result?.isError, true, textOf(res));
      const out = JSON.parse(textOf(res));
      assert.equal(out.scope, 'all');
      const names = out.perVault.map((r) => r.vault).sort();
      assert.deepEqual(names, ['*', '@bound', 'closed', 'outside', 'outsideClosed', 'primary', 'sec'], 'the paused secondary stays out even of "*"');
      assert.deepEqual(out.skipped.map((s) => [s.vault, s.reason]), [['paused', 'paused']], 'and is named as left out');
      assert.equal(vaults.outside.searches(), 1);
      assert.equal(vaults.paused.searches(), 0);
      assert.deepEqual(out.unansweredOutsideBinding.map((r) => r.vault), ['outsideClosed']);
      assert.match(out.coverageNote, /NOT a gap/);
      assert.deepEqual(out.unanswered.map((r) => r.vault), ['closed'], 'a bound vault that is down IS a gap');
      assert.match(out.coverageWarning, /"closed"/);
      assert.doesNotMatch(out.coverageWarning, /outsideClosed/);
    } finally { rt.kill(); }
  });

  test('"@bound": one call searches primary + active secondaries; paused skipped, down vault flagged', async () => {
    const { vaults, ports } = await fleet();
    const { dir, configPath } = writeConfig(ports);
    const rt = startRouter({ configPath, cwd: dir });
    try {
      await handshake(rt);
      const res = await rt.call(2, 'tools/call', { name: 'search', arguments: { vault: '@bound', query: 'needle' } });
      assert.notEqual(res.result?.isError, true, textOf(res));
      const out = JSON.parse(textOf(res));
      assert.equal(out.scope, 'bound');
      assert.deepEqual(out.searched.sort(), ['closed', 'primary', 'sec']);
      assert.deepEqual(out.skipped.map((s) => [s.vault, s.reason]), [['paused', 'paused']]);
      assert.deepEqual(out.unanswered.map((r) => r.vault), ['closed']);
      assert.match(out.coverageWarning, /INCOMPLETE: 2 bound vault/);
      const hits = out.perVault.filter((r) => !r.error).map((r) => r.matches[0].filename).sort();
      assert.deepEqual(hits, ['primary.md', 'sec.md']);
      assert.equal(vaults.paused.searches(), 0, 'the paused secondary was searched');
      assert.equal(vaults.outside.searches(), 0, 'a vault outside the binding was searched');
      assert.equal(vaults['@bound'].searches(), 0, 'the selector was read as the NAME of a registered vault');
    } finally { rt.kill(); }
  });

  test('"@bound" through search_smart: real semantic hits from the bound vaults, same scope report', async () => {
    const { vaults, ports } = await fleet();
    const { dir, configPath } = writeConfig(ports);
    const rt = startRouter({ configPath, cwd: dir });
    try {
      await handshake(rt);
      await settle();
      const literalBefore = vaults['@bound'].seen.length;
      const res = await rt.call(2, 'tools/call', { name: 'search_smart', arguments: { vault: '@bound', query: 'needle', tier: 'semantic' } });
      await settle();
      // EVERY request, not only searches: search_smart's blocking first-contact
      // maintenance runs before the handler, and must not read the selector as
      // the name of the vault registered under that spelling.
      assert.equal(vaults['@bound'].seen.length, literalBefore, 'the vault registered as "@bound" was contacted');
      assert.notEqual(res.result?.isError, true, textOf(res));
      const out = JSON.parse(textOf(res));
      assert.equal(out.scope, 'bound');
      assert.deepEqual(out.perVault.map((r) => r.vault).sort(), ['closed', 'primary', 'sec']);
      const hits = out.perVault.filter((r) => !r.error).flatMap((r) => r.results.map((h) => h.path)).sort();
      assert.deepEqual(hits, ['primary.md', 'sec.md'], 'the semantic tier answered for each live bound vault');
      assert.deepEqual(out.unanswered.map((r) => r.vault), ['closed']);
      assert.deepEqual(out.skipped.map((s) => [s.vault, s.reason]), [['paused', 'paused']], 'named AS paused, so the user knows how to resume it');
      assert.equal(vaults.outside.seen.filter((r) => r.url.includes('search')).length, 0);
      assert.equal(vaults['@bound'].seen.filter((r) => r.url.includes('search')).length, 0);
    } finally { rt.kill(); }
  });

  test('unbound workspace: "*" is unchanged — no refusal, no new fields', async () => {
    const { ports } = await fleet();
    const { dir, configPath } = writeConfig(ports, { bound: false });
    const rt = startRouter({ configPath, cwd: dir });
    try {
      await handshake(rt);
      const res = await rt.call(2, 'tools/call', { name: 'search', arguments: { vault: '*', query: 'needle' } });
      assert.notEqual(res.result?.isError, true, textOf(res));
      const out = JSON.parse(textOf(res));
      assert.deepEqual(Object.keys(out).sort(), ['contextLength', 'perVault', 'query']);
      assert.equal(out.perVault.length, 8, 'every registered vault, paused included: an unbound workspace pauses nothing');

      const bound = await rt.call(3, 'tools/call', { name: 'search', arguments: { vault: '@bound', query: 'needle' } });
      assert.equal(bound.result?.isError, true);
      assert.match(textOf(bound), /no vault binding/);
    } finally { rt.kill(); }
  });

  test('tools/list: both search tools carry "@bound" and confirmAllVaults, and no longer offer "*" as ordinary', async () => {
    const { ports } = await fleet();
    const { dir, configPath } = writeConfig(ports);
    const rt = startRouter({ configPath, cwd: dir });
    try {
      await handshake(rt);
      const res = await rt.call(2, 'tools/list', {});
      for (const name of ['search', 'search_smart']) {
        const tool = res.result.tools.find((t) => t.name === name);
        assert.ok(tool, name);
        assert.match(tool.inputSchema.properties.vault.description, /"@bound"/);
        assert.match(tool.inputSchema.properties.confirmAllVaults.description, /Never set it speculatively/);
        assert.doesNotMatch(`${tool.description} ${tool.inputSchema.properties.vault.description}`, /Pass "\*" to (search ALL|fan-out across)/);
      }
    } finally { rt.kill(); }
  });
});

// ---------------------------------------------------------------------------
// The workspace's search scope (set_search_scope_mode, the vault panel)
// ---------------------------------------------------------------------------

describe('search scope mode — the user\'s choice for "*" in a bound workspace', () => {
  const withScope = (searchScope) => registry({ binding: { ...BOUND, ...(searchScope === undefined ? {} : { searchScope }) } });

  test('"auto": "*" passes without confirmAllVaults', () => {
    const plan = resolveSearchScope('*', withScope('auto'));
    assert.equal(plan.scope, 'all');
    assert.deepEqual(plan.candidates.map((c) => c.name), ['p', 's1', 's2', 'x']);
  });

  test('"never": "*" is refused EVEN WITH confirmAllVaults, as a permission, naming "@bound" and the panel', () => {
    let err;
    try { resolveSearchScope('*', withScope('never'), { confirmAllVaults: true, toolName: 'search' }); } catch (e) { err = e; }
    assert.equal(err?.code, 'ERR_ALL_VAULTS_FORBIDDEN_HERE');
    assert.match(err.message, /vault: "@bound"/);
    assert.match(err.message, /confirmAllVaults does not lift this/);
    assert.match(err.message, /vault panel/);
    assert.deepEqual(classifyError(err), { errorCategory: 'permission', isRetryable: false });
  });

  test('"ask" and unset behave alike (the default); an unreadable value fails closed to "never"', () => {
    for (const s of ['ask', undefined]) {
      assert.throws(() => resolveSearchScope('*', withScope(s)), (e) => e.code === 'ERR_ALL_VAULTS_NEEDS_CONSENT');
      assert.equal(resolveSearchScope('*', withScope(s), { confirmAllVaults: true }).scope, 'all');
    }
    assert.throws(() => resolveSearchScope('*', withScope('sometimes'), { confirmAllVaults: true }), (e) => e.code === 'ERR_ALL_VAULTS_FORBIDDEN_HERE');
  });

  test('"@bound" is never affected by the scope', () => {
    for (const s of ['auto', 'ask', 'never']) {
      assert.equal(resolveSearchScope('@bound', withScope(s)).scope, 'bound');
    }
  });

  test('an unbound workspace ignores any scope (there is no binding to carry one)', () => {
    assert.equal(resolveSearchScope('*', registry()).scope, 'all');
  });
});

describe('searchScope on the binding — stored like primaryTier', () => {
  test('normalizeBinding reads it; "ask" is kept in the reading, an unreadable value reads "never", absence reads nothing', () => {
    assert.equal(normalizeBinding({ vault: 'p', searchScope: 'auto' }).searchScope, 'auto');
    assert.equal(normalizeBinding({ vault: 'p', searchScope: 'ask' }).searchScope, 'ask');
    assert.equal(normalizeBinding({ vault: 'p', searchScope: 42 }).searchScope, 'never');
    assert.equal('searchScope' in normalizeBinding({ vault: 'p' }), false);
  });

  test('withBinding: "ask" is never written; a writer that does not name it carries it through', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scope-store-'));
    tmpDirs.push(dir);
    const key = canonicalWorkspaceKey(dir);
    let cfg = withBinding({}, dir, { vault: 'p', also: [], searchScope: 'never' });
    assert.equal(cfg.workspaceBindings[key].searchScope, 'never');
    // A writer that knows nothing of the scope (a re-binding adding a
    // secondary — under "never", only on the panel's waiver).
    cfg = withBinding(cfg, dir, { vault: 'p', also: ['s'] }, { allowGrowUnderNever: true });
    assert.equal(cfg.workspaceBindings[key].searchScope, 'never', 'the choice survived a writer that did not name it');
    cfg = withBinding(cfg, dir, { ...readBinding(cfg, dir), searchScope: 'ask' });
    assert.equal('searchScope' in cfg.workspaceBindings[key], false, '"ask" is the default and is not written down');
  });
});

describe('set_search_scope_mode — the tool', () => {
  function setup(binding) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scope-tool-'));
    tmpDirs.push(dir);
    const configPath = path.join(dir, 'config.json');
    const cfg = binding ? { workspaceBindings: { [canonicalWorkspaceKey(dir)]: binding } } : {};
    fs.writeFileSync(configPath, JSON.stringify(cfg), 'utf8');
    const reg = { configPath, vaults: [], workspaceBinding: binding ? normalizeBinding(binding) : null };
    return { dir, configPath, reg };
  }
  const onFile = (configPath, dir) => JSON.parse(fs.readFileSync(configPath, 'utf8')).workspaceBindings?.[canonicalWorkspaceKey(dir)];

  test('records the choice on the binding and applies it to THIS session at once', async () => {
    const { dir, configPath, reg } = setup({ vault: 'p', also: [] });
    const out = await setSearchScopeMode(reg, { mode: 'never' }, { cwd: dir });
    assert.equal(out.previousMode, 'ask');
    assert.equal(out.modeInForceHere, 'never');
    assert.equal(onFile(configPath, dir).searchScope, 'never');
    assert.throws(() => resolveSearchScope('*', { ...reg, vaults: [v('p')] }, { confirmAllVaults: true }), /not allowed in this workspace/);
    // Back to the default (a loosening: the panel's click): removed from the
    // file and from the session.
    await setSearchScopeMode(reg, { mode: 'ask', fromVaultPanel: true }, { cwd: dir });
    assert.equal('searchScope' in onFile(configPath, dir), false);
    assert.equal(reg.workspaceBinding.searchScope, undefined);
  });

  test('ifBindingDigest: the entry it was drawn on, or nothing is written', async () => {
    const { dir, configPath, reg } = setup({ vault: 'p', also: [] });
    const digest = bindingEntryDigest(JSON.parse(fs.readFileSync(configPath, 'utf8')), dir);
    await assert.rejects(() => setSearchScopeMode(reg, { mode: 'never', ifBindingDigest: 'another' }, { cwd: dir }), /binding entry now differs/);
    assert.equal('searchScope' in onFile(configPath, dir), false);
    await setSearchScopeMode(reg, { mode: 'never', ifBindingDigest: digest }, { cwd: dir });
    assert.equal(onFile(configPath, dir).searchScope, 'never');
  });

  test('refuses an unbound workspace, an unknown mode — and writes nothing', async () => {
    const unbound = setup(null);
    await assert.rejects(() => setSearchScopeMode(unbound.reg, { mode: 'auto' }, { cwd: unbound.dir }), /no binding/);
    assert.deepEqual(JSON.parse(fs.readFileSync(unbound.configPath, 'utf8')), {});
    const bound = setup({ vault: 'p', also: [] });
    await assert.rejects(() => setSearchScopeMode(bound.reg, { mode: 'sometimes' }, { cwd: bound.dir }), /must be one of/);
    assert.equal('searchScope' in onFile(bound.configPath, bound.dir), false);
  });
});

describe('E2E: the search scope, set through the real router, governs "*" at once', () => {
  test('auto → "*" passes without consent; never → refused even with it; "@bound" untouched; the choice is on file', async () => {
    const { vaults, ports } = await fleet();
    const { dir, configPath } = writeConfig(ports);
    const rt = startRouter({ configPath, cwd: dir });
    try {
      await handshake(rt);
      const set = async (id, mode) => {
        const res = await rt.call(id, 'tools/call', { name: 'set_search_scope_mode', arguments: { mode, fromVaultPanel: true } });
        assert.notEqual(res.result?.isError, true, textOf(res));
        return JSON.parse(textOf(res));
      };

      assert.equal((await set(2, 'auto')).modeInForceHere, 'auto');
      const free = await rt.call(3, 'tools/call', { name: 'search', arguments: { vault: '*', query: 'needle' } });
      assert.notEqual(free.result?.isError, true, textOf(free));
      assert.equal(vaults.outside.searches(), 1, 'auto: the outside vault was searched without consent');

      await set(4, 'never');
      const stored = JSON.parse(fs.readFileSync(configPath, 'utf8')).workspaceBindings[canonicalWorkspaceKey(dir)];
      assert.equal(stored.searchScope, 'never');
      const before = vaults.outside.searches();
      const refused = await rt.call(5, 'tools/call', { name: 'search', arguments: { vault: '*', query: 'needle', confirmAllVaults: true } });
      assert.equal(refused.result?.isError, true);
      assert.match(textOf(refused), /not allowed in this workspace/);
      assert.match(textOf(refused), /Category: permission/);
      assert.equal(vaults.outside.searches(), before, 'never: nothing reached the outside vault');

      const bound = await rt.call(6, 'tools/call', { name: 'search', arguments: { vault: '@bound', query: 'needle' } });
      assert.notEqual(bound.result?.isError, true, textOf(bound));

      const listed = JSON.parse(textOf(await rt.call(7, 'tools/call', { name: 'list_vaults', arguments: {} })));
      assert.equal(listed.workspaceBinding.searchScope, 'never');
    } finally { rt.kill(); }
  });
});

describe('round 4 — "never" means no search outside the binding, named or not', () => {
  const reg = (searchScope) => ({ ...registry({ binding: { ...BOUND, searchScope }, vaults: ['p', 's1', 's2', 'x'] }), resolveVault: (n) => ({ name: n }) });

  test('"never": naming a vault outside the binding is refused before it is contacted; a bound one is not', () => {
    let err;
    try { resolveSearchScope('x', reg('never'), { toolName: 'search' }); } catch (e) { err = e; }
    assert.equal(err?.code, 'ERR_ALL_VAULTS_FORBIDDEN_HERE');
    assert.match(err.message, /"x" is not bound to this workspace/);
    assert.equal(resolveSearchScope('s1', reg('never')), null);
    assert.equal(resolveSearchScope(undefined, reg('never')), null, 'the default vault is the primary');
  });

  test('"ask" and "auto" leave a named vault as it always was', () => {
    for (const s of ['ask', 'auto']) assert.equal(resolveSearchScope('x', reg(s)), null);
  });

  test('only the search tools: get_file is not a search, and warms its literal vault', async () => {
    const asked = [];
    const r = { ...reg('never'), vaults: ['p', 'x'].map((n) => ({ name: n, insecurePort: 27100 })), resolveVault: (n) => ({ name: n, insecurePort: 27100 }) };
    await warmOpenPrefix(r, { vault: 'x' }, async (vv) => { asked.push(vv.name); return '/x/'; }, 'get_file');
    assert.deepEqual(asked, ['x']);
    asked.length = 0;
    await warmOpenPrefix(r, { vault: 'x' }, async (vv) => { asked.push(vv.name); return '/x/'; }, 'search');
    assert.deepEqual(asked, [], 'a refused named search warms nothing');
  });
});

describe('round 4 — set_search_scope_mode repairs', () => {
  function setup(fileBinding, liveBinding) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scope-tool-r4-'));
    tmpDirs.push(dir);
    const configPath = path.join(dir, 'config.json');
    fs.writeFileSync(configPath, JSON.stringify({ workspaceBindings: { [canonicalWorkspaceKey(dir)]: fileBinding } }), 'utf8');
    return { dir, configPath, reg: { configPath, vaults: [], workspaceBinding: liveBinding } };
  }
  const onFile = (configPath, dir) => JSON.parse(fs.readFileSync(configPath, 'utf8')).workspaceBindings[canonicalWorkspaceKey(dir)];

  test('another session re-bound the workspace: refused, NOTHING written, the session keeps its own state', async () => {
    const { dir, configPath, reg } = setup({ vault: 'B', also: [] }, { ...normalizeBinding({ vault: 'A', also: [] }), searchScope: 'auto' });
    await assert.rejects(() => setSearchScopeMode(reg, { mode: 'never' }, { cwd: dir }), /NOTHING WAS RECORDED/);
    assert.equal('searchScope' in onFile(configPath, dir), false);
    assert.equal(reg.workspaceBinding.searchScope, 'auto');
  });

  test('the live copy follows the file: an inherited reading becomes the entry of its own the write created', async () => {
    const { dir, reg } = setup({ vault: 'p', also: [] }, { ...normalizeBinding({ vault: 'p', also: [] }), inheritedFrom: 'C:/main', confirmedVia: 'migration' });
    await setSearchScopeMode(reg, { mode: 'never' }, { cwd: dir });
    assert.equal(reg.workspaceBinding.inheritedFrom, undefined);
    assert.notEqual(reg.workspaceBinding.confirmedVia, 'migration');
  });

  test('an explicit "ask" left in the file by hand is removed when "ask" is chosen again', async () => {
    const { dir, configPath, reg } = setup({ vault: 'p', also: [], searchScope: 'ask' }, normalizeBinding({ vault: 'p', also: [] }));
    await setSearchScopeMode(reg, { mode: 'ask' }, { cwd: dir });
    assert.equal('searchScope' in onFile(configPath, dir), false);
  });
});

describe('E2E round 4: "never" stops a NAMED search of an outside vault before any request', () => {
  test('search and search_smart naming an unbound vault are refused; the vault receives nothing at all', async () => {
    const { vaults, ports } = await fleet();
    const { dir, configPath } = writeConfig(ports);
    const rt = startRouter({ configPath, cwd: dir });
    try {
      await handshake(rt);
      const set = await rt.call(2, 'tools/call', { name: 'set_search_scope_mode', arguments: { mode: 'never' } });
      assert.notEqual(set.result?.isError, true, textOf(set));
      await settle();
      const before = vaults.outside.seen.length;
      for (const [id, tool] of [[3, 'search'], [4, 'search_smart']]) {
        const res = await rt.call(id, 'tools/call', { name: tool, arguments: { vault: 'outside', query: 'needle' } });
        assert.equal(res.result?.isError, true, textOf(res));
        assert.match(textOf(res), /"outside" is not bound to this workspace/);
      }
      await settle();
      assert.equal(vaults.outside.seen.length, before, 'the outside vault was contacted (search, warm-up or maintenance)');
      // A bound vault named directly still works.
      const ok = await rt.call(5, 'tools/call', { name: 'search', arguments: { vault: 'sec', query: 'needle' } });
      assert.notEqual(ok.result?.isError, true, textOf(ok));
    } finally { rt.kill(); }
  });
});

describe('round 5 — "never" covers the EFFECTIVE target, and the context pack', () => {
  const reg = (resolved) => ({
    ...registry({ binding: { ...BOUND, searchScope: 'never' }, vaults: ['p', 's1', 's2', 'x'] }),
    resolveVault: (n) => ({ name: n ?? resolved }),
  });

  test('no vault named: the default / locked target outside the binding is refused; inside it is not', () => {
    assert.equal(forbiddenNamedSearch('search', {}, reg('x')), 'x');
    assert.equal(forbiddenNamedSearch('search_smart', { vault: '' }, reg('x')), 'x');
    assert.equal(forbiddenNamedSearch('search', {}, reg('p')), null);
  });

  test('get_wiki_context_pack is a search; get_file is not; for the pack "*" is a literal name', () => {
    assert.equal(forbiddenNamedSearch('get_wiki_context_pack', { vault: 'x' }, reg('p')), 'x');
    assert.equal(forbiddenNamedSearch('get_file', { vault: 'x' }, reg('p')), null);
    assert.equal(forbiddenNamedSearch('get_wiki_context_pack', { vault: '*' }, reg('p')), '*');
  });

  test('the refusal puts its remedy first, whatever the length of the name', () => {
    const err = namedSearchForbidden('search', 'y'.repeat(3000), reg('p'));
    const rendered = err.message.slice(0, 2000);
    assert.match(rendered, /vault: "@bound"/);
    assert.match(rendered, /vault panel/);
  });

  test('entriesForValidityMerge: a vault that answered without answering is unexamined', () => {
    const merged = entriesForValidityMerge({ skipped: [] }, [{ vault: 'p', results: [], validitySummary: {} }], new Set([0]));
    assert.deepEqual(merged, [{ vault: 'p', error: 'did not answer' }]);
    assert.deepEqual(entriesForValidityMerge({ skipped: [] }, [{ vault: 'p' }]), [{ vault: 'p' }], 'no failures, nothing changed');
  });
});

describe('round 5 — the setter compares the whole membership, not only the primary', () => {
  test('a secondary removed by another session: refused, nothing written', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scope-tool-r5-'));
    tmpDirs.push(dir);
    const configPath = path.join(dir, 'config.json');
    fs.writeFileSync(configPath, JSON.stringify({ workspaceBindings: { [canonicalWorkspaceKey(dir)]: { vault: 'p', also: [] } } }), 'utf8');
    const reg = { configPath, vaults: [], workspaceBinding: normalizeBinding({ vault: 'p', also: ['s'] }) };
    await assert.rejects(() => setSearchScopeMode(reg, { mode: 'never' }, { cwd: dir }), /NOTHING WAS RECORDED/);
    const onFile = JSON.parse(fs.readFileSync(configPath, 'utf8')).workspaceBindings[canonicalWorkspaceKey(dir)];
    assert.equal('searchScope' in onFile, false);
  });
});

describe('E2E round 5: "never" stops the default/locked target and the context pack before any request', () => {
  test('locked to an outside vault, a search with no vault is refused; get_wiki_context_pack naming it too', async () => {
    const { vaults, ports } = await fleet();
    const { dir, configPath } = writeConfig(ports);
    const rt = startRouter({ configPath, cwd: dir });
    try {
      await handshake(rt);
      const set = await rt.call(2, 'tools/call', { name: 'set_search_scope_mode', arguments: { mode: 'never' } });
      assert.notEqual(set.result?.isError, true, textOf(set));
      await settle();
      const before = vaults.outside.seen.length;
      const pack = await rt.call(3, 'tools/call', { name: 'get_wiki_context_pack', arguments: { vault: 'outside', query: 'needle' } });
      assert.equal(pack.result?.isError, true, textOf(pack));
      assert.match(textOf(pack), /never search vaults outside its binding/);
      await settle();
      assert.equal(vaults.outside.seen.length, before, 'the refused context pack contacted the outside vault');
      const lock = await rt.call(4, 'tools/call', { name: 'lock_vault', arguments: { vault: 'outside' } });
      assert.notEqual(lock.result?.isError, true, textOf(lock));
      await settle();
      const afterLock = vaults.outside.seen.length;
      for (const [id, tool] of [[5, 'search'], [6, 'search_smart']]) {
        const res = await rt.call(id, 'tools/call', { name: tool, arguments: { query: 'needle' } });
        assert.equal(res.result?.isError, true, textOf(res));
        assert.match(textOf(res), /The target "outside" is not bound/);
      }
      await settle();
      assert.equal(vaults.outside.seen.length, afterLock, 'a refused search contacted the vault it is locked to');
    } finally { rt.kill(); }
  });
});

describe('round 6 repairs', () => {
  test('R1: under "never", a vault argument that is not a string is refused, never guessed at', () => {
    const reg = { ...registry({ binding: { ...BOUND, searchScope: 'never' } }), resolveVault: () => ({ name: 'x' }) };
    for (const value of [false, 0]) assert.ok(forbiddenNamedSearch('search', { vault: value }, reg), String(value));
  });

  test('R2: a locked, UNBOUND workspace keeps the old "*" refusal to the byte', () => {
    assert.throws(
      () => resolveSearchScope('*', registry({ lockedVault: 'p' })),
      (e) => e.message === 'Cannot fan-out: router is locked to vault "p". Use unlock_vaults first or specify "p" instead of "*".',
    );
  });

  test('R4: under "never", a lock OUTSIDE the binding says no search is possible — not "omit vault"', () => {
    let err;
    try { resolveSearchScope('@bound', registry({ binding: { ...BOUND, searchScope: 'never' }, lockedVault: 'x' })); } catch (e) { err = e; }
    assert.match(err.message, /no search is possible until unlock_vaults/);
    assert.doesNotMatch(err.message, /omit `vault`/);
  });

  test('R3: another spelling of the workspace in the file → refused, nothing written', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scope-alias-'));
    tmpDirs.push(dir);
    const configPath = path.join(dir, 'config.json');
    const key = canonicalWorkspaceKey(dir);
    // A trailing separator: the same directory on every platform (an
    // upper-cased path is another directory on Linux — Codex, round 7).
    const alias = `${key}${path.sep}`;
    assert.equal(canonicalWorkspaceKey(alias), key, 'the fixture must be an alias of the same workspace');
    const before = JSON.stringify({ workspaceBindings: { [key]: { vault: 'p', also: [] }, [alias]: { vault: 'p', also: [] } } });
    fs.writeFileSync(configPath, before, 'utf8');
    const reg = { configPath, vaults: [], workspaceBinding: normalizeBinding({ vault: 'p', also: [] }) };
    await assert.rejects(() => setSearchScopeMode(reg, { mode: 'never' }, { cwd: dir }), /more than one spelling/);
    assert.equal(fs.readFileSync(configPath, 'utf8'), before);
  });

  test('R4: the setter says when a session lock keeps multi-vault searches refused', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scope-lock-'));
    tmpDirs.push(dir);
    const configPath = path.join(dir, 'config.json');
    fs.writeFileSync(configPath, JSON.stringify({ workspaceBindings: { [canonicalWorkspaceKey(dir)]: { vault: 'p', also: [] } } }), 'utf8');
    const reg = { configPath, vaults: [], lockedVault: 'p', workspaceBinding: normalizeBinding({ vault: 'p', also: [] }) };
    const out = await setSearchScopeMode(reg, { mode: 'auto', fromVaultPanel: true }, { cwd: dir });
    assert.match(out.message, /locked to "p": multi-vault searches stay refused/);
  });

  test('R7: the plan flags a skeleton whose FOLDER is a reserved name, whatever --name says', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reserved-skel-'));
    tmpDirs.push(dir);
    const plan = buildProvisionPlan({ vaultPath: path.join(dir, '@bound'), opts: { name: 'ordinary', source: 'skeleton' }, cfg: {} });
    const w = plan.warnings.find((x) => x.code === 'reserved-name');
    assert.ok(w, JSON.stringify(plan.warnings));
    assert.match(w.message, /folder name "@bound"/, 'the remedy names the folder, not --name');
  });
});

describe('round 7 repairs', () => {
  test('F2: an object-valued vault under "never" never throws — a fixed marker', () => {
    const reg = { ...registry({ binding: { ...BOUND, searchScope: 'never' } }), resolveVault: () => ({ name: 'p' }) };
    const weird = { toString: 'not a function' };
    assert.equal(forbiddenNamedSearch('search', { vault: weird }, reg), '(invalid vault argument)');
  });

  test('F5: locked outside the binding under "never", a named refusal does not advise "@bound"', () => {
    const reg = { ...registry({ binding: { ...BOUND, searchScope: 'never' }, lockedVault: 'x' }), resolveVault: () => ({ name: 'x' }) };
    const err = namedSearchForbidden('search', 'x', reg);
    assert.match(err.message, /No search is possible until unlock_vaults/);
    assert.doesNotMatch(err.message, /vault: "@bound"/);
  });
});

describe('round 8 repairs', () => {
  test('locked outside the binding under "never": naming a BOUND vault gets the unlock remedy, not the lock\'s own', () => {
    const reg = { ...registry({ binding: { ...BOUND, searchScope: 'never' }, lockedVault: 'x' }), resolveVault: () => ({ name: 'x' }) };
    const target = forbiddenNamedSearch('search', { vault: 'p' }, reg);
    assert.equal(target, 'x');
    assert.match(namedSearchForbidden('search', target, reg).message, /No search is possible until unlock_vaults/);
  });

  test('a skeleton folder named "@bound" with no --name: the warning names the folder', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reserved-skel2-'));
    tmpDirs.push(dir);
    const plan = buildProvisionPlan({ vaultPath: path.join(dir, '@bound'), opts: { source: 'skeleton' }, cfg: {} });
    const ws = plan.warnings.filter((x) => x.code === 'reserved-name');
    assert.equal(ws.length, 1, JSON.stringify(ws));
    assert.match(ws[0].message, /folder name "@bound"/);
  });
});

describe('loosening the search scope is the panel\'s click, never the agent\'s', () => {
  // The hole (maintainer, 2026-11-22): a permission rule that lets the panel's
  // click through in auto mode lets the model's call through too. The router
  // refuses a looser mode without the panel's mark; the panel mod refuses the
  // mark to the model (tests/vault-panel.test.tsx).
  function setup(stored) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scope-loosen-'));
    tmpDirs.push(dir);
    const configPath = path.join(dir, 'config.json');
    const binding = { vault: 'p', also: [], ...(stored === undefined ? {} : { searchScope: stored }) };
    fs.writeFileSync(configPath, JSON.stringify({ workspaceBindings: { [canonicalWorkspaceKey(dir)]: binding } }), 'utf8');
    const reg = { configPath, vaults: [], workspaceBinding: normalizeBinding(binding) };
    return { dir, configPath, reg };
  }
  const bytes = (configPath) => fs.readFileSync(configPath, 'utf8');

  for (const [from, to] of [[undefined, 'auto'], ['never', 'ask'], ['never', 'auto']]) {
    test(`${from ?? 'ask (default)'} → ${to} without the mark: refused, coded, nothing written, session unchanged`, async () => {
      const { dir, configPath, reg } = setup(from);
      const before = bytes(configPath);
      const liveBefore = JSON.stringify(reg.workspaceBinding);
      const err = await setSearchScopeMode(reg, { mode: to }, { cwd: dir }).then(() => null, (e) => e);
      assert.ok(err, 'the loosening went through');
      assert.equal(err.code, 'ERR_SEARCH_SCOPE_LOOSEN_NEEDS_PANEL');
      assert.match(err.message, /vault panel/);
      assert.match(err.message, /NOTHING WAS RECORDED/);
      assert.deepEqual(classifyError(err), { errorCategory: 'permission', isRetryable: false });
      assert.equal(bytes(configPath), before);
      assert.equal(JSON.stringify(reg.workspaceBinding), liveBefore);
    });
  }

  test('only `fromVaultPanel: true` is the mark — a truthy look-alike is refused', async () => {
    for (const mark of ['true', 1, {}, false]) {
      const { dir, reg } = setup(undefined);
      await assert.rejects(() => setSearchScopeMode(reg, { mode: 'auto', fromVaultPanel: mark }, { cwd: dir }),
        (e) => e.code === 'ERR_SEARCH_SCOPE_LOOSEN_NEEDS_PANEL', `mark ${JSON.stringify(mark)}`);
    }
  });

  test('with the panel\'s mark, every loosening is recorded', async () => {
    for (const [from, to] of [[undefined, 'auto'], ['never', 'ask'], ['never', 'auto']]) {
      const { dir, reg } = setup(from);
      const out = await setSearchScopeMode(reg, { mode: to, fromVaultPanel: true }, { cwd: dir });
      assert.equal(out.modeInForceHere, to);
    }
  });

  test('tightening and an unchanged mode need no mark', async () => {
    for (const [from, to] of [['auto', 'ask'], ['auto', 'never'], [undefined, 'never'], ['auto', 'auto'], ['never', 'never']]) {
      const { dir, reg } = setup(from);
      const out = await setSearchScopeMode(reg, { mode: to }, { cwd: dir });
      assert.equal(out.modeInForceHere, to, `${from} → ${to}`);
    }
  });

  test('an unreadable stored value counts as "never": moving off it is a loosening', async () => {
    const { dir, reg } = setup('sometimes');
    await assert.rejects(() => setSearchScopeMode(reg, { mode: 'ask' }, { cwd: dir }),
      (e) => e.code === 'ERR_SEARCH_SCOPE_LOOSEN_NEEDS_PANEL');
  });

  test('E2E: the real router refuses an agent\'s loosening before writing, and says where to click', async () => {
    const { ports } = await fleet();
    const { dir, configPath } = writeConfig(ports);
    const rt = startRouter({ configPath, cwd: dir });
    try {
      await handshake(rt);
      // Taken after startup: the router's own migration bookkeeping writes then.
      const before = bytes(configPath);
      const res = await rt.call(2, 'tools/call', { name: 'set_search_scope_mode', arguments: { mode: 'auto' } });
      assert.equal(res.result?.isError, true, textOf(res));
      assert.match(textOf(res), /vault panel/);
      assert.match(textOf(res), /Category: permission/);
      assert.equal(bytes(configPath), before, 'nothing was written');
      const free = await rt.call(3, 'tools/call', { name: 'search', arguments: { vault: '*', query: 'needle' } });
      assert.equal(free.result?.isError, true, '"*" still needs the yes');
    } finally { rt.kill(); }
  });
});

describe('clearing the binding cannot lift a "never" search scope', () => {
  // Codex, review round 9: with no binding, vault: "*" is free, so a clear was
  // a second door out of "never". The maintainer, 2026-11-22: refuse the clear while
  // the scope is "never"; the user first chooses another scope in the panel.
  async function clearWith(stored) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scope-clear-'));
    tmpDirs.push(dir);
    const entry = { vault: 'p', also: [], confirmedVia: 'tool', ...(stored === undefined ? {} : { searchScope: stored }) };
    let text = JSON.stringify({ workspaceBindings: { [canonicalWorkspaceKey(dir)]: entry } });
    const before = text;
    const reg = { configPath: path.join(dir, 'config.json'), workspaceBinding: normalizeBinding(entry), vaults: [{ name: 'p' }] };
    const live = JSON.stringify(reg.workspaceBinding);
    const { confirmWorkspaceBinding } = await import('../src/tools/workspace-binding.mjs');
    const out = await confirmWorkspaceBinding(reg, { clear: true }, {
      cwd: dir, readFile: () => text, writeFile: (_p, c) => { text = c; },
    }).then((r) => ({ r }), (err) => ({ err }));
    return { ...out, unchanged: text === before, liveUnchanged: JSON.stringify(reg.workspaceBinding) === live, reg };
  }

  for (const stored of ['never', 'sometimes']) {
    test(`a stored "${stored}" (reads as never): the clear is refused, coded, nothing written, session still bound`, async () => {
      const { err, unchanged, liveUnchanged } = await clearWith(stored);
      assert.ok(err, 'the clear went through');
      assert.equal(err.code, 'ERR_CLEAR_WOULD_LIFT_NEVER_SCOPE');
      assert.match(err.message, /vault panel/);
      assert.match(err.message, /NOTHING WAS CHANGED/);
      assert.deepEqual(classifyError(err), { errorCategory: 'permission', isRetryable: false });
      assert.equal(unchanged, true);
      assert.equal(liveUnchanged, true);
    });
  }

  for (const stored of [undefined, 'auto']) {
    test(`a ${stored ?? 'default "ask"'} scope: the clear goes through as before`, async () => {
      const { r, err, reg } = await clearWith(stored);
      assert.equal(err, undefined, err?.message);
      assert.equal(r.cleared, true);
      assert.equal(reg.workspaceBinding, null);
    });
  }
});

describe('under "never", the binding does not gain a vault by an agent\'s call', () => {
  // Codex, review round 10: re-binding to another primary (or adding a
  // secondary) opened that vault to search — "never" protects the binding's
  // CURRENT membership, and the model could change it.
  async function bindWith(stored, args, { entry: entryOver } = {}) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scope-member-'));
    tmpDirs.push(dir);
    const entry = entryOver ?? { vault: 'a', also: ['s'], confirmedVia: 'tool', ...(stored === undefined ? {} : { searchScope: stored }) };
    const remote = ['a', 's', 'b'].map((name) => ({ name, baseUrl: `http://127.0.0.1:9/${name}`, apiKey: 'k' }));
    let text = JSON.stringify({ remoteVaults: remote, workspaceBindings: { [canonicalWorkspaceKey(dir)]: entry } });
    const before = text;
    const reg = {
      configPath: path.join(dir, 'config.json'),
      workspaceBinding: entryOver ? null : normalizeBinding(entry),
      vaults: ['a', 's', 'b'].map((name) => ({ name, type: 'remote' })),
    };
    const { confirmWorkspaceBinding } = await import('../src/tools/workspace-binding.mjs');
    const out = await confirmWorkspaceBinding(reg, { open: false, ...args }, {
      cwd: dir, readFile: () => text, writeFile: (_p, c) => { text = c; },
    }).then((r) => ({ r }), (err) => ({ err }));
    return { ...out, unchanged: text === before, onFile: JSON.parse(text).workspaceBindings[canonicalWorkspaceKey(dir)] };
  }

  for (const [label, args] of [
    ['another primary', { vault: 'b', also: [] }],
    ['a new secondary', { vault: 'a', also: ['s', 'b'] }],
  ]) {
    test(`"never" + ${label}, no mark: refused, coded, nothing written`, async () => {
      const { err, unchanged } = await bindWith('never', args);
      assert.ok(err, 'the binding grew');
      assert.equal(err.code, 'ERR_NEVER_SCOPE_MEMBERSHIP_NEEDS_PANEL');
      assert.match(err.message, /"b"/);
      assert.deepEqual(classifyError(err), { errorCategory: 'permission', isRetryable: false });
      assert.equal(unchanged, true);
    });
  }

  test('"never" + the panel\'s mark: the vault is added, the scope kept', async () => {
    const { r, err, onFile } = await bindWith('never', { vault: 'a', also: ['s', 'b'], fromVaultPanel: true });
    assert.equal(err, undefined, err?.message);
    assert.ok(r);
    assert.deepEqual(onFile.also, ['s', 'b']);
    assert.equal(onFile.searchScope, 'never');
  });

  test('"never": removing a vault, or re-passing the same ones, needs no mark', async () => {
    for (const args of [{ vault: 'a', also: [] }, { vault: 'a', also: ['s'] }]) {
      const { err, onFile } = await bindWith('never', args);
      assert.equal(err, undefined, err?.message);
      assert.equal(onFile.searchScope, 'never');
    }
  });

  test('an unreadable stored scope holds the membership as "never" does', async () => {
    const { err } = await bindWith('sometimes', { vault: 'b', also: [] });
    assert.equal(err?.code, 'ERR_NEVER_SCOPE_MEMBERSHIP_NEEDS_PANEL');
  });

  for (const stored of [undefined, 'auto']) {
    test(`a ${stored ?? 'default "ask"'} scope: another primary is bound as before`, async () => {
      const { err, onFile } = await bindWith(stored, { vault: 'b', also: [] });
      assert.equal(err, undefined, err?.message);
      assert.equal(onFile.vault, 'b');
    });
  }
});

describe('a damaged entry under "never": the clear says to repair first', () => {
  test('an entry naming a primary the router does not know: refused with the repair route, nothing written', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scope-damaged-'));
    tmpDirs.push(dir);
    const entry = { vault: 42, also: ['s'], searchScope: 'never' };
    let text = JSON.stringify({ workspaceBindings: { [canonicalWorkspaceKey(dir)]: entry } });
    const before = text;
    const reg = { configPath: path.join(dir, 'config.json'), workspaceBinding: null, vaults: [{ name: 's' }] };
    const { confirmWorkspaceBinding } = await import('../src/tools/workspace-binding.mjs');
    const err = await confirmWorkspaceBinding(reg, { clear: true }, {
      cwd: dir, readFile: () => text, writeFile: (_p, c) => { text = c; },
    }).then(() => null, (e) => e);
    assert.equal(err?.code, 'ERR_CLEAR_WOULD_LIFT_NEVER_SCOPE');
    assert.match(err.message, /cannot be read as a binding: repair it first/);
    assert.equal(text, before);
  });
});

describe('the "never" membership rule lives in withBinding, so every writer is held', () => {
  // Codex, review round 11: lock_vault --persist and provision_vault's setup
  // link reached withBinding by their own doors. The rule moved INTO
  // withBinding; only confirm_workspace_binding may waive it, on the panel's mark.
  const cwd = path.join(os.tmpdir(), 'scope-withbinding-ws');
  const cfgWith = (entry) => ({ workspaceBindings: { [canonicalWorkspaceKey(cwd)]: entry } });

  test('a write that adds a vault under "never" throws the coded refusal; the input config is untouched', () => {
    for (const stored of ['never', 'sometimes']) {
      const cfg = cfgWith({ vault: 'a', also: ['s'], searchScope: stored });
      const before = JSON.stringify(cfg);
      for (const next of [{ vault: 'b', also: ['a', 's'] }, { vault: 'a', also: ['s', 'b'] }]) {
        assert.throws(() => withBinding(cfg, cwd, next), (e) => e.code === 'ERR_NEVER_SCOPE_MEMBERSHIP_NEEDS_PANEL'
          && /"b"/.test(e.message) && classifyError(e).errorCategory === 'permission', `${stored} → ${JSON.stringify(next)}`);
      }
      assert.equal(JSON.stringify(cfg), before);
    }
  });

  test('removing, keeping, the waiver, and any other scope pass', () => {
    const never = cfgWith({ vault: 'a', also: ['s'], searchScope: 'never' });
    assert.ok(readBinding(withBinding(never, cwd, { vault: 'a', also: [] }), cwd));
    assert.ok(readBinding(withBinding(never, cwd, { vault: 'a', also: ['s'], locked: true }), cwd));
    assert.equal(readBinding(withBinding(never, cwd, { vault: 'b', also: [] }, { allowGrowUnderNever: true }), cwd).vault, 'b');
    for (const scope of [undefined, 'ask', 'auto']) {
      const cfg = cfgWith({ vault: 'a', also: [], ...(scope ? { searchScope: scope } : {}) });
      assert.equal(readBinding(withBinding(cfg, cwd, { vault: 'b', also: [] }), cwd).vault, 'b');
    }
    // No entry at all: nothing to hold.
    assert.equal(readBinding(withBinding({}, cwd, { vault: 'b', also: [] }), cwd).vault, 'b');
  });

  test('an entry too damaged to read: its own names may be re-bound, a new one may not', () => {
    const damaged = cfgWith({ vault: 42, also: ['s'], searchScope: 'never' });
    assert.ok(readBinding(withBinding(damaged, cwd, { vault: 's', also: [] }), cwd));
    assert.throws(() => withBinding(damaged, cwd, { vault: 'b', also: [] }), (e) => e.code === 'ERR_NEVER_SCOPE_MEMBERSHIP_NEEDS_PANEL');
  });

  test('the waiver is passed by the person\'s two panels alone: the vault panel\'s mark, and a link answered yes in the project panel', () => {
    const roots = ['src', 'scripts', 'bin', 'hooks'].map((d) => path.join(REPO, d));
    const hits = [];
    const walk = (dir) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, e.name);
        if (e.isDirectory()) { if (e.name !== 'node_modules') walk(full); continue; }
        if (!/\.(mjs|js|ts|tsx)$/.test(e.name)) continue;
        if (fs.readFileSync(full, 'utf8').includes('allowGrowUnderNever')) hits.push(path.relative(REPO, full).split(path.sep).join('/'));
      }
    };
    roots.filter((r) => fs.existsSync(r)).forEach(walk);
    assert.deepEqual(hits.sort(), ['src/helpers/binding-write.mjs', 'src/helpers/panel-actions.mjs', 'src/helpers/workspace-bindings.mjs', 'src/tools/workspace-binding.mjs']);
    const tool = fs.readFileSync(path.join(REPO, 'src/tools/workspace-binding.mjs'), 'utf8');
    assert.match(tool, /allowGrowUnderNever: args\[FROM_VAULT_PANEL_PROP\] === true/);
    // For the two changes whose question names the vault, never for another.
    const panel = fs.readFileSync(path.join(REPO, 'src/helpers/panel-actions.mjs'), 'utf8');
    assert.deepEqual(panel.match(/allowGrowUnderNever: .*/g), ["allowGrowUnderNever: change.action === 'add' || change.action === 'primary',"]);
    // The positive control: the scan does see a file that names it.
    assert.ok(fs.readFileSync(path.join(REPO, 'src/helpers/workspace-bindings.mjs'), 'utf8').includes('allowGrowUnderNever'));
  });
});

describe('round 12: lock_vault and provision_vault meet "never" before leaving anything behind', () => {
  test('E2E: lock_vault persist to an outside vault under "never" is refused as permission; no lock, no binding change, no .env', async () => {
    const { ports } = await fleet();
    const { dir, configPath } = writeConfig(ports);
    const cfg = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    cfg.workspaceBindings[canonicalWorkspaceKey(dir)].searchScope = 'never';
    fs.writeFileSync(configPath, JSON.stringify(cfg, null, 2), 'utf8');
    const rt = startRouter({ configPath, cwd: dir });
    try {
      await handshake(rt);
      const entryBefore = JSON.stringify(JSON.parse(fs.readFileSync(configPath, 'utf8')).workspaceBindings);
      const res = await rt.call(2, 'tools/call', { name: 'lock_vault', arguments: { vault: 'outside', persist: true } });
      assert.equal(res.result?.isError, true, textOf(res));
      assert.match(textOf(res), /search scope is "never"/);
      assert.match(textOf(res), /Category: permission/);
      assert.equal(JSON.stringify(JSON.parse(fs.readFileSync(configPath, 'utf8')).workspaceBindings), entryBefore);
      assert.equal(fs.existsSync(path.join(dir, '.env')), false, 'no hint was written');
      const listed = JSON.parse(textOf(await rt.call(3, 'tools/call', { name: 'list_vaults', arguments: {} })));
      assert.equal(listed.lockedTo ?? null, null, 'the in-memory lock was taken back');
    } finally { rt.kill(); }
  });

  test('provision_vault with bindToWorkspace under "never": refused before the real run, coded as permission', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scope-provision-'));
    tmpDirs.push(dir);
    const configPath = path.join(dir, 'config.json');
    const ws = path.join(dir, 'ws');
    fs.mkdirSync(ws);
    fs.writeFileSync(configPath, JSON.stringify({ workspaceBindings: { [canonicalWorkspaceKey(ws)]: { vault: 'a', also: [], searchScope: 'never' } } }), 'utf8');
    let ran = 0;
    const deps = {
      runDryRunPlan: async () => ({ path: path.join(dir, 'new'), warnings: [], steps: [], context: { knownRoots: [dir], realTarget: path.join(dir, 'new'), realRoots: [dir] } }),
      runProvision: async () => { ran += 1; return { code: 0, stdout: '', stderr: '', result: { ok: true } }; },
    };
    const err = await provisionVaultTool({ configPath }, { path: path.join(dir, 'new'), linkWorkspace: ws }, deps).then(() => null, (e) => e);
    assert.equal(err?.code, 'ERR_NEVER_SCOPE_MEMBERSHIP_NEEDS_PANEL');
    assert.match(err.message, /NOTHING WAS CREATED/);
    assert.equal(classifyError(err).errorCategory, 'permission');
    assert.equal(ran, 0, 'the real run never started');
    // An unreadable stored scope reads "never" here too.
    fs.writeFileSync(configPath, JSON.stringify({ workspaceBindings: { [canonicalWorkspaceKey(ws)]: { vault: 'a', also: [], searchScope: 'sometimes' } } }), 'utf8');
    const err2 = await provisionVaultTool({ configPath }, { path: path.join(dir, 'new'), linkWorkspace: ws }, deps).then(() => null, (e) => e);
    assert.equal(err2?.code, 'ERR_NEVER_SCOPE_MEMBERSHIP_NEEDS_PANEL', 'unreadable scope');
    assert.equal(ran, 0);
    // Another scope: the run goes ahead.
    fs.writeFileSync(configPath, JSON.stringify({ workspaceBindings: { [canonicalWorkspaceKey(ws)]: { vault: 'a', also: [] } } }), 'utf8');
    await provisionVaultTool({ configPath }, { path: path.join(dir, 'new'), linkWorkspace: ws }, deps).catch(() => undefined);
    assert.equal(ran, 1);
  });

  test('round 14: provision_vault under "never" refuses even a re-provision of the primary; a skeleton passes; an unreadable config is refused', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scope-provision2-'));
    tmpDirs.push(dir);
    const configPath = path.join(dir, 'config.json');
    const ws = path.join(dir, 'ws');
    fs.mkdirSync(ws);
    fs.writeFileSync(configPath, JSON.stringify({ workspaceBindings: { [canonicalWorkspaceKey(ws)]: { vault: 'a', also: [], searchScope: 'never' } } }), 'utf8');
    let ran = 0;
    const seen = [];
    const deps = {
      runDryRunPlan: async () => ({ name: 'a', path: path.join(dir, 'a'), warnings: [], steps: [], context: { knownRoots: [dir], realTarget: path.join(dir, 'a'), realRoots: [dir] } }),
      runProvision: async (inp) => { ran += 1; seen.push(inp?.linkWorkspace); return { code: 0, stdout: '', stderr: '', result: { ok: true } }; },
    };
    // The child binds its own slug (case, alias), not the plan's name: no
    // exception is guessed at — refused whole (Codex, round 14).
    const refused = await provisionVaultTool({ configPath }, { path: path.join(dir, 'a'), linkWorkspace: ws }, deps).then(() => null, (e) => e);
    assert.equal(refused?.code, 'ERR_NEVER_SCOPE_MEMBERSHIP_NEEDS_PANEL');
    assert.equal(ran, 0);
    // A skeleton is never bound: not asked.
    const skeleton = { ...deps, runDryRunPlan: async () => ({ ...(await deps.runDryRunPlan()), source: { kind: 'skeleton' } }) };
    await provisionVaultTool({ configPath }, { path: path.join(dir, 'a'), linkWorkspace: ws }, skeleton).catch(() => undefined);
    assert.equal(ran, 1, 'the skeleton run went ahead, though its workspace is under "never"');
    const skel = await provisionVaultTool({ configPath }, { path: path.join(dir, 'a'), bindToWorkspace: true }, skeleton).then((r) => r, (e) => ({ err: e }));
    assert.equal(skel?.err, undefined, String(skel?.err?.message));
    assert.ok(Array.isArray(skel?.steps), 'a report came back');
    assert.equal(ran, 2);
    ran = 1;
    assert.equal(JSON.stringify(skel).includes('bound the current workspace'), false, 'a skeleton is not reported as bound');
    // A malformed config whose fault sits next to a key: the refusal is a
    // fixed sentence — the parser's text, which quotes the key, never leaks.
    const malformed = '{"remoteVaults":[{"name":"a","apiKey":DUMMY-SECRET-123}]}';
    // Positive control: the parser's own message DOES quote the key here.
    assert.ok((() => { try { JSON.parse(malformed); } catch (e) { return e.message.includes('DUMMY'); } return false; })(), 'the fixture must make the parser quote the key');
    fs.writeFileSync(configPath, malformed, 'utf8');
    const leak = await provisionVaultTool({ configPath }, { path: path.join(dir, 'a'), linkWorkspace: ws }, deps).then(() => null, (e) => e);
    assert.match(leak?.message ?? '', /not valid JSON/);
    assert.equal((leak?.message ?? '').includes('DUMMY'), false, 'the key stayed out of the refusal');
    assert.equal(ran, 1);
    // A relative spelling of the workspace is judged as the child resolves it.
    const cwd0 = process.cwd();
    fs.writeFileSync(configPath, JSON.stringify({ workspaceBindings: { [canonicalWorkspaceKey(ws)]: { vault: 'a', also: [], searchScope: 'never' } } }), 'utf8');
    process.chdir(dir);
    try {
      const rel = await provisionVaultTool({ configPath }, { path: path.join(dir, 'a'), linkWorkspace: 'ws' }, deps).then(() => null, (e) => e);
      assert.equal(rel?.code, 'ERR_NEVER_SCOPE_MEMBERSHIP_NEEDS_PANEL', 'relative linkWorkspace');
      // The dry run, the seal and the child all see the path the preflight
      // judged, absolute (Codex, rounds 16-17).
      const planned = [];
      const skeletonSeen = { ...skeleton, runDryRunPlan: async (inp) => { planned.push(inp?.linkWorkspace); return skeleton.runDryRunPlan(); } };
      const out = await provisionVaultTool({ configPath }, { path: path.join(dir, 'a'), linkWorkspace: 'ws' }, skeletonSeen).then((r) => r, (e) => ({ err: e }));
      assert.equal(out?.err, undefined, String(out?.err?.message));
      assert.equal(seen.at(-1), path.resolve(dir, 'ws'));
      assert.deepEqual(planned, [path.resolve(dir, 'ws')], 'the dry run planned the same absolute workspace');
      const { planVaultTool } = await import('../src/tools/plan-vault.mjs');
      const previewed = [];
      await planVaultTool({ configPath }, { path: path.join(dir, 'a'), linkWorkspace: 'ws' }, { runDryRunPlan: async (inp) => { previewed.push(inp?.linkWorkspace); return skeleton.runDryRunPlan(); } }).catch(() => undefined);
      assert.deepEqual(previewed, [path.resolve(dir, 'ws')], 'plan_vault previews the same absolute workspace');
      ran -= 1;
    } finally { process.chdir(cwd0); }
    assert.equal(ran, 1);
    fs.writeFileSync(configPath, '{ not json', 'utf8');
    const err = await provisionVaultTool({ configPath }, { path: path.join(dir, 'a'), linkWorkspace: ws }, deps).then(() => null, (e) => e);
    assert.match(err?.message ?? '', /could not be read.*NOTHING WAS CREATED/s);
    assert.equal(ran, 1, 'no run on an unreadable config');
  });
});

describe('E2E: a search refusal keeps its code through the real router (phase-1 control review)', () => {
  test('a vault answer too deep to send: refused with its code, classified validation, and a shallow answer passes', async () => {
    // Codex, phase-1 control review: the coded refusal reached an MCP client
    // as `kind: unknown`. Since 2026-12-03 an answer nested past
    // MAX_RESULT_DEPTH (512) is refused whole; 600 levels here.
    const deep = `${'['.repeat(600)}1${']'.repeat(600)}`;
    const file = (name, extra = '') => `{"filename":"${name}","score":1,"matches":[{"match":{"start":0,"end":1},"context":"c"}]${extra}}`;
    let body = `[${file('t.md', `,"deep":${deep}`)},${file('after.md')}]`;
    const server = http.createServer((req, res) => {
      req.resume();
      req.on('end', () => {
        if (req.url.startsWith('/search')) { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(body); return; }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{}');
      });
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    servers.push(server);
    const { dir, configPath } = writeConfig({ primary: server.address().port }, { bound: false });
    const rt = startRouter({ configPath, cwd: dir });
    try {
      await handshake(rt);
      const refused = await rt.call(2, 'tools/call', { name: 'search', arguments: { vault: 'primary', query: 'q' } });
      assert.equal(refused.result?.isError, true, JSON.stringify(refused).slice(0, 500));
      const text = textOf(refused);
      assert.match(text, /^Code: ERR_SEARCH_UNMEASURABLE$/m);
      assert.match(text, /^Category: validation$/m, 'classified, not unknown (control review 2)');
      assert.match(text, /^Retryable: false$/m);
      assert.match(text, /nested more than 512 levels deep/);
      assert.equal(refused.result._meta.code, 'ERR_SEARCH_UNMEASURABLE');
      body = `[${file('t.md')},${file('after.md')}]`;
      const ok = await rt.call(3, 'tools/call', { name: 'search', arguments: { vault: 'primary', query: 'q' } });
      assert.notEqual(ok.result?.isError, true, textOf(ok).slice(0, 500));
      assert.deepEqual(JSON.parse(textOf(ok)).matches.map((f) => f.filename), ['t.md', 'after.md'], 'positive control');
      const bad = await rt.call(4, 'tools/call', { name: 'search', arguments: { vault: 'primary', query: 'q', fileOffset: -1 } });
      assert.match(textOf(bad), /^Code: ERR_SEARCH_BAD_ARGUMENT$/m, 'the other search refusals keep their code too');
      assert.equal(bad.result._meta.code, 'ERR_SEARCH_BAD_ARGUMENT');
    } finally { rt.kill(); }
  });
});
