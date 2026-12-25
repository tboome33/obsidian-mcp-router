/**
 * file-lock.mjs — mutual exclusion between PROCESSES, via a directory rename.
 *
 * ---------------------------------------------------------------------------
 * WHY THIS MOVED HERE
 * ---------------------------------------------------------------------------
 * This lock was written for the dependency bootstrapper, where two Claude Code
 * sessions starting at once must not run `npm install` over each other. The
 * Codex review of 2026-09-03 found the same need one floor down, in the config
 * writer, and the honest answer to "we need that lock too" is to move the one
 * that exists rather than write a second one that will drift from it.
 *
 * ---------------------------------------------------------------------------
 * WHAT IT IS FOR, AND WHAT ATOMIC WRITES DO NOT DO
 * ---------------------------------------------------------------------------
 * `writeFileAtomicSync` guarantees that a READER never sees half a file. It
 * guarantees nothing at all about two WRITERS:
 *
 *     A reads the config          {}
 *     B reads the config          {}
 *     B computes and writes       { bindings: { b } }
 *     A computes and writes       { bindings: { a } }     ← B is gone
 *
 * Both writes were atomic. The update was still lost, and the file this
 * happens to holds the vault registry and every vault's API key, so "lost
 * update" can mean a key somebody added thirty seconds ago. Only something
 * that makes the whole read-modify-write exclusive closes that, and that is
 * this.
 *
 * ---------------------------------------------------------------------------
 * HOW IT IS TAKEN: BUILT ASIDE, THEN RENAMED INTO PLACE
 * ---------------------------------------------------------------------------
 * The lock is a directory holding an `owner` file. It is built under a private
 * name, stamped with a random token, and only then renamed to the lock path. A
 * rename onto an existing, NON-EMPTY directory fails, atomically, on every
 * platform this project targets, so exactly one contender gets the path — and
 * nobody ever sees a lock that does not say whose it is. (It used to be a bare
 * `mkdir` stamped afterwards. A process suspended or failing between the two
 * could stamp, or clean up, a directory that had become somebody else's.)
 *
 * ---------------------------------------------------------------------------
 * HOW IT IS TAKEN AWAY: RENAMED, NEVER DELETED IN PLACE
 * ---------------------------------------------------------------------------
 * A lock left behind by a process that died holding it has to be reaped, or
 * every future write hangs forever. But "judge, then delete" is two steps, and
 * the lock can change hands between them: B and C both judge A's lock stale; B
 * removes it and takes its own; C, one step behind, removes B's. Two writers.
 * The same gap sits between a release's token check and its removal.
 *
 * So the lock is RENAMED to a tombstone whose name derives from the token that
 * was judged (`tombstoneFor`). The first process to take A's lock away creates
 * A's tombstone; whoever still wants to take A's lock away afterwards fails on
 * it, whatever now sits at the lock path. That is the compare-and-delete the
 * filesystem does not offer directly.
 *
 * It holds only while the tombstone EXISTS, so a tombstone is kept whenever
 * somebody may have judged that lock stale: after every reap, and after a
 * release that came later than the threshold. An ordinary release, younger
 * than the threshold, deletes its own at once. What stays behind is one tiny
 * directory per crashed or overdue holder, beside the lock, and nothing here
 * purges them: purging by age would reopen the gap.
 *
 * WHAT IS STILL NOT CLAIMED. A live holder suspended past the threshold is
 * reaped, and if it then resumes it finishes its write believing it holds the
 * lock: a lease can expire, this only guarantees that the expiry has a single
 * heir. The threshold counts from when the lock was BUILT, at most a quarter of
 * it before the lock was put in place, so a holder is sure of three quarters.
 * The reasoning also assumes the processes agree on `staleMs` for a
 * given path (each caller family uses one constant) and a clock that is not
 * set back in between. And it covers processes running THIS version: an older
 * router creates its lock before stamping it and deletes in place, so while
 * the two run side by side the old gaps remain between them.
 *
 * Node builtins only: this sits on the start-up path of the binary.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { normalizePathForCompare } from './vault-path-identity.mjs';

/** How long to wait for a holder before giving up. */
export const LOCK_WAIT_MS = 10_000;
/** How often to retry while waiting. */
export const LOCK_POLL_MS = 50;
/** After this, a lock is assumed to belong to a process that died holding it. */
export const LOCK_STALE_MS = 60_000;

const OWNER_FILE = 'owner';

