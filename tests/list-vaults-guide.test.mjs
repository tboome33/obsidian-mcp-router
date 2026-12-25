// RTK borrowings, item 4.2. Claude Code cuts a tool description at 4,096
// characters when tool search is off and at 16,384 when it loads the tool on
// demand (measured 2026-12-24 on 2.1.357); `list_vaults` had 18,198, so its last
// rules never reached the model. Two texts replace the one, and each has its own
// guard: the DESCRIPTION a client receives must stay short AND still carry the
// rules; the GUIDE (`detail: "guide"`) must explain every field and value.
//
// The description is read from the real server's tools/list, not from the source.

import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { LIST_VAULTS_GUIDE } from '../src/helpers/list-vaults-guide.mjs';
import { listVaults, makeListVaultsHandler } from '../src/tools/list-vaults.mjs';
import { HINT_STATUS } from '../src/helpers/workspace-bindings.mjs';
import { REACHABILITY } from '../src/helpers/vault-reachability.mjs';
import { answerGuard } from './_slow-runner.mjs';

const BIN = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'obsidian-mcp-router.mjs');
const LIMIT = 4096;
const PROBE_KEY = ['lv', 'guide'].join('-');

let hits = 0;
let stub;
let dir;
before(async () => {
  stub = http.createServer((req, res) => {
    hits += 1;
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ status: 'OK', authenticated: true, service: 'Obsidian Local REST API', versions: { self: '4.0.0' } }));
  });
  await new Promise((resolve) => stub.listen(0, '127.0.0.1', resolve));
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lv-guide-'));
});
after(async () => {
  await new Promise((resolve) => { stub.closeAllConnections(); stub.close(resolve); });
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* best effort */ }
});

