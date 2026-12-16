/**
 * A size budget for plain-search responses (RTK borrowings, phase 3).
 *
 * WHY. Measured on 1 481 Claude Code transcripts (phase 0): 229 of 747 plain
 * searches came back too large for the client, which diverted each one to a
 * file the agent then had to re-read in chunks. The weight was not the number
 * of vaults: one search of ONE vault matched 8 notes and returned 16 439 match
 * positions (1 197 876 bytes) — the REST search returns every occurrence of
 * every word of the query ("en", "3"…) in every note it finds. Keeping one
 * position per note would have weighed 1 547 bytes.
 *
 * THIS MODULE IS THE CUT ONLY. Whether to cut is decided by the caller on the
 * MEASURED wire size of the finished response (links and envelope included),
 * never on this module's estimate — the estimate once admitted 55 files for
 * 39 325 estimated characters that serialised to 61 551 (Codex, review 1).
 * The estimate only ranks and packs; the caller re-cuts until the real size
 * fits.
 *
 * The cut, in this order:
 *   1. each file keeps its first `maxMatchesPerFile` match positions and says
 *      how many more it has (`matchesOmitted`);
 *   2. files are admitted by rank, ONE RANK AT A TIME ACROSS THE VAULTS, so a
 *      fan-out shares the budget instead of the first vault taking it all. A
 *      vault stops at its first file that does not fit, so what it shows is a
 *      contiguous run and the rest is one offset away.
 *
 * Never cut: a match object (sent whole or not at all — no `context` is ever
 * sliced), and any entry that is not a list of matches (a vault's error).
 */
import { cmp } from './total-order.mjs';
import { sanitizeResponse, NO_TRUNCATION } from './sanitize.mjs';

export const DEFAULT_MAX_RESPONSE_CHARS = 40_000;
export const DEFAULT_MAX_MATCHES_PER_FILE = 5;

/**
 * The order a CUT answer is paged in: score descending, then file name — a
 * total order the router owns, so `fileOffset` means the same files on every
 * call even if the vault returns tied results in another order (Codex,
 * review 6: `[a,b,c]` then `[b,a,c]` repeated `a` and lost `b`). An answer
 * that fits whole keeps the vault's own order, as it always did. A score that
 * is not a number sorts after every number. A name that is not a string
 * sorts after every string, by its canonical text — never coerced (Codex,
 * review 8: `filename: {toString: "nom"}` threw, and the whole fan-out was
 * lost). Two entries with the same score and the same name are ordered by
 * their canonical text — object keys sorted, arrays kept in order (review 7:
 * two `same` entries swapped between calls showed `A` twice; review 8: the
 * same values with their keys written in another order did too) — and, when
 * that is equal, by the VALUE the entry is sent as: capped to its first
 * `maxMatchesPerFile` positions, sanitised, then written as a canonical text
 * (keys sorted) — what the client receives for it, whatever order its keys
 * are written in. Two entries with one canonical text can still differ on
 * the wire, because the sanitiser and the cap on positions both read the keys
 * in the order written: `ab` and `a\u0000b` are one key once sanitised, and
 * which becomes `ab~2` depends on that order (Codex, phase-1 control review
 * 5); `matches` and `matches\u0000` in the two orders are even equal once
 * sanitised, yet the positions kept come from the raw `matches` key, so the
 * two differ once capped (Codex, control review 7). The second text was the
 * sanitised entry without the cap (reviews 5 and 6), which missed those
 * twins; then the JSON text as the vault wrote it (review 7), which told
 * apart too much: a vault that wrote one entry's keys in another order on
 * the next call, without changing a byte of what is sent for it, moved it
 * past its twin, and one file was sent twice (Codex, control review 9); then
 * the BYTES sent, which a moved key changes too (`memo` written first: same
 * value, other bytes, same defect — Fable, control review 10). The value
 * sent cannot be wrong either way: two entries it tells apart differ for the
 * client, and two it leaves equal — which keep the vault's order — are the
 * same JSON value for the client on a capped page, so which one a page holds
 * makes no difference. (On a last page that fits whole and is sent without
 * the cap, two such entries can still differ below the cap; the page is then
 * the one a vault that never reordered would have sent — review 10, no harm
 * found.) It depends on `maxMatchesPerFile`, so the order
 * is one order for one value of it, which `continueWith` repeats. Each text
 * is computed once per entry, and only for ties.
 *
 * The answer has passed `refuseTooDeep`, so every text here can be written. A
 * direct caller's value too deep for one of them is refused with the same
 * code (`ERR_SEARCH_UNMEASURABLE`), never an uncoded `RangeError`.
 *
 * KNOWN LIMITS, for values no parsed JSON holds (Codex, control review 9): a
 * `score` or `filename` getter that throws is not caught here, and two
 * entries holding a value JSON cannot write (a BigInt) share one fixed text,
 * so they keep the caller's order.
 */
