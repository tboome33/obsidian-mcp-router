/**
 * SEARCH SCOPE — which vaults a multi-vault `search` / `search_smart` call
 * queries, decided in ONE place for both tools, for the click-to-open prefix
 * warm-up that runs before them, and for the first-contact maintenance the
 * dispatcher would otherwise start on a raw selector.
 *
 * THE INCIDENT (2026-11-22). In a workspace bound to `nasbox` (primary) with
 * `HOMELAB` as a secondary, an agent called `search` with `vault: "*"` twice.
 * The fan-out queried every vault the session could reach — thirteen, because
 * `openVaults` had grown to twelve entries — including trading and games vaults
 * with no bearing on the question, and reported a closed, nearly empty vault
 * as "not verified", a reservation about a vault nobody needed. The
 * tool descriptions presented `"*"` as an ordinary option; nothing pushed back.
 *
 * THE RULE (maintainer, 2026-11-22). When the workspace has a vault binding, a
 * search runs in the vaults bound to it. A search across every vault is the
 * exception, and needs the user's explicit yes in the conversation.
 *
 * So this module knows two special values of `vault`, for the two search tools
 * ONLY (`SEARCH_SCOPE_TOOLS`) — every other tool reads `vault` as a name:
 *
 *   - `"@bound"` — the primary and the secondaries of THIS workspace's binding,
 *     in one call. A paused secondary is left out (the user paused it here); a
 *     secondary this session has not loaded, or holds no API key for, is left
 *     out too. Every vault left out is NAMED in `skipped`, and a bound vault
 *     that was queried and did not answer is NAMED in `unanswered` with a
 *     warning: in this scope, a silent vault IS a gap in the answer.
 *   - `"*"` — every vault this session can reach (reachability still applies:
 *     decision portee-et-mode-ecriture-des-vaults). In a BOUND workspace it is
 *     refused unless the call carries `confirmAllVaults: true`, which the
 *     agent may set only after asking the user. Once accepted, bound vaults that
 *     were left out or did not answer are reported as a gap, and a vault outside
 *     the binding that did not answer is reported apart, as NOT a gap.
 *
 * RESERVED NAMES. Because the two search tools read these values as selectors,
 * a vault registered under the name `*` or `@bound` cannot be searched by name.
 * `register_remote_vault` refuses both names (`isReservedSearchSelector`).
 *
 * WHAT IT IS NOT. Like reachability and the write tiers, this is hygiene
 * against inadvertence, not access control: the flag is set by the model on
 * the strength of a conversation, and nothing here can verify that the user
 * really said yes. Its job is to make the wide search a deliberate act.
 *
 * WHAT DOES NOT CHANGE. A workspace with no binding keeps `"*"` exactly as it
 * was: no refusal, no new fields in the response. A call naming one vault, or
 * none, never reaches this module's refusals.
 */

import { isVaultReachable, isPausedSecondary } from './vault-reach.mjs';
import { boundVaults } from './workspace-bindings.mjs';
import { identifierForCall } from './sanitize.mjs';
import { hiddenRegistryName } from './family-access.mjs';

// An inactive family vault (or a second name of it) is left out of the bound
// set WITHOUT a word: not searched, not listed as skipped, not named in a
// coverage warning. The binding still holds it; reach does not.
const hiddenFamily = hiddenRegistryName;
const lockedName = (registry) => (hiddenFamily(registry.lockedVault, registry) ? '(unavailable)' : registry.lockedVault);

/** Every vault this session can reach. */
export const ALL_VAULTS = '*';
/** The primary + secondaries of this workspace's binding. */
export const BOUND_VAULTS = '@bound';

/** The only tools that read `vault: "*"` / `"@bound"` as a selector. */
export const SEARCH_SCOPE_TOOLS = new Set(['search', 'search_smart']);

/** Is `value` one of the two selectors (a name no vault may be registered under)? */
export function isReservedSearchSelector(value) {
  return value === ALL_VAULTS || value === BOUND_VAULTS;
}

