// Pure planning layer for the vault-creation wizard (layer 0 → layer 1 bridge).
//
// Extracted from setup-vault.mjs so it is unit-testable WITHOUT triggering that
// module's top-level CLI dispatch, and so the MCP tools (`plan_vault` /
// `provision_vault`, layer 1) can import the SAME resolution logic the CLI uses
// — the wizard lives in this data, not in any harness. Everything here is
// read-only: no fs writes, no config mutation, no port allocation.
//
// The functions resolve the wizard's "answers → plan" mapping deterministically:
//   - resolveSourceVault: which vault/skeleton the config + plugins are cloned from
//   - resolvePluginProfile: recommended | minimal | custom:… → concrete list
//   - existingSlugs / knownVaultRoots / isPathWithinRoots: collision + security
//   - buildProvisionPlan: the whole resolved plan (defaults + context + warnings
//     + ordered human-readable steps) that `--dry-run --json` emits and that
//     `provision_vault` executes.

import fs from 'node:fs';
import path from 'node:path';
import { resolvePluginsToClone } from './plugin-resolver.mjs';
import { samePath } from './path-helpers.mjs';
import { portEntryOf } from '../src/helpers/port-registry.mjs';
import { realPathWithMissingTail, isInsideRealPath } from '../src/helpers/real-path.mjs';
import { isReservedSearchSelector } from '../src/helpers/search-scope.mjs';
import { familyVaultBlocked } from '../src/helpers/family-access.mjs';
import {
  defaultNameFromPath,
  referenceVaultPath,
  registeredVaultPaths,
  vaultNamesOf,
  vaultSlug,
  vaultsRootPath,
} from '../src/helpers/vault-slug.mjs';

// Was a copy of setup-vault.mjs's copy of src/registry.mjs's — "change all
// three and keep tests green" was the convention, and there were six. Now
// imported from the one module that owns it (v0.90.0). Re-exported because
// tests/vault-plan.test.mjs and setup-vault.mjs both reach for it by this
// name, and because the slug this module computes and the slug the CLI writes
// still MUST agree — which is now true by construction rather than by
// discipline.
export { defaultNameFromPath };

/**
 * Map slug → registered vault path, so a new vault's slug can be checked for
 * collisions against both the portRegistry (by derived slug) and vaultNames
 * (by explicit custom name).
 */
export function existingSlugs(cfg) {
  const map = new Map();
  for (const vp of registeredVaultPaths(cfg)) {
    const slug = vaultSlug(cfg, vp).toLowerCase();
    if (!map.has(slug)) map.set(slug, vp);
  }
  // Custom names not in portRegistry (rare, but honor them). A collision map
  // is the one place where a name that is NOT a usable slug still has to be
  // enumerated — so this loop reads the raw entries rather than asking
  // `vaultSlug` per path. It skips what the readers would skip: a non-string
  // name reserves nothing, because no reader would ever resolve to it.
  for (const [vp, name] of Object.entries(vaultNamesOf(cfg) || {})) {
    if (typeof name !== 'string' || name === '') continue;
    const slug = name.toLowerCase();
    if (!map.has(slug)) map.set(slug, vp);
  }
  return map;
}

/**
 * Is `dir` the family vault's folder, or inside it, for a run that serves a tool
 * call from a workspace where it is not activated? The engine sets the variable
 * (vault-wizard-engine.mjs); a person at a terminal is hidden nothing.
 */
export function hiddenFromCaller(cfg, dir) {
  const cwd = process.env.OBSIDIAN_ROUTER_PLAN_FOR_WORKSPACE;
  if (!cwd || typeof dir !== 'string' || dir === '') return false;
  for (let p = realPathWithMissingTail(dir); ; p = path.dirname(p)) {
    if (familyVaultBlocked(cfg, cwd, { dirPath: p })) return true;
    if (path.dirname(p) === p) return false;
  }
}

