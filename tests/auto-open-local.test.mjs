import { fixtureHomeVars } from './_router-fixture-home.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import { LOCK_STALE_MS } from '../src/helpers/file-lock.mjs';
import { canonicalWorkspaceKey } from '../src/helpers/workspace-bindings.mjs';
import { preflightLocalTool } from '../src/index.mjs';
import { makeLocalPreflight, takeLocalOpenLease } from '../src/helpers/auto-open-local.mjs';
import { localOpenFile, localOpenAllowed, setLocalOpenAllowed } from '../src/helpers/local-open-setting.mjs';
import { isVaultKnownToObsidian } from '../src/helpers/obsidian-launcher.mjs';
import { Agent, MockAgent } from 'undici';
import { writeFileTool } from '../src/tools/write-file.mjs';
import { pingVault, REST_MARKER_UNAVAILABLE } from '../src/rest-client.mjs';

const id = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const matching = async () => ({ status: 'ok', identity: { vaultId: id } });
const down = { identity: 'unreachable', directRefusal: true }, up = { identity: 'confirmed' };
const marker = '/vault/.obsidian/obsidian-mcp-router/identity.json';
const markerBody = { schemaVersion: 1, vaultId: id };
const jsonHeaders = { headers: { 'content-type': 'application/json' } };
function fixture(opts = {}) {
  const events = [];
  let elapsed = 0;
  const vault = { name: 'work', type: 'local', path: '/fixture/Work', expectedVaultId: id, ...opts.vault };
  const registry = { resolveVault: () => vault, vaults: [vault] };
  const registryRef = { current: registry };
  const preflight = makeLocalPreflight({
    now: opts.now ?? (() => elapsed), sleep: async ms => { elapsed += ms; opts.onSleep?.(elapsed); },
    waitMs: opts.waitMs ?? 8, intervalMs: 2,
    takeLease: () => { events.push('lease'); if (opts.follower) return opts.observer ?? null; return Object.assign(() => events.push('release@' + elapsed), { isCurrent: opts.isCurrent ?? (() => true) }); },
    readEndpointId: opts.readEndpointId ?? (async () => id),
    readIdentity: opts.readIdentity ?? matching,
    known: () => opts.known ?? { state: 'known', id: 'precise-id' },
    launch: key => { events.push('open:' + key); opts.onLaunch?.(); return { launched: true }; },
    ping: async () => { events.push('ping'); return opts.ping?.(events) ??
      (events.includes('open:precise-id') ? up : down); },
  });
  const call = async () => {
    const verify = await preflightLocalTool(opts.tool ?? 'get_file', opts.args ?? { vault: 'work' }, {
      gated: opts.gated, reg: registry, registryRef, preflight, enabled: opts.enabled ?? (() => true),
      readConfig: opts.readConfig ?? (() => ({ vaultsById: { [id]: { path: vault.path } } })), signal: opts.signal,
    });
    if (opts.atBoundary) await opts.atBoundary(verify);
    events.push('handler');
  };
  return { events, call, registry, registryRef };
}

test('ON: one direct refusal, exact registry id, confirmed startup, one ordinary invocation', async () => {
  const f = fixture();
  await f.call();
  assert.deepEqual(f.events, ['lease', 'ping', 'open:precise-id', 'ping', 'release@0', 'handler']);
});

for (const [label, opts] of Object.entries({
  OFF: { enabled: () => false }, remote: { vault: { type: 'remote' } }, pathless: { vault: { path: '' } },
  gated: { gated: true }, inventory: { tool: 'list_vaults' }, binding: { tool: 'confirm_workspace_binding' },
  fleet: { tool: 'search', args: { vault: '*' } }, bound: { tool: 'search_smart', args: { vault: '@bound' } },
  view: { tool: 'get_view_link' }, audit: { tool: 'audit_vault_conventions' },
})) test(label + ': zero probe, lease and launch', async () => {
  const f = fixture(opts);
  await f.call(); assert.deepEqual(f.events, ['handler']);
});

test('missing, unreachable, paused, disabled, locked or changed registry stops before any probe', async () => {
  for (const reason of ['unknown', 'reach', 'paused', 'locked']) {
    const f = fixture(); f.registry.resolveVault = () => { throw Error(reason); };
    await assert.rejects(f.call(), new RegExp(reason)); assert.deepEqual(f.events, []);
  }
  for (const cfg of [{}, { portRegistry: { '/fixture/Work': 1 }, disabledVaults: ['work'] }]) {
    const f = fixture({ readConfig: () => cfg });
    await assert.rejects(f.call(), /no longer registered|disabled/); assert.deepEqual(f.events, []);
  }
  const f = fixture(); f.registryRef.current = {};
  await assert.rejects(f.call(), /permission changed/); assert.deepEqual(f.events, []);
});