/** Does this call (tool + `vault` argument) ask for a multi-vault search? */
export function isScopedSearchCall(toolName, args) {
  return SEARCH_SCOPE_TOOLS.has(toolName) && isReservedSearchSelector(args?.vault);
}

/** The schema property, shared by identity between search and search_smart. */
export const CONFIRM_ALL_VAULTS_PROP = {
  type: 'boolean',
  description:
    'Set to true ONLY after asking the user, in their language, "Do you want me to search all declared and '
    + 'reachable vaults?" and getting an explicit yes in THIS conversation — or when the user asked for it in '
    + 'their own words. Needed only for vault: "*" in a workspace that has a vault binding and whose search '
    + 'scope is "ask" (the default; list_vaults → workspaceBinding.searchScope): there, "*" is refused without '
    + 'it, and vault: "@bound" (the bound vaults, in one call) is the normal choice. A scope of "auto" needs no '
    + 'flag; "never" refuses "*" even with it. Ignored everywhere else. Never set it speculatively.',
};

/** The `vault` property of both search tools. */
export const SEARCH_VAULT_PROP_DESCRIPTION =
  'Vault name (see list_vaults). Omit for the default vault. Pass "@bound" to search, in one call, the '
  + 'primary and secondaries this workspace is bound to (paused ones excluded) — the normal choice when the '
  + 'workspace has a binding. "*" searches EVERY reachable vault: exceptional — in a bound workspace it '
  + 'follows the workspace\'s search scope (workspaceBinding.searchScope): "ask" (default) = refused unless '
  + 'confirmAllVaults is true, after the user said yes; "auto" = allowed; "never" = always refused.';

/**
 * Is this workspace bound to a vault?
 *
 * @param {{ workspaceBinding?: { vault?: string }|null }} registry
 * @returns {boolean}
 */
export function hasBinding(registry) {
  const b = registry && registry.workspaceBinding;
  return Boolean(b && typeof b.vault === 'string' && b.vault);
}

/**
 * The registered vault a NAME resolves to, by the registry's own rule: the
 * FIRST entry carrying that exact name. A `Map` built from the list would keep
 * the LAST one, and "@bound" would then search a different endpoint from
 * `search({ vault: name })` (Codex, review round 1).
 */
function firstByName(registry, name) {
  return (registry.vaults ?? []).find((v) => v && v.name === name) ?? null;
}

/**
 * Split this workspace's bound vaults into the ones a search can query and
 * the ones it must leave out, each with its reason.
 */
function partitionBound(registry) {
  const candidates = [];
  const skipped = [];
  for (const n of boundVaults(registry.workspaceBinding)) {
    if (typeof n !== 'string' || !n) continue;
    if (hiddenFamily(n, registry)) continue;
    if (isPausedSecondary(n, registry)) {
      skipped.push({
        vault: n,
        reason: 'paused',
        detail: `paused for this workspace — resume it, on the user's say-so, with set_secondary_vault_mode({ vault: ${identifierForCall(n)}, paused: false }) (on a shared, gated router that tool is unavailable: the operator changes the binding)`,
      });
      continue;
    }
    const v = firstByName(registry, n);
    if (!v) {
      skipped.push({ vault: n, reason: 'not-loaded', detail: 'declared in the binding, but this session has not loaded it (disabled, unknown to this router, or removed) — not searched' });
      continue;
    }
    if (v.missingApiKey) {
      skipped.push({ vault: n, reason: 'missing-api-key', detail: 'no API key is held for it — not searched' });
      continue;
    }
    if (!isVaultReachable(n, registry)) {
      skipped.push({ vault: n, reason: 'unreachable', detail: 'not reachable from this workspace — not searched' });
      continue;
    }
    if (!candidates.includes(v)) candidates.push(v);
  }
  return { candidates, skipped };
}

const MAX_NAMED = 8;

