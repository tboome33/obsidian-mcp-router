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
 * only, never by an MCP tool:
 *
 *   { "version": 1, "installation": "<hash>", "projects": { "<id>": {
 *       "workspace": "<canonical key>",
 *       "bindingKey": "<canonical key of the entry that binds it>",
 *       "label": "<name the person chose>",
 *       "grant": null | { "at": "<ISO date>", "vaults": [{ "name", "identity" }] } } } }
 *
 *   - THE ID IS THE PROJECT'S, THE GRANT IS SEPARATE. A revoked project keeps
 *     its id with `grant: null`; allowing it again needs no change in the
 *     application's settings, and an id never comes to name another project.
 *   - A GRANT NAMES EACH VAULT BY WHAT IT IS (`vaultIdentity`), not only by its
 *     name: a name reused for another vault is not covered.
 *   - A VAULT ADDED LATER IS NOT SHOWN UNTIL ALLOWED, and one that is unbound
 *     leaves the grant at once (`withoutUnboundGrants`, applied by the one
 *     writer of bindings), so binding it again asks again.
 *   - IT GRANTS SHOWING THE PANEL, nothing else. No write goes through it.
 *
 * The answer never says that something was left out: two configs that differ
 * only by a hidden or a not-yet-allowed vault give the same answer. What still
 * waits for an authorization is told by the local script, to the person.
 *
 * This keeps projects apart; it is no barrier against a program that can
 * already run commands or read files on this computer.
 */

import os from 'node:os';
import { createHash } from 'node:crypto';
import { canonicalWorkspaceKey } from './workspace-key.mjs';
import { familyAccessMalformed, familyVaultBlocked, vaultIdentityKeysInConfig } from './family-access.mjs';
import { bindableVaultNames } from './vault-slug.mjs';
import {
  PANEL_PROJECTS_KEY, PANEL_PROJECTS_VERSION, boundVaults, panelProjectBinding,
} from './workspace-bindings.mjs';
import { safeForMessage } from './sanitize.mjs';

export { PANEL_PROJECTS_KEY, PANEL_PROJECTS_VERSION };

/** The value that says "started without knowing the project". */
export const UNKNOWN_PROJECT = 'unknown';

/** The answer's format. A reader refuses one it does not know. */
export const PANEL_STATE_FORMAT = 1;

export const MAX_LABEL = 80;

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function isProjectId(value) {
  return typeof value === 'string' && ID.test(value);
}

/**
 * The computer and the config file an authorization was given on. A config
 * copied to another computer brings folders and addresses that may be other
 * vaults there, so its authorizations do not travel with it.
 */
export function installationId(configPath, hostname = os.hostname()) {
  const machine = String(hostname).toLowerCase().split('.')[0];
  return createHash('sha256').update(`${machine}\n${canonicalWorkspaceKey(configPath)}`).digest('hex');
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
  if (!isObject(p) || typeof p.workspace !== 'string' || !p.workspace
    || typeof p.bindingKey !== 'string' || !p.bindingKey
    || typeof p.label !== 'string' || !p.label.trim()) return null;
  return p;
}

/**
 * The bound vaults that may be named for this project's workspace at all: a
 * registered vault that is not the family vault left inactive there.
 */
export function nameableVaults(cfg, project) {
  const registered = bindableVaultNames(cfg);
  return boundVaults(panelProjectBinding(cfg, project)).filter((name) => registered.has(name)
    && !familyVaultBlocked(cfg, project.workspace, { vaultName: name }));
}

/** Of those, the ones the person allowed, still the same vaults. */
function allowedVaults(cfg, project) {
  const granted = new Map(project.grant.vaults
    .filter((v) => isObject(v) && typeof v.name === 'string' && typeof v.identity === 'string')
    .map((v) => [v.name, v.identity]));
  return nameableVaults(cfg, project).filter((name) => granted.has(name) && granted.get(name) === vaultIdentity(cfg, name));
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
 * @param {{ installation: string }} here
 */
export function panelProjectState(cfg, id, { installation }) {
  // While the family block cannot be read, which vault it protects is not
  // known for certain: nothing is named.
  if (familyAccessMalformed(cfg)) return refused('config-unreadable');
  const project = readProject(cfg, id);
  // One answer for an id never given, a revoked one and one from another
  // computer: the caller learns nothing about which ids exist.
  if (!project || readPanelProjects(cfg).installation !== installation
    || !isObject(project.grant) || !Array.isArray(project.grant.vaults)) return refused('not-authorized');
  const shown = allowedVaults(cfg, project);
  const primary = panelProjectBinding(cfg, project)?.vault ?? null;
  return {
    format: PANEL_STATE_FORMAT,
    project: {
      status: 'known',
      label: safeForMessage(project.label, MAX_LABEL),
      // Null whether there is none, or it may not be named: never told apart.
      primary: shown.includes(primary) ? primary : null,
      secondaries: shown.filter((name) => name !== primary),
    },
  };
}

/** Ids and grants, for the person, on their own computer. */
export function listPanelProjects(cfg, { installation }) {
  const block = readPanelProjects(cfg);
  if (!block) return [];
  return Object.keys(block.projects).map((id) => {
    const project = readProject(cfg, id);
    if (!project) return { id, malformed: true };
    const active = isObject(project.grant) && Array.isArray(project.grant.vaults) && block.installation === installation;
    const shown = active ? allowedVaults(cfg, project) : [];
    return {
      id,
      label: project.label,
      workspace: project.workspace,
      allowed: active,
      vaults: shown,
      waiting: nameableVaults(cfg, project).filter((name) => !shown.includes(name)),
    };
  });
}

/**
 * Allow the panel to show `workspace`'s project: its bound vaults, as they are
 * now. The same workspace keeps its id. Pure: returns a new config.
 *
 * @param {object} cfg
 * @param {{ workspace: string, bindingKey: string, label: string|null, installation: string, newId: string, at: string }} given
 * @returns {{ next: object, id: string }}
 */
export function withPanelGrant(cfg, { workspace, bindingKey, label, installation, newId, at }) {
  const block = readPanelProjects(cfg);
  // From another computer: every id there was given for other folders.
  const projects = block && block.installation === installation ? block.projects : {};
  const known = Object.keys(projects).find((id) => readProject(cfg, id)?.workspace === workspace);
  const id = known ?? newId;
  const project = { workspace, bindingKey, label: label ?? projects[id]?.label };
  const vaults = nameableVaults(cfg, project)
    .map((name) => ({ name, identity: vaultIdentity(cfg, name) }))
    .filter((v) => v.identity !== null);
  return {
    id,
    vaults: vaults.map((v) => v.name),
    next: {
      ...cfg,
      [PANEL_PROJECTS_KEY]: {
        version: PANEL_PROJECTS_VERSION,
        installation,
        projects: { ...projects, [id]: { ...project, grant: { at, vaults } } },
      },
    },
  };
}

/** Withdraw the authorization. The project keeps its id. */
export function withoutPanelGrant(cfg, id) {
  const block = readPanelProjects(cfg);
  if (!block || !Object.hasOwn(block.projects, id)) return null;
  const project = block.projects[id];
  if (isObject(project) && project.grant === null) return cfg;
  return {
    ...cfg,
    [PANEL_PROJECTS_KEY]: {
      ...block,
      projects: { ...block.projects, [id]: { ...(isObject(project) ? project : {}), grant: null } },
    },
  };
}