test('absent/unknown registry id or nonmatching disk identity never dispatches', async () => {
  for (const [opts, expected] of [
    [{ known: { state: 'absent' } }, /once by hand/],
    [{ known: { state: 'unreadable' } }, /No matching vault ID/],
    [{ known: { state: 'known', id: '' } }, /No matching vault ID/],
    [{ readIdentity: async () => ({ status: 'unreadable' }) }, /On-disk vault identity/],
    [{ readIdentity: async () => ({ status: 'ok', identity: { vaultId: 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff' } }) }, /On-disk vault identity/],
  ]) {
    const f = fixture(opts); await assert.rejects(f.call(), expected);
    assert.deepEqual(f.events, ['lease', 'ping', 'release@0']);
  }
  let on = true; const f = fixture({ enabled: () => on, readIdentity: async () => { on = false; return matching(); } });
  await assert.rejects(f.call(), /permission changed/); assert.deepEqual(f.events, ['lease', 'ping', 'release@0']);
});

// Only fixture values and an event recorder; no real URI or vault.
const secondId = 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff';
const fixturePath = '/fixture/Work';
const registration = () => ({ vaultsById: { [id]: { path: fixturePath } } });
const bindingFor = b => ({ [canonicalWorkspaceKey(process.cwd())]: b });

test('current workspace policy and original session restrictions must both allow the selected call', async () => {
  for (const [tool, policy, expected] of [
    ['get_file', { vaultReach: 'declared' }, /no longer reachable/],
    ['get_file', { workspaceBindings: bindingFor({ vault: 'other', locked: true }) }, /locked/],
    ['get_file', { workspaceBindings: bindingFor({ vault: 'other', also: ['work'], alsoPaused: ['work'] }) }, /paused/],
    ['write_file', { workspaceBindings: bindingFor({ vault: 'other', also: ['work'] }), alsoLocked: ['work'] }, /locked|read.only/i],
    ['search', { workspaceBindings: bindingFor({ vault: 'other', searchScope: 'never' }) }, /search/i],
  ]) {
    let cfg = registration();
    const f = fixture({ tool, readConfig: () => cfg, readIdentity: async () => {
      cfg = { ...cfg, ...policy }; return matching();
    } });
    await assert.rejects(f.call(), expected);
    assert.deepEqual(f.events, ['lease', 'ping', 'release@0']);
  }
  const f = fixture({ tool: 'write_file', readConfig: registration });
  f.registry.workspaceBinding = { vault: 'other', also: ['work'], alsoLocked: ['work'] };
  await assert.rejects(f.call(), /locked|read.only/i); assert.deepEqual(f.events, []);
});

test('implicit selection must still be the fresh workspace default', async () => {
  const cfg = registration();
  const other = { type: 'local', name: 'other', path: '/fixture/Other' };
  cfg.portRegistry = {}; cfg.vaultsById[secondId] = { path: other.path };
  cfg.workspaceBindings = bindingFor({ vault: 'other' });
  const f = fixture({ args: {}, readConfig: () => cfg });
  f.registry.config = cfg; f.registry.vaults.push(other);
  await assert.rejects(f.call(), /Default vault selection changed/);
  assert.deepEqual(f.events, []);
});

test('implicit selection compares all ordered path/UUID associations before using the active catalogue', async () => {
  const other = '/fixture/Other';
  const cfg = key => ({ workspaceBindings: bindingFor({ vault: 'work' }),
    vaultsById: { [id]: { path: fixturePath }, [key]: { path: other } } });
  for (const [key, unchanged] of [[secondId.toUpperCase(), true], ['aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa', false]]) {
    const f = fixture({ args: {}, readConfig: () => cfg(key) });
    f.registry.config = cfg(secondId);
    if (unchanged) {
      await f.call(); assert.ok(f.events.includes('handler'));
    } else {
      await assert.rejects(f.call(), /Default vault selection changed/);
      assert.deepEqual(f.events, []);
    }
  }
});

test('launch requires one current UUID for the selected path, matching both other identity readings', async () => {
  for (const vaultsById of [
    { [secondId]: { path: fixturePath } },
    { unstamped: { path: fixturePath } },
    { [id]: { path: fixturePath }, [secondId]: { path: fixturePath + '/.' } },
  ]) {
    const f = fixture({ readConfig: () => ({ vaultsById }) });
    await assert.rejects(f.call(), /current registered vault UUID|target changed/);
    assert.ok(!f.events.includes('open:precise-id'));
  }
  const f = fixture({ readConfig: () => ({ vaultsById: { [id.toUpperCase()]: { path: fixturePath } } }) });
  await f.call(); assert.ok(f.events.includes('open:precise-id'));
});

// Benign synthetic observations only: the handler is an event counter; there
// is no vault transport, write tool, or operating-system launch in these cases.
for (const follower of [false, true]) {
  const role = follower ? 'follower' : 'leader';
  test(role + ': recheck the session UUID on each startup poll', async () => {
    let cfg = registration(), probes = 0;
    const f = fixture({ follower, readConfig: () => cfg, ping: () => {
      if (++probes === 2) cfg = { vaultsById: { [secondId]: { path: fixturePath } } };
      return down;
    } });
    await assert.rejects(f.call(), /current registered vault UUID/);
    assert.equal(probes, 2);
    assert.equal(f.events.includes('handler'), false);
  });

  test(role + ': compare disk, session and fresh registration after confirmation', async () => {
    for (const change of ['disk', 'missing', 'registration', 'none']) {
      let confirmed = false, verified = 0, cfg = registration(), probes = 0;
      const f = fixture({ follower, readConfig: () => cfg,
        ping: () => { if (++probes === 1) return down; confirmed = true; return up; },
        readIdentity: async () => {
          if (!confirmed) return matching();
          verified++;
          if (change === 'disk') return { status: 'ok', identity: { vaultId: secondId } };
          if (change === 'missing') return { status: 'absent' };
          if (change === 'registration') cfg = { vaultsById: { [secondId]: { path: fixturePath } } };
          return matching();
        },
      });
      if (change === 'none') await f.call();
      else await assert.rejects(f.call(), /On-disk vault identity|current registered vault UUID/);
      assert.equal(verified, change === 'none' ? 2 : 1, 'disk brackets successful endpoint check');
      assert.equal(f.events.includes('handler'), change === 'none');
      assert.equal(f.events.includes('open:precise-id'), !follower);
    }
  });
}

// Synthetic clock and UUID evidence; no real URI, endpoint or write operation.
for (const follower of [false, true]) {
  const role = follower ? 'follower' : 'leader';
  for (const phase of ['startup', 'before handler']) {
    for (const change of ['absent', 'different']) {
      test(role + ': fresh disk identity ' + change + ' at ' + phase, async () => {
        let disk = { status: 'ok', identity: { vaultId: id } }, requests = 0, upkeep = 0;
        const phaseRequest = phase === 'startup' ? 1 : 2;
        const f = fixture({ follower, ping: ev => !follower && !ev.includes('open:precise-id') ? down : up,
          readIdentity: async () => disk,
          readEndpointId: async () => {
            if (++requests === phaseRequest) {
              await Promise.resolve();
              disk = change === 'absent' ? { status: 'absent' } : { status: 'ok', identity: { vaultId: secondId } };
            }
            return REST_MARKER_UNAVAILABLE;
          },
          atBoundary: async verify => { await verify(); if (verify.maintenanceAllowed()) upkeep++; },
        });
        await assert.rejects(f.call(), /On-disk vault identity/);
        assert.equal(requests, phaseRequest);
        assert.equal(f.events.includes('handler'), false);
        assert.equal(upkeep, 0);
      });
    }
  }
  test(role + ': last disk read counts toward the startup deadline', async () => {
    let now = 0, markerRead = false;
    const f = fixture({ follower, now: () => now, waitMs: 12_000,
      ping: ev => !follower && !ev.includes('open:precise-id') ? down : up,
      readEndpointId: async () => { markerRead = true; return id; },
      readIdentity: async () => { if (markerRead) now = 12_000; return matching(); },
    });
    await assert.rejects(f.call(), /in time|within 12000/);
    assert.ok(!f.events.includes('handler'));
  });
  test(role + ': identity verification ending at 14 s misses the 12 s budget', async () => {
    let now = 0, probes = 0;
    const f = fixture({ follower, now: () => now, waitMs: 12_000,
      ping: () => ++probes === 1 && !follower ? down : up,
      readEndpointId: async (_vault, { deadlineAt }) => {
        assert.equal(deadlineAt, 12_000); await Promise.resolve(); now = 14_000; return id;
      },
    });
    await assert.rejects(f.call(), /in time|within 12000/);
    assert.ok(!f.events.includes('handler'));
  });
  test(role + ': startup binds a valid UUID from the responder to the local UUID', async () => {
    for (const observed of [null, secondId]) {
      const f = fixture({ follower, ping: ev => !follower && !ev.includes('open:precise-id') ? down : up,
        readEndpointId: async () => observed });
      await assert.rejects(f.call(), /REST vault UUID/);
      assert.ok(!f.events.includes('handler'));
    }
  });
}

test('joined read keeps both maintenance authorities live; ordinary call has no extra guard', async () => {
  const locked = { vault: 'work', primaryTier: { vault: 'work', mode: 'locked' } };
  let cfg = registration();
  const f = fixture({ tool: 'search_smart', readConfig: () => cfg, atBoundary: async verify => {
    assert.equal(verify.maintenanceAllowed(), true);
    for (const [cached, fresh] of [[false, true], [true, false], [true, true]]) {
      f.registry.workspaceBinding = cached ? locked : null;
      cfg = { ...registration(), workspaceBindings: fresh ? bindingFor(locked) : {} };
      assert.equal(verify.maintenanceAllowed(), false);
    }
  } });
  await f.call(); assert.ok(f.events.includes('handler'));
  await fixture({ ping: () => up, atBoundary: verify => assert.equal(verify, undefined) }).call();
});

test('an already-confirmed follower still verifies disk; a healthy ordinary call does not read it', async () => {
  for (const follower of [true, false]) {
    const f = fixture({ follower, ping: () => up, readIdentity: async () => ({ status: 'unreadable' }) });
    if (follower) await assert.rejects(f.call(), /On-disk vault identity/);
    else await f.call();
    assert.equal(f.events.includes('handler'), !follower);
    assert.equal(f.events.includes('open:precise-id'), false);
  }
  const f = fixture({ vault: { expectedVaultId: null }, ping: () => up,
    readConfig: () => ({ portRegistry: { [fixturePath]: 27124 } }) });
  await f.call(); assert.ok(f.events.includes('handler'), 'legacy healthy dispatch stays available');
});

// Synthetic observations; the handler is only a counter. No write operation,
// vault transport or OS handoff is used to exercise these denial branches.
for (const [label, initial] of Object.entries({
  reset: { identity: 'unreachable', error: 'ECONNRESET' },
  timeout: { identity: 'unreachable', error: 'timeout' },
  unverified: { identity: 'unverified' },
})) test('joined follower waits after ' + label + ' and needs its own fresh identity', async () => {
  for (const change of ['already-different', 'changed-before-handler', 'unchanged']) {
    let elapsed = 0, reads = 0;
    const times = [];
    const f = fixture({ follower: true, observer: { startedAt: 0, state: () => elapsed < 4 ? 'pending' : 'finished' },
      onSleep: t => { elapsed = t; }, ping: () => { times.push(elapsed); return times.length === 1 ? initial : up; },
      readIdentity: async () => ({ status: 'ok', identity: { vaultId: (++reads === 3 && change === 'changed-before-handler') ||
        change === 'already-different' ? secondId : id } }),
      atBoundary: async verify => { assert.equal(typeof verify, 'function'); await verify(); },
    });
    if (change === 'unchanged') await f.call();
    else await assert.rejects(f.call(), /On-disk vault identity/);
    assert.deepEqual(times, [0, 4], 'no new probe until the observed flight finished');
    assert.equal(reads, change === 'already-different' ? 1 : change === 'changed-before-handler' ? 3 : 4);
    assert.equal(f.events.includes('handler'), change === 'unchanged');
    assert.ok(!f.events.includes('open:precise-id'));
  }
});

test('joined follower cannot extend a flight or dispatch on an uncertain or negative verdict', async () => {
  for (const verdict of ['pending', 'failed', 'finished']) {
    let elapsed = 0;
    const f = fixture({ follower: true,
      // Already 4 ms into the 8 ms window.
      observer: { startedAt: -4, state: () => elapsed ? verdict : 'pending' },
      onSleep: t => { elapsed = t; }, ping: () => ({ identity: 'unverified' }),
      readIdentity: () => assert.fail('no disk confirmation before REST confirmation'),
    });
    await assert.rejects(f.call(), /in time|failed or changed/);
    assert.equal(elapsed, verdict === 'failed' ? 2 : 4);
    assert.ok(!f.events.includes('handler'));
    assert.ok(!f.events.includes('open:precise-id'));
  }
});

test('concurrent calls to a healthy unstamped vault both dispatch, without startup coordination', async () => {
  for (const expectedVaultId of [null, undefined, 'legacy']) {
    const f = fixture({ vault: { expectedVaultId },
      readConfig: () => ({ portRegistry: { [fixturePath]: 27124 } }),
      ping: () => assert.fail('legacy must not probe'), readIdentity: () => assert.fail('legacy must not read identity'),
    });
    await Promise.all([f.call(), f.call()]);
    assert.deepEqual(f.events, ['handler', 'handler'], 'neither invocation acquired a lease or launched');
  }
});

test('an expired or unverifiable lease cannot dispatch on its earlier refusal', async () => {
  const f = fixture({ isCurrent: () => false });
  await assert.rejects(f.call(), /lease expired or changed/);
  assert.deepEqual(f.events, ['lease', 'ping', 'release@0']);
});

test('startup checks the whole wait budget plus its safety margin on the final lease check', async () => {
  const required = [];
  const f = fixture({ isCurrent: ms => { required.push(ms); return ms <= 8; } });
  await assert.rejects(f.call(), /too little time left/);
  assert.deepEqual(required, [1008]); // fixture window 8 ms; 1 s allowance
  assert.deepEqual(f.events, ['lease', 'ping', 'release@0']);
});

test('local-open lease checks the remaining lifetime, and a released handle stays inactive', t => {
  const home = temp(t), v = { path: home };
  const lease = takeLocalOpenLease(v, home);
  assert.ok(lease); t.after(lease);
  const dir = path.join(home, '.claude', 'obsidian-mcp-router', 'local-open-locks');
  const [name] = fs.readdirSync(dir);
  const mtime = fs.statSync(path.join(dir, name)).mtimeMs;
  let clock = mtime + LOCK_STALE_MS - 25;
  t.mock.method(Date, 'now', () => clock);
  assert.equal(lease.isCurrent(25), true); assert.equal(lease.isCurrent(26), false);
  clock += 26; assert.equal(lease.isCurrent(), false);
  lease(); assert.equal(lease.isCurrent(), false);
  clock = mtime;
  const next = takeLocalOpenLease(v, home);
  assert.ok(next); t.after(next);
  lease(); assert.equal(next.isCurrent(), true);
});

test('local-open observer fails closed on a foreign or changed owner stamp', t => {
  const home = temp(t), v = { path: home };
  const realRead = fs.readFileSync;
  // Read-only observation seam; do not modify any lock or exercise stale recovery.
  let observed;
  const reads = t.mock.method(fs, 'readFileSync', (file, ...args) =>
    observed && path.basename(file) === 'owner' ? observed : realRead(file, ...args));
  try {
    observed = '0:0000000000000000';
    const foreign = takeLocalOpenLease(v, home);
    try { assert.equal(foreign.isCurrent(1), false); }
    finally { observed = null; foreign(); }
    const mine = takeLocalOpenLease(v, home);
    try {
      assert.equal(mine.isCurrent(1), true);
      observed = `${process.pid}:not-the-original-stamp`;
      assert.equal(mine.isCurrent(1), false);
    } finally { observed = null; mine(); }
  } finally { reads.mock.restore(); }
});

test('caller cancellation after URI: stop contact, retain lease for entire bounded window', async () => {
  const c = new AbortController();
  const f = fixture({ signal: c.signal, onLaunch: () => c.abort(new Error('caller left')) });
  await assert.rejects(f.call(), /caller left/);
  assert.deepEqual(f.events, ['lease', 'ping', 'open:precise-id', 'release@8']);
});

test('startup that stays refused times out before a handler can execute', async () => {
  const f = fixture({ ping: () => down });
  await assert.rejects(f.call(), /did not come up within 8 ms/);
  assert.equal(f.events.at(-1), 'release@8'); assert.ok(!f.events.includes('handler'));
});

test('a throwing default home is unsupported before any preference I/O', t => {
  const lookup = t.mock.method(os, 'homedir', () => { throw new Error('uv_os_homedir returned ENOENT'); });
  const calls = [];
  for (const op of ['readFileSync', 'statSync', 'writeFileSync', 'chmodSync', 'renameSync', 'unlinkSync']) {
    t.mock.method(fs, op, () => { calls.push(op); throw new Error('unexpected preference I/O'); });
  }
  assert.equal(localOpenAllowed(), false);
  for (const on of [true, false]) {
    assert.throws(() => setLocalOpenAllowed(on), { message: 'Unsupported home directory for the local-open preference' });
  }
  assert.equal(lookup.mock.callCount(), 3);
  assert.deepEqual(calls, []);
});

test('unsupported homes fail closed before any preference I/O', t => {
  const calls = [];
  for (const op of ['readFileSync', 'statSync', 'writeFileSync', 'renameSync']) {
    t.mock.method(fs, op, () => { calls.push(op); throw new Error('unexpected preference I/O'); });
  }
  for (const home of ['', '.', 'relative', 'C:relative', 'x\0y', process.platform === 'win32' ? 'C:/a/../b' : '/a/../b']) {
    assert.equal(localOpenAllowed(home), false);
    assert.throws(() => setLocalOpenAllowed(true, home), /Unsupported home/);
    assert.throws(() => setLocalOpenAllowed(false, home), /Unsupported home/);
  }
  assert.deepEqual(calls, []);
});

test('operator CLI refuses unsupported home and leaves temporary working directory empty', t => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'open-local-invalid-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const cli = path.resolve('scripts/local-open-setting.mjs');
  for (const home of ['.', 'relative', 'C:relative']) {
    const env = { ...process.env, ...fixtureHomeVars(cwd, home) };
    // These can otherwise leak unnoticed: the CLI normally uses the invalid primary home.
    assert.equal(env.HOMEDRIVE + env.HOMEPATH, cwd, 'fallback must name this CLI fixture');
    const run = choice => spawnSync(process.execPath, [cli, choice], { cwd, env, encoding: 'utf8' });
    const status = run('status');
    assert.equal(status.status, 0); assert.equal(status.stdout.trim(), 'off');
    for (const choice of ['on', 'off']) {
      const result = run(choice);
      assert.notEqual(result.status, 0); assert.match(result.stderr, /Unsupported home/);
    }
    assert.deepEqual(fs.readdirSync(cwd), []);
  }
});

test('operator CLI sets and revokes user-owned permission; malformed data fails closed', t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'open-local-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const cli = choice => spawnSync(process.execPath, ['scripts/local-open-setting.mjs', choice], {
    env: { ...process.env, ...fixtureHomeVars(home) }, encoding: 'utf8',
  });
  assert.equal(localOpenAllowed(home), false);
  for (const [choice, expected] of [['on', true], ['status', true], ['off', false]]) {
    const r = cli(choice);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout.trim(), expected ? 'on' : 'off');
    assert.equal(localOpenAllowed(home), expected);
  }
  fs.writeFileSync(localOpenFile(home), 'true-ish');
  assert.equal(localOpenAllowed(home), false);
  const file = path.join(home, 'registry.json');
  fs.writeFileSync(file, JSON.stringify({ vaults: { a: { path: path.join(home, 'one', 'Notes') }, b: { path: path.join(home, 'two', 'Notes') } } }));
  assert.equal(isVaultKnownToObsidian(path.join(home, 'two', 'Notes'), { registryPath: file, includeId: true }).id, 'b');
});