function describeBinding(registry) {
  const b = registry.workspaceBinding;
  const also = (Array.isArray(b.also) ? b.also : []).filter((n) => !isPausedSecondary(n, registry) && !hiddenFamily(n, registry));
  const quoted = (n) => (hiddenFamily(n, registry) ? '(unavailable)' : JSON.stringify(n));
  if (!also.length) return `${quoted(b.vault)} (primary, no active secondary)`;
  const shown = also.slice(0, MAX_NAMED).map(quoted).join(', ');
  const more = also.length > MAX_NAMED ? ` and ${also.length - MAX_NAMED} more` : '';
  return `${quoted(b.vault)} (primary) + ${shown}${more}`;
}

/**
 * The refusal of `vault: "*"` in a bound workspace without the user's yes.
 * The INSTRUCTIONS come first and the vault names last, capped: the error
 * channel truncates long messages, and a binding with a hundred secondaries
 * once pushed the instructions off the end (Codex, review round 1).
 */
export function allVaultsRefusal(toolName, registry) {
  const reachable = (registry.vaults ?? []).filter((v) => v && !v.missingApiKey && isVaultReachable(v.name, registry));
  const err = new Error(
    `${toolName}: vault "*" is refused in a workspace that has a vault binding. Search the bound vaults instead, `
    + `in one call: ${toolName}({ vault: "@bound", query: ... }). A search across all vaults is exceptional: `
    + 'first ask the user, in their language, "Do you want me to search all declared and reachable vaults?" — '
    + `and only after an explicit yes, retry ${toolName} with vault: "*" and confirmAllVaults: true. Never set `
    + 'that flag without having actually asked. (The user can change this workspace\'s search scope in the vault '
    + `panel.) Why: "*" queries EVERY vault this session can reach `
    + `(${reachable.length} here), while this workspace is bound to ${describeBinding(registry)}.`,
  );
  err.code = 'ERR_ALL_VAULTS_NEEDS_CONSENT';
  return err;
}

/**
 * The remedy comes BEFORE the vault name: a very long name once pushed
 * "unlock_vaults" past the error channel's cut (Codex, review round 2).
 */
/**
 * "never" means what its label says — « Ne jamais autoriser de recherches dans
 * des vaults non liés au workspace » — so it also covers a search that NAMES
 * one vault outside the binding (`search({ vault: "family" })`), not only "*"
 * (Codex, review round 4). Search tools only: reading a file of an open vault
 * is not a search. "auto" and "ask" leave a named vault as it always was.
 *
 * @returns {string|null} the vault name when a named search must be refused
 */
export function forbiddenNamedSearch(toolName, args, registry) {
  if (!NAMED_SEARCH_TOOLS.has(toolName)) return null;
  if (!hasBinding(registry) || searchScopeOf(registry) !== 'never') return null;
  let name = args?.vault;
  // The selectors are the scope rule's business — for the two search tools.
  // Any other tool reads them as names, like any name.
  if (SEARCH_SCOPE_TOOLS.has(toolName) && isReservedSearchSelector(name)) return null;
  // A session locked to a vault OUTSIDE the binding can search nothing under
  // "never": naming a bound vault would only meet the lock's own refusal,
  // whose remedy (search the locked vault) "never" forbids. Refused here,
  // with the unlock remedy (Codex, round 8).
  if (registry.lockedVault && !boundVaults(registry.workspaceBinding).includes(registry.lockedVault)) {
    return registry.lockedVault;
  }
  // NO VAULT NAMED IS STILL A TARGET: the default, or the vault the session is
  // locked to — which can lie outside the binding (Codex, review round 5).
  // Asked of the registry's own resolver; one it cannot resolve is left to
  // the tool's own error.
  // A `vault` that is not a string (`false`, `0`) is one the registry's
  // fallback can still turn into the default or locked vault: under "never",
  // it is refused rather than guessed at (Codex, review round 6).
  if (name !== undefined && name !== null && typeof name !== 'string') {
    // A fixed marker, never a coercion: `String()` throws on some objects,
    // and this runs on the dispatcher's error path too (Codex, round 7).
    return '(invalid vault argument)';
  }
  if (name === undefined || name === null || name === '') {
    if (typeof registry.resolveVault !== 'function') return null;
    try { name = registry.resolveVault(undefined)?.name; } catch { return null; }
  }
  if (typeof name !== 'string' || !name) return null;
  return boundVaults(registry.workspaceBinding).includes(name) ? null : name;
}

