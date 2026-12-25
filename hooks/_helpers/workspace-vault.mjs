/**
 * Shared helpers used by multiple hooks (`hot-cache-load`,
 * `wiki-query-first-nudge`, future). Extracted to a single module to
 * avoid 3+ copies of the same code:
 *   - dotenv autoload (workspace `.env` → process.env, file values fill
 *     only UNSET keys, never throws)
 *   - router config loader (respects OBSIDIAN_ROUTER_CONFIG env)
 *   - slug → vault path resolver (matches the router's own logic)
 *   - vault context detector (cwd-is-vault OR workspace-bound)
 *
 * Zero *installed* deps (so hooks work even pre-`npm install` in fresh
 * checkouts): the one src/ import below, `wiki-meta-scaffolds.mjs`, is a
 * constants module that itself imports nothing — not even a node builtin —
 * so it loads on a tree with no `node_modules`. Pure functions where
 * possible — I/O isolated to the `loadWorkspaceDotenv` / `readRouterConfig`
 * boundaries.
 *
 * Used by:
 *   - hooks/wiki-query-first-nudge.mjs (v0.11.5+)
 *   - hooks/hot-cache-load.mjs (v0.11.6+)
 *
 * Naming: `workspace-vault.mjs` because the central abstraction here is
 * "which Obsidian vault is associated with the current workspace?".
 */

import fs from 'node:fs';
import path from 'node:path';

import { resolveScaffold } from '../../src/helpers/wiki-meta-scaffolds.mjs';
import { applyWorkspaceDotenv } from '../../src/helpers/workspace-dotenv.mjs';
import { readBinding, authoritativeDefaultVault } from '../../src/helpers/workspace-bindings.mjs';
import {
  defaultNameFromPath,
  resolveVaultBySlug,
  registeredVaultPaths,
  disabledVaultEntries,
  vaultSlug,
  remoteVaultLocalPath,
} from '../../src/helpers/vault-slug.mjs';
import { normalizePathForCompare } from '../../src/helpers/vault-path-identity.mjs';
import { routerConfigPath as configPathOf } from '../../src/helpers/workspace-hooks.mjs';
// The hooks' half of the family vault's own route, re-exported so every hook
// keeps importing from this one entry point.
import { familyVaultBlocked, familyNameBlocked, familyJournalOff } from '../../src/helpers/family-access.mjs';
export { familyVaultBlocked, familyNameBlocked, familyJournalOff };

// ---------------------------------------------------------------------------
// Dotenv autoload
// ---------------------------------------------------------------------------

/**
 * Load `<cwd>/.env` into process.env with standard dotenv semantics —
 * file values fill only UNSET keys (process.env always wins) — under the
 * workspace policy of src/helpers/workspace-dotenv.mjs: exactly the keys the
 * router's own writers put in a workspace file (OBSIDIAN_ROUTER_DEFAULT_VAULT,
 * OBSIDIAN_ROUTER_LOCKED, OBSIDIAN_ROUTER_AUTO_ENRICH,
 * OBSIDIAN_ROUTER_REFUSED_VAULT, VAULT_PATH, MD_ALLOWED_PATHS, MD_SHARE_DIR)
 * plus the enumerated OBSIDIAN_ROUTER_NO_*
 * opt-outs. Anything else — a repository's GIT_CONFIG_GLOBAL, a NODE_OPTIONS,
 * a tool override, a host setting such as OBSIDIAN_ROUTER_CONFIG — is
 * ignored, and ignored SILENTLY here (see the function body; the router
 * binary is the one that names it). Never throws — silent no-op if the file
 * doesn't exist or can't be read.
 *
 * Hooks call this once at startup before reading any
 * `process.env.OBSIDIAN_ROUTER_*` so workspace-scoped variables (notably
 * `OBSIDIAN_ROUTER_DEFAULT_VAULT` from `setup-vault.mjs --link-workspace`)
 * are honored even though hooks run as separate subprocesses that don't
 * inherit dotenv loading from the router binary.
 */
export function loadWorkspaceDotenv(cwd) {
  // Silent on purpose: a hook's stderr is the message Claude reads when the
  // hook blocks (exit 2), and a line about ignored .env keys in front of the
  // real reason would be read as an instruction. The router binary warns.
  return applyWorkspaceDotenv({ cwd, warn: () => {} });
}

