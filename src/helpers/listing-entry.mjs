/**
 * ONE validator for the names a vault directory listing returns — shared by
 * every reader of a listing on the conventions path (second release review:
 * a rule put in the observer was missing from its twin, the audit, and the
 * other way round).
 *
 * Callers, each of which must hand every listing it reads through
 * `validateListing` before it uses a single name:
 *
 *   - `src/helpers/conventions-observe.mjs` `readListing` — the observer
 *     (and so `get_vault_rules` and the write-time brief, which observe
 *     through it, `src/helpers/conventions-effective.mjs`);
 *   - `src/tools/vault-conventions.mjs` `readVaultConventionsOverRest` — the
 *     audit over REST, for the vault and its reference vault;
 *   - `scripts/conventions-audit.mjs` `readVaultConventionsFromDisk` — the
 *     audit CLI, over a disk listing;
 *   - `src/helpers/conventions-observe.mjs` `absencesHold` — the disk
 *     observer's final walk, over a disk listing.
 *
 * The transport (`listFilesInStrict` of `src/rest-client.mjs`) holds the
 * body to its exact grammar and to `LISTING_MAX_ENTRIES`, and hands the names
 * on unjudged: the audit must still COUNT a rejected backup-looking name, so
 * the names are judged where they are used, by this one function.
 *
 * A listing is the router's evidence that a file is NOT there. A name it
 * cannot read as one immediate child plainly named, a name given twice, or
 * more names than a conventions folder needs, and the listing is no longer
 * evidence of anything: `validateListing` says which, by a closed code.
 */
import { SOURCE_PRECEDENCE } from './conventions-discovery.mjs';

/**
 * The most entries a listing may hold and still be evidence. The folders read
 * are a vault's root, `wiki-meta/` and `Documentation/`: a root with more
 * immediate children than this is answered "not established", never "absent".
 */
export const LISTING_MAX_ENTRIES = 2000;

/** The longest name an entry may have, in UTF-16 code units (NTFS and ext4 both stop at 255). */
export const ENTRY_MAX_LENGTH = 255;

/** Why a listing is not evidence — a closed list. */
export const LISTING_REFUSALS = Object.freeze([
  'not-a-list',        // the answer is not an array
  'too-many-entries',  // more than LISTING_MAX_ENTRIES
  'entry-rejected',    // an entry that is not an immediate child plainly named (`immediateChildEntry`)
  'duplicate-entry',   // the same entry twice
]);

/**
 * Characters no plain name holds: C0 controls and NUL, DEL, C1 controls, the
 * two Unicode line terminators, and the look-alikes of `/` and `\` (fullwidth
 * solidus and reverse solidus, division slash, fraction slash) — a name that
 * reads as a path to a person is refused like a path. (`%` is not here: it is
 * judged by `percentAmbiguous`.)
 */
// eslint-disable-next-line no-control-regex
const FORBIDDEN = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\uff0f\uff3c\u2215\u2044/\\]/;

/**
 * The names a run WATCHES, folded (`foldEntryName`): every segment of the
 * conventions source paths (`SOURCE_PRECEDENCE` — the file names and their
 * folders), and, as PREFIXES, the backup names of each source file
 * (`CLAUDE.md.bak-`, `conventions.md.bak-`). A frozen constant of this module
 * rather than an argument, so that the four callers cannot pass different
 * lists.
 */
const SOURCE_SEGMENTS = SOURCE_PRECEDENCE.map((p) => p.split('/'));
export const WATCHED_NAMES = Object.freeze([...new Set(SOURCE_SEGMENTS.flat().map((s) => foldName(s)))]);
export const WATCHED_PREFIXES = Object.freeze([...new Set(SOURCE_SEGMENTS.map((s) => foldName(`${s[s.length - 1]}.bak-`)))]);

const HEX = /^[0-9a-fA-F]{2}$/;
const ENCODED_PAIR = /%[0-9a-fA-F]{2}/;
const utf8 = new TextEncoder();
const strictUtf8 = new TextDecoder('utf-8', { fatal: true });

/**
 * At most this many percent-decoding rounds per entry (release review 3: a
 * listing of 2,000 names nested 123 encodings deep took 12 s, synchronously).
 * A name still holding a decodable `%XX` pair after them is AMBIGUOUS. With
 * the length bound, the whole check is linear in the listing's characters.
 */
export const MAX_DECODE_ROUNDS = 2;

/**
 * A name holding `%` is an ordinary name unless it is AMBIGUOUS — unless a
 * reader that percent-decodes it would see another name: one that fails the
 * rules of this module, or one the run watches. Decoded strictly: every `%XX`
 * hex pair becomes its byte, the result must be valid UTF-8 (otherwise
 * ambiguous); a `%` not followed by two hex digits is an ordinary character.
 * "100% done.md" and "50%.md" are names; `CLAUDE%2Emd`, `%2e%2e`,
 * `wiki-meta%2Fconventions.md`, `CLAUDE.md%2Ebak-x` are not.
 *
 * @param {string} name a name without its directory slash
 * @param {number} round the decoding rounds already done (`MAX_DECODE_ROUNDS`)
 * @param {object|null} counters `decodeRounds` and `decodedChars` are counted
 *   there: the tests' measure of the work, not a clock
 * @returns {boolean}
 */