async function withRouter(extraEnv, fn) {
  const home = fs.mkdtempSync(path.join(dir, 'run-'));
  const configPath = path.join(home, 'config.json');
  fs.writeFileSync(configPath, JSON.stringify({
    portRegistry: {},
    vaultNames: {},
    remoteVaults: [{ name: 'probe', baseUrl: `http://127.0.0.1:${stub.address().port}`, apiKey: PROBE_KEY, timeoutMs: 5000 }],
  }));
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (/^OBSIDIAN_ROUTER_|^MD_ALLOWED|^VAULT_/i.test(k)) delete env[k];
  const child = spawn(process.execPath, [BIN, '--config', configPath], {
    cwd: home,
    env: {
      ...env, HOME: home, USERPROFILE: home, HOMEDRIVE: '', HOMEPATH: home,
      OBSIDIAN_ROUTER_CONFIG: configPath, OBSIDIAN_ROUTER_NO_WATCH: '1', ...extraEnv,
    },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let out = '';
  let err = '';
  let id = 0;
  const waiters = new Map();
  child.stdout.setEncoding('utf8');
  child.stderr.on('data', (c) => { err += c; });
  child.stdout.on('data', (chunk) => {
    out += chunk;
    let nl;
    while ((nl = out.indexOf('\n')) !== -1) {
      const line = out.slice(0, nl);
      out = out.slice(nl + 1);
      let msg; try { msg = JSON.parse(line); } catch { continue; }
      waiters.get(msg.id)?.(msg);
      waiters.delete(msg.id);
    }
  });
  const rpc = (method, params) => new Promise((resolve, reject) => {
    const my = ++id;
    const stop = answerGuard(child, (why) => reject(new Error(`${why} on ${method}\n${err}`)));
    waiters.set(my, (m) => { stop(); resolve(m); });
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: my, method, params })}\n`);
  });
  try {
    await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'lv-guide', version: '0' } });
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
    return await fn(rpc);
  } finally {
    child.kill();
  }
}

// One entry per rule a session must follow WITHOUT having asked for the guide.
const RULES = {
  'call it first': /Call this first/,
  'the guide is announced': /"guide" returns .*READ THE GUIDE before acting on a field or value not explained here/,
  'a lock leaves one vault answering': /If `lockedTo` is set, only that vault answers calls/,
  'no default is not a choice to make': /defaultVault: null = .*never pick one for the user/,
  'only "unreachable" earns an open': /"unreachable": .*the only case where opening Obsidian can help/,
  '"rejected" has two causes': /"rejected": .*holds the port, or the stored key is stale/,
  '"unverified" proves nothing': /"unverified": .*neither a confirmation nor "closed"/,
  '"confirmed" is not a proof': /"confirmed" is .*not a proof/,
  'shared vaults need a precondition': /writesRequireIfMatch: true = every write .*precondition/,
  'an undeclared vault is not unavailable': /awaitingDeclaration true .*never call it unavailable/,
  'the list is not an offer': /an inventory, not an offer/,
  'relay the proposal when there is one, never compose it': /`bindingProposal` with the exact call to relay, or says why there is none\. Never compose/,
  'a binding call replaces everything': /EVERY confirm_workspace_binding\({ vault, \.\.\. }\) REPLACES the primary and the whole `also`: a secondary not passed again in `also` is dropped/,
  'the three write tiers and the pause': /alsoLocked = read-only; in alsoWritable = read-write; in neither = read-only unless the user says yes .*alsoPaused = unreachable/,
  'changing the primary drops the binding\'s own lock': /Changing the primary also drops the binding's own lock unless you pass locked: true; check `lockedTo`/,
  'the global tiers count too': /global config can also lock one \(locked wins\) or make one read-write/,
  'a binding is rewritten under its digest': /start from the `also` of THIS field, pass its digest as ifBindingDigest and ifNoOtherSpellings: true/,
  'a hint is not a decision': /bindingHint: a proposal, never a decision/,
  'the silent hint statuses': /Status "none", "confirmed" or "refused": say nothing/,
  'the signalled hint statuses': /"unconfirmed", "unknown-vault" or "conflicts": tell the user .*NOT applied, .*wait for their choice/,
  'who proposed it': /"workspace-dotenv" = this project's \.env, "host" = the MCP host or shell/,
  'a locked proposal says so': /byLock true = .*locked: true .*restricts the session to that vault: say so/,
  'an old refusal is raised only for a signalled hint': /previouslyRefused matters only for a status you report: true/,
  'an imported binding is not consent': /bindingImported: .*NOBODY CONFIRMED IT\. Say so, name the vault, and say if it is locked\..*adopts it \(rule above\)\. Only while workspaceBinding has confirmedVia "migration" and inheritedFrom null, .*undoes it/,
  'a refused FullAuto is reported': /autoEnrichModeRefused: .*"FullAuto" and was refused\. Tell the user/,
  'a project file only proposes': /Never advise editing a project \.env .*only propose/,
};

for (const [label, env] of [
  ['an ordinary router', {}],
  ['a restricted deployment', { OBSIDIAN_ROUTER_READONLY: 'true', OBSIDIAN_ROUTER_ALLOWED_VAULTS: 'probe', OBSIDIAN_ROUTER_USER_ID: 'someone', MD_ALLOWED_PATHS: os.tmpdir() }],
]) {
  test(`over the real server, ${label}: short description with every rule, and a guide that contacts no vault`, async () => {
    await withRouter(env, async (rpc) => {
      const tool = (await rpc('tools/list', {})).result.tools.find((t) => t.name === 'list_vaults');
      assert.ok(tool.description.length < LIMIT, `the description has ${tool.description.length} characters; clients cut it at ${LIMIT}`);
      for (const [rule, re] of Object.entries(RULES)) assert.match(tool.description, re, `the description lost a rule: ${rule}`);
      // A ready-to-copy call without `also` would drop the secondaries (review of this change).
      assert.doesNotMatch(tool.description, /confirm_workspace_binding\(\{ vault(?!, \.\.\. \}\) REPLACES)|\{ vault(, locked: true)? \}/);
      assert.deepEqual(tool.inputSchema.properties.detail.enum, ['summary', 'full', 'guide']);

      hits = 0;
      const answer = (await rpc('tools/call', { name: 'list_vaults', arguments: { detail: 'guide' } })).result;
      assert.deepEqual(answer, { content: [{ type: 'text', text: LIST_VAULTS_GUIDE }] });
      assert.equal(hits, 0, 'the guide contacted a vault');
      // Control: the same server, asked for a view, does contact it.
      const summary = JSON.parse((await rpc('tools/call', { name: 'list_vaults' })).result.content[0].text);
      assert.equal(summary.detail, 'summary');
      assert.ok(hits > 0, 'control: the summary pings the vault');
    });
  });
}

describe('the guide', () => {
  test('is answered without reading the config or the registry', async () => {
    const untouchable = new Proxy({}, { get(_, key) { throw new Error(`the registry was read: ${String(key)}`); } });
    const handler = makeListVaultsHandler(() => { throw new Error('the config was read'); });
    assert.equal(await handler(untouchable, { detail: 'guide' }), LIST_VAULTS_GUIDE);
    assert.equal(await listVaults(untouchable, null, { detail: 'guide' }), LIST_VAULTS_GUIDE);
    await assert.rejects(() => handler(untouchable, { detail: 'full' }), /was read/);
  });

  test('explains every field of the full answer, and every value of the closed vocabularies', async () => {
    await withRouter({}, async (rpc) => {
      const full = JSON.parse((await rpc('tools/call', { name: 'list_vaults', arguments: { detail: 'full' } })).result.content[0].text);
      assert.equal(full.vaults.length, 1);
      // One procedure for a rewrite, and no ready-to-copy call that would drop the secondaries (review of PR 135).
      assert.doesNotMatch(LIST_VAULTS_GUIDE, /confirm_workspace_binding\(\{\s*vault|\{ vault(, locked: true)? \}/);
      assert.match(LIST_VAULTS_GUIDE, /REWRITING A BINDING\. .*REPLACES the primary and the whole `also`.*ifNoOtherSpellings: true.*only when the user decided it.*confirmedVia "migration" and inheritedFrom null/);
      assert.match(LIST_VAULTS_GUIDE, /`primaryMode` is the write tier of the primary: "writable" .*"soft" .*"locked"/);
      const entries = LIST_VAULTS_GUIDE.split('\n').filter((l) => l.startsWith('- '));
      // Its own entry, not a mention inside the explanation of another field.
      const outsideParentheses = (l) => { let depth = 0; return [...l].filter((c) => { if (c === '(') depth += 1; const keep = depth === 0; if (c === ')') depth -= 1; return keep; }).join(''); };
      const heads = entries.map(outsideParentheses);
      for (const key of Object.keys(full)) {
        assert.ok(heads.some((l) => new RegExp(`\\b${key}\\b`).test(l)), `the guide has no entry for ${key}`);
      }
      const aboutVaults = entries.filter((l) => /^- (and )?(on each )?vaults\[\]/.test(l));
      for (const key of Object.keys(full.vaults[0])) {
        assert.ok(aboutVaults.some((l) => new RegExp(`\\b${key}( \\(| / | — |;)`).test(l)), `the guide does not explain vaults[].${key}`);
      }
    });
    const identities = ['confirmed', 'rejected', 'unreachable', 'unverified'];
    for (const value of [...Object.values(HINT_STATUS), ...Object.values(REACHABILITY), ...identities]) {
      assert.ok(LIST_VAULTS_GUIDE.includes(`"${value}"`), `the guide does not explain "${value}"`);
    }
  });
});