// ---------------------------------------------------------------------------
// Router config
// ---------------------------------------------------------------------------

/**
 * Resolve the active router config path (respects OBSIDIAN_ROUTER_CONFIG
 * env var, falls back to `~/.claude/obsidian-mcp-router/config.json`).
 */
export function routerConfigPath() {
  return configPathOf(process.env);
}

/**
 * Read + parse the router config. Returns the parsed object, or null when it
 * is absent, unreadable, not JSON or not a JSON object. Never throws.
 */
// What the LAST read of the config saw: 'ok', 'absent' or 'invalid'. A hook
// reads the config once and acts on that read; asking whether it was
// unreadable must answer about the same read, not a second one that could
// see another file (review, round 2).
let lastConfigObservation = null;

function observeRouterConfig() {
  let text;
  try {
    text = fs.readFileSync(routerConfigPath(), 'utf8');
  } catch (err) {
    return { state: err && err.code === 'ENOENT' ? 'absent' : 'invalid', cfg: null };
  }
  try {
    const cfg = JSON.parse(text);
    if (cfg && typeof cfg === 'object' && !Array.isArray(cfg)) return { state: 'ok', cfg };
  } catch {
    // fall through
  }
  return { state: 'invalid', cfg: null };
}

export function readRouterConfig() {
  lastConfigObservation = observeRouterConfig();
  return lastConfigObservation.cfg;
}

/**
 * Is there a router config that cannot be read — present but unparsable, or
 * unreadable for any reason other than its absence? `readRouterConfig()`
 * answers null for both cases. An ABSENT config declares no family vault; an
 * UNREADABLE one may declare one we cannot see, so a hook must not treat the
 * cwd as an ordinary vault then (review, 2026-12-20: fail closed).
 *
 * @returns {boolean}
 */
export function routerConfigUnreadable() {
  const seen = lastConfigObservation || observeRouterConfig();
  return seen.state === 'invalid';
}

// ---------------------------------------------------------------------------
// Slug ↔ path resolution
// ---------------------------------------------------------------------------

/**
 * Slug derivation and slug → path resolution both moved to
 * `src/helpers/vault-slug.mjs` in v0.90.0 — the TODO that stood here asking
 * for exactly that is now done.
 *
 * The TODO said "4 copies"; there were six, and the two other TODOs saying so
 * each said three. That drift is the argument: the shared module is now the
 * only place either function exists, so there is no count left to keep
 * accurate. It also type-checks the `vaultNames` value, which is what the
 * inline `(vaultNames[vp] || …).toLowerCase()` below used to get wrong — a
 * non-string in the config threw a TypeError out of a hook that promises to
 * exit 0 whatever it finds.
 *
 * Re-exported rather than merely imported: `detectVaultContext` below is not
 * the only caller — the hooks and their tests import both names FROM here,
 * and this module stays their single entry point.
 *
 * The dependency floor is unchanged: `vault-slug.mjs` imports `node:path` and
 * `vault-path-identity.mjs`, which imports `node:path` and nothing else. Hooks
 * still load on a checkout with no `node_modules`.
 */
export { defaultNameFromPath, resolveVaultBySlug };