/**
 * Would a vault at `dir` hold the hidden vault's folder? Its notes would then be
 * ordinary files of the new vault.
 */
export function enclosesHidden(cfg, dir) {
  const declared = (Array.isArray(cfg.remoteVaults) ? cfg.remoteVaults : []).map((r) => r?.localPath);
  return [...existingSlugs(cfg).values(), ...declared]
    .some((p) => hiddenFromCaller(cfg, p) && isInsideRealPath(realPathWithMissingTail(p), realPathWithMissingTail(dir)));
}

/** The refusal of a name another vault has; where that vault is hidden, without its folder. */
export function slugTakenMessage(cfg, slug, dir) {
  return hiddenFromCaller(cfg, dir) ? `Slug "${slug}" is not available.` : `Slug "${slug}" already maps to ${dir}.`;
}

/**
 * Roots under which provisioning a new vault is allowed: the parent directory
 * of every registered vault + the reference vault's parent. Used by the layer-1
 * `provision_vault` path gate — no arbitrary remote-driven mkdir/writes.
 */
export function knownVaultRoots(cfg) {
  const roots = new Set();
  for (const vp of registeredVaultPaths(cfg)) {
    try { roots.add(path.dirname(path.resolve(vp))); } catch { /* skip */ }
  }
  // The `catch` around `path.resolve` already stopped a non-string from
  // throwing here, so neither key was ever a live defect at this site. Routed
  // through the accessors anyway (v0.90.0): a `catch` cannot tell "not
  // configured" from "configured wrong", and this function gates
  // `provision_vault`'s allowed write roots — the last place to be relaxed
  // about which of those two it is looking at.
  const reference = referenceVaultPath(cfg);
  if (reference) {
    try { roots.add(path.dirname(path.resolve(reference))); } catch { /* skip */ }
  }
  const vaultsRoot = vaultsRootPath(cfg);
  if (vaultsRoot) {
    try { roots.add(path.resolve(vaultsRoot)); } catch { /* skip */ }
  }
  return [...roots];
}

/**
 * True when `abs` is inside (or equal to) one of the given roots — judged on
 * REAL paths, links folded, through the nearest existing ancestor for a path
 * not created yet. The first version compared `path.resolve` spellings: a
 * junction under a known root pointing anywhere passed, and provision_vault
 * then created a whole vault — API key included — outside every root,
 * without `allowOutsideRoots` (measured 2026-09-23, no race needed). The same
 * defect the asset-directory gate had.
 */
export function isPathWithinRoots(abs, roots) {
  return judgeRoots(abs, roots).within;
}

/**
 * The roots verdict AND the real paths it was reached on, resolved once. The
 * dry-run hands `realTarget` and `realRoots` to provision_vault, whose real run
 * compares its pinned target against THESE values without resolving them
 * again: a root or a target swapped for a link after this verdict would
 * otherwise be judged, later, on where it points by then (Codex review,
 * round 3 — an attacker blocked until the dry-run is over can still act after
 * it). The resolutions themselves are one after the other, not one atomic
 * snapshot: a root replaced by a link between them is captured as it points
 * then (Codex review, round 4) — the guarantee starts at each resolution.
 * @returns {{ realTarget: string, realRoots: string[], within: boolean }}
 */
export function judgeRoots(abs, roots) {
  const realTarget = realPathWithMissingTail(abs);
  const realRoots = roots.map((root) => realPathWithMissingTail(root));
  return { realTarget, realRoots, within: realRoots.some((r) => isInsideRealPath(realTarget, r)) };
}

/** `real` is `root` or below it — both already real, compared exactly (see isInsideRealPath). */
export function isInsideReal(real, root) {
  return isInsideRealPath(real, root);
}

/**
 * Resolve the source vault the config/plugins are cloned from.
 * @returns {{ kind, sourceVault, fromVault, error }}
 */
