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
import os from 'node:os';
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
  return runFiles(files, { args: process.argv.slice(2) });
}

/**
 * Reporter flags for the caller's choice plus our own. Node accepts a reporter
 * without a destination only when it is alone, so the caller's gets one here.
 */
function reporterArgs(args, reportFile) {
  const count = (flag) => args.filter((a) => a === flag || a.startsWith(`${flag}=`)).length;
  const reporters = count('--test-reporter');
  const destinations = count('--test-reporter-destination');
  const theirs = [];
  if (reporters === 0) theirs.push('--test-reporter=spec');
  if (reporters <= 1 && destinations === 0) theirs.push('--test-reporter-destination=stdout');
  return [
    ...theirs,
    `--test-reporter=${new URL('./_failure-reporter.mjs', import.meta.url).href}`,
    `--test-reporter-destination=${reportFile}`,
  ];
}

/**
 * Run the files under `node --test` and return the exit code.
 *
 * Node exits 0 when the body of a `describe` throws: the suite's tests are never
 * registered, and nothing is counted as failed. So a 0 is believed only when the
 * failure report exists and is empty (see _failure-reporter.mjs).
 */
export function runFiles(files, { args = [], cwd = REPO_ROOT } = {}) {
  const reportDir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-all-'));
  const reportFile = path.join(reportDir, 'failures.json');
  try {
    const res = spawnSync(
      process.execPath,
      ['--test', ...args, ...reporterArgs(args, reportFile), ...files],
      { cwd, stdio: 'inherit' },
    );
    if (res.error) {
      console.error(res.error.message);
      return 1;
    }
    if (res.status !== 0) return res.status ?? 1;
    const problem = problemInReport(reportFile);
    if (problem === null) return 0;
    console.error(`\nnode reported success, but ${problem}`);
    return 1;
  } finally {
    fs.rmSync(reportDir, { recursive: true, force: true });
  }
}

/** What the failure report holds against a run node called a success, or null. */
export function problemInReport(reportFile) {
  let failures;
  try {
    ({ failures } = JSON.parse(fs.readFileSync(reportFile, 'utf8')));
    if (!Array.isArray(failures)) throw new Error('no list of failures in it');
  } catch (err) {
    return `its failure report cannot be read: ${err.message}`;
  }
  if (failures.length === 0) return null;
  return [
    `${failures.length} failure(s) were not counted; their tests did not run:`,
    ...failures.map((f) => `  ${f.kind} "${f.name}" (${f.file}:${f.line}): ${f.message}`),
  ].join('\n');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main();
}