/**
 * The vault names this machine has registered, as far as a HOOK can know.
 *
 * Built from the two sources that live in the config file — `portRegistry`
 * (local vaults) and `remoteVaults` — minus whatever `disabledVaults` hides,
 * which it may name either by vault name or by registry path (the registry
 * accepts both, and so does this).
 *
 * DELIBERATELY SHORT OF THE REGISTRY, and the caller must treat it that way.
 * `src/registry.mjs` has a third source, `VAULT_*` environment entries, which
 * belongs to the served/multi-tenant deployment and is parsed by code that
 * pulls in the router's dependencies — which a hook may not do (hooks run on
 * checkouts that have never seen `npm install`). So this answers "does this
 * machine have vaults, and is this name one of them?" and must never be used
 * to publish a count: a census that is quietly short still reads as
 * authoritative. `list_vaults` is the authority.
 *
 * THE WHITELIST IS HONOURED, though, and that direction matters more than the
 * shortfall. `OBSIDIAN_ROUTER_ALLOWED_VAULTS` NARROWS what the server serves,
 * so a set that ignored it would call a binding active that the server refuses
 * — and `detectVaultContext` would then let journaling, autocommit and recall
 * write into a vault the session's own isolation boundary excludes, while the
 * server answered from another. Being short of the registry errs toward a hook
 * doing nothing; being WIDER than it errs toward a hook writing where it must
 * not, and only one of those is acceptable. Found in the final review,
 * 2026-09-03. It is a comma-separated list of slugs, so reading it here costs
 * no dependency.
 *
 * NAMES ARE COMPARED EXACTLY, THE WAY THE SERVER COMPARES THEM. Every name
 * comparison here used to be lowercased, and the server's are not: it resolves
 * a vault with `x.name === target` (`resolveVault`), filters the whitelist with
 * `allowed.has(v.name)` and hides a disabled one with `disabled.has(name)`. So
 * a config holding `HOMELAB` beside a proposal naming `homelab` had the hook
 * call the name registered while the server refused it — the briefing offered a
 * confirmation `confirm_workspace_binding` throws on, and `bindingIsActive`
 * told journaling, autocommit and recall to write into a vault the server does
 * not serve. That last direction is the one this function's own docblock
 * forbids: short of the registry is acceptable, WIDER than it is not. One rule
 * for both surfaces, and the server's is the rule. (Codex round on `b59eb00`,
 * recorded then, fixed in Phase 6.)
 *
 * @param {object|null} cfg the parsed router config
 * @returns {Set<string>} vault names, spelled as the server spells them
 */
export function registeredVaultNames(cfg) {
  const out = new Set();
  if (!cfg || typeof cfg !== 'object') return out;

  // The whitelist, when the instance runs gated. Same parse as
  // `src/registry.mjs`: comma-separated slugs, blanks dropped, compared
  // exactly — that file builds the set from the raw pieces and asks
  // `allowed.has(v.name)`. `null` means no whitelist is in effect, which is
  // the ordinary desktop case.
  const allowedRaw = process.env.OBSIDIAN_ROUTER_ALLOWED_VAULTS || '';
  const allowed = allowedRaw.trim()
    ? new Set(allowedRaw.split(',').map((s) => s.trim()).filter(Boolean))
    : null;
  const permitted = (name) => !allowed || allowed.has(name);

  // EVERY TYPE CHECK HERE USED TO BE WRITTEN OUT BY HAND, and each one was a
  // bug found separately: `vaultNames[vp]` called `.toLowerCase()` on a number
  // and threw out of a hook that promises to exit 0; `Object.keys` on a
  // `portRegistry` that was a string or an array manufactured a vault called
  // "0"; the `disabledVaults` container was guarded here but not in five other
  // readers. The `vaultNames` sweep turned all three into one boundary, so
  // this function now asks the helper instead of re-deriving the answer —
  // which is also what keeps it out of that sweep's scan guard.
  const disabled = new Set(disabledVaultEntries(cfg));
  for (const vp of registeredVaultPaths(cfg)) {
    const name = vaultSlug(cfg, vp);
    if (!name || disabled.has(name) || disabled.has(String(vp))) continue;
    if (!permitted(name)) continue;
    out.add(name);
  }
  for (const r of Array.isArray(cfg.remoteVaults) ? cfg.remoteVaults : []) {
    // THE SAME THREE REASONS THE REGISTRY SKIPS A REMOTE ENTRY. `loadRegistry`
    // drops an entry that is missing any of `name`, `baseUrl` or `apiKey` (it
    // calls it malformed and says so on stderr) and one whose `enabled` is
    // false, BEFORE `disabledVaults` is even consulted. Reading only `name`
    // here put two vaults in this set that the server does not serve — an
    // entry whose key was never filled in, and one switched off — which is
    // this function being WIDER than the registry, the one direction its own
    // docblock forbids: `bindingIsActive` would then hand journaling,
    // autocommit and recall a vault every tool call refuses. Found by the
    // Codex round on the Phase 6 commit, probing exactly this membership.
    if (!r || typeof r !== 'object') continue;
    if (r.enabled === false) continue;
    // EXACTLY THE REGISTRY'S TEST, which is TRUTHINESS — `if (!r.name ||
    // !r.baseUrl || !r.apiKey) continue`. The first repair required all three
    // to be strings, which is stricter than the registry: a config whose
    // `apiKey` is a number registers on the server and was dropped here, so a
    // workspace BOUND to that vault found its binding "inactive" and
    // `detectVaultContext` fell through to another answer entirely — narrowing
    // that substitutes one vault for another is not the safe direction, it is
    // the same defect wearing the other hat. (Codex, round on da6a371.) The
    // NAME is still required to be a string, because it is what this set holds
    // and what every comparison against it is.
    if (!r.name || !r.baseUrl || !r.apiKey) continue;
    const name = typeof r.name === 'string' ? r.name : '';
    if (!name.trim()) continue;
    // The server registers `r.name` VERBATIM and matches `disabledVaults`
    // against it verbatim too, so the name kept here is the raw one.
    if (disabled.has(name)) continue;
    if (!permitted(name)) continue;
    out.add(name);
  }
  return out;
}