export function pagingOrder(matches, maxMatchesPerFile = 0) {
  const n = matches.length;
  const scores = new Array(n);
  for (let i = 0; i < n; i += 1) {
    const f = matches[i];
    scores[i] = f && typeof f.score === 'number' && Number.isFinite(f.score) ? f.score : -Infinity;
  }
  const names = new Array(n);
  const texts = new Array(n);
  const nameOf = (i) => {
    if (names[i] === undefined) {
      const v = matches[i] && typeof matches[i] === 'object' ? matches[i].filename : undefined;
      names[i] = typeof v === 'string' ? { rank: 0, text: v } : { rank: 1, text: canonicalText(v) };
    }
    return names[i];
  };
  // Canonical text first — the same whatever order the vault writes an
  // entry's keys in from one call to the next (review 8) — then the text as
  // sent, which tells apart exactly the entries the client can tell apart
  // (see above).
  const rawOf = (i) => {
    if (texts[i] === undefined) texts[i] = { raw: canonicalText(matches[i]), sent: undefined };
    return texts[i].raw;
  };
  // The sanitiser and JSON.stringify recurse: on a value too deep for them (a
  // direct caller's — a vault answer was checked first) the stack overflows,
  // and that is the same refusal as a value too deep to order. Anything else
  // they cannot write (a BigInt, a getter that throws) is one fixed text.
  // The value sent decides; its bytes come last and only settle two entries
  // sent as one value with their keys in two orders — swapping those two
  // shows the client nothing.
  const sentOf = (i) => {
    rawOf(i);
    if (texts[i].sent === undefined) {
      try {
        const sent = sanitizeResponse(capPositions(matches[i], maxMatchesPerFile).file, { maxLen: NO_TRUNCATION });
        texts[i].sent = { value: canonicalText(sent), bytes: (typeof sent === 'string' ? sent : JSON.stringify(sent)) ?? '~' };
      } catch (e) {
        if (e instanceof RangeError) throw unmeasurableError('a search result is nested too deep to be ordered for paging');
        if (e && e.code === UNMEASURABLE) throw e;
        texts[i].sent = { value: '~unwritable', bytes: '~unwritable' };
      }
    }
    return texts[i].sent;
  };
  const byText = (a, b) => cmp(rawOf(a), rawOf(b)) || cmp(sentOf(a).value, sentOf(b).value) || cmp(sentOf(a).bytes, sentOf(b).bytes);
  const byScoreAndName = (a, b) => {
    if (scores[a] !== scores[b]) return scores[b] > scores[a] ? 1 : -1;
    const na = nameOf(a);
    const nb = nameOf(b);
    if (na.rank !== nb.rank) return na.rank - nb.rank;
    return cmp(na.text, nb.text);
  };
  const idx = Array.from({ length: n }, (_, i) => i);
  idx.sort(byScoreAndName);
  for (let s = 0; s < n;) {
    let e = s + 1;
    while (e < n && byScoreAndName(idx[s], idx[e]) === 0) e += 1;
    if (e - s > 1) {
      const group = idx.slice(s, e).sort(byText);
      for (let k = s; k < e; k += 1) idx[k] = group[k - s];
    }
    s = e;
  }
  return idx.map((i) => matches[i]);
}

