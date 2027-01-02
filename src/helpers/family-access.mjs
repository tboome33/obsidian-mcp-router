/**
 * THE FAMILY VAULT'S OWN ROUTE — one vault, never reachable by default.
 *
 * A family vault holds notes about the members of a household. The user's
 * decision (roadmap router-ux-improvements §5.6, 2026-12-20) is that it is
 * NOT an open vault and not an ordinary bound vault either: it is reached in
 * two steps, and only in two steps.
 *
 *   1. The router-wide option `allowWorkspaceActivation` is on. It is shown in
 *      the panel's Administration tab and starts OFF.
 *   2. THIS workspace activated the family vault (its canonical key is in
 *      `activeWorkspaces`).
 *
 * Nothing else grants it: not `openVaults`, not a workspace binding naming it
 * (primary or secondary), not a session whose cwd is the vault folder itself,
 * not `vaultReach` being inactive. The rule is evaluated BEFORE every other
 * route, in `isVaultReachable` (the router) and in `detectVaultContext` (the
 * hooks) — the two single points every vault access already goes through.
 *
 * Turning the option off SUSPENDS the activations without erasing them:
 * turning it back on restores every workspace that had activated the vault
 * (the user's choice, 2026-12-20, "c'est plus simple").
 *
 * An activation belongs to ONE directory, by its exact canonical key. It is
 * never inherited — not by a git worktree of an activated checkout, not by a
 * sub-folder — unlike a workspace binding, which a worktree does inherit.
 *
 * Stored in the router config as:
 *
 *   "familyAccess": {
 *     "vault": "<router name of the family vault>",
 *     "allowWorkspaceActivation": false,
 *     "activeWorkspaces": ["<canonical workspace key>", ...],
 *     "sessionJournal": true      (only when turned on; absent means off)
 *   }
 *
 * `sessionJournal` is about the hooks' session journal alone, which copies
 * people's requests into the vault: in the family vault it is OFF even
 * where that vault is active, unless this is exactly `true` (the user's
 * decision, 2026-12-23). It grants no access to the vault.
 *
 * The classification (`vault`) lives on the router side, so a family vault
 * stays protected while it is offline or while its conventions file cannot
 * be read. Every doubt answers "not active": a malformed block keeps the
 * vault name it can read and drops the rest.
 *
 * This is HYGIENE, like the rest of vault reachability (see vault-reach.mjs):
 * it keeps the router, its tools and its hooks away from the family vault. It
 * does not stop anyone with access to the disk from opening the folder.
 *
 * No MCP tool writes this block. It is changed only by
 * `scripts/family-access.mjs`, which the vault panel runs on the user's click,
 * so a model cannot grant itself access through a tool call.
 *
 * I/O-free: the hooks import it on a checkout with no node_modules.
 */

import fs from 'node:fs';
import path from 'node:path';
import { canonicalWorkspaceKey } from './workspace-key.mjs';
import { registeredVaultPaths, resolveVaultBySlug, remoteVaultLocalPath, isAbsoluteLocalPath, vaultSlug, vaultRecordsOf, openVaultEntries } from './vault-slug.mjs';
import { placeOf } from './network-folder.mjs';
import { normalizePathForCompare } from './vault-path-identity.mjs';
import { portEntryOf } from './port-registry.mjs';
import { isFullPath } from './panel-launch.mjs';

export const FAMILY_ACCESS_KEY = 'familyAccess';

// A refused change, by these transforms: its message is written here and
// quotes no config text, so a caller may show it as it is.
export const FAMILY_REFUSAL_CODE = 'EFAMILYACCESS';
function refusal(message) {
  const err = new Error(message);
  err.code = FAMILY_REFUSAL_CODE;
  return err;
}

const EMPTY = Object.freeze({
  vault: null,
  allowWorkspaceActivation: false,
  activeWorkspaces: Object.freeze([]),
  sessionJournal: false,
});

function isName(v) {
  return typeof v === 'string' && v !== '' && !v.includes('\0');
}

/**
 * The config's `familyAccess` block, in a known shape.
 *
 * @param {unknown} cfg the parsed router config
 * @returns {{ vault: string|null, allowWorkspaceActivation: boolean, activeWorkspaces: string[], sessionJournal: boolean }}
 */
export function readFamilyAccess(cfg) {
  const raw = cfg && typeof cfg === 'object' ? cfg[FAMILY_ACCESS_KEY] : undefined;
  if (raw === undefined) return EMPTY;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return Object.freeze({ ...EMPTY, invalid: true });
  const vault = isName(raw.vault) ? raw.vault : null;
  const active = Array.isArray(raw.activeWorkspaces)
    ? [...new Set(raw.activeWorkspaces.filter(isName))]
    : [];
  return Object.freeze({
    vault,
    // Exactly `true`: a string "true" or a 1 written by hand is not consent.
    allowWorkspaceActivation: raw.allowWorkspaceActivation === true,
    activeWorkspaces: Object.freeze(active),
    sessionJournal: raw.sessionJournal === true,
    // A malformed block keeps its readable vault name, so that vault stays
    // CLASSIFIED family and closed; it grants nothing until it is rewritten
    // (familyActiveFor vetoes on this flag).
    invalid: familyAccessMalformed(cfg),
  });
}

