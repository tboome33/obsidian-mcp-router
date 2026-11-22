import { searchSimple } from '../rest-client.mjs';
import { collectClickToOpenLinks, vaultPathsIn } from '../helpers/click-to-open-walker.mjs';
import { wireTextOf } from '../helpers/sanitize.mjs';
import {
  resolveSearchScope, scopeReport, fanOut, plainSearchFailureOf, isReservedSearchSelector,
} from '../helpers/search-scope.mjs';
import {
  searchBudgetRefusal, resolveBudgetOptions, cutToBudget, describeBudget, isBudgetable, assemblePage, cappedFile,
  pagingOrder,
} from '../helpers/search-budget.mjs';

/**
 * Why a `search` call must be refused before ANY vault is contacted — the
 * dispatcher asks this before the click-to-open warm-up and skips the
 * first-contact maintenance for it (Codex, reviews 1 and 2). Null when fine.
 */
export function searchArgsRefusal(args) {
  const budget = searchBudgetRefusal(args, isReservedSearchSelector);
  if (budget) return budget;
  if (!args?.query) {
    // The message the handler always gave; now also given before any contact.
    const err = new Error('Missing required argument: query');
    err.code = 'ERR_SEARCH_BAD_ARGUMENT';
    return err;
  }
  // The schema's types, enforced before any contact: the MCP layer does not
  // apply them, and `query: 37` or `contextLength: "twenty"` once reached the
  // vault (Codex, review 6).
  if (typeof args.query !== 'string') {
    const err = new Error(`search: query must be a string (got ${typeof args.query}).`);
    err.code = 'ERR_SEARCH_BAD_ARGUMENT';
    return err;
  }
  const cl = args.contextLength;
  if (cl !== undefined && !(typeof cl === 'number' && Number.isFinite(cl) && cl >= 0)) {
    let shown;
    try { shown = JSON.stringify(cl) ?? String(cl); } catch { shown = '(unprintable)'; }
    const err = new Error(`search: contextLength must be a number >= 0 (got ${shown}).`);
    err.code = 'ERR_SEARCH_BAD_ARGUMENT';
    return err;
  }
  return null;
}

/**
 * The size the client receives: `wireTextOf` is what `wrapResult` sends —
 * sanitised, then serialised — so the budget measures the real text, not an
 * approximation of it (Codex, review 2).
 */
function wireLength(obj) {
  try { return wireTextOf(obj).length; } catch { return Infinity; }
}

/**
 * Would a client that copies `name` from this response, and passes it back as
 * `vault`, reach the same vault descriptor? The copy is what the response
 * sanitiser left of it (`<env>` arrives as `&lt;env>`), and a reserved
 * selector would start a multi-vault search instead (Codex, review 2).
 *
 * @returns {string|null} why not, or null when the name round-trips
 */
function nameRoundTripProblem(name, candidate, registry) {
  if (typeof name !== 'string' || !name) return 'this vault has no name a call can use';
  if (isReservedSearchSelector(name)) return `this vault is registered under the reserved name ${JSON.stringify(name)}, which a call reads as a multi-vault selector`;
  let received;
  try { received = JSON.parse(wireTextOf({ v: name })).v; } catch { received = null; }
  if (received !== name) return 'this vault\'s name is altered by the response sanitiser, so a copy of it would name another vault';
  let reached = null;
  try { reached = registry.resolveVault(name); } catch { reached = null; }
  if (reached !== candidate) return 'another registered vault carries the same name, and a call naming it reaches that one first';
  return null;
}

/**
 * The links were built on the answer inside the protected per-vault operation
 * — exactly as before the budget, so a vault whose link building throws is
 * that vault's error, not the whole call's (Codex, review 1). After a cut,
 * only the links of what is still shown stay.
 */
function keepLinksFor(entry) {
  if (!entry || !Object.hasOwn(entry, 'clickToOpenLinks')) return entry;
  const paths = vaultPathsIn(entry.matches);
  const kept = Object.fromEntries(Object.entries(entry.clickToOpenLinks).filter(([p]) => paths.has(p)));
  const { clickToOpenLinks, ...rest } = entry;
  return Object.keys(kept).length ? { ...rest, clickToOpenLinks: kept } : rest;
}

/** Lines of `text` (1 + its newlines). */
function lineCount(text) {
  let n = 1;
  for (let i = 0; i < text.length; i += 1) if (text.charCodeAt(i) === 10) n += 1;
  return n;
}