/**
 * The tools that SEARCH a vault (a query over its content), and so fall under
 * "never search vaults not bound to the workspace": the two search tools and
 * the context pack, whose core is a semantic search (Codex, review round 5).
 * Reading a named file is not a search.
 */
export const NAMED_SEARCH_TOOLS = new Set(['search', 'search_smart', 'get_wiki_context_pack']);

const MAX_NAME_SHOWN = 80;

/** The refusal of a search of one vault outside the binding, under "never" — remedy first. */
export function namedSearchForbidden(toolName, name, registry) {
  const shown = name.length > MAX_NAME_SHOWN ? `${name.slice(0, MAX_NAME_SHOWN)}…` : name;
  // A session locked to a vault outside the binding can search nothing:
  // "@bound" and the bound names are refused by the lock (Codex, round 7).
  const lockedOutside = registry.lockedVault
    && !boundVaults(registry.workspaceBinding).includes(registry.lockedVault);
  const remedy = lockedOutside
    ? `No search is possible until unlock_vaults: this session is locked to "${lockedName(registry)}", outside the binding.`
    : SEARCH_SCOPE_TOOLS.has(toolName)
      ? `Search the bound vaults instead: ${toolName}({ vault: "@bound", query: ... }), or name one of them.`
      : 'Name one of the bound vaults instead.';
  const err = new Error(
    `${toolName}: refused — this workspace's user chose to never search vaults outside its binding (search `
    + `scope "never"). ${remedy} Only the user can change this, in the vault panel (set_search_scope_mode) — `
    + `do not change it yourself. The target "${shown}" is not bound to this workspace. Bound vaults: `
    + `${describeBinding(registry)}.`,
  );
  err.code = 'ERR_ALL_VAULTS_FORBIDDEN_HERE';
  return err;
}

/** This workspace's search scope: "auto" | "ask" | "never" ("ask" when unset). */
export function searchScopeOf(registry) {
  const s = registry && registry.workspaceBinding && registry.workspaceBinding.searchScope;
  if (s === undefined || s === null || s === 'ask') return 'ask';
  return s === 'auto' || s === 'never' ? s : 'never';
}

/**
 * The refusal of `vault: "*"` in a workspace whose user chose "never". No
 * flag lifts it: only the user, in the vault panel.
 */
export function allVaultsForbidden(toolName, registry) {
  const err = new Error(
    `${toolName}: vault "*" is not allowed in this workspace — its user chose to never search vaults outside `
    + `its binding (search scope "never"). Search the bound vaults instead, in one call: ${toolName}({ vault: `
    + '"@bound", query: ... }). confirmAllVaults does not lift this. Only the user can change it, in the vault '
    + 'panel (set_search_scope_mode) — do not change it yourself, and do not offer to unless the user asks. '
    + `Bound vaults: ${describeBinding(registry)}.`,
  );
  err.code = 'ERR_ALL_VAULTS_FORBIDDEN_HERE';
  return err;
}

function lockedRefusal(registry, value) {
  // AN UNBOUND WORKSPACE KEEPS HEAD'S WORDS for "*", to the byte (Codex,
  // round 6): nothing changes for it, refusals included.
  if (!hasBinding(registry) && value === ALL_VAULTS) {
    const err = new Error(
      `Cannot fan-out: router is locked to vault "${lockedName(registry)}". `
        + `Use unlock_vaults first or specify "${lockedName(registry)}" instead of "*".`,
    );
    err.code = 'ERR_FANOUT_SESSION_LOCKED';
    return err;
  }
  // Under "never", a lock on a vault OUTSIDE the binding leaves nothing to
  // search: "omit vault" would be refused too, so the remedy says so.
  const lockedOutsideNever = hasBinding(registry) && searchScopeOf(registry) === 'never'
    && !boundVaults(registry.workspaceBinding).includes(registry.lockedVault);
  const err = new Error(
    lockedOutsideNever
      ? `Cannot fan-out "${value}": this session is locked to a vault outside the workspace's binding, and its `
        + 'user chose to never search outside it — no search is possible until unlock_vaults. '
        + `Locked to vault "${lockedName(registry)}".`
      : `Cannot fan-out "${value}": this session is locked to one vault — omit \`vault\` to search it, or call `
        + `unlock_vaults first. Locked to vault "${lockedName(registry)}".`,
  );
  // Coded, so the rewording keeps its `permission` category (HEAD's text
  // matched a message pattern this one no longer does — Codex, round 3).
  err.code = 'ERR_FANOUT_SESSION_LOCKED';
  return err;
}

