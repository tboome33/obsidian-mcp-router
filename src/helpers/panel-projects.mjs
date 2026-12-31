/**
 * panel-projects.mjs — which project a panel server was started for, and what
 * the person allowed it to show.
 *
 * Claude Code starts the router IN the project's folder, so the folder says
 * which project it is. ChatGPT and Hermes start it from a fixed setting: there
 * the folder says nothing, and guessing would show one project's vaults in
 * another project's conversation. A server started with `--panel-project <id>`
 * therefore never looks at its folder. It serves the one project the person
 * wrote in that setting, or "unknown".
 *
 * The config block (`panelProjects`), written by `scripts/panel-project.mjs`
 * only. An MCP tool that changes a binding can take a vault out of it, never add one:
 *
 *   { "version": 1, "projects": { "<id>": {
 *       "workspace": "<canonical key>",
 *       "bindingKey": "<canonical key of the entry that binds it>",
 *       "label": "<name the person chose>",
 *       "grant": null | { "at": "<ISO date>", "installation": "<id>", "family": "<hash>"|null,
 *                         "vaults": [{ "name", "identity" }] },
 *       "resume": absent | { "vault", "identity", "read": null | { "id", "at": "<ISO date>", "installation": "<id>" } },
 *       "recent": absent | [{ "name", "identity", "id", "at": "<ISO date>", "installation": "<id>" }],
 *       "conventions": absent | [ the same as "recent" ],
 *       "excerpt": absent | [ the same as "recent" ],
 *       "serverMemory": absent | { "address", "id", "at": "<ISO date>", "installation": "<id>" },
 *       "actions": absent | { "chatgpt"|"hermes": { "id", "at": "<ISO date>", "installation": "<id>" } } } } }
 *
 *   - THE ID IS THE PROJECT'S, THE GRANT IS SEPARATE. A revoked project keeps
 *     its id with `grant: null`; allowing it again needs no change in the
 *     application's settings, and an id never comes to name another project.
 *   - A GRANT NAMES EACH VAULT BY WHAT IT IS (`vaultIdentity`), not only by its
 *     name: a name reused for another vault is not covered.
 *   - A VAULT ADDED LATER IS NOT SHOWN UNTIL ALLOWED, and one that is unbound
 *     leaves the grant at once (`withoutUnboundGrants`, applied by the one
 *     writer of bindings), so binding it again asks again.
 *   - THE FAMILY VAULT needs no binding where the person activated it: it can
 *     be allowed there too, and leaves the grant when it is deactivated.
 *   - IT GRANTS SHOWING THE PANEL, nothing else. CHANGING this project's
 *     settings from the panel needs an authorization of its own, one
 *     application at a time (`actions`; what can be changed: panel-actions.mjs).
 *   - THE RESUME NOTE (goal, last decision, next step) is an ordinary note of
 *     one vault, at a path made of the project's id. `resume` says WHICH vault
 *     holds it, settled by the person: a primary that changes later does not
 *     silently send the reader elsewhere. Reading its text needs its own
 *     authorization (`read`), on top of a grant that covers that vault.
 *   - THE RECENT FILES of a vault are the names of its notes, other projects'
 *     and other members' included: `recent` allows them one vault at a time,
 *     on top of the grant. `serverMemory` allows the figure of ONE server, by
 *     its address. Like `actions`, neither comes back by itself once the grant is lost.
 *   - THE CONVENTIONS are the vault's, for all who use it: `conventions` allows
 *     reading which ones are on, one vault at a time; with `actions`, changing
 *     them too, while the project uses that vault (panel-conventions.mjs).
 *   - READING TOUCHES NO VAULT FOLDER. Whether a vault is another name of the
 *     family vault may need the disk (a linked folder), so it is settled when
 *     the person allows it, against the family vault of that moment (`family`).
 *     Another family vault since then, and the project must be allowed again.
 *
 * The answer never says that something was left out: two configs that differ
 * only by a hidden or a not-yet-allowed vault give the same answer. What still
 * waits for an authorization is told by the local script, to the person. So the
 * answer does not say that a family vault exists and is not activated there.
 *
 * WHAT IS SAID OF A VAULT comes from the config alone. Nobody was contacted, so
 * a vault is `not-checked`: never open, closed or silent.
 *
 * This keeps projects apart; it is no barrier against a program that can
 * already run commands or read files on this computer.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { familyAccessMalformed, familyActiveInConfig, familyVaultBlocked, familyNamesFromConfig, readFamilyAccess, vaultIdentityKeysInConfig } from './family-access.mjs';
import { isFullPath } from './panel-launch.mjs';
import {
  alsoLockedEntries, alsoWritableEntries, bindableVaultNames, disabledVaultEntries, registeredVaultPaths, vaultRecordsOf, vaultSlug,
} from './vault-slug.mjs';
import { isPausedSecondary, writeTierFor } from './vault-reach.mjs';
import {
  PANEL_PROJECTS_KEY, PANEL_PROJECTS_VERSION, boundVaults, panelProjectBinding, parseConfigText,
} from './workspace-bindings.mjs';
import { safeForMessage } from './sanitize.mjs';
import { vaultSource } from './vault-activity.mjs';
import { remoteEndpoint } from './vault-connection.mjs';
import { isValidUuid } from './vault-identity.mjs';

export { PANEL_PROJECTS_KEY, PANEL_PROJECTS_VERSION };

/** The value that says "started without knowing the project". */
export const UNKNOWN_PROJECT = 'unknown';

