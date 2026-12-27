/**
 * project-resume.mjs — the resume note of a project: its form, and one careful
 * reading of it for another application.
 *
 * The note is an ordinary Markdown note, written on purpose through the
 * ordinary write tools. This file never writes. Anyone who can write in that
 * vault can change it: its properties say that the document is the one asked
 * for, never who wrote it.
 */

import { getFileContentStrict } from '../rest-client.mjs';
import { sanitizeContent } from './sanitize.mjs';
import { localEndpoint, remoteEndpoint } from './vault-connection.mjs';

/** The answer's format. A reader refuses one it does not know. */
export const RESUME_FORMAT = 1;

/** A resume is short. A longer one is refused, never cut: a cut text would read as complete. */
export const MAX_RESUME_CHARS = 6000;

/** For the whole reading, body included. */
export const RESUME_TIMEOUT_MS = 5000;

const TYPE = 'project-resume';
/** Local REST API's error code for a file that does not exist. */
const NO_SUCH_FILE = 40400;
const DATE = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?)?$/;

/** The empty note, for the person's own assistant to fill in, headings in their language. */
export function resumeTemplate(id) {
  return `---\ntype: ${TYPE}\nproject: ${id}\nupdated: <YYYY-MM-DD>\n---\n\n## Goal\n\n## Last decision\n\n## Next step\n`;
}

/** The value of one property written once on one line, quotes aside; undefined otherwise. */
function property(lines, key) {
  // The key may be quoted or followed by spaces: the same property, so a second one is seen.
  // So is a value that goes on below, indented: it is not the one line read here.
  const found = lines.map((l, i) => ({ m: /^(["']?)([\w-]+)\1[ \t]*:(.*)$/.exec(l), more: /^[ \t]/.test(lines.slice(i + 1).find((next) => next.trim()) ?? '') }))
    .filter(({ m }) => m?.[2] === key);
  if (found.length !== 1 || found[0].more) return undefined;
  const value = found[0].m[3].trim();
  return /^(["']).*\1$/.test(value) ? value.slice(1, -1) : value;
}

/** @returns {{ updated: string|null, text: string }|{ reason: string }} */
export function parseResume(content, id) {
  const m = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)([\s\S]*)$/.exec(content);
  const lines = m ? m[1].split(/\r?\n/) : [];
  const text = m ? m[2].trim() : '';
  if (property(lines, 'type') !== TYPE || property(lines, 'project') !== id || text === '') return { reason: 'not-this-note' };
  if (text.length > MAX_RESUME_CHARS) return { reason: 'too-long' };
  const updated = property(lines, 'updated');
  return { updated: DATE.test(updated ?? '') ? updated : null, text: sanitizeContent(text) };
}

const LATE = Symbol('late');
async function within(ms, work) {
  let timer;
  try {
    return await Promise.race([work, new Promise((resolve) => { timer = setTimeout(resolve, ms, LATE); })]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Ask the vault for that one note. One request, nothing followed or repeated,
 * and no address or error text in the answer.
 *
 * @param {object} cfg the config `target` was taken from
 * @param {{ vault: string, path: string, folder?: string, remote?: object }} target
 */
export async function fetchResume(cfg, target, id, { timeoutMs = RESUME_TIMEOUT_MS, findLocal = localEndpoint } = {}) {
  const deadlineAt = Date.now() + timeoutMs;
  let res;
  try {
    // A folder on a drive that hangs counts too; past the delay, nothing is sent.
    const endpoint = target.remote ? remoteEndpoint(target.remote) : await within(timeoutMs, findLocal(cfg, target.folder));
    if (endpoint === LATE) return { status: 'unreachable' };
    if (!endpoint) return { status: 'unusable' };
    res = await getFileContentStrict({ name: target.vault, timeoutMs, ...endpoint }, target.path, { deadlineAt });
  } catch (err) {
    // Only the vault's own "no such file": a proxy's 404 says nothing about the note.
    if (err?.kind === 'not_found' && err.errorCode === NO_SUCH_FILE) return { status: 'none' };
    if (err?.kind === 'unreachable' || err?.kind === 'timeout') return { status: 'unreachable' };
    return { status: 'unreadable', reason: 'no-valid-answer' };
  }
  if (res.status !== 200 || res.redirected || res.contentRange !== null || !res.finalUrlMatches || typeof res.content !== 'string') {
    return { status: 'unreadable', reason: 'no-valid-answer' };
  }
  const note = parseResume(res.content, id);
  return note.reason ? { status: 'unreadable', reason: note.reason } : { status: 'found', ...note };
}