/**
 * The family vault's router name, from a live registry (or any object that
 * carries a `familyAccess` read by `readFamilyAccess`).
 *
 * @param {{ familyAccess?: { vault?: string|null } }|null|undefined} registry
 * @returns {string|null}
 */
export function familyVaultName(registry) {
  const name = registry && registry.familyAccess && registry.familyAccess.vault;
  return isName(name) ? name : null;
}

// What makes two registry entries the same vault: its folder, or its REST
// address. A vault served under two names (a local entry and a VAULT_* or
// remote one, say) is one vault, and the family vault's protection follows the
// vault, not the name (review, 2026-12-20). A port collision can make an
// unrelated vault match too: that errs on the closed side, and a collision is
// already reported as an error in list_vaults.
// A folder's keys: as written, and as the file system resolves it (a junction
// or a symlink to the family folder is the family folder). Codex, 2026-12-20.
// `resolve: false` keeps the written form only and touches no disk: for a
// display that must not wait on another vault's folder (Codex, 2026-12-21).
export function pathKeys(p, { resolve = true } = {}) {
  if (typeof p !== 'string' || p === '') return [];
  const keys = new Set([`path:${normalizePathForCompare(path.resolve(p))}`]);
  if (!resolve) return [...keys];
  try {
    keys.add(`path:${normalizePathForCompare(fs.realpathSync.native(p))}`);
  } catch {
    // absent or unreadable: the written form is all there is
  }
  return [...keys];
}

// A folder compared with another one. Windows resolves a network folder to its
// share's address, never to a folder of this computer: beside a folder that is
// really on this computer, the network one keeps its written form, and its
// drive, which may be away, is not waited for. In any doubt (the other one
// could not be resolved, is on the network too, or its place is not known) both
// are resolved, as they always were. What this leaves out: a link ON the share
// that leads back to this computer's own disk, which Windows does not follow
// unless an administrator turned that on (R2L symbolic links).
//
// `beside(folders)` answers the keys of any folder compared with those;
// they are looked up once, and only where a network folder is met.
const beside = (folders) => {
  const isHere = (p) => {
    try { return placeOf(p) === 'here' && placeOf(fs.realpathSync.native(p)) === 'here'; } catch { return false; }
  };
  let areHere = null;
  return (p) => pathKeys(p, { resolve: !(placeOf(p) === 'network' && (areHere ??= folders().every(isHere))) });
};

// A REST address's key, as the URL parser reads it: scheme and host folded,
// the default port dropped (`https://x` and `https://x:443` are one address),
// a trailing slash dropped. The usual names of this computer are one address
// (127.0.0.2 is another one: a second server may listen there). An address the
// parser refuses keeps its folded text.
const THIS_COMPUTER = /^(localhost\.?|\[::1\]|\[::ffff:7f00:1\]|127\.0\.0\.1)$/i;
function urlKey(u) {
  if (typeof u !== 'string' || u === '') return null;
  try {
    const url = new URL(u);
    const host = THIS_COMPUTER.test(url.hostname) ? `127.0.0.1${url.port && `:${url.port}`}` : url.host;
    return `url:${url.protocol}//${host}${url.pathname.replace(/\/+$/, '')}`.toLowerCase();
  } catch {
    return `url:${u.replace(/\/+$/, '').toLowerCase()}`;
  }
}

/**
 * A registry entry's folder keys: its local path and, for a remote vault whose
 * files also sit here, its declared local folder. Compared only, never read.
 *
 * @param {{ path?: string, diskPath?: string }|null|undefined} entry
 */
export function vaultFolderKeys(entry, how) {
  return entry ? [...pathKeys(entry.path, how), ...pathKeys(entry.diskPath, how)] : [];
}

function identityKeys(entry, how) {
  if (!entry) return [];
  const keys = vaultFolderKeys(entry, how);
  const url = urlKey(entry.baseUrl);
  if (url) keys.push(url);
  if (entry.type === 'local' && entry.insecurePort && entry.httpEnabled !== false) keys.push(ownHttpKey(entry.insecurePort));
  return keys;
}

// A LOCAL vault's http port serves the same notes as its https one, so a remote
// entry written with it is that vault. But many vaults keep the same http
// number, often switched off: between two local vaults it says nothing. So a
// local vault's own http port has a kind of its own, and only `asFamilyKeys`,
// on the family's side of the comparison, puts it against a remote address.
// It comes from vaults read on disk only: the config also keeps the number of a
// port that moved or was switched off, and that must not close another vault.
const OWN_HTTP = 'own-http:';
const ownHttpKey = (port) => OWN_HTTP + portKey('http', port);
// The key of a port of this computer: compared, never dialled.
const portKey = (scheme, port) => urlKey(`${scheme}://127.0.0.1:${port}`);

