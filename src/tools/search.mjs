import { searchSimple } from '../rest-client.mjs';
import { collectClickToOpenLinks, vaultPathsIn } from '../helpers/click-to-open-walker.mjs';
import {
  resolveSearchScope, scopeReport, fanOut, plainSearchFailureOf, isReservedSearchSelector,
} from '../helpers/search-scope.mjs';
import {
  searchBudgetRefusal, resolveBudgetOptions, sliceFromOffset, cutToBudget, describeBudget, isBudgetable,
} from '../helpers/search-budget.mjs';

/**
 * Why a `search` call must be refused before ANY vault is contacted — the
 * dispatcher asks this before the click-to-open warm-up and skips the
 * first-contact maintenance for it (Codex, review 1). Null when fine.
 */
export function searchArgsRefusal(args) {
  return searchBudgetRefusal(args, isReservedSearchSelector);
}

/** What `wrapResult` will send: pretty JSON. Phase 1 may compact it; the budget then errs safe. */
function wireLength(obj) {
  try { return JSON.stringify(obj, null, 2).length; } catch { return Infinity; }
}

/**
 * The links were built on the whole answer, inside the protected per-vault
 * operation — exactly as before the budget, so a vault whose link building
 * throws is still reported as that vault's error, not as the whole call's
 * (Codex, review 1). After a cut, only the links of what is still shown stay.
 */
function keepLinksFor(entry) {
  if (!entry || !Object.hasOwn(entry, 'clickToOpenLinks')) return entry;
  const paths = vaultPathsIn(entry.matches);
  const kept = Object.fromEntries(Object.entries(entry.clickToOpenLinks).filter(([p]) => paths.has(p)));
  const { clickToOpenLinks, ...rest } = entry;
  return Object.keys(kept).length ? { ...rest, clickToOpenLinks: kept } : rest;
}

/**
 * Apply the size budget to `raw` (one entry per vault, links included) and
 * return the finished response built by `build(entries, budget|null)`.
 *
 * The decision is taken on the MEASURED size of the finished response, never
 * on an estimate: below the budget the response is the one `build` makes from
 * the uncut answer — byte for byte what this tool returned before the budget.
 * Above it, the answer is cut to an estimated target, measured, and cut again
 * tighter until it fits (Codex, review 1: an estimate of 39 325 characters
 * serialised to 61 551 once links were added).
 */
function budgeted(raw, opts, build, continueFor, multiVault) {
  const page = opts.fileOffset ? sliceFromOffset(raw, opts.fileOffset).map(keepLinksFor) : raw;
  const whole = build(page, null);
  if (opts.maxResponseChars === 0 || wireLength(whole) <= opts.maxResponseChars) return whole;

  let target = opts.maxResponseChars;
  let result = null;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const cut = cutToBudget(page, { target, maxMatchesPerFile: opts.maxMatchesPerFile });
    const entries = cut.entries.map((e, i) => {
      if (!isBudgetable(page[i])) return e;
      const linked = keepLinksFor(e);
      const total = page[i].matches.length;
      if (cut.shown[i] >= total) return linked;
      const next = continueFor(i, opts.fileOffset + cut.shown[i]);
      return {
        ...linked,
        truncated: {
          filesShown: cut.shown[i],
          filesNotShown: total - cut.shown[i],
          // Counted in the vault's own answer order, which a later call
          // repeats as long as the vault's content has not changed.
          firstFileShown: opts.fileOffset,
          continueWith: next,
          ...(next ? {} : {
            continueNote: 'Another registered vault carries the same name, and a call naming it reaches that one '
              + 'first: the rest of THIS vault cannot be fetched by name. Tell the user.',
          }),
        },
      };
    });
    const describe = (responseChars) => describeBudget({
      maxResponseChars: opts.maxResponseChars,
      maxMatchesPerFile: opts.maxMatchesPerFile,
      counts: cut.counts,
      responseChars,
      multiVault,
    });
    // Measured with the `budget` field in place: its own size counts, the
    // digits of `responseChars` included — so iterate until the number it
    // states is the size it produces (two or three passes).
    let len = 0;
    let response;
    for (let pass = 0; pass < 5; pass += 1) {
      response = build(entries, describe(len));
      const measured = wireLength(response);
      if (measured === len) break;
      len = measured;
    }
    result = response;
    if (len <= opts.maxResponseChars || cut.counts.filesShown <= 1) break;
    target = Math.max(1, target - (len - opts.maxResponseChars) - 200);
  }
  return result;
}

export async function search(registry, {
  vault: name, query, contextLength = 100, confirmAllVaults = false,
  maxResponseChars, maxMatchesPerFile, fileOffset,
} = {}) {
  if (!query) {
    throw new Error('Missing required argument: query');
  }
  // Checked again here for direct callers; the dispatcher already asked
  // before anything contacted a vault.
  const refusal = searchArgsRefusal({ vault: name, maxResponseChars, maxMatchesPerFile, fileOffset });
  if (refusal) throw refusal;
  const opts = resolveBudgetOptions({ maxResponseChars, maxMatchesPerFile, fileOffset });

  // The arguments of the next page, minus `query`: the query is the caller's
  // own, and an echo of it passes through the response sanitiser, which
  // neutralises some text (`<system>` → `&lt;system>`) — a copied query would
  // then search for something else (Codex, review 1). The knobs the caller set
  // are carried over, so the next page is cut the same way.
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

    // A vault is named in the next call only if that name reaches THIS
    // candidate: with two vaults of one name, the name reaches the first.
    const continueFor = (i, nextOffset) => {
      const candidate = plan.candidates[i];
      let reached = null;
      try { reached = registry.resolveVault(candidate.name); } catch { reached = null; }
      if (reached !== candidate) return null;
      return { vault: candidate.name, contextLength, fileOffset: nextOffset, ...knobs };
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
  const raw = [{ vault: vault.name, matches: all, ...collectClickToOpenLinks(vault, all) }];
  if (!Array.isArray(all)) {
    // Not a list of matches: returned as it always was, unbudgeted.
    const [e] = raw;
    return ({ vault: e.vault, query, contextLength, matches: e.matches, ...pickLinks(e) });
  }
  // The next page repeats this call's own `vault` argument (omitted when it
  // was omitted), so it resolves exactly as this one did.
  const continueFor = (_i, nextOffset) => ({
    ...(name !== undefined ? { vault: name } : {}), contextLength, fileOffset: nextOffset, ...knobs,
  });
  return budgeted(raw, opts, ([e], budget) => ({
    vault: vault.name,
    query,
    contextLength,
    ...(opts.fileOffset > 0 ? { fileOffset: opts.fileOffset } : {}),
    matches: e.matches,
    ...(e.truncated ? { truncated: e.truncated } : {}),
    ...(budget ? { budget } : {}),
    ...pickLinks(e),
  }), continueFor, false);
}

function pickLinks(e) {
  return Object.hasOwn(e, 'clickToOpenLinks') ? { clickToOpenLinks: e.clickToOpenLinks } : {};
}
