/**
 * Overlapping config hot-reloads — an older reload that finishes last must not
 * put the older settings back.
 *
 * Every reload reads the config file first and then awaits the disk of each
 * LOCAL vault. When that I/O outlasts the gap between two reload starts, both run at once,
 * and nothing guarantees that they finish in the order they started.
 *
 * Driven through the REAL server process and real MCP calls, never a stand-in
 * for `loadRegistry`: an earlier test of a neighbouring bug used one that read
 * the binding at the wrong moment, and "proved" a race the product did not
 * have. The ordering is forced by a preload that holds each config read AFTER
 * its content is taken and until the test opens it, keyed by a `rev` number in
 * the config. Only the FIRST read of a `rev` can be let go. A later one, set off
 * by the watcher or by a tool rewriting the file under the same `rev`, stays held
 * for good: it could otherwise repair what the reload under test had broken.
 * The vaults here are remote ones, served by this file: holding the config read
 * stands in for the slow disk, and no vault content exists to be harmed.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { homeSafeEnv } from './_home-safe-spawn.mjs';
import { HANG_GUARD_MS } from './_slow-runner.mjs';
import { canonicalWorkspaceKey, newestConfigSeen, noteConfigSeen } from '../src/helpers/workspace-bindings.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const GATE_SOURCE = `
import fsp from 'node:fs/promises';
import fs from 'node:fs';
import path from 'node:path';
const real = fsp.readFile;
const cfg = path.resolve(process.env.TEST_CFG);
const gate = process.env.TEST_GATE;
const seen = new Set();
fsp.readFile = async function (file, ...rest) {
  const out = await real.call(this, file, ...rest);
  if (typeof file !== 'string' || path.resolve(file) !== cfg) return out;
  let rev = 0;
  try { rev = JSON.parse(String(out)).rev || 0; } catch { return out; }
  if (!rev) return out;
  if (seen.has(rev)) return new Promise(() => {});
  seen.add(rev);
  fs.writeFileSync(path.join(gate, 'held-' + rev), '');
  while (!fs.existsSync(path.join(gate, 'open-' + rev))) await new Promise((r) => setTimeout(r, 10));
  return out;
};
`;

const ENTRY_SOURCE = `
const { startServer } = await import(process.env.TEST_SERVER_URL);
await startServer({ configPath: process.env.TEST_CFG });
`;

async function until(probe, what, server) {
  const deadline = Date.now() + HANG_GUARD_MS;
  for (;;) {
    if (probe()) return;
    const why = server.gone ?? (Date.now() > deadline ? 'timed out' : null);
    if (why) throw new Error(`${why} waiting for ${what}\n--- server stderr ---\n${server.stderr()}`);
    await sleep(15);
  }
}

/** The only server the child can reach: it records writes and refuses them all. */
async function fakeVaults(t) {
  const writes = [];
  const server = http.createServer((req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') writes.push(`${req.method} ${req.url}`);
    req.resume();
    res.writeHead(500, { 'content-type': 'application/json' });
    res.end('{"errorCode":50000,"message":"test vault"}');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    return new Promise((resolve) => server.close(resolve));
  });
  return { writes, baseUrl: `http://127.0.0.1:${server.address().port}` };
}

