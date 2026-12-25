#!/usr/bin/env node
/**
 * check-single-history.mjs — refuse a second history in this repository.
 *
 * This repository started anew at v0.141.0, with one first commit. The earlier history is under another
 * licence and must not come back: once a commit is on a public repository, deleting the branch does not
 * take it back. A clone of the earlier repository that still points here would be enough.
 *
 *   node scripts/check-single-history.mjs --pre-push <address>   what a push would send (refs on stdin)
 *   node scripts/check-single-history.mjs --all                  every branch and tag of this clone (CI)
 *
 * The rule: everything descends from one and the same first commit, and that commit is not one of the
 * earlier history's. Before a push, the first commit is compared with the one the remote already has.
 *
 * What it cannot see: old files copied into a new commit. It reads the history, not the content.
 *
 * Exit: 0 one history · 1 refused · 2 could not check (a push is then refused too).
 */
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

/** The first commits of the earlier history. It has two: another repository was merged into it. */
export const EARLIER_HISTORY = Object.freeze([
  '83e11be51b3cc575b4aaa0ec55c3f0685148dc57',
  'ca52275ee8caa5dcff7e5b5ef7c9d48b4f0df4b4',
]);

const ZERO = /^0+$/;

class CannotCheck extends Error {}
class Refused extends Error {}

const short = (id) => id.slice(0, 9);

// Neither a local replacement nor a grafts file may hide where a commit really comes from.
function git(args, cwd, input) {
  const run = spawnSync('git', ['--no-replace-objects', ...args], {
    cwd, input, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, windowsHide: true,
    env: { ...process.env, GIT_GRAFT_FILE: '/dev/null' },
  });
  if (run.error || run.status !== 0) {
    throw new CannotCheck(`git ${args[0]} failed: ${run.error?.message || run.stderr.trim()}`);
  }
  return run.stdout;
}

const lines = (text) => text.split(/\r?\n/).filter(Boolean);

/** For each id, the commit it leads to (through a tag), or null: absent from this clone, or not a commit. */
function commitsOf(ids, cwd) {
  if (ids.length === 0) return [];
  const answers = lines(git(['cat-file', '--batch-check'], cwd, `${ids.map((id) => `${id}^{commit}`).join('\n')}\n`));
  return answers.map((answer) => answer.match(/^([0-9a-f]+) commit /)?.[1] ?? null);
}

function firstCommits(commits, cwd) {
  if (commits.length === 0) return [];
  return lines(git(['rev-list', '--max-parents=0', '--stdin'], cwd, `${commits.join('\n')}\n`)).sort();
}

function refuseShallow(cwd) {
  // Cut short, a history shows a first commit that is not the real one.
  if (git(['rev-parse', '--is-shallow-repository'], cwd).trim() !== 'false') {
    throw new CannotCheck('this clone does not hold the whole history: run `git fetch --unshallow` first');
  }
}

function refuseEarlier(what, first, earlier) {
  const old = first.find((id) => earlier.includes(id));
  if (old) throw new Refused(`${what} holds the earlier history of this project (first commit ${short(old)})`);
}

/** The one first commit of what is named, or a refusal that says why. */
function theFirstCommit(what, commits, cwd, earlier) {
  const first = firstCommits(commits, cwd);
  refuseEarlier(what, first, earlier);
  if (first.length !== 1) {
    throw new Refused(`${what} holds ${first.length} separate histories (first commits ${first.map(short).join(', ')})`);
  }
  return first[0];
}

/** The first commits of what the remote has. When this clone does not hold all of it, and what it holds does
 *  not answer the question, the rest is fetched from that same address, without writing any reference. */
function firstCommitsThere(there, first, cwd, address) {
  const known = () => commitsOf(there.map(([id]) => id), cwd);
  let commits = known();
  const missing = () => there.filter((_, i) => !commits[i]).map(([, ref]) => ref);
  let theirs = firstCommits(commits.filter(Boolean), cwd);
  if (!theirs.includes(first) && missing().length > 0) {
    // main first: it answers in one go. The others only if it does not.
    const main = missing().filter((ref) => ref === 'refs/heads/main');
    for (const wanted of [main, missing()]) {
      if (wanted.length === 0 || theirs.includes(first)) continue;
      git(['fetch', '--quiet', '--no-tags', '--no-write-fetch-head', '--stdin', '--', address], cwd, `${wanted.join('\n')}\n`);
      commits = known();
      theirs = firstCommits(commits.filter(Boolean), cwd);
    }
    refuseShallow(cwd);
  }
  return theirs;
}

