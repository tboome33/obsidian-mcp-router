/**
 * One history only: the pre-push hook and the CI alarm, driven for real. Real repositories in a temporary
 * folder, real pushes to a bare repository through the versioned hook.
 *
 * The first commits of the earlier history cannot be made again here, so the copy of the script used by
 * these repositories names the invented "earlier" repository instead. Nothing else in it is changed.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { EARLIER_HISTORY } from '../scripts/check-single-history.mjs';
import { installHooks } from '../scripts/install-git-hooks.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8').replace(/\r\n/g, '\n');

let work;
let home;
let earlier;
let earlierFirst;
let script;
let count = 0;

function env() {
  const base = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_/i.test(k)));
  return {
    ...base,
    HOME: home,
    USERPROFILE: home,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: path.join(home, 'gitconfig'),
    OBSIDIAN_ROUTER_PRIVATE_NAMES_FILE: '',
  };
}
const tryGit = (args, cwd) => spawnSync('git', args, { cwd, env: env(), encoding: 'utf8' });
function git(args, cwd) {
  const run = tryGit(args, cwd);
  assert.equal(run.status, 0, `git ${args.join(' ')}: ${run.stderr}`);
  return run.stdout.trim();
}
const commit = (repo, message) => git(['commit', '-q', '--no-verify', '--allow-empty', '-m', message], repo);

function newRepo(name) {
  count += 1;
  const repo = path.join(work, `${name}-${count}`);
  fs.mkdirSync(repo);
  git(['init', '-q', '-b', 'main'], repo);
  git(['config', 'user.name', 'Someone'], repo);
  git(['config', 'user.email', 'someone@example.com'], repo);
  return repo;
}
/** A repository with the versioned hook, and the bare repository it pushes to. */
function hooked() {
  const repo = newRepo('repo');
  for (const [rel, text] of [
    ['scripts/check-single-history.mjs', script],
    ['scripts/check-private-names.mjs', read('scripts/check-private-names.mjs')],
    ['.githooks/pre-push', read('.githooks/pre-push')],
  ]) {
    fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
    fs.writeFileSync(path.join(repo, rel), text);
  }
  fs.chmodSync(path.join(repo, '.githooks/pre-push'), 0o755);
  git(['config', 'core.hooksPath', '.githooks'], repo);
  git(['add', '.'], repo);
  commit(repo, `start ${count}`);
  const bare = `${repo}.git`;
  git(['init', '-q', '--bare', '-b', 'main', bare], work);
  git(['remote', 'add', 'origin', bare], repo);
  return { repo, bare };
}
const check = (repo) => spawnSync(process.execPath, [path.join(repo, 'scripts/check-single-history.mjs'), '--all'],
  { cwd: repo, env: env(), encoding: 'utf8' });

function assertRefused({ repo, bare }, args, why) {
  const before = git(['for-each-ref'], bare);
  const run = tryGit(['push', ...args], repo);
  assert.notEqual(run.status, 0, `accepted: ${args.join(' ')}`);
  assert.match(run.stderr, why);
  assert.match(run.stderr, /BLOCKED: nothing was sent/);
  assert.equal(git(['for-each-ref'], bare), before, 'the remote must not move');
}
function assertSent({ repo }, args) {
  const run = tryGit(['push', ...args], repo);
  assert.equal(run.status, 0, run.stderr);
  return run.stderr;
}

before(() => {
  work = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'single-history-')));
  home = path.join(work, 'home');
  fs.mkdirSync(home);
  earlier = newRepo('earlier');
  commit(earlier, 'the earlier first commit');
  earlierFirst = git(['rev-parse', 'HEAD'], earlier);
  commit(earlier, 'later work');
  git(['tag', '-a', 'v0.1.0', '-m', 'an earlier version'], earlier);
  script = read('scripts/check-single-history.mjs').replace(EARLIER_HISTORY[0], earlierFirst);
  assert.ok(script.includes(earlierFirst));
});
after(() => { fs.rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });

test('the usual pushes go through: the first one, a branch, a tag, a deletion', () => {
  const pair = hooked();
  assert.match(assertSent(pair, ['origin', 'main']), /the remote is empty/);
  commit(pair.repo, 'more');
  git(['tag', '-a', 'v1', '-m', 'a version'], pair.repo);
  git(['branch', 'side'], pair.repo);
  assert.match(assertSent(pair, ['origin', 'main', 'side', 'v1']), /the same as the remote/);
  assertSent(pair, ['origin', ':side']);
  assert.doesNotMatch(git(['for-each-ref'], pair.bare), /side/);
});

test('the earlier history is refused: a branch, a tag, and even on an empty remote', () => {
  for (const emptyRemote of [false, true]) {
    const pair = hooked();
    if (!emptyRemote) assertSent(pair, ['origin', 'main']);
    git(['fetch', '-q', earlier, 'main:old', 'refs/tags/v0.1.0:refs/tags/v0.1.0'], pair.repo);
    assertRefused(pair, ['origin', 'old'], /earlier history of this project/);
    assertRefused(pair, ['origin', 'v0.1.0'], /earlier history of this project/);
    // One bad reference stops the good ones sent with it.
    assertRefused(pair, ['origin', 'main:refs/heads/good', 'old'], /earlier history of this project/);
  }
});

