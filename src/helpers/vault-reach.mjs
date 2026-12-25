/**
 * WHICH vaults a workspace may even NAME, and WHAT it may do to a secondary
 * one — the two orthogonal guards of decision `portee-et-mode-ecriture-des-
 * vaults` (accepted 2026-09-04), factored into ONE module so both land at
 * `resolveVault()`'s single point of passage rather than being re-derived at
 * each of the ~26 call sites that resolve a vault. This is the same shape as
 * `helpers/vault-path-guard.mjs`: one definition, imported everywhere a
 * decision has to be made, plus a test that scans for anyone re-deriving it.
 *
 * Both guards are HYGIENE, not access control (the decision page's own
 * words): they stop an inadvertent cross-project write or a session that
 * drifted onto the wrong vault, not a determined actor — anyone with disk or
 * config access can already read any vault regardless. Neither function here
 * throws; the callers (`resolveVault`, the CallTool dispatcher, `list_vaults`)
 * decide what a `false`/tier answer means for them.
 *
 * ---------------------------------------------------------------------------
 * REACHABILITY (`vaultReach` / `openVaults`)
 * ---------------------------------------------------------------------------
 * Absent `vaultReach: "declared"`, every registered vault is reachable from
 * every workspace — today's behaviour, unchanged. Once active, a vault is
 * reachable only if:
 *   - it is listed in `openVaults` (the escape valve — without it, activating
 *     the switch would cut the Desktop chat, which starts with no workspace
 *     and so can never declare a binding, from every vault); OR
 *   - the CURRENT workspace's binding names it, as `vault` (primary) or
 *     inside `also` (secondary).
 *
 * `registry.workspaceBinding` is read LIVE (never cached on the vault object)
 * because it can change mid-session — `confirm_workspace_binding` mutates it
 * in place on the same registry object every handler already receives (see
 * that tool's own file). Baking a `reachable` flag onto each vault at load
 * time would go stale the moment a binding changes without a config reload.
 *
 * ---------------------------------------------------------------------------
 * THE THREE WRITE TIERS FOR A SECONDARY (`also`) VAULT
 * ---------------------------------------------------------------------------
 * Only applies to a vault the CURRENT workspace's binding lists in `also` —
 * never to the binding's own `vault` (primary, always read-write), and never
 * to a vault reached some other way (no binding at all, or via `openVaults`
 * outside of any binding) — the decision's own scope is explicitly "a
 * secondary vault... within a liaison already established", not every vault a
 * session can merely name.
 *
 * The tier is declared PER WORKSPACE, on the binding record itself
 * (`alsoLocked`/`alsoWritable` beside `also`, written by
 * `set_secondary_vault_mode` — the "paramétrons les vaults secondaires"
 * conversation), so one reference base can be strict in a project that only
 * consults it and read-write in another. The global config lists of the
 * same names, which the decision page first described, still work and are
 * read as well; see `alsoWriteTierFor` for the precedence (locked anywhere
 * wins).
 *
 *   - `alsoWritable` — direct write, no friction.
 *   - `alsoLocked`   — refused UNCONDITIONALLY for the SECONDARY role. No
 *     write parameter can lift this. The mode tool or clearing the binding
 *     removes a binding-local tier; global entries require a config edit to
 *     remove their secondary restriction. The ROLE is per binding — the decision keeps
 *     the same base read-write in the workspace that maintains it, which
 *     declares it as PRIMARY from the start. Review round 3 found the one
 *     conversational way out: PROMOTING a locked secondary to primary from
 *     inside the workspace that declared it as secondary — through
 *     `confirm_workspace_binding({ vault })` or `lock_vault({ persist })`,
 *     which rewrites the binding with the locked vault as primary. Both
 *     now refuse while the vault is a locked secondary of the live binding
 *     (`isPromotionOfLockedSecondary`). Clearing the binding first and
 *     re-binding is still possible — two explicit, announced acts, which is
 *     what hygiene against inadvertence asks for, not access control.
 *   - neither list (the default for an `also` vault) — SOFT read-only:
 *     refused unless the caller passes an explicit confirmation, which the
 *     tool's own description instructs it to obtain from the user in
 *     conversation FIRST. The decision names MCP elicitation
 *     (`elicitation/create`) as the preferred way to obtain that consent
 *     deterministically, with the plain conversational round-trip as the
 *     SYSTEMATIC fallback — measured (about thirty open tickets across MCP
 *     hosts) to be needed far more often than the exception. Wiring the
 *     protocol-level elicitation call itself is item 15 of the roadmap
 *     (portee-ergonomie-refus-roadmap), deliberately deferred: the decision
 *     asks for its reliability to be MEASURED on this project's own host
 *     before anything depends on it, not assumed. The conversational path
 *     implemented here is not a placeholder for that — the decision requires
 *     it to keep working even where elicitation is announced and silently
 *     never honoured, so it has to exist regardless of what item 15 finds.
 */