/** The family vault's keys, as the other vaults' keys are to be compared with. */
function asFamilyKeys(keys) {
  const out = new Set();
  for (const k of keys) {
    if (k.startsWith(OWN_HTTP)) { out.add(k.slice(OWN_HTTP.length)); continue; }
    out.add(k);
    if (k.startsWith('url:http://')) out.add(OWN_HTTP + k);
  }
  return out;
}

/**
 * Is `vaultName` the family vault — by its name, or as another registry name
 * of the same vault (same folder or same REST address)?
 *
 * @param {string} vaultName
 * @param {{ familyAccess?: object, vaults?: Array<{ name?: string, path?: string, baseUrl?: string }> }|null|undefined} registry
 * @returns {boolean}
 */
export function isFamilyVault(vaultName, registry) {
  const family = familyVaultName(registry);
  if (family === null) return false;
  if (vaultName === family) return true;
  // Another name of it, recognised when the registry was built (filtered or
  // disabled entries included).
  const aliases = registry.familyAccess && Array.isArray(registry.familyAccess.aliases) ? registry.familyAccess.aliases : [];
  if (aliases.includes(vaultName)) return true;
  const vaults = registry && Array.isArray(registry.vaults) ? registry.vaults : [];
  // The family vault's keys from the loaded entries AND from the config
  // (`familyAccess.keys`, see familyAccessForRegistry): a family entry that is
  // disabled or filtered out of this registry still marks its other names.
  const fromConfig = Array.isArray(registry.familyAccess.keys) ? registry.familyAccess.keys : [];
  const familyKeys = new Set([...fromConfig, ...asFamilyKeys(vaults.filter((v) => v && v.name === family).flatMap(identityKeys))]);
  if (familyKeys.size === 0) return false;
  return vaults.some((v) => v && v.name === vaultName && identityKeys(v).some((k) => familyKeys.has(k)));
}

/**
 * Is the config's `familyAccess` block present but not in the shape the
 * script writes? Reported by the panel, never repaired in silence. While it
 * is malformed, `readFamilyAccess` keeps what it can read and every doubt
 * answers "not active".
 *
 * @param {unknown} cfg
 * @returns {boolean}
 */
export function familyAccessMalformed(cfg) {
  const raw = cfg && typeof cfg === 'object' ? cfg[FAMILY_ACCESS_KEY] : undefined;
  if (raw === undefined) return false;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return true;
  return !(raw.vault === null || isName(raw.vault))
    || typeof raw.allowWorkspaceActivation !== 'boolean'
    || !Array.isArray(raw.activeWorkspaces)
    || !raw.activeWorkspaces.every(isName);
  // `sessionJournal` is not judged here: a wrong value there means the journal
  // is off, and must not close the vault itself (Codex, 2026-12-23).
}

/**
 * Is the family vault active for the workspace `key` under `access`?
 *
 * @param {{ allowWorkspaceActivation?: boolean, activeWorkspaces?: string[] }|null|undefined} access
 * @param {string|null|undefined} key a canonical workspace key
 * @returns {boolean}
 */
export function familyActiveFor(access, key) {
  if (!access || access.invalid === true || access.allowWorkspaceActivation !== true) return false;
  if (!isName(key)) return false;
  return Array.isArray(access.activeWorkspaces) && access.activeWorkspaces.includes(key);
}

/**
 * Is the family vault active in THIS session? Reads the registry's own
 * `workspaceKey` — the key `workspaceBindings` is indexed by — never a second
 * derivation from `process.cwd()`.
 *
 * @param {{ familyAccess?: object, workspaceKey?: string|null }|null|undefined} registry
 * @returns {boolean}
 */
export function familyActiveHere(registry) {
  return familyActiveFor(registry && registry.familyAccess, registry && registry.workspaceKey);
}

/** Whether `name` is the family vault, or another name of it, in a session where it is not active: never said. */
export function hiddenRegistryName(name, registry) {
  return typeof name === 'string' && !familyActiveHere(registry) && isFamilyVault(name, registry);
}

/**
 * The hooks' form of the same question, from a parsed config and a cwd.
 *
 * @param {unknown} cfg
 * @param {string} cwd
 * @returns {boolean}
 */
export function familyActiveInConfig(cfg, cwd) {
  return familyActiveFor(readFamilyAccess(cfg), canonicalWorkspaceKey(cwd));
}

/**
 * THE HOOKS' QUESTION: is `vaultName`, or the folder `dirPath`, the family
 * vault while it is NOT active for `cwd`? No hook reads or writes it from a
 * workspace that has not activated it — not even when the cwd IS its folder.
 *
 * @param {object|null} cfg the parsed router config
 * @param {string} cwd
 * @param {{ vaultName?: string|null, dirPath?: string|null }} target
 * @returns {boolean}
 */
export function familyVaultBlocked(cfg, cwd, target = {}) {
  return familyTargetClosed(cfg, target, familyActiveInConfig(cfg, cwd));
}