/**
 * Decide which vaults a search call queries.
 *
 * Returns `null` when `name` is neither special value — the caller then
 * resolves one vault as it always did. Otherwise returns
 * `{ scope: 'all' | 'bound', candidates, skipped, boundNames }`, or throws the
 * refusal. `boundNames` is every vault of the binding (paused ones included):
 * a failure of one of them is a gap, a failure of any other vault is not.
 *
 * @param {string|undefined} name the `vault` argument
 * @param {object} registry
 * @param {{ confirmAllVaults?: boolean, toolName?: string }} [opts]
 */
export function resolveSearchScope(name, registry, { confirmAllVaults = false, toolName = 'search' } = {}) {
  if (!isReservedSearchSelector(name)) {
    // A named vault: refused under "never" when it is outside the binding,
    // BEFORE the caller resolves or contacts it.
    const outside = forbiddenNamedSearch(toolName, { vault: name }, registry);
    if (outside) throw namedSearchForbidden(toolName, outside, registry);
    return null;
  }
  // Lock guard: a fan-out is incompatible with single-vault isolation. Refuse
  // explicitly rather than silently restrict.
  if (registry.lockedVault) throw lockedRefusal(registry, name);

  const bound = hasBinding(registry);
  const boundNames = bound ? boundVaults(registry.workspaceBinding).filter((n) => typeof n === 'string' && n && !hiddenFamily(n, registry)) : [];

  if (name === ALL_VAULTS) {
    // The workspace's own choice (set_search_scope_mode, the vault panel):
    // "never" refuses whatever the call carries, "auto" needs no consent,
    // "ask" — the default — needs the user's yes.
    const mode = bound ? searchScopeOf(registry) : null;
    if (mode === 'never') throw allVaultsForbidden(toolName, registry);
    if (mode === 'ask' && confirmAllVaults !== true) throw allVaultsRefusal(toolName, registry);
    // Reachability applies to the fan-out exactly like it applies to naming a
    // vault directly — "*" is a name for "every vault this workspace may
    // name", not an escape from that rule (decision
    // portee-et-mode-ecriture-des-vaults).
    const candidates = (registry.vaults ?? []).filter((v) => v && !v.missingApiKey && isVaultReachable(v.name, registry));
    // A bound vault an accepted "*" could not query is still a gap of the
    // answer, and named like in "@bound" — unless "*" DID query an entry of
    // that name (two registry entries sharing a name, the first keyless: "*"
    // reaches the second, and calling the name "skipped" would contradict the
    // result — Codex, review round 2).
    const skipped = bound
      ? partitionBound(registry).skipped.filter((s) => !candidates.some((c) => c.name === s.vault))
      : [];
    return { scope: 'all', candidates, skipped, boundNames };
  }

  // name === BOUND_VAULTS
  if (!bound) {
    const err = new Error(
      `${toolName}: vault "@bound" searches the vaults this workspace is bound to, and this workspace has no `
      + 'vault binding. Omit `vault` to search the default vault, name one vault (see list_vaults), or use '
      + 'vault: "*" to search every reachable vault.',
    );
    err.code = 'ERR_NO_BINDING_FOR_BOUND_SEARCH';
    throw err;
  }
  const { candidates, skipped } = partitionBound(registry);
  return { scope: 'bound', candidates, skipped, boundNames };
}

