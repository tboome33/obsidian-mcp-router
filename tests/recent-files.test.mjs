/**
 * The panel's figures: the recent files of one vault, from two lists that are
 * never merged, and the memory of the dedicated server. Fictional vaults and a
 * fictional agent, which count what they are asked.
 */
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { canonicalWorkspaceKey } from '../src/helpers/workspace-bindings.mjs';
import { RECENT_LISTED, activityPathFor, recentWrites, recordActivity, vaultSource } from '../src/helpers/vault-activity.mjs';
import { checkRecentArguments, readNoteDates } from '../src/helpers/recent-files.mjs';
import { normalAddress, readServerMemory } from '../src/helpers/server-memory.mjs';
import { panelMemorySource, panelRecentSource, withPanelGrant, withVaultReading } from '../src/helpers/panel-projects.mjs';
import { loadRegistry } from '../src/registry.mjs';
import { STRICT_SEARCH_MAX_BYTES } from '../src/rest-client.mjs';
import { mergeFrontmatterTool } from '../src/tools/merge-frontmatter.mjs';
import { listVaults } from '../src/tools/list-vaults.mjs';
import { readPanelRecent } from '../src/panel-server.mjs';
import { writtenSaid } from '../src/memory-page/client.mjs';
import { computeExposedTools, _internals } from '../src/index.mjs';
import { homeSafeEnv } from './_home-safe-spawn.mjs';
import { answerGuard } from './_slow-runner.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BIN = path.join(REPO, 'bin', 'obsidian-mcp-router.mjs');
const OWNER = path.join(REPO, 'scripts', 'panel-project.mjs');
const TRIPWIRE = pathToFileURL(path.join(REPO, 'tests', '_effects-tripwire.mjs')).href;
const FAMILY = 'household-notes';
const TOKEN = 'fictional-token';
const cleanups = [];
after(async () => { for (const c of cleanups.reverse()) await c(); });

const json = (body, status = 200, headers = {}) => (req, res) => {
  res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
  res.end(typeof body === 'string' ? body : JSON.stringify(body));
};
const DAY = Date.UTC(2026, 11, 27);
const dates = (...entries) => json(entries.map(([filename, result]) => ({ filename, result })));

/** A server that answers what the test decides and remembers what it was asked. */
async function serve() {
  const asked = [];
  const answers = new Map();
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      asked.push({ line: `${req.method} ${req.url}`, body, headers: req.headers });
      (answers.get(req.url) ?? json({ errorCode: 40400 }, 404))(req, res);
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  cleanups.push(() => { server.closeAllConnections(); server.close(); });
  return { base: `http://127.0.0.1:${server.address().port}`, asked, answers, lines: () => asked.map((a) => a.line) };
}

const folder = () => {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'recent-files-')));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  return dir;
};

/** One project: `work` primary, `garden` and `attic` secondaries, a family vault not activated. */
async function place() {
  const dir = folder();
  const s = await serve();
  const ws = path.join(dir, 'one');
  fs.mkdirSync(ws);
  const configPath = path.join(dir, 'config.json');
  const read = () => JSON.parse(fs.readFileSync(configPath, 'utf8'));
  const change = (edit) => { const cfg = read(); edit(cfg); fs.writeFileSync(configPath, JSON.stringify(cfg)); };
  fs.writeFileSync(configPath, JSON.stringify({
    portRegistry: {}, vaultNames: {}, vaultReach: 'declared', openVaults: [],
    remoteVaults: ['work', 'garden', 'attic', FAMILY].map((name) => ({ name, baseUrl: `${s.base}/${name}`, apiKey: `fictional-key-${name}` })),
    familyAccess: { vault: FAMILY, allowWorkspaceActivation: false, activeWorkspaces: [] },
    workspaceBindings: { [canonicalWorkspaceKey(ws)]: { vault: 'work', also: ['garden', 'attic'], locked: false, confirmedAt: '2026-01-01', confirmedVia: 'test' } },
  }));
  // The real agent of the computer running the tests is never within reach.
  const env = (more = {}) => homeSafeEnv(path.join(dir, 'home'), {
    OBSIDIAN_ROUTER_CONFIG: configPath, OBSIDIAN_ROUTER_VIEW_AGENT_URL: '', OBSIDIAN_ROUTER_VIEW_AGENT_TOKEN: '', OBSIDIAN_ROUTER_VIEW_AGENT_TOKEN_FILE: '', ...more,
  });
  const owner = (...args) => {
    const r = spawnSync(process.execPath, [OWNER, ...args], { cwd: dir, encoding: 'utf8', env: env() });
    return { code: r.status, ...JSON.parse(r.stdout) };
  };
  const { id } = owner('allow', '--workspace', ws, '--label', 'One');
  const installation = read().panelProjects.projects[id].grant.installation;
  const source = (name) => panelRecentSource(read(), id, name, { installation });
  return { dir, ws, configPath, read, change, env, owner, id, installation, source, ...s };
}

