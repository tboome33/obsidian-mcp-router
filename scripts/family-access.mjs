#!/usr/bin/env node
/**
 * family-access.mjs — reads and changes the family vault's own route and the
 * list of open vaults, in the router config. The vault panel's Administration
 * tab and workspace tile call it (a hooks module has no Node of its own); it
 * prints one JSON object on stdout.
 *
 * No MCP tool does this, on purpose: activating the family vault is the
 * user's act, from the panel, never a tool call a model can make
 * (src/helpers/family-access.mjs).
 *
 * Usage:
 *   node scripts/family-access.mjs status   --workspace <dir>
 *   node scripts/family-access.mjs allow    --on|--off [--expect-vault <name>|--expect-none] [--workspace <dir>]
 *   node scripts/family-access.mjs journal  --on|--off [--expect-vault <name>|--expect-none] [--workspace <dir>]
 *   node scripts/family-access.mjs activate --workspace <dir> --on|--off [--with-option] [--expect-vault <name>]
 *   node scripts/family-access.mjs forget-link --workspace <dir> [--primary <name>] [--expect-vault <name>]
 *   node scripts/family-access.mjs family   --vault <name> | --none [--workspace <dir>]
 *   node scripts/family-access.mjs open     --vault <name> --on|--off [--workspace <dir>]
 *   node scripts/family-access.mjs open     --vaults '{"on":[<name>…],"off":[<name>…]}' [--workspace <dir>]
 *   node scripts/family-access.mjs register-family --name <name> --base-url <url> [--tls-insecure]
 *        [--description <text>] [--expect-vault <name>|--expect-none] [--workspace <dir>]   (API key on stdin)
 *
 * Every command answers the status (for `--workspace` when given). Exit 1,
 * with `{ error }`, on a bad call or a refused change; nothing is written then.
 *
 * `--expect-vault` is the family vault the person SAW when they clicked: the
 * change is refused if the config names another one by the time it is made
 * (another window may have changed it), so a click never acts on a vault it
 * did not show.
 *
 * `activate --on --with-option` also turns the general option on, by the same
 * write, where no other workspace had activated the family vault.
 *
 * `family` (declaring which vault is the family vault, or none) keeps a copy
 * of the config as it was, `config.json.bak-family-<timestamp>-<random>`: it is
 * the step that removes the vault from `openVaults`. The copy is made under the
 * config's lock, from the exact bytes the change is computed from, only when
 * something changes, created exclusively and readable by its owner only (on
 * Windows it inherits the folder's ACL, as the config itself does).
 *
 * `journal` turns the session journal (the hook that copies every request) on
 * or off in the family vault. Off unless turned on here; the hook reads it at
 * each event, so a running session follows without a reload.
 *
 * `forget-link` removes the family vault from the binding of a workspace where it
 * is not active, and nothing else of that binding. Where it is the primary,
 * `--primary` names the vault that takes its place. `status` says which of the
 * two applies (`hiddenLink`: `primary`, `secondary` or null).
 *
 * `register-family` registers a vault by its REST address AND designates it
 * as the family vault, in ONE write under the config's lock: either both are
 * in the file or neither is. The API key is read from stdin, never from the
 * command line (other programs on the machine can read a process's
 * arguments). The address must pass the panel's transport rule
 * (helpers/remote-vault-entry.mjs, transportProblem): HTTP only on this
 * machine's loopback, HTTPS on a private address, never a public one.
 *
 * `status` also says, for each vault, where it is (`places`: `thisMachine`
 * or `byAddress`) and, for a vault whose folder is on this machine, what
 * address its REST plugin listens on (`listen`) — a summary, never a key or
 * a vault's address.
 *
 * Errors never quote the config: it holds every vault's API key, and a JSON
 * parse error message carries a slice of the text.
 */