function httpFixture(t, { canLaunch = true, checkBoundary = false } = {}) {
  const mock = new MockAgent();
  mock.disableNetConnect();
  const vault = { type: 'local', expectedVaultId: id, name: 'work', path: '/fixture/Work', baseUrl: 'http://127.0.0.1:27124', apiKey: 'fixture', timeoutMs: 2000 };
  const registry = { resolveVault: () => vault, vaults: [vault] };
  const pool = mock.get(vault.baseUrl), sent = [];
  let launches = 0;
  t.mock.method(Agent.prototype, 'dispatch', (options, handler) => {
    sent.push(options.method + ' ' + options.path);
    return pool.dispatch(options, handler);
  });
  t.after(() => mock.close());
  let clock = Date.now();
  const wake = makeLocalPreflight({
    ...(checkBoundary ? { now: () => clock, sleep: async ms => { clock += ms; } } : {}),
    readIdentity: matching, ping: pingVault, known: () => ({ state: 'known', id: 'registered-id' }),
    launch: () => { launches++; return { launched: canLaunch, reason: 'desktop unavailable' }; },
    takeLease: () => Object.assign(() => {}, { isCurrent: () => true }),
  });
  const api = (method, path) => pool.intercept({ method, path });
  const refuse = () => Object.assign(new Error('connection refused'), { code: 'ECONNREFUSED' });
  const confirm = () => api('GET', '/').reply(200, { authenticated: true }, { headers: { 'content-type': 'application/json' } });
  const run = async (tool, args, handler) => {
    args = { vault: 'work', ...args };
    const verify = await preflightLocalTool(tool, args, {
    reg: registry, registryRef: { current: registry }, gated: false,
      preflight: wake, enabled: () => true, readConfig: () => ({ vaultsById: { [id]: { path: vault.path } } }),
    });
    if (checkBoundary) await verify?.();
    return handler(registry, args);
  };
  return { api, sent, refuse, confirm, vault, run, launches: () => launches };
}