/**
 * THE SESSION JOURNAL'S QUESTION: is `vaultName`, or the folder `dirPath`,
 * the family vault while its session journal is off? Asked whatever the
 * activation: an active family vault takes no journal either, until the
 * person turns it on in the Administration tab.
 *
 * @param {object|null} cfg the parsed router config
 * @param {{ vaultName?: string|null, dirPath?: string|null }} target
 * @returns {boolean}
 */
export function familyJournalOff(cfg, target = {}) {
  const access = readFamilyAccess(cfg);
  if (access.sessionJournal && !access.invalid) return false;
  // "Closed where nothing is active" is exactly "is the family vault".
  return familyTargetClosed(cfg, target, false);
}

// Is the target the family vault, and closed given `active`?
function familyTargetClosed(cfg, { vaultName = null, dirPath = null }, active) {
  const family = readFamilyAccess(cfg).vault;
  if (!family) return false;
  // The exact family name: open only where active.
  if (vaultName === family) return !active;
  // Another name for the same vault (folder or REST address): CLASSIFIED
  // family, so closed whatever the activation, which opens the exact name
  // alone, as vault-reach.mjs does.
  if (isName(vaultName) && isFamilyInConfig(cfg, vaultName)) return true;
  if (isFamilyFolder(cfg, dirPath)) return isName(vaultName) ? true : !active;
  // A folder registered under another name that is the family vault by its
  // REST address: closed too, alone (the hooks that walk every folder) or with
  // a name, which may be a former one an open journal still holds (Codex,
  // 2026-12-23).
  if (typeof dirPath === 'string' && dirPath !== '') {
    let slug = null;
    // Matched by folder identity, not by spelling: a trailing separator or a
    // link is the same folder.
    const wanted = new Set(pathKeys(dirPath));
    const keysOf = beside(() => [dirPath]);
    let folders = [];
    let registered = [];
    try { registered = registeredVaultPaths(cfg); } catch { registered = []; }
    // One folder that cannot be compared is skipped alone; the matches of
    // the others stand.
    folders = registered.filter((vp) => {
      try { return keysOf(vp).some((k) => wanted.has(k)); } catch { return false; }
    });
    for (const vp of folders) {
      let slug = null;
      try { slug = vaultSlug(cfg, vp); } catch { slug = null; }
      if (isName(slug) && slug !== family && isFamilyInConfig(cfg, slug)) return true;
    }
    // The same for a remote entry's local folder, disabled entries included:
    // it may share only its REST address with the family vault (Codex,
    // 2026-12-23).
    for (const r of Array.isArray(cfg.remoteVaults) ? cfg.remoteVaults : []) {
      if (!r || !isName(r.name) || r.name === family || !isAbsoluteLike(r.localPath)) continue;
      if (keysOf(r.localPath).some((k) => wanted.has(k)) && isFamilyInConfig(cfg, r.name)) return true;
    }
  }
  return false;
}

// A config's identity keys for the vault NAMED `name`: its folders and its
// REST addresses, by the same two keys as `identityKeys` on a registry entry.
// A local vault's address is the one the router dials, https://127.0.0.1:<port>
// from the registry (the router may prefer the port on disk; a drift there is
// reported by the router itself).
// `foreignAsWritten`: a folder written for another system is not resolved, which
// would give it the drive this process started on.
// `folderKeysOf`: how a folder's keys are read; `beside` gives another way.
// `foldersOf` below lists the same folders.
function configIdentityKeys(cfg, name, how) {
  return isName(name) ? configKeysByName(cfg, how, name).get(name) ?? new Set() : new Set();
}

// The same for every name of the config, or for `only` one: each folder is looked at once.
function configKeysByName(cfg, { resolve = true, foreignAsWritten = false, folderKeysOf = (p) => pathKeys(p, { resolve }) } = {}, only = null) {
  const byName = new Map();
  if (!cfg) return byName;
  const isWanted = (name) => isName(name) && (only === null || name === only);
  const keysOf = (name) => byName.get(name) ?? byName.set(name, new Set()).get(name);
  const folderKeys = (p) => (foreignAsWritten ? writtenFolderKeys(p) : folderKeysOf(p));
  for (const folder of registeredVaultPaths(cfg)) {
    const name = vaultSlug(cfg, folder);
    if (!isWanted(name)) continue;
    for (const k of folderKeys(folder)) keysOf(name).add(k);
    let ports = {};
    try { ports = portEntryOf(cfg, folder); } catch { ports = {}; }
    if (ports.https) keysOf(name).add(portKey('https', ports.https));
  }
  // Remote entries by name, DISABLED ONES INCLUDED: for the family vault the
  // keys close its other names, and a disabled family entry still says which
  // folder and address are the family's.
  for (const r of Array.isArray(cfg.remoteVaults) ? cfg.remoteVaults : []) {
    if (!r || !isWanted(r.name)) continue;
    const keys = keysOf(r.name);
    if (isAbsoluteLike(r.localPath)) for (const k of folderKeys(r.localPath)) keys.add(k);
    const url = urlKey(r.baseUrl);
    if (url) keys.add(url);
  }
  return byName;
}

