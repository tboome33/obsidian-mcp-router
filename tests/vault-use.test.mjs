/** When each vault was last consulted: the sidecar, its recorder, and the real server that fills it. Invented vaults. */
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { vaultSource } from '../src/helpers/vault-activity.mjs';
import { COUNT_EVERY_MS, DAYS_KEPT, createUseRecorder, readUse, readsOneVault, usePathFor } from '../src/helpers/vault-use.mjs';
import { homeSafeEnv } from './_home-safe-spawn.mjs';
import { answerGuard } from './_slow-runner.mjs';

const BIN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'obsidian-mcp-router.mjs');
const cleanups = [];
after(async () => { for (const c of cleanups.reverse()) await c(); });

const folder = () => {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'vault-use-')));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  return dir;
};
const config = () => path.join(folder(), 'config.json');
const vault = (name, at = name) => ({ name, type: 'remote', baseUrl: `http://127.0.0.1:1/${at}` });
const WORK = vault('work');
const NOON = Date.UTC(2026, 11, 31, 12);
const DAY = 24 * 60 * 60 * 1000;
const iso = (ms) => new Date(ms).toISOString();

test('a reading leaves the vault, its date and its count of the day, and nothing of what was read', async () => {
  const configPath = config();
  let at = NOON - DAY;
  const use = createUseRecorder({ now: () => at });
  use.noteRead(configPath, WORK);
  at = NOON;
  use.noteRead(configPath, WORK);
  use.noteRead(configPath, WORK);
  await use.flush();
  assert.deepEqual(JSON.parse(fs.readFileSync(usePathFor(configPath), 'utf8')), {
    version: 1,
    since: iso(NOON),
    vaults: { [vaultSource(WORK)]: { name: 'work', lastReadAt: iso(NOON), days: { '2026-12-31': 2, '2026-12-30': 1 } } },
  });
  assert.equal(fs.existsSync(configPath), false, 'the config itself is not touched');
});

test('two routers add up, and the latest date stands, whichever writes last', async () => {
  const configPath = config();
  const early = createUseRecorder({ now: () => NOON - 1000 });
  const late = createUseRecorder({ now: () => NOON });
  early.noteRead(configPath, WORK);
  late.noteRead(configPath, WORK);
  await late.flush();
  await early.flush();
  const entry = readUse(configPath).vaults.get(vaultSource(WORK));
  assert.deepEqual(entry, { name: 'work', lastReadAt: iso(NOON), days: { '2026-12-31': 2 } });
});

test('its notes are counted after a reading, once a week, and a count that fails takes nothing away', async () => {
  const configPath = config();
  let at = NOON;
  let asked = 0;
  let answer = 12;
  const router = () => createUseRecorder({ now: () => at, countAfterMs: 0, countNotes: async () => { asked += 1; if (answer === null) throw new Error('closed'); return answer; } });
  const read = async () => {
    const use = router();
    use.noteRead(configPath, WORK);
    use.noteRead(configPath, WORK);
    await new Promise((r) => setTimeout(r, 30));
    await use.flush();
    return [asked, readUse(configPath).vaults.get(vaultSource(WORK)).notes];
  };
  const counted = { count: 12, at: iso(NOON) };
  assert.deepEqual(await read(), [1, counted]);
  at += COUNT_EVERY_MS - 1;
  assert.deepEqual(await read(), [1, counted]);
  at += 1;
  answer = null;
  assert.deepEqual(await read(), [2, counted]);
  answer = 15;
  assert.deepEqual(await read(), [3, { count: 15, at: iso(at) }]);
});

test('another vault given the same name starts afresh', async () => {
  const configPath = config();
  const use = createUseRecorder();
  use.noteRead(configPath, vault('work', 'before'));
  await use.flush();
  assert.equal(readUse(configPath).vaults.has(vaultSource(vault('work', 'now'))), false);
  assert.equal(readUse(configPath).vaults.has(vaultSource(vault('work', 'before'))), true, 'control');
});

test(`${DAYS_KEPT} days are kept, the newest, and the last date whatever its age`, async () => {
  const configPath = config();
  let at = NOON;
  const use = createUseRecorder({ now: () => at });
  for (let i = 0; i < DAYS_KEPT + 3; i += 1) {
    at = NOON - i * DAY;
    use.noteRead(configPath, WORK);
  }
  await use.flush();
  const { days } = readUse(configPath).vaults.get(vaultSource(WORK));
  assert.equal(Object.keys(days).length, DAYS_KEPT);
  assert.equal(Object.keys(days).sort().at(-1), '2026-12-31');
});