/** The answer's format. A reader refuses one it does not know. */
export const PANEL_STATE_FORMAT = 2;

export const MAX_LABEL = 80;

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function isProjectId(value) {
  return typeof value === 'string' && ID.test(value);
}

/**
 * The computer an authorization was given on: a random id, kept OUTSIDE the
 * config. A config copied to another computer brings folders and addresses
 * that may be other vaults there, so its authorizations do not travel with it.
 */
export function installationFile(home = os.homedir()) {
  return path.join(home, '.obsidian-mcp-router', 'panel-installation.id');
}

/** This computer's id, or null while nothing was ever allowed here. */
export function readInstallationId(file = installationFile()) {
  try {
    const id = fs.readFileSync(file, 'utf8').trim();
    return isProjectId(id) ? id : null;
  } catch {
    return null;
  }
}

/** The same, created when missing; null when the file is there without a valid id. For the person's script only. */
export function ensureInstallationId(file = installationFile()) {
  const known = readInstallationId(file);
  if (known) return known;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  // Exclusive: a file that is there and unreadable is reported, not replaced.
  try {
    fs.writeFileSync(file, `${randomUUID()}\n`, { flag: 'wx', mode: 0o600 });
  } catch (err) {
    if (err?.code !== 'EEXIST') throw err;
  }
  return readInstallationId(file);
}

/**
 * What a registered vault IS: a hash of its folder, its address and, in a
 * migrated config, its own id. Null when the config does not say.
 */
export function vaultIdentity(cfg, name) {
  const keys = vaultIdentityKeysInConfig(cfg, name);
  if (keys.length === 0) return null;
  return createHash('sha256').update(JSON.stringify(keys)).digest('hex');
}