for (const code of ['ECONNRESET', 'ETIMEDOUT', 'UND_ERR_SOCKET']) test(code + ': proceed normally, no launch', async t => {
  const f = httpFixture(t);
  f.api('GET', '/').replyWithError(Object.assign(Error('fetch failed'), { code }));
  assert.equal(await f.run('get_file', {}, () => 'ordinary result'), 'ordinary result');
  assert.equal(f.launches(), 0); assert.deepEqual(f.sent, ['GET /']);
});
for (const status of [401, 403]) test('answered probe HTTP ' + status + ': no launch', async t => {
  const f = httpFixture(t); f.api('GET', '/').reply(status);
  assert.equal(await f.run('get_file', {}, () => 'normal'), 'normal');
  assert.equal(f.launches(), 0); assert.deepEqual(f.sent, ['GET /']);
});

test('exact marker GET distinguishes a directly unavailable marker from unusable evidence', async t => {
  const { readRestVaultId } = await import('../src/rest-client.mjs');
  const f = httpFixture(t);
  for (const [status, body, headers, expected] of [
    [200, markerBody, jsonHeaders, id], [403, {}, jsonHeaders, null],
    [404, {}, jsonHeaders, REST_MARKER_UNAVAILABLE], [200, { vaultId: id }, jsonHeaders, null],
    [206, markerBody, jsonHeaders, null], [200, markerBody, { headers: { 'content-range':'bytes 0-5/80' } }, null],
    [302, '', { headers: { location: '/elsewhere' } }, null],
  ]) {
    f.api('GET', marker).reply(status, body, headers);
    assert.equal(await readRestVaultId(f.vault), expected);
  }
  assert.deepEqual(f.sent, Array(7).fill('GET ' + marker));
});