import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { routerConfigPath } from '../src/helpers/workspace-hooks.mjs';
import { updateConfigBindings, bindingEntryDigest, canonicalWorkspaceKey, readBinding, hiddenLinkRole, withoutHiddenLink } from '../src/helpers/workspace-bindings.mjs';
import { bindableVaultNames, openVaultEntries, registeredVaultPaths, vaultSlug, vaultMarks, disabledVaultNames } from '../src/helpers/vault-slug.mjs';
import { jsonOnce } from '../src/helpers/json-once.mjs';
import { familyAliases } from '../src/helpers/panel-family-names.mjs';
import { isWindowsPath } from '../src/helpers/vault-path-identity.mjs';
import {
  remoteVaultEntryFromArgs,
  assertNameFree,
  withRemoteVaultEntry,
  hostPlace,
  transportProblem,
} from '../src/helpers/remote-vault-entry.mjs';
import {
  readFamilyAccess,
  familyActiveFor,
  familyAccessMalformed,
  familyNamesInConfig,
  FAMILY_REFUSAL_CODE,
  withActivationAllowed,
  withWorkspaceActivation,
  withWorkspaceActivationAndOption,
  withFamilyJournal,
  withFamilyVault,
  withOpenVault,
} from '../src/helpers/family-access.mjs';

// The command line, read token by token: an option that takes a value takes
// the NEXT token whatever it looks like, so a vault named like an option
// ("--workspace") is a value, never an option (Codex, 2026-12-20). An unknown
// token, a repeated option or a missing value is refused.
const VALUE_OPTIONS = new Set(['--vault', '--vaults', '--workspace', '--expect-vault', '--expect-seal', '--primary', '--name', '--base-url', '--description']);
const FLAG_OPTIONS = new Set(['--on', '--off', '--none', '--expect-none', '--tls-insecure', '--with-option', '--activate']);
const parsedArgs = new WeakMap();
function parse(args) {
  if (parsedArgs.has(args)) return parsedArgs.get(args);
  const values = new Map();
  const flags = new Set();
  const positional = [];
  for (let i = 0; i < args.length; i += 1) {
    const t = args[i];
    if (VALUE_OPTIONS.has(t)) {
      if (values.has(t)) throw new Refusal(`${t} is given twice`);
      if (i + 1 >= args.length) throw new Refusal(`${t} needs a value`);
      values.set(t, args[i + 1]);
      i += 1;
    } else if (FLAG_OPTIONS.has(t)) {
      if (flags.has(t)) throw new Refusal(`${t} is given twice`);
      flags.add(t);
    } else if (t.startsWith('--')) {
      throw new Refusal('unknown option');
    } else {
      positional.push(t);
    }
  }
  // One positional token: the command.
  if (positional.length !== 1) throw new Refusal('exactly one command is expected');
  const out = { values, flags, positional };
  parsedArgs.set(args, out);
  return out;
}

function option(args, name) {
  return parse(args).values.get(name) ?? null;
}

function flag(args, name) {
  return parse(args).flags.has(name);
}

/** The vaults to open and to close at once: names, each on one side only. */
function openedIn(text) {
  const given = jsonOnce(text);
  const { on = [], off = [], ...rest } = given && typeof given === 'object' && !Array.isArray(given) ? given : { on: null };
  const all = Array.isArray(on) && Array.isArray(off) ? [...on, ...off] : [];
  if (all.length === 0 || Object.keys(rest).length > 0 || new Set(all).size !== all.length || !all.every((name) => typeof name === 'string' && name !== '')) {
    throw new Refusal('--vaults must be {"on": [names], "off": [names]}, each name once. Nothing was changed.');
  }
  return { on, off };
}

function onOff(args) {
  const isOn = flag(args, '--on');
  if (isOn === flag(args, '--off')) throw new Refusal('exactly one of --on, --off is required');
  return isOn;
}

// ---- Where each vault is, and what its REST plugin listens on -------------

/**
 * The REST plugin's listening address, from its settings file in the vault's
 * folder, summed up: `{ kind: 'loopback' }` (127.x, localhost, ::1),
 * `{ kind: 'all' }` (0.0.0.0 or ::), `{ kind: 'one', address }` (one IP
 * address, which is the only text kept), or `{ kind: 'unknown' }` — no file,
 * an unreadable one, no `bindingHost` field, or a value that is none of the
 * above. Only that one field is kept from the file: it also holds the key.
 */