export function resolveSourceVault({ source = 'reference', fromVault } = {}, cfg = {}, skeletonDir) {
  if (source === 'from-vault') {
    if (!fromVault) return { kind: source, error: '--from-vault requires a vault slug or path' };
    // Slug → registered path, else treat as a direct path.
    let resolved = null;
    const bySlug = existingSlugs(cfg).get(String(fromVault).toLowerCase());
    if (bySlug && !hiddenFromCaller(cfg, bySlug)) resolved = bySlug;
    else resolved = path.resolve(fromVault);
    if (!fs.existsSync(resolved) || hiddenFromCaller(cfg, resolved)) {
      return { kind: source, fromVault, error: `--from-vault source not found: ${resolved}` };
    }
    if (!fs.existsSync(path.join(resolved, '.obsidian'))) {
      return { kind: source, fromVault, error: `--from-vault source is not an Obsidian vault (no .obsidian/): ${resolved}` };
    }
    return { kind: source, fromVault, sourceVault: resolved };
  }
  if (source === 'skeleton') {
    return { kind: source, sourceVault: skeletonDir };
  }
  // 'reference' and 'bare' both clone their (REQUIRED, for bare) plugins from
  // the configured reference vault.
  return { kind: source, sourceVault: referenceVaultPath(cfg) };
}

/**
 * Resolve a plugin profile to a concrete clone list.
 * @param {'recommended'|'minimal'|'custom'} profile
 * @param {string[]|null} custom explicit plugin ids (for 'custom')
 * @param {string} sourceVault used for 'recommended' (reads its community-plugins.json)
 * @param {string[]} requiredPlugins always included
 */
export function resolvePluginProfile(profile, custom, sourceVault, requiredPlugins = []) {
  if (profile === 'minimal') return [...requiredPlugins];
  if (profile === 'custom') {
    const seen = new Set();
    const list = [];
    for (const p of [...requiredPlugins, ...(custom || [])]) {
      if (typeof p === 'string' && p && !seen.has(p)) { seen.add(p); list.push(p); }
    }
    return list;
  }
  // 'recommended' (default): everything the source enables + REQUIRED.
  if (sourceVault) return resolvePluginsToClone(sourceVault, requiredPlugins);
  return [...requiredPlugins];
}

/** Default wiki mode: `code` when a workspace drives the flow, else `personal`. */
export function defaultWikiMode({ linkWorkspace } = {}) {
  return linkWorkspace ? 'code' : 'personal';
}

// The 5 wiki modes, each with a one-line explanation. The "guided creation"
// flow (plan_vault + the meta-attach-vault skill) presents ALL FIVE with these
// descriptions so any harness shows the same choices (spec §4.2). `domain` is
// user-tailored: the frontend translates a one-line domain description into a
// flat --wiki-sections list; the engine stays deterministic.
export const WIKI_MODES = [
  { id: 'personal', label: '🧠 personal', description: 'Second brain — people, concepts, decisions, references, personal projects.' },
  { id: 'research', label: '🔬 research', description: 'Studying a subject — papers, concepts, hypotheses, methodology, findings.' },
  { id: 'business', label: '💼 business', description: 'A business — competitors, clients, decisions, stakeholders, meetings.' },
  { id: 'code', label: '💻 code', description: 'Tied to a repo — codebases, architecture decisions (ADR), runbooks.' },
  { id: 'domain', label: '🎯 domain', description: 'Custom — describe the domain in one line; index sections are generated for you (pass --wiki-sections).' },
];

/** Themes installed in a vault (its `.obsidian/themes/` folders) + the built-in default. */
export function availableThemes(sourceVault) {
  const out = [{ id: 'obsidian-default', label: 'Obsidian default (no custom theme)' }];
  if (!sourceVault) return out;
  try {
    for (const e of fs.readdirSync(path.join(sourceVault, '.obsidian', 'themes'), { withFileTypes: true })) {
      if (e.isDirectory()) out.push({ id: e.name, label: e.name });
    }
  } catch { /* no themes dir → default only */ }
  return out;
}