/**
 * Exclusive lock between processes. Returns a release function, or null when the
 * lock could not be taken within `waitMs` because SOMEBODY ELSE HOLDS IT.
 *
 * Throws — rather than returning null — when the lock cannot be taken for any
 * OTHER reason (an unwritable temp directory, a missing parent). Those are not
 * contention, and a caller that reported them as "another process is writing"
 * would send the user to look for a process that does not exist. Found by
 * round 2 of the Codex review, 2026-09-03.
 *
 * Returning null on contention rather than throwing is deliberate: every
 * caller has a sensible thing to do when it cannot take the lock, and that
 * thing differs. The bootstrapper re-probes (the holder has very likely just
 * installed on its behalf); the config writer refuses the write and says so.
 *
 * TRANSIENT ERRORS ARE RETRIED. On Windows an operation that races another
 * process on the same directory — a release at the very instant the next
 * writer arrives, a scanner holding the file just written — can fail with
 * EPERM for a few milliseconds. That is neither
 * EEXIST nor an unwritable temp directory; the first version threw it raw and
 * a writer failed for a reason nobody could act on (seen once under parallel
 * test files sharing one fixture path; Codex, round on 1fad78c). Those
 * errors are retried until the deadline, and THEN the original error is thrown
 * — so a directory that genuinely refuses still surfaces as itself, late
 * rather than never.
 *
 * @param {string} lockPath
 * @param {{ waitMs?: number, pollMs?: number, staleMs?: number, now?: () => number, sleep?: (ms: number) => void, mkdir?: (p: string) => void }} [opts]
 * @returns {(() => void)|null}
 */
export function acquireLock(lockPath, {
  waitMs = LOCK_WAIT_MS,
  pollMs = LOCK_POLL_MS,
  staleMs = LOCK_STALE_MS,
  now = Date.now,
  sleep = defaultSleep,
  mkdir = defaultMkdir,
} = {}) {
  const deadline = now() + waitMs;
  for (;;) {
    const step = afterAttempt(attemptLock(lockPath, { staleMs, now, mkdir, blocking: true }), deadline, pollMs, now);
    if (step.done) return step.release;
    if (step.waitFor > 0) sleep(step.waitFor);
  }
}

/**
 * What a failed attempt means — the ONE place the two acquirers agree, so
 * their loops cannot drift the way the writer's two faces once did.
 *
 * `waitFor` is CLAMPED TO THE REMAINING BUDGET. Sleeping a full `pollMs`
 * regardless of it made a caller wait far past what it asked for: with
 * `{ waitMs: 10, pollMs: 150 }` and a holder that released at 30 ms, the lock
 * was acquired at 160 ms — sixteen times the budget, and for the server's face
 * a request held that much longer than the caller's own bound. (Codex,
 * gpt-6-astra, round on faf5b4b.) The first attempt always happens, so
 * `waitMs: 0` still means "try once", never "do not try".
 *
 * @param {{state: string, release?: () => void, err?: Error}} attempt
 * @param {number} deadline
 * @param {number} pollMs
 * @param {() => number} now
 * @returns {{ done: true, release: (() => void)|null } | { done: false, waitFor: number }}
 */
function afterAttempt(attempt, deadline, pollMs, now) {
  if (attempt.state === 'acquired') return { done: true, release: attempt.release };
  // A reaped stale lock is retried at once: the directory is gone, and waiting
  // a poll interval to find that out would be the caller paying for another
  // process's crash.
  if (attempt.state === 'reaped') return { done: false, waitFor: 0 };
  const remaining = deadline - now();
  if (remaining <= 0) {
    if (attempt.state === 'transient') throw attempt.err;
    return { done: true, release: null };
  }
  return { done: false, waitFor: Math.min(pollMs, remaining) };
}

/**
 * The same lock, waited for WITHOUT blocking the event loop: the poll is a
 * timer, not `Atomics.wait`. For callers that run inside the MCP server and
 * must keep answering other requests while another process finishes its
 * write — the dotenv writer's async face. Same contract as `acquireLock`:
 * a release function, `null` on contention past `waitMs`, a throw for any
 * other reason (transient errors retried until the deadline first).
 *
 * The mutual exclusion itself is the same — one rename per attempt — so a
 * synchronous acquirer in another process and an asynchronous one here take
 * turns on the same directory.
 *
 * @param {string} lockPath
 * @param {{ waitMs?: number, pollMs?: number, staleMs?: number, now?: () => number, mkdir?: (p: string) => void }} [opts]
 * @returns {Promise<(() => void)|null>}
 */