import fs from 'node:fs';
import path from 'node:path';
import { boundVaults } from './workspace-bindings.mjs';
import { normalizePathForCompare } from './vault-path-identity.mjs';
import { realPathWithMissingTail } from './real-path.mjs';
import { alsoLockedEntries } from './vault-slug.mjs';
import { identifierForCall } from './sanitize.mjs';
import { isFamilyVault, familyActiveHere, familyVaultName } from './family-access.mjs';

/**
 * The `confirmSecondaryWrite` schema property, shared BY IDENTITY across
 * every write tool's `inputSchema` (src/index.mjs, plus the five tool
 * definitions that live in their own files — build-wiki-graph.mjs,
 * build-search-index.mjs, source-ledger.mjs, write-bundle.mjs,
 * refresh-okf-projections.mjs) rather than repeated as a literal ~13 times,
 * so its wording — and the field name itself — cannot drift the way
 * `open`/`gitInit`/etc. once did between plan_vault and provision_vault
 * before those were unified onto one seal. `assertVaultWritable` below
 * ignores it entirely unless the resolved target is actually a soft-tier
 * secondary of the CURRENT workspace's binding — safe to pass on every call,
 * not just the ones that need it.
 */
export const CONFIRM_SECONDARY_WRITE_PROP = {
  type: 'boolean',
  description:
    'Set to true ONLY after telling the user which vault you want to write to and getting their explicit '
    + 'go-ahead in THIS conversation. Ignored unless the resolved target is a soft-tier SECONDARY vault (in '
    + '`also`, not in `alsoWritable` or `alsoLocked`) of the current workspace binding, or the PRIMARY the user '
    + 'set to "soft" (set_primary_vault_mode) — a primary nobody narrowed needs nothing, and a LOCKED vault '
    + 'ignores it. Never set it speculatively.',
};

/**
 * Is `vaultName` reachable from THIS session, given the live `registry`?
 *
 * @param {string} vaultName
 * @param {{ vaultReach?: string|null, openVaults?: string[], workspaceBinding?: { vault?: string, also?: string[] }|null }} registry
 * @returns {boolean}
 */
export function isVaultReachable(vaultName, registry) {
  if (isPausedSecondary(vaultName, registry)) return false;
  // THE FAMILY VAULT HAS ITS OWN ROUTE, checked before every other one
  // (helpers/family-access.mjs): an inactive `vaultReach`, `openVaults` and a
  // binding naming it are all routes around the two steps the user chose.
  // A second name of the family vault (same folder or address) is CLASSIFIED
  // family, so it is closed with it; it is never OPENED by the activation,
  // which is given to the exact family name alone (review, round 2: a match on a
  // folder or an address is evidence, not proof, and must not grant).
  if (isFamilyVault(vaultName, registry)) return vaultName === familyVaultName(registry) && familyActiveHere(registry);
  if (!registry || registry.vaultReach !== 'declared') return true;
  const openVaults = Array.isArray(registry.openVaults) ? registry.openVaults : [];
  if (openVaults.includes(vaultName)) return true;
  if (!registry.workspaceBinding) return false;
  // `boundVaults()` (helpers/workspace-bindings.mjs) is the one place that
  // already answers "every vault this workspace is bound to" — reusing it
  // rather than re-deriving `[binding.vault, ...binding.also]` here means a
  // future change to binding shape or semantics can't make the two disagree.
  return boundVaults(registry.workspaceBinding).includes(vaultName);
}