test('the earlier history merged into a branch is refused', () => {
  const pair = hooked();
  assertSent(pair, ['origin', 'main']);
  git(['fetch', '-q', earlier, 'main'], pair.repo);
  git(['merge', '-q', '--no-verify', '--allow-unrelated-histories', '-m', 'bring it back', 'FETCH_HEAD'], pair.repo);
  assertRefused(pair, ['origin', 'main'], /earlier history of this project/);
});

test('any other separate history is refused, alone, merged, or as the first push', () => {
  const pair = hooked();
  git(['checkout', '-q', '--orphan', 'orphan'], pair.repo);
  commit(pair.repo, 'another start');
  assertRefused(pair, ['origin', 'main', 'orphan'], /separate histories/);
  git(['push', '-q', '--no-verify', 'origin', 'main'], pair.repo);
  assertRefused(pair, ['origin', 'orphan'], /they are separate histories/);
  git(['merge', '-q', '--no-verify', '--allow-unrelated-histories', '-m', 'both', 'main'], pair.repo);
  assertRefused(pair, ['origin', 'orphan'], /holds 2 separate histories/);
});

test('a local replacement does not hide where a branch comes from', () => {
  const pair = hooked();
  git(['fetch', '-q', earlier, 'main:old'], pair.repo);
  git(['replace', '--graft', 'old', 'main'], pair.repo);
  assertRefused(pair, ['origin', 'old'], /earlier history of this project/);
});

test('a grafts file does not hide where a branch comes from', () => {
  const pair = hooked();
  assertSent(pair, ['origin', 'main']);
  git(['fetch', '-q', earlier, 'main:old'], pair.repo);
  fs.writeFileSync(path.join(pair.repo, '.git/info/grafts'), `${earlierFirst} ${git(['rev-parse', 'main'], pair.repo)}\n`);
  assertRefused(pair, ['origin', 'old'], /earlier history of this project/);
});

test('installed, the hook stays when an older version is checked out, here or in a linked worktree', () => {
  const pair = hooked();
  installHooks(pair.repo, pair.repo);
  assertSent(pair, ['origin', 'main']);
  git(['fetch', '-q', earlier, 'main:old'], pair.repo);
  const linked = `${pair.repo}-linked`;
  git(['worktree', 'add', '-q', linked, 'old'], pair.repo);
  assertRefused({ repo: linked, bare: pair.bare }, ['origin', 'old'], /earlier history of this project/);
  git(['worktree', 'remove', linked], pair.repo);
  git(['checkout', '-q', 'old'], pair.repo);
  assert.equal(fs.existsSync(path.join(pair.repo, '.githooks/pre-push')), false, 'the version checked out has no hook');
  assertRefused(pair, ['origin', 'old'], /earlier history of this project/);
  // The commit hooks are those of the version checked out: none here, and the commit goes through.
  git(['commit', '-q', '--allow-empty', '-m', 'no hook to run'], pair.repo);
});

test('installed, the hook follows the clone when its folder is renamed', () => {
  const pair = hooked();
  installHooks(pair.repo, pair.repo);
  assertSent(pair, ['origin', 'main']);
  git(['fetch', '-q', earlier, 'main:old'], pair.repo);
  const renamed = `${pair.repo} renommé`;
  fs.renameSync(pair.repo, renamed);
  assertRefused({ repo: renamed, bare: pair.bare }, ['origin', 'old'], /earlier history of this project/);
});

test('the installer never says "installed" when its hooks would not run, and leaves another hook alone', () => {
  const pair = hooked();
  git(['config', 'extensions.worktreeConfig', 'true'], pair.repo);
  git(['config', '--worktree', 'core.hooksPath', '.githooks'], pair.repo);
  assert.throws(() => installHooks(pair.repo, pair.repo), /the worktree setting core\.hooksPath = \.githooks still applies/);

  const own = hooked();
  const file = path.join(own.repo, '.git/hooks/pre-push');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '#!/bin/sh\necho mine\n');
  assert.throws(() => installHooks(own.repo, own.repo), /is another hook: move it away first/);
  assert.equal(fs.readFileSync(file, 'utf8'), '#!/bin/sh\necho mine\n');
});

test('installed, the commit hooks of the version checked out still run, and still refuse', () => {
  const pair = hooked();
  installHooks(pair.repo, pair.repo);
  fs.writeFileSync(path.join(pair.repo, '.githooks/pre-commit'), '#!/bin/sh\necho "own pre-commit" >&2\nexit 1\n');
  const run = tryGit(['commit', '--allow-empty', '-m', 'x'], pair.repo);
  assert.notEqual(run.status, 0);
  assert.match(run.stderr, /own pre-commit/);
});