/**
 * The deepest vault answer the search pages or sends, in levels of nested
 * arrays and objects. A search result is a handful of levels deep; this
 * leaves a wide margin and stays far below where serialising gives up (a
 * value 12 000 levels deep overflowed the stack at the wire — Codex, phase-1
 * control review 5). One limit, checked once, before anything else reads the
 * answer, instead of the measurements and the "barrier" that each found
 * their own depth to fail at.
 */
export const MAX_RESULT_DEPTH = 512;

/**
 * Refuse a vault answer nested deeper than `MAX_RESULT_DEPTH`, with the code
 * `ERR_SEARCH_UNMEASURABLE`. Iterative, and it stops at the limit, so the
 * check itself never overflows; a cycle (never from parsed JSON) is deeper
 * than any limit and is refused the same way.
 *
 * What is counted is the nesting of ARRAYS AND OBJECTS: the answer is level
 * 0, and an array or object at level `MAX_RESULT_DEPTH` is refused. A number,
 * a string, a boolean or null adds no level — it is written inside its
 * parent without another step down — so one held by a level-511 parent is
 * accepted (Codex, phase-1 control review 7, asked which it was).
 *
 * Its memory is one frame per container on the CURRENT path (at most
 * `MAX_RESULT_DEPTH`), never one entry per child: a first version pushed every
 * child, primitives included, and a valid 76 MiB answer of 40 million numbers
 * two levels deep exhausted the heap and aborted the router, which serialised
 * the same answer fine (Fable, phase-1 control review 6). Arrays are walked by
 * index, so no key string is made for them; an object's keys are listed once
 * while it is on the path, which costs what the object's own keys already
 * cost.
 *
 * Each array or object is walked ONCE: when its walk ends, its height (how
 * many levels of arrays and objects it holds below itself) is remembered, and
 * meeting it again — a value shared by several parents, never from parsed
 * JSON — only adds that height to the level it is met at. So shared values
 * cost their size, not their number of paths (2^40 for a chain of 40 —
 * Fable, control review 6), and not one more walk per deeper place either
 * (Codex, control review 7: a tail met at n depths was read n times over).
 *
 * The heights are kept in SEVERAL Maps of at most `memoChunk` entries each: a
 * single Map stops near 2^24 entries with an uncoded `RangeError`, and a
 * shallow answer of 17 million empty arrays, which the router writes fine,
 * was refused that way (Fable, control review 8). `memoChunk` is a parameter
 * only so that a test can cross a chunk boundary with a small answer; it is
 * brought back between 1 and the default, so no value of it can reach a
 * Map's limit, and nothing in the router passes it. A height is looked up in
 * every map, so the check costs one probe per 2^23 arrays or objects already
 * walked — two probes for the 17 million above; with a chunk of 1, a test's
 * setting, that is one probe per value walked (Codex, control review 9).
 */
const HEIGHT_MEMO_CHUNK = 1 << 23;

export function refuseTooDeep(answer, { memoChunk = HEIGHT_MEMO_CHUNK } = {}) {
  if (answer === null || typeof answer !== 'object') return;
  const tooDeep = () => unmeasurableError(`this vault answered a value nested more than ${MAX_RESULT_DEPTH} levels deep, which cannot be sent`);
  const chunk = Number.isInteger(memoChunk) && memoChunk >= 1 && memoChunk < HEIGHT_MEMO_CHUNK ? memoChunk : HEIGHT_MEMO_CHUNK;
  // Array or object, once walked → levels below it.
  const memos = [new Map()];
  const heights = {
    get(v) {
      for (const m of memos) {
        const h = m.get(v);
        if (h !== undefined) return h;
      }
      return undefined;
    },
    set(v, h) {
      if (memos[memos.length - 1].size >= chunk) memos.push(new Map());
      memos[memos.length - 1].set(v, h);
    },
  };
  const frameOf = (v) => ({ v, keys: Array.isArray(v) ? null : Object.keys(v), i: 0, below: 0 });
  const stack = [frameOf(answer)];
  while (stack.length) {
    const f = stack[stack.length - 1];
    const n = f.keys ? f.keys.length : f.v.length;
    if (f.i >= n) {
      stack.pop();
      heights.set(f.v, f.below);
      if (stack.length) {
        const parent = stack[stack.length - 1];
        if (f.below + 1 > parent.below) parent.below = f.below + 1;
      }
      continue;
    }
    const child = f.keys ? f.v[f.keys[f.i]] : f.v[f.i];
    f.i += 1;
    if (child === null || typeof child !== 'object') continue;
    // The child's level: the answer is level 0 and sits alone on the stack
    // while its own children are read.
    const level = stack.length;
    const known = heights.get(child);
    if (known !== undefined) {
      if (level + known >= MAX_RESULT_DEPTH) throw tooDeep();
      if (known + 1 > f.below) f.below = known + 1;
      continue;
    }
    if (level >= MAX_RESULT_DEPTH) throw tooDeep();
    stack.push(frameOf(child));
  }
}