// Exercise the real marker GET and the joined verifier at both boundaries. Only
// harmless stand-in reads, mock transport and a recorded no-op launcher.
const protectedMarker = { errorCode: 40321, message: 'Configuration directory access is disabled.' };
for (const [label, status, body, allowed, headers = jsonHeaders] of [
  ['equal', 200, markerBody, true],
  ['different', 200, { ...markerBody, vaultId: secondId }, false],
  ['protected config directory', 403, protectedMarker, true],
  ['absent', 404, '', true],
  ['direct absent with HTML diagnostic', 404, '<p>Not found</p>', true, { headers: { 'content-type': 'text/html' } }],
  ['generic forbidden', 403, { ...protectedMarker, errorCode: 40300 }, false],
  ['unauthenticated', 401, protectedMarker, false],
  ['untyped refusal', 403, { ...protectedMarker, errorCode: '40321' }, false],
  ['invalid error JSON', 403, '{', false],
  ['non-JSON refusal', 403, protectedMarker, false, { headers: { 'content-type': 'text/plain' } }],
  ['partial refusal', 403, protectedMarker, false, { headers: { ...jsonHeaders.headers, 'content-range':'bytes 0-5/80' } }],
  ['partial absence', 404, '', false, { headers: { 'content-range':'bytes 0-5/80' } }],
  ['invalid identity JSON', 200, '{', false],
  ['invalid UUID', 200, { ...markerBody, vaultId: 'not-a-uuid' }, false],
  ['redirect', 302, '', false, { headers: { location: '/elsewhere' } }],
  ['reset', null, 'ECONNRESET', false], ['timeout', null, 'ETIMEDOUT', false],
]) for (const phase of ['startup', 'before handler']) test('marker: ' + label + ' at ' + phase, async t => {
  const f = httpFixture(t, { checkBoundary: true });
  f.api('GET', '/').replyWithError(f.refuse()); f.confirm();
  const equal = () => f.api('GET', marker).reply(200, markerBody, jsonHeaders);
  if (phase === 'before handler') equal();
  const slot = f.api('GET', marker);
  if (status === null) slot.replyWithError(Object.assign(Error('fixture transport'), { code: body }));
  else slot.reply(status, body, headers);
  if (allowed && phase === 'startup') equal();
  let calls = 0;
  const call = f.run('get_file', {}, () => ++calls);
  if (allowed) assert.equal(await call, 1); else await assert.rejects(call, /REST vault UUID/);
  assert.equal(calls, Number(allowed));
  assert.deepEqual(f.sent, ['GET /', 'GET /', ...Array(phase === 'before handler' || allowed ? 2 : 1).fill('GET ' + marker)]);
});

