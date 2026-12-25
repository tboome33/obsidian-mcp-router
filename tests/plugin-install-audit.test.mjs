/**
 * plugin-install-audit — the read-only diagnosis behind
 * `obsidian-mcp-router --plugin-installs` and meta-status's "redundant installs".
 *
 * Every fixture lives in a mkdtemp directory: a fake Claude config directory
 * holding installed_plugins.json, and real folders (or missing ones) for the
 * folder installs. The audit must never write: each test hashes the config
 * directory before and after.
 */
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  auditPluginInstalls,
  formatPluginInstallAudit,
  claudeConfigDir,
  cleanupPowerShellLine,
  ROUTER_PLUGIN_KEY as KEY,
} from '../src/helpers/plugin-install-audit.mjs';
import { spawnSyncHomeSafe } from './_home-safe-spawn.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let work;
before(() => { work = fs.mkdtempSync(path.join(os.tmpdir(), 'plugin-audit-')); });
after(() => fs.rmSync(work, { recursive: true, force: true }));

function treeHash(dir) {
  const h = crypto.createHash('sha256');
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const p = path.join(d, e.name);
      h.update(p);
      if (e.isDirectory()) walk(p); else h.update(fs.readFileSync(p));
    }
  };
  walk(dir);
  return h.digest('hex');
}

function scenario(name, { entries, userSettings = null }) {
  const root = path.join(work, name);
  const configDir = path.join(root, 'config');
  fs.mkdirSync(path.join(configDir, 'plugins'), { recursive: true });
  fs.writeFileSync(path.join(configDir, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { [KEY]: entries(root) } }));
  if (userSettings !== null) {
    fs.writeFileSync(path.join(configDir, 'settings.json'), typeof userSettings === 'string' ? userSettings : JSON.stringify(userSettings));
  }
  return { root, configDir };
}

function folder(root, name, settings = null, local = null) {
  const p = path.join(root, name);
  fs.mkdirSync(path.join(p, '.claude'), { recursive: true });
  if (settings) fs.writeFileSync(path.join(p, '.claude', 'settings.json'), JSON.stringify(settings));
  if (local) fs.writeFileSync(path.join(p, '.claude', 'settings.local.json'), JSON.stringify(local));
  return p;
}

// A user install's copy is a real directory: the audit counts the user
// install as the folders' fallback only when its copy is on disk.
function cacheDir(v) {
  const d = path.join(work, 'cache', v);
  fs.mkdirSync(d, { recursive: true });
  return d;
}
const user = (v = '0.130.0') => ({ scope: 'user', installPath: cacheDir(v), version: v });
const proj = (p, v, scope = 'project') => ({ scope, projectPath: p, installPath: `/cache/${v}`, version: v });

// The whole scenario is hashed — the config directory AND the folders whose
// settings the audit reads.
function audit(sc, extra = {}) {
  const before = treeHash(sc.root);
  const a = auditPluginInstalls({ configDir: sc.configDir, gitTracked: () => false, ...extra });
  assert.equal(treeHash(sc.root), before, 'the audit wrote nothing');
  return a;
}