async function boot(t, { startWith = null, thenHolds = '{ not json' } = {}) {
  const { writes, baseUrl } = await fakeVaults(t);
  // Resolved: the child's cwd is, and the binding is keyed by it (macOS /var).
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'reload-overlap-')));
  const at = (name) => path.join(dir, name);
  for (const name of ['ws', 'gate', 'home', 'cfg']) fs.mkdirSync(at(name));
  fs.writeFileSync(at('gate.mjs'), GATE_SOURCE);
  fs.writeFileSync(at('entry.mjs'), ENTRY_SOURCE);
  const cfgPath = path.join(at('cfg'), 'config.json');
  const remote = (name) => ({ name, baseUrl: `${baseUrl}/${name}`, apiKey: 'k' });
  const base = {
    portRegistry: {},
    vaultNames: {},
    remoteVaults: [remote('notes'), remote('side'), remote('other')],
    vaultReach: 'declared',
    openVaults: [],
    workspaceBindings: { [canonicalWorkspaceKey(at('ws'))]: { vault: 'notes', also: ['side'], locked: false } },
  };
  const bound = (fields) => ({
    workspaceBindings: { [canonicalWorkspaceKey(at('ws'))]: { vault: 'notes', also: ['side'], locked: false, ...fields } },
  });
  const added = remote('added');
  const write = (text) => {
    fs.writeFileSync(`${cfgPath}.tmp`, text);
    fs.renameSync(`${cfgPath}.tmp`, cfgPath);
  };
  write(JSON.stringify(startWith ? { ...base, ...bound(startWith), rev: 1 } : base));

  // The machine's own router settings must not reach the child: a `VAULT_*`
  // variable declares a vault, and could point `side` at a real one.
  const env = homeSafeEnv(at('home'));
  for (const name of Object.keys(env)) {
    if (/^(VAULT_|OBSIDIAN_)/i.test(name)) delete env[name];
  }
  Object.assign(env, {
    TEST_CFG: cfgPath,
    TEST_GATE: at('gate'),
    TEST_SERVER_URL: pathToFileURL(path.join(REPO_ROOT, 'src', 'index.mjs')).href,
    OBSIDIAN_ROUTER_NO_AUTO_OPEN: '1',
  });

  const child = spawn(
    process.execPath,
    ['--import', pathToFileURL(at('gate.mjs')).href, at('entry.mjs')],
    { cwd: at('ws'), env },
  );
  const exited = new Promise((resolve) => child.once('exit', resolve));
  t.after(async () => {
    child.kill();
    await exited;
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  let err = '';
  let out = '';
  const server = { stderr: () => err, gone: null };
  child.once('close', (code, signal) => { server.gone = `exited (${signal ?? code})`; });
  let nextId = 0;
  const pending = new Map();
  child.stderr.on('data', (chunk) => { err += chunk; });
  child.stdout.on('data', (chunk) => {
    out += chunk;
    let nl;
    while ((nl = out.indexOf('\n')) >= 0) {
      const line = out.slice(0, nl);
      out = out.slice(nl + 1);
      const message = JSON.parse(line);
      pending.get(message.id)?.(message);
    }
  });
  const send = (message) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
  const rpc = async (method, params) => {
    const id = ++nextId;
    let answer = null;
    pending.set(id, (message) => { answer = message; });
    send({ id, method, params });
    await until(() => answer, `the answer to ${method}`, server);
    return answer;
  };
  if (startWith) {
    // Break the file between start-up's first read and its last one.
    await until(() => fs.existsSync(path.join(at('gate'), 'held-1')), 'start-up holding its config', server);
    write(thenHolds);
    fs.writeFileSync(path.join(at('gate'), 'open-1'), '');
  }
  await rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 't', version: '1' } });
  send({ method: 'notifications/initialized' });
  await until(() => /Ready\./.test(err), 'the server to be ready', server);

  // Start-up records its migrations in the config. Publish on top of them, or
  // every reload would write them back and set off another reload.
  const settledBase = startWith ? null : JSON.parse(fs.readFileSync(cfgPath, 'utf8'));

  const count = (pattern) => (err.match(pattern) || []).length;
  const held = (rev) => fs.existsSync(path.join(at('gate'), `held-${rev}`));
  let opened = 0;
  const call = async (name, args) => {
    const answer = await rpc('tools/call', { name, arguments: args });
    return { failed: Boolean(answer.error || answer.result.isError), text: answer.result?.content?.[0]?.text ?? JSON.stringify(answer) };
  };
  return {
    call,
    bound,
    onDisk: () => fs.readFileSync(cfgPath, 'utf8'),
    refusing: (name) => ({ workspaceRefusals: { [canonicalWorkspaceKey(at('ws'))]: { [name]: '2026-01-01' } } }),
    /** Publish without waiting: the reload it sets off, if any, stays held. */
    publishSilently: (rev, changes) => write(JSON.stringify({ ...settledBase, ...changes, rev })),
    /** Publish a config and wait until a reload has READ it (and is held). */
    async publish(rev, changes = {}) {
      write(JSON.stringify({ ...settledBase, ...changes, rev }));
      await until(() => held(rev), `a reload holding rev ${rev}`, server);
    },
    async publishBroken(content = '{ not json') {
      const before = count(/Config reload failed/g);
      write(content);
      await until(() => count(/Config reload failed/g) > before, 'the broken config to be reported', server);
    },
    /** Let the reload of `rev` finish, whatever it then does with the result. */
    async finish(rev) {
      opened += 1;
      fs.writeFileSync(path.join(at('gate'), `open-${rev}`), '');
      await until(() => count(/Config (reloaded|reload discarded)/g) >= opened, `the reload of rev ${rev} to finish`, server);
    },
    async vaults() {
      return JSON.parse((await call('list_vaults', {})).text).vaults.map((v) => v.name).sort();
    },
    /** Is a write to `side` refused by the router, or sent to the network? */
    async writeToSide() {
      const before = writes.length;
      const answer = await rpc('tools/call', {
        name: 'write_file',
        arguments: { vault: 'side', path: 'x.md', content: 'x', confirmSecondaryWrite: true },
      });
      const text = answer.result?.content?.[0]?.text ?? JSON.stringify(answer);
      return writes.length > before ? 'sent' : `refused: ${text}`;
    },
    withAdded: { remoteVaults: [...base.remoteVaults, added], alsoLocked: ['side'], openVaults: ['added'] },
    unreadable: () => count(/Config file unreadable while loading/g),
    discards: () => count(/Config reload discarded/g),
  };
}

