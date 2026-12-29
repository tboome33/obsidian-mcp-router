/**
 * The family vault's OTHER names on this computer, as the vaults' own files
 * give them: one folder registered twice, an address that is a folder's.
 *
 * The config alone cannot tell them all, so a list of vaults offered to a person
 * reads those files first and leaves such a name out. Shared by the person's own
 * script and by the panel's list of vaults to link.
 */

import { familyAccessForRegistry, familyIdentityCandidates, localFamilyCandidate } from './family-access.mjs';
import { isFullPath } from './panel-launch.mjs';
import { readLocalRestEndpoint } from './plugin-inventory.mjs';
import { portEntryOf } from './port-registry.mjs';
import { registeredVaultPaths, vaultSlug } from './vault-slug.mjs';

/** @returns {string[]} */
export function familyAliases(cfg) {
  // Read whether or not a family vault is set, so that no reading is left out where there is none.
  const local = registeredVaultPaths(cfg).map((folder) => {
    const ports = portEntryOf(cfg, folder);
    const real = readLocalRestEndpoint(folder, { registryPorts: ports });
    return localFamilyCandidate({
      name: vaultSlug(cfg, folder), folder,
      https: real ? Number(new URL(real.baseUrl).port || 443) : ports.https,
      http: real ? real.insecurePort : ports.http,
    });
  });
  const remote = (Array.isArray(cfg.remoteVaults) ? cfg.remoteVaults : []).filter(Boolean)
    .map((r) => ({ name: r.name, type: 'remote', baseUrl: r.baseUrl, diskPath: isFullPath(r.localPath) ? r.localPath : undefined }));
  return familyAccessForRegistry(cfg, [...local, ...familyIdentityCandidates(remote)]).aliases;
}