export function readListen(vaultPath, readFile = (p) => fs.readFileSync(p, 'utf8')) {
  const lib = isWindowsPath(vaultPath) ? path.win32 : path.posix;
  let host;
  try {
    const data = JSON.parse(readFile(lib.join(vaultPath, '.obsidian', 'plugins', 'obsidian-local-rest-api', 'data.json')));
    host = data && typeof data === 'object' && !Array.isArray(data) ? data.bindingHost : undefined;
  } catch {
    return { kind: 'unknown' };
  }
  if (typeof host !== 'string') return { kind: 'unknown' };
  const h = host.trim();
  if (h === '0.0.0.0' || h === '::' || h === '[::]') return { kind: 'all' };
  if (h === 'localhost' || h === '::1' || h === '[::1]') return { kind: 'loopback' };
  const place = /^\d{1,3}(\.\d{1,3}){3}$/.test(h) ? hostPlace(`http://${h}`) : null;
  if (place === 'loopback') return { kind: 'loopback' };
  // One address, kept only when it is plain IPv4: nothing else of the file
  // reaches the panel.
  if (place !== null && h.split('.').every((o) => Number(o) <= 255)) return { kind: 'one', address: h };
  return { kind: 'unknown' };
}

/**
 * For each registered vault: `thisMachine` (a folder of this machine, or a
 * REST address on its loopback) or `byAddress` (any other address). And the
 * listening address of the FAMILY vault only, when its folder is here: one
 * settings file read, not one per vault — a slow or absent mount of another
 * vault must not hold the answer up (review, 2026-12-21).
 *
 * Built on objects with no prototype and own-key checks: a vault may be
 * named "constructor" or "__proto__" (Codex, 2026-12-21).
 */
export function vaultPlaces(cfg, readFile) {
  const places = Object.create(null);
  const listen = Object.create(null);
  const family = readFamilyAccess(cfg).vault;
  for (const vp of registeredVaultPaths(cfg)) {
    const name = vaultSlug(cfg, vp);
    if (Object.hasOwn(places, name)) continue;
    places[name] = 'thisMachine';
    if (name === family) listen[name] = readListen(vp, readFile);
  }
  for (const r of Array.isArray(cfg?.remoteVaults) ? cfg.remoteVaults : []) {
    if (typeof r?.name !== 'string' || r.name === '' || Object.hasOwn(places, r.name)) continue;
    places[r.name] = hostPlace(typeof r.baseUrl === 'string' ? r.baseUrl : '') === 'loopback' ? 'thisMachine' : 'byAddress';
  }
  return { places, listen };
}

/** What the panel draws. Read from the file as it is now. */
export function status(cfg, workspace, readFile) {
  const access = readFamilyAccess(cfg);
  const key = workspace ? canonicalWorkspaceKey(workspace) : null;
  const links = workspace ? readBinding(cfg, workspace) : null;
  return {
    familyVault: access.vault,
    // The block is there but not in the shape this script writes: shown, never
    // repaired in silence. Every doubt in it answers "not active".
    invalid: familyAccessMalformed(cfg),
    allowWorkspaceActivation: access.allowWorkspaceActivation,
    // The session journal writes in the family vault (off unless turned on).
    sessionJournal: access.sessionJournal && !access.invalid,
    // Saved for this folder, whether or not the option lets it apply.
    savedHere: key !== null && access.activeWorkspaces.includes(key),
    activeHere: familyActiveFor(access, key),
    activeWorkspaceCount: access.activeWorkspaces.length,
    // The role it still holds in this folder's binding while it is not active.
    hiddenLink: workspace ? hiddenLinkRole(cfg, workspace) : null,
    openVaults: openVaultEntries(cfg),
    // Unless the reach is limited to what a workspace declares, that list changes nothing.
    isReachOpen: cfg?.vaultReach !== 'declared',
    vaults: [...bindableVaultNames(cfg)].sort(),
    // Those `open --on` accepts, but for what only their own folders and files tell.
    openable: access.invalid ? [] : openableNames(cfg, { isRead: false }),
    // The family vault and every other name of it (same folder or REST
    // address): never offered as an open vault. Only the family vault's own
    // folders are resolved on disk, so a slow mount of another vault cannot
    // hold the status up; withOpenVault keeps the full check. The http port the
    // config keeps counts too: a write about a link is refused on it.
    familyNames: [...new Set([...familyNamesInConfig(cfg, bindableVaultNames(cfg)), ...familyAliases(cfg, { isRead: false })])].sort(),
    // What each name stands for, as a mark that tells no address: given to another vault, what was ticked of it is forgotten.
    marks: vaultMarks(cfg),
    // Where each vault is, and what this machine's ones listen on.
    ...vaultPlaces(cfg, readFile),
    // What a question about these vaults rests on: given back with the answer (--expect-seal).
    seal: sealOf(cfg, workspace),
    // This folder's links as they are now: the panel read them elsewhere, perhaps before.
    binding: workspace ? bindingEntryDigest(cfg, workspace) : null,
    // What of these links would keep a vault activated here out of reach, under
    // the same seal: the router says none of it where they may not be named.
    pausedHere: links?.alsoPaused ?? [],
    isLimitedHere: links?.locked === true,
    // The vault that limit leaves, but where the router may not name it.
    primaryHere: links && hiddenLinkRole(cfg, workspace) !== 'primary' ? links.vault ?? null : null,
    // A running session keeps the reach it loaded until its config reloads.
    appliesAfterReload: true,
  };
}

