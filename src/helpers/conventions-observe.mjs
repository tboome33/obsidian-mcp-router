/**
 * conventions-observe — the two ways an observation of a vault path is MADE,
 * kept out of the module that reasons about them.
 *
 * `conventions-discovery.mjs` is pure: it is handed observations and never
 * asks where they came from. This file is the other half — one adapter for a
 * vault on disk, one for a vault behind its REST API — and its whole job is to
 * be exact about ONE distinction:
 *
 *   ABSENT        the store ANSWERED that the path does not exist, and a
 *                 listing of its directory agrees (no directory entry on
 *                 disk; over REST a structured 404 AND a listing without
 *                 the name)
 *   INACCESSIBLE  the read failed, or was refused, for any other reason
 *   MALFORMED     an answer came back and it is not text
 *
 * Folding the last two into the first is the defect this phase exists to
 * prevent. A permission error on `Documentation/CLAUDE.md` read as "no file
 * there" gives a merge plan that takes one conventions file for the whole
 * vault.
 *
 * ---------------------------------------------------------------------------
 * WHAT AN ADVERSARIAL REVIEW FOUND IN THE FIRST VERSION, AND THE REFUSALS
 * ---------------------------------------------------------------------------
 *   1. ABSENCE READ OUT OF A MESSAGE. The REST adapter asked the predicate of
 *      another module, which also matches the digits 404 in an error MESSAGE.
 *      The REST client quotes the first 200 characters of a response body in
 *      its messages: a 500 whose body held "404" was a confirmed absence, on
 *      every path, and the vault a complete, empty, mergeable one. So this
 *      file owns its predicate, and the predicate reads structured numeric
 *      fields and nothing else (`isConfirmedNotFound`). It cannot be replaced
 *      by the caller: a looser one handed in is the same defect again.
 *   2. A LINK FOLLOWED OUT OF THE VAULT. `vault/CLAUDE.md` as a symbolic link,
 *      or `vault/wiki-meta` as a junction, passed every check made on the
 *      path's spelling — and `readFile` followed it. A dangling link, whose
 *      target is gone, even answered ENOENT and was an ABSENT file with a
 *      directory entry sitting there. So the disk adapter resolves the root
 *      once, then walks the path one component at a time WITHOUT following
 *      anything: a link anywhere on the way is refused (`symlink`), wherever
 *      it leads — inside the vault included, until a policy says which links
 *      are ours.
 *   3. AN ERROR'S OWN WORDS IN AN OBSERVATION. `error` carried `err.code` as
 *      it came. An upstream that puts a sentence there puts that sentence in
 *      descriptions, plans and logs. An `error` is now `{ code }` with a code
 *      of a CLOSED list written in this file, plus — over REST — a numeric
 *      HTTP status, and on disk the errno name when it has the shape of one.
 *
 * AND WHAT A SECOND REVIEW FOUND IN THE REPAIR:
 *   4. A PATH NOBODY CHOSE, ECHOED. Either adapter observed any path it was
 *      handed, and every observation carries its path. Both now hold their
 *      list to `SOURCE_PRECEDENCE` and `HOST_INSTRUCTION_PATHS` and throw on
 *      anything else, in a message that names no path (`assertKnownPaths`).
 *   5. A ROOT THAT VANISHES MID-RUN. Once the root had been resolved, every
 *      ENOENT below it was a confirmed absence — also the ENOENT of a share
 *      that had just dropped. The root is verified again after the walk, and
 *      a run whose root moved keeps none of its absences (`root-unstable`).
 *   6. A 404 THAT IS NOT THE ERROR'S OWN. A status carried only on a nested
 *      `response`, or beside a transport failure (`ECONNRESET`), confirmed an
 *      absence.
 *
 * AND A THIRD, WHICH CHANGED THE METHOD — allow one shape, refuse the rest:
 *   7. THE REST PREDICATE LISTED WHAT DISQUALIFIES A 404, and was one entry
 *      short each time (`ERR_NETWORK`, `cause.response`). It now accepts the
 *      one shape the router's client gives a 404 (`isConfirmedNotFound`).
 *   8. A LISTING THAT CONTRADICTS AN ABSENCE. The root was re-verified by
 *      listing it, and what the listing said was thrown away. An absent path
 *      that a final listing names keeps no absence of the run
 *      (`absencesHold`).
 *   9. A HARD LINK is a regular file to every check: a source with a second
 *      name is refused (`hard-link`), before anything is written through it.
 *
 * AND A FOURTH:
 *  10. A 404 IS AN ERROR SHAPE, NOT EVIDENCE. A proxy, or a REST route that
 *      is gone, answers the accepted 404 for every path. Over REST an absence
 *      now needs a listing of the file's directory that does not name it
 *      (`confirmAbsence`); without a listing function no 404 is an absence.
 *  11. A PARENT TAKEN FOR GONE. A parent whose `lstat` said ENOENT, and whose
 *      own listing then said ENOENT, confirmed its children absent while the
 *      root listing named it. The directory each walk stopped in must list,
 *      and agree (`absencesHold`); and a canonical folder that is a file is
 *      not an absence at all (`parent-not-directory`).
 *  12. A BOM REMOVED TWICE. One is the encoding's: the disk adapter removes
 *      it, the REST client's decoder already did. Neither adapter removes a
 *      second one.
 *
 * NOT WIRED ANYWHERE by this file: both adapters only read.
 */
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