test('what could not be written waits, and comes with the next writing', async () => {
  const configPath = config();
  let free = false;
  const use = createUseRecorder({ now: () => NOON, lock: async () => (free ? () => {} : null) });
  use.noteRead(configPath, WORK);
  await use.flush();
  assert.equal(readUse(configPath).vaults.size, 0);
  free = true;
  use.noteRead(configPath, WORK);
  await use.flush();
  assert.deepEqual(readUse(configPath).vaults.get(vaultSource(WORK)).days, { '2026-12-31': 2 });
});

test('readings that follow one another are written together, the first at once', async () => {
  const configPath = config();
  const writes = [];
  const use = createUseRecorder({ everyMs: 200, lock: async () => () => {}, writeFile: (file, text) => { writes.push(text); fs.writeFileSync(file, text); } });
  const until = async (n) => { for (let i = 0; i < 200 && writes.length < n; i += 1) await new Promise((r) => setTimeout(r, 10)); };
  use.noteRead(configPath, WORK);
  await until(1);
  for (let i = 0; i < 20; i += 1) use.noteRead(configPath, WORK);
  await until(2);
  assert.equal(writes.length, 2);
  assert.equal(Object.values(readUse(configPath).vaults.get(vaultSource(WORK)).days).reduce((a, b) => a + b), 21);
});

test('a file edited by hand gives only what is well formed, and nothing recorded throws', () => {
  const configPath = config();
  const write = (data) => fs.writeFileSync(usePathFor(configPath), typeof data === 'string' ? data : JSON.stringify(data));
  write('{ not json');
  assert.equal(readUse(configPath).vaults.size, 0);
  write({ version: 2, vaults: { a: { lastReadAt: iso(NOON) } } });
  assert.equal(readUse(configPath).vaults.size, 0);
  write({ version: 1, vaults: {
    a: null,
    b: { name: 3, lastReadAt: '2026-02-30T00:00:00.000Z', days: { '2026-02-30': 1, '2026-12-31': -1, '2026-12-30': 2 }, notes: { count: 1.5, at: iso(NOON) } },
  } });
  assert.deepEqual([...readUse(configPath).vaults], [['b', { days: { '2026-12-30': 2 } }]]);
  assert.equal(readUse(null).vaults.size, 0);
  assert.doesNotThrow(() => createUseRecorder().noteRead(null, WORK));
  assert.doesNotThrow(() => createUseRecorder().noteRead(configPath, null));
});

test('consulting is reading the notes of one vault: a search over several, a list or a write is not', () => {
  assert.equal(readsOneVault('get_file', { vault: 'work' }), true);
  assert.equal(readsOneVault('search', {}), true);
  assert.equal(readsOneVault('search', { vault: '@bound' }), false);
  assert.equal(readsOneVault('search_smart', { vault: '*' }), false);
  for (const tool of ['list_files', 'list_vaults', 'write_file', 'get_vault_rules', 'build_open_link']) assert.equal(readsOneVault(tool, { vault: 'work' }), false, tool);
});

/** The real server, over two invented vaults that answer. */
async function router(more = {}) {
  const dir = folder();
  const server = http.createServer((req, res) => {
    req.resume();
    const send = (body, status = 200) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
    if (/\/(work|garden)\/vault\/a\.md$/.test(req.url)) {
      send({ path: 'a.md', content: '# A', frontmatter: {}, tags: [], stat: { ctime: 1, mtime: 1, size: 3 } });
    } else if (req.url === '/work/search/') send([{ filename: 'a.md', result: NOON }, { filename: 'b.md', result: NOON }]);
    else send({ errorCode: 40400 }, 404);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  cleanups.push(() => { server.closeAllConnections(); server.close(); });
  const configPath = path.join(dir, 'config.json');
  const base = `http://127.0.0.1:${server.address().port}`;
  fs.writeFileSync(configPath, JSON.stringify({ portRegistry: {}, vaultNames: {}, remoteVaults: ['work', 'garden'].map((name) => ({ name, baseUrl: `${base}/${name}`, apiKey: 'fictional-key' })) }));
  const child = spawn(process.execPath, [BIN], {
    cwd: dir, stdio: ['pipe', 'pipe', 'pipe'],
    env: homeSafeEnv(path.join(dir, 'home'), { OBSIDIAN_ROUTER_CONFIG: configPath, OBSIDIAN_ROUTER_VIEW_AGENT_URL: '', OBSIDIAN_ROUTER_VIEW_AGENT_TOKEN: '', OBSIDIAN_ROUTER_VIEW_AGENT_TOKEN_FILE: '', ...more }),
  });
  cleanups.push(async () => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    const gone = new Promise((r) => child.once('exit', r));
    child.kill();
    await gone;
  });
  let out = '';
  let err = '';
  let n = 0;
  const waiting = new Map();
  child.stderr.on('data', (d) => { err += d; });
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (d) => {
    out += d;
    for (let i = out.indexOf('\n'); i >= 0; i = out.indexOf('\n')) {
      const m = JSON.parse(out.slice(0, i));
      out = out.slice(i + 1);
      waiting.get(m.id)?.(m);
    }
  });
  const rpc = (method, params) => new Promise((resolve, reject) => {
    const id = n += 1;
    const stop = answerGuard(child, (why) => reject(new Error(`${why} waiting for ${method}\n${err}`)));
    waiting.set(id, (m) => { stop(); resolve(m); });
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
  });
  await rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
  child.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
  const known = () => Object.fromEntries([...readUse(configPath).vaults.values()].map(({ name, days, notes }) => [name, { reads: Object.values(days).reduce((a, b) => a + b, 0), notes: notes?.count }]));
  return {
    configPath, known,
    call: async (name, args) => (await rpc('tools/call', { name, arguments: args })).result,
    until: async (seen) => { for (let i = 0; i < 100 && !seen(known()); i += 1) await new Promise((r) => setTimeout(r, 100)); return known(); },
  };
}