test('a remote that moved on is read from its address: a new branch, a fork, a separate branch beside main', () => {
  const pair = hooked();
  assertSent(pair, ['origin', 'main']);
  const other = path.join(work, 'colleague');
  git(['clone', '-q', pair.bare, other], work);
  git(['config', 'user.name', 'Other'], other);
  git(['config', 'user.email', 'other@example.com'], other);
  commit(other, 'a colleague moves main');
  git(['push', '-q', 'origin', 'main'], other);
  const refs = git(['for-each-ref'], pair.repo);
  commit(pair.repo, 'my work');
  assert.match(assertSent(pair, [pair.bare, 'main:refs/heads/mine']), /the same as the remote/);
  // The push itself may record what it sent (Git 2.56 does, 2.51 does not): that one is not the check's doing.
  const now = git(['for-each-ref'], pair.repo).split('\n').filter((line) => !line.endsWith('refs/remotes/origin/mine')).join('\n');
  assert.equal(now, refs.replace(/^\S+/, git(['rev-parse', 'HEAD'], pair.repo)), 'no reference written');

  // A documentation branch with its own start is no reason to refuse work that comes from main.
  git(['checkout', '-q', '--orphan', 'pages'], pair.repo);
  commit(pair.repo, 'pages');
  git(['push', '-q', '--no-verify', 'origin', 'pages'], pair.repo);
  git(['checkout', '-q', 'main'], pair.repo);
  commit(pair.repo, 'more');
  assertSent(pair, ['origin', 'main:refs/heads/mine-2']);
});

test('a remote that already holds the earlier history is said, and nothing more is sent to it', () => {
  const pair = hooked();
  assertSent(pair, ['origin', 'main']);
  git(['push', '-q', pair.bare, 'main:old'], earlier);
  git(['fetch', '-q', 'origin'], pair.repo);
  commit(pair.repo, 'more');
  assertRefused(pair, ['origin', 'main'], /the remote holds the earlier history/);
});

test('what cannot be checked is refused: a cut clone, a tag on a file, a remote never fetched or absent', () => {
  const pair = hooked();
  commit(pair.repo, 'second');
  assertSent(pair, ['origin', 'main']);

  const file = git(['hash-object', '-w', 'scripts/check-single-history.mjs'], pair.repo);
  git(['tag', 'a-file', file], pair.repo);
  assertRefused(pair, ['origin', 'a-file'], /does not name a commit/);

  const cut = path.join(work, 'cut');
  git(['clone', '-q', '--depth', '1', `file://${pair.bare.replace(/\\/g, '/').replace(/^(?!\/)/, '/')}`, cut], work);
  git(['config', 'core.hooksPath', '.githooks'], cut);
  assertRefused({ repo: cut, bare: pair.bare }, ['origin', 'HEAD:refs/heads/from-cut'], /git fetch --unshallow/);

  const stranger = hooked();
  assertRefused({ repo: stranger.repo, bare: pair.bare }, [pair.bare, 'main:refs/heads/x'], /they are separate histories/);
  const absent = tryGit(['push', path.join(work, 'nowhere.git'), 'main'], stranger.repo);
  assert.notEqual(absent.status, 0);
});

test('without node the push is refused, not waved through', () => {
  const hook = read('.githooks/pre-push');
  const pair = hooked();
  // The same hook, looking for a node that does not exist.
  fs.writeFileSync(path.join(pair.repo, '.githooks/pre-push'), hook.replace('command -v node ', 'command -v node-that-is-absent '));
  assertRefused(pair, ['origin', 'main'], /node not found/);
});

test('the alarm reads every branch and tag', () => {
  const pair = hooked();
  git(['branch', 'side'], pair.repo);
  git(['tag', 'v1'], pair.repo);
  const clean = check(pair.repo);
  assert.equal(clean.status, 0, clean.stderr);
  assert.match(clean.stderr, /in 3 branch\(es\) and tag\(s\)/);

  // What the CI sees after an old clone has pushed one tag: a remote branch or a tag, never a local branch.
  git(['fetch', '-q', earlier, 'refs/tags/v0.1.0:refs/tags/v0.1.0'], pair.repo);
  const tagged = check(pair.repo);
  assert.equal(tagged.status, 1);
  assert.match(tagged.stderr, /refs\/tags\/v0\.1\.0 holds the earlier history/);
  git(['tag', '-d', 'v0.1.0'], pair.repo);

  git(['update-ref', 'refs/remotes/origin/old', git(['commit-tree', '-m', 'alone', 'HEAD^{tree}'], pair.repo)], pair.repo);
  const branch = check(pair.repo);
  assert.equal(branch.status, 1);
  assert.match(branch.stderr, /1 reference\(s\) start from [0-9a-f]{9}: refs\/remotes\/origin\/old/);
});

test('the alarm runs on a schedule, with the whole history', () => {
  const workflow = read('.github/workflows/single-history.yml');
  // A push from an old branch runs that branch's own workflow files: only the schedule sees it.
  assert.match(workflow, /^ {2}schedule:\n {4}- cron: '[^']+'$/m);
  assert.match(workflow, /^ {2}push:$/m);
  assert.match(workflow, /^ {10}fetch-depth: 0$/m);
  assert.match(workflow, /^ {8}run: node scripts\/check-single-history\.mjs --all$/m);
});