function checkPush(cwd, address, input, earlier) {
  // The last three fields: the first one, the local reference, may hold spaces.
  const sent = lines(input).map((line) => line.split(' ').slice(-3)).filter(([id]) => !ZERO.test(id));
  if (sent.length === 0) return 'nothing is sent';
  refuseShallow(cwd);

  const commits = commitsOf(sent.map(([id]) => id), cwd);
  let first = null;
  sent.forEach(([, ref], i) => {
    if (!commits[i]) throw new Refused(`${ref} does not name a commit`);
    const own = theFirstCommit(ref, [commits[i]], cwd, earlier);
    if (first && own !== first) throw new Refused(`the references sent come from separate histories (${short(first)}, ${short(own)})`);
    first = own;
  });

  // What the remote has is asked of the remote itself: the local copies of its branches outlive a change of address.
  const there = lines(git(['ls-remote', '--heads', '--tags', '--', address], cwd))
    .map((line) => line.split('\t')).filter(([, ref]) => !ref.endsWith('^{}'));
  if (there.length === 0) return `one history (first commit ${short(first)}); the remote is empty`;
  const theirs = firstCommitsThere(there, first, cwd, address);
  if (theirs.length === 0) throw new CannotCheck('nothing the remote has could be read');
  refuseEarlier('the remote', theirs, earlier);
  if (!theirs.includes(first)) {
    throw new Refused(`the push starts from ${short(first)}, the remote from ${theirs.map(short).join(', ')}: they are separate histories`);
  }
  return `one history (first commit ${short(first)}), the same as the remote`;
}

function checkAll(cwd, earlier) {
  refuseShallow(cwd);
  const refs = lines(git(['for-each-ref', '--format=%(objectname) %(refname)', 'refs/heads', 'refs/remotes', 'refs/tags'], cwd))
    .map((line) => [line.slice(0, line.indexOf(' ')), line.slice(line.indexOf(' ') + 1)]);
  const commits = commitsOf(refs.map(([id]) => id), cwd);
  if (commits.filter(Boolean).length === 0) throw new CannotCheck('no branch or tag to read');
  const wrong = [];
  const byFirst = new Map();
  refs.forEach(([, ref], i) => {
    if (!commits[i]) { wrong.push(`${ref} does not name a commit`); return; }
    try {
      const first = theFirstCommit(ref, [commits[i]], cwd, earlier);
      byFirst.set(first, [...(byFirst.get(first) ?? []), ref]);
    } catch (err) {
      if (!(err instanceof Refused)) throw err;
      wrong.push(err.message);
    }
  });
  if (byFirst.size > 1) {
    for (const [first, names] of byFirst) wrong.push(`${names.length} reference(s) start from ${short(first)}: ${names.slice(0, 5).join(', ')}`);
  }
  if (wrong.length > 0) throw new Refused(wrong.join('\n  '));
  return `one history (first commit ${short([...byFirst.keys()][0])}) in ${refs.length} branch(es) and tag(s)`;
}

export function main(argv = process.argv.slice(2), { cwd = process.cwd(), earlier = EARLIER_HISTORY } = {}) {
  const say = (s) => process.stderr.write(`[single-history] ${s}\n`);
  try {
    const [mode, address] = argv;
    if (mode === '--pre-push' && argv.length === 2) say(`${checkPush(cwd, address, fs.readFileSync(0, 'utf8'), earlier)}.`);
    else if (mode === '--all' && argv.length === 1) say(`${checkAll(cwd, earlier)}.`);
    else throw new CannotCheck('usage: check-single-history.mjs --pre-push <address> | --all');
    return 0;
  } catch (err) {
    say(err instanceof Refused ? `REFUSED: ${err.message}` : `could not check: ${err.message}`);
    return err instanceof Refused ? 1 : 2;
  }
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main();
}