/**
 * A text that depends only on a JSON value's VALUES: object keys sorted (by
 * `cmp`), arrays in order, a value JSON cannot write (undefined, a function)
 * written as a fixed marker. Never coerces; throws only past
 * `CANONICAL_MAX_DEPTH` (a coded refusal, see below).
 *
 * No depth limit at all. A cap at 64 levels wrote every deeper value as one
 * marker, so two entries differing only below it got the same text and a
 * vault that swapped them between calls paged one twice and the other never
 * (Codex, phase-1 review 7, reproduced on main). A recursive walk then
 * overflowed the stack on a very deep value, and its fallback — one marker
 * for the whole value — confused two entries again, this time reachably: a
 * position 12 000 levels deep is left out of a page by `maxMatchesPerFile`
 * but still entered the tie-break (Codex, phase-1 review 9). So the walk is
 * iterative, on its own stack: any depth the heap holds is written in full.
 * A cycle — only possible from a caller that does not parse JSON — is cut
 * where it closes and says how many levels up it points (`~cycle1` for an
 * object holding itself), so two different cycles get two texts. A getter
 * that throws (again only from such a caller) makes the whole text
 * `~unreadable`.
 */
export function canonicalText(value) {
  // Keys repeat from object to object: each is quoted once.
  const quoted = new Map();
  const quote = (k) => {
    let q = quoted.get(k);
    if (q === undefined) { q = JSON.stringify(k); quoted.set(k, q); }
    return q;
  };
  const parts = [];
  const stack = []; // frames: { v, keys (null for an array), i }
  const onPath = new Map(); // object → its index in `stack`
  const enter = (v) => {
    if (v === null) { parts.push('null'); return; }
    const t = typeof v;
    if (t === 'string') { parts.push(JSON.stringify(v)); return; }
    if (t === 'number') { parts.push(Number.isFinite(v) ? String(v) : 'null'); return; }
    if (t === 'boolean') { parts.push(v ? 'true' : 'false'); return; }
    if (t !== 'object') { parts.push('~'); return; }
    const at = onPath.get(v);
    if (at !== undefined) { parts.push(`~cycle${stack.length - at}`); return; }
    if (stack.length >= CANONICAL_MAX_DEPTH) throw TOO_DEEP;
    onPath.set(v, stack.length);
    if (Array.isArray(v)) {
      parts.push('[');
      stack.push({ v, keys: null, i: 0 });
    } else {
      let keys = Object.keys(v);
      // Already in order (the usual case): no sort.
      for (let i = 1; i < keys.length; i += 1) {
        if (cmp(keys[i - 1], keys[i]) > 0) { keys = keys.slice().sort(cmp); break; }
      }
      parts.push('{');
      stack.push({ v, keys, i: 0 });
    }
  };
  try {
    enter(value);
    while (stack.length) {
      const f = stack[stack.length - 1];
      const n = f.keys ? f.keys.length : f.v.length;
      if (f.i >= n) {
        parts.push(f.keys ? '}' : ']');
        stack.pop();
        onPath.delete(f.v);
        continue;
      }
      if (f.i) parts.push(',');
      if (f.keys) {
        const k = f.keys[f.i];
        f.i += 1;
        parts.push(`${quote(k)}:`);
        enter(f.v[k]);
      } else {
        const x = f.v[f.i];
        f.i += 1;
        enter(x);
      }
    }
    return parts.join('');
  } catch (e) {
    if (e === TOO_DEEP) throw unmeasurableError(`a search result nested more than ${CANONICAL_MAX_DEPTH} levels deep cannot be ordered for paging`);
    // Anything else — a getter that throws, even one throwing an error coded
    // like ours — is the caller's value being unreadable, not too deep.
    return '~unreadable';
  }
}