export async function acquireLockAsync(lockPath, {
  waitMs = LOCK_WAIT_MS,
  pollMs = LOCK_POLL_MS,
  staleMs = LOCK_STALE_MS,
  now = Date.now,
  mkdir = defaultMkdir,
} = {}) {
  const deadline = now() + waitMs;
  for (;;) {
    const step = afterAttempt(attemptLock(lockPath, { staleMs, now, mkdir, blocking: false }), deadline, pollMs, now);
    if (step.done) return step.release;
    if (step.waitFor > 0) await new Promise((resolve) => setTimeout(resolve, step.waitFor));
  }
}

/** The owner token: who took the lock, unguessably. */
function newToken() {
  return `${process.pid}:${crypto.randomBytes(8).toString('hex')}`;
}

/** Creates the PRIVATE directory a lock is built in. A seam for the tests that simulate a refusal or a suspension. */
function defaultMkdir(stagingPath) {
  fs.mkdirSync(stagingPath);
}

/** What Windows answers while another process briefly has the directory, or a file in it, open. */
const BUSY = new Set(['EPERM', 'EACCES', 'EBUSY']);
const PUBLISH_ATTEMPTS = 20;
const RELEASE_ATTEMPTS = 40;
const RETRY_MS = 5;

/**
 * Where the lock held under `identity` goes when it is taken away. Beside the
 * lock, so the rename never crosses a volume; hashed, because the identity is
 * read from a file and must not be able to spell a path. SHORTER than the
 * staging suffix, so that a lock path too long for its tombstone is refused when
 * the lock is taken, not discovered when it can no longer be released.
 */
function tombstoneFor(lockPath, identity) {
  const hash = crypto.createHash('sha256').update(identity).digest('hex').slice(0, 24);
  return `${lockPath}.dead-${hash}`;
}

/**
 * Take an abandoned lock away. True only for the ONE process that did it.
 */
function reapIfStale(lockPath, ownerPath, { staleMs, now }) {
  const stamped = fs.statSync(lockPath).mtimeMs;
  if (!(now() - stamped > staleMs)) return false;
  let identity;
  try {
    identity = fs.readFileSync(ownerPath, 'utf8');
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
    // An empty directory: an older router died before stamping it. `rmdir`
    // refuses a directory with anything in it, and a lock taken by this
    // version always has its owner inside, so this cannot remove one.
    fs.rmdirSync(lockPath);
    return true;
  }
  // The token belongs to the lock that was judged only if the directory did
  // not change while it was being read.
  if (fs.statSync(lockPath).mtimeMs !== stamped) return false;
  // An older router killed while stamping, or a crash that lost the file's
  // content: the token is empty, and so would the next such lock's be. The
  // timestamp tells them apart.
  if (identity === '') identity = `unfinished:${stamped}`;
  fs.renameSync(lockPath, tombstoneFor(lockPath, identity));
  return true;
}

/**
 * Give up the lock stamped `token`; a no-op when it has already been reaped.
 * `blocking: false` retries a refused rename from a timer, so that the server's
 * event loop is never put to sleep; the caller gets control back at once.
 */
function releaseLock(lockPath, ownerPath, token, { staleMs, now, blocking }, firstAttempt = 1) {
  const tombstone = tombstoneFor(lockPath, token);
  for (let attempt = firstAttempt; ; attempt += 1) {
    // RELEASE ONLY WHAT IS STILL OURS. If a reaper took the lock over while
    // this process was suspended, the directory now belongs to them.
    let current = null;
    try { current = fs.readFileSync(ownerPath, 'utf8'); } catch { /* gone, or reaped */ }
    if (current !== token) return;
    try {
      fs.renameSync(lockPath, tombstone);
      break;
    } catch {
      // Reaped between the check and here, or Windows refusing to rename a
      // directory somebody is reading: the next check tells which. When it is
      // refused to the end the lock is LEFT, and expires. Deleting it in place
      // could delete a successor's.
      if (attempt >= RELEASE_ATTEMPTS) return;
      if (!blocking) {
        setTimeout(() => releaseLock(lockPath, ownerPath, token, { staleMs, now, blocking }, attempt + 1), RETRY_MS);
        return;
      }
      defaultSleep(RETRY_MS);
    }
  }
  // Kept if a slower process may have judged this lock stale: see the header.
  // A rename keeps the directory's mtime, so this is the age of the lock.
  try {
    if (now() - fs.statSync(tombstone).mtimeMs > staleMs) return;
    fs.rmSync(tombstone, { recursive: true, force: true });
  } catch { /* best effort */ }
}

/**
 * One attempt at the lock, shared by the synchronous and the asynchronous
 * acquirer so the two cannot drift.
 *
 * @returns {{ state: 'acquired', release: () => void } | { state: 'held' } | { state: 'reaped' } | { state: 'transient', err: Error }}
 */
