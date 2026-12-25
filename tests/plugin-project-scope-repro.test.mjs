/**
 * Reproduction, with the REAL Claude Code CLI, of how a plugin gets a
 * `scope: project` (or `local`) entry in `installed_plugins.json`.
 *
 * One machine had 48 project-scope entries for obsidian-router beside the one
 * user install, frozen on versions 0.95.0 to 0.129.1. The router never writes
 * `installed_plugins.json` scope entries itself; what it did write, in every
 * attached workspace and in every vault cloned from the reference skeleton, was
 * `enabledPlugins["obsidian-router@…"] = true` in `<folder>/.claude/settings.json`.
 * This file proves the link: Claude Code turns that key into a project install
 * at the next session start in the folder — even when a user install exists —
 * and a git worktree of a repository that COMMITS the key gets its own entry.
 *
 * Isolation: a toy marketplace and plugin, a throwaway HOME and CLAUDE_CONFIG_DIR.
 * `claude -p` runs unauthenticated: it prints "Not logged in" and exits, but the
 * plugin reconciliation has already happened by then — which is the point.
 *
 * Unavailable is not green: without a runnable `claude` (or `git`, for the
 * worktree case) the test reports a SKIP with the reason, never a pass.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { homeSafeEnv } from './_home-safe-spawn.mjs';

const PLUGIN = 'demo@demo-mkt';
const SHELL = false; // claude and git are real executables; a shell would split paths with spaces

function probe(cmd) {
  const r = spawnSync(cmd, ['--version'], { encoding: 'utf8', shell: SHELL, timeout: 30_000 });
  return r.status === 0 ? (r.stdout || '').trim() : null;
}

const claudeVersion = probe('claude');
const gitVersion = probe('git');
const skipReason = claudeVersion ? false : 'the `claude` CLI is not runnable here — reproduction not performed';

function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
}

function makeSandbox() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-scope-repro-'));
  const home = path.join(root, 'home');
  const cfg = path.join(home, '.claude');
  fs.mkdirSync(cfg, { recursive: true });
  const mkt = path.join(root, 'mkt');
  writeJson(path.join(mkt, '.claude-plugin', 'marketplace.json'), {
    name: 'demo-mkt',
    owner: { name: 'test' },
    plugins: [{ name: 'demo', source: './plugins/demo', version: '1.0.0' }],
  });
  writeJson(path.join(mkt, 'plugins', 'demo', '.claude-plugin', 'plugin.json'), {
    name: 'demo', version: '1.0.0', description: 'toy plugin',
  });
  fs.mkdirSync(path.join(mkt, 'plugins', 'demo', 'commands'), { recursive: true });
  fs.writeFileSync(path.join(mkt, 'plugins', 'demo', 'commands', 'hi.md'), 'hi\n');
  const env = homeSafeEnv(home, { CLAUDE_CONFIG_DIR: cfg });
  const run = (args, cwd) => spawnSync('claude', args, {
    cwd, env, encoding: 'utf8', shell: SHELL, timeout: 120_000,
  });
  const entries = () => {
    const file = path.join(cfg, 'plugins', 'installed_plugins.json');
    const json = JSON.parse(fs.readFileSync(file, 'utf8'));
    return (json.plugins[PLUGIN] || []).map((e) => ({
      scope: e.scope,
      projectPath: e.projectPath ? path.resolve(e.projectPath) : null,
    }));
  };
  // Every session must END the same way, without a spawn error or a timeout:
  // a negative control proves nothing if its session died before Claude Code
  // reconciled the plugins. The positive case below, run with the same
  // environment, is what shows that sessions ending this way DO reconcile —
  // so each control is compared with it, not merely checked for "no entry".
  const outcomes = [];
  const session = (cwd) => {
    const r = run(['-p', 'reply ok', '--max-turns', '1'], cwd);
    assert.equal(r.error, undefined, `session in ${cwd} did not start: ${r.error && r.error.message}`);
    assert.equal(r.signal, null, `session in ${cwd} was killed (timeout?)`);
    outcomes.push({ cwd, status: r.status });
    return r;
  };
  return { root, cfg, mkt, run, entries, session, outcomes };
}

function realInstalledHash() {
  const file = path.join(os.homedir(), '.claude', 'plugins', 'installed_plugins.json');
  try { return fs.readFileSync(file, 'utf8'); } catch { return null; }
}

test('a project settings.json that enables the plugin creates a project install at session start, even beside a user install', { skip: skipReason, timeout: 600_000 }, (t) => {
  t.diagnostic(`claude ${claudeVersion}`);
  const before = realInstalledHash();
  const sb = makeSandbox();
  try {
    let r = sb.run(['plugin', 'marketplace', 'add', sb.mkt], sb.root);
    assert.equal(r.status, 0, `marketplace add failed: ${r.stderr}`);
    r = sb.run(['plugin', 'install', PLUGIN, '--scope', 'user'], sb.root);
    assert.equal(r.status, 0, `install --scope user failed: ${r.stderr}`);
    assert.deepEqual(sb.entries(), [{ scope: 'user', projectPath: null }]);

    // Control: a folder with no .claude settings gets nothing.
    const plain = path.join(sb.root, 'plain');
    fs.mkdirSync(plain);
    sb.session(plain);
    assert.deepEqual(sb.entries().filter((e) => e.scope !== 'user'), [], 'control folder must not get an entry');

    // The router's post-fix state: the key is gone (what `uninstall --scope project` leaves).
    const emptied = path.join(sb.root, 'emptied');
    writeJson(path.join(emptied, '.claude', 'settings.json'), { enabledPlugins: {} });
    sb.session(emptied);
    assert.deepEqual(sb.entries().filter((e) => e.scope !== 'user'), [], 'empty enabledPlugins must not create an entry');

    // The router's pre-fix write: the key in the folder's settings.json.
    const enabled = path.join(sb.root, 'enabled');
    writeJson(path.join(enabled, '.claude', 'settings.json'), { enabledPlugins: { [PLUGIN]: true } });
    // A command that is not a session does not reconcile.
    sb.run(['plugin', 'list', '--json'], enabled);
    assert.equal(sb.entries().length, 1, '`plugin list` must not create the entry');
    sb.session(enabled);
    assert.deepEqual(
      sb.entries().filter((e) => e.scope !== 'user'),
      [{ scope: 'project', projectPath: path.resolve(enabled) }],
      'a session start in a folder that enables the plugin adds a project entry',
    );
    assert.ok(sb.entries().some((e) => e.scope === 'user'), 'the user entry is still there');
    // The controls ended exactly as the session that did reconcile.
    const positive = sb.outcomes[sb.outcomes.length - 1].status;
    for (const o of sb.outcomes) {
      assert.equal(o.status, positive, `the session in ${o.cwd} ended differently (${o.status}) from the one that reconciled (${positive})`);
    }

    // settings.local.json gives a `local` entry.
    const local = path.join(sb.root, 'local');
    writeJson(path.join(local, '.claude', 'settings.local.json'), { enabledPlugins: { [PLUGIN]: true } });
    sb.session(local);
    assert.ok(
      sb.entries().some((e) => e.scope === 'local' && e.projectPath === path.resolve(local)),
      'settings.local.json adds a local entry',
    );
  } finally {
    fs.rmSync(sb.root, { recursive: true, force: true });
  }
  assert.equal(realInstalledHash(), before, 'the real installed_plugins.json must be untouched');
});

test('every git worktree of a repo that COMMITS the key gets its own project install', {
  skip: skipReason || (gitVersion ? false : 'git is not runnable here — worktree case not performed'),
  timeout: 600_000,
}, () => {
  const before = realInstalledHash();
  const sb = makeSandbox();
  try {
    assert.equal(sb.run(['plugin', 'marketplace', 'add', sb.mkt], sb.root).status, 0);
    assert.equal(sb.run(['plugin', 'install', PLUGIN, '--scope', 'user'], sb.root).status, 0);
    const repo = path.join(sb.root, 'repo');
    writeJson(path.join(repo, '.claude', 'settings.json'), { enabledPlugins: { [PLUGIN]: true } });
    const git = (args, cwd = repo) => {
      const r = spawnSync('git', ['-c', 'user.email=t@example.invalid', '-c', 'user.name=t', ...args], { cwd, encoding: 'utf8' });
      assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
    };
    git(['init', '-q']);
    git(['add', '.']);
    git(['commit', '-qm', 'init']);
    const wt = path.join(repo, '.claude', 'worktrees', 'wt1');
    git(['worktree', 'add', '-q', wt]);
    assert.ok(fs.existsSync(path.join(wt, '.claude', 'settings.json')), 'the worktree inherits the committed file');
    sb.session(wt);
    assert.deepEqual(
      sb.entries().filter((e) => e.scope !== 'user'),
      [{ scope: 'project', projectPath: path.resolve(wt) }],
      'the worktree gets its own project entry',
    );
  } finally {
    fs.rmSync(sb.root, { recursive: true, force: true });
  }
  assert.equal(realInstalledHash(), before, 'the real installed_plugins.json must be untouched');
});