/**
 * The deepest value `canonicalText` walks. The iterative walk's memory grows
 * with depth, and a heap exhaustion is a fatal abort no `catch` sees: a
 * vault answering ~100 MB of valid JSON nested 26 million levels deep killed
 * the router in the tie-break (Fable, phase-1 review 10). A million levels is
 * a hundred times deeper than any page that can be written (serialising
 * gives up near ten thousand) and far past the 12 000-level position of
 * review 9; past it the search is refused with a reason — never a shared
 * marker, which would confuse two entries again.
 */
export const CANONICAL_MAX_DEPTH = 1_000_000;
const TOO_DEEP = Symbol('too deep');
const UNMEASURABLE = 'ERR_SEARCH_UNMEASURABLE';

/**
 * The refusal for an answer this router cannot measure or order. Coded like
 * the other search refusals, so a caller can tell it from a vault failure.
 * Private to this module: its one outside caller went with the simplification.
 */
function unmeasurableError(what) {
  const err = new Error(`search: ${what}. Narrow the query.`);
  err.code = UNMEASURABLE;
  return err;
}

/**
 * A rough weight of one file entry once on the wire — the packer's default
 * cost, for callers that cannot measure. The search tool passes the exact
 * size instead (see `costOf` in `cutToBudget`). The wire is compact JSON
 * since RTK phase 1 (`wireTextOf`), so the entry's compact text plus the
 * comma that separates it from the next one.
 */
export function fileCost(file) {
  let text;
  try { text = JSON.stringify(file) ?? ''; } catch { text = ''; }
  return text.length + 1;
}

export function isBudgetable(entry) {
  return !!entry && typeof entry === 'object' && Array.isArray(entry.matches);
}

const KNOBS = ['maxResponseChars', 'maxMatchesPerFile', 'fileOffset'];

/**
 * Why these arguments must be refused, or null. Pure and synchronous, so the
 * dispatcher can ask it BEFORE anything contacts a vault (the click-to-open
 * warm-up, the first-contact maintenance — Codex, review 1).
 *
 * @param {object} args the `search` arguments
 * @param {(v: unknown) => boolean} isSelector "*" / "@bound"
 * @returns {Error|null}
 */
export function searchBudgetRefusal(args, isSelector) {
  for (const name of KNOBS) {
    const v = args?.[name];
    if (v !== undefined && !(Number.isInteger(v) && v >= 0)) {
      let shown;
      try { shown = JSON.stringify(v) ?? String(v); } catch { shown = '(unprintable)'; }
      const err = new Error(`search: ${name} must be a whole number >= 0 (got ${shown}).`);
      err.code = 'ERR_SEARCH_BAD_ARGUMENT';
      return err;
    }
  }
  // PRESENT, zero included (Codex, review 8): an offset is counted in one
  // vault's paging order, and a multi-vault page is not paged that way.
  if (args?.fileOffset !== undefined && isSelector(args?.vault)) {
    const err = new Error('search: fileOffset applies to one vault. Name the vault — a multi-vault answer gives, '
      + 'for each cut vault, the arguments of the next call in truncated.continueWith.');
    err.code = 'ERR_SEARCH_BAD_ARGUMENT';
    return err;
  }
  return null;
}

/** The three knobs with their defaults. Call `searchBudgetRefusal` first. */
export function resolveBudgetOptions({ maxResponseChars, maxMatchesPerFile, fileOffset } = {}) {
  const refusal = searchBudgetRefusal({ maxResponseChars, maxMatchesPerFile, fileOffset }, () => false);
  if (refusal) throw refusal;
  return {
    maxResponseChars: maxResponseChars ?? DEFAULT_MAX_RESPONSE_CHARS,
    maxMatchesPerFile: maxMatchesPerFile ?? DEFAULT_MAX_MATCHES_PER_FILE,
    fileOffset: fileOffset ?? 0,
  };
}