/**
 * What else the family vault answers to: another name of it brings its own
 * folder and ports, by which a third name is recognised, then a fourth, until
 * no more is found. `keys` grows with each of them, by the family's own rule:
 * an address written for a remote entry is also a local vault's http port. Not
 * where a local vault is already known to answer there: a second one that keeps
 * the same number is another vault.
 *
 * @param {Set<string>} keys the family's, from `asFamilyKeys`
 * @param {{ name: string, keys: readonly string[] }[]} candidates none of them the family's own name
 * @returns {{ name: string, keys: readonly string[] }[]}
 */
function otherNamesOf(keys, candidates) {
  const all = [];
  let rest = candidates;
  for (let found = null; found === null || found.length > 0;) {
    found = rest.filter((c) => c.keys.some((k) => keys.has(k)));
    rest = rest.filter((c) => !found.includes(c));
    all.push(...found);
    const brought = found.flatMap((c) => c.keys);
    // The local ports first, whatever the order of the entries.
    for (const k of brought) if (k.startsWith(OWN_HTTP)) keys.add(k.slice(OWN_HTTP.length));
    const known = new Set(keys);
    for (const k of brought) if (!k.startsWith(OWN_HTTP) && !known.has(k)) for (const more of asFamilyKeys([k])) keys.add(more);
  }
  return all;
}

/**
 * What says that `name` is still the same vault, as the config writes it: its
 * folder and its own id, or its remote address. No disk is read. A local
 * vault's port is left out: it may move while the vault stays the same.
 *
 * @returns {string[]} sorted; empty when no vault has that name
 */
export function vaultIdentityKeysInConfig(cfg, name) {
  const folders = new Set(registeredVaultPaths(cfg).filter((vp) => vaultSlug(cfg, vp) === name));
  const keys = new Set([...folders].flatMap(writtenFolderKeys));
  for (const r of vaultRecordsOf(cfg) ?? []) if (folders.has(r.path)) keys.add(`id:${r.vaultId}`);
  for (const r of Array.isArray(cfg?.remoteVaults) ? cfg.remoteVaults : []) {
    if (r?.name !== name) continue;
    if (isAbsoluteLocalPath(r.localPath)) for (const k of writtenFolderKeys(r.localPath)) keys.add(k);
    const url = exactAddress(r.baseUrl);
    if (url) keys.add(url);
  }
  return [...keys].sort();
}

// A folder's key without the disk and without this process's own folder: one
// written for another system stays as written.
function writtenFolderKeys(p) {
  return isFullPath(p) ? pathKeys(p, { resolve: false }) : [`path:${p}`];
}

// A REST address as it is dialled. `urlKey` folds the case of the whole
// address, which errs on the closed side when it looks for another name of the
// family vault; here two paths that differ by case are two vaults.
function exactAddress(u) {
  if (typeof u !== 'string' || u === '') return null;
  try {
    const url = new URL(u);
    return `url:${url.protocol}//${url.host}${url.pathname.replace(/\/+$/, '')}${url.search}`;
  } catch {
    return `url:${u}`;
  }
}

/**
 * The family vault's other names as the config alone tells them, from one to
 * the next. No disk is read, so a linked folder is not seen here.
 *
 * @returns {Set<string>}
 */
export function familyNamesFromConfig(cfg) {
  const { vault: family } = readFamilyAccess(cfg);
  if (family === null) return new Set();
  const byName = configKeysByName(cfg, { resolve: false, foreignAsWritten: true });
  const keys = asFamilyKeys(byName.get(family) ?? []);
  return new Set(otherNamesOf(keys, [...byName].filter(([name]) => name !== family).map(([name, ks]) => ({ name, keys: [...ks] }))).map((c) => c.name));
}

/** Is `name` the family vault, or one of those? For a list, take the names once. */
export function sharesFamilyKeysInConfig(cfg, name) {
  return isName(name) && (name === readFamilyAccess(cfg).vault || familyNamesFromConfig(cfg).has(name));
}

function isAbsoluteLike(p) {
  return typeof p === 'string' && p !== '' && path.isAbsolute(p);
}

/**
 * The registry's `familyAccess`: the block as `readFamilyAccess` reads it,
 * plus `keys`, the family vault's folders and addresses as the CONFIG gives
 * them, whatever the loader kept (a disabled or whitelisted-out family entry
 * still marks a second name of it). Codex, 2026-12-20.
 *
 * @param {unknown} cfg
 * @param {readonly object[]} [candidates]
 * @param {{ resolve?: boolean }} [how] `resolve: false`: no folder is looked at
 */