// The workspace, and the whole config but for what other projects are linked to. Anything of it moved, and a yes given
// before may be about something else: asking again costs less than a list of
// what matters, which would forget one.
function sealOf(cfg, workspace) {
  const { workspaceBindings: _bindings, panelProjects: _projects, ...rest } = cfg;
  const text = JSON.stringify([rest, ...(workspace ? [canonicalWorkspaceKey(workspace), bindingEntryDigest(cfg, workspace)] : [])]);
  return crypto.createHash('sha256').update(text).digest('hex');
}

// The same, on the file as it is under the lock.
function expectSeal(args, cfg) {
  const seal = option(args, '--expect-seal');
  if (seal !== null && seal !== sealOf(cfg, option(args, '--workspace'))) {
    throw new Refusal('the settings changed since this was shown. Nothing was changed; look again and retry.');
  }
}

// The vaults that can be opened to every workspace: loaded by the router (an
// entry turned off, or without its address or key, is not), and no name of the family vault, on the same
// comparison as when a vault is linked: the ports the config keeps count beside those read.
function openableNames(cfg, how) {
  const off = disabledVaultNames(cfg);
  const remotes = (Array.isArray(cfg?.remoteVaults) ? cfg.remoteVaults : []).filter((r) => r && r.name && r.baseUrl && r.apiKey && r.enabled !== false).map((r) => r.name);
  const loaded = new Set([...registeredVaultPaths(cfg).map((vp) => vaultSlug(cfg, vp)), ...remotes]);
  const family = new Set([readFamilyAccess(cfg).vault, ...familyAliases(cfg, { isKept: true, ...how })]);
  return [...bindableVaultNames(cfg)].filter((n) => loaded.has(n) && !off.has(n) && !family.has(n)).sort();
}

function knownVault(cfg, name) {
  if (typeof name !== 'string' || name === '') throw new Refusal('--vault <name> is required');
  if (!bindableVaultNames(cfg).has(name)) throw new Refusal(`no vault named "${name}" is registered`);
  return name;
}

// The family vault under another of its names is no change of vault, yet it
// would clear the activations and the journal: refused, on the full check (the
// folders as they resolve, the addresses the vaults' own files give). Another
// name can still be chosen: `--none` first.
function otherThanFamily(cfg, name) {
  const { vault, invalid } = readFamilyAccess(cfg);
  if (vault !== null && !invalid && name !== vault && familyAliases(cfg, { isKept: true }).includes(name)) {
    throw new Refusal(`"${name}" is another name of the family vault already chosen, "${vault}". Nothing was changed.`);
  }
  return name;
}

