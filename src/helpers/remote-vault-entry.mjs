/**
 * remote-vault-entry.mjs — the one rule for registering a vault by its REST
 * address: what the arguments must be, the `remoteVaults` entry they make, and
 * whether the config may take that name. Used by the MCP tool
 * `register_remote_vault` (src/tools/register-remote-vault.mjs) and by
 * `scripts/family-access.mjs family-register`, which registers a vault AND
 * designates it as the family vault in one write. Two callers, one rule.
 *
 * `transportProblem` is the stricter rule the vault panel's form applies (and
 * the family registration with it): plain HTTP only on this machine's
 * loopback, HTTPS elsewhere on a private address, nothing on a public one.
 * The MCP tool does not apply it: its documented use includes a public
 * address behind a TLS-terminating proxy (docs/remote-vaults.md).
 *
 * Messages quote the caller's own arguments (a name, an address), never a
 * key and never the config's text.
 */

import { registeredVaultPaths, vaultSlug, disabledVaultNames, isAbsoluteLocalPath } from './vault-slug.mjs';
import { safeForMessage } from './sanitize.mjs';
import { isReservedSearchSelector } from './search-scope.mjs';
import { familyActiveInConfig, readFamilyAccess } from './family-access.mjs';
import { hostIsWireguardOrLoopback, isTruthyEnv } from '../registry.mjs';

/**
 * An absolute http(s) URL usable as a `baseUrl` — no scheme other than
 * http/https, and no query string or fragment.
 *
 * The query/fragment rejection is load-bearing, not cosmetic. `rest-client.mjs`
 * builds every request as plain string concatenation — `` `${vault.baseUrl}
 * ${urlPath}` `` — never `new URL(base, path)` resolution. A baseUrl like
 * `https://vault.example/?debug=1` would concatenate to
 * `https://vault.example/?debug=1/vault/wiki/note.md`: the real endpoint path
 * lands INSIDE the query string, the actual request path collapses to `/`,
 * and every single call to this vault silently targets the wrong URL. A
 * fragment (`#...`) breaks the same way. Found in review (codex).
 */
export function isHttpUrl(value) {
  if (typeof value !== 'string' || value === '') return false;
  try {
    const u = new URL(value);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    if (value.includes('?') || value.includes('#')) return false;
    return true;
  } catch {
    return false;
  }
}

/**
 * The port a baseUrl actually serves on — the explicit `:port`, or the
 * scheme's implicit default when omitted (443 for https, 80 for http).
 * `new URL(...).port` is `''` for an implicit-default-port URL, and
 * `Number('')` is `0` — never a valid port — so a bare comparison against
 * `.port` silently never catches a collision on a URL with no explicit port
 * (e.g. "https://vault.example.com" really serves 443, but `.port` says '').
 */
export function effectivePort(url) {
  return url.port ? Number(url.port) : (url.protocol === 'https:' ? 443 : 80);
}

/**
 * The arguments checked and turned into a `remoteVaults` entry. Throws an
 * Error naming the first problem; nothing is read from or written to disk.
 *
 * @param {object} args `{ name, baseUrl, apiKey, description?, tlsInsecure?,
 *   insecurePort?, timeoutMs?, localPath? }`, as the MCP tool takes them
 * @param {string} [label] the caller's name, at the start of each message
 * @returns {{ name: string, baseUrl: string, entry: object, localPathDeclared: boolean }}
 */