/**
 * The EXACT room a value takes on the wire when pretty-printed `indent`
 * spaces deep inside the response: its own sanitised text (sanitising acts
 * string by string, so a part's text is the whole's), plus the indentation
 * every line gets at that depth, plus the separator. An upper bound by a
 * couple of characters (the last element has no comma).
 */
function partCost(value, indent) {
  let text;
  try { text = wireTextOf(value) ?? ''; } catch { return Infinity; }
  return text.length + lineCount(text) * indent + 2;
}

/** The room one `"path": "url"` line of a link map takes, `indent` spaces deep. */
function linkCost(path, url, indent) {
  let text;
  try { text = wireTextOf(Object.fromEntries([[path, url]])) ?? ''; } catch { return Infinity; }
  // '{\n  "path": "url"\n}' → the pair line, re-indented, plus ",\n".
  return text.length - 4 - 2 + indent + 2;
}

/** Room left for the files: the cut answer's own lines need a little more. */
const PER_VAULT_RESERVE = 64;
/** How far over the measured room a next step may be and still be TRIED (then measured). */
const REFILL_SLACK = 1000;
/** How much shorter than its worst case the budget note of a real page can be. */
const SEED_NOTE_SLACK = 2000;
/** How much `refund` (a lower bound of a vault's block) can fall short of the block. */
const REFUND_MARGIN = 64;
/**
 * The most pages one search measures in its OPTIONAL steps (take-back, tries,
 * moves, refill): beyond it, the best page found so far is sent. A page is
 * never sent unmeasured; the cap bounds time, at the price of a page that
 * might have held more files (review 6: 320 vaults took 2 s).
 */
const MAX_MEASURES = 150;

/**
 * Apply the size budget to `page` (one entry per vault, links included,
 * already starting at `fileOffset`) and return the response `build(entries,
 * budget|null)` makes. Sizes are what `wireTextOf` sends — the text the
 * client receives (Codex, review 2).
 *
 *   1. Uncut, if it fits, it is returned as is — byte for byte what this tool
 *      returned before the budget.
 *   2. Each file keeps its first positions; if every file then fits, every
 *      file is shown (Codex, review 2).
 *   3. Otherwise files are PACKED rank by rank across the vaults, a vault that
 *      meets a file too large for the room left being suspended while the
 *      others go on (Codex, review 3). Each file's cost is its exact wire size
 *      at its depth, a link shared by several files counted once per vault,
 *      and the LAST file of a vault is credited with the `truncated` block its
 *      admission removes (Codex, review 4: finishing a vault can make a page
 *      smaller, and a cost model blind to it sent a page over the budget while
 *      a fitting one existed). The room is the budget minus the envelope in
 *      its worst case (every vault cut).
 *   4. The packed page is MEASURED. Over: the last files admitted are taken
 *      back. Then a measured refill (see there), until a round adds nothing.
 *   5. If no packed page fits: one measured page showing, whole, every vault
 *      whose answer is estimated to cost less than the `truncated` block it
 *      removes (Codex's rule, review 6 — it also covers the pairs and whole
 *      small vaults of review 5, which a measured move-by-move search used to
 *      handle and no longer needs to); then each vault's first file alone.
 *      The first page that fits seeds the refill. If none fits, a fallback
 *      page is sent: at most one file, with its first positions, and the cause
 *      MEASURED on that very page with its files removed, carrying the wording
 *      it is sent with — the envelope, or that file (reviews 4 and 6).
 *
 * WHAT THIS GUARANTEES: every page returned under the budget was measured on
 * the text actually sent, and a page over the budget says so. WHAT IT DOES
 * NOT: that no page under the budget exists when it returns one over it.
 * Finding the best page means choosing a prefix per vault, a search that is
 * exponential in the number of vaults; this one is a heuristic (Codex,
 * review 5, asked to state the weaker claim rather than make the code
 * exponential). Every miss a review found is a test.
 */