export function familyAccessForRegistry(cfg, candidates, how) {
  const access = readFamilyAccess(cfg);
  const family = access.vault;
  const none = Object.freeze([]);
  if (!family) return Object.freeze({ ...access, keys: none, aliases: none, aliasFolderKeys: none });
  const list = Array.isArray(candidates) ? candidates.filter((c) => c && isName(c.name) && Array.isArray(c.keys)) : [];
  // The family's identity: from its LOADED descriptor when there is one (its
  // effective ports, a VAULT_* entry), captured before any filtering; from the
  // config only when no descriptor was built (a disabled entry). A stale
  // configured port must not close an unrelated vault (Codex, round 2).
  const own = list.filter((c) => c.name === family);
  const aliases = new Set();
  const aliasFolderKeys = new Set();
  // A name the config knows that no descriptor carries (disabled, filtered
  // before loading): classified from the config, and it leads to others too.
  const built = new Set(list.map((c) => c.name));
  // So is a name several entries share: the one turned off has no descriptor, and the other hides it.
  // Shared with a vault of this computer too. What is added then is what the entries give, never the port kept for a loaded vault.
  const entries = { remoteVaults: Array.isArray(cfg?.remoteVaults) ? cfg.remoteVaults : [] };
  const inFolders = { ...cfg, remoteVaults: [] };
  const written = [...entries.remoteVaults.map((r) => r?.name), ...configVaultNames(inFolders)];
  const isShared = (n) => written.indexOf(n) !== written.lastIndexOf(n);
  const writtenKeys = (n, isLoaded) => configIdentityKeys(isLoaded ? entries : cfg, n, how);
  // The family's own name written several times: the entry turned off says what is the family's too.
  const keys = asFamilyKeys([...own.flatMap((c) => c.keys), ...(own.length === 0 || isShared(family) ? writtenKeys(family, own.length > 0) : [])]);
  const unbuilt = [...configVaultNames(cfg)].filter((n) => n !== family && (!built.has(n) || isShared(n)));
  // One name is one candidate: found by what one entry says, it leads on by what the others say.
  const keysOf = new Map();
  for (const c of [...list.filter((one) => one.name !== family), ...unbuilt.map((n) => ({ name: n, keys: [...writtenKeys(n, built.has(n))] }))]) {
    keysOf.set(c.name, new Set([...(keysOf.get(c.name) ?? []), ...c.keys]));
  }
  const others = [...keysOf].map(([name, ks]) => ({ name, keys: [...ks] }));
  for (const c of otherNamesOf(keys, others)) {
    aliases.add(c.name);
    for (const k of c.keys) if (k.startsWith('path:')) aliasFolderKeys.add(k);
  }
  return Object.freeze({
    ...access,
    keys: Object.freeze([...keys]),
    aliases: Object.freeze([...aliases]),
    aliasFolderKeys: Object.freeze([...aliasFolderKeys]),
  });
}

/**
 * Every registry descriptor's name and identity keys, for
 * familyAccessForRegistry: taken BEFORE the registry filters its vaults, and
 * holding no credential.
 *
 * @param {Array<object>} vaults
 * @param {{ resolve?: boolean }} [how]
 */
export function familyIdentityCandidates(vaults, how) {
  return Object.freeze((Array.isArray(vaults) ? vaults : [])
    .filter((v) => v && isName(v.name))
    .map((v) => Object.freeze({ name: v.name, keys: Object.freeze(identityKeys(v, how)) })));
}

/**
 * The same for one local vault, from the ports it uses: for a vault that is not
 * loaded (disabled), or a script that loads none.
 *
 * @param {{ name: string, folder: string, https: number|null, http: number|null }} vault
 *   `http`: null when that port is known to be switched off
 */
export function localFamilyCandidate({ name, folder, https, http }, how) {
  return Object.freeze({
    name,
    keys: Object.freeze([...pathKeys(folder, how), ...(https ? [portKey('https', https)] : []), ...(http ? [ownHttpKey(http)] : [])]),
  });
}

function configVaultNames(cfg) {
  const names = new Set();
  try {
    for (const vp of registeredVaultPaths(cfg)) {
      const slug = vaultSlug(cfg, vp);
      if (isName(slug)) names.add(slug);
    }
  } catch {
    // an unreadable registry section names nothing
  }
  for (const r of Array.isArray(cfg && cfg.remoteVaults) ? cfg.remoteVaults : []) {
    if (r && isName(r.name)) names.add(r.name);
  }
  return names;
}

/**
 * Is the vault named `name` the config's family vault — its name, or another
 * name sharing its folder or REST address? The hooks' and the script's form of
 * `isFamilyVault`, from a config instead of a live registry. Classification
 * only: it closes, it never grants.
 *
 * @param {object|null} cfg
 * @param {string} name
 * @returns {boolean}
 */
export function isFamilyInConfig(cfg, name) {
  const family = readFamilyAccess(cfg).vault;
  if (!family || !isName(name)) return false;
  if (name === family) return true;
  // Each side's folders are compared with the other's.
  const familyKeys = configIdentityKeys(cfg, family, { folderKeysOf: beside(() => foldersOf(cfg, name)) });
  if (familyKeys.size === 0) return false;
  for (const k of configIdentityKeys(cfg, name, { folderKeysOf: beside(() => foldersOf(cfg, family)) })) if (familyKeys.has(k)) return true;
  // Or by a third name, as the config tells it: the other folders are not looked at.
  return familyNamesFromConfig(cfg).has(name);
}