function percentAmbiguous(name, round, counters) {
  if (!ENCODED_PAIR.test(name)) return false;
  if (round >= MAX_DECODE_ROUNDS) return true;
  if (counters) {
    counters.decodeRounds = (counters.decodeRounds ?? 0) + 1;
    counters.decodedChars = (counters.decodedChars ?? 0) + name.length;
  }
  const bytes = [];
  let literal = '';
  const flush = () => { if (literal !== '') { for (const b of utf8.encode(literal)) bytes.push(b); literal = ''; } };
  for (let i = 0; i < name.length;) {
    if (name[i] === '%' && HEX.test(name.slice(i + 1, i + 3))) {
      flush();
      bytes.push(Number.parseInt(name.slice(i + 1, i + 3), 16));
      i += 3;
      continue;
    }
    literal += name[i];
    i += 1;
  }
  flush();
  let decoded;
  try { decoded = strictUtf8.decode(Uint8Array.from(bytes)); } catch { return true; }
  // (a) the decoded name fails the rules — one round deeper, so `%252e` is
  // judged as `%2e` would be, at most `MAX_DECODE_ROUNDS` deep.
  if (!plainName(decoded, round + 1, counters)) return true;
  // (b) the decoded name is one the run watches.
  const folded = foldName(decoded);
  return WATCHED_NAMES.includes(folded) || WATCHED_PREFIXES.some((p) => folded.startsWith(p));
}

/** The rules on a NAME (no directory slash): see `immediateChildEntry`. */
function plainName(name, round = 0, counters = null) {
  if (name === '' || name === '.' || name === '..') return false;
  if (name.length > ENTRY_MAX_LENGTH) return false;
  // An unpaired UTF-16 surrogate is no name any file system writes.
  if (!name.isWellFormed()) return false;
  if (name.endsWith('.') || name.endsWith(' ')) return false;
  if (FORBIDDEN.test(name)) return false;
  if (name.includes('%') && percentAmbiguous(name, round, counters)) return false;
  return true;
}

/**
 * One listed entry, or null when it is not an IMMEDIATE CHILD named plainly.
 * A directory is listed with ONE trailing `/`, which is removed and recorded
 * as `dir`. Refused: a non-string, an empty name, `.` or `..`, a name ending
 * with a dot or a space (Windows drops them, so two names would be one file),
 * a name longer than `ENTRY_MAX_LENGTH`, any character of `FORBIDDEN` — `/`
 * anywhere else, `\`, controls, line terminators, separator look-alikes —
 * and a `%` name that percent-decodes to another reading (`percentAmbiguous`).
 *
 * And a name holding an unpaired UTF-16 surrogate.
 *
 * @param {unknown} raw
 * @param {object|null} [counters] see `percentAmbiguous`
 * @returns {{name: string, dir: boolean} | null}
 */
export function immediateChildEntry(raw, counters = null) {
  if (typeof raw !== 'string') return null;
  const dir = raw.endsWith('/');
  const name = dir ? raw.slice(0, -1) : raw;
  return plainName(name, 0, counters) ? { name, dir } : null;
}

/**
 * Judge a whole listing. Linear in its length, and bounded before the first
 * entry is looked at.
 *
 * @param {unknown} files the listing's array of names
 * @param {{counters?: object}} [options] the work, counted (`percentAmbiguous`)
 * @returns {{ok: true, entries: Array<{raw: string, name: string, dir: boolean}>}
 *   | {ok: false, code: string, entries: Array<{raw: string, name: string, dir: boolean}>,
 *      rejected: string[]}}
 *   On a refusal, `entries` holds the entries that DID pass (a caller may
 *   still read a file it names, never conclude an absence from the listing)
 *   and `rejected` the raw strings that did not — to be counted, never echoed.
 */
export function validateListing(files, { counters = null } = {}) {
  if (!Array.isArray(files)) return { ok: false, code: 'not-a-list', entries: [], rejected: [] };
  if (files.length > LISTING_MAX_ENTRIES) return { ok: false, code: 'too-many-entries', entries: [], rejected: [] };
  const entries = [];
  const rejected = [];
  const seen = new Set();
  let code = null;
  for (const raw of files) {
    const entry = immediateChildEntry(raw, counters);
    if (entry === null) {
      code ??= 'entry-rejected';
      rejected.push(typeof raw === 'string' ? raw : '');
      continue;
    }
    if (seen.has(raw)) {
      code ??= 'duplicate-entry';
      continue;
    }
    seen.add(raw);
    entries.push({ raw, ...entry });
  }
  return code === null ? { ok: true, entries } : { ok: false, code, entries, rejected };
}

/** A name as two spellings of one directory entry compare: NFC, one case — the observer's `foldName`. */
export const foldEntryName = (name) => foldName(name);
function foldName(name) { return String(name).normalize('NFC').toLowerCase(); }