test('unavailable marker cannot replace disk, session or live registration evidence', async () => {
  for (const change of ['disk', 'registration']) {
    let calls = 0, cfg = registration();
    const f = fixture({ follower: true, ping: () => up, readConfig: () => cfg,
      readIdentity: async () => ({ status: 'ok', identity: { vaultId: change === 'disk' ? secondId : id } }),
      readEndpointId: async () => {
        calls++;
        if (change === 'registration') cfg = { vaultsById: { [secondId]: { path: fixturePath } } };
        return REST_MARKER_UNAVAILABLE;
      } });
    await assert.rejects(f.call(), /On-disk vault identity|current registered vault UUID/);
    assert.equal(calls, change === 'disk' ? 0 : 1);
    assert.ok(!f.events.includes('handler'));
  }
});

for (const existing of [false, true]) test('write runs fresh ifNew preconditions after confirmation: existing=' + existing, async t => {
  const f = httpFixture(t);
  f.api('GET', '/').replyWithError(f.refuse()); f.confirm();
  f.api('GET', marker).reply(200, markerBody, jsonHeaders);
  f.api('GET', '/vault/new.md').reply(existing ? 200 : 404, 'fixture');
  if (!existing) f.api('PUT', '/vault/new.md').reply(204);
  const call = f.run('write_file', { path: 'new.md', content: 'draft', ifNew: true }, writeFileTool);
  if (existing) await assert.rejects(call, /already exists/); else await call;
  assert.equal(f.launches(), 1);
  assert.deepEqual(f.sent, ['GET /', 'GET /', 'GET ' + marker, 'GET /vault/new.md', ...(existing ? [] : ['PUT /vault/new.md'])]);
});

