import { searchSimple } from '../rest-client.mjs';
import { collectClickToOpenLinks } from '../helpers/click-to-open-walker.mjs';
import { resolveSearchScope, scopeReport, fanOut, plainSearchFailureOf } from '../helpers/search-scope.mjs';

export async function search(registry, { vault: name, query, contextLength = 100, confirmAllVaults = false } = {}) {
  if (!query) {
    throw new Error('Missing required argument: query');
  }

  // Multi-vault: "*" (every reachable vault — refused in a bound workspace
  // without the user's yes) or "@bound" (this workspace's bound vaults). The
  // scope, the lock guard, reachability and the refusal all live in
  // helpers/search-scope.mjs, shared with search_smart and warmOpenPrefix.
  const plan = resolveSearchScope(name, registry, { confirmAllVaults, toolName: 'search' });
  if (plan) {
    // `fanOut` names each entry after its CANDIDATE (never after the payload)
    // and derives the failures from the settled operation.
    const { perVault, failures } = await fanOut(plan.candidates, async (v) => {
      const matches = await searchSimple(v, query, contextLength);
      return { matches, ...collectClickToOpenLinks(v, matches) };
    }, plainSearchFailureOf, { report: plan.scope === 'bound' || plan.boundNames.length > 0 });

    return ({
      query,
      contextLength,
      perVault,
      ...scopeReport(plan, perVault, failures),
    });
  }

  const vault = registry.resolveVault(name);
  const matches = await searchSimple(vault, query, contextLength);
  return ({
    vault: vault.name,
    query,
    contextLength,
    matches,
    ...collectClickToOpenLinks(vault, matches),
  });
}