/**
 * Is `vaultName` a secondary this workspace has PAUSED
 * (`set_secondary_vault_mode({ vault, paused: true })`)?
 *
 * A pause shuts the vault out of THIS workspace, reads and writes alike, by
 * every route — `openVaults` and an inactive `vaultReach` included: the user
 * paused that vault here, and a second route to it is not their answer. The
 * primary cannot be paused. Read live, like the binding itself.
 *
 * @param {string} vaultName
 * @param {{ workspaceBinding?: { vault?: string, also?: string[], alsoPaused?: string[] }|null }} registry
 * @returns {boolean}
 */
export function isPausedSecondary(vaultName, registry) {
  const binding = registry && registry.workspaceBinding;
  if (!binding || binding.vault === vaultName) return false;
  return Array.isArray(binding.alsoPaused) && binding.alsoPaused.includes(vaultName)
    && Array.isArray(binding.also) && binding.also.includes(vaultName);
}

/**
 * Would making `vaultName` the PRIMARY lift a pause the binding record holds
 * on it? A primary is never paused, so promoting a paused secondary would
 * resume it without anyone pressing ▶ (Codex, review of v0.107.0). Asked of
 * the record the writer re-read inside the config lock (a normalised binding
 * or `rawSecondaryTiers`' reading), like the strict-tier guard.
 *
 * @param {string} vaultName
 * @param {{ vault?: string, also?: string[], alsoPaused?: string[] }|null|undefined} binding
 * @returns {boolean}
 */
export function isPromotionOfPausedSecondaryOnDisk(vaultName, binding) {
  if (!binding || binding.vault === vaultName) return false;
  return Array.isArray(binding.also) && binding.also.includes(vaultName)
    && Array.isArray(binding.alsoPaused) && binding.alsoPaused.includes(vaultName);
}

/** The refusal of that promotion, coded like the strict-tier one. */
export function pausedSecondaryPromotionError(toolName, vaultName) {
  return lockedSecondaryPromotionError(
    `${toolName}: "${vaultName}" is a PAUSED secondary of this workspace. Making it the primary would `
    + 'resume it without anyone asking — resume it first, in its own act '
    + `(set_secondary_vault_mode({ vault: ${identifierForCall(vaultName)}, paused: false })), or choose another primary.`,
  );
}

/**
 * The refusal of a vault this workspace cannot reach, worded for its cause:
 * a pause is undone by resuming it, an undeclared vault by binding it.
 *
 * @param {string} vaultName
 * @param {object} registry
 * @param {string} declaredRemedy the sentence for the undeclared case
 * @returns {string}
 */
export function unreachableReason(vaultName, registry, declaredRemedy) {
  if (isPausedSecondary(vaultName, registry)) {
    return `"${vaultName}" is PAUSED for this workspace (a secondary of its binding, kept with its write tier). `
      + `Resume it first, on the user's say-so: set_secondary_vault_mode({ vault: ${identifierForCall(vaultName)}, paused: false }).`;
  }
  return declaredRemedy;
}

/**
 * The registered LOCAL vault whose folder contains `fsPath`, or null.
 *
 * A vault is reached over REST by NAME everywhere in this router except one
 * door: a tool that writes to a caller-named directory on the local disk
 * (`download_page_assets`' `outputDir`). When that directory is inside a
 * vault's folder, it is a write to that vault, and the two guards of this
 * module apply to it by the vault's name. Compared through the same
 * normalisation the registry uses to tell two spellings of one vault apart
 * (Windows case folded, trailing separators stripped), on the RESOLVED path,
 * so `..` segments cannot step out of a folder they appear to be under.
 *
 * @param {unknown} fsPath
 * @param {{ vaults?: Array<{ name: string, path?: string }> }} registry
 * @returns {object|null} the vault entry, or null when no registered vault contains the path
 */
export function vaultContainingPath(fsPath, registry) {
  return vaultsContainingPath(fsPath, registry)[0] ?? null;
}