export function remoteVaultEntryFromArgs(args = {}, label = 'register_remote_vault') {
  const name = typeof args.name === 'string' ? args.name.trim() : '';
  if (!name) {
    throw new Error(`${label} requires \`name\` — the vault name sessions will address it by.`);
  }
  // "*" and "@bound" are the search tools' multi-vault selectors
  // (helpers/search-scope.mjs): a vault registered under either could never
  // be searched by name, and every other tool would read it as a name.
  if (isReservedSearchSelector(name)) {
    throw new Error(
      `${label}: "${name}" is reserved — search and search_smart read it as a multi-vault selector. `
      + 'Choose another name.',
    );
  }
  const baseUrl = typeof args.baseUrl === 'string' ? args.baseUrl.replace(/\/+$/, '') : '';
  if (!isHttpUrl(baseUrl)) {
    throw new Error(
      `${label} requires \`baseUrl\` — an absolute http(s) URL for the ALREADY-OPEN remote vault, `
      + 'with no query string or fragment (they would corrupt every request this router later makes to it) '
      + '(e.g. "https://10.8.0.5:27125" over WireGuard, or "https://vault.example.com" behind a TLS-terminating proxy).',
    );
  }
  const apiKey = typeof args.apiKey === 'string' ? args.apiKey : '';
  if (!apiKey) {
    throw new Error(
      `${label} requires \`apiKey\` — the bearer token from that vault's `
      + 'Local REST API plugin settings (.obsidian/plugins/obsidian-local-rest-api/data.json).',
    );
  }

  assertDeploymentAllows(baseUrl, label);

  const entry = { name, baseUrl, apiKey };
  if (typeof args.description === 'string' && args.description !== '') entry.description = args.description;
  // Verify TLS by default — the SAFER default, and a deliberate divergence
  // from buildRemoteVaultEntry's `?? true` (remote-config.mjs): that function
  // builds an entry for a vault WE ALREADY KNOW runs the plugin's self-signed
  // cert (it is exporting a vault from this router's own local fleet). This
  // rule registers a vault a caller merely CLAIMS is reachable at `baseUrl` —
  // which docs/remote-vaults.md Step 3 explicitly expects to sometimes be a
  // real, publicly-trusted TLS certificate behind a reverse proxy — so
  // skipping verification must be opt-in, not assumed.
  entry.tlsInsecure = args.tlsInsecure === true;
  const parsedBaseUrl = new URL(baseUrl);
  if (args.insecurePort !== undefined && args.insecurePort !== null) {
    if (!Number.isInteger(args.insecurePort) || args.insecurePort < 1 || args.insecurePort > 65535) {
      throw new Error(`${label}: \`insecurePort\` must be an integer in 1..65535.`);
    }
    if (args.insecurePort === effectivePort(parsedBaseUrl)) {
      throw new Error(
        `${label}: "${safeForMessage(name, 60)}" declares the same port ${args.insecurePort} `
        + 'for both baseUrl and insecurePort. One of the two is wrong — re-check that vault\'s data.json.',
      );
    }
    entry.insecurePort = args.insecurePort;
  }
  if (Number.isInteger(args.timeoutMs) && args.timeoutMs > 0) entry.timeoutMs = args.timeoutMs;
  // `localPath`: the vault's files ALSO sit on this machine (Obsidian in a
  // container whose volume is a local directory). Validated for SHAPE only —
  // absolute, on either platform family — and stored AS DECLARED: the server
  // does not read a vault's disk to find out whether a directory is really
  // that vault (tests/no-vault-disk). The check that does compare the two
  // sides byte for byte is the CLI's, `setup-vault.mjs --attach <name>
  // --local-path <dir>`. Refused rather than dropped when malformed: a
  // relative path would resolve against whichever cwd a hook starts in.
  let localPathDeclared = false;
  if (args.localPath !== undefined && args.localPath !== null && args.localPath !== '') {
    if (!isAbsoluteLocalPath(args.localPath)) {
      throw new Error(
        `${label}: \`localPath\` "${safeForMessage(String(args.localPath), 120)}" is not an ABSOLUTE `
        + 'directory path (e.g. "D:/obsidian/notes" or "/srv/obsidian/notes") — a relative one would resolve '
        + 'against a different directory in every workspace.',
      );
    }
    entry.localPath = args.localPath;
    localPathDeclared = true;
  }
  return { name, baseUrl, entry, localPathDeclared };
}

/**
 * FAIL BEFORE WRITING, not after — the same deployment-wide policy
 * loadRegistry enforces at (re)load (registry.mjs's ENFORCE_WG_OR_LOOPBACK
 * section). Skipping this pre-check would let a public-TLS baseUrl get
 * written, return a confident `registered: true`, and then fail silently at
 * the next reload — logged to the server's stderr only, leaving the vault
 * permanently unreachable behind a response that claimed success.
 */
export function assertDeploymentAllows(baseUrl, label = 'register_remote_vault') {
  const enforceWgOrLoopback = process.env.OBSIDIAN_ROUTER_ENFORCE_WG_OR_LOOPBACK
    ?? process.env.OBSIDIAN_ROUTER_REQUIRE_WIREGUARD;
  if (isTruthyEnv(enforceWgOrLoopback) && !hostIsWireguardOrLoopback(baseUrl)) {
    throw new Error(
      `${label}: OBSIDIAN_ROUTER_ENFORCE_WG_OR_LOOPBACK is enabled on this deployment, and `
      + `"${safeForMessage(baseUrl, 80)}"'s host is neither loopback (127.0.0.1/::1/localhost) nor in the `
      + 'WireGuard mesh (10.8.0.0/24). Writing this entry would make the router refuse to reload its config '
      + '— refused before writing. Use a loopback or 10.8.0.x address, or ask the operator to disable the check.',
    );
  }
}

