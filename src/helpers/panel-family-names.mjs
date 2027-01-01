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

/**
 * @param {object} cfg
 * @param {{ isRead?: boolean, known?: readonly object[] }} [how] `isRead: false`: from the config alone, which a
 *   slow or absent folder never holds up; `isKept`: the ports the config keeps count beside those read, since one
 *   name may only be told by the two together; `known`: the identities a router took when it loaded its vaults
 * @returns {string[]}
 */
export function familyAliases(cfg, { isRead = true, isKept = false, known = [] } = {}) {
  // Read whether or not a family vault is set, so that no reading is left out where there is none.
  const local = registeredVaultPaths(cfg).flatMap((folder) => {
    const ports = portEntryOf(cfg, folder);
    const real = isRead ? readLocalRestEndpoint(folder, { registryPorts: ports }) : null;
    const served = real && { https: Number(new URL(real.baseUrl).port || 443), http: real.insecurePort };
    return (served ? [served, ...(isKept ? [ports] : [])] : [ports])
      .map(({ https, http }) => localFamilyCandidate({ name: vaultSlug(cfg, folder), folder, https, http }, { resolve: isRead }));
  });
  const remote = (Array.isArray(cfg.remoteVaults) ? cfg.remoteVaults : []).filter(Boolean)
    .map((r) => ({ name: r.name, type: 'remote', baseUrl: r.baseUrl, diskPath: isFullPath(r.localPath) ? r.localPath : undefined }));
  return familyAccessForRegistry(cfg, [...known, ...local, ...familyIdentityCandidates(remote, { resolve: isRead })], { resolve: isRead }).aliases;
}