/**
 * EVERY registered vault whose folder contains `fsPath`, deepest first.
 *
 * One answer is not enough when vault folders nest: with primary A at
 * `/vaults/A` and an `alsoLocked` secondary B at `/vaults/A/B`, a path inside
 * B is inside A too, and the first version returned whichever came first in
 * the registry — A, writable — so the lock on B was never consulted. A write
 * guard must ask every vault it lands in (Codex, round 1 on
 * pptx_extract_assets). Deepest first, so a caller that needs ONE owner (the
 * vault the file belongs to) takes the innermost.
 *
 * @param {unknown} fsPath
 * @param {{ vaults?: Array<{ name: string, path?: string }> }} registry
 * @returns {object[]} the vault entries, possibly empty
 */
export function vaultsContainingPath(fsPath, registry, { childIsReal = false } = {}) {
  if (typeof fsPath !== 'string' || fsPath.trim() === '') return [];
  // `childIsReal`: the caller has PINNED this path and proven it real (see
  // helpers/pinned-output-dir.mjs). Resolving it again, unpinned, could be
  // answered through a swap and judge a different directory (Codex, round P1).
  const child = normalizePathForCompare(childIsReal ? path.resolve(fsPath) : realOrResolved(fsPath));
  const vaults = registry && Array.isArray(registry.vaults) ? registry.vaults : [];
  const found = [];
  for (const v of vaults) {
    if (!v || typeof v.path !== 'string' || v.path === '') continue;
    const root = normalizePathForCompare(realOrResolved(v.path));
    if (child === root || child.startsWith(`${root}\\`) || child.startsWith(`${root}/`)) {
      found.push({ vault: v, depth: root.length });
    }
  }
  return found.sort((a, b) => b.depth - a.depth).map((f) => f.vault);
}

/**
 * The path as the FILESYSTEM knows it, when it exists; `path.resolve` alone
 * when it does not (an `outputDir` the tool is about to create). A purely
 * lexical containment test was escaped by a junction into the vault, by the
 * `\\?\` long-path prefix, and by an 8.3 short name — all spellings of a
 * directory inside the vault that do not start with the vault's own spelling.
 * `realpathSync.native` resolves the three when the path is real; the prefix
 * is stripped either way. What this still does not see is named in the
 * header (a `remoteVaults` entry for a local vault has no `path` at all).
 * (Fable 5.1 round, verifying the gate's assumptions about existing code.)
 */
function realOrResolved(p) {
  // THE NEAREST EXISTING ANCESTOR, not "the path or nothing". This used to
  // fall back to the purely LEXICAL `path.resolve` the moment `realpathSync`
  // threw — which is exactly what an `outputDir` about to be CREATED does. A
  // junction `alias` into a protected vault plus a not-yet-existing
  // `alias/new-assets` therefore resolved to a string still containing
  // `alias`, matched no vault root, and the containment check answered "this
  // belongs to no vault": the first `download_page_assets` call wrote inside a
  // vault declared read-only strict, and only the SECOND was refused, once the
  // directory existed. (Codex, whole-lot review, 2026-09-06.) The shared
  // helper walks up to what does exist, folds the junction there, and
  // re-appends the tail — and the dotenv lock key, which had a one-level
  // version of the same idea, now asks the same function.
  return realPathWithMissingTail(p);
}

/**
 * The write tier `vaultName` falls under, for the CURRENT workspace's
 * binding — or `null` when the also-tier gate does not apply at all: no
 * binding, the vault is the binding's own PRIMARY, or the vault is not
 * something this binding declared as a secondary in the first place (reached
 * some other way — e.g. `openVaults` outside any binding, or, when
 * `vaultReach` is inactive, simply named directly).
 *
 * @param {string} vaultName
 * @param {{ alsoWritable?: string[], alsoLocked?: string[], workspaceBinding?: { vault?: string, also?: string[], alsoLocked?: string[], alsoWritable?: string[] }|null }} registry
 * @returns {'writable'|'locked'|'soft'|null}
 */