/** The panel server as another application starts it; with no id, the full router in the project's folder. */
async function launch(p, id, more = {}) {
  const log = path.join(p.dir, `effects-${Math.random().toString(36).slice(2)}.log`);
  fs.writeFileSync(log, '');
  const child = spawn(process.execPath, id ? [BIN, '--panel-project', id] : [BIN], {
    cwd: id ? p.dir : p.ws, env: p.env({ NODE_OPTIONS: `--import=${TRIPWIRE}`, TRIPWIRE_LOG: log, ...more }), stdio: ['pipe', 'pipe', 'pipe'],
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
    const rid = n += 1;
    const stop = answerGuard(child, (why) => reject(new Error(`${why} waiting for ${method}\n${err}`)));
    waiting.set(rid, (m) => { stop(); resolve(m); });
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: rid, method, params })}\n`);
  });
  cleanups.push(async () => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    const gone = new Promise((r) => child.once('exit', r));
    child.kill(); await gone;
  });
  await rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
  child.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
  const call = async (name, args = {}) => (await rpc('tools/call', { name, arguments: args })).result;
  return {
    rpc, call, stderr: () => err,
    recent: async (vault, list, limit = 100) => {
      const { recent } = (await call('read_recent_files', { vault, list, limit })).structuredContent;
      // What the memory page asks for, it accepts to draw.
      if (list === 'router-writes') assert.ok(writtenSaid(recent, vault), JSON.stringify(recent));
      return recent;
    },
    memory: async () => (await call('read_server_memory')).structuredContent.memory,
    effects: () => fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)),
  };
}

const undated = ({ receivedAt, ...rest }) => { assert.ok(Math.abs(Date.now() - Date.parse(receivedAt)) < 60000, receivedAt); return rest; };
const remote = (base, name) => ({ name, type: 'remote', baseUrl: `${base}/${name}`, apiKey: 'fictional-key', timeoutMs: 5000 });

// --- the router's own history ---------------------------------------------------

test('the history follows the vault, not its name: neither reader gives the files of the vault that had the name before', async () => {
  const configPath = path.join(folder(), 'config.json');
  const before = { name: 'work', type: 'remote', baseUrl: 'http://127.0.0.1:1/a', timeoutMs: 1000 };
  const now = { ...before, baseUrl: 'http://127.0.0.1:1/b' };
  const at = (i) => new Date(DAY + i * 1000).toISOString();
  await recordActivity(configPath, 'work', ['old.md'], at(1)); // as a router without the mark wrote it
  for (let i = 2; i <= 5; i += 1) await recordActivity(configPath, 'work', [`mine-${i}.md`], at(i), { source: vaultSource(now) });
  for (let i = 6; i <= 15; i += 1) await recordActivity(configPath, 'work', [`theirs-${i}.md`], at(i), { source: vaultSource(before) });

  const mine = ['mine-5.md', 'mine-4.md', 'mine-3.md', 'mine-2.md'];
  const got = recentWrites(configPath, 'work', vaultSource(now), 100);
  assert.deepEqual([got.status, got.total, got.files.map((f) => f.path)], ['found', 4, mine]);
  assert.deepEqual(got.files[0], { path: 'mine-5.md', at: at(5) });
  assert.equal(recentWrites(configPath, 'work', vaultSource(now), 1).files.length, 1);
  assert.equal(recentWrites(configPath, 'work', vaultSource(now), 1).total, 4);

  // list_vaults keeps its shape and its five entries, filtered BEFORE the cut; the unmarked one is not given there either.
  const { vaultActivity } = await listVaults({ vaults: [now, before], disabled: [], configPath, workspaceBinding: { vault: 'work', also: [] } }, null, { detail: 'full' });
  assert.equal(RECENT_LISTED, 5);
  assert.deepEqual(vaultActivity.work, { lastWriteAt: at(5), recent: mine.map((p, i) => ({ path: p, at: at(5 - i) })) });
});

test('files without a mark are given by neither reader, nor is their date, whether the vault is loaded or only bound', async () => {
  const configPath = path.join(folder(), 'config.json');
  const loaded = { name: 'work', type: 'remote', baseUrl: 'http://127.0.0.1:1/a', timeoutMs: 1000 };
  for (const name of ['work', 'bound']) await recordActivity(configPath, name, ['old.md'], new Date(DAY).toISOString());
  const { vaultActivity } = await listVaults({ vaults: [loaded], disabled: [], configPath, workspaceBinding: { vault: 'work', also: ['bound'] } }, null, { detail: 'full' });
  const none = { lastWriteAt: null, recent: [] };
  assert.deepEqual(vaultActivity, { work: none, bound: none });
  assert.deepEqual(recentWrites(configPath, 'work', vaultSource(loaded), 100), { status: 'found', total: 0, files: [] });
});

test('a vault is the same one when its port moves, another when its folder, its id or its address changes', () => {
  const local = { type: 'local', path: 'C:\\V\\A', expectedVaultId: null, baseUrl: 'https://127.0.0.1:27124' };
  assert.equal(vaultSource(local), vaultSource({ ...local, baseUrl: 'https://127.0.0.1:27999' }));
  for (const other of [{ path: 'C:\\V\\B' }, { expectedVaultId: '11111111-1111-4111-8111-111111111111' }, { type: 'remote' }]) {
    assert.notEqual(vaultSource(local), vaultSource({ ...local, ...other }));
  }
  const far = { type: 'remote', baseUrl: 'https://v.example/a' };
  assert.equal(vaultSource(far), vaultSource({ ...far, baseUrl: 'https://v.example/a/' }));
  assert.notEqual(vaultSource(far), vaultSource({ ...far, baseUrl: 'https://v.example/b' }));
});

test('no history yet is an empty list; a history that cannot be read is said so, whichever way it is broken', () => {
  const configPath = path.join(folder(), 'config.json');
  assert.deepEqual(recentWrites(configPath, 'work', 's', 5), { status: 'found', total: 0, files: [] });
  const file = activityPathFor(configPath);
  const held = (...recent) => JSON.stringify({ version: 1, vaults: { work: { recent } } });
  const good = { path: 'a.md', at: '2026-10-24T10:00:00.000Z' };
  fs.writeFileSync(file, held(good, { ...good, path: 'folder/ /b.md', at: '2028-02-29T10:00:00.000Z' }));
  assert.equal(recentWrites(configPath, 'work', 's', 5).status, 'found');
  for (const text of ['{ not json', '[]', 'null', '{"version":1}', '{"version":1,"vaults":[]}', '{"version":1,"vaults":{"work":{}}}', '{"vaults":{}}', '{"version":2,"vaults":{}}',
    held(null), held({ ...good, at: 'soon' }), held({ ...good, at: [good.at] }), held({ ...good, at: '2026-13-24T10:00:00.000Z' }), held({ ...good, at: '2026-02-30T10:00:00.000Z' }), held({ ...good, at: '2026-10-24' }), held(good, { ...good, source: 3 }), held({ ...good, source: 'work' }),
    held(good, good), ...['', ' ', '/a.md', '../a.md', 'a/../../b.md', 'a//b.md', 'C:/a.md', '..\\a.md', '\\\\host\\share\\a.md', 'one\\../..\\a.md'].map((p) => held({ ...good, path: p }))]) {
    fs.writeFileSync(file, text);
    assert.deepEqual(recentWrites(configPath, 'work', 's', 5), { status: 'unreadable' }, text);
  }
  fs.writeFileSync(file, '{"version":1,"vaults":{"other":{"recent":[]}}}');
  for (const name of ['work', 'constructor', '__proto__']) assert.equal(recentWrites(configPath, name, 's', 5).status, 'found', name);
  assert.equal(recentWrites(configPath, 'work', 's', 5, { readFile: () => { throw Object.assign(new Error('x'), { code: 'EACCES' }); } }).status, 'unreadable');
});

// --- the dates asked of a vault -------------------------------------------------

test('note dates: one search that writes nothing, every note counted, newest first and by path between equal dates', async () => {
  const s = await serve();
  s.answers.set('/work/search/', dates(['b.md', DAY], ['wiki/new.md', DAY + 5.5], ['wiki/ /..odd <result>  name….md', 2], ['a.md', DAY], ['old.md', 1]));
  const got = undated(await readNoteDates(remote(s.base, 'work'), 3));
  assert.deepEqual(got, {
    status: 'found', total: 5,
    files: [['wiki/new.md', DAY + 5], ['a.md', DAY], ['b.md', DAY]].map(([p, t]) => ({ path: p, at: new Date(t).toISOString() })),
  });
  assert.deepEqual(s.asked.map((a) => [a.line, a.body, a.headers['content-type']]), [['POST /work/search/', '{"var":"stat.mtime"}', 'application/vnd.olrapi.jsonlogic+json']]);
  s.answers.set('/work/search/', json([]));
  assert.deepEqual(undated(await readNoteDates(remote(s.base, 'work'), 3)), { status: 'found', total: 0, files: [] });
});

test('note dates: an answer that is not whole and certain is never a list', async () => {
  const s = await serve();
  const ask = async (answer) => { s.asked.length = 0; s.answers.set('/work/search/', answer); const r = await readNoteDates(remote(s.base, 'work'), 5); assert.equal(s.asked.length, 1); return r; };
  const NO = { status: 'unreadable', reason: 'no-valid-answer' };
  const good = { filename: 'a.md', result: DAY };
  for (const body of [
    '{', '{}', 'null', [good, null], [good, good], [{ ...good, filename: 'a.png' }], [{ ...good, filename: 3 }], [{ ...good, result: '1' }],
    ...['../a.md', '/a.md', 'a//b.md', './a.md', 'C:/a.md', '..\\a.md', '\\\\host\\share\\a.md', 'one\\../..\\a.md', 'a\0.md'].map((filename) => [{ ...good, filename }]),
    [{ ...good, result: -1 }], [{ ...good, result: true }], [{ ...good, result: 9e15 }], [good, { filename: 'b.md' }],
  ]) assert.deepEqual(await ask(json(body)), NO, JSON.stringify(body));
  assert.deepEqual(await ask(json([good], 206)), NO);
  assert.deepEqual(await ask(json([good], 200, { 'Content-Range': 'bytes 0-1/2' })), NO);
  assert.deepEqual(await ask(json([good], 200, { 'Content-Type': 'text/html' })), NO);
  assert.deepEqual(await ask(json([good], 302, { Location: `${s.base}/garden/search/` })), NO);
  assert.deepEqual(await ask(json({}, 421)), { status: 'unreachable' }); // sent again by fetch otherwise
  for (const status of [401, 404, 500]) assert.deepEqual(await ask(json({}, status)), NO, String(status));
  assert.deepEqual(await ask(json(' '.repeat(STRICT_SEARCH_MAX_BYTES + 1))), { status: 'unreadable', reason: 'too-large' });
});

test('note dates: a vault that is closed or stops half-way did not answer, within the delay', async () => {
  const s = await serve();
  s.answers.set('/work/search/', (req, res) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.write('[{"filename":"a.md",'); });
  const from = Date.now();
  assert.deepEqual(await readNoteDates(remote(s.base, 'work'), 5, { deadlineAt: from + 300 }), { status: 'unreachable' });
  assert.ok(Date.now() - from < 5000);
  assert.deepEqual(await readNoteDates(remote('http://127.0.0.1:1', 'work'), 5), { status: 'unreachable' });
  // Received in time, sorted too late: the clock moves while the answer is read.
  s.answers.set('/work/search/', dates(['a.md', DAY]));
  const real = { now: Date.now, parse: JSON.parse };
  JSON.parse = (...a) => { const at = real.now() + 60000; Date.now = () => at; return real.parse(...a); };
  try {
    assert.deepEqual(await readNoteDates(remote(s.base, 'work'), 5), { status: 'unreachable' });
  } finally { Object.assign(Date, { now: real.now }); JSON.parse = real.parse; }
});

test('note dates: 20,000 notes are read whole, and the answer keeps to the limit', async () => {
  const s = await serve();
  s.answers.set('/work/search/', dates(...Array.from({ length: 20000 }, (_, i) => [`wiki/some/folder/of/the/vault/note-${i}.md`, DAY + i])));
  const got = await readNoteDates(remote(s.base, 'work'), 100);
  assert.deepEqual([got.total, got.files.length, got.files[0].path], [20000, 100, 'wiki/some/folder/of/the/vault/note-19999.md']);
});

test('the arguments: one vault, one list, a whole number from 1 to 100, or to 1000 for the dates, and nothing else', () => {
  const ok = { vault: 'work', list: 'router-writes', limit: 100 };
  const dates = { vault: 'work', list: 'note-dates', limit: 1000 };
  assert.deepEqual(checkRecentArguments(dates), dates);
  assert.ok(checkRecentArguments({ ...dates, limit: 1001 }).error);
  assert.deepEqual(checkRecentArguments(ok), ok);
  assert.deepEqual(checkRecentArguments({ ...ok, limit: 1 }).limit, 1);
  for (const bad of [undefined, null, [], {}, { ...ok, vault: '' }, { ...ok, vault: ['work'] }, { ...ok, list: 'both' }, { ...ok, limit: 0 }, { ...ok, limit: 101 }, { ...ok, limit: 1.5 }, { ...ok, limit: '5' }, { ...ok, project: 'x' }]) {
    assert.ok(checkRecentArguments(bad).error, JSON.stringify(bad));
  }
});

// --- the full router ------------------------------------------------------------

test('what the full router writes in a vault, the panel server finds; a family vault not activated here gets the refusal of an unknown one', async () => {
  const p = await place();
  p.answers.set('/work/search/', dates(['a.md', DAY]));
  p.answers.set('/work/vault/w.md', json('', 200));
  p.owner('allow-recent', '--project', p.id, '--vault', 'work');
  const router = await launch(p, null);
  const ask = async (vault, list) => { const r = await router.call('read_recent_files', { vault, list, limit: 5 }); return r.isError ? r.content[0].text : JSON.parse(r.content[0].text); };
  const wrote = await router.call('write_file', { vault: 'work', path: 'w.md', content: 'x' });
  assert.ok(!wrote.isError, wrote.content[0].text);
  let writes;
  // The history is written after the answer, which does not wait for it.
  for (let i = 0; i < 100 && !writes?.recent.total; i += 1) { writes = await ask('work', 'router-writes'); await new Promise((r) => setTimeout(r, 50)); }
  assert.deepEqual([writes.format, writes.recent.vault, writes.recent.list, writes.recent.files.map((f) => f.path)], [1, 'work', 'router-writes', ['w.md']]);
  assert.deepEqual((await (await launch(p, p.id)).recent('work', 'router-writes')).files, writes.recent.files);
  assert.equal((await ask('work', 'note-dates')).recent.files[0].path, 'a.md');
  for (const list of ['note-dates', 'router-writes']) {
    const said = async (name) => { const r = await ask(name, list); assert.equal(typeof r, 'string'); return r.replaceAll(name, '<name>'); };
    assert.equal(await said(FAMILY), await said('no-such-vault'));
  }
  assert.ok(!p.lines().some((l) => l.includes(FAMILY)), p.lines().join());
  assert.match(await ask('work', 'both'), /list must be one of/);
});

test('a vault locked while a write is under way gets nothing of it: neither the file in its history, nor the keys left to write', async () => {
  const p = await place();
  const router = await launch(p, null);
  const read = (vault) => router.call('read_recent_files', { vault, list: 'router-writes', limit: 5 }).then((r) => JSON.parse(r.content[0].text).recent.files);
  let locked;
  // No vault named: the primary, until the lock that comes while it answers.
  const lockDuring = (url, method, answer) => p.answers.set(url, (req, res) => {
    if (req.method !== method) return json({ errorCode: 40400 }, 404)(req, res);
    p.answers.delete(url);
    return router.call('lock_vault', { vault: 'garden' }).then((r) => { locked = r; answer(req, res); });
  });
  lockDuring('/work/vault/w.md', 'PUT', json('', 200));
  const wrote = await router.call('write_file', { path: 'w.md', content: 'x' });
  assert.ok(!wrote.isError, wrote.content[0].text);
  assert.ok(locked && !locked.isError, locked?.content[0].text);
  // Whichever name it goes under, wait for the history to be written.
  for (let i = 0; i < 100 && !fs.existsSync(activityPathFor(p.configPath)); i += 1) await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(await read('garden'), []);
  await router.call('unlock_vaults');
  let files = [];
  for (let i = 0; i < 100 && !files.length; i += 1) { files = await read('work'); await new Promise((r) => setTimeout(r, 50)); }
  assert.deepEqual(files.map((f) => f.path), ['w.md']);

  const patched = [];
  let calls = 0;
  const lockable = { defaultVault: 'work', vaults: ['work', 'garden'], resolveVault(name) { calls += 1; const n = name ?? this.defaultVault; return { name: n, type: 'remote', baseUrl: `${p.base}/${n}`, apiKey: 'k', timeoutMs: 5000 }; } };
  for (const n of ['work', 'garden']) {
    p.answers.set(`/${n}/vault/m.md`, (req, res) => {
      if (req.method === 'PATCH') { patched.push(n); lockable.defaultVault = 'garden'; }
      return json('', 200)(req, res);
    });
  }
  await mergeFrontmatterTool(lockable, { path: 'm.md', values: { a: 1, b: 2 } });
  assert.ok(calls > 1);
  assert.ok(patched.length > 0 && patched.every((n) => n === 'work'), patched.join());
});

test('note dates are not given when the second check ends after the delay', async () => {
  const p = await place();
  p.answers.set('/work/search/', dates(['a.md', DAY]));
  p.owner('allow-recent', '--project', p.id, '--vault', 'work');
  const home = Object.fromEntries(['HOME', 'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH', 'OBSIDIAN_ROUTER_CONFIG'].map((k) => [k, process.env[k]]));
  Object.assign(process.env, Object.fromEntries(Object.keys(home).map((k) => [k, p.env()[k]]).filter(([, v]) => v !== undefined)));
  const real = Date.now;
  let reads = 0;
  const ask = (slow) => {
    reads = 0;
    const readFile = (f) => { reads += 1; if (slow && reads === 2) { const at = real() + 60000; Date.now = () => at; } return fs.readFileSync(f, 'utf8'); };
    return readPanelRecent({ project: p.id, configPath: p.configPath, readFile }, { vault: 'work', list: 'note-dates', limit: 5 });
  };
  try {
    assert.equal((await ask(false)).recent.status, 'found');
    assert.deepEqual((await ask(true)).recent, { status: 'unreachable', vault: 'work', list: 'note-dates' });
  } finally {
    Date.now = real;
    for (const [k, v] of Object.entries(home)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
});

test('a local vault carries the same mark for the router and for the panel server, before and after its config is migrated', async () => {
  const dir = folder();
  const vault = path.join(dir, 'desk');
  fs.mkdirSync(path.join(vault, '.obsidian'), { recursive: true });
  const configPath = path.join(dir, 'config.json');
  const id = '11111111-1111-4111-8111-111111111111';
  const here = { installation: '22222222-2222-4222-8222-222222222222' };
  const key = canonicalWorkspaceKey(dir);
  for (const registered of [{ portRegistry: { [vault]: 27999 } }, { vaultsById: { [id]: { path: vault, ports: { https: 27999 } } } }]) {
    const cfg = { vaultNames: { [vault]: 'desk' }, ...registered, workspaceBindings: { [key]: { vault: 'desk', also: [], locked: false } } };
    fs.writeFileSync(configPath, JSON.stringify(cfg));
    const granted = withPanelGrant(cfg, { workspace: key, bindingKey: key, label: 'One', newId: id, at: 'x', ...here }).next;
    const { target } = panelRecentSource(withVaultReading(granted, id, 'recent', 'desk', { newId: id, at: 'x', ...here }), id, 'desk', here);
    const { vaults } = await loadRegistry({ configPath });
    const loaded = vaults.find((v) => v.name === 'desk');
    assert.equal(loaded.type, 'local');
    assert.equal(target.source, vaultSource(loaded));
  }
});

test('the server tool is offered only where a server is set; both start no upkeep and are no write', () => {
  const names = (o) => computeExposedTools(_internals.TOOLS, o).map((t) => t.name);
  assert.equal(names({}).includes('read_server_memory'), false);
  assert.equal(names({ viewAgentConfigured: true, readonly: true }).includes('read_server_memory'), true);
  assert.equal(names({ readonly: true }).includes('read_recent_files'), true);
});

// --- the panel server -----------------------------------------------------------

test('the panel reads one allowed vault on request, and nothing is asked before', async () => {
  const p = await place();
  p.answers.set('/work/search/', dates(['a<b.md', DAY]));
  const work = { type: 'remote', baseUrl: `${p.base}/work` };
  await recordActivity(p.configPath, 'work', ['w.md'], undefined, { source: vaultSource(work) });
  assert.deepEqual(p.owner('allow-recent', '--project', p.id, '--vault', 'work').recent, ['work']);
  const server = await launch(p, p.id);
  const { tools } = (await server.rpc('tools/list')).result;
  assert.deepEqual(tools.map((t) => t.name), ['read_panel_state', 'read_project_resume', 'read_recent_files', 'read_server_memory']);
  assert.ok(tools.every((t) => t.annotations.readOnlyHint));
  await server.call('read_panel_state');
  assert.deepEqual(p.asked, []);
  assert.deepEqual((({ status, files, vault, list }) => [status, files.map((f) => f.path), vault, list])(await server.recent('work', 'router-writes')), ['found', ['w.md'], 'work', 'router-writes']);
  assert.deepEqual(p.asked, []);
  assert.equal((await server.recent('work', 'note-dates')).total, 1);
  assert.deepEqual(p.lines(), ['POST /work/search/']);
  // Bound and allowed for the panel, not for this; the family vault not activated; an invented name: one answer.
  for (const name of ['garden', FAMILY, 'no-such-vault']) {
    for (const list of ['note-dates', 'router-writes']) assert.deepEqual(await server.recent(name, list), { status: 'unavailable' }, name);
  }
  for (const args of [{}, { vault: 'work', list: 'router-writes', limit: 101 }, { vault: 'work', list: 'note-dates', limit: 1001 }, { vault: 'work', list: 'note-dates', limit: 5, project: p.id }]) {
    assert.equal((await server.call('read_recent_files', args)).isError, true);
  }
  assert.equal(p.asked.length, 1);
  assert.deepEqual(server.effects().filter((e) => ['write', 'launch'].includes(e.kind)), []);
  assert.ok(server.effects().some((e) => e.kind === 'network'), 'control: the detector sees the request');
  const unknown = await launch(p, 'unknown');
  assert.deepEqual([await unknown.recent('work', 'note-dates'), await unknown.memory()], [{ status: 'unknown' }, { status: 'unknown' }]);
});

test('the authorization is for one vault as it is: paused, turned off, replaced or withdrawn, nothing is read', async () => {
  const p = await place();
  for (const v of ['work', 'garden']) p.owner('allow-recent', '--project', p.id, '--vault', v);
  assert.equal(p.source('garden').target.source, vaultSource({ type: 'remote', baseUrl: `${p.base}/garden` }));
  const key = canonicalWorkspaceKey(p.ws);
  const kept = p.read();
  p.change((c) => { c.workspaceBindings[key].alsoPaused = ['garden']; });
  assert.deepEqual(p.source('garden'), { status: 'unusable' });
  p.change((c) => { delete c.workspaceBindings[key].alsoPaused; c.disabledVaults = ['garden']; });
  assert.deepEqual(p.source('garden'), { status: 'unusable' });
  p.change((c) => { delete c.disabledVaults; c.remoteVaults[1].baseUrl += '-other'; });
  assert.deepEqual(p.source('garden'), { status: 'unavailable' });
  // Allowing the panel again covers the vault that replaced it, not its files.
  p.owner('allow', '--workspace', p.ws);
  assert.deepEqual([p.source('garden'), p.source('work').target.vault], [{ status: 'unavailable' }, 'work']);
  p.change((c) => Object.assign(c, kept));
  assert.equal(p.source('garden').target.vault, 'garden');
  assert.deepEqual(panelRecentSource(p.read(), p.id, 'garden', { installation: '22222222-2222-4222-8222-222222222222' }), { status: 'refused', reason: 'not-authorized' });
  assert.deepEqual(p.owner('revoke-recent', '--project', p.id, '--vault', 'garden').recent, ['work']);
  assert.deepEqual([p.source('garden'), p.source('work').target.vault], [{ status: 'unavailable' }, 'work']);
  p.owner('allow-recent', '--project', p.id, '--vault', 'garden');
  assert.deepEqual(p.owner('revoke-recent', '--project', p.id).recent, []);
  assert.deepEqual([p.source('garden'), p.source('work')], [{ status: 'unavailable' }, { status: 'unavailable' }]);
});

test('the family vault gives its recent notes only where it is activated, and not again by itself afterwards', async () => {
  const p = await place();
  p.answers.set(`/${FAMILY}/search/`, dates(['trip.md', DAY]));
  const activate = (on) => p.change((c) => { Object.assign(c.familyAccess, { allowWorkspaceActivation: on, activeWorkspaces: on ? [canonicalWorkspaceKey(p.ws)] : [] }); });
  const server = await launch(p, p.id);
  activate(true);
  // Activated, and not yet allowed for the panel: neither are its files.
  assert.equal(p.owner('allow-recent', '--project', p.id, '--vault', FAMILY).code, 1);
  p.owner('allow', '--workspace', p.ws);
  assert.deepEqual(await server.recent(FAMILY, 'note-dates'), { status: 'unavailable' });
  const said = p.owner('allow-recent', '--project', p.id, '--vault', FAMILY);
  assert.match(said.covers, /all the notes of that vault, its other members' included/);
  assert.deepEqual((await server.recent(FAMILY, 'note-dates')).files.map((f) => f.path), ['trip.md']);
  activate(false);
  for (const list of ['note-dates', 'router-writes']) assert.deepEqual(await server.recent(FAMILY, list), { status: 'unavailable' });
  assert.ok(!JSON.stringify(p.owner('list')).includes(FAMILY));
  p.owner('allow', '--workspace', p.ws);
  activate(true);
  p.owner('allow', '--workspace', p.ws);
  assert.deepEqual(await server.recent(FAMILY, 'note-dates'), { status: 'unavailable' });
  assert.equal(p.asked.length, 1);
});

test('withdrawing the whole project withdraws these readings, and allowing it again does not bring them back', async () => {
  const p = await place();
  const address = `${p.base}/agent`;
  p.owner('allow-recent', '--project', p.id, '--vault', 'work');
  p.owner('allow-server-memory', '--project', p.id, '--server', `${address}/`);
  const memory = () => panelMemorySource(p.read(), p.id, address, { installation: p.installation });
  const [listed] = p.owner('list').projects;
  assert.deepEqual([listed.recent, listed.serverMemory], [['work'], address]);
  p.owner('allow', '--workspace', p.ws); // renewed while they hold: kept
  assert.deepEqual([p.source('work').target.vault, memory().target.address], ['work', address]);
  // Each authorization holds by itself: given on another computer, or for the vault as it was, it is none.
  const kept = p.read();
  for (const spoil of [(q) => { q.recent[0].installation = 'other'; q.serverMemory.installation = 'other'; }, (q) => { q.recent[0].identity = 'other'; q.serverMemory.address += '/other'; }]) {
    p.change((c) => spoil(c.panelProjects.projects[p.id]));
    assert.deepEqual([p.source('work'), memory()], [{ status: 'unavailable' }, { status: 'not-allowed' }]);
    p.change((c) => Object.assign(c, structuredClone(kept)));
  }
  p.owner('revoke', '--project', p.id);
  assert.deepEqual([p.source('work').status, memory().status], ['refused', 'refused']);
  const left = p.read().panelProjects.projects[p.id];
  assert.deepEqual([left.recent, left.serverMemory], [undefined, undefined]);
  p.owner('allow', '--workspace', p.ws);
  assert.deepEqual([p.source('work'), memory()], [{ status: 'unavailable' }, { status: 'not-allowed' }]);
  // The grant lost on the way, by another family vault for instance: the same.
  p.owner('allow-recent', '--project', p.id, '--vault', 'work');
  p.owner('allow-server-memory', '--project', p.id, '--server', address);
  p.change((c) => { c.panelProjects.projects[p.id].grant = null; });
  assert.equal(p.owner('allow-server-memory', '--project', p.id, '--server', address).code, 1);
  p.owner('allow', '--workspace', p.ws);
  assert.deepEqual([p.source('work'), memory()], [{ status: 'unavailable' }, { status: 'not-allowed' }]);
});

test('the local command: a vault that may not be shown and one that does not exist get the same refusal', async () => {
  const p = await place();
  const before = fs.readFileSync(p.configPath, 'utf8');
  const said = (...args) => p.owner(...args, '--project', p.id);
  assert.match(said('allow-recent', '--vault', FAMILY).error, /not among those allowed/);
  assert.deepEqual(said('allow-recent', '--vault', FAMILY), said('allow-recent', '--vault', 'no-such-vault'));
  assert.match(said('allow-recent').error, /--vault/);
  for (const bad of ['ftp://x', 'nonsense', 'http://user:pw@x', 'http://x/?a=1']) assert.match(said('allow-server-memory', '--server', bad).error, /--server/, bad);
  assert.match(said('allow-server-memory').error, /--server/);
  assert.equal(fs.readFileSync(p.configPath, 'utf8'), before);
});

test('an authorization withdrawn while the vault answers, or given anew, gives nothing', async () => {
  const p = await place();
  p.owner('allow-recent', '--project', p.id, '--vault', 'work');
  const server = await launch(p, p.id);
  const during = (edit) => p.answers.set('/work/search/', (req, res) => { p.change(edit); dates(['a.md', DAY])(req, res); });
  const project = (c) => c.panelProjects.projects[p.id];
  during((c) => { project(c).recent[0].id = '33333333-3333-4333-8333-333333333333'; });
  assert.deepEqual(await server.recent('work', 'note-dates'), { status: 'unavailable' });
  during((c) => { delete project(c).recent; });
  assert.deepEqual(await server.recent('work', 'note-dates'), { status: 'unavailable' });
  during((c) => { project(c).grant = null; });
  p.owner('allow-recent', '--project', p.id, '--vault', 'work');
  assert.deepEqual(await server.recent('work', 'note-dates'), { status: 'refused', reason: 'not-authorized' });
  assert.equal(p.asked.length, 3);
});

// --- the server's memory --------------------------------------------------------

const GB = 1024 ** 3;
const agent = (s, extra = {}) => ({ OBSIDIAN_ROUTER_VIEW_AGENT_URL: `${s.base}/agent/`, OBSIDIAN_ROUTER_VIEW_AGENT_TOKEN: TOKEN, ...extra });
const figure = (totalBytes, availableBytes) => json({ totalBytes, availableBytes });

test('the server memory: one request with the token, used is what is not available, low under 10 %', async () => {
  const s = await serve();
  s.answers.set('/agent/memory', figure(8 * GB, 3 * GB));
  const { headers } = await (async () => {
    assert.deepEqual(undated(await readServerMemory({ env: agent(s) })), { status: 'measured', totalBytes: 8 * GB, usedBytes: 5 * GB, availableBytes: 3 * GB, low: false });
    assert.deepEqual(s.lines(), ['GET /agent/memory']);
    return s.asked[0];
  })();
  assert.deepEqual([headers['x-view-token'], headers['cache-control'], headers.authorization], [TOKEN, 'no-store', undefined]);
  for (const [available, low] of [[0, true], [99, true], [100, false], [1000, false]]) {
    s.answers.set('/agent/memory', figure(1000, available));
    const got = await readServerMemory({ env: agent(s) });
    assert.deepEqual([got.status, got.usedBytes, got.low], ['measured', 1000 - available, low], String(available));
  }
});

test('the server memory: anything but a figure of this moment is not measured, never invented', async () => {
  const s = await serve();
  const NO = { status: 'not-measured' };
  const ask = async (answer) => { s.asked.length = 0; s.answers.set('/agent/memory', answer); const r = await readServerMemory({ env: agent(s), timeoutMs: 1500 }); assert.equal(s.asked.length, 1); return r; };
  for (const [total, available] of [[0, 0], [10, 11], [-1, 0], [10, -1], ['10', 1], [10, null], [10.5, 1], [10, undefined]]) assert.deepEqual(await ask(figure(total, available)), NO, `${total} ${available}`);
  for (const status of [401, 404, 421, 503]) assert.deepEqual(await ask(json({ totalBytes: 10, availableBytes: 5 }, status)), NO);
  assert.deepEqual(await ask(json({ totalBytes: 10, availableBytes: 5 }, 200, { Age: '3' })), NO);
  assert.deepEqual(await ask(json({ totalBytes: 10, availableBytes: 5 }, 200, { 'Content-Range': 'bytes 0-9/99' })), NO);
  assert.deepEqual(await ask(json({ totalBytes: 10, availableBytes: 5 }, 307, { Location: `${s.base}/elsewhere` })), NO);
  assert.deepEqual(await ask(json('{')), NO);
  assert.deepEqual(await ask(json({ totalBytes: 10, availableBytes: 5, more: 'x'.repeat(5000) })), NO);
  assert.deepEqual(await ask((req, res) => { res.writeHead(200); res.write('{'); }), NO);
  s.asked.length = 0;
  // The delay already spent before the request: nothing is sent.
  assert.deepEqual(await readServerMemory({ env: agent(s), timeoutMs: 0 }), NO);
  assert.deepEqual(await readServerMemory({ env: {} }), { status: 'not-configured' });
  assert.deepEqual(await readServerMemory({ env: agent(s, { OBSIDIAN_ROUTER_VIEW_AGENT_TOKEN: '' }) }), NO);
  assert.deepEqual(await readServerMemory({ env: { ...agent(s), OBSIDIAN_ROUTER_VIEW_AGENT_URL: 'nonsense' } }), NO);
  assert.deepEqual(s.asked, []);
  assert.deepEqual(await readServerMemory({ env: agent({ base: 'http://127.0.0.1:1' }) }), NO);
  assert.equal(normalAddress(' HTTPS://Host.example:443/a// '), 'https://host.example/a');
});

test('the panel gives the memory of the server the person allowed, and does not say whether one is set otherwise', async () => {
  const p = await place();
  p.answers.set('/agent/memory', figure(1000, 500));
  const set = await launch(p, p.id, agent(p));
  const none = await launch(p, p.id);
  assert.deepEqual([await set.memory(), await none.memory()], [{ status: 'not-allowed' }, { status: 'not-allowed' }]);
  assert.deepEqual(p.asked, []);
  p.owner('allow-server-memory', '--project', p.id, '--server', `${p.base}/agent`);
  assert.equal((await set.memory()).usedBytes, 500);
  assert.deepEqual(await none.memory(), { status: 'not-configured' });
  const other = await launch(p, p.id, agent(p, { OBSIDIAN_ROUTER_VIEW_AGENT_URL: `${p.base}/another` }));
  assert.deepEqual(await other.memory(), { status: 'not-allowed' });
  assert.deepEqual(p.lines(), ['GET /agent/memory']);
  p.answers.set('/agent/memory', (req, res) => {
    p.change((c) => { c.panelProjects.projects[p.id].serverMemory.id = '33333333-3333-4333-8333-333333333333'; });
    figure(1000, 500)(req, res);
  });
  assert.deepEqual(await set.memory(), { status: 'not-allowed' });
  p.owner('revoke-server-memory', '--project', p.id);
  assert.deepEqual(await set.memory(), { status: 'not-allowed' });
  assert.equal(p.asked.length, 2);
});