function budgeted(page, opts, build, continueFor, multiVault) {
  const max = opts.maxResponseChars;
  const whole = build(page, null);
  if (max === 0 || wireLength(whole) <= max) return whole;
  // A cut answer is paged in the router's own total order, so that a next
  // page's `fileOffset` names the same files whatever order the vault returns
  // its ties in (Codex, review 6). Idempotent on a page already in it.
  page = page.map((e) => (isBudgetable(e) ? { ...e, matches: pagingOrder(e.matches) } : e));

  const mmpf = opts.maxMatchesPerFile;
  const fileIndent = multiVault ? 8 : 4;
  const linkIndent = multiVault ? 8 : 4;
  const propIndent = multiVault ? 6 : 2;
  const fullCounts = page.map((e) => (isBudgetable(e) ? e.matches.length : 0));
  const vaultIdx = page.map((e, i) => i).filter((i) => fullCounts[i] > 0);

  const truncatedFor = (i, shownCount) => {
    const total = page[i].matches.length;
    const { continueWith, problem } = continueFor(i, opts.fileOffset + shownCount);
    return {
      filesShown: shownCount,
      filesNotShown: total - shownCount,
      // Counted in the vault's own answer order, which a later call repeats
      // as long as the vault's content has not changed.
      firstFileShown: opts.fileOffset,
      continueWith,
      ...(problem ? { continueNote: `The rest of this vault cannot be fetched page by page: ${problem}. Tell the user.` } : {}),
    };
  };

  /** The entries of the page showing `shown[i]` files of each vault. */
  const entriesFor = (shown) => {
    const cut = assemblePage(page, shown, mmpf);
    const entries = cut.entries.map((e, i) => {
      if (!isBudgetable(page[i])) return e;
      const linked = keepLinksFor(e);
      return shown[i] >= page[i].matches.length ? linked : { ...linked, truncated: truncatedFor(i, shown[i]) };
    });
    return { entries, counts: cut.counts };
  };

  /**
   * Measure `entries` with a `budget` field whose `responseChars` is the size
   * it produces (iterated: its own digits count). The ORDINARY wording is
   * settled first; the overshoot wording is added only when the ordinary page
   * is already over — never the overshoot text causing the overshoot.
   */
  let measures = 0;
  /** The search may measure again: every optional step stops at MAX_MEASURES (review 6: 1 486 measures, 2 s). */
  const canMeasure = () => measures < MAX_MEASURES;
  const measure = (entries, counts, overReason, guess = 0, forceOver = false) => {
    measures += 1;
    const stuckVaults = entries.filter((e) => e && e.truncated && e.truncated.continueWith === null).length;
    const settle = (over) => {
      let len = over ? 0 : guess;
      let response;
      for (let pass = 0; pass < 5; pass += 1) {
        response = build(entries, describeBudget({
          maxResponseChars: max, maxMatchesPerFile: mmpf, counts, responseChars: len, multiVault, overReason, over, stuckVaults,
        }));
        const measured = wireLength(response);
        if (measured === len) break;
        len = measured;
      }
      return { response, len };
    };
    if (forceOver) return settle(true);
    const plain = settle(false);
    return plain.len <= max ? plain : settle(true);
  };
  // The smallest page measured OVER the budget so far — the fallback when no
  // page fits: a blind "first file only" page was once larger (105 176
  // characters, 319 vaults cut) than the page showing every small vault.
  let smallestOver = null;
  const finish = (shown, overReason = 'not-converged', guess = 0) => {
    const { entries, counts } = entriesFor(shown);
    const m = measure(entries, counts, overReason, guess);
    if (m.len > max && (!smallestOver || m.len < smallestOver.len)) smallestOver = { shown: shown.slice(), len: m.len };
    return m;
  };

  // Each file's exact cost at its depth, computed once and in rank order per
  // vault — which is what lets a shared link path be counted once.
  const costCache = new Map();
  const linkSeen = page.map(() => new Set());
  const refundCache = new Map();
  /** What admitting a vault's LAST file saves: its `truncated` block (a lower bound). */
  const refund = (i) => {
    if (!refundCache.has(i)) {
      const block = truncatedFor(i, Math.max(0, fullCounts[i] - 1));
      refundCache.set(i, Math.max(0, partCost(block, propIndent) - propIndent + '"truncated": '.length - 2));
    }
    return refundCache.get(i);
  };
  const costOf = (i, k, file) => {
    const key = `${i}:${k}`;
    let c = costCache.get(key);
    if (c === undefined) {
      c = partCost(file, fileIndent);
      const links = page[i].clickToOpenLinks;
      if (links && typeof links === 'object') {
        for (const p of vaultPathsIn(file)) {
          if (!Object.hasOwn(links, p) || linkSeen[i].has(p)) continue;
          linkSeen[i].add(p);
          c += linkCost(p, links[p], linkIndent);
        }
      }
      if (k === fullCounts[i] - 1) c -= refund(i);
      costCache.set(key, c);
    }
    return c;
  };
  const costAt = (i, k) => costOf(i, k, cappedFile(page[i], k, mmpf));
  /**
   * The estimated cost of showing vault i's files from rank `from` to its end,
   * or null when it exceeds `limit` — summed only until then, so a vault of
   * ten thousand files costs a few ranks, never all of them. This bound, not a
   * file count, decides whether "finish this vault" is offered (a 32-file
   * threshold once gave 32/32 files and 0/33 — Codex, review 5).
   */
  const restCost = (i, from, limit) => {
    let sum = 0;
    for (let k = from; k < fullCounts[i]; k += 1) {
      sum += costAt(i, k);
      // The last file's credit can bring the sum back down: only a sum still
      // over the limit with no credit left to come is abandoned.
      if (sum - (k < fullCounts[i] - 1 ? refund(i) : 0) > limit) return null;
    }
    return sum;
  };

  // 2 — every file, first positions only: measured whenever it may fit.
  let estimate = 0;
  for (const i of vaultIdx) {
    for (let k = 0; k < fullCounts[i] && estimate <= 1.1 * max; k += 1) estimate += costAt(i, k);
  }
  if (estimate <= 1.1 * max) {
    const all = finish(fullCounts);
    if (all.len <= max) return all.response;
  }

  // 3 — the room: the budget minus the envelope in its worst case.
  // A vault with no file is never cut: it gets no `truncated` block in a real
  // page, so none in the worst case either (Codex, review 5: twelve empty
  // vaults counted as cut once made a fitting single file look hopeless).
  const worstEntries = page.map((e, i) => {
    if (!isBudgetable(e) || fullCounts[i] === 0) return e;
    const { clickToOpenLinks, ...rest } = e;
    return { ...rest, matches: [], truncated: truncatedFor(i, 0) };
  });
  const totalFiles = fullCounts.reduce((s, n) => s + n, 0);
  const worstBudget = describeBudget({
    maxResponseChars: max,
    maxMatchesPerFile: mmpf,
    counts: {
      filesShown: totalFiles,
      filesNotShown: totalFiles,
      matchPositionsOmitted: page.reduce((s, e) => s + (isBudgetable(e)
        ? e.matches.reduce((t, f) => t + (Array.isArray(f?.matches) ? f.matches.length : 0), 0) : 0), 0),
      cutVaults: vaultIdx.map((i) => page[i].vault),
    },
    responseChars: max,
    multiVault,
  });
  const worstLen = wireLength(build(worstEntries, worstBudget));
  const room = max - worstLen - PER_VAULT_RESERVE * vaultIdx.length;

  // No "hopeless" shortcut: a lower bound built from `refund` (itself a
  // LOWER bound of each block) is not a lower bound of a page, and its error
  // grows with the number of vaults — 1 100 vaults once skipped the whole
  // search while a page of 1 100 files fitted (Codex, review 6). The cost is
  // bounded by MAX_MEASURES instead.

  let shown = page.map(() => 0);
  let r = null;
  const packed = cutToBudget(page, { target: room, maxMatchesPerFile: mmpf, costOf, forceFirst: false });
  if (packed.order.length) {
    // 4 — measure; take back the last files admitted while over.
    shown = packed.shown.slice();
    const order = packed.order.slice();
    r = finish(shown);
    while (r.len > max && order.length && canMeasure()) {
      const i = order.pop();
      shown[i] -= 1;
      r = finish(shown, 'not-converged', r.len);
    }
    if (r.len > max || order.length === 0) r = null;
  }
  if (!r) {
    // 5a — ONE measurement first, Codex's cheap rule (review 6): every vault
    // whose whole answer is estimated to cost less than the `truncated` block
    // it removes is shown whole, at once. Many small vaults fit together this
    // way where each alone, or one after another, looked too large.
    const batch = page.map(() => 0);
    for (const i of vaultIdx) {
      const total = restCost(i, 0, refund(i));
      if (total !== null && total <= 0) batch[i] = fullCounts[i];
    }
    if (batch.some((n) => n > 0)) {
      const tried = finish(batch);
      if (tried.len <= max) { shown = batch; r = tried; }
    }
  }
  if (!r) {
    // 5b — each vault's first file on its own, measured, unless a lower bound
    // (the worst envelope less an UPPER bound of this vault's block, and the
    // note's slack) is already over.
    for (const i of vaultIdx) {
      if (!canMeasure()) break;
      if (worstLen - refund(i) - REFUND_MARGIN - SEED_NOTE_SLACK > max) continue;
      const seed = page.map(() => 0);
      seed[i] = 1;
      const tried = finish(seed);
      if (tried.len <= max) { shown = seed; r = tried; break; }
    }
  }
  if (!r) {
    // No page this search tried fits. The fallback page: the first file, if
    // there is one, with its first positions — or the smallest page measured
    // on the way, when it is smaller. Its cause is measured on THAT page with
    // its files (and their links) removed, carrying the OVERSHOOT wording it
    // is sent with (review 6: measured with the ordinary wording, an envelope
    // already over once read as "first-file").
    let fallback = page.map(() => 0);
    if (vaultIdx.length) fallback[vaultIdx[0]] = 1;
    const firstOnly = finish(fallback);
    if (smallestOver && smallestOver.len < firstOnly.len) fallback = smallestOver.shown;
    const { entries, counts } = entriesFor(fallback);
    const bare = entries.map((e) => {
      if (!isBudgetable(e)) return e;
      const { clickToOpenLinks, ...rest } = e;
      return { ...rest, matches: [] };
    });
    const envelopeLen = measure(bare, counts, 'envelope', 0, true).len;
    const filesShown = counts.filesShown;
    const reason = filesShown === 0 || envelopeLen > max ? 'envelope' : filesShown === 1 ? 'first-file' : 'files';
    return measure(entries, counts, reason).response;
  }

  // 4 — refill, round after round until a round adds nothing. In a round each
  // vault still growing is offered ONE more file first (rank by rank — Codex,
  // review 5: offering to finish a vault first took another vault's first
  // result), then, as a last resort, all its remaining files at once when
  // their estimate fits (finishing removes its `truncated` block — review 4;
  // an estimate bound, not a file count — review 5). When a
  // single vault is still growing, it is offered a batch sized by its costs,
  // halved on failure: one measurement per step instead of one per file
  // (review 5: 1 000 one-file rounds stopped a page that still had room).
  // Every step is measured; nothing is kept that does not fit.
  let failedLast = new Set();
  for (let round = 0; round < 1000 && canMeasure(); round += 1) {
    let grew = false;
    const failedNow = new Set();
    const growing = vaultIdx.filter((i) => shown[i] < fullCounts[i] && !failedLast.has(i));
    const solo = growing.length === 1;
    for (const i of vaultIdx) {
      if (shown[i] >= fullCounts[i]) continue;
      const slack = (max - r.len) + REFILL_SLACK;
      const steps = [];
      if (solo && i === growing[0]) {
        let n = 0;
        let sum = 0;
        while (shown[i] + n < fullCounts[i] && sum + costAt(i, shown[i] + n) <= slack) { sum += costAt(i, shown[i] + n); n += 1; }
        for (let b = n; b > 1; b = Math.floor(b / 2)) steps.push(shown[i] + b);
      }
      if (costAt(i, shown[i]) <= slack) steps.push(shown[i] + 1);
      const left = fullCounts[i] - shown[i];
      if (left > 1 && !steps.includes(fullCounts[i])) {
        const rest = restCost(i, shown[i], slack);
        if (rest !== null && rest <= slack) steps.push(fullCounts[i]);
      }
      let ok = false;
      for (const to of steps) {
        if (!canMeasure()) break;
        const before = shown[i];
        shown[i] = to;
        const tried = finish(shown, 'not-converged', r.len);
        if (tried.len <= max) { r = tried; grew = true; ok = true; break; }
        shown[i] = before;
      }
      if (!ok) failedNow.add(i);
    }
    if (!grew) break;
    failedLast = failedNow;
  }
  return r.response;
}