export function alsoWriteTierFor(vaultName, registry) {
  const binding = registry && registry.workspaceBinding;
  if (!binding) return null;
  if (binding.vault === vaultName) return null;
  const also = Array.isArray(binding.also) ? binding.also : [];
  if (!also.includes(vaultName)) return null;
  // TWO PLACES CAN DECLARE A TIER, and the hard tier wins wherever it is
  // declared. The BINDING's own lists (`alsoLocked`/`alsoWritable` on the
  // binding record — what `set_secondary_vault_mode` writes, per workspace,
  // so the same vault can be strict in one project and read-write in
  // another) and the GLOBAL config lists the decision first described
  // (hand-edited, one answer for every workspace). Locked anywhere → locked;
  // otherwise writable anywhere → writable; otherwise soft, the default.
  const has = (list) => Array.isArray(list) && list.includes(vaultName);
  if (has(binding.alsoLocked) || has(registry.alsoLocked)) return 'locked';
  if (has(binding.alsoWritable) || has(registry.alsoWritable)) return 'writable';
  return 'soft';
}

/**
 * The write tier of the binding's PRIMARY, when the user narrowed it
 * (`set_primary_vault_mode`): `'locked'` or `'soft'` — or `null` for a primary
 * nobody qualified, which is read-write, the decision's default, and for any
 * vault that is not the binding's primary. The stored tier names its vault, so
 * one left over from an earlier primary does not apply to this one.
 *
 * @param {string} vaultName
 * @param {{ workspaceBinding?: { vault?: string, primaryTier?: { vault?: string, mode?: string } }|null }} registry
 * @returns {'locked'|'soft'|null}
 */
export function primaryWriteTierFor(vaultName, registry) {
  const binding = registry && registry.workspaceBinding;
  if (!binding || binding.vault !== vaultName) return null;
  const tier = binding.primaryTier;
  if (!tier || tier.vault !== vaultName) return null;

  return tier.mode === 'locked' || tier.mode === 'soft' ? tier.mode : null;
}

/**
 * The write tier a write to `vaultName` meets from this workspace, whichever
 * role the vault has: a secondary's (`alsoWriteTierFor`) or the primary's
 * (`primaryWriteTierFor`). `null` and `'writable'` mean no friction. THE GATES
 * ask this; the promotion guards below keep asking `alsoWriteTierFor`, because
 * a narrowed primary is not a locked SECONDARY and re-binding onto it lifts
 * nothing.
 *
 * @param {string} vaultName
 * @param {object} registry
 * @returns {'writable'|'locked'|'soft'|null}
 */
export function writeTierFor(vaultName, registry) {
  return alsoWriteTierFor(vaultName, registry) ?? primaryWriteTierFor(vaultName, registry);
}

/**
 * Would binding this workspace to `vaultName` as its PRIMARY promote a vault
 * that the LIVE binding currently declares as an `alsoLocked` SECONDARY?
 *
 * The one conversational way past the hard tier that review round 3 found:
 * `alsoWriteTierFor` returns null for a primary, so any tool that rewrites
 * the binding with the locked vault on top — `confirm_workspace_binding`,
 * `lock_vault` with `persist` (which records the locked vault as primary,
 * see tools/lock.mjs `recordLockInBinding`) — lifted "no exceptions" in one
 * call. Both call this before touching the binding. A workspace with no
 * binding, or one where the vault is not a secondary, is never affected: it
 * is not promoting anything.
 *
 * @param {string} vaultName
 * @param {object} registry the live registry
 * @returns {boolean}
 */
export function isPromotionOfLockedSecondary(vaultName, registry) {
  return alsoWriteTierFor(vaultName, registry) === 'locked';
}

/**
 * The SAME question, asked of the config file as it is INSIDE the config
 * lock — the binding record the writer has just re-read, and the file's own
 * global `alsoLocked` list — rather than of the live registry.
 *
 * Both writers that can promote a secondary (`confirm_workspace_binding`,
 * `lock_vault` with `persist`) asked `isPromotionOfLockedSecondary` of the
 * live registry BEFORE taking the lock, then re-read the file inside it and
 * rewrote the binding from that fresh copy — so a tier another process had
 * recorded in between (a sibling session running `set_secondary_vault_mode`;
 * under `--no-watch` the live copy never learns) was read fresh, filtered
 * away as "no longer a secondary", and the vault came out primary. The
 * preflight is kept for the message it gives early; this is the check that
 * decides. Found by the Codex round on fd9e1cd — the same
 * decide-outside-apply-inside shape the merge review had called a BLOCKER,
 * one field over from where round 3 added the preflight.
 *
 * @param {string} vaultName
 * @param {object|null} binding the workspace's binding as `readBinding(cfg, cwd)` returns it inside the lock
 * @param {object} cfg the config as handed to the `updateConfigBindings` transform
 * @returns {boolean}
 */
