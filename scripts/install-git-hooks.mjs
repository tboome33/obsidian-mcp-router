#!/usr/bin/env node
/**
 * install-git-hooks.mjs — enable this repository's Git hooks in a clone. `npm run hooks:install`, once per
 * clone; `npm run bump` runs it again, which refreshes the copies.
 *
 * The push hook must not depend on the version that is checked out: with `core.hooksPath .githooks`, a
 * checkout of an older version takes the hook away exactly when it is needed. So the push hook and its two
 * checks are copied into the clone's own hooks folder, which no checkout touches, which every linked
 * worktree shares, and which follows the clone when its folder is renamed: an absolute `core.hooksPath`
 * would then name a folder that is gone, and Git says nothing when it finds no hook. The commit hooks stay
 * those of the version checked out: they are only called from there.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SOURCE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// A hook this installer wrote holds one of these. Any other is someone's own, and is left alone.
const OURS = /hooks:install|install-git-hooks\.mjs/;

const COPIED = {
  'pre-push': '.githooks/pre-push',
  'check-single-history.mjs': 'scripts/check-single-history.mjs',
  'check-private-names.mjs': 'scripts/check-private-names.mjs',
};
const FORWARDED = ['pre-commit', 'post-commit'];

const forward = (hook) => `#!/bin/sh
# Installed by scripts/install-git-hooks.mjs: runs the ${hook} hook of the version checked out, if it has one.
HOOK="$(git rev-parse --show-toplevel)/.githooks/${hook}"
[ -f "$HOOK" ] || exit 0
exec sh "$HOOK" "$@"
`;

function git(args, cwd, { mayFail = false } = {}) {
  const run = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true });
  if (run.error || (run.status !== 0 && !mayFail)) throw new Error(run.error?.message || run.stderr.trim());
  return run.stdout.trim();
}

/** @returns {{ folder: string, changed: boolean, before: string | null }} */
export function installHooks(root, source = SOURCE) {
  const folder = path.join(git(['rev-parse', '--path-format=absolute', '--git-common-dir'], root), 'hooks');
  const wanted = Object.fromEntries([
    ...Object.entries(COPIED).map(([name, rel]) => [name, fs.readFileSync(path.join(source, rel), 'utf8').replace(/\r\n/g, '\n')]),
    ...FORWARDED.map((hook) => [hook, forward(hook)]),
  ]);
  for (const name of ['pre-push', ...FORWARDED]) {
    const file = path.join(folder, name);
    if (fs.existsSync(file) && !OURS.test(fs.readFileSync(file, 'utf8'))) {
      throw new Error(`${file} is another hook: move it away first`);
    }
  }
  let changed = false;
  fs.mkdirSync(folder, { recursive: true });
  for (const [name, text] of Object.entries(wanted)) {
    const file = path.join(folder, name);
    if (fs.existsSync(file) && fs.readFileSync(file, 'utf8') === text) continue;
    fs.writeFileSync(file, text);
    fs.chmodSync(file, 0o755);
    changed = true;
  }
  // Without this setting, Git reads the clone's own hooks folder.
  const before = git(['config', '--local', 'core.hooksPath'], root, { mayFail: true }) || null;
  if (before) {
    git(['config', '--local', '--unset-all', 'core.hooksPath'], root);
    changed = true;
  }
  // A setting made elsewhere (for this worktree, or for the whole computer) would still win.
  const other = git(['config', 'core.hooksPath'], root, { mayFail: true });
  if (other) {
    const where = git(['config', '--show-scope', 'core.hooksPath'], root).split(/\s/)[0];
    throw new Error(`the ${where} setting core.hooksPath = ${other} still applies, so these hooks would not run`);
  }
  return { folder: folder.split(path.sep).join('/'), changed, before };
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  try {
    const { folder, changed } = installHooks(process.cwd());
    process.stdout.write(`git hooks: ${changed ? 'installed in' : 'already up to date in'} ${folder}\n`);
  } catch (err) {
    process.stderr.write(`git hooks: NOT installed: ${err.message}\n`);
    process.exitCode = 1;
  }
}