// The folders the config gives the vault NAMED `name`.
function foldersOf(cfg, name) {
  return [
    ...registeredVaultPaths(cfg).filter((vp) => vaultSlug(cfg, vp) === name),
    ...(Array.isArray(cfg.remoteVaults) ? cfg.remoteVaults : []).filter((r) => r?.name === name && isAbsoluteLike(r.localPath)).map((r) => r.localPath),
  ];
}

/**
 * The family vault's name and every other name of it, for a DISPLAY (the
 * panel's status). Only the family vault's own folders are resolved on disk;
 * the other vaults are compared as the config writes them. So reading the
 * status never waits on another vault's folder (a slow or absent mount), at
 * one cost: a name whose folder is a junction to the family folder, written
 * differently, is not recognised here. That is display only: `withOpenVault`
 * and the access rule keep the full check (isFamilyInConfig), so such a name
 * is still refused as an open vault and still closed — when its folder
 * resolves. A junction that cannot be resolved keeps its written form there
 * too; that limit predates this helper (Codex, 2026-12-22).
 *
 * @param {object|null} cfg
 * @param {Iterable<string>} names
 * @returns {string[]} sorted
 */
export function familyNamesInConfig(cfg, names) {
  const family = readFamilyAccess(cfg).vault;
  if (!family) return [];
  // Computed at the first other name only: a config whose only name is the
  // family vault resolves nothing (Codex, 2026-12-22).
  let familyKeys = null;
  // Those told by a third name, from the config alone.
  const others = familyNamesFromConfig(cfg);
  const out = [];
  for (const n of names) {
    if (!isName(n)) continue;
    if (n === family || others.has(n)) { out.push(n); continue; }
    if (familyKeys === null) familyKeys = configIdentityKeys(cfg, family);
    if (familyKeys.size === 0) continue;
    for (const k of configIdentityKeys(cfg, n, { resolve: false })) {
      if (familyKeys.has(k)) { out.push(n); break; }
    }
  }
  return out.sort();
}

/**
 * Is `dirPath` a folder the config gives the family vault, whatever the
 * activation? The classification half of the rule, for a caller that holds a
 * folder and must not open it under a name other than the family one.
 *
 * @param {object|null} cfg
 * @param {string|null|undefined} dirPath
 * @returns {boolean}
 */
export function isFamilyFolder(cfg, dirPath) {
  const family = readFamilyAccess(cfg).vault;
  if (!family || typeof dirPath !== 'string' || dirPath === '') return false;
  // The family's folders as the config gives them (by the exact slug, never
  // the resolver's case-folded fallback, plus a remote entry's local path,
  // disabled or not), each as written AND as the file system resolves it.
  const wanted = pathKeys(dirPath);
  const keysOf = beside(() => [dirPath]);
  const familyKeys = new Set([...configIdentityKeys(cfg, family, { folderKeysOf: keysOf })].filter((k) => k.startsWith('path:')));
  let resolved = null;
  try { resolved = resolveVaultBySlug(cfg, family); } catch { resolved = null; }
  for (const k of keysOf(resolved)) familyKeys.add(k);
  return wanted.some((k) => familyKeys.has(k));
}

/**
 * THE HOOKS' QUESTION FOR A NAME: is the vault `name`, or the folder it
 * resolves to, the family vault while it is not active for `cwd`? A hook that
 * goes from a name to a folder asks this, never the name alone, so a second
 * name for the family vault's folder is closed with it.
 *
 * @param {object|null} cfg
 * @param {string} cwd
 * @param {string} name
 * @returns {boolean}
 */
export function familyNameBlocked(cfg, cwd, name) {
  if (familyVaultBlocked(cfg, cwd, { vaultName: name })) return true;
  const family = readFamilyAccess(cfg).vault;
  if (!family || name === family) return false;
  // The folder the hooks' own resolver gives the name (it may fold case).
  let dir = null;
  try {
    dir = resolveVaultBySlug(cfg, name) || remoteVaultLocalPath(cfg, name);
  } catch {
    dir = null;
  }
  // Another name for the family folder: closed whatever the activation, which
  // opens the exact family name alone (as vault-reach.mjs does).
  return dir ? isFamilyFolder(cfg, dir) : false;
}

/**
 * A list of vault folders without the family vault's, when it is not active
 * for `cwd`. For the hooks that walk every registered vault.
 *
 * @param {object|null} cfg
 * @param {string} cwd
 * @param {string[]} paths
 * @returns {string[]}
 */
export function withoutBlockedFamilyPaths(cfg, cwd, paths) {
  return paths.filter((p) => !familyVaultBlocked(cfg, cwd, { dirPath: p }));
}

// ---------------------------------------------------------------------------
// Pure transforms, for `updateConfigBindings`. Each returns the SAME object
// when nothing changes (that writer's "no change, no write" rule) and a new
// one otherwise. None of them touches any other key.
// ---------------------------------------------------------------------------