describe('auditPluginInstalls', () => {
  test('one user install, no folder install: healthy', () => {
    const sc = scenario('clean', { entries: () => [user()] });
    const a = audit(sc);
    assert.equal(a.healthy, true);
    assert.equal(a.total, 1);
    assert.deepEqual(a.cleanup, []);
    assert.match(formatPluginInstallAudit(a), /OK — one user install/);
  });

  test('a real machine\'s shape: folder installs beside the user install, a worktree, a folder not found, diverging versions', () => {
    const sc = scenario('fleet', {
      entries: (root) => {
        const a = folder(root, 'projA', { enabledPlugins: { [KEY]: true } });
        const wt = folder(root, path.join('projA', '.claude', 'worktrees', 'wt1'));
        fs.writeFileSync(path.join(wt, '.git'), 'gitdir: elsewhere'); // a linked worktree's .git is a FILE
        const b = folder(root, 'projB', null, { enabledPlugins: { [KEY]: true } });
        return [proj(a, '0.130.0'), user(), proj(wt, '0.95.0'), proj(b, '0.120.0', 'local'), proj(path.join(root, 'gone'), '0.115.2')];
      },
    });
    const a = audit(sc, { gitTracked: (f) => f.includes('projA') });
    assert.equal(a.healthy, false);
    assert.equal(a.total, 5);
    assert.equal(a.folders.length, 4);
    assert.equal(a.redundant.length, 3, 'the three found folders are redundant with the active user install');
    assert.equal(a.notFound.length, 1);
    assert.equal(a.worktrees.length, 1);
    assert.deepEqual(a.versions, ['0.95.0', '0.115.2', '0.120.0', '0.130.0'], 'sorted as versions, not as strings');
    assert.equal(a.divergent, true);
    assert.equal(a.behind, 3);
    // One command per found folder, its own scope, --keep-data always; none for the missing folder.
    assert.equal(a.cleanup.length, 3);
    for (const c of a.cleanup) assert.match(c.run, /--keep-data$/);
    assert.ok(a.cleanup.some((c) => / --scope local --keep-data$/.test(c.run)), 'a local entry is removed as local');
    assert.ok(!a.cleanup.some((c) => c.cwd.endsWith('gone')), 'no command for a folder not found');
    // What re-creates entries: projA's tracked settings.json.
    const projA = a.folders.find((f) => f.projectPath.endsWith('projA'));
    assert.deepEqual(projA.enablingFiles.map((x) => x.tracked), [true]);
    const text = formatPluginInstallAudit(a);
    assert.match(text, /tracked by git: every new worktree re-creates an entry/);
    assert.match(text, /FOLDER NOT FOUND/);
    assert.match(text, /Keep --keep-data/);
    assert.match(text, /editing installed_plugins\.json by hand, after copying that file to a dated backup/);
  });

  test('a folder that turns the plugin off is its choice: never redundant, no command', () => {
    const sc = scenario('optout', {
      entries: (root) => [user(), proj(folder(root, 'p', { enabledPlugins: { [KEY]: false } }, { enabledPlugins: { [KEY]: true } }), '0.120.0', 'local')],
    });
    const a = audit(sc);
    assert.equal(a.redundant.length, 0);
    assert.deepEqual(a.cleanup, []);
    assert.equal(a.folders[0].optedOut, true);
    assert.match(formatPluginInstallAudit(a), /its choice, left alone/);
  });

  test('no user install: no removal is proposed — the folder installs are what loads the plugin', () => {
    const sc = scenario('nouser', { entries: (root) => [proj(folder(root, 'p', { enabledPlugins: { [KEY]: true } }), '0.120.0')] });
    const a = audit(sc);
    assert.equal(a.user, null);
    assert.deepEqual(a.cleanup, []);
    assert.equal(a.redundant.length, 0);
    const text = formatPluginInstallAudit(a);
    assert.match(text, new RegExp(`claude plugin install ${KEY} --scope user`));
    assert.match(text, /no removal is proposed until then/);
  });

  test('a user install turned off in the user settings: no removal proposed', () => {
    const sc = scenario('userOff', {
      entries: (root) => [user(), proj(folder(root, 'p'), '0.120.0')],
      userSettings: { enabledPlugins: { [KEY]: false } },
    });
    const a = audit(sc);
    assert.equal(a.user.active, false);
    assert.deepEqual(a.cleanup, []);
    assert.equal(a.user.inactive, 'disabled');
    assert.match(formatPluginInstallAudit(a), /turned off in your user settings/);
  });

  test('a user install whose copy is missing on disk is no fallback: no removal proposed', () => {
    const sc = scenario('userGone', {
      entries: (root) => [{ scope: 'user', installPath: path.join(root, 'no-such-copy'), version: '0.130.0' }, proj(folder(root, 'p'), '0.120.0')],
    });
    const a = audit(sc);
    assert.equal(a.user.active, false);
    assert.equal(a.user.inactive, 'copy-missing');
    assert.deepEqual(a.cleanup, []);
    assert.equal(a.redundant.length, 0);
    assert.equal(a.healthy, false);
    assert.match(formatPluginInstallAudit(a), /copy is missing on disk/);
  });

  test('user settings that cannot be read: the user install is not counted, no removal proposed', () => {
    const sc = scenario('userUnreadable', {
      entries: (root) => [user(), proj(folder(root, 'p'), '0.120.0')],
      userSettings: '{not json',
    });
    const a = audit(sc);
    assert.equal(a.user.inactive, 'settings-unreadable');
    assert.deepEqual(a.cleanup, []);
  });

  test('two user rows: ambiguous, no removal proposed', () => {
    const sc = scenario('userTwice', { entries: (root) => [user(), user('0.129.0'), proj(folder(root, 'p'), '0.120.0')] });
    const a = audit(sc);
    assert.equal(a.user.inactive, 'ambiguous');
    assert.deepEqual(a.cleanup, []);
  });

  test('an array row with no scope is not taken for the user install, and never removed', () => {
    const sc = scenario('noScope', {
      entries: (root) => [{ installPath: cacheDir('0.130.0'), version: '0.130.0', projectPath: folder(root, 'p') }],
    });
    const a = audit(sc);
    assert.equal(a.user, null, 'no user install is inferred from a row with no scope');
    assert.equal(a.folders[0].scope, 'unknown');
    assert.deepEqual(a.cleanup, []);
    assert.match(formatPluginInstallAudit(a), /no scope recorded/);
  });

  test('a folder whose settings cannot be read gets no command', () => {
    const sc = scenario('folderUnreadable', {
      entries: (root) => {
        const p = folder(root, 'p');
        fs.writeFileSync(path.join(p, '.claude', 'settings.json'), '{broken');
        return [user(), proj(p, '0.120.0')];
      },
    });
    const a = audit(sc);
    assert.equal(a.folders[0].settingUnreadable, true);
    assert.deepEqual(a.cleanup, []);
    assert.equal(a.redundant.length, 0);
  });

  test('missing or unreadable installed_plugins.json is reported, not thrown', () => {
    const empty = path.join(work, 'empty-config');
    fs.mkdirSync(empty, { recursive: true });
    assert.equal(auditPluginInstalls({ configDir: empty }).error, 'missing');
    const bad = path.join(work, 'bad-config');
    fs.mkdirSync(path.join(bad, 'plugins'), { recursive: true });
    fs.writeFileSync(path.join(bad, 'plugins', 'installed_plugins.json'), '{not json');
    const a = auditPluginInstalls({ configDir: bad });
    assert.equal(a.error, 'unreadable');
    assert.equal(a.healthy, false);
  });
});