/**
 * Is `name` a vault this machine currently serves — registered, and not hidden
 * by `disabledVaults`?
 *
 * The hooks' equivalent of the registry's `isActive`, and it exists so a
 * BINDING can be checked the same way the cascade checks one. The cascade
 * lets a binding whose vault was disabled or removed fall through rather than
 * bricking the session; two hook resolvers took `binding.vault`
 * unconditionally, so the server acted on one vault while journaling,
 * autocommit and recall acted on another. Found by the Codex review of the
 * merge, 2026-09-03.
 *
 * Inherits `registeredVaultNames`'s limits, deliberately: a hook cannot see
 * `VAULT_*` entries, so a binding to one of those reads as inactive here. That
 * errs toward the hooks doing nothing rather than toward them writing into a
 * vault they guessed at. The allowed-vaults whitelist IS honoured — see
 * `registeredVaultNames`, which narrows by it — because that limit ran the
 * other way and made this helper wider than the server.
 *
 * @param {object|null} cfg
 * @param {string} name
 * @returns {boolean}
 */
export function bindingIsActive(cfg, name) {
  if (typeof name !== 'string' || !name) return false;
  // NOT TRIMMED, because the registry does not trim either: `resolveVault`
  // compares `x.name === target` against the raw value. Trimming here made a
  // `.env` line reading `OBSIDIAN_ROUTER_LOCKED=" notes "` read as registered
  // in the briefing and unknown in `list_vaults`, and the confirmation the
  // briefing then offered — with the spaces in it — was refused by the tool.
  // (Codex, round on the Phase 6 commit.)
  return registeredVaultNames(cfg).has(name);
}

/**
 * Is `dirPath` a REGISTERED vault that `OBSIDIAN_ROUTER_ALLOWED_VAULTS`
 * excludes? False for a directory the config does not register at all: the
 * whitelist names vaults the server may serve, and says nothing about a folder
 * the server has never heard of.
 *
 * @param {object} cfg
 * @param {string} dirPath
 * @returns {boolean}
 */
function excludedByWhitelist(cfg, dirPath) {
  const target = normalizePathForCompare(path.resolve(dirPath));
  const match = registeredVaultPaths(cfg)
    .find((vp) => normalizePathForCompare(path.resolve(vp)) === target);
  if (!match) return false;
  return !registeredVaultNames(cfg).has(vaultSlug(cfg, match));
}

// ---------------------------------------------------------------------------
// Dual-mode vault context detection (cwd-is-vault OR workspace-bound)
// ---------------------------------------------------------------------------