// Chosen as the family vault, it takes every other name of it off the vaults
// open to all, those only the vaults' own files or a kept port tell included:
// left there, one would be open again once another family vault is chosen.
function chosenAsFamily(cfg, name) {
  const next = withFamilyVault(cfg, otherThanFamily(cfg, name));
  // Nothing on that list: no vault's files are read for it.
  if (openVaultEntries(next).length === 0) return next;
  return familyAliases(next, { isKept: true }).reduce((out, other) => withOpenVault(out, other, false), next);
}

// An error the script can say as it is. Anything else is reported by its code
// only, so no message can carry a piece of the config.
class Refusal extends Error {}

// The config's text, parsed, or a refusal that quotes nothing of it.
function parseConfig(text) {
  let cfg;
  try {
    cfg = JSON.parse(text);
  } catch {
    throw new Refusal('the router config is not valid JSON. Nothing was changed.');
  }
  if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) {
    throw new Refusal('the router config is not a JSON object. Nothing was changed.');
  }
  return cfg;
}

// The config's BYTES, and their text decoded strictly: a file that is not
// valid UTF-8 is refused rather than silently re-encoded (the backup keeps the
// bytes as they were, review round 2).
function readConfigRaw(configPath) {
  let bytes;
  try {
    bytes = fs.readFileSync(configPath);
  } catch (err) {
    throw new Refusal(`cannot read the router config (${err && err.code ? err.code : 'error'}). Nothing was changed.`);
  }
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new Refusal('the router config is not valid UTF-8. Nothing was changed.');
  }
  return { bytes, text };
}

function readConfigText(configPath) {
  return readConfigRaw(configPath).text;
}

// The exact prior bytes, in a new file of the owner's only: exclusive
// creation (never replaces a file), mode 0600 from the first byte.
// A backup that cannot be completed is removed and the change refused: the
// config is written only after its copy exists whole. A config write that
// fails after the copy leaves the copy, which then holds the unchanged file.
function backup(configPath, bytes) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const copy = `${configPath}.bak-family-${stamp}-${crypto.randomBytes(4).toString('hex')}`;
  let fd;
  try {
    fd = fs.openSync(copy, 'wx', 0o600);
  } catch (err) {
    throw new Refusal(`the backup could not be created (${err && err.code ? err.code : 'error'}). Nothing was changed.`);
  }
  try {
    fs.writeFileSync(fd, bytes);
    fs.fchmodSync(fd, 0o600);
    fs.closeSync(fd);
  } catch (err) {
    try { fs.closeSync(fd); } catch { /* already closed */ }
    let leftover = false;
    try { fs.unlinkSync(copy); } catch { leftover = true; }
    throw new Refusal(`the backup could not be written (${err && err.code ? err.code : 'error'}). The config was not changed${leftover ? '; an incomplete private copy could not be removed and is still beside it' : ''}.`);
  }
  return copy;
}

// A malformed familyAccess block is never rewritten in passing by a change
// that is about something else: only declaring the family vault again
// (`family`) rewrites it, which is the person's explicit repair.
function refuseMalformed(cfg) {
  if (familyAccessMalformed(cfg)) {
    throw new Refusal('the family vault setting in the router config is malformed. Choose the family vault again to rewrite it. Nothing was changed.');
  }
}

// The family vault the person saw, checked against the config the change is
// computed from.
function expectFamily(args, cfg) {
  const expected = option(args, '--expect-vault');
  const expectNone = flag(args, '--expect-none');
  if (expected === null && !expectNone) return;
  // Both at once say two different things were shown: refused, not one of
  // them silently dropped (Codex, 2026-12-21).
  if (expected !== null && expectNone) throw new Refusal('--expect-vault and --expect-none cannot both be given');
  const actual = readFamilyAccess(cfg).vault;
  if (expectNone ? actual !== null : actual !== expected) {
    throw new Refusal('the family vault changed since this was shown. Nothing was changed; look again and retry.');
  }
}