function capPositions(file, max) {
  if (max === 0 || !file || typeof file !== 'object' || !Array.isArray(file.matches) || file.matches.length <= max) {
    return { file, omitted: 0 };
  }
  const omitted = file.matches.length - max;
  return { file: { ...file, matches: file.matches.slice(0, max), matchesOmitted: omitted }, omitted };
}

/**
 * The page made of the first `shown[i]` files of each entry, each file capped
 * to its first positions — plus the counts the `budget` field reports.
 *
 * @param {object[]} entries
 * @param {number[]} shown
 * @param {number} maxMatchesPerFile
 */
export function assemblePage(entries, shown, maxMatchesPerFile) {
  let filesShown = 0;
  let filesNotShown = 0;
  let matchPositionsOmitted = 0;
  const cutVaults = [];
  const out = entries.map((e, i) => {
    if (!isBudgetable(e)) return e;
    const kept = [];
    for (let k = 0; k < shown[i]; k += 1) {
      const r = capPositions(e.matches[k], maxMatchesPerFile);
      kept.push(r.file);
      matchPositionsOmitted += r.omitted;
    }
    filesShown += shown[i];
    filesNotShown += e.matches.length - shown[i];
    if (shown[i] < e.matches.length) cutVaults.push(e.vault);
    return { ...e, matches: kept };
  });
  return { entries: out, shown, counts: { filesShown, filesNotShown, matchPositionsOmitted, cutVaults } };
}

/** The file at rank `k` of entry `e`, capped to its first positions. */
export function cappedFile(e, k, maxMatchesPerFile) {
  return capPositions(e.matches[k], maxMatchesPerFile).file;
}

/**
 * Pack files into `target` characters, ONE RANK AT A TIME ACROSS THE VAULTS:
 * the first file of every vault, then the second… A vault whose next file
 * does not fit is SUSPENDED — it stops there, so what it shows is always a
 * contiguous run — while the other vaults go on (a large file in one vault
 * once evicted every small file of the others — Codex, review 3). A vault
 * with nothing left leaves the rotation, so a round costs only the vaults
 * still in it.
 *
 * @param {object[]} entries one per vault (unbudgetable ones are left as they are)
 * @param {{ target: number, maxMatchesPerFile: number,
 *           costOf?: (i: number, k: number, file: object) => number,
 *           forceFirst?: boolean }} opts
 *   `costOf` is the weight of the capped file at rank k of entry i (the tool
 *   passes the exact size on the wire; the default is an estimate).
 *   `forceFirst` admits the first file of the whole response when nothing
 *   fits (an empty answer to a search that found something is worse).
 * @returns {{ entries: object[], shown: number[], counts: object, order: number[] }}
 *   `order` lists the entry index of each admitted file, in admission order.
 */
export function cutToBudget(entries, {
  target, maxMatchesPerFile, costOf = (_i, _k, file) => fileCost(file), forceFirst = true,
}) {
  const shown = entries.map(() => 0);
  const order = [];
  let used = 0;
  let active = entries.map((e, i) => i).filter((i) => isBudgetable(entries[i]) && entries[i].matches.length > 0);
  while (active.length) {
    const next = [];
    for (const i of active) {
      const k = shown[i];
      const c = costOf(i, k, cappedFile(entries[i], k, maxMatchesPerFile));
      if (used + c > target) continue; // suspended: this vault stops here
      used += c;
      shown[i] += 1;
      order.push(i);
      if (shown[i] < entries[i].matches.length) next.push(i);
    }
    active = next;
  }
  if (forceFirst && order.length === 0) {
    const first = entries.findIndex((e) => isBudgetable(e) && e.matches.length > 0);
    if (first !== -1) { shown[first] = 1; order.push(first); }
  }
  return { ...assemblePage(entries, shown, maxMatchesPerFile), order };
}

