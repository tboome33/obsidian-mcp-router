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
 * their CANONICAL text — object keys sorted, arrays kept in order (review 7:
 * two `same` entries swapped between calls showed `A` twice; review 8: the
 * same values with their keys written in another order did too). So only
 * entries equal in every value keep the vault's order — and those are
 * interchangeable. Each key is computed once per entry, and only for ties.
 *
 * `skip` is the offset the caller will slice at: a tied group lying wholly
 * before it is skipped whatever its inner order, so its canonical texts are
 * never computed. A group too deep to order therefore blocks only the pages
 * that reach it, and the refusal names the offset just past it (Codex,
 * phase-1 control review: offset 2 past two deep ties still failed, because
 * the whole list was ordered before the slice). A name whose canonical text
 * is too deep ranks after every other name, in one group, ordered (or
 * refused) like any other tie.
 */
export function pagingOrder(matches, skip = 0) {
  // A complete order or a refusal — never an order that is stable only up to
  // a barrier (Codex, phase-1 control review 3: past one, a shallow pair came
  // back in the vault's order). Paging from the barrier refuses, with the
  // offset past the group.
  const { order, barrier } = pagingOrderOf(matches, skip);
  return barrier === undefined ? order : pagingOrderOf(matches, barrier).order;
}

/**
 * `pagingOrder` with its BARRIER: the start of the first tied group too deep
 * to order that a page from `skip` would reach. Files from the barrier on
 * have no stable order, so a page must stop before it — the vault is cut
 * there and its next page starts AT the barrier, where the group is refused
 * with the offset past it (Fable, phase-1 control review: refusing as soon
 * as a page from `skip` could reach the group made the files ranked before it
 * unreachable, and a fan-out lost every vault). `order` is then meaningful up
 * to the barrier only. A group the page STARTS in (or inside) has nothing
 * before it to show: that is refused, unless `refuseAtStart` is false — a
 * page without an offset (a fan-out, a first page) then gets barrier 0 and
 * shows none of the vault's files, with a next page that names it.
 */
export function pagingOrderOf(matches, skip = 0, refuseAtStart = true) {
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
      if (typeof v === 'string') names[i] = { rank: 0, text: v };
      else {
        try { names[i] = { rank: 1, text: canonicalText(v) }; } catch (e) {
          if (e?.code !== UNMEASURABLE) throw e;
          names[i] = { rank: 2, text: '' };
        }
      }
    }
    return names[i];
  };
  const textOf = (i) => {
    if (texts[i] === undefined) texts[i] = canonicalText(matches[i]);
    return texts[i];
  };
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
    if (e - s > 1 && e > skip) {
      // The members whose text can be written are ordered by it; those too
      // deep to write go after them. One alone there is still in a stable
      // place (last); two or more have no order among themselves, and they
      // alone form the barrier — a plain member of the same tie stays
      // reachable (Fable, phase-1 control review 4: it was swallowed into the
      // group and never shown).
      const plain = [];
      const deep = [];
      for (const i of idx.slice(s, e)) {
        try { textOf(i); plain.push(i); } catch (err) {
          if (err?.code !== UNMEASURABLE) throw err;
          deep.push(i);
        }
      }
      plain.sort((a, b) => cmp(texts[a], texts[b]));
      const group = plain.concat(deep);
      for (let k = s; k < e; k += 1) idx[k] = group[k - s];
      if (deep.length > 1) {
        const b = s + plain.length;
        if (b > skip || (b === skip && !refuseAtStart)) return { order: idx.map((i) => matches[i]), barrier: b };
        const refusal = unmeasurableError(
          `results ${b} to ${e - 1} of this vault's paging order tie on score and file name and are each nested more than ${CANONICAL_MAX_DEPTH} levels deep, so they cannot be ordered for paging`,
          `Search this vault alone with fileOffset ${e} to skip them, or narrow the query.`,
        );
        refusal.fileOffset = b;
        refusal.nextFileOffset = e;
        throw refusal;
      }
    }
    s = e;
  }
  return { order: idx.map((i) => matches[i]), barrier: undefined };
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
 */
export function unmeasurableError(what, advice = 'Narrow the query.') {
  const err = new Error(`search: ${what}. ${advice}`);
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

/** Each budgetable entry's files from `fileOffset` on (the page asked for). */
export function sliceFromOffset(entries, fileOffset) {
  if (!fileOffset) return entries;
  return entries.map((e) => (isBudgetable(e) ? { ...e, matches: e.matches.slice(fileOffset) } : e));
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
export function assemblePage(entries, shown, maxMatchesPerFile, held = []) {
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
    // `held[i]`: files past a barrier (`pagingOrderOf`), not offered on this page at all.
    filesNotShown += e.matches.length - shown[i] + (held[i] || 0);
    if (shown[i] < e.matches.length || held[i] > 0) cutVaults.push(e.vault);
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
