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

export const DEFAULT_MAX_RESPONSE_CHARS = 40_000;
export const DEFAULT_MAX_MATCHES_PER_FILE = 5;

/** Pretty-printing nests a file 3–4 levels deep: two spaces per level, per line. */
const INDENT_PER_LINE = 8;
/**
 * The estimated weight of one file entry once on the wire. `linkAllowance` is
 * the room its click-to-open link takes — the caller derives it from the links
 * actually present (0 when the vault has none: a flat 250 per file once made
 * a link-less answer show 93/260 files when 260/260 fitted — Codex, review 2).
 */
export function fileCost(file, linkAllowance = 0) {
  let text;
  try { text = JSON.stringify(file, null, 2) ?? ''; } catch { text = ''; }
  let lines = 1;
  for (let i = 0; i < text.length; i += 1) if (text.charCodeAt(i) === 10) lines += 1;
  return text.length + lines * INDENT_PER_LINE + linkAllowance;
}

/**
 * The average wire room one link takes in these entries' link maps (key, URL,
 * quotes, separator and indentation), or 0 when there is none.
 */
export function averageLinkCost(entries) {
  let total = 0;
  let count = 0;
  for (const e of entries) {
    const links = e && typeof e === 'object' && e.clickToOpenLinks;
    if (!links || typeof links !== 'object') continue;
    for (const [k, v] of Object.entries(links)) {
      total += (JSON.stringify(k)?.length ?? 0) + (JSON.stringify(v)?.length ?? 0) + 4 + INDENT_PER_LINE;
      count += 1;
    }
  }
  return count ? Math.ceil(total / count) : 0;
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
  if (args?.fileOffset > 0 && isSelector(args?.vault)) {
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
 * Cut a list of entries `{ vault?, matches: [...] }` (already sliced to the
 * page asked for) to an ESTIMATED `target` characters.
 *
 * @param {object[]} entries
 * @param {{ target: number, maxMatchesPerFile: number, maxFiles?: number, linkAllowance?: number }} opts
 *   `maxFiles` caps the files admitted in total, whatever the estimate says:
 *   the caller lowers it after a measured overshoot, so every retry shows
 *   strictly fewer files (an estimate-only retry once plateaued at the same
 *   too-large page for all its attempts — Codex, review 2).
 * @returns {{ entries: object[], shown: number[], counts: object }}
 *   `shown[i]` files of entry i are kept (0 for an unbudgetable entry);
 *   `counts` = { filesShown, filesNotShown, matchPositionsOmitted, cutVaults }.
 */
export function cutToBudget(entries, { target, maxMatchesPerFile, maxFiles = Infinity, linkAllowance = 0 }) {
  // Cut 1 — match positions per file. Costs are computed lazily, per rank
  // actually reached: a 10 000-file answer pays for the files it inspects.
  const capped = entries.map((e) => (isBudgetable(e)
    ? { entry: e, files: e.matches, cache: new Map() }
    : { entry: e, files: null }));
  const at = (x, k) => {
    let r = x.cache.get(k);
    if (!r) {
      r = capPositions(x.files[k], maxMatchesPerFile);
      r.cost = fileCost(r.file, linkAllowance);
      x.cache.set(k, r);
    }
    return r;
  };

  // Cut 2 — files, one rank at a time across the vaults.
  const shown = capped.map(() => 0);
  const stopped = capped.map((x) => !x.files);
  let used = 0;
  let admitted = 0;
  for (let rank = 0; ; rank += 1) {
    let progressed = false;
    capped.forEach((x, i) => {
      if (stopped[i]) return;
      if (rank >= x.files.length) { stopped[i] = true; return; }
      const c = at(x, rank).cost;
      // The first file of the whole response is always admitted: an empty
      // answer to a search that found something would be worse than a big one.
      // The caller reports it when that file alone exceeds the budget.
      if (admitted === 0 || (used + c <= target && admitted < maxFiles)) {
        used += c;
        shown[i] += 1;
        admitted += 1;
        progressed = true;
      } else {
        stopped[i] = true;
      }
    });
    if (!progressed) break;
  }

  let filesShown = 0;
  let filesNotShown = 0;
  let matchPositionsOmitted = 0;
  const cutVaults = [];
  const out = capped.map((x, i) => {
    if (!x.files) return x.entry;
    const kept = [];
    for (let k = 0; k < shown[i]; k += 1) {
      const r = at(x, k);
      kept.push(r.file);
      matchPositionsOmitted += r.omitted;
    }
    filesShown += shown[i];
    filesNotShown += x.files.length - shown[i];
    if (shown[i] < x.files.length) cutVaults.push(x.entry.vault);
    return { ...x.entry, matches: kept };
  });
  return { entries: out, shown, counts: { filesShown, filesNotShown, matchPositionsOmitted, cutVaults } };
}

/**
 * Why a finished response is still over the budget — stated only from what
 * the caller MEASURED (Codex, review 2: an empty answer whose envelope was too
 * large was once blamed on a "first file" it did not have).
 *   - 'first-file': one file is shown, and it is the only one the cut left;
 *   - 'envelope': no file is shown — the query echo, errors or scope report
 *     alone exceed the budget;
 *   - 'not-converged': the cut stopped with several files and still over.
 */
const OVER_REASONS = {
  'first-file': 'its first matching file alone does not fit, and is shown whole rather than not at all.',
  envelope: 'no file is shown — what is left (the query, the vaults\' errors, the scope report) alone exceeds it.',
  'not-converged': 'the cut could not bring it under the budget.',
};

/**
 * The `budget` field: counts, the measured size, and a note chosen from what
 * was ACTUALLY left out — never a claim the response does not bear out.
 */
export function describeBudget({ maxResponseChars, maxMatchesPerFile, counts, responseChars, multiVault, overReason = 'first-file' }) {
  const parts = [];
  if (counts.matchPositionsOmitted > 0) {
    parts.push(`${counts.matchPositionsOmitted} match position(s) were left out: each file shows at most its first `
      + `${maxMatchesPerFile} (see matchesOmitted). The file is a match either way — read it with get_file to see `
      + 'every occurrence.');
  }
  if (counts.filesNotShown > 0) {
    parts.push(`${counts.filesNotShown} matching file(s) were not shown`
      + `${multiVault ? ` (in ${counts.cutVaults.length} vault(s))` : ''}. To get them, call search with the `
      + `arguments in truncated.continueWith${multiVault ? ' of each cut vault entry' : ''}, plus the same query — `
      + 'or narrow the query.');
  }
  const over = responseChars > maxResponseChars;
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
