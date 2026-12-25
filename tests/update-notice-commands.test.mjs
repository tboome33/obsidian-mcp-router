/**
 * The update notice gives the two commands that work, in the order that works.
 *
 * The hook is run for real in an isolated home. Only its network call is
 * replaced: a module loaded first answers `https.get` with a newer version.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HOOK = path.join(root, 'hooks', 'check-router-update.mjs');
const CATALOGUE = 'claude plugin marketplace update obsidian-mcp-router-marketplace';
const PLUGIN = 'claude plugin update obsidian-router@obsidian-mcp-router-marketplace';

// The one-time reinstall, in the order that keeps the plugin's data.
const REINSTALL = [
  'claude plugin uninstall obsidian-router@obsidian-mcp-router-marketplace --keep-data',
  'claude plugin marketplace remove obsidian-mcp-router-marketplace',
  'claude plugin marketplace add tboome33/obsidian-mcp-router',
  'claude plugin install obsidian-router@obsidian-mcp-router-marketplace --scope user',
];

let work;
before(() => { work = fs.mkdtempSync(path.join(os.tmpdir(), 'update-notice-')); });
after(() => { fs.rmSync(work, { recursive: true, force: true }); });

function notice(version, extraEnv = {}) {
  const home = fs.mkdtempSync(path.join(work, 'home-'));
  const stub = path.join(home, 'stub.mjs');
  fs.writeFileSync(stub, [
    "import https from 'node:https';",
    "import { EventEmitter } from 'node:events';",
    'https.get = (url, options, onResponse) => {',
    '  const req = new EventEmitter();',
    '  req.destroy = () => {};',
    '  const res = new EventEmitter();',
    '  res.statusCode = 200;',
    '  res.setEncoding = () => {};',
    '  setImmediate(() => {',
    '    onResponse(res);',
    `    res.emit('data', ${JSON.stringify(JSON.stringify({ version }))});`,
    "    res.emit('end');",
    '  });',
    '  return req;',
    '};',
  ].join('\n'));
  const env = { ...process.env, HOME: home, USERPROFILE: home, HOMEDRIVE: '', HOMEPATH: home, CLAUDE_PROJECT_DIR: home };
  for (const key of ['OBSIDIAN_ROUTER_NO_UPDATE_CHECK', 'OBSIDIAN_ROUTER_USER_ID', 'OBSIDIAN_ROUTER_AUTO_UPDATE']) delete env[key];
  Object.assign(env, extraEnv);
  const run = spawnSync(process.execPath, ['--import', pathToFileURL(stub).href, HOOK], {
    encoding: 'utf8', cwd: home, env, timeout: 20000,
  });
  assert.equal(run.status, 0, run.stderr);
  return run.stdout;
}

function assertTwoCommands(text, where) {
  const lines = text.split(/\r?\n/).map((l) => l.trim());
  const first = lines.indexOf(CATALOGUE);
  assert.notEqual(first, -1, `${where}: the catalogue command is missing`);
  assert.equal(lines[first + 1], PLUGIN, `${where}: the plugin command must follow the catalogue command`);
}

test('a newer version: the notice gives both commands, catalogue first', () => {
  const out = notice('999.0.0');
  assert.match(out, /v999\.0\.0 is available/);
  assertTwoCommands(out, 'notice');
  // A refusal sends to the guide; the notice itself never tells to remove anything.
  assert.match(out, /"may belong to somebody else", read the guide/);
  assert.doesNotMatch(out, /marketplace remove|plugin uninstall/);
  assert.doesNotMatch(out, /`\/plugin update/);
});

test('an automatic update that bails out falls back to the same two commands', () => {
  const out = notice('999.0.0', { OBSIDIAN_ROUTER_AUTO_UPDATE: 'true' });
  assert.match(out, /bailed out/);
  assertTwoCommands(out, 'fallback notice');
});

test('no newer version: no notice', () => {
  assert.equal(notice('0.0.1'), '');
});

test('the one-time reinstall: same four commands, same order, in both languages and the changelog', () => {
  const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8').replace(/\r\n/g, '\n');
  const guide = read('docs/how-to-update.md');
  const cut = guide.indexOf('# 🇫🇷 Version française');
  assert.notEqual(cut, -1);
  const sources = [['English', guide.slice(0, cut)], ['French', guide.slice(cut)], ['changelog', read('CHANGELOG.md')]];
  for (const [name, text] of sources) {
    const lines = text.split('\n');
    const at = lines.indexOf(REINSTALL[0]);
    assert.notEqual(at, -1, `${name}: the uninstall that keeps the data must come first`);
    assert.deepEqual(lines.slice(at, at + REINSTALL.length), REINSTALL, name);
    assert.equal(lines.filter((l) => l === REINSTALL[1]).length, 1, `${name}: the marketplace is removed in one place only`);
  }
  // Someone on the old version lands on the guide: the refusal is explained before the ordinary commands.
  for (const [name, text] of sources.slice(0, 2)) {
    assert.ok(text.indexOf(REINSTALL[0]) < text.indexOf(CATALOGUE), `${name}: the reinstall comes before Path A`);
    assert.match(text, /this GitHub address may belong to somebody else now/);
  }
});

test('the guide shows the notice as the hook prints it, and gives the commands in both languages', () => {
  const guide = fs.readFileSync(path.join(root, 'docs', 'how-to-update.md'), 'utf8').replace(/\r\n/g, '\n');
  const cut = guide.indexOf('# 🇫🇷 Version française');
  assert.notEqual(cut, -1);
  const refusal = notice('999.0.0').split(/\r?\n/).find((l) => l.startsWith('If the first command is refused'));
  assert.ok(refusal);
  for (const [name, part] of [['English', guide.slice(0, cut)], ['French', guide.slice(cut)]]) {
    assert.ok(part.split('\n').includes(refusal), `${name}: the sample notice`);
    const blocks = part.split(CATALOGUE).length - 1;
    assert.equal(blocks, 2, `${name}: the sample notice and Path A`);
    let rest = part;
    for (let i = 0; i < blocks; i += 1) {
      const at = rest.indexOf(CATALOGUE);
      assertTwoCommands(rest.slice(at), `${name}, block ${i + 1}`);
      rest = rest.slice(at + CATALOGUE.length);
    }
  }
});