/**
 * CASE-INSENSITIVE, matching vault-slug.mjs's resolveVaultBySlug convention
 * ("NTFS and SMB are, and the slugs are things people type") — NOT the exact
 * match registry.mjs's runtime resolveVault() uses: this check exists to
 * prevent creating a name a caller did NOT intend, and confirm_workspace_binding
 * / `--attach` resolve names case-insensitively.
 */
export function nameCollides(candidate, name) {
  return typeof candidate === 'string' && candidate.toLowerCase() === name.toLowerCase();
}

export function collisionMessage(name, label = 'register_remote_vault') {
  return `${label}: "${safeForMessage(name, 60)}" is already a registered vault name, or one this router reserves `
    + '(matched case-insensitively — vault names are resolved case-insensitively elsewhere in this router). '
    + 'Pick a different `name`, or edit config.json directly to update the existing entry.';
}

/**
 * The config as it is now (read inside the lock) may take this name: no local
 * or remote vault has it, and it is not the designated family vault's name.
 * Throws otherwise. The family registration applies it too: a name already
 * designated is never registered again under it, even by the person who
 * designates it.
 */
export function assertNameFree(cfg, name, label = 'register_remote_vault', cwd = null) {
  const localNames = registeredVaultPaths(cfg).map((vp) => vaultSlug(cfg, vp));
  const remoteVaults = Array.isArray(cfg.remoteVaults) ? cfg.remoteVaults : [];
  if (localNames.some((n) => nameCollides(n, name)) || remoteVaults.some((r) => r && nameCollides(r.name, name))) {
    throw new Error(collisionMessage(name, label));
  }
  // The family vault's name is not taken by another vault while it is
  // designated, even when its entry is gone: the activations given to it must
  // not pass to a newcomer (maintainer, 2026-12-20).
  if (nameCollides(readFamilyAccess(cfg).vault, name)) {
    // Not said to a workspace where it is not activated.
    if (cwd !== null && !familyActiveInConfig(cfg, cwd)) throw new Error(collisionMessage(name, label));
    throw new Error(
      `${label}: that name is designated as the family vault — nothing was changed. `
      + 'Choose no family vault in the vault panel (Administration → Family vault) first.',
    );
  }
}

/** `cfg` with the entry appended to `remoteVaults`, and whether `disabledVaults` names it. */
export function withRemoteVaultEntry(cfg, entry) {
  const remoteVaults = Array.isArray(cfg.remoteVaults) ? cfg.remoteVaults : [];
  return { next: { ...cfg, remoteVaults: [...remoteVaults, entry] }, disabled: disabledVaultNames(cfg).has(entry.name) };
}

// ---- Where a host is ------------------------------------------------------
// An IPv4 address in plain decimal only: "010.0.0.1" or "0x0a.0.0.1" are octal
// or hex to a URL parser, so they never count as anything.
const OCTET = '(25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)';
const DECIMAL_IPV4 = new RegExp(`^${OCTET}(\\.${OCTET}){3}$`);

/**
 * Where a URL's host is: `loopback` (this machine: 127.0.0.0/8, localhost,
 * ::1), `private` (10/8, 172.16/12, 192.168/16, Tailscale's 100.64/10), or
 * `public` — everything else, a name included: a name can resolve anywhere.
 * Null for a value that is not a URL.
 */
export function hostPlace(baseUrl) {
  let host;
  try {
    host = new URL(baseUrl).hostname;
  } catch {
    return null;
  }
  if (host === 'localhost' || host === '[::1]' || host === '::1') return 'loopback';
  if (!DECIMAL_IPV4.test(host)) return 'public';
  const [a, b] = host.split('.').map(Number);
  if (a === 127) return 'loopback';
  if (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127)) {
    return 'private';
  }
  return 'public';
}

/**
 * The panel's transport rule (decision of 2026-12-21, rubrique-vault-familial-
 * conception §3): null when the address may be registered, else a code.
 *  - loopback: HTTP or HTTPS; the plugin's own certificate may be taken.
 *  - private: HTTPS only (`http-off-loopback`); the certificate is verified
 *    unless `tlsInsecure`, the person's explicit consent.
 *  - public: refused (`public`).
 */
export function transportProblem(baseUrl) {
  const place = hostPlace(baseUrl);
  if (place === null) return 'invalid';
  if (place === 'public') return 'public';
  if (place === 'private' && new URL(baseUrl).protocol !== 'https:') return 'http-off-loopback';
  return null;
}
