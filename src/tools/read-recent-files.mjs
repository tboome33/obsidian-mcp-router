import { RECENT_FORMAT, checkRecentArguments, readNoteDates, readRouterWrites } from '../helpers/recent-files.mjs';
import { vaultSource } from '../helpers/vault-activity.mjs';

/** The recent files of one vault this session may read. Reads only; opens nothing. */
export async function readRecentFilesTool(registry, args) {
  const { error, vault: name, list, limit } = checkRecentArguments(args);
  if (error) throw new Error(`read_recent_files: ${error}`);
  const vault = registry.resolveVault(name);
  const recent = list === 'router-writes'
    ? readRouterWrites(registry.configPath, { name: vault.name, source: vaultSource(vault) }, limit)
    : await readNoteDates(vault, limit);
  return { format: RECENT_FORMAT, recent: { ...recent, vault: vault.name, list } };
}