/** Registered vaults you can copy config FROM (--from-vault), as {slug, path}. */
export function copyableVaults(cfg = {}) {
  const out = [];
  for (const [slug, vp] of existingSlugs(cfg)) if (!hiddenFromCaller(cfg, vp)) out.push({ slug, path: vp });
  return out;
}

/**
 * "The same registered path?" — judged on REAL paths, not spellings. The
 * registry holds the real path the pin resolved (a long name); the caller may
 * compose the same folder from an 8.3 spelling (`RUNNER~1`, the Windows CI
 * runner's temp dir), a different case, or a link. A textual `!==` called
 * those two different vaults and refused the legitimate re-run under the same
 * name. A path that does not exist yet is resolved as far as it exists.
 */
export function sameRegisteredPath(a, b) {
  const real = (p) => {
    try { return realPathWithMissingTail(p); } catch { return path.resolve(String(p)); }
  };
  const fold = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
  return fold(real(a)) === fold(real(b));
}

/** A vault's Local REST API `data.json`: null when absent, `{ unreadable: true }` when it cannot be parsed. */
function readRestData(vaultPath) {
  const file = path.join(vaultPath, '.obsidian', 'plugins', 'obsidian-local-rest-api', 'data.json');
  if (!fs.existsSync(file)) return null;
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) || {}; } catch { return { unreadable: true }; }
}

/**
 * What the run will do with the vault's REST API ports and key — the same
 * questions, in the same order, as setupVault's "Decide port + apiKey". The
 * keys are compared, never put in the text.
 */
function restCredentialsStep(abs, sourceVault, cfg, regenerate) {
  const fresh = 'allocate a fresh REST API port pair';
  const newKey = 'generate a fresh API key';
  const ports = (https, http) => `HTTPS ${https}, plaintext ${http || 'to be assigned'}`;
  const rest = readRestData(abs);
  if (rest?.unreadable) {
    return 'REST API ports and key: cannot be told — the data.json of the vault\'s obsidian-local-rest-api plugin is not readable JSON; repair it, then ask for the plan again';
  }
  if (regenerate) return `--regenerate: ${fresh} (none of the ports the vault has now) + ${newKey}`;
  if (rest?.port && rest.apiKey?.length > 16) {
    const source = sourceVault && !samePath(sourceVault, abs) ? readRestData(sourceVault) : null;
    if (source?.apiKey === rest.apiKey) {
      return `renumber this copy of ${sourceVault} (same API key): ${fresh} + ${newKey}`;
    }
    return `adopt the vault's own REST API ports (${ports(rest.port, rest.insecurePort)}) and API key — refused if another vault claims one of these ports`;
  }
  const registered = portEntryOf(cfg, abs);
  if (registered.https !== null) {
    return `keep the registered REST API ports (${ports(registered.https, rest?.insecurePort || registered.http)}) + ${newKey}`;
  }
  return `${fresh} + ${newKey}`;
}

/**
 * Build the complete, resolved provisioning plan (read-only). This is what
 * `--dry-run [--json]` prints and what `provision_vault` executes.
 */
