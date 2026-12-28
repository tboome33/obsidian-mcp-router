/**
 * vault-connection.mjs — how one registered vault is reached: its address and
 * its key. The registry loader and the panel server both go through here, so
 * there is one answer to "which address, which key".
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { isWindowsPath } from './vault-path-identity.mjs';
import { isValidUuid, sameUuid } from './vault-identity.mjs';
import { portEntryOf } from './port-registry.mjs';
import { resolveLocalRestState } from './rest-endpoint-state.mjs';
import { vaultRecordsOf } from './vault-slug.mjs';
import { readVaultIdentity } from '../vault-identity-store.mjs';

/** A valid TCP port, or null. Used for both ports, from every source. */
export function asPort(n) {
  return Number.isInteger(n) && n > 0 && n <= 65535 ? n : null;
}

/** The address of a vault open on this computer. */
export function localVaultUrl(port) {
  return `https://127.0.0.1:${port}`;
}

/** The address, the key and the transport of a well-formed `remoteVaults` entry. */
export function remoteEndpoint(r) {
  return {
    baseUrl: r.baseUrl.replace(/\/$/, ''),
    apiKey: r.apiKey,
    tlsInsecure: r.tlsInsecure === true,
    // extraHeaders are merged into every request — used for things like
    // Cloudflare Access service tokens (CF-Access-Client-Id +
    // CF-Access-Client-Secret) when the vault is fronted by an auth
    // gateway. See docs/cloudflare-tunnel.md for the typical recipe.
    extraHeaders:
      r.extraHeaders && typeof r.extraHeaders === 'object'
        ? { ...r.extraHeaders }
        : undefined,
  };
}

/**
 * One read of a vault's Local REST API `data.json`, yielding the three fields
 * the registry needs: the API key and BOTH ports.
 *
 * Widened from the former `readLocalApiKey` so the port-collision report costs
 * no extra I/O — the file was already being opened for the key. Only these
 * three fields leave the function: the same file also holds the vault's TLS
 * private key, which must never travel further than this parse.
 *
 * NEVER THROWS, and never collapses its failures into one. The caller used to
 * wrap this in `.catch(() => null)`, which made four different facts — no file,
 * an unreadable file, a corrupt file, and a file whose ports are nonsense —
 * indistinguishable, so the router could not tell "this vault was never set up"
 * from "this vault's configuration was damaged". `status` is that distinction,
 * and `rawPort` / `rawInsecurePort` carry the values BEFORE validation so a
 * present-but-invalid port can be told apart from an absent one.
 * See `helpers/rest-endpoint-state.mjs`, which turns this into a verdict.
 *
 * @returns {{ status: string, apiKey: string|null, port: number|null,
 *             insecurePort: number|null, enableInsecureServer: boolean|null,
 *             rawPort: unknown, rawInsecurePort: unknown }}
 */
export async function readLocalRestData(vaultPath) {
  // Same cross-platform consideration as defaultNameFromPath: vaultPath
  // may be a Windows-style string from config even when runtime is POSIX
  // (CI matrix on Linux). `path.posix.join` on `C:\VAULTS\X` would produce
  // `C:\VAULTS\X/.obsidian/...` — well-formed in neither universe.
  // Fall through to a real file read either way; the caller's `.catch`
  // will mark the vault `missingApiKey: true` if the path is unreachable
  // from this runtime, which is the honest answer.
  const lib = isWindowsPath(vaultPath) ? path.win32 : path.posix;
  const dataPath = lib.join(
    vaultPath,
    '.obsidian',
    'plugins',
    'obsidian-local-rest-api',
    'data.json',
  );
  const empty = {
    apiKey: null,
    port: null,
    insecurePort: null,
    enableInsecureServer: null,
    rawPort: undefined,
    rawInsecurePort: undefined,
  };

  let raw;
  try {
    raw = await fs.readFile(dataPath, 'utf8');
  } catch (err) {
    // ENOENT is "never configured"; anything else is "configured, but this
    // process cannot see it". Both fall back to the registry, and the user is
    // told which one it was — the two call for different actions.
    return { ...empty, status: err?.code === 'ENOENT' ? 'absent' : 'unreadable' };
  }

  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    return { ...empty, status: 'invalid' };
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return { ...empty, status: 'invalid' };
  }

  return {
    status: 'ok',
    apiKey: data.apiKey || null,
    port: asPort(data.port),
    insecurePort: asPort(data.insecurePort),
    // Strictly `=== true`: the plugin's own DEFAULT_SETTINGS is `false`, so an
    // absent field means off. A port number is not an announcement that the
    // server is on.
    enableInsecureServer: data.enableInsecureServer === true,
    rawPort: data.port,
    rawInsecurePort: data.insecurePort,
  };
}

/**
 * Does the folder now hold another vault than the one the config registered?
 * Only a migrated config records an id to compare; any other answers false.
 */
export async function holdsAnotherVault(vaultPath, recordedId) {
  if (!isValidUuid(recordedId)) return false;
  const observed = await readVaultIdentity(vaultPath).catch(() => null);
  return Boolean(observed) && observed.status === 'ok' && !sameUuid(observed.identity.vaultId, recordedId);
}

/**
 * The connection of ONE registered local vault, or null when its settings give
 * no key or no port, or when its folder does not prove to be that vault: with an
 * id on record, a folder whose own id is missing or unreadable is not asked
 * either. Stricter than the loader, which serves such a folder.
 */
export async function localEndpoint(cfg, folder) {
  const recorded = (vaultRecordsOf(cfg) ?? []).find((r) => r.path === folder)?.vaultId ?? null;
  if (isValidUuid(recorded)) {
    const { status, identity } = await readVaultIdentity(folder);
    if (status !== 'ok' || !sameUuid(identity.vaultId, recorded)) return null;
  }
  const restData = await readLocalRestData(folder);
  const { effectivePorts } = resolveLocalRestState({
    registryPorts: portEntryOf(cfg, folder), restData, restDataStatus: restData.status,
  });
  if (!restData.apiKey || effectivePorts.https === null) return null;
  return { baseUrl: localVaultUrl(effectivePorts.https), apiKey: restData.apiKey, tlsInsecure: true };
}

/**
 * The connection of a panel server's target, or why there is none. A folder on
 * a drive that hangs counts in the delay; past it, nothing is sent.
 *
 * @param {{ folder?: string, remote?: object }} target
 * @returns {Promise<{ endpoint: object }|{ status: 'unreachable'|'unusable' }>}
 */
export async function endpointOf(cfg, target, { timeoutMs, findLocal = localEndpoint }) {
  let timer;
  const late = new Promise((resolve) => { timer = setTimeout(resolve, timeoutMs, { status: 'unreachable' }); });
  const found = async () => {
    const endpoint = target.remote ? remoteEndpoint(target.remote) : await findLocal(cfg, target.folder);
    return endpoint ? { endpoint } : { status: 'unusable' };
  };
  try {
    return await Promise.race([found(), late]);
  } finally {
    clearTimeout(timer);
  }
}
