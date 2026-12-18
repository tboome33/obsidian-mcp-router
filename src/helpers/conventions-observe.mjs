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
 *                 (ENOENT / ENOTDIR on disk, a 404 over REST)
 *   INACCESSIBLE  the read failed for any other reason
 *   MALFORMED     an answer came back and it is not text
 *
 * Folding the last two into the first is the defect this phase exists to
 * prevent. A permission error on `Documentation/CLAUDE.md` read as "no file
 * there" gives a merge plan that takes one conventions file for the whole
 * vault; the existing REST reader shows the same slope from the other side —
 * its `asText` turns any answer it does not recognise into an empty string,
 * which then reads as a conventions file with nothing in it.
 *
 * NOT WIRED ANYWHERE in this phase: no tool and no script calls either
 * adapter yet. Both only read.
 *
 * WHAT IS KEPT OUT OF AN OBSERVATION. `error` is an error CODE or an HTTP
 * status, never a message: a message can carry an absolute path, a URL or a
 * header, and an observation ends up in descriptions, plans and logs.
 */
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

import { OBSERVATION } from './conventions-discovery.mjs';
import { sha256Text } from './conventions-audit.mjs';
import { isNotFound } from '../tools/vault-conventions.mjs';

/** One leading BOM off a decoded text — what `res.text()` does to a REST body. */
function withoutBom(text) {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/**
 * A vault-relative path as the segments to join under the vault's root, or
 * null when it is not one. `..`, an absolute path and a drive letter are
 * refused: the adapter reads inside the root it was given and nowhere else,
 * whatever list of paths it is handed.
 */
function vaultSegments(rel) {
  if (typeof rel !== 'string' || rel === '' || /^[\\/]/.test(rel) || /^[A-Za-z]:/.test(rel)) return null;
  const segments = rel.split(/[\\/]+/).filter((s) => s && s !== '.');
  if (segments.length === 0 || segments.includes('..')) return null;
  return segments;
}

/** `'CLAUDE.md'` or `{ path, kind }` — the two shapes a path list may hold. */
function wanted(entry) {
  if (typeof entry === 'string') return { path: entry, kind: 'file' };
  return { path: entry?.path, kind: entry?.kind === 'directory' ? 'directory' : 'file' };
}

/** ENOENT, and ENOTDIR (a parent of the path is a file): the path does not exist. */
function isAbsentOnDisk(err) {
  return err?.code === 'ENOENT' || err?.code === 'ENOTDIR';
}

/**
 * Observe paths of a vault that is a directory on this machine.
 *
 * @param {string} vaultRoot absolute path of the vault
 * @param {{paths: Array<string | {path: string, kind?: 'file'|'directory'}>}} options
 *   vault-relative paths. An entry of kind `directory` (the host-instruction
 *   directories) is probed, not read: PRESENT when a directory is there,
 *   ABSENT when nothing or a file is.
 * @returns {Promise<Array<{path: string, kind?: 'directory', state: string,
 *   content?: string, digest?: {algorithm: 'sha256', domain: 'bytes', value: string},
 *   error?: string}>>} one observation per path asked, in the order asked
 *
 * THE DIGEST IS OF THE BYTES, the content is the decoded text with one
 * leading BOM removed — two different things, and `domain: 'bytes'` says
 * which one the digest is. A file with a BOM or CRLF hashes differently as
 * bytes and as text, and a later phase that archives the original must be
 * able to prove it archived THOSE bytes.
 *
 * A DIRECTORY WHERE A FILE IS EXPECTED IS NOT AN ABSENT FILE. Something is
 * at that path and it could not be read as a document: INACCESSIBLE.
 */
export async function observeFromDisk(vaultRoot, { paths } = {}) {
  const out = [];
  for (const entry of Array.isArray(paths) ? paths : []) {
    const { path: rel, kind } = wanted(entry);
    const base = { path: rel, ...(kind === 'directory' && { kind }) };
    const segments = vaultSegments(rel);
    if (typeof vaultRoot !== 'string' || vaultRoot === '' || segments === null) {
      out.push({ ...base, state: OBSERVATION.INACCESSIBLE, error: 'EINVAL' });
      continue;
    }
    const absolute = path.join(vaultRoot, ...segments);
    try {
      if (kind === 'directory') {
        const stat = await fs.stat(absolute);
        out.push({ ...base, state: stat.isDirectory() ? OBSERVATION.PRESENT : OBSERVATION.ABSENT });
        continue;
      }
      const bytes = await fs.readFile(absolute);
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
        out.push({ ...base, state: OBSERVATION.MALFORMED, digest, error: 'not-utf8' });
        continue;
      }
      out.push({ ...base, state: OBSERVATION.PRESENT, content: withoutBom(text), digest });
    } catch (err) {
      out.push(isAbsentOnDisk(err)
        ? { ...base, state: OBSERVATION.ABSENT }
        : { ...base, state: OBSERVATION.INACCESSIBLE, error: String(err?.code ?? 'error') });
    }
  }
  return out;
}

/**
 * Observe paths of a vault behind its REST API.
 *
 * @param {{getFile: (path: string) => Promise<{content: string} | string>,
 *   isNotFound?: (err: unknown) => boolean}} client `getFile` resolves the
 *   file, or rejects. `isNotFound` defaults to the predicate the existing
 *   conventions reader uses (`src/tools/vault-conventions.mjs`).
 * @param {{paths: Array<string | {path: string, kind?: 'file'|'directory'}>}} options
 *   A `directory` entry cannot be probed through a file read and is answered
 *   UNKNOWN — "not looked at", which is what happened.
 * @returns {Promise<Array<{path: string, kind?: 'directory', state: string,
 *   content?: string, digest?: {algorithm: 'sha256', domain: 'text', value: string},
 *   error?: string}>>}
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
  const notFound = typeof client?.isNotFound === 'function' ? client.isNotFound : isNotFound;
  const out = [];
  for (const entry of Array.isArray(paths) ? paths : []) {
    const { path: rel, kind } = wanted(entry);
    const base = { path: rel, ...(kind === 'directory' && { kind }) };
    if (kind === 'directory' || typeof getFile !== 'function' || vaultSegments(rel) === null) {
      out.push({ ...base, state: OBSERVATION.UNKNOWN });
      continue;
    }
    let answer;
    try {
      answer = await getFile(rel);
    } catch (err) {
      out.push(notFound(err)
        ? { ...base, state: OBSERVATION.ABSENT }
        : { ...base, state: OBSERVATION.INACCESSIBLE, error: String(err?.status ?? err?.statusCode ?? err?.code ?? 'error') });
      continue;
    }
    const raw = typeof answer === 'string' ? answer : answer?.content;
    if (typeof raw !== 'string') {
      out.push({ ...base, state: OBSERVATION.MALFORMED, error: 'content-not-text' });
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
