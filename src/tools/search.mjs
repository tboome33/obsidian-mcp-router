import { searchSimple } from '../rest-client.mjs';
import { collectClickToOpenLinks, vaultPathsIn } from '../helpers/click-to-open-walker.mjs';
import { wireTextOf } from '../helpers/sanitize.mjs';
import {
  resolveSearchScope, scopeReport, fanOut, plainSearchFailureOf, isReservedSearchSelector,
} from '../helpers/search-scope.mjs';
import {
  searchBudgetRefusal, resolveBudgetOptions, cutToBudget, describeBudget, isBudgetable, assemblePage, cappedFile,
  pagingOrderOf, unmeasurableError,
} from '../helpers/search-budget.mjs';

/** The properties of `search`'s input schema (`additionalProperties: false`). */
const SEARCH_ARGS = new Set([
  'vault', 'query', 'contextLength', 'confirmAllVaults', 'maxResponseChars', 'maxMatchesPerFile', 'fileOffset',
]);

/**
 * Why a `search` call must be refused before ANY vault is contacted — the
 * dispatcher asks this before the click-to-open warm-up and skips the
 * first-contact maintenance for it (Codex, reviews 1 and 2). Null when fine.
 */
export function searchArgsRefusal(args) {
  const bad = (message) => {
    const err = new Error(message);
    err.code = 'ERR_SEARCH_BAD_ARGUMENT';
    return err;
  };
  // The whole schema, on the ORIGINAL arguments, before any contact (Codex,
  // review 7: `vault: false` resolved to the default vault, and an unknown
  // property passed straight through to a vault request).
  if (args !== undefined && (args === null || typeof args !== 'object' || Array.isArray(args))) {
    return bad('search: the arguments must be an object.');
  }
  // A plain object, read by its OWN properties only (Codex, review 8): an
  // inherited `query`, an inherited or non-enumerable unknown key, or a
  // symbol key passed straight through for a JavaScript caller. What an MCP
  // client sends is always a plain object; a key named `__proto__` is removed
  // by the MCP SDK before any tool sees it, so it can neither be refused nor
  // have any effect.
  if (args !== undefined) {
    const proto = Object.getPrototypeOf(args);
    if (proto !== Object.prototype && proto !== null) return bad('search: the arguments must be a plain object.');
    const keys = Reflect.ownKeys(args);
    const symbols = keys.filter((k) => typeof k === 'symbol');
    if (symbols.length) return bad('search: the arguments carry a symbol key, which no client can send.');
    const hidden = keys.filter((k) => !Object.getOwnPropertyDescriptor(args, k).enumerable);
    if (hidden.length) {
      return bad(`search: non-enumerable argument(s) ${hidden.map((k) => JSON.stringify(k)).join(', ')} — no client can send one.`);
    }
  }
  const unknown = Object.keys(args ?? {}).filter((k) => !SEARCH_ARGS.has(k));
  if (unknown.length) {
    return bad(`search: unknown argument(s) ${unknown.map((k) => JSON.stringify(k)).join(', ')} — `
      + `accepted: ${[...SEARCH_ARGS].join(', ')}.`);
  }
  // From here on, only own properties are read.
  args = ownArgs(args);
  // `""` is a string the schema accepts, and it has always meant the default
  // vault (a review-3 test holds it); `false`, `null` or a number is not.
  if (args?.vault !== undefined && typeof args.vault !== 'string') {
    return bad('search: vault must be a string (a vault name, "@bound" or "*"); omit it for the default vault.');
  }
  if (args?.confirmAllVaults !== undefined && typeof args.confirmAllVaults !== 'boolean') {
    return bad('search: confirmAllVaults must be true or false.');
  }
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

/** The arguments' own properties, in an object with no prototype: nothing inherited is ever read. */
function ownArgs(args) {
  const out = Object.create(null);
  if (args && typeof args === 'object') for (const k of Object.keys(args)) if (SEARCH_ARGS.has(k)) out[k] = args[k];
  return out;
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

/**
 * The EXACT room a value takes on the wire inside the response: its own
 * sanitised text (sanitising acts string by string, so a part's text is the
 * whole's), plus the comma that separates it from the next element. An upper
 * bound by one character (the last element has no comma). The wire is compact
 * JSON since RTK phase 1, so a part's room no longer depends on its depth.
 * `wireTextOf` sends a top-level string as is; inside a response a string is
 * quoted and escaped, so a string part is measured as JSON (Codex, phase-1
 * review: `partCost("x")` said 2 where `[1]` → `[1,"x"]` grows by 4).
 */
function partCost(value) {
  let text;
  try { text = wireTextOf(value) ?? ''; } catch { return Infinity; }
  if (typeof value === 'string') text = JSON.stringify(text);
  return text.length + 1;
}

/**
 * The room one `"path":"url"` pair of a link map takes. Exact for ordinary
 * paths; not when two paths sanitise to the same spelling, which the response
 * tells apart with a suffix (`~2`) this estimate does not count (Codex,
 * phase-1 review). An estimate either way: every page is measured.
 */
function linkCost(path, url) {
  let text;
  try { text = wireTextOf(Object.fromEntries([[path, url]])) ?? ''; } catch { return Infinity; }
  // '{"path":"url"}' → the pair without its braces, plus ",".
  return text.length - 2 + 1;
}

/** Room left for the files: the cut answer's own lines need a little more. */
const PER_VAULT_RESERVE = 64;
/** How far over the measured room a next step may be and still be TRIED (then measured). */
const REFILL_SLACK = 1000;
/**
 * How far the ranked size of a single-vault page may be from the measured one:
 * the ranking holds every byte but the digits of `responseChars`.
 */
const RANK_SLACK = 16;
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
 *      others go on (Codex, review 3). Each file's cost is an ESTIMATE of what
 *      it adds — its own wire size, a link shared by several files
 *      counted once per vault (the link map's own braces, added by the first
 *      link, are not: review 8) —
 *      and the LAST file of a vault is credited with the `truncated` block its
 *      admission removes (Codex, review 4: finishing a vault can make a page
 *      smaller, and a cost model blind to it sent a page over the budget while
 *      a fitting one existed). The room is the budget minus the envelope in
 *      its worst case (every vault cut).
 *   4. The packed page is MEASURED. Over: the last files admitted are taken
 *      back. Then a measured refill (see there), until a round adds nothing.
 *   5. If no packed page fits: one measured page showing, whole, every vault
 *      whose entry is no larger whole than cut — exact, links included
 *      (Codex's rule, review 6, made exact in review 7; it also covers the
 *      pairs and whole small vaults of review 5) — and, if that page is over,
 *      the same without the vaults whose files lose positions; then the pages
 *      that show ONE vault — its first file, or all of it — ranked by their
 *      exact size relative to one another (entry and budget note), the
 *      cheapest always measured (reviews 7 and 8). The first page
 *      that fits seeds the refill. If none fits, a fallback page is sent: the
 *      first file with its first positions, or the smallest page measured on
 *      the way (which can show several files) — whichever is smaller as sent —
 *      with the cause MEASURED on that very page with its files removed: the
 *      envelope, that file, or those files (reviews 4, 6 and 7).
 *
 * WHAT THIS GUARANTEES: every page returned under the budget was measured on
 * the text actually sent, and a page over the budget says so. WHAT IT DOES
 * NOT: that no page under the budget exists when it returns one over it.
 * Finding the best page means choosing a prefix per vault, a search that is
 * exponential in the number of vaults; this one is a heuristic (Codex,
 * review 5, asked to state the weaker claim rather than make the code
 * exponential). Every miss a review found is a test.
 */
/**
 * The files one vault's page may offer, and how many are held back past a
 * BARRIER — a tied group too deep to order (`pagingOrderOf`). Decided before
 * anything else reads the answer — links, the budget, the unbudgeted return —
 * so files past a barrier are never linked nor sent (Codex, phase-1 control
 * review 3: an unbudgeted first page sent the deep group and failed at the
 * wire; a held-back file's link failed the whole page). `skip` undefined: no
 * offset — without a barrier the vault's own order is kept, as it always was.
 * A non-list answer is returned as it is.
 */
function offeredFiles(all, skip) {
  if (!Array.isArray(all)) return { matches: all, held: 0 };
  const { order, barrier } = pagingOrderOf(all, skip ?? 0, skip !== undefined);
  if (barrier !== undefined) return { matches: order.slice(skip ?? 0, barrier), held: order.length - barrier };
  return { matches: skip === undefined ? all : order.slice(skip), held: 0 };
}

function budgeted(page, opts, build, continueFor, multiVault, heldIn = []) {
  const max = opts.maxResponseChars;
  // `held[i]`: vault i's files past a BARRIER (`pagingOrderOf`) — a tied group
  // too deep to order. They exist but this page cannot offer them, so the
  // vault is never "finished": it is cut, and its next page starts at the
  // barrier (Fable, phase-1 control review).
  const held = page.map((_, i) => heldIn[i] || 0);
  // Built once per (vault, count): every measured page rebuilds every cut
  // vault's block, and naming a vault checks the registry (review 7: 260
  // vaults took 1.2 s).
  const truncatedCache = new Map();
  const truncatedFor = (i, shownCount) => {
    const key = `${i}:${shownCount}`;
    if (truncatedCache.has(key)) return truncatedCache.get(key);
    const total = page[i].matches.length + held[i];
    const { continueWith, problem } = continueFor(i, opts.fileOffset + shownCount);
    const block = {
      filesShown: shownCount,
      filesNotShown: total - shownCount,
      // Counted in the router's paging order (`pagingOrder`), which a later
      // call repeats as long as the vault's content has not changed.
      firstFileShown: opts.fileOffset,
      continueWith,
      ...(problem ? { continueNote: `The rest of this vault cannot be fetched page by page: ${problem}. Tell the user.` } : {}),
    };
    truncatedCache.set(key, block);
    return block;
  };
  if (held.some((h) => h > 0)) {
    // No budget, files held back: everything offered goes out, and the vault
    // says where its next page starts.
    if (max === 0) return build(page.map((e, i) => (held[i] ? { ...e, truncated: truncatedFor(i, e.matches.length) } : e)), null);
  } else {
    const whole = build(page, null);
    if (max === 0 || wireLength(whole) <= max) return whole;
  }
  // A cut answer is paged in the router's own total order, so that a next
  // page's `fileOffset` names the same files whatever order the vault returns
  // its ties in (Codex, review 6). Idempotent on a page already in it. A vault
  // whose order meets a barrier offers only the files before it.
  page = page.map((e, i) => {
    if (!isBudgetable(e)) return e;
    const { order, barrier } = pagingOrderOf(e.matches, 0, false);
    if (barrier === undefined) return { ...e, matches: order };
    held[i] += order.length - barrier;
    return { ...e, matches: order.slice(0, barrier) };
  });
  truncatedCache.clear();

  const mmpf = opts.maxMatchesPerFile;
  const fullCounts = page.map((e) => (isBudgetable(e) ? e.matches.length : 0));
  const vaultIdx = page.map((e, i) => i).filter((i) => fullCounts[i] > 0);
  // Every vault a page can cut: one with files to offer, or with files held
  // back past a barrier even if it offers none (Codex, phase-1 control review 3).
  const cutIdx = page.map((e, i) => i).filter((i) => fullCounts[i] > 0 || held[i] > 0);

  /** The entries of the page showing `shown[i]` files of each vault (see `entryAt` for one vault). */
  const entriesFor = (shown) => {
    const cut = assemblePage(page, shown, mmpf, held);
    const entries = cut.entries.map((e, i) => {
      if (!isBudgetable(page[i])) return e;
      const linked = keepLinksFor(e);
      return shown[i] >= page[i].matches.length && !held[i] ? linked : { ...linked, truncated: truncatedFor(i, shown[i]) };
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
    // `plainLen`: the page under its ordinary wording — the size the
    // single-vault ranking calibrates on (an over page adds its lead).
    return plain.len <= max ? { ...plain, plainLen: plain.len } : { ...settle(true), plainLen: plain.len };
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

  // Each file's exact cost on the wire, computed once and in rank order per
  // vault — which is what lets a shared link path be counted once.
  const costCache = new Map();
  const linkSeen = page.map(() => new Set());
  const refundCache = new Map();
  /** What admitting a vault's LAST file saves: its `,"truncated":{…}` property. */
  const refund = (i) => {
    if (held[i]) return 0; // a vault with files held back is never finished
    if (!refundCache.has(i)) {
      const block = truncatedFor(i, Math.max(0, fullCounts[i] - 1));
      refundCache.set(i, Math.max(0, partCost(block) + '"truncated":'.length));
    }
    return refundCache.get(i);
  };
  const costOf = (i, k, file) => {
    const key = `${i}:${k}`;
    let c = costCache.get(key);
    if (c === undefined) {
      c = partCost(file);
      const links = page[i].clickToOpenLinks;
      if (links && typeof links === 'object') {
        for (const p of vaultPathsIn(file)) {
          if (!Object.hasOwn(links, p) || linkSeen[i].has(p)) continue;
          linkSeen[i].add(p);
          c += linkCost(p, links[p]);
        }
      }
      if (k === fullCounts[i] - 1) c -= refund(i);
      costCache.set(key, c);
    }
    return c;
  };
  const costAt = (i, k) => costOf(i, k, cappedFile(page[i], k, mmpf));
  /** Vault i's entry as a page showing `n` of its files carries it. */
  const entryAt = (i, n) => {
    const linked = keepLinksFor(assemblePage([page[i]], [n], mmpf).entries[0]);
    return n >= fullCounts[i] && !held[i] ? linked : { ...linked, truncated: truncatedFor(i, n) };
  };
  /**
   * How many characters showing ALL of vault i's files adds to a page that
   * shows none of them — exact for the entry (its text, links
   * and separators included); negative when finishing the vault saves room.
   */
  const entryGrowth = (i) => {
    return partCost(entryAt(i, fullCounts[i])) - partCost(entryAt(i, 0));
  };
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

  // 1b — files held back past a barrier skip the whole-answer check above, so
  // every OFFERED file with every position is measured first: capping
  // positions could make a page that fits uncapped go over (Codex, phase-1
  // control review 3: 895 characters uncapped, 1 294 capped, budget 950).
  if (held.some((h) => h > 0)) {
    const cut = assemblePage(page, fullCounts, 0, held);
    const entries = cut.entries.map((e, i) => {
      if (!isBudgetable(page[i])) return e;
      const linked = keepLinksFor(e);
      return held[i] ? { ...linked, truncated: truncatedFor(i, fullCounts[i]) } : linked;
    });
    const m = measure(entries, cut.counts, 'not-converged');
    if (m.len <= max) return m.response;
  }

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
    if (!isBudgetable(e) || (fullCounts[i] === 0 && !held[i])) return e;
    const { clickToOpenLinks, ...rest } = e;
    return { ...rest, matches: [], truncated: truncatedFor(i, 0) };
  });
  const totalFiles = fullCounts.reduce((s, n) => s + n, 0) + held.reduce((s, n) => s + n, 0);
  const worstBudget = describeBudget({
    maxResponseChars: max,
    maxMatchesPerFile: mmpf,
    counts: {
      filesShown: totalFiles,
      filesNotShown: totalFiles,
      matchPositionsOmitted: page.reduce((s, e) => s + (isBudgetable(e)
        ? e.matches.reduce((t, f) => t + (Array.isArray(f?.matches) ? f.matches.length : 0), 0) : 0), 0),
      cutVaults: cutIdx.map((i) => page[i].vault),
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
    // 5a — Codex's cheap rule (review 6): every vault whose whole answer is
    // no larger than its cut entry is shown whole, at once. Many small vaults
    // fit together this way where each alone, or one after another, looked
    // too large. The difference is EXACT — the vault's entry serialised whole
    // and cut, links and separators included (review 7: an estimate built on
    // a lower bound of the block missed a saving of one character a vault,
    // and a page that fitted was not sent). Measured once; if that page is
    // over, once more without the vaults whose files lose positions — they
    // add the note's "positions left out" sentence (review 7).
    const batch = page.map(() => 0);
    const loses = page.map(() => false);
    for (const i of vaultIdx) {
      if (entryGrowth(i) <= 0) batch[i] = fullCounts[i];
      loses[i] = mmpf > 0 && page[i].matches.some((f) => Array.isArray(f?.matches) && f.matches.length > mmpf);
    }
    const plain = batch.map((n, i) => (loses[i] ? 0 : n));
    const variants = [batch];
    if (plain.some((n, i) => n !== batch[i])) variants.push(plain);
    for (const v of variants) {
      if (!v.some((n) => n > 0) || !canMeasure()) continue;
      const tried = finish(v);
      if (tried.len <= max) { shown = v; r = tried; break; }
    }
  }
  if (!r) {
    // 5b — pages that show ONE vault: its first file alone, or the whole
    // vault. Ranked by their EXACT size relative to one another: the vault's
    // entry serialised (links and separators included), plus
    // the `budget` field those counts produce (review 8: ranked by the file
    // alone, 151 files that each added the "positions left out" sentence
    // went before the one that did not, and the cap stopped the search; and
    // a whole vault of two files, the page that fitted, was never tried).
    // The cheapest is always measured; the rest are measured cheapest first
    // while their size — the first measurement plus their difference to it —
    // can still fit.
    const emptyEntry = new Map();
    const emptyCost = (i) => {
      if (!emptyEntry.has(i)) emptyEntry.set(i, partCost(entryAt(i, 0)));
      return emptyEntry.get(i);
    };
    const stuck = (i) => truncatedFor(i, 0).continueWith === null;
    const stuckAll = cutIdx.filter(stuck).length;
    const omittedIn = (i, n) => {
      let s = 0;
      for (let k = 0; k < n; k += 1) {
        const m = page[i].matches[k]?.matches;
        if (mmpf > 0 && Array.isArray(m) && m.length > mmpf) s += m.length - mmpf;
      }
      return s;
    };
    const budgetCost = new Map();
    const candidates = [];
    for (const i of vaultIdx) {
      for (const n of fullCounts[i] > 1 ? [1, fullCounts[i]] : [1]) {
        const finished = n === fullCounts[i] && !held[i];
        const counts = {
          filesShown: n,
          filesNotShown: totalFiles - n,
          matchPositionsOmitted: omittedIn(i, n),
          cutVaults: finished ? cutIdx.filter((j) => j !== i).map((j) => page[j].vault) : cutIdx.map((j) => page[j].vault),
        };
        const stuckVaults = stuckAll - (finished && stuck(i) ? 1 : 0);
        const bkey = `${n}:${counts.matchPositionsOmitted}:${counts.cutVaults.length}:${stuckVaults}`;
        if (!budgetCost.has(bkey)) {
          budgetCost.set(bkey, partCost(describeBudget({
            maxResponseChars: max, maxMatchesPerFile: mmpf, counts, responseChars: max, multiVault, stuckVaults,
          })));
        }
        const key = partCost(entryAt(i, n)) - emptyCost(i) + budgetCost.get(bkey);
        candidates.push({ i, n, key });
      }
    }
    candidates.sort((a, b) => a.key - b.key || a.i - b.i || a.n - b.n);
    let base = null;
    for (const c of candidates) {
      if (base && (!canMeasure() || base.plainLen + (c.key - base.key) > max + RANK_SLACK)) continue;
      const seed = page.map(() => 0);
      seed[c.i] = c.n;
      const tried = finish(seed, 'not-converged', base ? base.plainLen + (c.key - base.key) : 0);
      if (!base) base = { plainLen: tried.plainLen, key: c.key };
      if (tried.len <= max) { shown = seed; r = tried; break; }
    }
  }
  if (!r) {
    // No page this search tried fits. Two finalists: the first file, if there
    // is one, with its first positions — and the smallest page measured on
    // the way. Each is measured AS IT WOULD BE SENT, its final cause in its
    // note, and the smaller goes (review 7: compared under a provisional
    // wording, a two-file page of 2 398 went where the one-file page made
    // 2 397). A cause is measured on that page with its files (and their
    // links) removed, under the 'envelope' wording — the longest, so "under"
    // makes the file causes true as sent and "over" makes 'envelope' true as
    // sent (reviews 6 and 7).
    const sendable = (shownArr) => {
      const { entries, counts } = entriesFor(shownArr);
      const bare = entries.map((e) => {
        if (!isBudgetable(e)) return e;
        const { clickToOpenLinks, ...rest } = e;
        return { ...rest, matches: [] };
      });
      const envelopeLen = measure(bare, counts, 'envelope', 0, true).len;
      const filesShown = counts.filesShown;
      const reason = filesShown === 0 || envelopeLen > max ? 'envelope' : filesShown === 1 ? 'first-file' : 'files';
      return measure(entries, counts, reason);
    };
    const firstOnly = page.map(() => 0);
    if (vaultIdx.length) firstOnly[vaultIdx[0]] = 1;
    let best = sendable(firstOnly);
    if (smallestOver && smallestOver.shown.some((n, i) => n !== firstOnly[i])) {
      const other = sendable(smallestOver.shown);
      if (other.len < best.len) best = other;
    }
    return best.response;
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

/**
 * The tool. A page whose size could not be measured is never sent with a
 * size it does not have: `wireLength` reads a page that fails to serialise
 * (nested deeper than the stack allows HERE) as infinitely large, so it is
 * never chosen when another fits — but when the page finally kept is such a
 * page, its `budget` would state `responseChars: null` (Infinity on the
 * wire) and an overshoot, while the wrapper, serialising from a shallower
 * stack, may still send it whole (Codex, phase-1 review 9: 29 143
 * characters under a 100 000 budget, "Infinity characters, OVER"; the
 * fallback predates this branch). That is refused with a reason instead.
 * The refusal does not suggest `maxResponseChars: 0`: such a page usually
 * fails to serialise at the wire too (Fable, phase-1 review 10: 16 of 17
 * sampled depths). Its advice depends on the answer's shape (Codex, phase-1
 * control review): a page of one vault's files says where it started in the
 * paging order, so the files after the deep one stay reachable with a larger
 * `fileOffset`; an answer that is not a list of files cannot be split by any
 * offset, and a page over several vaults takes no offset at all. The offset
 * it reports is the one this call VALIDATED and paged with, never the
 * caller's object read again after the vault answered.
 */
export async function search(registry, args = {}) {
  const used = {};
  const result = await searchMeasured(registry, args, used);
  const stated = result && typeof result === 'object' && result.budget ? result.budget.responseChars : undefined;
  if (stated !== undefined && !Number.isFinite(stated)) {
    const what = 'this answer is nested too deeply to be measured, so its size against maxResponseChars cannot be stated';
    let err;
    if (Array.isArray(result.perVault)) {
      err = unmeasurableError(`${what} (a page over several vaults)`, 'Search the vaults one at a time, or narrow the query.');
    } else if (!Array.isArray(result.matches)) {
      err = unmeasurableError(`${what} (the vault answered one value that is not a list of files, which no fileOffset can split)`, 'Narrow the query.');
      if (used.fileOffset !== undefined) err.requestedFileOffset = used.fileOffset;
    } else {
      const from = used.fileOffset ?? 0;
      err = unmeasurableError(`${what} (the refused page starts at fileOffset ${from} of this vault's paging order)`, 'Raise fileOffset past the file that holds the deep value, or narrow the query.');
      err.fileOffset = from;
    }
    throw err;
  }
  return result;
}

async function searchMeasured(registry, args = {}, used = {}) {
  // Checked again here, on the arguments as given, for direct callers; the
  // dispatcher already asked before anything contacted a vault.
  const refusal = searchArgsRefusal(args);
  if (refusal) throw refusal;
  args = ownArgs(args);
  const {
    vault: name, query, contextLength = 100, confirmAllVaults = false,
    maxResponseChars, maxMatchesPerFile, fileOffset,
  } = args;
  const opts = resolveBudgetOptions({ maxResponseChars, maxMatchesPerFile, fileOffset });
  if (fileOffset !== undefined) used.fileOffset = opts.fileOffset;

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
    // A barrier is found BEFORE the links, so only the files a page can offer
    // are linked (Codex, phase-1 control review 3).
    const heldBy = new Map();
    const { perVault: raw, failures } = await fanOut(plan.candidates, async (v) => {
      const { matches, held } = offeredFiles(await searchSimple(v, query, contextLength));
      // Held files are counted only once the links are built: a vault whose
      // links throw is an error entry, never a cut vault (Fable, phase-1
      // control review 4: its count made the budget read an entry with no
      // matches, and the whole call failed).
      const links = collectClickToOpenLinks(v, matches);
      if (held) heldBy.set(v, held);
      return { matches, ...links };
    }, plainSearchFailureOf, { report: plan.scope === 'bound' || plan.boundNames.length > 0 });
    const heldIn = plan.candidates.map((c) => heldBy.get(c) || 0);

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
    }), continueFor, true, heldIn);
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
  // previous page was cut in (`pagingOrder`) — whenever an offset is GIVEN,
  // zero included: a fan-out page that showed none of a vault's files hands
  // out `fileOffset: 0`, and that call must follow the announced order too
  // (Codex, review 7). Only a call without the argument keeps the vault's
  // order, as it always did.
  // A barrier (a tied group too deep to order) stops the page before it: the
  // files after it are held back, and the next page starts at it.
  // Without an offset, an answer with no barrier keeps the vault's own order.
  const { matches: shownFrom, held } = offeredFiles(all, fileOffset !== undefined ? opts.fileOffset : undefined);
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
  }), continueFor, false, [held]);
}