test('the real server records the vault read, not one it could not read, and asks it for its number of notes', async () => {
  const r = await router();
  assert.notEqual((await r.call('get_file', { vault: 'work', path: 'a.md' })).isError, true);
  assert.equal((await r.call('get_file', { vault: 'garden', path: 'missing.md' })).isError, true);
  assert.deepEqual(await r.until((k) => k.work?.notes !== undefined), { work: { reads: 1, notes: 2 } });
  assert.doesNotMatch(fs.readFileSync(usePathFor(r.configPath), 'utf8'), /a\.md/);
});

test('a read-only deployment writes no such file', async () => {
  const r = await router({ OBSIDIAN_ROUTER_READONLY: 'true', MD_ALLOWED_PATHS: folder() });
  assert.notEqual((await r.call('get_file', { vault: 'work', path: 'a.md' })).isError, true);
  await r.call('get_file', { vault: 'work', path: 'a.md' });
  await new Promise((done) => setTimeout(done, 500));
  assert.equal(fs.existsSync(usePathFor(r.configPath)), false);
});

test('a file that is there and cannot be read now, or is of a later version, is not written over', async () => {
  const configPath = config();
  const file = usePathFor(configPath);
  let fails = true;
  const use = createUseRecorder({ now: () => NOON, readFile: (f) => { if (fails) throw Object.assign(new Error('EIO'), { code: 'EIO' }); return fs.readFileSync(f, 'utf8'); } });
  const old = JSON.stringify({ version: 1, since: iso(NOON - 9 * DAY), vaults: { ancien: { name: 'ancien', days: { '2026-12-22': 4 } } } });
  fs.writeFileSync(file, old);
  use.noteRead(configPath, WORK);
  await use.flush();
  assert.equal(fs.readFileSync(file, 'utf8'), old);
  fails = false;
  await use.flush();
  const { since, vaults } = readUse(configPath);
  assert.deepEqual([since, vaults.get('ancien').days, vaults.get(vaultSource(WORK)).days], [iso(NOON - 9 * DAY), { '2026-12-22': 4 }, { '2026-12-31': 1 }]);
  const later = JSON.stringify({ version: 2, vaults: { x: 1 } });
  fs.writeFileSync(file, later);
  use.noteRead(configPath, WORK);
  await use.flush();
  assert.equal(fs.readFileSync(file, 'utf8'), later);
  assert.equal(readUse(configPath).vaults.size, 0);
});

test('a count that cannot be written is still not asked for again before its time', async () => {
  const configPath = config();
  fs.writeFileSync(usePathFor(configPath), JSON.stringify({ version: 2, vaults: {} }));
  let at = NOON;
  let asked = 0;
  const use = createUseRecorder({ now: () => at, countAfterMs: 0, countNotes: async () => { asked += 1; return 3; } });
  const read = async () => { use.noteRead(configPath, WORK); await new Promise((r) => setTimeout(r, 30)); await use.flush(); return asked; };
  assert.equal(await read(), 1);
  at += DAY + 1;
  assert.equal(await read(), 1);
  at = NOON + COUNT_EVERY_MS;
  assert.equal(await read(), 2);
});