export async function search(registry, {
  vault: name, query, contextLength = 100, confirmAllVaults = false,
  maxResponseChars, maxMatchesPerFile, fileOffset,
} = {}) {
  // Checked again here for direct callers; the dispatcher already asked
  // before anything contacted a vault.
  const refusal = searchArgsRefusal({ vault: name, query, contextLength, maxResponseChars, maxMatchesPerFile, fileOffset });
  if (refusal) throw refusal;
  const opts = resolveBudgetOptions({ maxResponseChars, maxMatchesPerFile, fileOffset });

  // The arguments of the next page, minus `query`: the query is the caller's
  // own, and an echo of it passes through the response sanitiser, which can
  // alter it (`<system>` → `&lt;system>`) — a copied query would then search
  // for something else (Codex, review 1). The knobs the caller set are carried
  // over, so the next page is cut the same way.
  const knobs = {
    ...(maxResponseChars !== undefined ? { maxResponseChars } : {}),
    ...(maxMatchesPerFile !== undefined ? { maxMatchesPerFile } : {}),
  };

  // Multi-vault: "*" (every reachable vault — refused in a bound workspace
  // without the user's yes) or "@bound" (this workspace's bound vaults). The
  // scope, the lock guard, reachability and the refusal all live in
  // helpers/search-scope.mjs, shared with search_smart and warmOpenPrefix.
  const plan = resolveSearchScope(name, registry, { confirmAllVaults, toolName: 'search' });
  if (plan) {
    // `fanOut` names each entry after its CANDIDATE (never after the payload)
    // and derives the failures from the settled operation. The links are
    // built here, protected per vault, exactly as before the budget.
    const { perVault: raw, failures } = await fanOut(plan.candidates, async (v) => {
      const matches = await searchSimple(v, query, contextLength);
      return { matches, ...collectClickToOpenLinks(v, matches) };
    }, plainSearchFailureOf, { report: plan.scope === 'bound' || plan.boundNames.length > 0 });

    // A vault is named in the next call only if that name, as the client
    // receives it, reaches THIS candidate.
    const continueFor = (i, nextOffset) => {
      const candidate = plan.candidates[i];
      const problem = nameRoundTripProblem(candidate.name, candidate, registry);
      return problem
        ? { continueWith: null, problem }
        : { continueWith: { vault: candidate.name, contextLength, fileOffset: nextOffset, ...knobs } };
    };
    // ONE budget for the whole answer, shared across the vaults (phase 3.1).
    // Errors are never budgeted and the scope report is built on every entry (3.4).
    return budgeted(raw, opts, (perVault, budget) => ({
      query,
      contextLength,
      perVault,
      ...(budget ? { budget } : {}),
      ...scopeReport(plan, perVault, failures),
    }), continueFor, true);
  }

  const vault = registry.resolveVault(name);
  const all = await searchSimple(vault, query, contextLength);
  if (!Array.isArray(all)) {
    // Not a list of matches: returned as it always was — and, when it is over
    // the budget, it says so rather than going out silently (Codex, review 3).
    // Nothing in it is a file the budget could leave out.
    const answer = { vault: vault.name, query, contextLength, matches: all, ...collectClickToOpenLinks(vault, all) };
    const len = opts.maxResponseChars === 0 ? 0 : wireLength(answer);
    if (opts.maxResponseChars === 0 || len <= opts.maxResponseChars) return answer;
    const counts = { filesShown: 0, filesNotShown: 0, matchPositionsOmitted: 0, cutVaults: [] };
    const withBudget = (responseChars) => ({
      ...answer,
      budget: describeBudget({
        maxResponseChars: opts.maxResponseChars, maxMatchesPerFile: opts.maxMatchesPerFile,
        counts, responseChars, multiVault: false, overReason: 'envelope',
      }),
    });
    let size = len;
    let out = withBudget(size);
    for (let pass = 0; pass < 5 && wireLength(out) !== size; pass += 1) { size = wireLength(out); out = withBudget(size); }
    return out;
  }
  // The offset is applied BEFORE the links are built: a file already skipped
  // must not be able to fail the page (Codex, review 2). With no offset this
  // is the very call the tool always made.
  // A next page counts its offset in the router's paging order, the order its
  // previous page was cut in (`pagingOrder`).
  const shownFrom = opts.fileOffset ? pagingOrder(all).slice(opts.fileOffset) : all;
  const page = [{ vault: vault.name, matches: shownFrom, ...collectClickToOpenLinks(vault, shownFrom) }];
  // The next page names the vault this call ACTUALLY searched — never an
  // omitted or empty argument, which a changed default would send elsewhere
  // (Codex, review 3) — and only when that name round-trips to it.
  const continueFor = (_i, nextOffset) => {
    const problem = nameRoundTripProblem(vault.name, vault, registry);
    return problem
      ? { continueWith: null, problem }
      : { continueWith: { vault: vault.name, contextLength, fileOffset: nextOffset, ...knobs } };
  };
  return budgeted(page, opts, ([e], budget) => ({
    vault: vault.name,
    query,
    contextLength,
    ...(opts.fileOffset > 0 ? { fileOffset: opts.fileOffset } : {}),
    matches: e.matches,
    ...(e.truncated ? { truncated: e.truncated } : {}),
    ...(budget ? { budget } : {}),
    ...(Object.hasOwn(e, 'clickToOpenLinks') ? { clickToOpenLinks: e.clickToOpenLinks } : {}),
  }), continueFor, false);
}
