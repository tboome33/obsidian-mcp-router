/**
 * What the memory panel's library knows of each vault, beyond the project it is
 * drawn for: its description, how many notes it holds, when it last served, and
 * the widest rights it has in another project. From the settings and the
 * router's own records alone: no vault is contacted.
 *
 * The DESCRIPTION is one line the person writes. A remote vault's is in its own
 * entry, where `register_remote_vault` puts it; a local one's in
 * `vaultDescriptions`, by folder, as `vaultNames` keeps its name. A remote one's
 * is kept beside the `description` it was registered with, which is never
 * written over: the address of its Obsidian on the web is read there.
 */
import { familyNamesFromConfig, familyVaultBlocked, readFamilyAccess } from './family-access.mjs';
import { servedEntry, vaultSourceOf } from './panel-projects.mjs';
import { recentWrites } from './vault-activity.mjs';
import { readUse } from './vault-use.mjs';
import { writeTierFor } from './vault-reach.mjs';
import { DESCRIPTION_MOST, isDescription } from './memory-view.mjs';
import { alsoLockedEntries, alsoWritableEntries, bindableVaultNames } from './vault-slug.mjs';
import { WORKSPACE_BINDINGS_KEY, canonicalWorkspaceKey, normalizeBinding } from './workspace-bindings.mjs';

export const DESCRIPTIONS_KEY = 'vaultDescriptions';
/** On a remote vault's entry: what the panel shows in place of its `description`, an empty text for nothing. */
export const SHOWN_KEY = 'shownDescription';

const isObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const remotesOf = (cfg) => (Array.isArray(cfg?.remoteVaults) ? cfg.remoteVaults : []);
/** Where the vault served under this name keeps its description: two entries may share a name, one of them turned off. */
const placeOf = (cfg, name) => { const { folder = null, remote = null } = servedEntry(cfg, name); return { folder, remote }; };

/** The description of the vault in this folder, or null. */
export function localDescription(cfg, folder) {
  const all = isObject(cfg?.[DESCRIPTIONS_KEY]) ? cfg[DESCRIPTIONS_KEY] : {};
  return Object.hasOwn(all, folder) && isDescription(all[folder]) && all[folder] !== '' ? all[folder] : null;
}

/** The description of the vault that goes by this name, cut to what a panel shows, or null. */
export function descriptionOf(cfg, name) {
  const { folder, remote } = placeOf(cfg, name);
  if (folder !== null) return localDescription(cfg, folder);
  const said = remote?.[SHOWN_KEY] ?? remote?.description;
  const line = typeof said === 'string' ? said.replace(/\s+/g, ' ').trim() : '';
  return line === '' ? null : [...line].slice(0, DESCRIPTION_MOST).join('');
}

/** The config with this vault described so; an empty text takes the description away. Pure. Null: no such vault, or not a description. */
export function withDescription(cfg, name, text) {
  if (!isDescription(text)) return null;
  const { folder, remote } = placeOf(cfg, name);
  if (folder !== null) {
    // In a form this version does not know, it is not written over.
    if (cfg[DESCRIPTIONS_KEY] !== undefined && !isObject(cfg[DESCRIPTIONS_KEY])) return null;
    const { [folder]: _before, ...others } = cfg[DESCRIPTIONS_KEY] ?? {};
    return { ...cfg, [DESCRIPTIONS_KEY]: text === '' ? others : { ...others, [folder]: text } };
  }
  const at = remotesOf(cfg).indexOf(remote);
  if (at < 0) return null;
  const { [SHOWN_KEY]: _before, ...entry } = cfg.remoteVaults[at];
  return { ...cfg, remoteVaults: cfg.remoteVaults.with(at, text === '' && !entry.description ? entry : { ...entry, [SHOWN_KEY]: text }) };
}

const WIDEST = ['locked', 'soft', 'writable'];

/**
 * The widest rights each vault has in a workspace that is not this one, null
 * where none uses it. The entries are read as written: no other project's
 * folder is touched, it may be on a drive that is away.
 */
function tiersElsewhere(cfg, workspace) {
  const here = canonicalWorkspaceKey(workspace);
  const rules = { alsoLocked: alsoLockedEntries(cfg), alsoWritable: alsoWritableEntries(cfg) };
  const bindings = Object.entries(isObject(cfg[WORKSPACE_BINDINGS_KEY]) ? cfg[WORKSPACE_BINDINGS_KEY] : {})
    .filter(([key]) => key !== here).map(([, raw]) => normalizeBinding(raw)).filter(Boolean);
  return (name) => {
    const tiers = bindings.filter((b) => b.vault === name || b.also.includes(name))
      .map((workspaceBinding) => writeTierFor(name, { workspaceBinding, ...rules }) ?? 'writable');
    return WIDEST.findLast((tier) => tiers.includes(tier)) ?? null;
  };
}

/** The registered vaults a library may show in this workspace, in service, never the family vault where it is not activated. */
export function shelvedNames(cfg, workspace) {
  const { vault: family } = readFamilyAccess(cfg);
  const others = familyNamesFromConfig(cfg);
  return [...bindableVaultNames(cfg)].filter((name) => (name === family ? !familyVaultBlocked(cfg, workspace, { vaultName: name }) : !others.has(name)));
}

/**
 * @param {object} cfg the parsed config
 * @param {{ configPath: string, workspace: string, names: string[], canName?: (name: string) => boolean }} asked `canName`: may this vault
 *   be named where the library is shown? Of one that may not, only that it is there, and when it last served
 * @returns {{ since: string|null, books: { name: string|null, usedAt: string|null, readAt?: string|null, notes?: number|null,
 *   description?: string|null, tier?: 'locked'|'soft'|'writable'|null }[] }} `since`: when the router began to note the readings
 */
export function libraryOf(cfg, { configPath, workspace, names, canName = () => true }) {
  const use = readUse(configPath);
  const tierOf = tiersElsewhere(cfg, workspace);
  const books = names.flatMap((name) => {
    const source = vaultSourceOf(cfg, name);
    // Not a vault in service here: nothing is said of it.
    if (source === null) return [];
    const { lastReadAt: readAt = null, notes = null } = use.vaults.get(source) ?? {};
    const written = recentWrites(configPath, name, source, 1).files?.[0]?.at ?? null;
    // Both are ISO dates of the same form: the later one sorts last.
    const usedAt = [readAt, written].filter(Boolean).sort().at(-1) ?? null;
    return canName(name) ? { name, usedAt, readAt, notes: notes?.count ?? null, description: descriptionOf(cfg, name), tier: tierOf(name) } : { name: null, usedAt };
  });
  return { since: use.since, books };
}