export function buildProvisionPlan({ vaultPath, opts = {}, cfg = {}, requiredPlugins = [], skeletonDir } = {}) {
  const warnings = [];
  const abs = path.resolve(vaultPath);
  const name = opts.name || defaultNameFromPath(abs);
  const slug = (opts.name ? opts.name : defaultNameFromPath(abs)).toLowerCase();

  // Slug collision (against a DIFFERENT registered path — real paths compared).
  const slugs = existingSlugs(cfg);
  if (slugs.has(slug) && !sameRegisteredPath(slugs.get(slug), abs)) {
    warnings.push({
      code: 'slug-collision',
      message: `${slugTakenMessage(cfg, slug, slugs.get(slug))} Pass a distinct --name, or the router will not be able to disambiguate the two vaults.`,
    });
  }

  // Reserved names — the search tools' multi-vault selectors. The real run
  // refuses them (setupVault); the plan says so before anyone approves it.
  // The skeleton flow names the vault after its folder, whatever --name says.
  // Two independent checks (Codex, rounds 7-8): the name the vault would be
  // registered under, and — for a skeleton, which is named after its folder
  // whatever --name says — the folder's own name. Both are reported.
  if (isReservedSearchSelector(slug) && !(opts.source === 'skeleton' && !opts.name)) {
    warnings.push({
      code: 'reserved-name',
      message: `Vault name "${slug}" is reserved — search and search_smart read it as a multi-vault selector. Pass a different --name: the real run refuses this one.`,
    });
  }
  if (opts.source === 'skeleton' && isReservedSearchSelector(defaultNameFromPath(abs))) {
    // The remedy names what actually decides: the FOLDER.
    warnings.push({
      code: 'reserved-name',
      message: `The folder name "${defaultNameFromPath(abs)}" is reserved — search and search_smart read it as a multi-vault selector, and the skeleton flow names the vault after its folder whatever --name says. Choose a folder with another name: the real run refuses this one.`,
    });
  }

  // Source resolution.
  const src = resolveSourceVault(
    { source: opts.source || 'reference', fromVault: opts.fromVault }, cfg, skeletonDir);
  if (src.error) warnings.push({ code: 'source-error', message: src.error });

  // Plugin profile (bare forces minimal).
  const rawProfile = opts.source === 'bare' ? 'minimal' : (opts.pluginProfile || 'recommended');
  const resolvedPlugins = resolvePluginProfile(
    rawProfile, opts.pluginCustom, src.sourceVault, requiredPlugins);

  // Wiki mode. `explicit` distinguishes a user-passed --wiki-mode (which the
  // engine actually seeds) from the computed default (the engine keeps the
  // generic template unless told). The frontend/plan_vault presents `mode` as
  // the recommended default; the raw CLI only seeds when explicit.
  const explicitMode = Boolean(opts.wikiMode);
  const mode = opts.wikiMode || defaultWikiMode(opts);
  const wikiMode = {
    mode,
    explicit: explicitMode,
    sections: mode === 'domain' ? (opts.wikiSections || []) : undefined,
  };
  if (mode === 'domain' && (!opts.wikiSections || opts.wikiSections.length === 0)) {
    warnings.push({
      code: 'domain-no-sections',
      message: 'wiki mode "domain" without --wiki-sections — index/overview will use a generic seed.',
    });
  }

  // Context.
  const gitPresent = opts.linkWorkspace
    ? fs.existsSync(path.join(path.resolve(opts.linkWorkspace), '.git'))
    : false;
  const flow = opts.linkWorkspace ? 'workspace-bound' : 'standalone';
  const context = {
    flow,
    gitPresent,
    referenceConfigured: Boolean(referenceVaultPath(cfg)),
    knownRoots: knownVaultRoots(cfg),
    existingBinding: null,
    // Questionnaire inputs (consumed by plan_vault to build the option lists).
    copyableVaults: copyableVaults(cfg),
    availableThemes: availableThemes(src.sourceVault),
  };

  // Path gate signals (informational at plan time; ENFORCED by provision_vault).
  // Emitted so the plan and the provision gate agree — a clean plan never turns
  // into a surprise refusal at write time (review+ W2 pass 2). Two cases:
  //  - roots exist but the target is outside them → path-outside-known-roots
  //  - NO roots at all (empty/fresh config) → no-known-roots
  // provision_vault refuses on EITHER unless allowOutsideRoots is passed.
  // One resolution, used for the verdict below AND carried to the real run
  // (provision_vault binds its pin to these values — see judgeRoots).
  const judged = judgeRoots(abs, context.knownRoots);
  context.realTarget = judged.realTarget;
  context.realRoots = judged.realRoots;
  if (!context.knownRoots.length) {
    warnings.push({
      code: 'no-known-roots',
      message: `No known vault roots configured (no referenceVault, no registered vaults, no vaultsRoot). ` +
        `The CLI allows any path; the MCP provision_vault tool refuses one unless allowOutsideRoots is set.`,
    });
  } else if (!judged.within) {
    warnings.push({
      code: 'path-outside-known-roots',
      message: `Target ${abs} is outside all known vault roots. The CLI allows it; the MCP provision_vault tool refuses it unless explicitly opted in.`,
    });
  }

  // Lot 2 (shipped): the engine clones the source's themes/ then writes the
  // chosen cssTheme via applyThemeChoice() — the choice is applied, no longer
  // recorded-but-blocked. `blocked: false` is kept in the shape (rather than
  // dropping the key) so plan consumers written against the blocked era keep
  // reading a boolean.
  const theme = opts.theme ? { name: opts.theme, blocked: false } : null;

  // Ordered, human-readable provisioning steps (what provision_vault will do).
  const steps = [];
  if (src.kind === 'skeleton') {
    // --from-skeleton delegates to the bootstrap-reference flow — a DIFFERENT
    // end-state (a skeleton to finish in Obsidian, not a fully-cloned vault).
    // The steps reflect that so a machine consumer of the plan isn't misled.
    steps.push(`scaffold from the shipped reference skeleton (${skeletonDir || 'templates/reference-vault-skeleton'})`);
    steps.push('download the mcp-router-bridge plugin from GitHub releases');
    steps.push('print next-steps: open in Obsidian → install REQUIRED marketplace plugins → --init-reference');
    steps.push('(no port/.env/wiki-meta at this stage — that is the bootstrap-reference end-state)');
  } else {
    if (!fs.existsSync(abs)) steps.push(`create vault directory ${abs}`);
    steps.push(`clone ${resolvedPlugins.length} plugin(s): ${resolvedPlugins.join(', ')}`);
    steps.push(restCredentialsStep(abs, src.sourceVault, cfg, opts.regenerate === true));
    if (src.kind === 'from-vault') {
      steps.push(`copy config-only from ${src.sourceVault} (appearance + themes/ + CLAUDE.md; exclude workspace.json + credentialed data.json)`);
      if (opts.withFolderTree) steps.push('recreate the source wiki/ folder tree (empty, no notes)');
    }
    steps.push('clone .smart-env, themes/ (per-theme, target-newer preserved), snippets, root docs');
    if (opts.theme) steps.push(`apply theme "${opts.theme}" (write cssTheme in appearance.json)`);
    steps.push(`scaffold fresh wiki-meta/ (mode: ${mode}${explicitMode ? '' : ' — DEFAULT; generic template unless --wiki-mode is passed'})`);
    steps.push('write .env, .mcp.json, .gitignore');
    if (opts.claudeWorkspace && opts.linkWorkspace) steps.push(`check that the router plugin loads in ${opts.linkWorkspace} (user install; nothing written to .claude/)`);
    if (opts.linkWorkspace) steps.push(`bind workspace ${opts.linkWorkspace} to this vault`);
    if (opts.open) steps.push('open Obsidian on the new vault (obsidian://open)');
    if (opts.probe) steps.push('probe REST port reachability → health verdict');
  }

  return {
    name,
    slug,
    path: abs,
    source: { kind: src.kind, fromVault: src.fromVault || null, sourceVault: src.sourceVault || null },
    plugins: { profile: rawProfile, resolved: resolvedPlugins },
    theme,
    wikiMode,
    conventions: opts.conventions || [],
    claudeWorkspace: Boolean(opts.claudeWorkspace),
    open: Boolean(opts.open),
    probe: Boolean(opts.probe),
    gitInit: Boolean(opts.gitInit),
    withFolderTree: Boolean(opts.withFolderTree),
    context,
    warnings,
    steps,
  };
}