function attemptLock(lockPath, { staleMs, now, mkdir, blocking }, rebuilt = false) {
  const ownerPath = path.join(lockPath, OWNER_FILE);
  if (fs.existsSync(lockPath)) {
    // Held by somebody. Reap it only if it looks abandoned.
    try {
      if (reapIfStale(lockPath, ownerPath, { staleMs, now })) return { state: 'reaped' };
    } catch { /* released or reaped by somebody else meanwhile — just retry */ }
    return { state: 'held' };
  }

  // Build it aside, under a name nobody else uses: whatever fails from here to
  // the rename, only our own directory is cleaned up.
  const staging = `${lockPath}.new-${crypto.randomBytes(16).toString('hex')}`;
  const begun = now();
  // One token per lock BUILT, not per caller: a tombstone bars its token for
  // good, so a second lock under the same one could never be taken away.
  const token = newToken();
  try {
    mkdir(staging);
  } catch (err) {
    if (err.code === 'EPERM' || err.code === 'ENOTEMPTY') return { state: 'transient', err };
    throw err;
  }
  try {
    fs.writeFileSync(path.join(staging, OWNER_FILE), token, 'utf8');
    for (let attempt = 1; ; attempt += 1) {
      try {
        fs.renameSync(staging, lockPath);
      } catch (err) {
        // Somebody else published first.
        if (err.code === 'EEXIST' || err.code === 'ENOTEMPTY' || fs.existsSync(lockPath)) return { state: 'held' };
        if (!BUSY.has(err.code)) throw err;
        // Refused with nothing in the way. Tried again here because a caller
        // that does not wait has no other attempt; the asynchronous acquirer
        // must not sleep, and tries again from its own timer.
        if (!blocking || attempt >= PUBLISH_ATTEMPTS) return { state: 'transient', err };
        defaultSleep(RETRY_MS);
        continue;
      }
      const release = () => releaseLock(lockPath, ownerPath, token, { staleMs, now, blocking });
      // The lock's age counts from when it was BUILT. A process suspended before
      // the rename would publish one that is already old, and be reaped while
      // it works: give that one up and build a fresh one. ONCE: where every
      // build is that slow, the caller's deadline decides, not this function.
      if (now() - begun > staleMs / 4) {
        release();
        return rebuilt ? { state: 'held' } : attemptLock(lockPath, { staleMs, now, mkdir, blocking }, true);
      }
      return { state: 'acquired', release };
    }
  } finally {
    // After a successful rename there is nothing left under this name.
    try { fs.rmSync(staging, { recursive: true, force: true }); } catch { /* best effort */ }
  }
}

/**
 * A lock path for an arbitrary file, in the OS temp directory.
 *
 * NOT beside the file it guards, on purpose: the guarded file may live in a
 * directory the process cannot write to, and a lock that cannot be taken for
 * that reason would turn "this write will fail" into "this write hangs and
 * then fails".
 *
 * Keyed by a hash of the CANONICAL path — `normalizePathForCompare`, the one
 * normalisation this tree uses to decide whether two paths are the same file
 * — so two spellings of one config (`D:\Router\config.json` and
 * `d:\router\config.json`) take the SAME lock. The first version hashed the
 * raw `path.resolve` output, and on Windows two processes with differently
 * cased spellings held two locks and overwrote each other. Round 2 of the
 * Codex review, 2026-09-03.
 *
 * A real limit, stated rather than hidden: two processes whose `os.tmpdir()`
 * differ (two users, or a launcher that rewrites TEMP) still get two lock
 * directories. The lock protects one machine's processes sharing one temp
 * directory, which is what every Claude Code session on a machine does.
 *
 * @param {string} targetPath
 * @param {string} [tag] distinguishes lock families sharing a target
 * @returns {string}
 */
export function lockPathFor(targetPath, tag = 'file') {
  const canonical = normalizePathForCompare(path.resolve(targetPath));
  const hash = crypto.createHash('sha256').update(canonical).digest('hex').slice(0, 16);
  return path.join(os.tmpdir(), `obsidian-mcp-router-${tag}-${hash}.lock`);
}

function defaultSleep(ms) {
  // Synchronous sleep: the callers are synchronous read-modify-write paths,
  // some of them running before the server exists, so there is no event loop
  // work to yield to — and `Atomics.wait` needs no dependency.
  const shared = new Int32Array(new SharedArrayBuffer(4));
  Atomics.wait(shared, 0, 0, ms);
}