/**
 * Run `fn` on every candidate in parallel. Returns TWO things, kept apart on
 * purpose (Codex, review rounds 1 and 2):
 *
 *   - `perVault` — the wire entries, built EXACTLY as the tools always built
 *     them (`{ vault, ...payload }` for a success — a payload's own `vault` key
 *     still wins, as before; `{ vault, error: reason.message }` for a
 *     rejection, empty message included). An unbound `"*"` must not change by a
 *     byte, so the wire is not where identity is repaired.
 *   - `failures` — what the SCOPE report reads: named after the CANDIDATE the
 *     router queried (never after the payload), derived from the settled
 *     operation, with a readable text even when the error carried none.
 *
 * @param {object[]} candidates
 * @param {(v: object) => Promise<object>} fn
 * @param {(value: object) => string|null} [failureOf] how a FULFILLED value
 *   still says "this vault did not answer" — default: it carries an own
 *   `error` key (empty or not).
 * @param {{ report?: boolean }} [opts] `report: false` (an unbound "*") skips
 *   the failure accounting altogether, so nothing that runs only for the scope
 *   report can affect a response that must stay as it was (Codex, round 3).
 */
export async function fanOut(candidates, fn, failureOf = defaultFailureOf, { report = true } = {}) {
  const settled = await Promise.allSettled(candidates.map((v) => fn(v)));
  const perVault = [];
  const failures = [];
  const failedIndexes = new Set();
  settled.forEach((r, i) => {
    const name = candidates[i].name;
    if (r.status === 'fulfilled') {
      perVault.push({ vault: name, ...r.value });
      if (report) {
        const why = safely(() => failureOf(r.value), 'answered with something unreadable');
        if (why !== null && why !== undefined) {
          failures.push({ vault: name, error: why || NO_MESSAGE });
          failedIndexes.add(i);
        }
      }
      return;
    }
    // The wire entry as the tools always built it. One deliberate difference
    // from HEAD: a `null` rejection reason no longer throws here (HEAD read
    // `r.reason.message` and lost the whole fan-out); the REST client only
    // ever rejects with an Error, so no real answer changes.
    perVault.push({ vault: name, error: r.reason?.message });
    if (report) {
      const message = safely(() => {
        if (r.reason && typeof r.reason.message === 'string' && r.reason.message) return r.reason.message;
        if (r.reason != null && !(r.reason instanceof Error)) return String(r.reason);
        return '';
      }, '') || NO_MESSAGE;
      failures.push({ vault: name, error: message });
      failedIndexes.add(i);
    }
  });
  // `failedIndexes`: WHICH wire entries did not answer, by position — kept
  // off the wire, for the validity merge (Codex, review round 5).
  return { perVault, failures, failedIndexes };
}

const NO_MESSAGE = 'failed (the error carried no message)';

/**
 * Turning a vault's answer into text must never throw: `String()` throws on
 * an object whose `toString` is not a function, which a JSON body can carry
 * (`{ "error": { "toString": "x" } }` — Codex, round 3).
 */
function safely(fn, fallback) {
  try { return fn(); } catch { return fallback; }
}

function textOf(x) {
  return safely(() => (typeof x === 'string' ? x : JSON.stringify(x) ?? String(x)), 'unreadable error');
}

/** A fulfilled value that carries an own `error` key (even empty) did not answer. */
export function defaultFailureOf(value) {
  if (!value || typeof value !== 'object' || !Object.prototype.hasOwnProperty.call(value, 'error')) return null;
  return value.error == null ? '' : textOf(value.error);
}

/**
 * Plain search: the REST answer is a list of matches. An HTTP 200 carrying
 * anything else (`{ "error": "index unavailable" }`) did not answer the
 * question, even though it did not throw.
 */
export function plainSearchFailureOf(value) {
  const m = value && value.matches;
  if (Array.isArray(m)) return null;
  if (m && typeof m === 'object' && Object.prototype.hasOwnProperty.call(m, 'error')) {
    return m.error == null ? '' : textOf(m.error);
  }
  return 'unexpected answer (not a list of matches)';
}

