/**
 * The private-name check, driven as the hooks drive it: real repositories in a temporary folder, a real
 * commit and a real push to a bare repository. The names here are invented.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CHECK = path.join(root, 'scripts', 'check-private-names.mjs');

let work;
let home;
let listFile;
let count = 0;

before(() => {
  work = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'private-names-')));
  home = path.join(work, 'home');
  fs.mkdirSync(home);
  listFile = path.join(work, 'names.txt');
  fs.writeFileSync(listFile, '\uFEFF# invented names\r\n\\bzébulon\r\nquartz-lab\\.test\r\nskip-path: ^vendor/\r\n');
});
after(() => { fs.rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });

function env(extra = {}) {
  const base = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_/i.test(k)));
  return {
    ...base,
    HOME: home,
    USERPROFILE: home,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: path.join(home, 'gitconfig'),
    OBSIDIAN_ROUTER_PRIVATE_NAMES_FILE: listFile,
    ...extra,
  };
}
const check = (args, cwd, extra) => spawnSync(process.execPath, [CHECK, ...args], { cwd, env: env(extra), encoding: 'utf8' });
const tryGit = (args, cwd) => spawnSync('git', args, { cwd, env: env(), encoding: 'utf8' });
function git(args, cwd) {
  const run = tryGit(args, cwd);
  assert.equal(run.status, 0, `git ${args.join(' ')}: ${run.stderr}`);
  return run.stdout;
}
function put(repo, name, text) {
  fs.mkdirSync(path.dirname(path.join(repo, name)), { recursive: true });
  fs.writeFileSync(path.join(repo, name), text);
}
function newRepo({ hooks = false } = {}) {
  count += 1;
  const repo = path.join(work, `repo-${count}`);
  fs.mkdirSync(repo);
  git(['init', '-q', '-b', 'main'], repo);
  git(['config', 'user.name', 'Someone'], repo);
  git(['config', 'user.email', 'someone@example.com'], repo);
  put(repo, 'readme.md', 'Nothing to see.\n');
  if (hooks) {
    put(repo, 'scripts/check-private-names.mjs', fs.readFileSync(CHECK));
    // The pre-push hook runs this one too.
    put(repo, 'scripts/check-single-history.mjs', fs.readFileSync(path.join(root, 'scripts', 'check-single-history.mjs')));
    for (const hook of ['pre-commit', 'pre-push']) {
      put(repo, `.githooks/${hook}`, fs.readFileSync(path.join(root, '.githooks', hook), 'utf8').replace(/\r\n/g, '\n'));
      fs.chmodSync(path.join(repo, '.githooks', hook), 0o755);
    }
    git(['config', 'core.hooksPath', '.githooks'], repo);
  }
  git(['add', '.'], repo);
  git(['commit', '-q', '--no-verify', '-m', 'start'], repo);
  return repo;
}

test('a clean repository passes, and the number of files read is given', () => {
  const run = check([], newRepo());
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stderr, /clean: 1 file\(s\)/);
});

test('a name is found whatever its case, accents or percent-encoding, in the text and in a file name', () => {
  for (const [name, text, where] of [
    ['a.md', 'one\nask ZEBULON\n', /a\.md:2 {2}ZEBULON/],
    ['a.md', 'Zébulon\n', /a\.md:1/],
    ['a.md', 'x?n=Z%C3%A9bulon\n', /a\.md:1/],
    ['a.md', 'https://api.quartz-lab.test/x\n', /a\.md:1/],
    ['notes/zebulon.md', 'fine\n', /notes\/zebulon\.md \(file name\)/],
  ]) {
    const repo = newRepo();
    put(repo, name, text);
    git(['add', '.'], repo);
    const run = check([], repo);
    assert.equal(run.status, 1, `${name} ${text} ${run.stderr}`);
    assert.match(run.stderr, where);
  }
});

test('--staged reads what is staged, not what is on disk', () => {
  const repo = newRepo();
  put(repo, 'a.md', 'zebulon\n');
  assert.equal(check(['--staged'], repo).status, 0);
  git(['add', 'a.md'], repo);
  put(repo, 'a.md', 'clean again on disk\n');
  assert.equal(check(['--staged'], repo).status, 1);
});

test('skip-path leaves a file out, and says so', () => {
  const repo = newRepo();
  put(repo, 'vendor/a.md', 'zebulon\n');
  git(['add', '.'], repo);
  const run = check([], repo);
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stderr, /1 left out by the list/);
});

test('--dir reads a folder that is not a repository', () => {
  const folder = path.join(work, 'folder');
  put(folder, 'deep/a.md', 'zebulon\n');
  assert.equal(check(['--dir', folder], work).status, 1);
});

test('no list: skipped, and it says so. A list that cannot be used: refused', () => {
  const repo = newRepo();
  const none = check([], repo, { OBSIDIAN_ROUTER_PRIVATE_NAMES_FILE: '' });
  assert.equal(none.status, 0);
  assert.match(none.stderr, /no list on this machine: check skipped/);

  assert.equal(check([], repo, { OBSIDIAN_ROUTER_PRIVATE_NAMES_FILE: path.join(work, 'absent.txt') }).status, 2);
  for (const bad of ['# only a comment\n', 'zebulon(\n', 'zebulon|\n']) {
    const file = path.join(work, 'bad.txt');
    fs.writeFileSync(file, bad);
    assert.equal(check([], repo, { OBSIDIAN_ROUTER_PRIVATE_NAMES_FILE: file }).status, 2, bad);
  }
  put(repo, 'names.txt', 'zebulon\n');
  const inside = check([], repo, { OBSIDIAN_ROUTER_PRIVATE_NAMES_FILE: path.join(repo, 'names.txt') });
  assert.equal(inside.status, 2);
  assert.match(inside.stderr, /inside the folder being checked/);
});

test('the list in the home folder is used when no variable names one', () => {
  const folder = path.join(home, '.obsidian-mcp-router');
  put(folder, 'private-names.txt', 'zebulon\n');
  try {
    const repo = newRepo();
    put(repo, 'a.md', 'zebulon\n');
    git(['add', '.'], repo);
    assert.equal(check([], repo, { OBSIDIAN_ROUTER_PRIVATE_NAMES_FILE: '' }).status, 1);
  } finally {
    fs.rmSync(folder, { recursive: true });
  }
});

test('the pre-commit hook blocks a commit that holds a private name', () => {
  const repo = newRepo({ hooks: true });
  put(repo, 'a.md', 'zebulon\n');
  git(['add', 'a.md'], repo);
  const run = tryGit(['commit', '-q', '-m', 'add a page'], repo);
  assert.notEqual(run.status, 0);
  assert.match(run.stderr, /BLOCKED: a private name is staged/);
  assert.equal(git(['rev-list', '--count', 'HEAD'], repo).trim(), '1');
});

test('the pre-push hook reads files, messages and authors of every commit not sent yet', () => {
  const cases = {
    'a file': (repo) => { put(repo, 'a.md', 'zebulon\n'); git(['add', '.'], repo); git(['commit', '-q', '--no-verify', '-m', 'x'], repo); },
    'a file removed by a later commit': (repo) => {
      put(repo, 'a.md', 'zebulon\n'); git(['add', '.'], repo); git(['commit', '-q', '--no-verify', '-m', 'x'], repo);
      git(['rm', '-q', 'a.md'], repo); git(['commit', '-q', '--no-verify', '-m', 'y'], repo);
    },
    'a message': (repo) => git(['commit', '-q', '--no-verify', '--allow-empty', '-m', 'as Zebulon asked'], repo),
    'an author': (repo) => git(['commit', '-q', '--no-verify', '--allow-empty', '-m', 'x', '--author', 'Z <me@quartz-lab.test>'], repo),
    'a tag message': (repo) => git(['tag', '-a', 'v1', '-m', 'for zebulon'], repo),
  };
  for (const [what, make] of Object.entries(cases)) {
    const repo = newRepo({ hooks: true });
    const bare = `${repo}.git`;
    git(['init', '-q', '--bare', bare], work);
    git(['remote', 'add', 'origin', bare], repo);
    git(['push', '-q', 'origin', 'main'], repo);
    const sent = git(['for-each-ref'], bare);
    make(repo);
    const run = tryGit(['push', '-q', 'origin', 'main', '--tags'], repo);
    assert.notEqual(run.status, 0, what);
    assert.match(run.stderr, /BLOCKED: nothing was sent/, what);
    assert.equal(git(['for-each-ref'], bare), sent, `${what}: the remote must not move`);
  }
});

test('the tracked files are read as recorded, even when the copy on disk is clean or gone', () => {
  for (const change of [(f) => fs.writeFileSync(f, 'clean\n'), (f) => fs.rmSync(f)]) {
    const repo = newRepo();
    put(repo, 'a.md', 'zebulon\n');
    git(['add', '.'], repo);
    change(path.join(repo, 'a.md'));
    assert.equal(check([], repo).status, 1);
  }
  const repo = newRepo();
  put(repo, 'readme.md', 'zebulon, not staged\n');
  assert.equal(check([], repo).status, 1, 'the copy on disk is read too');
});

test('a file is read whatever its encoding', () => {
  const wide = Buffer.from('ask zébulon', 'utf16le');
  for (const [what, bytes] of Object.entries({
    'UTF-16 with a mark': Buffer.concat([Buffer.from([0xff, 0xfe]), wide]),
    'UTF-16 big-endian': Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from(wide).swap16()]),
    'UTF-16 without a mark': wide,
    'a NUL byte': Buffer.from('zebulon\0'),
    'a UTF-16 mark before plain text': Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('xx zebulon xx')]),
    'UTF-32': Buffer.concat([Buffer.from([0xff, 0xfe, 0, 0]), Buffer.from([...'zebulon'].flatMap((c) => [c.charCodeAt(0), 0, 0, 0]))]),
    'Windows-1252': Buffer.from('ask zébulon', 'latin1'),
  })) {
    const repo = newRepo();
    put(repo, 'a.txt', bytes);
    git(['add', '.'], repo);
    assert.equal(check(['--staged'], repo).status, 1, what);
  }
});

test('a UTF-16 list works; a list in another encoding is refused', () => {
  const repo = newRepo();
  put(repo, 'a.md', 'zebulon\n');
  git(['add', '.'], repo);
  const file = path.join(work, 'encoded.txt');
  const use = { OBSIDIAN_ROUTER_PRIVATE_NAMES_FILE: file };
  fs.writeFileSync(file, Buffer.from('\uFEFFzébulon\r\n', 'utf16le'));
  assert.equal(check([], repo, use).status, 1);
  fs.writeFileSync(file, Buffer.from('zebulon\r\n', 'utf16le'));
  assert.equal(check([], repo, use).status, 2);
  fs.writeFileSync(file, Buffer.from('zébulon\n', 'latin1'));
  assert.equal(check([], repo, use).status, 2);
});

test('a list named "..names.txt" inside the repository is still inside', () => {
  const repo = newRepo();
  put(repo, '..names.txt', 'zebulon\n');
  assert.equal(check([], repo, { OBSIDIAN_ROUTER_PRIVATE_NAMES_FILE: path.join(repo, '..names.txt') }).status, 2);
});

test('the script runs when it is called through a linked folder', () => {
  const link = path.join(work, 'linked-scripts');
  fs.symlinkSync(path.dirname(CHECK), link, 'junction');
  const repo = newRepo();
  put(repo, 'a.md', 'zebulon\n');
  git(['add', '.'], repo);
  const run = spawnSync(process.execPath, [path.join(link, 'check-private-names.mjs')], { cwd: repo, env: env(), encoding: 'utf8' });
  assert.equal(run.status, 1);
});

test('the name of a nested repository is read', () => {
  const repo = newRepo();
  const id = git(['rev-parse', 'HEAD'], repo).trim();
  git(['update-index', '--add', '--cacheinfo', `160000,${id},zebulon`], repo);
  assert.equal(check(['--staged'], repo).status, 1);
  assert.equal(check([], repo).status, 1);
});

test('a commit under a private identity is accepted with a warning', () => {
  const repo = newRepo({ hooks: true });
  git(['config', 'user.email', 'me@quartz-lab.test'], repo);
  put(repo, 'a.md', 'fine\n');
  git(['add', '.'], repo);
  const run = tryGit(['commit', '-q', '-m', 'x'], repo);
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stderr, /WARNING: GIT_AUTHOR_IDENT holds a private name/);
});

test('a remote moved to a new empty repository is read from the start', () => {
  const repo = newRepo({ hooks: true });
  git(['init', '-q', '--bare', `${repo}-old.git`], work);
  git(['init', '-q', '--bare', `${repo}-new.git`], work);
  git(['remote', 'add', 'origin', `${repo}-old.git`], repo);
  put(repo, 'a.md', 'zebulon\n');
  git(['add', '.'], repo);
  git(['commit', '-q', '--no-verify', '-m', 'x'], repo);
  git(['push', '-q', '--no-verify', 'origin', 'main'], repo);
  git(['remote', 'set-url', 'origin', `${repo}-new.git`], repo);
  const run = tryGit(['push', 'origin', 'main'], repo);
  assert.notEqual(run.status, 0, run.stderr);
  assert.equal(git(['for-each-ref'], `${repo}-new.git`), '');
});

test('a tag on a file, and a tag on a tag, are followed', () => {
  const file = (repo) => {
    put(repo, '../blob.txt', 'zebulon\n');
    const id = git(['hash-object', '-w', path.join(repo, '../blob.txt')], repo).trim();
    git(['tag', 'v1', id], repo);
  };
  const nested = (repo) => {
    git(['tag', '-a', 'inner', '-m', 'for zebulon'], repo);
    git(['tag', '-a', 'v1', '-m', 'fine', 'inner'], repo);
  };
  for (const make of [file, nested]) {
    const repo = newRepo({ hooks: true });
    git(['init', '-q', '--bare', `${repo}.git`], work);
    make(repo);
    const run = tryGit(['push', `${repo}.git`, 'refs/tags/v1'], repo);
    assert.notEqual(run.status, 0, run.stderr);
    // Asked directly too: the hook refuses a tag on a file for its history before reading its names.
    const refs = `refs/tags/v1 ${git(['rev-parse', 'v1'], repo).trim()} refs/tags/v1 ${'0'.repeat(40)}\n`;
    const names = spawnSync(process.execPath, [CHECK, '--pre-push', `${repo}.git`], { cwd: repo, env: env(), encoding: 'utf8', input: refs });
    assert.match(names.stderr, /private name\(s\) found/);
    assert.equal(git(['for-each-ref'], `${repo}.git`), '');
  }
});

test('a commit the remote already has is not read again', () => {
  const repo = newRepo({ hooks: true });
  const bare = `${repo}.git`;
  git(['init', '-q', '--bare', bare], work);
  git(['remote', 'add', 'origin', bare], repo);
  git(['commit', '-q', '--no-verify', '--allow-empty', '-m', 'zebulon'], repo);
  git(['push', '-q', '--no-verify', 'origin', 'main'], repo);
  git(['commit', '-q', '--no-verify', '--allow-empty', '-m', 'fine'], repo);
  const run = tryGit(['push', 'origin', 'main'], repo);
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stderr, /in 1 commit\(s\)/);
  // A new tag and a new branch on what the remote already has: git gives no remote id for them.
  git(['tag', 'v1'], repo);
  const more = tryGit(['push', 'origin', 'v1', 'main:refs/heads/other'], repo);
  assert.equal(more.status, 0, more.stderr);
  assert.match(more.stderr, /in 0 commit\(s\)/);
  const spaced = tryGit(['push', 'origin', 'HEAD@{0 seconds ago}:refs/heads/spaced'], repo);
  assert.equal(spaced.status, 0, spaced.stderr);
});