/**
 * Detect the vault context for a given cwd. Returns one of:
 *   - { mode: 'cwd-is-vault', vaultPath: <cwd> }
 *     when `cwd/wiki-meta/catalog.md` exists (the workspace IS the vault)
 *   - { mode: 'workspace-bound', vaultPath, slug }
 *     when cwd has no catalog BUT `OBSIDIAN_ROUTER_DEFAULT_VAULT`
 *     resolves to a configured vault whose catalog exists — including a
 *     REMOTE vault whose config declares `localPath` (then `remote: true`,
 *     and `vaultPath` is that directory)
 *   - null
 *     when neither condition holds
 *
 * Caller is expected to have loaded the workspace `.env` first (via
 * `loadWorkspaceDotenv(cwd)`) so the env var lookup honors workspace
 * config.
 *
 * Why both modes share return shape: callers can switch on
 * `mode` for nudge-text differences while reading `vaultPath` uniformly
 * for filesystem reads (e.g. `<vaultPath>/wiki-meta/hot.md`).
 *
 * v0.12.0: switched the scaffold-detection probe from `wiki/index.md`
 * to `wiki-meta/index.md`. The 4 canonical scaffolds (hot, index, log,
 * overview) now live in `wiki-meta/` separate from user content under
 * `wiki/`. Clean break — no fallback to the old layout. Vaults still
 * on `wiki/<scaffold>.md` need migration via `setup-vault.mjs
 * --migrate-wiki-meta` (shipped in v0.12.1).
 *
 * v0.58.0: the probe is `wiki-meta/catalog.md`, with `wiki-meta/index.md`
 * accepted as a fallback. Unlike v0.12.0 this one is NOT a clean break:
 * the plugin updates independently of the vaults it reads, and a failed
 * probe silently disables every workspace-bound hook — the most expensive
 * possible failure mode for a rename.
 *
 * `context.legacyScaffold` reports which name the CATALOG was found under —
 * informational, for diagnostics and for callers that only care about vault
 * detection. It says nothing about the JOURNAL: the two slots can disagree on
 * a half-migrated vault, so a caller that names the journal must resolve that
 * slot itself (`resolveScaffold(vaultPath, 'journal', …)`) rather than infer
 * it from this field.
 */
/**
 * The write tier the user gave this workspace's PRIMARY (`set_primary_vault_mode`)
 * as a hook must read it: `'locked'` or `'soft'`, or `null` for a primary nobody
 * narrowed. A hook writes on its own, with no one to ask, so BOTH narrowed tiers
 * stop it (the router's own `automaticWriteAllowed` does the same for a soft
 * tier without a confirmation). Read from the config as it is NOW, so a tier set
 * in the middle of a session stops the next write.
 *
 * @param {object|null} cfg the parsed router config
 * @param {string} cwd
 * @returns {'locked'|'soft'|null}
 */
export function hookWriteTier(cfg, cwd) {
  const binding = cfg ? readBinding(cfg, cwd) : null;
  const tier = binding && binding.primaryTier;
  if (!tier || tier.vault !== binding.vault) return null;

  return tier.mode === 'locked' || tier.mode === 'soft' ? tier.mode : null;
}