export function run(args, configPath = routerConfigPath(), { stdin = () => '', readVaultFile } = {}) {
  const [command] = parse(args).positional;
  const workspace = option(args, '--workspace');
  if (command !== 'open' && option(args, '--vaults') !== null) throw new Refusal('--vaults goes with open');

  if (command === 'status') {
    if (!workspace) throw new Refusal('--workspace <dir> is required');
    return status(parseConfig(readConfigText(configPath)), workspace, readVaultFile);
  }
  // The transforms throw plain Errors for a refused change; their messages are
  // written in this repository and quote no config text.
  const refused = (fn) => (cfg) => {
    try {
      return fn(cfg);
    } catch (err) {
      if (err instanceof Refusal) throw err;
      if (err && err.code === FAMILY_REFUSAL_CODE) throw new Refusal(err.message);
      throw new Refusal(`the change failed (${err && err.code ? err.code : 'error'}). Nothing was changed.`);
    }
  };
  let change;
  const isFamily = command === 'family' || command === 'register-family';
  if (command === 'allow') {
    const isOn = onOff(args);
    change = (cfg) => { expectFamily(args, cfg); refuseMalformed(cfg); return withActivationAllowed(cfg, isOn); };
  } else if (command === 'journal') {
    const isOn = onOff(args);
    change = (cfg) => { expectFamily(args, cfg); refuseMalformed(cfg); return withFamilyJournal(cfg, isOn); };
  } else if (command === 'activate') {
    if (!workspace) throw new Refusal('--workspace <dir> is required');
    const isOn = onOff(args);
    const withOption = flag(args, '--with-option');
    if (withOption && !isOn) throw new Refusal('--with-option goes with --on');
    change = (cfg) => {
      expectFamily(args, cfg); expectSeal(args, cfg); refuseMalformed(cfg);
      return withOption ? withWorkspaceActivationAndOption(cfg, workspace) : withWorkspaceActivation(cfg, workspace, isOn);
    };
  } else if (command === 'forget-link') {
    if (!workspace) throw new Refusal('--workspace <dir> is required');
    change = (cfg) => { expectFamily(args, cfg); refuseMalformed(cfg); return withoutHiddenLink(cfg, workspace, option(args, '--primary')); };
  } else if (command === 'family') {
    const none = flag(args, '--none');
    const name = option(args, '--vault');
    if (none === (name !== null)) throw new Refusal('exactly one of --vault <name>, --none is required');
    // Declared and activated here by one write, or neither.
    const isHere = flag(args, '--activate');
    if (isHere && none) throw new Refusal('--activate goes with --vault <name>');
    if (isHere && !workspace) throw new Refusal('--workspace <dir> is required');
    change = (cfg) => {
      expectFamily(args, cfg);
      expectSeal(args, cfg);
      const next = none ? withFamilyVault(cfg, null) : chosenAsFamily(cfg, knownVault(cfg, name));
      return isHere ? withWorkspaceActivationAndOption(next, workspace) : next;
    };
  } else if (command === 'register-family') {
    // Everything that needs no config is checked before the lock is taken.
    const key = String(stdin()).replace(/\r?\n$/, '');
    let parsed;
    try {
      parsed = remoteVaultEntryFromArgs({
        name: option(args, '--name') ?? '',
        baseUrl: option(args, '--base-url') ?? '',
        apiKey: key,
        // On this machine's loopback the plugin's own certificate is taken
        // as it is (the panel's rule); elsewhere only with --tls-insecure.
        tlsInsecure: flag(args, '--tls-insecure') || (hostPlace(option(args, '--base-url') ?? '') === 'loopback' && /^https:/i.test(option(args, '--base-url') ?? '')),
        ...(option(args, '--description') !== null ? { description: option(args, '--description') } : {}),
      }, 'register-family');
    } catch (err) {
      throw new Refusal(err.message);
    }
    const transport = transportProblem(parsed.baseUrl);
    if (transport === 'http-off-loopback') {
      throw new Refusal('plain HTTP is accepted only on this machine (127.0.0.1). Use HTTPS for a vault at another address. Nothing was changed.');
    }
    if (transport !== null) {
      throw new Refusal('the address must be this machine or a private network (WireGuard, the home network, Tailscale). Nothing was changed.');
    }
    change = (cfg) => {
      expectFamily(args, cfg);
      try {
        assertNameFree(cfg, parsed.name, 'register-family');
      } catch (err) {
        throw new Refusal(err.message);
      }
      if (disabledVaultNames(cfg).has(parsed.name)) {
        throw new Refusal('that name is listed in disabledVaults: the vault would never load. Nothing was changed.');
      }
      const { next } = withRemoteVaultEntry(cfg, parsed.entry);
      return chosenAsFamily(next, parsed.name);
    };
  } else if (command === 'open' && option(args, '--vaults') !== null) {
    // Several at once, by one write or none: { "on": [names], "off": [names] }.
    const { values, flags } = parse(args);
    if (flags.size > 0 || [...values.keys()].some((name) => !['--vaults', '--workspace', '--expect-seal'].includes(name))) throw new Refusal('--vaults goes without --vault, --on, --off and the options of other commands');
    const { on, off } = openedIn(option(args, '--vaults'));
    change = (cfg) => {
      expectSeal(args, cfg);
      if (on.length > 0) refuseMalformed(cfg);
      const closed = off.reduce((next, name) => withOpenVault(next, name, false), cfg);
      const next = on.reduce((so, name) => withOpenVault(so, knownVault(cfg, name), true), closed);
      const shut = on.find((name) => !openableNames(cfg).includes(name));
      if (shut !== undefined) throw new Refusal(`"${shut}" cannot be an open vault: it is turned off in the router, or it is another name of the family vault. Nothing was changed.`);
      return next;
    };
  } else if (command === 'open') {
    const name = option(args, '--vault');
    const isOn = onOff(args);
    if (!isOn && (typeof name !== 'string' || name === '')) throw new Refusal('--vault <name> is required');
    // Taking a vault out needs no registration check: a stale name must be removable.
    change = (cfg) => {
      expectSeal(args, cfg);
      if (!isOn) return withOpenVault(cfg, name, false);
      refuseMalformed(cfg);
      const next = withOpenVault(cfg, knownVault(cfg, name), true);
      if (!openableNames(cfg).includes(name)) throw new Refusal(`"${name}" cannot be an open vault: it is turned off in the router, or it is another name of the family vault. Nothing was changed.`);
      return next;
    };
  } else {
    throw new Refusal(`unknown command: ${command ?? '(none)'}`);
  }

  // Everything below runs under the config's lock: the bytes read are the
  // bytes the change is computed from, and the backup is of those bytes.
  let text = null;
  let backupPath = null;
  // updateConfigBindings wraps a read error in its own message: the refusal
  // is kept here so that it is the one reported.
  let readRefusal = null;
  let bytes = null;
  const readFile = (p) => {
    try {
      ({ bytes, text } = readConfigRaw(p));
      parseConfig(text); // a shape or parse refusal quotes nothing
    } catch (err) {
      readRefusal = err;
      throw err;
    }
    return text;
  };
  const transform = refused((cfg) => {
    const next = change(cfg);
    if (isFamily && next !== cfg) backupPath = backup(configPath, bytes);
    return next;
  });
  let written;
  try {
    written = updateConfigBindings(configPath, transform, { readFile });
  } catch (err) {
    if (err instanceof Refusal) throw err;
    if (readRefusal) throw readRefusal;
    // The lock timeout, or a write failure: said by its code, never its text.
    throw new Refusal(/another process is writing/.test(String(err && err.message))
      ? 'another process is writing the router config. Nothing was changed; run the command again.'
      : `the router config could not be written (${err && err.code ? err.code : 'error'}).`);
  }
  return { ...status(written, workspace, readVaultFile), ...(backupPath ? { backup: backupPath } : {}) };
}

export { Refusal };

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  try {
    // stdin is read only by the command that takes a key from it.
    const stdin = () => fs.readFileSync(0, 'utf8');
    process.stdout.write(`${JSON.stringify(run(process.argv.slice(2), undefined, { stdin }))}\n`);
  } catch (err) {
    const error = err instanceof Refusal ? err.message : `the command failed (${err && err.code ? err.code : 'error'}).`;
    process.stdout.write(`${JSON.stringify({ error })}\n`);
    process.exit(1);
  }
}
