/**
 * conventions-observe — the two ways an observation of a vault path is MADE,
 * kept out of the module that reasons about them.
 *
 * `conventions-discovery.mjs` is pure: it is handed observations and never
 * asks where they came from. This file is the other half — one adapter for a
 * vault on disk, one for a vault behind its REST API — and its whole job is to
 * be exact about ONE distinction:
 *
 *   ABSENT        the store ANSWERED that the path does not exist
 *                 (no directory entry on disk, a structured 404 over REST)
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
 *      absence. See `isConfirmedNotFound`.
 *
 * NOT WIRED ANYWHERE by this file: both adapters only read.
 */
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

import { OBSERVATION, SOURCE_PRECEDENCE, HOST_INSTRUCTION_PATHS } from './conventions-discovery.mjs';
import { sha256Text } from './conventions-audit.mjs';

/** Every `error.code` the REST adapter can report. */
export const REST_ERROR_CODES = Object.freeze(['not-found', 'http-error', 'network-error', 'not-text', 'unknown']);

/** Every `error.code` the disk adapter can report. */
export const DISK_ERROR_CODES = Object.freeze([
  'invalid-path', 'root-unreadable', 'root-unstable', 'symlink', 'not-regular-file', 'outside-root', 'io-error', 'not-utf8',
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

/** One leading BOM off a decoded text — what `res.text()` does to a REST body. */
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
 * @returns {Promise<{found: 'nothing'} | {found: 'entry', absolute: string, stat: import('node:fs').Stats}
 *   | {found: 'refused', error: {code: string, errno?: string}}>}
 *   `nothing` is a CONFIRMED absence: a component has no directory entry, or
 *   a component that must be a directory is a regular file (so nothing can
 *   exist below it). A link is never `nothing`, dangling or not: the entry is
 *   there.
 */
async function walkWithoutFollowing(realRoot, segments) {
  let current = realRoot;
  for (let i = 0; i < segments.length; i += 1) {
    current = path.join(current, segments[i]);
    let stat;
    try {
      stat = await fs.lstat(current);
    } catch (err) {
      if (err?.code === 'ENOENT') return { found: 'nothing' };
      return { found: 'refused', error: diskError('io-error', err) };
    }
    if (stat.isSymbolicLink()) return { found: 'refused', error: { code: 'symlink' } };
    const last = i === segments.length - 1;
    if (last) return { found: 'entry', absolute: current, stat };
    if (stat.isFile()) return { found: 'nothing' };
    if (!stat.isDirectory()) return { found: 'refused', error: { code: 'not-regular-file' } };
  }
  return { found: 'nothing' };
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
 * the regular file that was just seen) and does not remove; and a HARD link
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
      out.push({ ...base, state: OBSERVATION.ABSENT });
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
      out.push({ ...base, state: walked.stat.isDirectory() ? OBSERVATION.PRESENT : OBSERVATION.ABSENT });
      continue;
    }
    // A DIRECTORY WHERE A FILE IS EXPECTED IS NOT AN ABSENT FILE. Something is
    // at that path and it cannot be read as a document.
    if (!walked.stat.isFile()) {
      inaccessible({ code: 'not-regular-file' });
      continue;
    }

    let handle;
    try {
      handle = await fs.open(walked.absolute, 'r');
      const opened = await handle.stat();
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
      try {
        // `fatal`: bytes that are not UTF-8 are reported, not replaced by
        // U+FFFD and then classified as if somebody had written them.
        text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
      } catch {
        out.push({ ...base, state: OBSERVATION.MALFORMED, digest, error: { code: 'not-utf8' } });
        continue;
      }
      out.push({ ...base, state: OBSERVATION.PRESENT, content: withoutBom(text), digest });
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
  if (realRoot !== null && out.some((o) => o.state === OBSERVATION.ABSENT) && !(await rootStillThere(vaultRoot, realRoot, rootStat))) {
    return out.map((o) => (o.state === OBSERVATION.ABSENT
      ? { path: o.path, ...(o.kind && { kind: o.kind }), state: OBSERVATION.INACCESSIBLE, error: { code: 'root-unstable' } }
      : o));
  }
  return out;
}

/**
 * Is the root, now, the directory the run started under? It resolves to the
 * same place, is a directory, can be listed, and — where the platform gives
 * directories an identity — is the same one.
 */
async function rootStillThere(vaultRoot, realRoot, before) {
  try {
    if ((await fs.realpath(vaultRoot)) !== realRoot) return false;
    const now = await fs.stat(realRoot);
    if (!now.isDirectory()) return false;
    if (before.ino !== 0 && now.ino !== 0 && (now.ino !== before.ino || now.dev !== before.dev)) return false;
    await fs.readdir(realRoot);
    return true;
  } catch {
    return false;
  }
}

const given = (v) => v !== undefined && v !== null;

/** The status an error states ITSELF. */
function ownStatusFields(err) {
  return [err?.status, err?.statusCode].filter(given);
}

/** The statuses it carries from elsewhere: on a `response`, on a `cause`. */
function carriedStatusFields(err) {
  return [err?.response?.status, err?.response?.statusCode, err?.cause?.status, err?.cause?.statusCode].filter(given);
}

/** Every field an HTTP status may sit in. */
function statusFields(err) {
  return [...ownStatusFields(err), ...carriedStatusFields(err)];
}

/** An HTTP status as a number that can be one: an integer from 100 to 599. */
function isHttpStatus(value) {
  return typeof value === 'number' && Number.isInteger(value) && value >= 100 && value <= 599;
}

/**
 * Did the store ANSWER that the path does not exist?
 *
 * THE STRICT PREDICATE, and the only one this adapter consults:
 *
 *   - the error states the status ITSELF: `status` or `statusCode`, at the top
 *     level, is the NUMBER 404, and neither says anything else. A 404 that
 *     sits only on a carried `response` is somebody's response, not this
 *     error's verdict; the string "404" is not a status;
 *   - no carried status (`response`, `cause`) disagrees. A 404 beside a 500
 *     is a contradiction, and a contradiction is not a confirmation;
 *   - NO TRANSPORT FAILURE is named, on the error or on its `cause`: a
 *     connection that was reset did not deliver an answer, whatever status
 *     somebody attached to the error afterwards;
 *   - when the error names its own kind (the router's REST client does), the
 *     kind is `not_found`. That client builds a 404 of kind `cf_access` when
 *     an access proxy answers in the vault's place: a 404, and nothing the
 *     vault said about the file;
 *   - the MESSAGE IS NEVER READ. It quotes the response body.
 *
 * Deliberately NOT the `isNotFound` of `src/tools/vault-conventions.mjs`,
 * which matches the digits in a message and is left as it is for its own
 * caller.
 */
function isConfirmedNotFound(err) {
  if (err === null || typeof err !== 'object') return false;
  const own = ownStatusFields(err);
  if (own.length === 0 || !own.every((v) => v === 404)) return false;
  if (!carriedStatusFields(err).every((v) => v === 404)) return false;
  if (namesTransportFailure(err.code) || namesTransportFailure(err.cause?.code)) return false;
  return err.kind === undefined || err.kind === null || err.kind === 'not_found';
}

/** Is this an error code of the transport — an errno name, or one of the names in `NETWORK_CODES`? */
function namesTransportFailure(code) {
  return typeof code === 'string' && (/^E[A-Z]+$/.test(code) || NETWORK_CODES.has(code));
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

/**
 * Observe paths of a vault behind its REST API.
 *
 * @param {{getFile: (path: string) => Promise<{content: string} | string>}} client
 *   `getFile` resolves the file, or rejects. Nothing else of `client` is read:
 *   the 404 predicate is this file's own and cannot be handed in.
 * @param {{paths: Array<string | {path: string, kind?: 'file'|'directory'}>}} options
 *   A `directory` entry cannot be probed through a file read and is answered
 *   UNKNOWN — "not looked at", which is what happened.
 * @returns {Promise<Array<{path: string, kind?: 'directory', state: string,
 *   content?: string, digest?: {algorithm: 'sha256', domain: 'text', value: string},
 *   error?: {code: string, status?: number}}>>} `error.code` is one of
 *   `REST_ERROR_CODES`. An ABSENT observation carries
 *   `{ code: 'not-found', status: 404 }` — the evidence it rests on.
 *
 * THE DIGEST IS OF THE TEXT (`domain: 'text'`): over REST the bytes are gone
 * by the time a body is a string — the decoder has already removed a leading
 * BOM. It is the router's own `contentSha256` of the file, so it can be
 * replayed as an `ifMatch`; it is NOT comparable with a `bytes` digest of the
 * same file, and the two domains exist so that nobody compares them.
 *
 * A RESOLVED ANSWER THAT IS NOT TEXT IS MALFORMED, never an empty file.
 */
export async function observeOverRest(client, { paths } = {}) {
  const getFile = client?.getFile;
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
      out.push(confirmed
        ? { ...base, state: OBSERVATION.ABSENT, error: { code: 'not-found', status: 404 } }
        : { ...base, state: OBSERVATION.INACCESSIBLE, error });
      continue;
    }
    const raw = typeof answer === 'string' ? answer : answer?.content;
    if (typeof raw !== 'string') {
      out.push({ ...base, state: OBSERVATION.MALFORMED, error: { code: 'not-text' } });
      continue;
    }
    const content = withoutBom(raw);
    out.push({
      ...base,
      state: OBSERVATION.PRESENT,
      content,
      digest: { algorithm: 'sha256', domain: 'text', value: sha256Text(content) },
    });
  }
  return out;
}