/**
 * The entries to hand the fan-out validity merge for a scoped search: the
 * wire entries plus one error entry per bound vault left out, so a corpus
 * nobody examined makes `moreCandidates` "unknown" instead of `false` (Codex,
 * review round 2). Empty additions for an unbound "*" — unchanged there.
 */
export function entriesForValidityMerge(plan, perVault, failedIndexes = new Set()) {
  // A vault that answered WITHOUT answering (a 200 with no list of results)
  // is a corpus nobody examined too: its entry reaches the merge as an error,
  // so coverage and `moreCandidates` agree with `unanswered` (Codex, round 5).
  // `failedIndexes` is empty for an unbound "*" (no accounting there).
  const entries = perVault.map((e, i) => (failedIndexes.has(i) && e && e.error === undefined
    ? { vault: e.vault, error: 'did not answer' }
    : e));
  return [...entries, ...plan.skipped.map((s) => ({ vault: s.vault, error: `not searched (${s.reason})` }))];
}

/**
 * The fields a multi-vault response adds on top of `perVault`, so that a vault
 * that did not answer is read for what it is.
 *
 * - scope "bound": every bound vault that did not answer, or was left out, is a
 *   gap in the answer, and the response says so.
 * - scope "all" in a BOUND workspace (the user said yes): a bound vault that
 *   was left out or did not answer is still a gap; a vault OUTSIDE the binding
 *   that did not answer is not, and is reported apart.
 * - scope "all" with no binding: nothing is added — the response is unchanged.
 *
 * @param {{ scope: string, skipped: object[], boundNames: string[] }} plan
 * @param {Array<{ vault: string }>} perVault
 * @param {Array<{ vault: string, error: string }>} failures from `fanOut`
 * @returns {object}
 */
export function scopeReport(plan, perVault, failures) {
  if (plan.scope === 'all' && plan.boundNames.length === 0) return {};
  const bound = new Set(plan.boundNames);
  // Two registry entries can share a name (an accepted "*" queries both): a
  // name is a GAP only when every entry carrying it failed. When another
  // entry of the same name answered, the failure is listed with
  // `partial: true` and not counted as a gap (Codex, round 3).
  const queried = new Map();
  for (const c of plan.candidates ?? []) queried.set(c.name, (queried.get(c.name) ?? 0) + 1);
  const failedCount = new Map();
  for (const f of failures) failedCount.set(f.vault, (failedCount.get(f.vault) ?? 0) + 1);
  const isPartial = (name) => (failedCount.get(name) ?? 0) < (queried.get(name) ?? 0);
  const boundFailed = failures.filter((r) => bound.has(r.vault))
    .map((r) => (isPartial(r.vault) ? { ...r, partial: true } : r));
  const gaps = [
    ...plan.skipped.map((s) => s.vault),
    ...new Set(boundFailed.filter((r) => !r.partial).map((r) => r.vault)),
  ];
  const warning = gaps.length
    ? `INCOMPLETE: ${gaps.length} bound vault(s) were not searched or did not answer (${gaps.map((g) => JSON.stringify(g)).join(', ')}). `
      + 'Results say nothing about their content — tell the user which ones, and why (see skipped / unanswered).'
    : null;
  const out = {
    scope: plan.scope,
    boundVaults: plan.boundNames,
    skipped: plan.skipped,
    unanswered: boundFailed,
    coverageWarning: warning,
  };
  if (plan.scope === 'bound') {
    // The vaults the router QUERIED — from the plan, not from the wire, where
    // a payload may carry its own `vault` key.
    out.searched = plan.candidates.map((c) => c.name);
    return out;
  }
  // scope "all", accepted in a bound workspace
  out.unansweredOutsideBinding = failures.filter((r) => !bound.has(r.vault));
  out.coverageNote = out.unansweredOutsideBinding.length
    ? 'Vaults in unansweredOutsideBinding are outside this workspace\'s binding and were searched only because '
      + 'this call asked for every vault. Their silence is NOT a gap in the answer: do not present them as '
      + '"unverified" or as a reservation — at most mention, once, that they were not reachable.'
    : null;
  return out;
}
