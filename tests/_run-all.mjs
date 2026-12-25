#!/usr/bin/env node
// `npm test` — runs every file listed in tests/test-files.txt under `node --test`.
//
// Why a runner instead of the list inline in package.json: npm runs a script
// through cmd.exe on Windows, and cmd.exe refuses a command line longer than
// 8191 characters. The inline list reached 8095 characters in December 2026,
// and the next branch that added two test files broke `npm test` on Windows
// with "La ligne de commande est trop longue". Here node is spawned directly
// with an argument array, so only the CreateProcess limit (32767) applies,
// and the list is one path per line, which also merges more cleanly.
//
// Shell globs are not an option: Node 20.19.0, the floor CI runs, has no glob
// support for `--test`, and cmd.exe does not expand them.
//
// Extra arguments are passed to node before the file list, for example
// `npm test -- --test-name-pattern=budget`.
//
// The guards that find "dark" tests (a file on disk that is not listed)
// read the same list through readTestList(), so the list stays the single
// source of truth for what CI runs.
//
// It lives in tests/, not scripts/: it is test tooling, and scripts/ ships in
// the package and the .mcpb bundle, where the subprocess-env guard requires
// every spawn to filter its environment. This one must not — the suite needs
// the developer's or CI's whole environment, as it had when npm ran it.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const TEST_LIST = 'tests/test-files.txt';

/** The listed test files, repository-relative with forward slashes, in file order. */
export function readTestList(root = REPO_ROOT) {
  return fs
    .readFileSync(path.join(root, TEST_LIST), 'utf8')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'));
}

function main() {
  const files = readTestList();
  if (files.length === 0) {
    console.error(`${TEST_LIST} lists no test file`);
    return 1;
  }
  const missing = files.filter((f) => !fs.existsSync(path.join(REPO_ROOT, f)));
  if (missing.length) {
    console.error(`listed in ${TEST_LIST} but absent from disk:\n  ${missing.join('\n  ')}`);
    return 1;
  }
  const res = spawnSync(process.execPath, ['--test', ...process.argv.slice(2), ...files], {
    cwd: REPO_ROOT,
    stdio: 'inherit',
  });
  if (res.error) {
    console.error(res.error.message);
    return 1;
  }
  return res.status ?? 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main();
}