/**
 * Why a finished response is still over the budget — stated only from what
 * the caller MEASURED (Codex, review 2: an empty answer whose envelope was too
 * large was once blamed on a "first file" it did not have).
 *   - 'first-file': the envelope alone fits, MEASURED without any file, and
 *     the one file shown does not;
 *   - 'envelope': the envelope alone — measured without any file — exceeds
 *     the budget (Codex, review 3: deducing this from the file count blamed a
 *     small file for a 1 474-character envelope);
 *   - 'files': the envelope alone fits, and the several files shown do not;
 *   - 'not-converged': a fallback that the tool does not reach today.
 *
 * The 'envelope' wording is the LONGEST of the three, and that is what makes
 * one measurement decide truthfully (Codex, review 7): the tool measures the
 * page without its files under the 'envelope' wording. Over → 'envelope' is
 * true as sent. Under → the same page under a shorter wording is under too,
 * so 'first-file' / 'files' is true as sent. A test holds the lengths.
 */
export const OVER_REASONS = {
  'first-file': 'no page the router tried fits, and this fallback page shows one file (with its first positions) rather than none — that file is what does not fit.',
  files: 'no page the router tried fits; this is the smallest page it measured, and the files it shows do not fit together (a vault cut costs more than the files it would hide).',
  envelope: 'what is not a file (the query, the vaults\' errors, the scope report, the budget note, an answer that is not a list of files) alone exceeds it, measured on this very page without any of its files.',
  'not-converged': 'the cut could not bring it under the budget.',
};

/**
 * The `budget` field: counts, the measured size, and a note chosen from what
 * was ACTUALLY left out — never a claim the response does not bear out.
 */
export function describeBudget({
  maxResponseChars, maxMatchesPerFile, counts, responseChars, multiVault, overReason = 'first-file', over: forcedOver,
  stuckVaults,
}) {
  const parts = [];
  if (counts.matchPositionsOmitted > 0) {
    parts.push(`${counts.matchPositionsOmitted} match position(s) were left out: each file shows at most its first `
      + `${maxMatchesPerFile} (see matchesOmitted). The file is a match either way — read it with get_file to see `
      + 'every occurrence.');
  }
  if (counts.filesNotShown > 0) {
    // Only a vault whose next page can be named is pointed at continueWith;
    // one that cannot (`continueWith: null`) is said to be stuck (Codex,
    // review 5: the note invited a call the entry itself refused).
    const stuck = stuckVaults ?? 0;
    const cut = counts.cutVaults.length;
    const how = stuck >= cut
      ? `Their vault${cut > 1 ? 's' : ''} cannot be named in a next call (truncated.continueWith is null — see `
        + 'truncated.continueNote): narrow the query, and tell the user.'
      : `To get them, call search with the arguments in truncated.continueWith${multiVault ? ` of each cut vault entry${stuck ? ' whose continueWith is not null' : ''}` : ''}, `
        + `plus the same query — or narrow the query.${stuck ? ` ${stuck} cut vault(s) cannot be named (continueWith is null): tell the user.` : ''}`;
    parts.push(`${counts.filesNotShown} matching file(s) were not shown`
      + `${multiVault ? ` (in ${cut} vault(s))` : ''}. ${how}`);
  }
  // `over` may be decided by the caller: the tool settles the ORDINARY wording
  // first, and adds the overshoot wording only when that ordinary page is
  // already over — the overshoot text once caused the overshoot it described
  // (Codex, review 4).
  const over = forcedOver ?? responseChars > maxResponseChars;
  const lead = over
    ? `This response is ${responseChars} characters, OVER the ${maxResponseChars} budget: `
      + `${OVER_REASONS[overReason] ?? OVER_REASONS['not-converged']} A client may divert it to a file.`
    : `This response was cut to stay under ${maxResponseChars} characters, the size a client can show without `
      + 'diverting it to a file.';
  return {
    maxResponseChars,
    maxMatchesPerFile,
    responseChars,
    ...(over ? { overBudget: true, overBudgetReason: overReason } : {}),
    filesShown: counts.filesShown,
    filesNotShown: counts.filesNotShown,
    matchPositionsOmitted: counts.matchPositionsOmitted,
    note: [lead, ...parts, 'The budget never shortens a match: each one is shown whole or not at all.'].join(' '),
  };
}
