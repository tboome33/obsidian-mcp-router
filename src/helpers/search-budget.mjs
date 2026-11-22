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
 * WHAT. Below the budget a response is returned UNTOUCHED, byte for byte.
 * Above it, two cuts, in this order:
 *   1. each note keeps its first `maxMatchesPerFile` match positions, and says
 *      how many more it has (`matchesOmitted`);
 *   2. if that is still too large, notes are admitted by rank, one rank at a
 *      time across the vaults (rank 1 of every vault, then rank 2…), so a
 *      fan-out shares the budget instead of the first vault taking it all.
 *      A vault stops at its first note that does not fit, so what it shows is
 *      always a contiguous run and the rest is asked for with one offset.
 *
 * NOTHING IS CUT SILENTLY: every cut vault carries `truncated` with the exact
 * arguments that fetch the rest, and the response carries `budget`, with the
 * counts and a note. Text is never shortened: a match's `context` is the note's
 * own text and is either sent whole or not at all. Entries that are not a list
 * of matches (a vault's error) are never touched — errors stay visible.
 */

export const DEFAULT_MAX_RESPONSE_CHARS = 40_000;
export const DEFAULT_MAX_MATCHES_PER_FILE = 5;

/** Pretty-printing nests a file 3–4 levels deep: two spaces per level, per line. */
const INDENT_PER_LINE = 8;
/** Room for the file's click-to-open link, added after the budget ran. */
const LINK_ALLOWANCE = 250;

/** The estimated weight of one file entry once on the wire. */
export function fileCost(file) {
  let text;
  try { text = JSON.stringify(file, null, 2) ?? ''; } catch { text = ''; }
  let lines = 1;
  for (let i = 0; i < text.length; i += 1) if (text.charCodeAt(i) === 10) lines += 1;
  return text.length + lines * INDENT_PER_LINE + LINK_ALLOWANCE;
}

function isBudgetable(entry) {
  return !!entry && typeof entry === 'object' && Array.isArray(entry.matches);
}

/** A non-negative integer, or the fallback. `0` means "no limit" for the two caps. */
function wholeOr(value, fallback) {
  return Number.isInteger(value) && value >= 0 ? value : fallback;
}

/**
 * Validate and default the three caller-facing knobs. Throws on a value that
 * is present but not a non-negative integer, so a typo is never read as "no
 * limit".
 */
export function resolveBudgetOptions({ maxResponseChars, maxMatchesPerFile, fileOffset } = {}) {
  for (const [name, v] of [['maxResponseChars', maxResponseChars], ['maxMatchesPerFile', maxMatchesPerFile], ['fileOffset', fileOffset]]) {
    if (v !== undefined && !(Number.isInteger(v) && v >= 0)) {
      throw new Error(`search: ${name} must be a whole number >= 0 (got ${JSON.stringify(v) ?? String(v)}).`);
    }
  }
  return {
    maxResponseChars: wholeOr(maxResponseChars, DEFAULT_MAX_RESPONSE_CHARS),
    maxMatchesPerFile: wholeOr(maxMatchesPerFile, DEFAULT_MAX_MATCHES_PER_FILE),
    fileOffset: wholeOr(fileOffset, 0),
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
 * Apply the budget to a list of entries `{ vault?, matches: [...] }` (one per
 * vault; a single-vault search passes one entry).
 *
 * @param {object[]} entries
 * @param {{ maxResponseChars: number, maxMatchesPerFile: number, fileOffset: number,
 *           continueArgs: (entry: object, nextOffset: number) => object }} opts
 *   `continueArgs` builds the arguments of the call that fetches the rest.
 * @returns {{ entries: object[], budget: object|null }} `budget` is null — and
 *   `entries` is the input array itself — when nothing was cut.
 */
export function applySearchBudget(entries, { maxResponseChars, maxMatchesPerFile, fileOffset = 0, continueArgs }) {
  const list = entries.map((e) => (isBudgetable(e) && fileOffset > 0
    ? { entry: e, files: e.matches.slice(fileOffset), skipped: Math.min(fileOffset, e.matches.length) }
    : { entry: e, files: isBudgetable(e) ? e.matches : null, skipped: 0 }));

  const total = list.reduce((sum, x) => sum + (x.files ? x.files.reduce((s, f) => s + fileCost(f), 0) : 0), 0);
  if (maxResponseChars === 0 || total <= maxResponseChars) {
    if (fileOffset === 0) return { entries, budget: null };
    // An offset was asked for: the slice is the answer, uncut.
    return {
      entries: list.map((x) => (x.files ? { ...x.entry, matches: x.files } : x.entry)),
      budget: null,
    };
  }

  // Cut 1 — match positions per file.
  const capped = list.map((x) => {
    if (!x.files) return x;
    const results = x.files.map((f) => capPositions(f, maxMatchesPerFile));
    const files = results.map((r) => r.file);
    return { ...x, files, omitted: results.map((r) => r.omitted), costs: files.map(fileCost) };
  });

  // Cut 2 — files, one rank at a time across the vaults.
  const shown = capped.map(() => 0);
  const stopped = capped.map((x) => !x.files);
  let used = 0;
  let admittedAny = false;
  for (let rank = 0; ; rank += 1) {
    let progressed = false;
    capped.forEach((x, i) => {
      if (stopped[i]) return;
      if (rank >= x.files.length) { stopped[i] = true; return; }
      const c = x.costs[rank];
      // The first file of the whole response is always admitted: an empty
      // answer to a search that found something would be worse than a big one.
      if (used + c <= maxResponseChars || !admittedAny) {
        used += c;
        shown[i] += 1;
        admittedAny = true;
        progressed = true;
      } else {
        stopped[i] = true;
      }
    });
    if (!progressed) break;
  }

  // Counted on the files SHOWN only: a file not shown is announced as such.
  let positionsOmitted = 0;
  capped.forEach((x, i) => {
    if (x.files) for (let k = 0; k < shown[i]; k += 1) positionsOmitted += x.omitted[k];
  });
  let filesShown = 0;
  let filesTotal = 0;
  const cutVaults = [];
  const out = capped.map((x, i) => {
    if (!x.files) return x.entry;
    const n = x.files.length;
    filesShown += shown[i];
    filesTotal += n;
    const next = { ...x.entry, matches: x.files.slice(0, shown[i]) };
    if (shown[i] < n) {
      const from = fileOffset + shown[i];
      next.truncated = {
        filesShown: shown[i],
        filesNotShown: n - shown[i],
        // Files are counted in the vault's own answer order, which a later
        // call repeats as long as the vault's content has not changed.
        firstFileShown: fileOffset,
        continueWith: continueArgs(x.entry, from),
      };
      cutVaults.push(x.entry.vault);
    }
    return next;
  });

  const filesNotShown = filesTotal - filesShown;
  const parts = [];
  if (positionsOmitted > 0) {
    parts.push(`${positionsOmitted} match position(s) were left out: each file shows at most its first ${maxMatchesPerFile} `
      + '(see matchesOmitted). The file is a match either way — read it with get_file to see every occurrence.');
  }
  if (filesNotShown > 0) {
    parts.push(`${filesNotShown} matching file(s) were not shown${cutVaults.length > 1 || entries.length > 1 ? ` (in ${cutVaults.length} vault(s))` : ''}. `
      + 'To get them, call search again with the arguments in truncated.continueWith'
      + `${entries.length > 1 ? ' of each vault entry' : ''}, or narrow the query.`);
  }
  return {
    entries: out,
    budget: {
      maxResponseChars,
      maxMatchesPerFile,
      filesShown,
      filesNotShown,
      matchPositionsOmitted: positionsOmitted,
      note: `This response was cut to stay under ${maxResponseChars} characters, the size a client can show without `
        + `diverting it to a file. ${parts.join(' ')} Nothing in a shown match was shortened.`,
    },
  };
}