test('vault dies during a write after healthy preflight: no relaunch or replay', async t => {
  const f = httpFixture(t); f.confirm();
  f.api('GET', '/vault/new.md').reply(404); f.api('PUT', '/vault/new.md').replyWithError(f.refuse());
  await assert.rejects(f.run('write_file', { path: 'new.md', content: 'draft', ifNew: true }, writeFileTool));
  assert.deepEqual(f.sent, ['GET /', 'GET /vault/new.md', 'PUT /vault/new.md']); assert.equal(f.launches(), 0);
});

/** `before` runs first: a router still running writes in the folder, and a removal that fails skips the cleanups after it. */
function temp(t, before = async () => {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'open-local-coordination-'));
  t.after(async () => { await before(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });
  return dir;
}

test('concurrent callers in one process: one dispatch and both confirm', async t => {
  const home = temp(t), v = { name: 'fixture', path: home, expectedVaultId: id };
  let launches = 0, notify, allow;
  const dispatched = new Promise(r => { notify = r; }), barrier = new Promise(r => { allow = r; });
  const make = () => {
    let calls = 0;
    return makeLocalPreflight({ takeLease: v => takeLocalOpenLease(v, home), readIdentity: matching, readEndpointId: async () => id,
      known: () => ({ state: 'known', id: 'fixture' }), launch: () => { launches++; notify(); return { launched: true }; },
      ping: async () => { if (++calls === 1) return down; await barrier; return up; },
    });
  };
  const first = make()(v, () => {}); await dispatched;
  // The follower is excluded before consulting the filesystem lock.
  const mkdir = t.mock.method(fs, 'mkdirSync');
  let second;
  try {
    second = make()(v, () => {});
    assert.equal(mkdir.mock.callCount(), 0);
  } finally { mkdir.mock.restore(); allow(); }
  await Promise.all([first, second]); assert.equal(launches, 1);
});

test('same-process observer cannot borrow an in-flight verdict', async t => {
  const home = temp(t), v = { name: 'fixture', path: home, expectedVaultId: id };
  const make = extra => makeLocalPreflight({ takeLease: v => takeLocalOpenLease(v, home), readIdentity: matching, readEndpointId: async () => id,
    known: () => ({ state: 'known', id: 'fixture' }), launch: () => ({ launched: true }), intervalMs: 1, ...extra });
  let admit, started, seen, n = 0, m = 0, diskReads = 0;
  const barrier = new Promise(r => { admit = r; }), ready = new Promise(r => { started = r; });
  const firstObservation = new Promise(r => { seen = r; });
  const owner = make({ ping: async () => { if (!n++) return down; started(); await barrier; return up; } })(v, () => {});
  await ready;
  const observer = make({ ping: async () => { if (!m++) { seen(); return { identity: 'unverified' }; } return up; },
    readIdentity: async () => { diskReads++; return matching(); } })(v, () => {});
  try { await firstObservation; await sleep(12); assert.equal(m, 1); assert.equal(diskReads, 0); }
  finally { admit(); }
  const [, verify] = await Promise.all([owner, observer]);
  assert.equal(diskReads, 2); await verify(); assert.equal(diskReads, 4);
});