import { OBSERVATION, SOURCE_PRECEDENCE, HOST_INSTRUCTION_PATHS, CANONICAL_CONVENTIONS_PATH } from './conventions-discovery.mjs';
import { contentSha256 } from './content-hash.mjs';
import { validateListing } from './listing-entry.mjs';

/** Every `error.code` the REST adapter can report. */
export const REST_ERROR_CODES = Object.freeze([
  'not-found', 'http-error', 'network-error', 'not-text', 'unknown',
  'listing-unavailable', // a 404 that no listing could confirm: no listing function, a listing that failed or is not a list of names
  'listing-contradicts', // a 404 for a name the listing of its directory holds, or listings and reads that are not one tree
  'read-not-authoritative', // an answer without its provenance, or not a complete unredirected 200 of the route asked
]);

/** Every `error.code` the disk adapter can report. */
export const DISK_ERROR_CODES = Object.freeze([
  'invalid-path', 'root-unreadable', 'root-unstable', 'symlink', 'hard-link', 'not-regular-file', 'outside-root', 'io-error', 'not-utf8',
  'parent-not-directory', // the canonical file's folder is a file: nothing is there, and nothing can be written there
]);

/**
 * Every `error.errno` the disk adapter can report: the names a filesystem
 * call is known to fail with. A CLOSED list — the previous version echoed any
 * string shaped like an errno name, which is a channel for whatever a
 * provider chooses to put in `err.code`. An error whose code is not here is
 * reported without an errno.
 */
export const DISK_ERRNOS = Object.freeze([
  'ENOENT', 'ENOTDIR', 'EISDIR', 'EACCES', 'EPERM', 'EBUSY', 'ELOOP', 'EMFILE', 'ENFILE', 'EIO', 'EINVAL',
  'ENAMETOOLONG', 'ENXIO', 'ENODEV', 'ESTALE', 'EAGAIN', 'ETIMEDOUT', 'ECONNRESET', 'ENETDOWN', 'ENETUNREACH',
  'EHOSTUNREACH', 'EHOSTDOWN', 'ENOTCONN', 'EBADF', 'EROFS', 'UNKNOWN',
]);
const DISK_ERRNO_SET = new Set(DISK_ERRNOS);

/**
 * One leading BOM off a decoded text: the encoding's, removed ONCE, here, at
 * the edge — by the disk adapter only. A second U+FEFF is a character, and
 * the classifier refuses it (`bom-residual`).
 */
function withoutBom(text) {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/** Names Windows resolves to a DEVICE in any directory, with or without an extension. */
const WINDOWS_DEVICE_NAME = /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\..*)?$/i;

/**
 * A vault-relative path as the segments to join under a vault's root, or null
 * when it is not one this code will open.
 *
 * Refused, on the SPELLING alone:
 *   - an absolute path, a drive letter, `..`, a NUL character;
 *   - a component that is a Windows device name (`NUL`, `con.txt`, `COM1`…):
 *     opening one reads a device, not a file of the vault;
 *   - a component ending in a dot or a space: Windows drops them, so
 *     `CLAUDE.md.` is another spelling of `CLAUDE.md` that no comparison of
 *     names sees;
 *   - on Windows, a colon: `name:stream` addresses an alternate data stream.
 *
 * The device and trailing-character rules apply on EVERY platform: a vault is
 * often a share served to Windows by something that is not Windows.
 *
 * Both adapters first hold a path to the exported lists (`assertKnownPaths`),
 * none of whose members is refused here. This is the second lock on the same
 * door — and the walk in `observeFromDisk` is what holds on the filesystem.
 *
 * @param {unknown} rel
 * @param {string} [platform] `process.platform`, by default
 * @returns {string[] | null}
 */
export function vaultPathSegments(rel, platform = process.platform) {
  if (typeof rel !== 'string' || rel === '' || /^[\\/]/.test(rel) || /^[A-Za-z]:/.test(rel)) return null;
  if (rel.includes('\0')) return null;
  if (platform === 'win32' && rel.includes(':')) return null;
  const segments = rel.split(/[\\/]+/).filter((s) => s && s !== '.');
  if (segments.length === 0 || segments.includes('..')) return null;
  if (segments.some((s) => WINDOWS_DEVICE_NAME.test(s) || /[. ]$/.test(s))) return null;
  return segments;
}

/** `'CLAUDE.md'` or `{ path, kind }` — the two shapes a path list may hold. */
function wanted(entry) {
  if (typeof entry === 'string') return { path: entry, kind: 'file' };
  return { path: entry?.path, kind: entry?.kind === 'directory' ? 'directory' : 'file' };
}

/** The only entries an adapter observes: the conventions sources, and what agent hosts load. */
const KNOWN_ENTRIES = new Set([
  ...SOURCE_PRECEDENCE.map((p) => `file\t${p}`),
  ...HOST_INSTRUCTION_PATHS.map((h) => `${h.kind}\t${h.path}`),
]);

/**
 * Hold a path list to the exported lists, or throw.
 *
 * An adapter that reads whatever path it is handed is a file reader with a
 * conventions label on it — and every observation ECHOES its path, so an
 * arbitrary one travels on into descriptions and logs. The two adapters
 * observe members of `SOURCE_PRECEDENCE` and `HOST_INSTRUCTION_PATHS` (a
 * host entry with its own kind), spelled exactly, and nothing else.
 *
 * It throws rather than answering INACCESSIBLE: a path outside the lists is a
 * bug in the caller, not something that was observed of a vault. THE MESSAGE
 * NAMES NO PATH — the refused one may be the secret.
 *
 * @returns {Array<{path: string, kind: 'file'|'directory'}>}
 */
