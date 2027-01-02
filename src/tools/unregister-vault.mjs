/**
 * unregister_vault — MCP tool. The other half of register_remote_vault: take a
 * vault out of the router's config from the conversation (or the vault
 * panel's administration console) — no hand edit of config.json.
 *
 * Two kinds of entry, two different removals, both in the router's OWN
 * config and never on a vault's disk:
 *
 *   - a `remoteVaults` entry (what register_remote_vault wrote, a remote vault
 *     or a local one registered by its REST address) is DELETED, its apiKey
 *     with it;
 *   - a LOCAL vault the router found by its folder (portRegistry) is not
 *     deleted — the router would find it again — but its name is ADDED to
 *     `disabledVaults`, the operator's own switch: no session loads it, and
 *     removing the name from that list brings it back. Its folder, its notes
 *     and Obsidian's own list are left untouched.
 *
 * REFUSED while any workspace binding names the vault (primary or
 * secondary): a binding pointing at a vault that no longer exists would fail
 * every session of that workspace at its next start. The refusal names the
 * workspaces, to unbind first.
 *
 * GATED DEPLOYMENTS: local-only, like register_remote_vault — MCPHub's
 * tenants share one central config.json, and one tenant must not remove a
 * vault another tenant's allowlist names.
 */

import { registeredVaultPaths, markedVaults, vaultSlug, disabledVaultEntries, openVaultEntries } from '../helpers/vault-slug.mjs';
import { hiddenBindingName, updateConfigBindings, WORKSPACE_BINDINGS_KEY } from '../helpers/workspace-bindings.mjs';
import { safeForMessage } from '../helpers/sanitize.mjs';
import { readFamilyAccess } from '../helpers/family-access.mjs';
import { favouritesOf, withFavourite } from '../helpers/panel-settings.mjs';

/**
 * @param {object} registry the live registry (used for `configPath`)
 * @param {object} args tool input — `{ name, ifVaultMark? }`
 * @param {{ readFile?: Function, writeFile?: Function }} [seams] test seams,
 *   threaded straight through to updateConfigBindings — omitted in production.
 */