for (const uncertain of [false, true]) test('two processes, one dispatch, inconclusive follower=' + uncertain, { timeout: 15000 }, async t => {
  const home = temp(t), vault = path.join(home, 'vault');
  fs.mkdirSync(vault);
  // A mocked broker: the first process observes "closed" until both processes
  // have probed, then both see "confirmed". Neither can dispatch a real URI.
  const source = `
    import fs from 'node:fs';
    import path from 'node:path';
    import { makeLocalPreflight } from './src/helpers/auto-open-local.mjs';
    const [home, key, caller, uncertain] = process.argv.slice(1);
    const file = n => path.join(home, n);
    let probes = 0;
    const wake = makeLocalPreflight({
      readEndpointId: async () => key,
      readIdentity: async () => ({ status:'ok', identity:{ vaultId: key } }),
      launch: () => { fs.appendFileSync(file('dispatches'), caller + '\\n'); return { launched: true }; },
      known: () => ({ state:'known', id:'local' }), waitMs:10000, intervalMs:15,
      ping: async () => {
        if (++probes === 1) {
          if (caller === 'b' && uncertain === 'true') {
            fs.writeFileSync(file('second-probed'), 'yes'); return { identity:'unverified' };
          }
          return { identity:'unreachable', directRefusal:true };
        }
        if (caller === 'b') fs.writeFileSync(file('second-probed'), 'yes');
        return fs.existsSync(file('second-probed')) ? { identity:'confirmed' } : { identity:'unreachable', directRefusal:true };
      },
    });
    await wake({ path: file('vault') + (caller === 'b' ? path.sep + '.' : ''), name:'fixture', expectedVaultId:key }, () => {});
  `;
  const run = caller => {
    const tmp = path.join(home, caller); fs.mkdirSync(tmp);
    const child = spawn(process.execPath, ['--input-type=module', '-e', source, home, id, caller, String(uncertain)], {
      env: { ...process.env, ...fixtureHomeVars(home), TEMP: tmp, TMP: tmp, TMPDIR: tmp },
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    let err = ''; child.stderr.on('data', chunk => { err += chunk; }); t.after(() => child.kill());
    return once(child, 'close').then(([code]) => assert.equal(code, 0, err));
  };
  const a = run('a'); a.catch(() => {}); // observed below, including early fixture failures
  const end = Date.now() + 8000;
  while (!fs.existsSync(path.join(home, 'dispatches')) && Date.now() < end) await sleep(10);
  assert.ok(fs.existsSync(path.join(home, 'dispatches')), 'owner dispatched before follower starts');
  await Promise.all([a, run('b')]);
  assert.equal(fs.readFileSync(path.join(home, 'dispatches'), 'utf8'), 'a\n');
});

for (const mode of ['matched', 'changed', 'repair-allowed', 'repair-denied', 'repair-ordinary'])
test('real MCP tools/call with no network: ' + mode, async t => {
  const maintenance = mode.startsWith('repair-');
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { StdioClientTransport } = await import('@modelcontextprotocol/sdk/client/stdio.js');
  const client = new Client({ name: 'fixture', version: '1' });
  const home = temp(t, () => client.close()), vault = path.join(home, 'notes'), plugin = path.join(vault, '.obsidian', 'plugins', 'obsidian-local-rest-api');
  const config = path.join(home, 'config.json'), log = path.join(home, 'events');
  fs.mkdirSync(plugin, { recursive: true });
  fs.writeFileSync(path.join(plugin, 'data.json'), JSON.stringify({ apiKey: 'fixture', port: 27124, insecurePort: 27123, enableInsecureServer: true }));
  fs.writeFileSync(config, JSON.stringify({ vaultsById: { [id]: { path: vault, ports: { https: 27124, http: 27123 } } }, vaultNames: { [vault]: 'notes' } }));
  fs.writeFileSync(localOpenFile(home), 'yes\n');
  // Real SDK, registry, CallTool handler, warm-up, REST and result formatting;
  // no OS opener and no network. Only a fixture and intercepted requests.
  const source = `
    import fs from 'node:fs';
    import { Agent, MockAgent } from 'undici';
    import { startServer } from './src/index.mjs';
    import { makeLocalPreflight } from './src/helpers/auto-open-local.mjs';
    import { pingVault } from './src/rest-client.mjs';
    const [configPath, log, id, mode] = process.argv.slice(1);
    const record = x => fs.appendFileSync(log, x + '\\n');
    const mock = new MockAgent(); mock.disableNetConnect();
    const pool = mock.get('https://127.0.0.1:27124');
    let warmed = false;
    Agent.prototype.dispatch = (opts, handler) => { if (opts.path === '/ping') warmed = true; record(opts.method + ' ' + opts.path); return pool.dispatch(opts, handler); };
    if (mode !== 'repair-ordinary') pool.intercept({path:'/'}).replyWithError(Object.assign(Error('connect refused'), {code:'ECONNREFUSED'}));
    pool.intercept({path:'/'}).reply(200, {authenticated:true}, {headers:{'content-type':'application/json'}}).persist();
    pool.intercept({path:${JSON.stringify(marker)}}).reply(200, ${JSON.stringify(markerBody)}, ${JSON.stringify(jsonHeaders)}).persist();
    pool.intercept({path:'/ping'}).reply(200, {pong:true}, {headers:{'content-type':'application/json'}});
    pool.intercept({path:'/vault/hello.md'}).reply(200, 'hello');
    const preflight = makeLocalPreflight({ ping: pingVault,
      readIdentity: async () => ({status:'ok', identity:{vaultId: warmed && mode === 'changed' ? null : id}}), known: () => ({state:'known', id:'local-fixture'}),
      launch: key => { record('open ' + key); return {launched:true}; },
    });
    await startServer({configPath, watch:false, preflight});
  `;
  const transport = new StdioClientTransport({ command: process.execPath, args: ['--input-type=module', '-e', source, config, log, id, mode],
    env: { ...fixtureHomeVars(home), OBSIDIAN_ROUTER_NO_AUTO_CONFORMANCE: maintenance ? '0' : '1',
      OBSIDIAN_ROUTER_NO_OKF_PROJECTIONS:'1' }, stderr: 'pipe' });
  await client.connect(transport);
  if (maintenance) {
    // All transport is intercepted, all non-marker file routes are unserved.
    // The handler rejects an empty query without I/O, so a vault GET here
    // measures the maintenance branch, never a successful repair or write.
    if (mode !== 'repair-allowed') {
      const cfg = JSON.parse(fs.readFileSync(config, 'utf8'));
      cfg.workspaceBindings = bindingFor({ vault:'notes', primaryTier:{vault:'notes', mode:'locked'} });
      fs.writeFileSync(config, JSON.stringify(cfg));
    }
    const error = await client.callTool({name:'search_smart', arguments:{vault:'notes'}});
    assert.equal(error.isError, true); assert.match(JSON.stringify(error.content), /Missing required argument: query/);
    const events = fs.readFileSync(log, 'utf8').trim().split('\n');
    const repairs = events.filter(x => x.startsWith('GET /vault/') && x !== 'GET ' + marker);
    assert.equal(repairs.length > 0, mode !== 'repair-denied', JSON.stringify(events));
    assert.ok(!events.some(x => /^(PUT|DELETE|PATCH) /.test(x)));
    return;
  }
  const result = await client.callTool({ name: 'get_file', arguments: { vault: 'notes', path: 'hello.md' } });
  const seen = fs.readFileSync(log, 'utf8').trim().split('\n');
  assert.deepEqual(seen.slice(0, 5), ['GET /', 'open local-fixture', 'GET /', 'GET ' + marker, 'GET /ping']);
  if (mode === 'changed') {
    assert.equal(result.isError, true); assert.match(JSON.stringify(result.content), /On-disk vault identity/);
    assert.equal(seen.includes('GET /vault/hello.md'), false);
    return;
  }
  assert.ok(!result.isError, JSON.stringify(result)); assert.match(JSON.stringify(result.content), /hello/);
  assert.equal(seen.at(-1), 'GET /vault/hello.md');
  assert.equal(seen.filter(x => x === 'GET /vault/hello.md').length, 1);
});
