import { searchSimple } from '../rest-client.mjs';
import { collectClickToOpenLinks, vaultPathsIn } from '../helpers/click-to-open-walker.mjs';
import { wireTextOf } from '../helpers/sanitize.mjs';
import {
  resolveSearchScope, scopeReport, fanOut, plainSearchFailureOf, isReservedSearchSelector,
} from '../helpers/search-scope.mjs';
import {
  searchBudgetRefusal, resolveBudgetOptions, cutToBudget, describeBudget, isBudgetable, averageLinkCost,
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

// log2 of a million files, with room: the search ends long before.
const MAX_ATTEMPTS = 24;

/**
 * Apply the size budget to `page` (one entry per vault, links included,
 * already starting at `fileOffset`) and return the response `build(entries,
 * budget|null)` makes.
 *
 * Every decision is taken on the MEASURED wire size of the finished response:
 *   - uncut, if it fits, it is returned as is — byte for byte what this tool
 *     returned before the budget;
 *   - otherwise each file keeps its first positions, and if THAT fits, every
 *     file is shown (files are never dropped while their first positions fit
 *     — Codex, review 2);
 *   - otherwise files are dropped by rank. After each measured overshoot the
 *     next attempt shows strictly fewer files, and after an undershoot it may
 *     show more, between the largest page that fitted and the smallest that
 *     did not. The best page that fits wins.
 */
function budgeted(page, opts, build, continueFor, multiVault) {
  const max = opts.maxResponseChars;
  const whole = build(page, null);
  if (max === 0 || wireLength(whole) <= max) return whole;

  const linkAllowance = averageLinkCost(page);
  const finish = (cut, overReason) => {
    const entries = cut.entries.map((e, i) => {
      if (!isBudgetable(page[i])) return e;
      const linked = keepLinksFor(e);
      const total = page[i].matches.length;
      if (cut.shown[i] >= total) return linked;
      const { continueWith, problem } = continueFor(i, opts.fileOffset + cut.shown[i]);
      return {
        ...linked,
        truncated: {
          filesShown: cut.shown[i],
          filesNotShown: total - cut.shown[i],
          // Counted in the vault's own answer order, which a later call
          // repeats as long as the vault's content has not changed.
          firstFileShown: opts.fileOffset,
          continueWith,
          ...(problem ? { continueNote: `The rest of this vault cannot be fetched page by page: ${problem}. Tell the user.` } : {}),
        },
      };
    });
    const describe = (responseChars) => describeBudget({
      maxResponseChars: max,
      maxMatchesPerFile: opts.maxMatchesPerFile,
      counts: cut.counts,
      responseChars,
      multiVault,
      overReason,
    });
    // Measured with the `budget` field in place: its own size counts, the
    // digits of `responseChars` included — iterate until the number it states
    // is the size it produces.
    let len = 0;
    let response;
    for (let pass = 0; pass < 5; pass += 1) {
      response = build(entries, describe(len));
      const measured = wireLength(response);
      if (measured === len) break;
      len = measured;
    }
    return { response, len, files: cut.counts.filesShown };
  };
  const cutWith = (target, maxFiles) => cutToBudget(page, {
    target, maxMatchesPerFile: opts.maxMatchesPerFile, maxFiles, linkAllowance,
  });

  // Every file, first positions only.
  const allFiles = cutWith(Infinity, Infinity);
  const first = finish(allFiles, 'not-converged');
  if (first.len <= max) return first.response;

  // A BINARY SEARCH ON THE NUMBER OF FILES, each probe measured on the wire.
  // Files are admitted rank by rank across the vaults, so the page with n
  // files is a fixed prefix and its size grows with n. `lo` files fitted (0:
  // none known), `hi` did not. The estimate only picks the first probe. An
  // estimate-driven retry once plateaued on a too-large page, and stopped one
  // file short of what fitted (Codex, review 2).
  let lo = 0;
  let hi = allFiles.counts.filesShown;
  let best = null;
  let probe = Math.min(hi - 1, Math.max(1, cutWith(max, Infinity).counts.filesShown));
  for (let attempt = 0; attempt < MAX_ATTEMPTS && lo + 1 < hi; attempt += 1) {
    const r = finish(cutWith(Infinity, probe), 'not-converged');
    if (r.len <= max) { best = r; lo = probe; } else { hi = probe; }
    probe = Math.floor((lo + hi) / 2);
  }
  if (best) return best.response;

  // Nothing with two files or more fitted: the first file alone (or, with no
  // file at all, the envelope), stated as it is when it is still over.
  const one = cutWith(0, 1);
  return finish(one, one.counts.filesShown === 0 ? 'envelope' : 'first-file').response;
}

export async function search(registry, {
  vault: name, query, contextLength = 100, confirmAllVaults = false,
  maxResponseChars, maxMatchesPerFile, fileOffset,
} = {}) {
  // Checked again here for direct callers; the dispatcher already asked
  // before anything contacted a vault.
  const refusal = searchArgsRefusal({ vault: name, query, maxResponseChars, maxMatchesPerFile, fileOffset });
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
    // Not a list of matches: returned as it always was, unbudgeted.
    return ({ vault: vault.name, query, contextLength, matches: all, ...collectClickToOpenLinks(vault, all) });
  }
  // The offset is applied BEFORE the links are built: a file already skipped
  // must not be able to fail the page (Codex, review 2). With no offset this
  // is the very call the tool always made.
  const shownFrom = opts.fileOffset ? all.slice(opts.fileOffset) : all;
  const page = [{ vault: vault.name, matches: shownFrom, ...collectClickToOpenLinks(vault, shownFrom) }];
  // The next page repeats this call's own `vault` argument when it round-trips
  // (omitted when it was omitted: the same default resolves again).
  const continueFor = (_i, nextOffset) => {
    const problem = name === undefined ? null : nameRoundTripProblem(name, vault, registry);
    return problem
      ? { continueWith: null, problem }
      : { continueWith: { ...(name !== undefined ? { vault: name } : {}), contextLength, fileOffset: nextOffset, ...knobs } };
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