export function detectVaultContext(cwd, cfg) {
  // THE CONFIRMED BINDING IS CONSULTED BEFORE ANYTHING ELSE — even before
  // asking whether the cwd is itself a vault. Round 2 of the Codex review
  // (2026-09-03): the first version returned `cwd-is-vault` first, so a
  // workspace that carries its own catalog but is explicitly bound to another
  // vault had the SERVER defaulting to the binding while every hook — hot
  // cache, decision recall, journaling, autocommit — acted on the cwd. Two
  // answers to "which vault is this session's", from one config. The binding
  // is the user's explicit act and outranks an inference from the directory
  // layout, in the hooks exactly as in the cascade's tier 0.
  // A BINDING TO A VAULT THAT IS NOT ACTIVE IS NOT A BINDING. The cascade
  // checks every tier against the active set — a binding whose vault was
  // disabled or removed falls through there rather than bricking the session
  // — and these hooks must agree with it, or the server acts on one vault
  // while journaling, autocommit and recall act on another. Found by the
  // Codex review of the merge, 2026-09-03: the two hook resolvers took
  // `binding.vault` unconditionally.
  const bindingRaw = cfg ? readBinding(cfg, cwd) : null;
  const binding = bindingRaw && bindingIsActive(cfg, bindingRaw.vault) ? bindingRaw : null;

  // Mode 1: cwd is the vault itself — unless a binding says otherwise, or
  // unless the whitelist excludes this very vault. `OBSIDIAN_ROUTER_ALLOWED_VAULTS`
  // narrows what the server serves, and a hook acting on a vault the server
  // refuses is the isolation boundary broken from the inside: journaling,
  // autocommit and recall would write into a vault the session may not touch.
  // A cwd that is a vault the config does not register at all is unaffected —
  // the whitelist has nothing to say about it, and neither does the server.
  // No config read: absent (no family vault exists) or unreadable (one may,
  // unseen) — the second answers nothing rather than guess.
  if (!cfg && routerConfigUnreadable()) return null;
  const cwdExcluded = cfg
    ? excludedByWhitelist(cfg, cwd) || familyVaultBlocked(cfg, cwd, { dirPath: cwd })
    : false;
  const local = binding || cwdExcluded ? null : resolveScaffold(cwd, 'catalog', { fs, path });
  if (local) {
    return {
      mode: 'cwd-is-vault',
      vaultPath: cwd,
      slug: null,
      legacyScaffold: local.legacy ? local.relPath : null,
    };
  }
  if (!cfg) return null;

  // Mode 2: workspace-bound.
  //
  // TWO SOURCES, IN THIS ORDER, and the order is the accepted decision
  // `liaison-workspace-vault-hors-depot` rather than a preference:
  //
  //   (a) the CONFIRMED BINDING in the user's own config, for this exact
  //       workspace path. The only source that cannot have arrived with a
  //       `git clone`.
  //   (b) `OBSIDIAN_ROUTER_DEFAULT_VAULT` **only when it may decide** —
  //       `authoritativeDefaultVault` returns null for a value the loader
  //       recorded taking from this project's own `.env`.
  //
  // Before the Codex review of 2026-09-03 this function read the variable
  // directly, whatever had set it. That made every workspace-bound hook —
  // hot-cache injection, decision recall, session journaling, autocommit —
  // redirectable by a cloned repository's `.env`, INDEPENDENTLY of the
  // resolution cascade. Fixing only the cascade would have read as closed
  // while three of the four doors stayed open.
  //   (c) AND WHATEVER IS CHOSEN GOES THROUGH THE WHITELIST. The binding was
  //       already checked by the caller through `bindingIsActive`; the HOST
  //       value was not, and `resolveVaultBySlug` resolves from the unfiltered
  //       config — so with `OBSIDIAN_ROUTER_ALLOWED_VAULTS=B` and a host
  //       default of A, every workspace-bound hook acted on A while the server
  //       refused it and answered from B. The whitelist check reached the
  //       binding tier and stopped there, which is the one-site repair this
  //       repository keeps making. (Codex, round 5.)
  const slug = binding?.vault || authoritativeDefaultVault();
  if (!slug) return null;
  if (!bindingIsActive(cfg, slug)) return null;
  if (familyNameBlocked(cfg, cwd, slug)) return null;
  let vp = resolveVaultBySlug(cfg, slug);
  //   (e) A REMOTE VAULT WHOSE FILES ALSO SIT HERE. `resolveVaultBySlug`
  //       answers null for a remote name — it has no `portRegistry` path, and
  //       must not be given a folded local one (above). But when the config
  //       declares `remoteVaults[].localPath` (Obsidian in a container whose
  //       volume is a directory of this machine; `setup-vault.mjs --attach
  //       --local-path` verifies it against the REST side before recording
  //       it), that directory IS the vault's disk, and the hooks — hot cache
  //       first — can use it like any local vault's. Exact name only, the
  //       accessor's own rule, so no substitution can come in this way.
  let remote = false;
  if (!vp) {
    vp = remoteVaultLocalPath(cfg, slug);
    if (!vp) return null;
    remote = true;
  }
  //   (d) AND THE ANSWER MUST MATCH THE QUESTION. `resolveVaultBySlug` keeps a
  //       case-insensitive fallback for people typing at a command line; a
  //       HOOK is not typing, it is carrying a name the registry already
  //       admitted, so a folded match here would be a substitution. Measured:
  //       a remote vault `NOTES` (admitted, whitelisted) resolved to the local
  //       directory of `notes` (excluded), and every workspace-bound hook
  //       wrote there under the other one's name. The resolver refuses that
  //       particular case at its source now; this line is the general form of
  //       the rule, and it costs one comparison. (Codex, whole-lot review.)
  if (!remote && vaultSlug(cfg, vp) !== slug) return null;
  // The FOLDER the name led to, not only the name: a second name for the
  // family vault's folder is still the family vault.
  if (familyVaultBlocked(cfg, cwd, { dirPath: vp })) return null;
  const bound = resolveScaffold(vp, 'catalog', { fs, path });
  if (!bound) return null;
  return {
    mode: 'workspace-bound',
    vaultPath: vp,
    slug,
    boundBy: binding ? 'binding' : 'host',
    legacyScaffold: bound.legacy ? bound.relPath : null,
    // Present only for (e): the vault is served over REST, and `vaultPath` is
    // the local directory its config declares for it.
    ...(remote ? { remote: true } : {}),
  };
}