describe('helpers', () => {
  test('claudeConfigDir follows CLAUDE_CONFIG_DIR, else <home>/.claude', () => {
    assert.equal(claudeConfigDir({ homeDir: '/h', env: {} }), path.join('/h', '.claude'));
    assert.equal(claudeConfigDir({ homeDir: '/h', env: { CLAUDE_CONFIG_DIR: '  ' } }), path.join('/h', '.claude'));
    assert.equal(claudeConfigDir({ homeDir: '/h', env: { CLAUDE_CONFIG_DIR: '/cfg' } }), path.resolve('/cfg'));
  });

  test('the PowerShell line chains with && (a failed Set-Location must stop the uninstall) and quotes the path literally', () => {
    const line = cleanupPowerShellLine("C:\\it's here", KEY, 'project');
    assert.equal(line, `Set-Location -LiteralPath 'C:\\it''s here' && claude plugin uninstall ${KEY} --scope project --keep-data`);
    assert.doesNotMatch(line, /;/);
  });

  test('typographic single quotes are doubled too — PowerShell reads them as quotes', () => {
    const rsq = String.fromCharCode(0x2019);
    const lsq = String.fromCharCode(0x2018);
    const line = cleanupPowerShellLine(`C:\\l${rsq}été ${lsq}x`, KEY, 'project');
    assert.equal(line, `Set-Location -LiteralPath 'C:\\l${rsq}${rsq}été ${lsq}${lsq}x' && claude plugin uninstall ${KEY} --scope project --keep-data`);
  });

  test('no line for a relative path or a path with a control character', () => {
    assert.equal(cleanupPowerShellLine('relative\\dir', KEY, 'project'), null);
    assert.equal(cleanupPowerShellLine(path.resolve('/x') + String.fromCharCode(10) + 'y', KEY, 'project'), null);
    assert.equal(cleanupPowerShellLine('', KEY, 'project'), null);
  });
});