// The strict tier's own words: the soft one also says "read-only".
const STRICT_REFUSAL = /^refused: .*locked read-only as a SECONDARY vault/s;

test('an older reload finishing last does not put the older settings back', async (t) => {
  const s = await boot(t);
  assert.equal(await s.writeToSide(), 'sent', 'positive control: `side` starts out writable');

  await s.publish(1);
  await s.publish(2);
  await s.publish(3, s.withAdded);

  await s.finish(3);
  assert.deepEqual(await s.vaults(), ['added', 'notes', 'side']);
  assert.match(await s.writeToSide(), STRICT_REFUSAL);

  // Two older ones, so that discarding the first cannot lower the bar for the second.
  for (const older of [1, 2]) {
    await s.finish(older);
    assert.deepEqual(await s.vaults(), ['added', 'notes', 'side'], `reload ${older} removed the added vault`);
    assert.match(await s.writeToSide(), STRICT_REFUSAL, `reload ${older} lifted the write protection`);
  }
  assert.equal(s.discards(), 2);

  // Discarding must not freeze the config: the next change still applies.
  await s.publish(4);
  await s.finish(4);
  assert.deepEqual(await s.vaults(), ['notes', 'side']);
  assert.equal(await s.writeToSide(), 'sent');
});

test('reloads finishing in order are both installed', async (t) => {
  const s = await boot(t);
  await s.publish(1, s.withAdded);
  await s.publish(2);

  await s.finish(1);
  assert.deepEqual(await s.vaults(), ['added', 'notes', 'side']);
  await s.finish(2);
  assert.deepEqual(await s.vaults(), ['notes', 'side']);
});

test('a newer reload that failed does not cost the older one its result', async (t) => {
  const s = await boot(t);
  await s.publish(1, s.withAdded);
  await s.publishBroken();

  await s.finish(1);
  assert.deepEqual(await s.vaults(), ['added', 'notes', 'side'], 'the last VALID config is the one in force');
  assert.match(await s.writeToSide(), STRICT_REFUSAL);
});

// THE BINDING'S LAST READ. A reload reads the binding again, from the file, just
// before it is installed. When that read fails (the file is broken at that
// instant) what is left is the copy taken when the reload started, and it must
// not replace a binding observed since.

test('a tier set during a reload survives when the binding cannot be re-read', async (t) => {
  for (const broken of [false, true]) {
    const s = await boot(t);
    await s.publish(1);
    assert.equal(await s.writeToSide(), 'sent', 'positive control: `side` starts out writable');

    const set = await s.call('set_secondary_vault_mode', { vault: 'side', mode: 'locked' });
    assert.equal(set.failed, false, set.text);
    if (broken) await s.publishBroken();
    assert.match(await s.writeToSide(), STRICT_REFUSAL);

    await s.finish(1);
    assert.match(await s.writeToSide(), STRICT_REFUSAL, `the reload lifted the tier (config broken: ${broken})`);
    assert.equal(s.unreadable() > 0, broken, 'the failed read is reported, and only then');
  }
});

test('a binding another reload already picked up survives too', async (t) => {
  const s = await boot(t);
  await s.publish(1);
  await s.publish(2);
  s.publishSilently(3, s.bound({ alsoLocked: ['side'] }));
  await s.finish(1);
  assert.match(await s.writeToSide(), STRICT_REFUSAL, 'reload 1 re-read the binding of rev 3');

  await s.publishBroken();
  await s.finish(2);
  assert.match(await s.writeToSide(), STRICT_REFUSAL, 'reload 2 put the binding of rev 2 back');
});

test('a workspace lock set during a reload is not dropped', async (t) => {
  const s = await boot(t);
  await s.publish(1);
  const set = await s.call('confirm_workspace_binding', { vault: 'other', also: ['side'], locked: true });
  assert.equal(set.failed, false, set.text);
  await s.publishBroken();
  assert.match(await s.writeToSide(), /^refused: .*locked to/s);

  await s.finish(1);
  assert.match(await s.writeToSide(), /^refused: .*locked to/s, 'the reload dropped the lock');
  assert.equal(JSON.parse((await s.call('list_vaults', {})).text).defaultVault, 'other');
});