function assertKnownPaths(paths) {
  const list = (Array.isArray(paths) ? paths : []).map(wanted);
  const unknown = list.filter((w) => typeof w.path !== 'string' || !KNOWN_ENTRIES.has(`${w.kind}\t${w.path}`)).length;
  if (unknown > 0) {
    throw new TypeError(`conventions-observe: ${unknown}/${list.length} requested path(s) are not members of SOURCE_PRECEDENCE or HOST_INSTRUCTION_PATHS`);
  }
  return list;
}

/** A disk error as it travels: a code of the closed list, and the errno when it is one of `DISK_ERRNOS`. */
function diskError(code, err) {
  const errno = typeof err?.code === 'string' && DISK_ERRNO_SET.has(err.code) ? err.code : null;
  return errno === null ? { code } : { code, errno };
}

/** Is `inner` the directory `outer` or something below it? Both already resolved. */
function isInside(outer, inner) {
  const rel = path.relative(outer, inner);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/**
 * Walk `segments` under `realRoot` WITHOUT following a link, and say what is
 * at the end.
 *
 * Each component is `lstat`ed — the call that describes the entry itself and
 * not what it points to. On Windows a junction answers `isSymbolicLink()`
 * here as a symbolic link does, which is why one test covers both.
 *
 * @returns {Promise<{found: 'nothing', at: number, because: 'missing'|'file'}
 *   | {found: 'entry', absolute: string, stat: import('node:fs').Stats}
 *   | {found: 'refused', error: {code: string, errno?: string}}>}
 *   `nothing` is an absence, to be confirmed by `absencesHold`: component `at`
 *   has no directory entry (`missing`), or it must be a directory and is a
 *   regular file (`file`: nothing can exist below it). A link is never
 *   `nothing`, dangling or not: the entry is there.
 */
async function walkWithoutFollowing(realRoot, segments) {
  let current = realRoot;
  for (let i = 0; i < segments.length; i += 1) {
    current = path.join(current, segments[i]);
    let stat;
    try {
      stat = await fs.lstat(current);
    } catch (err) {
      if (err?.code === 'ENOENT') return { found: 'nothing', at: i, because: 'missing' };
      return { found: 'refused', error: diskError('io-error', err) };
    }
    if (stat.isSymbolicLink()) return { found: 'refused', error: { code: 'symlink' } };
    const last = i === segments.length - 1;
    if (last) return { found: 'entry', absolute: current, stat };
    if (stat.isFile()) return { found: 'nothing', at: i, because: 'file' };
    if (!stat.isDirectory()) return { found: 'refused', error: { code: 'not-regular-file' } };
  }
  return { found: 'refused', error: { code: 'invalid-path' } };
}

/**
 * Observe paths of a vault that is a directory on this machine.
 *
 * @param {string} vaultRoot absolute path of the vault. It MAY be reached
 *   through a link: it is resolved once (`realpath`), and every path asked is
 *   then held inside the resolved directory.
 * @param {{paths: Array<string | {path: string, kind?: 'file'|'directory'}>}} options
 *   vault-relative paths. An entry of kind `directory` (the host-instruction
 *   directories) is probed, not read: PRESENT when a directory is there,
 *   ABSENT when nothing or a file is.
 * @returns {Promise<Array<{path: string, kind?: 'directory', state: string,
 *   content?: string, digest?: {algorithm: 'sha256', domain: 'bytes', value: string},
 *   error?: {code: string, errno?: string}}>>} one observation per path asked,
 *   in the order asked. `error.code` is one of `DISK_ERROR_CODES`.
 *
 * THE DIGEST IS OF THE BYTES, the content is the decoded text with one
 * leading BOM removed — two different things, and `domain: 'bytes'` says
 * which one the digest is. A file with a BOM or CRLF hashes differently as
 * bytes and as text, and a later phase that archives the original must be
 * able to prove it archived THOSE bytes.
 *
 * WHAT IS INACCESSIBLE AND NEVER ABSENT:
 *   - a link (symbolic link or junction) at ANY component, the last included,
 *     whether its target exists or not — never followed, never read;
 *   - anything at the path that is not a regular file (a directory, a device,
 *     a socket);
 *   - a root that cannot be resolved: a vault that is not there confirms
 *     nothing about the files it would hold;
 *   - an entry whose resolved location is not below the resolved root.
 *
 * WHAT THIS DOES NOT CLOSE, said so that nobody reads it as closed: the walk
 * and the read are separate system calls, so an entry swapped for a link
 * between the two is a race this adapter narrows (the opened handle must be
 * the regular file that was just seen) and does not remove; and a hard link
 * to a file outside the vault is a regular file like any other. Both matter
 * before anything WRITES; this adapter only reads.
 */
export async function observeFromDisk(vaultRoot, { paths } = {}) {
  const list = assertKnownPaths(paths);
  let realRoot = null;
  let rootStat = null;
  let rootError = null;
  if (typeof vaultRoot === 'string' && vaultRoot !== '' && list.length > 0) {
    try {
      realRoot = await fs.realpath(vaultRoot);
      rootStat = await fs.stat(realRoot);
      if (!rootStat.isDirectory()) {
        realRoot = null;
        rootError = { code: 'root-unreadable' };
      }
    } catch (err) {
      realRoot = null;
      rootError = diskError('root-unreadable', err);
    }
  }

  const out = [];
  // What each ABSENT observation rests on, for `absencesHold` — kept out of
  // the observation itself.
  const evidence = new Map();
  for (const { path: rel, kind } of list) {
    const base = { path: rel, ...(kind === 'directory' && { kind }) };
    const inaccessible = (error) => out.push({ ...base, state: OBSERVATION.INACCESSIBLE, error });
    const segments = vaultPathSegments(rel);
    if (typeof vaultRoot !== 'string' || vaultRoot === '' || segments === null) {
      inaccessible({ code: 'invalid-path' });
      continue;
    }
    if (realRoot === null) {
      inaccessible(rootError ?? { code: 'root-unreadable' });
      continue;
    }

    const walked = await walkWithoutFollowing(realRoot, segments);
    if (walked.found === 'nothing') {
      // THE CANONICAL FILE'S FOLDER IS A FILE. Nothing is at the path — and a
      // later phase could not write the canonical file there either: that is
      // not an absence a plan may build on.
      if (walked.because === 'file' && rel === CANONICAL_CONVENTIONS_PATH && kind !== 'directory') {
        inaccessible({ code: 'parent-not-directory' });
        continue;
      }
      const o = { ...base, state: OBSERVATION.ABSENT };
      evidence.set(o, { dir: segments.slice(0, walked.at), name: segments[walked.at], expect: walked.because });
      out.push(o);
      continue;
    }
    if (walked.found === 'refused') {
      inaccessible(walked.error);
      continue;
    }

    // Containment, on what the filesystem resolves — the walk met no link, so
    // this can only differ through a reparse point `lstat` does not report as
    // one. It is asked anyway: the walk is an argument, this is a measurement.
    let resolved;
    try {
      resolved = await fs.realpath(walked.absolute);
    } catch (err) {
      inaccessible(diskError('io-error', err));
      continue;
    }
    if (!isInside(realRoot, resolved)) {
      inaccessible({ code: 'outside-root' });
      continue;
    }

    if (kind === 'directory') {
      // A file where a directory of rules would be is not that directory.
      const o = { ...base, state: walked.stat.isDirectory() ? OBSERVATION.PRESENT : OBSERVATION.ABSENT };
      evidence.set(o, { dir: segments.slice(0, -1), name: segments.at(-1), expect: o.state === OBSERVATION.ABSENT ? 'not-directory' : 'directory' });
      out.push(o);
      continue;
    }
    // A DIRECTORY WHERE A FILE IS EXPECTED IS NOT AN ABSENT FILE. Something is
    // at that path and it cannot be read as a document.
    if (!walked.stat.isFile()) {
      inaccessible({ code: 'not-regular-file' });
      continue;
    }
    // A SECOND NAME FOR THE SAME FILE. A hard link is a regular file like any
    // other to every check above — and a write through it lands in whatever
    // else carries those bytes, inside the vault or not. Not ABSENT, not read.
    if (walked.stat.nlink > 1) {
      inaccessible({ code: 'hard-link' });
      continue;
    }

    let handle;
    try {
      handle = await fs.open(walked.absolute, 'r');
      const opened = await handle.stat();
      if (opened.nlink > 1) {
        inaccessible({ code: 'hard-link' });
        continue;
      }
      // The handle must be the regular file the walk saw. Where the platform
      // gives both entries an identity, a different one is a swap.
      const identified = walked.stat.ino !== 0 && opened.ino !== 0;
      if (!opened.isFile() || (identified && (opened.ino !== walked.stat.ino || opened.dev !== walked.stat.dev))) {
        inaccessible({ code: 'not-regular-file' });
        continue;
      }
      const bytes = await handle.readFile();
      const digest = {
        algorithm: 'sha256',
        domain: 'bytes',
        value: crypto.createHash('sha256').update(bytes).digest('hex'),
      };
      let text;
      // A file READ is evidence too (sixth review): the final listings must
      // show it, and every folder above it, as the walk saw them.
      const seen = { dir: segments.slice(0, -1), name: segments.at(-1), expect: 'present-file' };
      try {
        // `fatal`: bytes that are not UTF-8 are reported, not replaced by
        // U+FFFD and then classified as if somebody had written them.
        text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
      } catch {
        const o = { ...base, state: OBSERVATION.MALFORMED, digest, error: { code: 'not-utf8' } };
        evidence.set(o, seen);
        out.push(o);
        continue;
      }
      const o = { ...base, state: OBSERVATION.PRESENT, content: withoutBom(text), digest };
      evidence.set(o, seen);
      out.push(o);
    } catch (err) {
      // The entry WAS there a moment ago: whatever the read now says —
      // ENOENT included — is not a confirmed absence.
      inaccessible(diskError('io-error', err));
    } finally {
      await handle?.close().catch(() => {});
    }
  }

  // AN ABSENCE IS ONLY AS GOOD AS THE ROOT IT WAS ASKED UNDER. A share that
  // drops, a drive that is unmounted, a root that is renamed while the walk
  // runs: every `lstat` below it then answers ENOENT, exactly as a missing
  // file does, and the vault reads as complete and empty. So the root is
  // looked at AGAIN, after the last negative answer — and when it is not the
  // directory this run started under, NONE of the run's absences is kept.
  // Since the sixth review the files READ take part as well: the run is ONE
  // snapshot, and when any part of it disagrees with the final listings,
  // every observation that rests on the walk — absent, read or malformed —
  // is withdrawn.
  const dependent = out.filter((o) => evidence.has(o));
  if (realRoot !== null && dependent.length > 0 && !(await absencesHold(vaultRoot, realRoot, rootStat, dependent.map((o) => evidence.get(o))))) {
    return out.map((o) => (evidence.has(o)
      ? { path: o.path, ...(o.kind && { kind: o.kind }), state: OBSERVATION.INACCESSIBLE, error: { code: 'root-unstable' } }
      : o));
  }
  return out;
}

/** A name as two spellings of one directory entry compare — one case, always (see `foldPath` in the discovery module). */
const foldName = (name) => name.normalize('NFC').toLowerCase();

/**
 * Do the run's absences still hold, looked at from the other side?
 *
 *   - the root is, now, the directory the run started under: it resolves to
 *     the same place, is a directory, and — where the platform gives
 *     directories an identity — is the same one;
 *   - it can be LISTED, and so can THE DIRECTORY THE WALK STOPPED IN for each
 *     absent path — the deepest one the walk saw as a directory, which must
 *     therefore still be one: a listing of it that fails, ENOENT included,
 *     is a failed check (fourth review: a parent whose `lstat` said ENOENT
 *     and whose listing said ENOENT was taken for proof);
 *   - THAT LISTING AGREES with the walk. Names are compared case-folded:
 *       `missing`        the component is not listed (an `lstat` that
 *                        answered ENOENT and a listing that names the entry
 *                        are two answers, and two answers are no observation);
 *       `file`           the component is listed, as a regular file — that
 *                        is what made everything below it absent;
 *       `not-directory`  (a directory entry probed) the component is listed,
 *                        and not as a directory;
 *       `present-file`   (a file READ, sixth review) listed once, as a file;
 *       `directory`      (a directory entry found) listed once, as a directory.
 *
 * Any failure to check is a failed check.
 *
 * @param {Array<{dir: string[], name: string, expect: 'missing'|'file'|'not-directory'|'present-file'|'directory'}>} absent
 *   the evidence of every observation that rests on the walk
 */
async function absencesHold(vaultRoot, realRoot, before, absent) {
  try {
    if ((await fs.realpath(vaultRoot)) !== realRoot) return false;
    const now = await fs.stat(realRoot);
    if (!now.isDirectory()) return false;
    if (before.ino !== 0 && now.ino !== 0 && (now.ino !== before.ino || now.dev !== before.dev)) return false;
    // THE SAME RULE AS EVERY OTHER LISTING (`validateListing`, second release
    // review: one validator for the REST observer, the REST audit, the disk
    // audit — and this walk). A directory holding a name the rule refuses,
    // or more entries than it reads, confirms no absence.
    const judged = async (dir) => {
      const entries = await fs.readdir(dir, { withFileTypes: true });
      if (!validateListing(entries.map((e) => (e.isDirectory() ? `${e.name}/` : e.name))).ok) throw new Error('listing-rejected');
      return entries;
    };
    const listings = new Map([[realRoot, await judged(realRoot)]]);
    const listingOf = async (segments) => {
      const dir = segments.length === 0 ? realRoot : path.join(realRoot, ...segments);
      // The walk saw `dir` as a directory: it must list now. No exception.
      if (!listings.has(dir)) listings.set(dir, await judged(dir));
      return listings.get(dir);
    };
    for (const evidence of absent) {
      if (!evidence) return false;
      // EVERY PARENT THE WALK WENT THROUGH is still there, as the walk saw it
      // (fifth review: a `wiki-meta` the final root listing showed as a file,
      // or not at all, while its own listing still answered): its parent's
      // final listing holds exactly one entry of its name, and a directory.
      for (let i = 0; i < evidence.dir.length; i += 1) {
        const own = foldName(evidence.dir[i]);
        const named = (await listingOf(evidence.dir.slice(0, i))).filter((e) => foldName(e.name) === own);
        if (!(named.length === 1 && named[0].isDirectory())) return false;
      }
      const name = foldName(evidence.name);
      const dir = evidence.dir.length === 0 ? realRoot : path.join(realRoot, ...evidence.dir);
      await listingOf(evidence.dir);
      const entries = listings.get(dir).filter((e) => foldName(e.name) === name);
      if (evidence.expect === 'missing' && entries.length > 0) return false;
      if (evidence.expect === 'file' && !(entries.length === 1 && entries[0].isFile())) return false;
      if (evidence.expect === 'not-directory' && !(entries.length === 1 && !entries[0].isDirectory())) return false;
      if (evidence.expect === 'present-file' && !(entries.length === 1 && entries[0].isFile())) return false;
      if (evidence.expect === 'directory' && !(entries.length === 1 && entries[0].isDirectory())) return false;
    }
    return true;
  } catch {
    return false;
  }
}

/** Every field an HTTP status may sit in — for REPORTING a failure, never for confirming an absence. */
function statusFields(err) {
  return [err?.status, err?.statusCode, err?.response?.status, err?.response?.statusCode, err?.cause?.status, err?.cause?.statusCode]
    .filter((v) => v !== undefined && v !== null);
}

/** An HTTP status as a number that can be one: an integer from 100 to 599. */
function isHttpStatus(value) {
  return typeof value === 'number' && Number.isInteger(value) && value >= 100 && value <= 599;
}

/**
 * Did the store ANSWER that the path does not exist?
 *
 * AN ALLOWLIST OF ONE SHAPE — the shape the router's REST client gives a 404
 * (`RestApiError` in `src/rest-client.mjs`: `status: 404`, `kind:
 * 'not_found'`, and no `code`, `cause` or `response`). Two versions listed
 * what must NOT be on the error (a disagreeing status, a transport code) and
 * each list was one entry short of the next review. So:
 *
 *   - `status` is the NUMBER 404;
 *   - `statusCode` is not there, or is the number 404;
 *   - there is NO `cause` and NO `response`: an error that carries another
 *     one is relaying somebody's verdict, and nothing here follows the chain;
 *   - there is NO `code`: that client sets none, and every transport failure
 *     has one;
 *   - `kind` is not there, or is `not_found` — the client builds a 404 of
 *     kind `cf_access` when an access proxy answers in the vault's place;
 *   - the MESSAGE IS NEVER READ. It quotes the response body.
 *
 * Anything else is INACCESSIBLE. Deliberately NOT the `isNotFound` of
 * `src/tools/vault-conventions.mjs`, which matches the digits in a message
 * and is left as it is for its own caller.
 */
function isConfirmedNotFound(err) {
  if (err === null || typeof err !== 'object') return false;
  if (!Object.hasOwn(err, 'status') || err.status !== 404) return false;
  if (err.statusCode !== undefined && err.statusCode !== 404) return false;
  if ('cause' in err || 'response' in err || err.code !== undefined) return false;
  return err.kind === undefined || err.kind === 'not_found';
}

/** What the router's REST client calls a failure that never reached an HTTP answer. */
const NETWORK_KINDS = new Set(['timeout', 'unreachable']);
/** Node's and undici's names for the same. */
const NETWORK_CODES = new Set([
  'ECONNREFUSED', 'ECONNRESET', 'ECONNABORTED', 'ETIMEDOUT', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH',
  'ENETUNREACH', 'EHOSTDOWN', 'ENETDOWN', 'EPIPE', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_SOCKET',
  'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT', 'ABORT_ERR',
]);

/**
 * A failed REST read as it travels: `{ code }` of `REST_ERROR_CODES`, and the
 * numeric status when the error carries exactly one. Every value is written
 * in this file or is a number — nothing the upstream authored is copied, so
 * the membership tests below are lookups in closed sets, never an echo.
 */
function restError(err) {
  if (err === null || typeof err !== 'object') return { code: 'unknown' };
  const statuses = [...new Set(statusFields(err).filter(isHttpStatus))];
  if (statuses.length === 1) return { code: 'http-error', status: statuses[0] };
  if (statuses.length > 1) return { code: 'http-error' };
  if (NETWORK_KINDS.has(err.kind) || NETWORK_CODES.has(err.code) || NETWORK_CODES.has(err.cause?.code)) {
    return { code: 'network-error' };
  }
  return { code: 'unknown' };
}

/** A path segment as a listing name compares to it: case-folded. */
const foldListed = (name) => foldName(name);

/**
 * One directory listing over REST, once: `{ ok: true, names }` for a PROPER
 * answer — a listing the shared validator accepts (`validateListing` of
 * `listing-entry.mjs`: immediate children plainly named, none twice, at most
 * `LISTING_MAX_ENTRIES`) — with `names` a Map from the folded name to
 * `{ dir }`, or `{ ok: false, notFound }`, where `notFound` says the listing
 * failed with the accepted 404 shape. ONE rejected entry, a NUL in a name
 * included (second release review), and the listing confirms nothing.
 */
async function readListing(listFiles, dir) {
  let answer;
  try {
    answer = await listFiles(dir);
  } catch (err) {
    let notFound = false;
    try {
      notFound = isConfirmedNotFound(err);
    } catch {
      notFound = false;
    }
    return { ok: false, notFound };
  }
  try {
    return listingAnswer(answer);
  } catch {
    return { ok: false, notFound: false };
  }
}

/**
 * A listing's names, as the observer reconciles them: `{ ok: true, names }`
 * with `names` a Map from the folded name to `{ dir }` — `dir: null` when two
 * entries share the folded name — or `{ ok: false, notFound: false }` when the
 * shared validator refuses it. Exported for the REST audit, which holds its
 * listings to the SAME tree rule (`namesDirectoryOnce`).
 */
export function listingAnswer(files) {
  const judged = validateListing(files);
  if (!judged.ok) return { ok: false, notFound: false };
  const names = new Map();
  for (const { name: plain, dir } of judged.entries) {
    const name = foldListed(plain);
    // Two entries of one folded name: a directory and a file of that name,
    // or two spellings — either way not one answer about the name.
    names.set(name, names.has(name) ? { dir: null } : { dir });
  }
  return { ok: true, names };
}

/**
 * Does a successful listing (`listingAnswer`) name `segment` EXACTLY ONCE, AS
 * A DIRECTORY? The rule `reconcileTree` holds every listed directory to, and
 * the REST audit with it (independent review of PR 113, finding 3: a child
 * listing that succeeded while its parent omitted it was trusted).
 */
export function namesDirectoryOnce(listing, segment) {
  return listing?.ok === true && listing.names.get(foldListed(segment))?.dir === true;
}

/**
 * Is a read's answer AUTHORITATIVE — the whole file, from the route asked?
 * Only a result that carries its provenance, as `getFileContentStrict` of
 * `src/rest-client.mjs` returns it, and says: `status` 200, not redirected,
 * no `Content-Range`, the final URL the one asked. A bare string, a
 * `{ content }` without those fields, a 206, any 3xx: not authoritative
 * (fifth review: a 206 omitted a header, a redirected 200 was another file).
 */
export function isAuthoritativeRead(answer) {
  if (answer === null || typeof answer !== 'object') return false;
  for (const key of ['status', 'redirected', 'contentRange', 'finalUrlMatches']) if (!(key in answer)) return false;
  return answer.status === 200 && answer.redirected === false && answer.contentRange === null && answer.finalUrlMatches === true;
}

/**
 * Is a 404 of `rel` an absence? Only on POSITIVE evidence (fourth review: a
 * proxy, or a REST route that is gone, answers 404 for every path, and every
 * file was "absent"):
 *
 *   - the listing of its directory succeeded, is a proper list of names, and
 *     does not hold the name;
 *   - or that listing failed with the accepted 404 shape, and the listing of
 *     ITS directory succeeded and does not hold the directory's name — and so
 *     on up; a 404 of the ROOT listing confirms nothing.
 *
 * @returns {Promise<'absent'|'listing-unavailable'|'listing-contradicts'>}
 */
async function confirmAbsence(rel, list) {
  const segments = rel.split('/');
  for (let depth = segments.length - 1; depth >= 0; depth -= 1) {
    const listing = await list(segments.slice(0, depth).join('/'));
    if (listing.ok) return listing.names.has(foldListed(segments[depth])) ? 'listing-contradicts' : 'absent';
    if (!listing.notFound || depth === 0) return 'listing-unavailable';
  }
  return 'listing-unavailable';
}

/**
 * Observe paths of a vault behind its REST API.
 *
 * @param {{getFile: (path: string) => Promise<{content: string|null, status: number, redirected: boolean,
 *     contentRange: string|null, finalUrlMatches: boolean}>,
 *   listFiles?: (directory: string) => Promise<string[]>}} client
 *   `getFile` resolves the file WITH ITS PROVENANCE, or rejects — the
 *   production one is `getFileContentStrict` of `src/rest-client.mjs`:
 *   `(rel) => getFileContentStrict(vault, rel)`. An answer is PRESENT only
 *   when it is a complete, unredirected 200 of the route asked
 *   (`isAuthoritativeRead`); any other answer, a bare string or a
 *   `{ content }` included, is INACCESSIBLE (`read-not-authoritative`).
 *   Every answer is then held to ONE TREE with the listings (`reconcileTree`).
 *   `listFiles` resolves the names
 *   in a vault directory (`''` is the root; a directory's name may end in
 *   `/`), or rejects — the production one is `listFilesIn` of
 *   `src/rest-client.mjs`, unwrapped: `(dir) => listFilesIn(vault, dir).then((r) => r.files)`.
 *   WITHOUT `listFiles` NO 404 IS AN ABSENCE (`listing-unavailable`): a
 *   caller that does not hand one in confirms nothing. Nothing else of
 *   `client` is read: the 404 predicate is this file's own and cannot be
 *   handed in. Each directory is listed at most once per call.
 * @param {{paths: Array<string | {path: string, kind?: 'file'|'directory'}>}} options
 *   A `directory` entry cannot be probed through a file read and is answered
 *   UNKNOWN — "not looked at", which is what happened.
 * @returns {Promise<Array<{path: string, kind?: 'directory', state: string,
 *   content?: string, digest?: {algorithm: 'sha256', domain: 'text', value: string},
 *   error?: {code: string, status?: number}}>>} `error.code` is one of
 *   `REST_ERROR_CODES`. An ABSENT observation carries
 *   `{ code: 'not-found', status: 404 }`; a 404 the listings did not confirm
 *   is INACCESSIBLE, `listing-unavailable` or `listing-contradicts`.
 *
 * THE CONTENT IS HANDED ON AS ANSWERED. The production client decodes a body
 * with a default `TextDecoder` (`readBodyBounded` in `src/rest-client.mjs`),
 * which already removes ONE leading BOM: removing another here would remove a
 * character of the file. A U+FEFF still in the text is the classifier's to
 * refuse (`bom-residual`).
 *
 * THE DIGEST IS OF THE TEXT (`domain: 'text'`): over REST the bytes are gone
 * by the time a body is a string. It is the router's own `contentSha256` of
 * the text as answered, so it can be replayed as an `ifMatch`; it is NOT
 * comparable with a `bytes` digest of the same file, and the two domains
 * exist so that nobody compares them.
 *
 * A RESOLVED ANSWER THAT IS NOT TEXT IS MALFORMED, never an empty file.
 */
export async function observeOverRest(client, { paths } = {}) {
  const getFile = client?.getFile;
  const listFiles = typeof client?.listFiles === 'function' ? client.listFiles : null;
  const listings = new Map();
  const list = (dir) => {
    if (!listings.has(dir)) listings.set(dir, readListing(listFiles, dir));
    return listings.get(dir);
  };
  list.cache = listings;
  const out = [];
  for (const { path: rel, kind } of assertKnownPaths(paths)) {
    const base = { path: rel, ...(kind === 'directory' && { kind }) };
    if (kind === 'directory' || typeof getFile !== 'function' || vaultPathSegments(rel) === null) {
      out.push({ ...base, state: OBSERVATION.UNKNOWN });
      continue;
    }
    let answer;
    try {
      answer = await getFile(rel);
    } catch (err) {
      let confirmed = false;
      let error = { code: 'unknown' };
      try {
        // An error object is somebody else's: a getter on it may throw.
        confirmed = isConfirmedNotFound(err);
        if (!confirmed) error = restError(err);
      } catch {
        confirmed = false;
        error = { code: 'unknown' };
      }
      if (!confirmed) {
        out.push({ ...base, state: OBSERVATION.INACCESSIBLE, error });
        continue;
      }
      const verdict = listFiles === null ? 'listing-unavailable' : await confirmAbsence(rel, list);
      out.push(verdict === 'absent'
        ? { ...base, state: OBSERVATION.ABSENT, error: { code: 'not-found', status: 404 } }
        : { ...base, state: OBSERVATION.INACCESSIBLE, error: { code: verdict } });
      continue;
    }
    let authoritative = false;
    let raw;
    try {
      authoritative = isAuthoritativeRead(answer);
      raw = authoritative ? answer.content : undefined;
    } catch {
      authoritative = false;
    }
    if (!authoritative) {
      out.push({ ...base, state: OBSERVATION.INACCESSIBLE, error: { code: 'read-not-authoritative' } });
      continue;
    }
    if (typeof raw !== 'string') {
      out.push({ ...base, state: OBSERVATION.MALFORMED, error: { code: 'not-text' } });
      continue;
    }
    out.push({
      ...base,
      state: OBSERVATION.PRESENT,
      content: raw,
      digest: { algorithm: 'sha256', domain: 'text', value: contentSha256(raw) },
    });
  }
  return reconcileTree(out, list, listFiles !== null);
}

/**
 * ONE COHERENT TREE across the run (fifth review: an ancestor listing 404 and
 * a PRESENT file under that ancestor both counted; a root listing that named
 * nothing confirmed a parent gone while a sibling was read under it).
 *
 *   - any absence needs a ROOT listing that succeeded;
 *   - every directory whose listing succeeded is named, as a directory, in
 *     its parent's listing;
 *   - every PRESENT file's ancestors are named, as directories, in their
 *     parents' listings; and an ancestor listed during the run listed
 *     successfully and names the next segment.
 *
 * A disagreement between two listings, or between a listing and a read,
 * makes every ABSENT of the run INACCESSIBLE (`listing-contradicts`), and
 * the PRESENT it concerns with them; a listing these checks need and could
 * not get makes them `listing-unavailable`.
 */
async function reconcileTree(out, list, canList) {
  const absent = out.filter((o) => o.state === OBSERVATION.ABSENT);
  // Every PRESENT, the root's included (sixth review): its own directory's
  // listing must name it once, as a file.
  const present = out.filter((o) => o.state === OBSERVATION.PRESENT);
  if (absent.length === 0 && present.length === 0) return out;
  const verdicts = new Map();
  const flag = (o, code) => { if (verdicts.get(o) !== 'listing-contradicts') verdicts.set(o, code); };
  const flagAbsent = (code) => { for (const o of absent) flag(o, code); };
  const parentOf = (dir) => dir.split('/').slice(0, -1).join('/');

  /** Is directory `dir` (not the root) named, as a directory, in its parent's listing? */
  const namedInParent = async (dir) => {
    if (!canList) return 'listing-unavailable';
    const parent = await list(parentOf(dir));
    if (!parent.ok) return parent.notFound ? 'listing-contradicts' : 'listing-unavailable';
    return namesDirectoryOnce(parent, dir.split('/').at(-1)) ? 'ok' : 'listing-contradicts';
  };

  if (absent.length > 0) {
    const root = canList ? await list('') : { ok: false };
    if (!root.ok) flagAbsent('listing-unavailable');
  }
  if (canList) {
    // Every directory that listed: its parent agrees it is one. (Until no
    // new listing is asked for: a parent's check may list its own parent.)
    const checked = new Set();
    for (let more = true; more;) {
      more = false;
      for (const [dir, pending] of [...listingsOf(list)]) {
        if (dir === '' || checked.has(dir)) continue;
        checked.add(dir);
        more = true;
        if (!(await pending).ok) continue;
        const v = await namedInParent(dir);
        if (v !== 'ok') flagAbsent(v);
      }
    }
  }
  for (const o of present) {
    const segments = o.path.split('/');
    for (let d = 1; d < segments.length; d += 1) {
      const dir = segments.slice(0, d).join('/');
      let v = await namedInParent(dir);
      if (v === 'ok' && listingsOf(list).has(dir)) {
        const own = await list(dir);
        if (!own.ok) v = own.notFound ? 'listing-contradicts' : 'listing-unavailable';
        else if (!own.names.has(foldListed(segments[d]))) v = 'listing-contradicts';
      }
      if (v !== 'ok') {
        flag(o, v);
        flagAbsent(v);
      }
    }
    // The file itself, in its own directory's listing: exactly one entry of
    // that folded name, and not a directory (`dir: null` marks two entries
    // that differ by case). With no listing client this is not knowable.
    let v = 'listing-unavailable';
    if (canList) {
      const own = await list(segments.slice(0, -1).join('/'));
      if (!own.ok) v = own.notFound ? 'listing-contradicts' : 'listing-unavailable';
      else v = own.names.get(foldListed(segments.at(-1)))?.dir === false ? 'ok' : 'listing-contradicts';
    }
    if (v !== 'ok') {
      flag(o, v);
      flagAbsent(v);
    }
  }
  if (verdicts.size === 0) return out;
  return out.map((o) => (verdicts.has(o)
    ? { path: o.path, ...(o.kind && { kind: o.kind }), state: OBSERVATION.INACCESSIBLE, error: { code: verdicts.get(o) } }
    : o));
}

/** The listings a run asked for so far, by directory (the cache `list` keeps). */
function listingsOf(list) {
  return list.cache;
}