function isObject(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

/** The projects of the block, or null when it is absent or not in this shape. */
export function readPanelProjects(cfg) {
  const block = isObject(cfg) ? cfg[PANEL_PROJECTS_KEY] : undefined;
  if (!isObject(block) || block.version !== PANEL_PROJECTS_VERSION || !isObject(block.projects)) return null;
  return block;
}

/** Is the block there, but not in the shape this version writes? */
export function panelProjectsMalformed(cfg) {
  return isObject(cfg) && cfg[PANEL_PROJECTS_KEY] !== undefined && readPanelProjects(cfg) === null;
}

function readProject(cfg, id) {
  const block = readPanelProjects(cfg);
  if (!block || !isProjectId(id) || !Object.hasOwn(block.projects, id)) return null;
  const p = block.projects[id];
  // Relative, they would mean the folder the server starts in.
  if (!isObject(p) || !isFullPath(p.workspace) || !isFullPath(p.bindingKey)
    || typeof p.label !== 'string' || !p.label.trim()) return null;
  return p;
}

/**
 * The vaults a project may have: the bound ones, primary first, then the family
 * vault, which needs no binding where it is activated. Both callers drop it
 * where it is not.
 */
function projectVaults(cfg, project) {
  const bound = boundVaults(panelProjectBinding(cfg, project));
  const { vault: family } = readFamilyAccess(cfg);
  return family === null || bound.includes(family) ? bound : [...bound, family];
}

/**
 * The project's vaults that may be named for its workspace at all: a
 * registered vault that is not the family vault left inactive there. `aliases`:
 * the family vault's other names as the vaults' own files give them, which
 * only the person's script reads.
 */
export function nameableVaults(cfg, project, aliases = []) {
  const registered = bindableVaultNames(cfg);
  return projectVaults(cfg, project).filter((name) => registered.has(name) && !aliases.includes(name)
    && !familyVaultBlocked(cfg, project.workspace, { vaultName: name }));
}

/** The family vault as it is now, or null: what `nameableVaults` was judged against. */
function familyMark(cfg) {
  const { vault } = readFamilyAccess(cfg);
  if (vault === null) return null;
  return createHash('sha256').update(JSON.stringify([vault, vaultIdentity(cfg, vault)])).digest('hex');
}

/** Does the grant hold here and now, whatever vaults it covers? */
function grantHolds(cfg, project, installation) {
  const { grant } = project;
  return isObject(grant) && Array.isArray(grant.vaults)
    && installation !== null && grant.installation === installation
    && grant.family === familyMark(cfg);
}

/** The project's vaults the person allowed, still the same vaults. No disk. */
function allowedVaults(cfg, project) {
  const granted = new Map(project.grant.vaults
    .filter((v) => isObject(v) && typeof v.name === 'string' && typeof v.identity === 'string')
    .map((v) => [v.name, v.identity]));
  const { vault: family } = readFamilyAccess(cfg);
  const others = familyNamesFromConfig(cfg);
  return projectVaults(cfg, project).filter((name) => granted.has(name)
    && granted.get(name) === vaultIdentity(cfg, name)
    // Activated, the family vault goes by its own name only: never by another.
    && (name === family ? familyActiveInConfig(cfg, project.workspace) : !others.has(name)));
}

/** Where a project's resume note is, in the vault that holds it. The id is a checked UUID. */
export function resumePath(id) {
  return `wiki-meta/project-resume/${id}.md`;
}

/**
 * Which vault a reading would really go to. A name can have several entries (an
 * old folder and the address that replaced it) with only one in service, so the
 * entry itself counts here, with the id on record for its folder, on top of what
 * the name covers.
 */
function sourceIdentity(cfg, name) {
  const identity = vaultIdentity(cfg, name);
  const { kind, folder, remote } = servedEntry(cfg, name);
  if (identity === null || !(folder ?? remote)) return null;
  return createHash('sha256').update(JSON.stringify([
    identity, kind, folder ?? remote.baseUrl, (vaultRecordsOf(cfg) ?? []).find((r) => r.path === folder)?.vaultId ?? null,
  ])).digest('hex');
}

/** May the text of the resume note be read here and now? No disk. */
function resumeReadable(cfg, project, installation) {
  const { resume } = project;
  return grantHolds(cfg, project, installation)
    && isObject(resume) && isObject(resume.read) && resume.read.installation === installation
    && resume.identity === sourceIdentity(cfg, resume.vault)
    && allowedVaults(cfg, project).includes(resume.vault);
}

/**
 * Local or remote, and turned off or not: the first entry the settings leave on
 * under this name, in the loader's order (registry.mjs). The loader also looks at
 * the vault's folder and at the environment, which are not read here. Two entries
 * may share a name,
 * an old folder turned off and the address that replaced it. `incomplete`: the
 * entry lacks what the loader requires, so it is left out there.
 */
export function servedEntry(cfg, name) {
  const off = disabledVaultEntries(cfg);
  const entries = [
    ...registeredVaultPaths(cfg).filter((vp) => vaultSlug(cfg, vp) === name)
      .map((vp) => ({ kind: 'local', folder: vp, off: off.includes(name) || off.includes(vp) })),
    ...(Array.isArray(cfg.remoteVaults) ? cfg.remoteVaults : []).filter((r) => r?.name === name && r.baseUrl && r.apiKey)
      .map((r) => ({ kind: 'remote', remote: r, off: off.includes(name) || r.enabled === false })),
  ];
  const entry = entries.find((e) => !e.off) ?? entries[0];
  if (!entry) return { kind: 'remote', state: 'incomplete' };
  return { ...entry, state: entry.off ? 'disabled' : 'not-checked' };
}

/**
 * One vault as the config describes it for this project. The rights and the
 * pause are the router's own answers (vault-reach.mjs), not a second rule.
 */
function describeVault(cfg, binding, name) {
  const rules = { workspaceBinding: binding, alsoLocked: alsoLockedEntries(cfg), alsoWritable: alsoWritableEntries(cfg) };
  const primary = binding?.vault === name;
  const { kind, state } = servedEntry(cfg, name);
  return {
    name,
    role: primary ? 'primary' : (binding?.also ?? []).includes(name) ? 'secondary' : null,
    family: name === readFamilyAccess(cfg).vault,
    kind,
    // Null there means that nothing holds a write back.
    writeTier: writeTierFor(name, rules) ?? 'writable',
    paused: isPausedSecondary(name, rules),
    // Said of the primary itself, so a primary that is not shown tells nothing.
    exclusive: primary && binding.locked,
    state,
  };
}

const refused = (reason) => ({ format: PANEL_STATE_FORMAT, project: { status: 'refused', reason } });

/** The answer of a server started without a project. */
export function unknownProjectState() {
  return { format: PANEL_STATE_FORMAT, project: { status: 'unknown' } };
}

export function unreadableConfigState() {
  return refused('config-unreadable');
}

/**
 * The panel's state for project `id`, from ONE reading of the config: the
 * check and the answer cannot come from two different contents.
 *
 * @param {object} cfg the parsed config
 * @param {string} id
 * @param {{ installation: string|null }} here
 */
export function panelProjectState(cfg, id, { installation }) {
  // While the family block cannot be read, which vault it protects is not
  // known for certain: nothing is named.
  if (familyAccessMalformed(cfg)) return refused('config-unreadable');
  const project = readProject(cfg, id);
  // One answer for an id never given, a revoked one and one from another
  // computer: the caller learns nothing about which ids exist.
  if (!project || !grantHolds(cfg, project, installation)) return refused('not-authorized');
  const binding = panelProjectBinding(cfg, project);
  return {
    format: PANEL_STATE_FORMAT,
    project: {
      status: 'known',
      label: safeForMessage(project.label, MAX_LABEL),
      // A primary or a family vault that may not be named is simply not there:
      // never told apart from a project that has none.
      vaults: allowedVaults(cfg, project).map((name) => describeVault(cfg, binding, name)),
    },
  };
}

/**
 * What to do to read project `id`'s resume note: `{ target }`, the one vault
 * and path to ask, or `{ status }` when nobody may be asked.
 *
 * `unavailable` covers every other case with the same word: no note was ever
 * set up, its text was not allowed, or its vault is not one this server may name.
 */
export function panelResumeSource(cfg, id, { installation }) {
  const { project: state } = panelProjectState(cfg, id, { installation });
  if (state.status !== 'known') return state;
  const project = readProject(cfg, id);
  if (!resumeReadable(cfg, project, installation)) return { status: 'unavailable' };
  const { vault, identity, read } = project.resume;
  const { paused } = state.vaults.find((v) => v.name === vault);
  const entry = servedEntry(cfg, vault);
  if (paused || entry.state !== 'not-checked') return { status: 'unusable', vault: safeForMessage(vault) };
  return { target: { vault, identity, readId: read.id, path: resumePath(id), folder: entry.folder, remote: entry.remote } };
}

/** What is allowed one vault at a time, on top of the grant. */
const VAULT_READINGS = Object.freeze(['recent', 'conventions', 'excerpt']);

/** The authorization of this kind for this vault, if it holds here and now. No disk. */
function vaultReadingGrant(cfg, project, installation, kind, name) {
  if (!grantHolds(cfg, project, installation) || !Array.isArray(project[kind]) || !allowedVaults(cfg, project).includes(name)) return null;
  return project[kind].find((r) => isObject(r) && r.name === name && r.installation === installation
    && r.identity === sourceIdentity(cfg, name)) ?? null;
}

/**
 * Where to read the recent files of vault `name` for project `id`:
 * `{ target }`, or `{ status }` when nobody may be asked. `unavailable` is the
 * one word for a vault that does not exist, one this server may not name and
 * one whose files were not allowed.
 */
export function panelRecentSource(cfg, id, name, { installation }) {
  return vaultReadingSource(cfg, id, 'recent', name, { installation });
}

/** The same, to read the conventions of one vault of project `id`; without a name, of its primary. */
export function panelConventionsSource(cfg, id, { installation, vault = null }) {
  const { project: state } = panelProjectState(cfg, id, { installation });
  if (state.status !== 'known') return state;
  const name = vault ?? state.vaults.find((v) => v.role === 'primary')?.name;
  return name === undefined ? { status: 'unavailable' } : vaultReadingSource(cfg, id, 'conventions', name, { installation });
}

/** The same, to read what a description is proposed from. */
export function panelExcerptSource(cfg, id, { installation, vault = null }) {
  const { project: state } = panelProjectState(cfg, id, { installation });
  if (state.status !== 'known') return state;
  const name = vault ?? state.vaults.find((v) => v.role === 'primary')?.name;
  return name === undefined ? { status: 'unavailable' } : vaultReadingSource(cfg, id, 'excerpt', name, { installation });
}

function vaultReadingSource(cfg, id, kind, name, { installation }) {
  const { project: state } = panelProjectState(cfg, id, { installation });
  if (state.status !== 'known') return state;
  const grant = vaultReadingGrant(cfg, readProject(cfg, id), installation, kind, name);
  if (!grant) return { status: 'unavailable' };
  const { folder, remote, state: served } = servedEntry(cfg, name);
  const binding = panelProjectBinding(cfg, readProject(cfg, id));
  const { paused } = describeVault(cfg, binding, name);
  // These are asked of the vault itself: not of one the project is kept from. The files are this computer's own record.
  const isKeptFrom = kind !== 'recent' && binding?.locked === true && binding.vault !== name;
  if (paused || isKeptFrom || served !== 'not-checked') return { status: 'unusable' };
  return {
    target: {
      vault: name,
      identity: grant.identity,
      readId: grant.id,
      folder,
      remote,
      source: vaultSourceOf(cfg, name),
    },
  };
}

/** The mark the router puts on what it notes of the vault in service under this name; null when none is. */
export function vaultSourceOf(cfg, name) {
  const { kind: type, folder, remote, state } = servedEntry(cfg, name);
  if (state !== 'not-checked') return null;
  const recorded = (vaultRecordsOf(cfg) ?? []).find((r) => r.path === folder)?.vaultId;
  return vaultSource(type === 'local'
    ? { type, path: folder, expectedVaultId: isValidUuid(recorded) ? recorded : null }
    : { type, baseUrl: remoteEndpoint(remote).baseUrl });
}

/** The authorization to read the server's memory, if it holds here and now. */
function memoryGrant(cfg, project, installation) {
  const { serverMemory } = project;
  return grantHolds(cfg, project, installation) && isObject(serverMemory) && serverMemory.installation === installation ? serverMemory : null;
}

/**
 * May project `id` be given the memory of the server at `address` (null: none
 * is set)? That none is set is told only where the person allowed the figure.
 */
export function panelMemorySource(cfg, id, address, { installation }) {
  const { project: state } = panelProjectState(cfg, id, { installation });
  if (state.status !== 'known') return state;
  const grant = memoryGrant(cfg, readProject(cfg, id), installation);
  if (!grant || (address !== null && address !== grant.address)) return { status: 'not-allowed' };
  return { target: { address, readId: grant.id } };
}

/** The applications whose panel a person may allow to change this project's settings. */
export const ACTING_APPLICATIONS = Object.freeze(['chatgpt', 'hermes']);

/**
 * What is allowed one application at a time: `actions`, changing this project's
 * settings; `linking`, on top of it, being told the names of this computer's
 * other vaults in order to link one. The first never gives the second: whoever
 * allowed changes was not told that other names would be shown.
 */
const APPLICATION_RIGHTS = Object.freeze(['actions', 'linking']);

/** The authorization of this kind for the panel of `application`, if it holds here and now. */
function applicationGrant(cfg, project, installation, kind, application) {
  if (!ACTING_APPLICATIONS.includes(application) || !isObject(project[kind]) || !Object.hasOwn(project[kind], application)) return null;
  const given = project[kind][application];
  return grantHolds(cfg, project, installation) && isObject(given) && isProjectId(given.id) && given.installation === installation ? given : null;
}
const actionsGrant = (cfg, project, installation, application) => applicationGrant(cfg, project, installation, 'actions', application);

/**
 * May the panel of `application` change project `id`'s settings? `{ target }`,
 * with what the panel shows at this moment and the workspace concerned, or
 * `{ status }`. It says nothing of what may be changed: panel-actions.mjs does.
 */
export function panelActionsSource(cfg, id, application, { installation }) {
  const { project: state } = panelProjectState(cfg, id, { installation });
  if (state.status !== 'known') return state;
  const project = readProject(cfg, id);
  const given = actionsGrant(cfg, project, installation, application);
  if (!given) return { status: 'not-allowed' };
  const linking = applicationGrant(cfg, project, installation, 'linking', application);
  // `identities`: which vaults these names are, now. Never answered to anyone.
  return {
    target: {
      state, workspace: project.workspace, allowedId: given.id, linkingId: linking?.id ?? null, project,
      // As the binding says it: the primary it is restricted to may be one this panel does not show.
      isRestricted: panelProjectBinding(cfg, project)?.locked === true,
      identities: state.vaults.map((v) => sourceIdentity(cfg, v.name)),
    },
  };
}

/** The folder of a project this panel may show, or null. For this process alone: no answer carries it. */
export function shownWorkspace(cfg, id, { installation }) {
  return panelProjectState(cfg, id, { installation }).project.status === 'known' ? readProject(cfg, id).workspace : null;
}

/** Where the vault the settings leave on under this name is: its folder, or its remote entry. For who may name it already. */
export function placeOf(cfg, name) {
  const { kind, folder, remote, state } = servedEntry(cfg, name);
  return { kind, folder, remote, state };
}

/** The vaults that may be contacted, of those a panel shows (`panelActionsSource`'s target): in use there, and in service. */
export function askable({ state, isRestricted }) {
  return state.vaults.filter((v) => v.state === 'not-checked' && !v.paused && (v.role === 'primary' || !isRestricted));
}

/**
 * The registered vaults that could be linked to this project: not linked yet,
 * in service, told apart from any other, and never the family vault, under any of its names (`aliases`).
 *
 * @returns {{ name: string, kind: 'local'|'remote' }[]}
 */
export function linkableVaults(cfg, project, aliases = []) {
  const bound = boundVaults(panelProjectBinding(cfg, project));
  const { vault: family } = readFamilyAccess(cfg);
  const others = familyNamesFromConfig(cfg);
  return [...bindableVaultNames(cfg)]
    .filter((name) => !bound.includes(name) && !aliases.includes(name) && name !== family && !others.has(name) && sourceIdentity(cfg, name) !== null)
    .map((name) => ({ name, ...servedEntry(cfg, name) }))
    .filter(({ state }) => state === 'not-checked')
    .map(({ name, kind }) => ({ name, kind }));
}

/**
 * Show ONE more vault, just linked, to this project's panels: nothing else of
 * the grant is renewed. What had been allowed of a vault of that name before
 * (its files, its conventions, the resume note) does not come back with it.
 * Pure. Null: no valid grant, or a vault that may not be named there.
 */
export function withVaultShown(cfg, id, name, { installation, aliases = [] }) {
  const project = readProject(cfg, id);
  const identity = vaultIdentity(cfg, name);
  if (!project || !grantHolds(cfg, project, installation) || identity === null || !nameableVaults(cfg, project, aliases).includes(name)) return null;
  const without = withoutVault(project, name);
  return withProject(cfg, id, { ...without, grant: { ...without.grant, vaults: [...without.grant.vaults, { name, identity }] } });
}

/** A project of which nothing about vault `name` is allowed any more. */
function withoutVault(project, name) {
  const { resume, grant } = project;
  const fresh = Object.fromEntries(VAULT_READINGS.filter((kind) => Array.isArray(project[kind])).map((kind) => [kind, project[kind].filter((r) => r?.name !== name)]));
  return {
    ...project, ...fresh,
    ...(isObject(resume) && resume.vault === name ? { resume: { ...resume, read: null } } : {}),
    ...(Array.isArray(grant?.vaults) ? { grant: { ...grant, vaults: grant.vaults.filter((v) => v?.name !== name) } } : {}),
  };
}

/**
 * Vault `name` has just been unlinked from a panel: what was allowed of it goes
 * with it, and does not wake up by itself if it is linked again some day. One
 * that is still the project's (the family vault, in use there) keeps it. Pure.
 */
export function withVaultLeft(cfg, id, name) {
  const project = readProject(cfg, id);
  return !project || projectVaults(cfg, project).includes(name) ? cfg : withProject(cfg, id, withoutVault(project, name));
}

/**
 * One reading that needs its own authorization. The authorization is checked
 * again when the answer is there: withdrawn meanwhile, or for something else,
 * nothing of the answer is given.
 *
 * @param {(cfg: object, given: { installation: string|null }) => object} find `{ target }`, or what to answer
 * @param {(cfg: object, target: object, holds: () => boolean) => Promise<object>} ask `holds`: is it still allowed, for the same thing, now
 */
export async function readAllowed({ project, configPath, readFile = (p) => fs.readFileSync(p, 'utf8') }, find, ask, lost = 'unavailable') {
  if (project === UNKNOWN_PROJECT || !isProjectId(project)) return { status: 'unknown' };
  const look = () => {
    try {
      const cfg = parseConfigText(readFile(configPath));
      return { cfg, ...find(cfg, { installation: readInstallationId() }) };
    } catch {
      return { status: 'refused', reason: 'config-unreadable' };
    }
  };
  const said = ({ cfg, target, ...rest }) => rest;
  const before = look();
  if (!before.target) return said(before);
  // Withdrawn and given again meanwhile counts as another authorization.
  const isSame = ({ target }) => Boolean(target) && ['vault', 'identity', 'address', 'readId'].every((k) => target[k] === before.target[k]);
  const answer = await ask(before.cfg, before.target, () => isSame(look()));
  const after = look();
  if (!after.target) return said(after);
  if (!isSame(after)) return { status: lost };
  return answer;
}

/** What still holds, now, of the authorizations above: a renewed grant brings back nothing else. */
function keptReadings(cfg, project, installation) {
  if (!project) return {};
  const rights = APPLICATION_RIGHTS.map((kind) => [kind, Object.fromEntries(ACTING_APPLICATIONS
    .map((app) => [app, applicationGrant(cfg, project, installation, kind, app)]).filter(([, given]) => given))]).filter(([, given]) => Object.keys(given).length > 0);
  const readings = VAULT_READINGS.map((kind) => [kind, (Array.isArray(project[kind]) ? project[kind] : [])
    .filter((r) => vaultReadingGrant(cfg, project, installation, kind, r?.name) === r)]).filter(([, kept]) => kept.length);
  const serverMemory = memoryGrant(cfg, project, installation);
  return {
    ...Object.fromEntries(readings), ...(serverMemory ? { serverMemory } : {}), ...Object.fromEntries(rights),
  };
}

/** Ids and grants, for the person, on their own computer. */
export function listPanelProjects(cfg, { installation, aliases = [] }) {
  const block = readPanelProjects(cfg);
  if (!block) return [];
  return Object.keys(block.projects).map((id) => {
    const project = readProject(cfg, id);
    if (!project) return { id, malformed: true };
    const active = grantHolds(cfg, project, installation);
    const shown = active ? allowedVaults(cfg, project) : [];
    return {
      id,
      label: project.label,
      workspace: project.workspace,
      allowed: active,
      vaults: shown,
      waiting: nameableVaults(cfg, project, aliases).filter((name) => !shown.includes(name)),
      resume: isObject(project.resume) && nameableVaults(cfg, project, aliases).includes(project.resume.vault)
        ? { vault: project.resume.vault, path: resumePath(id), readable: resumeReadable(cfg, project, installation) } : null,
      ...Object.fromEntries(VAULT_READINGS.map((kind) => [kind, shown.filter((name) => vaultReadingGrant(cfg, project, installation, kind, name))])),
      serverMemory: memoryGrant(cfg, project, installation)?.address ?? null,
      ...Object.fromEntries(APPLICATION_RIGHTS.map((kind) => [kind, ACTING_APPLICATIONS.filter((app) => applicationGrant(cfg, project, installation, kind, app))])),
    };
  });
}

/**
 * Allow the panel to show `workspace`'s project: its vaults, as they are
 * now. The same workspace keeps its id. Pure: returns a new config.
 *
 * The resume note stays readable only if it was at this very moment, and so do
 * the recent files and the server's memory: an authorization lost meanwhile
 * does not come back with this one.
 *
 * @param {object} cfg
 * @param {{ workspace: string, bindingKey: string, label: string|null, installation: string|null, newId: string, at: string, aliases?: string[] }} given
 * @returns {{ next: object, id: string }}
 */
export function withPanelGrant(cfg, { workspace, bindingKey, label, installation, newId, at, aliases = [] }) {
  const projects = readPanelProjects(cfg)?.projects ?? {};
  const known = knownId(cfg, workspace);
  const id = known ?? newId;
  const before = projects[id];
  const project = {
    workspace, bindingKey, label: label ?? before?.label,
    ...(isObject(before?.resume) ? { resume: resumeReadable(cfg, before, installation) ? before.resume : { ...before.resume, read: null } } : {}),
    ...keptReadings(cfg, known && readProject(cfg, id), installation),
  };
  const vaults = nameableVaults(cfg, project, aliases)
    .map((name) => ({ name, identity: vaultIdentity(cfg, name) }))
    .filter((v) => v.identity !== null);
  return {
    id,
    vaults: vaults.map((v) => v.name),
    next: {
      ...cfg,
      [PANEL_PROJECTS_KEY]: {
        version: PANEL_PROJECTS_VERSION,
        projects: { ...projects, [id]: { ...project, grant: { at, installation, family: familyMark(cfg), vaults } } },
      },
    },
  };
}

/** The id this workspace already has, if any. */
function knownId(cfg, workspace) {
  return Object.keys(readPanelProjects(cfg)?.projects ?? {}).find((id) => readProject(cfg, id)?.workspace === workspace);
}

function withProject(cfg, id, project) {
  return {
    ...cfg,
    [PANEL_PROJECTS_KEY]: {
      version: PANEL_PROJECTS_VERSION, projects: { ...readPanelProjects(cfg)?.projects, [id]: project },
    },
  };
}

/**
 * Settle which vault holds the resume note of `workspace`'s project: the one
 * already settled, or its primary the first time and when `usePrimary` says so.
 * The project gets its id if it has none; that authorizes nothing. Pure.
 *
 * @returns {{ next: object, id: string, vault: string|null, isPrimary: boolean, readable: boolean }}
 *   `vault` is null when no vault can hold it: no primary that may be named, or
 *   a vault settled earlier that is no longer the same one, or no longer of the project
 *
 * The folder may take its binding from elsewhere since the project was
 * registered (a git worktree): the project follows, and its grant loses the
 * vaults it has no more, as when one is unbound. That much is in `next` even when
 * `vault` is null: a right the project has lost does not wait for a new note.
 */
export function withResumeSource(cfg, { workspace, bindingKey, label, installation, newId, aliases = [], usePrimary = false }) {
  const id = knownId(cfg, workspace) ?? newId;
  const known = readProject(cfg, id);
  let project = known ?? { workspace, bindingKey, label, grant: null };
  if (project.bindingKey !== bindingKey) {
    project = { ...project, bindingKey };
    const vaults = projectVaults(cfg, project);
    if (Array.isArray(project.grant?.vaults)) {
      project.grant = { ...project.grant, vaults: project.grant.vaults.filter((v) => vaults.includes(v?.name)) };
    }
  }
  const nameable = nameableVaults(cfg, project, aliases);
  const primary = panelProjectBinding(cfg, project)?.vault ?? null;
  const settled = isObject(project.resume) && !usePrimary ? project.resume : null;
  const vault = settled ? settled.vault : primary;
  const identity = sourceIdentity(cfg, vault);
  if (!nameable.includes(vault) || identity === null || (settled && settled.identity !== identity)) {
    return { next: known && project !== known ? withProject(cfg, id, project) : cfg, id, vault: null, isPrimary: false, readable: false };
  }
  const same = isObject(project.resume) && project.resume.vault === vault && project.resume.identity === identity;
  const next = same && project === known ? cfg
    : withProject(cfg, id, { ...project, resume: same ? project.resume : { vault, identity, read: null } });
  return { next, id, vault, isPrimary: vault === primary, readable: resumeReadable(next, readProject(next, id), installation) };
}

/**
 * Allow, or stop allowing, the text of the resume note to be read by the
 * applications that start this project's server. Pure.
 *
 * @returns {object|null} the new config; null when this project has no such
 *   note, or when its vault is not among those allowed here
 */
export function withResumeReading(cfg, id, { installation, at, newId, allowed }) {
  const project = readProject(cfg, id);
  if (!project || !isObject(project.resume)) return null;
  const next = withProject(cfg, id, { ...project, resume: { ...project.resume, read: allowed ? { id: newId, at, installation } : null } });
  return !allowed || resumeReadable(next, readProject(next, id), installation) ? next : null;
}

/**
 * Allow ONE thing of ONE vault, its `recent` files or its `conventions`, to the
 * applications that start this project's server. Pure.
 *
 * @returns {object|null} null when the vault is not among those allowed here
 */
export function withVaultReading(cfg, id, kind, name, { installation, at, newId }) {
  const project = readProject(cfg, id);
  if (!project) return null;
  const others = (Array.isArray(project[kind]) ? project[kind] : []).filter((r) => r?.name !== name);
  const next = withProject(cfg, id, { ...project, [kind]: [...others, { name, identity: sourceIdentity(cfg, name), id: newId, at, installation }] });
  return vaultReadingGrant(next, readProject(next, id), installation, kind, name) ? next : null;
}

/** Stop allowing it: for one vault, or for all when `name` is null. Null: unknown project. */
export function withoutVaultReading(cfg, id, kind, name = null) {
  const project = readProject(cfg, id);
  if (!project) return null;
  const { [kind]: given, ...rest } = project;
  const kept = name === null || !Array.isArray(given) ? [] : given.filter((r) => r?.name !== name);
  return withProject(cfg, id, { ...rest, ...(kept.length ? { [kind]: kept } : {}) });
}

/** Allow the memory of the server at `address`, or stop allowing it (null). Null: no grant to add it to. */
export function withServerMemory(cfg, id, address, { installation, at, newId } = {}) {
  const project = readProject(cfg, id);
  if (!project) return null;
  const { serverMemory: _before, ...rest } = project;
  if (address === null) return withProject(cfg, id, rest);
  return grantHolds(cfg, project, installation)
    ? withProject(cfg, id, { ...rest, serverMemory: { address, id: newId, at, installation } }) : null;
}

/**
 * Allow the panel of ONE application one of `APPLICATION_RIGHTS`. Pure.
 * Null: the project is not allowed here, no such application, or `linking` where `actions` was not allowed.
 */
export function withApplicationRight(cfg, id, kind, application, { installation, at, newId }) {
  const project = readProject(cfg, id);
  if (!project || (kind === 'linking' && !actionsGrant(cfg, project, installation, application))) return null;
  const next = withProject(cfg, id, {
    ...project, [kind]: { ...(isObject(project[kind]) ? project[kind] : {}), [application]: { id: newId, at, installation } },
  });
  return applicationGrant(next, readProject(next, id), installation, kind, application) ? next : null;
}

/**
 * Stop allowing it: to one application's panel, or to all when `application` is null. Null: unknown project.
 * Without `actions` there is no `linking`: it goes with it.
 */
export function withoutApplicationRight(cfg, id, kind, application = null) {
  const project = readProject(cfg, id);
  if (!project) return null;
  const next = { ...project };
  for (const one of kind === 'actions' ? APPLICATION_RIGHTS : [kind]) {
    const kept = application === null || !isObject(next[one]) ? [] : Object.entries(next[one]).filter(([app]) => app !== application);
    if (kept.length) next[one] = Object.fromEntries(kept); else delete next[one];
  }
  return withProject(cfg, id, next);
}

/** Withdraw the authorization and every other one that goes with it. The project keeps its id. */
export function withoutPanelGrant(cfg, id) {
  const block = readPanelProjects(cfg);
  if (!block || !Object.hasOwn(block.projects, id)) return null;
  const { recent, conventions, serverMemory, actions, linking, ...project } = isObject(block.projects[id]) ? block.projects[id] : {};
  const { resume } = project;
  const isBare = [recent, conventions, serverMemory, actions, linking].every((given) => given === undefined);
  if (project.grant === null && !(isObject(resume) && resume.read) && isBare) return cfg;
  return withProject(cfg, id, { ...project, grant: null, ...(isObject(resume) ? { resume: { ...resume, read: null } } : {}) });
}