export function isPromotionOfLockedSecondaryOnDisk(vaultName, binding, cfg) {
  return isPromotionOfLockedSecondary(vaultName, {
    workspaceBinding: binding,
    alsoLocked: alsoLockedEntries(cfg),
    alsoWritable: [],
  });
}

/**
 * WHERE the strict tier that blocks a promotion comes from — and therefore
 * which remedy is true.
 *
 * Every refusal of this promotion used to end with "change its tier first with
 * set_secondary_vault_mode". That tool records a tier on the BINDING, and a
 * binding-local tier does not beat a GLOBAL `alsoLocked`: `alsoWriteTierFor`
 * checks strict in either list before it checks writable in either. So the
 * advice was false whenever the strict tier was the config's, and following it
 * left the operator refused a second time by the same guard, for the same
 * reason, with the same advice.
 *
 * One predicate, so every refusal can name the right remedy instead of each
 * guessing. (Codex, review round 13 — a precedence correction that had reached
 * the demotion renderer and not the refusals.)
 *
 * @param {string} vaultName
 * @param {object|null} binding the workspace's binding, as read inside the lock
 * @param {object} cfg the parsed config
 * @returns {'local'|'global'|'both'|null} null when nothing blocks
 */
export function lockedSecondaryTierSource(vaultName, binding, cfg) {
  if (!isPromotionOfLockedSecondaryOnDisk(vaultName, binding, cfg)) return null;
  const local = Array.isArray(binding?.alsoLocked) && binding.alsoLocked.includes(vaultName);
  const global = alsoLockedEntries(cfg).includes(vaultName);
  if (local && global) return 'both';
  return local ? 'local' : 'global';
}

/**
 * The remedy that is TRUE for that source, in one place so four refusals
 * cannot give four answers.
 *
 * @param {'local'|'global'|'both'|null} source
 * @returns {string}
 */
export function lockedSecondaryPromotionRemedy(source) {
  if (source === 'local') {
    return 'That strict tier is recorded on THIS WORKSPACE\'S BINDING, so set_secondary_vault_mode can change '
      + 'it — do that first, in its own act, or choose another primary.';
  }
  if (source === 'global') {
    return 'That strict tier comes from the config\'s GLOBAL `alsoLocked`, which set_secondary_vault_mode does '
      + 'NOT touch: a binding-local tier never beats a global one, so changing it here would leave this refusal '
      + 'exactly where it is. Remove the vault from the global `alsoLocked` in config.json, or choose another '
      + 'primary.';
  }
  if (source === 'both') {
    return 'That strict tier is recorded BOTH on this workspace\'s binding and in the config\'s GLOBAL '
      + '`alsoLocked`. Both have to go — set_secondary_vault_mode for the first, an edit of config.json for '
      + 'the second — or choose another primary.';
  }
  return 'Choose another primary.';
}

/**
 * The error code carried by a promotion refusal, so that a caller which
 * swallows every other failure of a best-effort config write (`lock_vault`'s
 * `recordLockInBinding` returns `null` for "the config could not be written")
 * can let THIS one out: a refused promotion is not a write that failed, it is
 * a write that must not happen, and reporting it as "fix the config
 * permissions" would send the user to repair a file that is fine.
 */
export const PROMOTION_REFUSED_CODE = 'ERR_PROMOTION_OF_LOCKED_SECONDARY';

/**
 * @param {string} message the tool's own sentence, naming the vault and the way out
 * @returns {Error & { code: string }}
 */
export function lockedSecondaryPromotionError(message) {
  return Object.assign(new Error(message), { code: PROMOTION_REFUSED_CODE });
}

/**
 * Refuse a write `vault` cannot accept from THIS workspace, given whether the
 * caller already asserted it obtained the user's explicit go-ahead for a
 * soft-tier vault. Silent (no throw) for a primary vault, an `alsoWritable`
 * one, or a confirmed soft-tier one.
 *
 * @param {{ name: string }} vault a resolved vault object (registry.resolveVault's return)
 * @param {object} registry the live registry
 * @param {{ confirmed?: boolean, toolName?: string }} [opts]
 */
