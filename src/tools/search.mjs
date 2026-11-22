import { searchSimple } from '../rest-client.mjs';
import { collectClickToOpenLinks } from '../helpers/click-to-open-walker.mjs';
import { resolveSearchScope, scopeReport, fanOut, plainSearchFailureOf } from '../helpers/search-scope.mjs';
import { resolveBudgetOptions, applySearchBudget } from '../helpers/search-budget.mjs';

export async function search(registry, {
  vault: name, query, contextLength = 100, confirmAllVaults = false,
  maxResponseChars, maxMatchesPerFile, fileOffset,
} = {}) {
  if (!query) {
    throw new Error('Missing required argument: query');
  }
  // Validated before any vault is contacted: a typo is refused, never read as
  // "no limit".
  const budgetOpts = resolveBudgetOptions({ maxResponseChars, maxMatchesPerFile, fileOffset });

  // The arguments of the call that fetches what a budget left out. The knobs
  // the caller set are carried over, so the next page is cut the same way.
  const continueArgs = (entry, nextOffset) => ({
    vault: entry.vault,
    query,
    contextLength,
    fileOffset: nextOffset,
    ...(maxResponseChars !== undefined ? { maxResponseChars } : {}),
    ...(maxMatchesPerFile !== undefined ? { maxMatchesPerFile } : {}),
  });

  // Multi-vault: "*" (every reachable vault — refused in a bound workspace
  // without the user's yes) or "@bound" (this workspace's bound vaults). The
  // scope, the lock guard, reachability and the refusal all live in
  // helpers/search-scope.mjs, shared with search_smart and warmOpenPrefix.
  const plan = resolveSearchScope(name, registry, { confirmAllVaults, toolName: 'search' });
  if (plan) {
    // An offset counts files in ONE vault's answer order; across vaults it
    // would mean nothing. The rest of a fan-out is fetched vault by vault.
    if (budgetOpts.fileOffset > 0) {
      throw new Error(`search: fileOffset applies to one vault. Name the vault (e.g. search({ vault: "<name>", query, fileOffset })) — a multi-vault answer gives the exact arguments in each vault's truncated.continueWith.`);
    }
    // `fanOut` names each entry after its CANDIDATE (never after the payload)
    // and derives the failures from the settled operation.
    const { perVault: raw, failures } = await fanOut(plan.candidates, async (v) => {
      const matches = await searchSimple(v, query, contextLength);
      return { matches };
    }, plainSearchFailureOf, { report: plan.scope === 'bound' || plan.boundNames.length > 0 });

    // ONE budget for the whole answer, shared across the vaults (phase 3.1).
    // Errors are not budgeted and always stay (3.4). Links are built after the
    // cut, for the files actually shown; `perVault[i]` is `candidates[i]`.
    const { entries, budget } = applySearchBudget(raw, { ...budgetOpts, continueArgs });
    const perVault = entries.map((e, i) => (Object.hasOwn(e, 'matches')
      ? { ...e, ...collectClickToOpenLinks(plan.candidates[i], e.matches) }
      : e));

    return ({
      query,
      contextLength,
      perVault,
      ...(budget ? { budget } : {}),
      ...scopeReport(plan, perVault, failures),
    });
  }

  const vault = registry.resolveVault(name);
  const all = await searchSimple(vault, query, contextLength);
  if (!Array.isArray(all)) {
    // Not a list of matches: returned as it always was, unbudgeted.
    return ({ vault: vault.name, query, contextLength, matches: all, ...collectClickToOpenLinks(vault, all) });
  }
  const { entries: [cut], budget } = applySearchBudget(
    [{ vault: vault.name, matches: all }],
    { ...budgetOpts, continueArgs },
  );
  return ({
    vault: vault.name,
    query,
    contextLength,
    ...(budgetOpts.fileOffset > 0 ? { fileOffset: budgetOpts.fileOffset } : {}),
    matches: cut.matches,
    ...(cut.truncated ? { truncated: cut.truncated } : {}),
    ...(budget ? { budget } : {}),
    ...collectClickToOpenLinks(vault, cut.matches),
  });
}