test('a vault refused during a reload is not proposed again', async (t) => {
  const s = await boot(t);
  await s.publish(1);
  const set = await s.call('confirm_workspace_binding', { refuse: 'other' });
  assert.equal(set.failed, false, set.text);
  await s.publishBroken();
  await s.finish(1);
  assert.match((await s.call('get_file', { vault: 'other', path: 'x.md' })).text, /already REFUSED/);
});

test('a refusal learnt by a call that then failed is not forgotten', async (t) => {
  for (const args of [
    { vault: 'notes', also: ['side'], ifBindingDigest: 'stale' }, // refuses inside the config lock
    { accept: 'bp1_00000000000000000000000000000000' }, // refuses before taking it
  ]) {
    const s = await boot(t);
    await s.publish(1);
    s.publishSilently(2, s.refusing('other'));
    const failed = await s.call('confirm_workspace_binding', args);
    assert.equal(failed.failed, true, failed.text);
    await s.publishBroken();
    await s.finish(1);
    assert.match((await s.call('get_file', { vault: 'other', path: 'x.md' })).text, /already REFUSED/, JSON.stringify(args));
  }
});

test('a file that is not a config never supplies the binding', async (t) => {
  for (const content of ['null', '[]']) {
    for (const thenBroken of [false, true]) {
      const s = await boot(t);
      await s.publish(1, s.bound({ alsoLocked: ['side'] }));
      await s.publishBroken(content);
      if (thenBroken) await s.publishBroken();
      await s.finish(1);
      assert.match(await s.writeToSide(), STRICT_REFUSAL, `${content}, then broken: ${thenBroken}`);
    }
  }
});

test('a config the router rejected never supplies the binding', async (t) => {
  const s = await boot(t);
  await s.publish(1, s.bound({ alsoLocked: ['side'] }));
  // Valid JSON, no protection, and a remote vault the loader fails on.
  await s.publishBroken(JSON.stringify({ ...s.bound({}), remoteVaults: [null, { name: 'gone', baseUrl: 'http://127.0.0.1:1', apiKey: 'k' }] }));
  // Nor through a call that read it and failed.
  const failed = await s.call('set_secondary_vault_mode', { vault: 'other', mode: 'locked' });
  assert.match(failed.text, /not a secondary of this workspace/);
  // Nor through one that rewrote it for a reason of its own.
  const removed = await s.call('unregister_vault', { name: 'gone' });
  assert.equal(removed.failed, false, removed.text);
  const registered = await s.call('register_remote_vault', { name: 'fresh', baseUrl: 'http://127.0.0.1:1', apiKey: 'k' });
  assert.equal(registered.failed, false, registered.text);
  await s.publishBroken();
  await s.finish(1);
  assert.match(await s.writeToSide(), STRICT_REFUSAL);
});

test('with nothing newer observed, the reload keeps the binding it read', async (t) => {
  const s = await boot(t);
  await s.publish(1, s.bound({ alsoLocked: ['side'] }));
  await s.publishBroken();
  assert.doesNotMatch(await s.writeToSide(), STRICT_REFUSAL, 'positive control: not in force yet');
  await s.finish(1);
  assert.match(await s.writeToSide(), STRICT_REFUSAL, 'the last VALID config lost its binding');
});

test('at start-up there is nothing in force: the first read is the binding', async (t) => {
  // This start-up has its migration to record, so it goes through the writer:
  // `null` must not be taken for an empty config, and saved as one.
  for (const thenHolds of ['{ not json', 'null']) {
    const s = await boot(t, { startWith: { alsoLocked: ['side'] }, thenHolds });
    assert.match(await s.writeToSide(), STRICT_REFUSAL, thenHolds);
    assert.equal(JSON.parse((await s.call('list_vaults', {})).text).defaultVault, 'notes');
    assert.equal(s.onDisk(), thenHolds, 'start-up wrote over a file it could not read');
  }
});

test('the remembered config is private, found under its resolved path, however deep', () => {
  const dir = path.join(os.tmpdir(), 'never-created');
  const file = path.join(dir, 'c.json');
  noteConfigSeen(`${dir}${path.sep}x${path.sep}..${path.sep}c.json`, '{"list":["a"]}');
  newestConfigSeen(file, null).list.push('b');
  assert.deepEqual(newestConfigSeen(file, null), { list: ['a'] });
  assert.equal(newestConfigSeen(path.join(dir, 'other.json'), 'none'), 'none');

  noteConfigSeen(file, `{"list":["c"],"opaque":${'['.repeat(10_000)}${']'.repeat(10_000)}}`);
  assert.deepEqual(newestConfigSeen(file, null).list, ['c']);
});