export function assertVaultWritable(vault, registry, { confirmed = false, toolName } = {}) {
  const tier = writeTierFor(vault.name, registry);
  if (tier === null || tier === 'writable') return;
  const tool = toolName ? `\`${toolName}\`` : 'this tool';
  if (primaryWriteTierFor(vault.name, registry) !== null) {
    // THE PRIMARY, NARROWED BY THE USER — its own sentences: the secondary's
    // would name `alsoLocked`, a role this vault does not have here.
    if (tier === 'locked') {
      throw new Error(
        `Vault "${vault.name}" is this workspace's PRIMARY vault, and the user locked it read-only `
        + '(set_primary_vault_mode, mode "locked"). Every write is refused and confirmSecondaryWrite is ignored. '
        + 'Only the user can lift it — tell them which vault and what you wanted to write; never loosen the tier yourself.',
      );
    }
    if (confirmed) return;
    throw new Error(
      `Vault "${vault.name}" is this workspace's PRIMARY vault, and the user set it to read-only unless asked `
      + `(set_primary_vault_mode, mode "soft"). Tell the user which vault and what you want to write, get their `
      + `explicit go-ahead in the conversation, then retry ${tool} with confirmSecondaryWrite: true. Do not set that `
      + 'flag without having actually asked. If they would rather stop being asked, set_primary_vault_mode with '
      + 'mode "writable" is their call, never yours to make on their behalf.',
    );
  }
  if (tier === 'locked') {
    // THE LIMIT, STATED IN THE MESSAGE ITSELF (review round 3): this tier is
    // about the SECONDARY role. The decision keeps the same base read-write
    // in the workspace that maintains it, so `alsoLocked` cannot forbid a
    // workspace from binding the vault as its PRIMARY — and re-binding
    // (`confirm_workspace_binding`, or `lock_vault` with `persist`) is an
    // explicit, announced act, not a write parameter. Saying "nothing in
    // conversation can lift this" was therefore false, and a false absolute
    // in a refusal is the kind of text the sixth v0.90.0 review hunted.
    throw new Error(
      `Vault "${vault.name}" is locked read-only as a SECONDARY vault of this workspace `
      + '(listed in `alsoLocked`). No write-call parameter can override this — '
      + 'confirmSecondaryWrite is ignored here, and re-binding or persistently locking this workspace '
      + 'onto that vault to make it the primary is refused while it is listed. For a binding-local '
      + 'tier, set_secondary_vault_mode with mode: "writable" for this vault '
      + 'removes it; clearing the binding also removes that binding-local tier. A global '
      + '`alsoLocked` entry must be removed from config.json to lift the global secondary restriction. '
      + '(A workspace that MAINTAINS that vault declares it as '
      + 'its primary from the start; this one declared it as a secondary.)',
    );
  }
  // tier === 'soft' — the one tier a caller CAN pass through, by asserting
  // (via `confirmed`) that it already obtained the user's explicit go-ahead.
  if (confirmed) return;
  // THE REFUSAL NAMES EVERY WAY OUT, not just the per-write one. The per-write
  // override answers "let me write this once"; a user who never wanted the
  // friction for this vault at all is asking a different question, and the
  // release notes promise this message answers it too — a promise the message
  // did not keep. (Codex, round on da6a371.) The standing remedies come second,
  // because the per-write one is what the caller should reach for by default.
  throw new Error(
    `Vault "${vault.name}" is a SECONDARY vault of this workspace and read-only by default `
    + '(not in `alsoWritable` or `alsoLocked`). Tell the user which vault and what you want to '
    + `write, get their explicit go-ahead in the conversation, then retry ${tool} with `
    + 'confirmSecondaryWrite: true. Do not set that flag without having actually asked. '
    + 'If the user would rather stop being asked for this vault, the standing answers are '
    + `set_secondary_vault_mode({ vault: ${identifierForCall(vault.name)}, mode: "writable" }) for this `
    + 'workspace, or adding it to the `alsoWritable` list in config.json for every workspace — '
    + 'both are their call, never yours to make on their behalf.',
  );
}