describe('obsidian-mcp-router --plugin-installs (CLI)', () => {
  const BIN = path.join(REPO, 'bin', 'obsidian-mcp-router.mjs');
  test('exit 0 on a clean install, 1 when there is something to report; --json parses; writes nothing', () => {
    const home = path.join(work, 'cli-home');
    const cfg = path.join(home, '.claude');
    fs.mkdirSync(path.join(cfg, 'plugins'), { recursive: true });
    const file = path.join(cfg, 'plugins', 'installed_plugins.json');
    fs.writeFileSync(file, JSON.stringify({ version: 2, plugins: { [KEY]: [user()] } }));
    let r = spawnSyncHomeSafe(process.execPath, [BIN, '--plugin-installs'], { homeDir: home, env: { CLAUDE_CONFIG_DIR: '' } });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /OK — one user install/);

    const p = folder(work, 'cli-proj', { enabledPlugins: { [KEY]: true } });
    fs.writeFileSync(file, JSON.stringify({ version: 2, plugins: { [KEY]: [user(), proj(p, '0.100.0')] } }));
    const before = treeHash(cfg);
    r = spawnSyncHomeSafe(process.execPath, [BIN, '--plugin-installs', '--json'], { homeDir: home, env: { CLAUDE_CONFIG_DIR: '' } });
    assert.equal(r.status, 1, r.stdout + r.stderr);
    const json = JSON.parse(r.stdout);
    assert.equal(json.folders.length, 1);
    assert.equal(json.cleanup.length, 1);
    assert.equal(treeHash(cfg), before, 'the CLI wrote nothing');
  });

  test('through the published bin, CLAUDE_CONFIG_DIR picks the profile audited', () => {
    // The default profile: user + a folder install (one cleanup line). The
    // selected profile: the same folder install and NO user install — there,
    // removing the folder install would remove the only one.
    const home = path.join(work, 'cli-profiles');
    const p = folder(home, 'proj', { enabledPlugins: { [KEY]: true } });
    const defaultCfg = path.join(home, '.claude');
    fs.mkdirSync(path.join(defaultCfg, 'plugins'), { recursive: true });
    fs.writeFileSync(path.join(defaultCfg, 'plugins', 'installed_plugins.json'),
      JSON.stringify({ version: 2, plugins: { [KEY]: [user(), proj(p, '0.100.0')] } }));
    const selected = path.join(home, 'other-profile');
    fs.mkdirSync(path.join(selected, 'plugins'), { recursive: true });
    fs.writeFileSync(path.join(selected, 'plugins', 'installed_plugins.json'),
      JSON.stringify({ version: 2, plugins: { [KEY]: [proj(p, '0.100.0')] } }));
    const before = treeHash(home);
    const r = spawnSyncHomeSafe(process.execPath, [BIN, '--plugin-installs', '--json'], { homeDir: home, env: { CLAUDE_CONFIG_DIR: selected } });
    assert.equal(r.status, 1, r.stdout + r.stderr);
    const json = JSON.parse(r.stdout);
    assert.equal(path.resolve(json.configDir), path.resolve(selected), 'the selected profile is the one audited');
    assert.equal(json.user, null);
    assert.deepEqual(json.cleanup, [], 'no removal of what is, in that profile, the only install');
    assert.equal(treeHash(home), before, 'the CLI wrote nothing, in either profile or the folder');
  });
});