function withBlock(cfg, next) {
  const current = readFamilyAccess(cfg);
  if (current.vault === next.vault
    && current.allowWorkspaceActivation === next.allowWorkspaceActivation
    && current.activeWorkspaces.length === next.activeWorkspaces.length
    && current.activeWorkspaces.every((k, i) => k === next.activeWorkspaces[i])
    && current.sessionJournal === (next.sessionJournal === true)
    && cfg[FAMILY_ACCESS_KEY] && typeof cfg[FAMILY_ACCESS_KEY] === 'object'
    // A malformed block READS like the normalized one; it is still rewritten.
    && !familyAccessMalformed(cfg)) {
    return cfg;
  }
  return {
    ...cfg,
    [FAMILY_ACCESS_KEY]: {
      vault: next.vault,
      allowWorkspaceActivation: next.allowWorkspaceActivation,
      activeWorkspaces: [...next.activeWorkspaces],
      ...(next.sessionJournal === true ? { sessionJournal: true } : {}),
    },
  };
}

/**
 * Turn the router-wide option on or off. Off keeps every activation
 * (suspended); on restores them.
 */
export function withActivationAllowed(cfg, isOn) {
  if (typeof isOn !== 'boolean') throw refusal('allowWorkspaceActivation must be true or false');
  const current = readFamilyAccess(cfg);
  return withBlock(cfg, { ...current, allowWorkspaceActivation: isOn });
}

/**
 * Activate or deactivate the family vault for one workspace.
 * Activation needs the option on and a family vault to activate.
 */
export function withWorkspaceActivation(cfg, cwd, isOn) {
  if (typeof isOn !== 'boolean') throw refusal('the activation must be true or false');
  const key = canonicalWorkspaceKey(cwd);
  if (!key) throw refusal('no usable workspace folder');
  const current = readFamilyAccess(cfg);
  if (isOn && !current.vault) throw refusal('no family vault is declared');
  if (isOn && !current.allowWorkspaceActivation) {
    throw refusal('activating the family vault in a workspace is turned off in the Administration tab');
  }
  const others = current.activeWorkspaces.filter((k) => k !== key);
  const active = isOn ? [...others, key] : others;
  return withBlock(cfg, { ...current, activeWorkspaces: active });
}

/**
 * Activate the family vault for one workspace and, where the general option is
 * off, turn it on by the same write. Refused where another workspace had
 * activated it: the option would give it back to that one too.
 */
export function withWorkspaceActivationAndOption(cfg, cwd) {
  const current = readFamilyAccess(cfg);
  if (current.allowWorkspaceActivation) return withWorkspaceActivation(cfg, cwd, true);
  if (current.activeWorkspaces.some((k) => k !== canonicalWorkspaceKey(cwd))) {
    throw refusal('activating the family vault is turned off for the whole computer, and other workspaces had activated it: turning it on here would give it back to them too');
  }
  return withWorkspaceActivation(withActivationAllowed(cfg, true), cwd, true);
}

/**
 * Turn the session journal on or off in the family vault. It is the hooks'
 * copy of every request; notes people save are not concerned.
 */
export function withFamilyJournal(cfg, isOn) {
  if (typeof isOn !== 'boolean') throw refusal('the session journal must be true or false');
  const current = readFamilyAccess(cfg);
  if (!current.vault) throw refusal('no family vault is declared');
  return withBlock(cfg, { ...current, sessionJournal: isOn });
}

/**
 * Declare which vault is the family vault (or none, with `null`). The vault
 * also leaves `openVaults`: an open vault is a route around the two steps.
 * Changing the family vault clears the activations and turns the session
 * journal off: both were chosen for the previous one.
 */
export function withFamilyVault(cfg, name) {
  if (name !== null && !isName(name)) throw refusal('the family vault needs a vault name');
  const current = readFamilyAccess(cfg);
  const same = current.vault === name;
  // A malformed block is rewritten from nothing but its name: its option and
  // its activations were never trusted, and a repair must not grant what no
  // click granted (Codex, 2026-12-20). The user turns them on again.
  const trusted = !current.invalid;
  let next = withBlock(cfg, {
    vault: name,
    allowWorkspaceActivation: trusted && current.allowWorkspaceActivation,
    activeWorkspaces: same && trusted ? current.activeWorkspaces : [],
    sessionJournal: same && trusted && current.sessionJournal,
  });
  // The family vault leaves openVaults, and so does any other name of it.
  if (name !== null) {
    for (const open of openVaultEntries(next)) {
      if (isFamilyInConfig(next, open)) next = withOpenVault(next, open, false);
    }
    next = withOpenVault(next, name, false);
  }
  return next;
}

/**
 * Add a vault to `openVaults`, or take it out. The family vault can never be
 * added.
 */
export function withOpenVault(cfg, name, isOn) {
  if (!isName(name)) throw refusal('an open vault needs a vault name');
  if (typeof isOn !== 'boolean') throw refusal('the choice must be true or false');
  if (isOn && isFamilyInConfig(cfg, name)) {
    throw refusal('the family vault cannot be an open vault: it is reached only through its own activation');
  }
  const raw = openVaultEntries(cfg);
  const has = raw.includes(name);
  if (has === isOn) return cfg;
  const list = isOn ? [...raw, name] : raw.filter((n) => n !== name);
  return { ...cfg, openVaults: list };
}