export async function unregisterVaultTool(registry, args = {}, seams = {}) {
  const given = typeof args.name === 'string' ? args.name : '';
  // Shown with its mark, the name is the one of the list, to the letter.
  const name = args.ifVaultMark === undefined ? given.trim() : given;
  if (!name.trim()) {
    throw new Error('unregister_vault requires `name` — the registered vault to take out of the router config.');
  }
  const configPath = registry && registry.configPath;
  if (!configPath) {
    throw new Error('unregister_vault: the router has no config path — nothing to remove from.');
  }

  // Case-insensitive, as register_remote_vault's collision check and every
  // name resolver of the binding paths are.
  const nameLower = name.toLowerCase();
  const same = (candidate) => typeof candidate === 'string' && candidate.toLowerCase() === nameLower;

  let outcome = null;
  updateConfigBindings(configPath, (cfg) => {
    const remoteVaults = Array.isArray(cfg.remoteVaults) ? cfg.remoteVaults : [];
    // A name written to the letter is that vault's: « Notes » is not « notes » where both are registered.
    const all = markedVaults(cfg);
    const bears = all.some((v) => v.name === name) ? (one) => one === name : same;
    // Shown with its mark, it is that one, its name to the letter (another one may have the same address), and the one its name still
    // stands for: several entries may bear it.
    const shown = args.ifVaultMark === undefined ? null
      : all.filter((v, i) => all.findIndex((one) => one.name === v.name) === i).find((v) => v.name === name && v.mark === args.ifVaultMark);
    const remoteIndex = shown ? shown.remoteIndex : remoteVaults.findIndex((r) => r && bears(r.name));
    const localName = shown ? shown.name : registeredVaultPaths(cfg).map((vp) => vaultSlug(cfg, vp)).find(bears);
    // A family vault that is not activated here answers as an unknown name.
    const matched = remoteIndex >= 0 ? remoteVaults[remoteIndex].name : localName;
    if (!matched || hiddenBindingName(cfg, process.cwd(), matched)) {
      throw new Error(
        `unregister_vault: "${safeForMessage(name, 60)}" is not a registered vault — nothing was changed. `
        + 'list_vaults lists the registered ones.',
      );
    }

    if (shown === undefined) {
      throw new Error(`unregister_vault: "${safeForMessage(name, 60)}" is now another vault than the one shown — nothing was changed. `
        + 'Read list_vaults again, then ask the user again.');
    }

    // A local vault is turned off by its name: another one that bears it would
    // be turned off with it. Nothing is done by half.
    if (remoteIndex < 0 && all.filter((v) => v.name === matched).length > 1) {
      throw new Error(`unregister_vault: several registered vaults are named "${safeForMessage(matched, 60)}", and turning that name off `
        + 'would turn them all off — nothing was changed. Give each its own name in the router config first (`vaultNames` for a local '
        + 'vault, `name` in `remoteVaults` for a remote one).');
    }

    // THE FAMILY VAULT IS NOT REMOVED WHILE IT IS DESIGNATED (maintainer,
    // 2026-12-20). Its activations are consent given to THIS vault; a vault
    // registered later under the same name must not inherit them. Clearing the
    // designation in the panel's Administration tab comes first, and a vault
    // designated afresh starts with no activation.
    const family = readFamilyAccess(cfg).vault;
    if (family !== null && matched === family) {
      throw new Error(
        `unregister_vault: "${safeForMessage(name, 60)}" is the family vault — nothing was changed. `
        + 'Choose no family vault in the vault panel (Administration → Vault access) first.',
      );
    }

    // « Notes » and « notes » may be two vaults: what bears the exact name of another one is that one's.
    const others = new Set(all.map((v) => v.name).filter((one) => one !== matched));
    const own = (one) => same(one) && !others.has(one);
    // Read inside the lock: a binding another session wrote a moment ago counts.
    const bindings = cfg[WORKSPACE_BINDINGS_KEY] && typeof cfg[WORKSPACE_BINDINGS_KEY] === 'object'
      ? cfg[WORKSPACE_BINDINGS_KEY]
      : {};
    const boundIn = Object.entries(bindings)
      .filter(([, b]) => b && typeof b === 'object' && (own(b.vault) || (Array.isArray(b.also) && b.also.some(own))))
      .map(([workspace]) => workspace);
    if (boundIn.length > 0) {
      const shown = boundIn.slice(0, 3).map((w) => `"${safeForMessage(w, 80)}"`).join(', ');
      throw new Error(
        `unregister_vault: "${safeForMessage(name, 60)}" is still bound to ${boundIn.length} workspace(s) `
        + `(${shown}${boundIn.length > 3 ? ', …' : ''}) — nothing was changed. Remove it from those bindings first `
        + '(confirm_workspace_binding without it, or clear the binding).',
      );
    }

    let next = { ...cfg };
    if (remoteIndex >= 0) {
      // Its star goes with it: another vault may be given that name.
      for (const starred of favouritesOf(cfg).filter(own)) next = withFavourite(next, starred, false) ?? next;
      next.remoteVaults = remoteVaults.filter((_, i) => i !== remoteIndex);
      outcome = { name: remoteVaults[remoteIndex].name, removedFrom: 'remoteVaults' };
    } else {
      // The EXACT name: the loader compares `disabledVaults` entries to the
      // vault's name as written, so "NOTES" does not disable "notes".
      const disabled = disabledVaultEntries(cfg);
      if (!disabled.includes(localName)) {
        next.disabledVaults = [...disabled, localName];
      }
      outcome = { name: localName, removedFrom: 'disabledVaults' };
    }
    // A name `openVaults` still lists would make the loader look for a vault
    // that is gone (remote) or skipped (local). Read through the helper's
    // boundary check, and rewritten only when it does name the vault.
    const open = openVaultEntries(cfg);
    if (open.some(own)) {
      next.openVaults = open.filter((n) => !own(n));
    }
    return next;
  }, { ...seams, suppliesBinding: false });

  const removed = outcome;
  return {
    unregistered: true,
    name: removed.name,
    removedFrom: removed.removedFrom,
    message: removed.removedFrom === 'remoteVaults'
      ? `Removed "${removed.name}" from the router config, its API key with it. The vault itself is untouched; `
        + 'register_remote_vault registers it again.'
      : `"${removed.name}" is a local vault the router finds by its folder: it was added to \`disabledVaults\`, `
        + 'so no session loads it. Its folder and notes are untouched; remove the name from `disabledVaults` to bring it back.',
  };
}
