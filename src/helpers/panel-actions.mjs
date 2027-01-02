/**
 * What a person can CHANGE from the memory panel of another application
 * (ChatGPT, Hermes), for the one project it shows. A closed list:
 *
 *   rights      the write tier of the primary: locked, soft, writable
 *   enrichment  the enrichment mode the project's folder asks for: off,
 *               ClaudeAsk, Hybrid. Never FullAuto, which no project may set
 *   primary     a secondary the panel shows, or a vault that could be linked, takes the
 *               primary's place with the rights it had; the old primary stays as a
 *               secondary (`keepOld`) or leaves
 *   favourite   a vault starred, to be listed first where a primary is chosen
 *   pause       a secondary set aside, or taken back
 *   add         a registered vault, or several at once, linked as a secondary, where the person also
 *               allowed this panel to be told their names (`linking`)
 *   remove      a secondary, or several at once, unlinked: the vault stays registered, its notes stay
 *   reach       all the linked vaults, or the primary alone
 *   search      may the assistant search vaults that are not linked
 *   open        a local vault opened in Obsidian: panel-states.mjs does it
 *   count       how many recent files a tile lists
 *   family-tab  the Family tab hidden while the family vault is not in use
 *   family      the family vault's access CUT here. Never given: that is done
 *               on the computer, where its name may be told
 *   describe    the line that says what a vault of the project holds
 *   convention  one of a vault's conventions, or several at once, on or off. It is written
 *               in the vault, not in the settings: panel-conventions.mjs makes
 *               it, with the same checks and an authorization of its own
 *
 * WHAT HOLDS A CHANGE BACK, in this order, all of it looked at again inside the
 * config's own lock, at the moment of writing:
 *   1. the person allowed THIS application's panel to change THIS project
 *      (panel-projects.mjs, `actions`);
 *   2. everything the person was shown is still so, the vaults behind the names
 *      included. That is the SEAL: it stays with whoever holds the panel's
 *      requests (panel-server.mjs, the Hermes plugin's backend) and is never
 *      given to a page, which gets a random name for it instead;
 *   3. the change is one the panel offers in that state (`isOffered`,
 *      memory-view.mjs: the drawing and this module use the same function);
 *   4. where it widens what the assistant may do, the person said yes to the
 *      question of `questionOf`. HOW it was asked is the holder's business;
 *      `applyChange` is called only once the yes is there.
 *
 * It does not hold back an assistant that runs commands on this computer: such
 * an assistant can write the config itself. It keeps these changes out of what
 * the application offers its assistant.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { canonicalizeMode } from './auto-enrich-mode.mjs';
import { BINDING_WRITE_MODE, applyBindingWrite } from './binding-write.mjs';
import { readDotenvVarSync, upsertDotenvVarSync } from './dotenv-writer.mjs';
import { familyAccessMalformed, familyNamesFromConfig, readFamilyAccess, withWorkspaceActivation } from './family-access.mjs';
import { ENRICHMENTS, REACHES, SEARCHES, countOf, figuresOf, isDescription, isOffered, namesIn, questionOf, tierAsPrimary, MORE_MOST } from './memory-view.mjs';
import { isVaultKnownToObsidian } from './obsidian-launcher.mjs';
import { familyAliases } from './panel-family-names.mjs';
import { UNKNOWN_PROJECT, askable, isProjectId, linkableVaults, panelActionsSource, panelExcerptSource, placeOf, readInstallationId, shownWorkspace, vaultIdentity, withVaultLeft, withVaultShown } from './panel-projects.mjs';
import { favouritesOf, readPanelSettings, withFavourite, withPanelSettings } from './panel-settings.mjs';
import { descriptionOf, libraryOf, withDescription } from './vault-library.mjs';
import { alsoLockedEntries, alsoWritableEntries, vaultMarks } from './vault-slug.mjs';
import { ALWAYS_ON_HOOKS, OPT_IN_HOOKS, enabledHooks, globallyWiredHooks, isKnownState, parseState, readJson, readKnownSettings } from './workspace-hooks.mjs';
import { bindingEntryDigest, bindingEntryAliases, bindingIncoherences, canonicalWorkspaceKey, parseConfigText, rawBindingEntry, readBinding, updateConfigBindings, withBinding, } from './workspace-bindings.mjs';

/** Where the guide of the hooks is read, the panel's own language and section put after it. */
export const HOOK_GUIDES = 'https://github.com/tboome33/obsidian-mcp-router/blob/main/docs/features/';

export const CONTROLS_FORMAT = 1;
export const CHANGE_FORMAT = 1;

const ENRICH_KEY = 'OBSIDIAN_ROUTER_AUTO_ENRICH';

const isName = (value) => typeof value === 'string' && value !== '';
const oneOf = (...values) => (value) => values.includes(value);
const isYesNo = (value) => typeof value === 'boolean';

/** The other vaults moved by the same press. */
const areNames = (value) => Array.isArray(value) && value.length > 0 && value.length <= MORE_MOST && value.every(isName);
/** The figures of other places, saved by the same press. */
const areFigures = (value) => areNames(value) && value.every((one) => countOf(one) !== null);
/** Left out: `vault`, for the primary; `more` and `others`, for one change alone. */
const MAY_LACK = Object.freeze(['vault', 'more', 'others']);

/** For each action, what its value may be, and what goes with it. */
const SHAPES = Object.freeze({
  rights: { value: oneOf('locked', 'soft', 'writable'), vault: isName },
  enrichment: { value: oneOf(...ENRICHMENTS) },
  primary: { value: isName, keepOld: isYesNo },
  convention: { value: isName, isOn: isYesNo, vault: isName, more: areNames, others: areNames },
  favourite: { value: isName, isOn: isYesNo },
  pause: { value: isName, isOn: isYesNo },
  add: { value: isName, more: areNames },
  remove: { value: isName, more: areNames },
  reach: { value: oneOf(...REACHES) },
  search: { value: oneOf(...SEARCHES) },
  open: { value: isName },
  count: { value: (value) => countOf(value) !== null, more: areFigures },
  'family-tab': { value: oneOf('shown', 'hidden') },
  family: { value: oneOf('off') },
  describe: { value: isDescription, vault: isName },
});

export const ACTIONS = Object.freeze(Object.keys(SHAPES));

/** The only shapes a change may have: anything else is not one. */
export function checkChange(given) {
  if (!given || typeof given !== 'object' || Array.isArray(given) || typeof given.action !== 'string' || !Object.hasOwn(SHAPES, given.action)) return null;
  const { action, ...parts } = given;
  const shape = SHAPES[action];
  // Said with no value, a part is not there.
  const said = Object.fromEntries(Object.entries(parts).filter(([, part]) => part !== undefined));
  const isShaped = Object.keys(said).every((part) => Object.hasOwn(shape, part) && shape[part](said[part]))
    && Object.keys(shape).every((part) => MAY_LACK.includes(part) || said[part] !== undefined);
  return isShaped ? { action, ...said } : null;
}

const envFile = (workspace) => path.join(workspace, '.env');

/**
 * The mode the project's folder asks for, or null when it cannot be set from
 * here: the folder is not there, it is the person's own home, or its settings
 * file is a link or cannot be read. FullAuto written there is ignored by the
 * router, so it reads as the default.
 */
function enrichmentOf(workspace) {
  try {
    if (canonicalWorkspaceKey(workspace) === canonicalWorkspaceKey(os.homedir()) || !fs.statSync(workspace).isDirectory()) return null;
    if (fs.lstatSync(envFile(workspace), { throwIfNoEntry: false })?.isFile() === false) return null;
    const mode = canonicalizeMode(readDotenvVarSync(envFile(workspace), ENRICH_KEY) ?? '');
    return ENRICHMENTS.includes(mode) ? mode : 'ClaudeAsk';
  } catch {
    return null;
  }
}

/** May the rights and the primary be written: is there one entry, the project's own, read as it is written? */
function hasOwnEntry(cfg, workspace) {
  const raw = rawBindingEntry(cfg, workspace);
  return raw !== undefined && readBinding(cfg, workspace) !== null
    && bindingEntryAliases(cfg, workspace).length === 0 && bindingIncoherences(raw).length === 0;
}

/** Is this folder one Obsidian itself lists, in exactly these letters? Anything short of that is no. */
const isListed = (folder) => {
  const found = isVaultKnownToObsidian(folder, { includeId: true });
  return found.state === 'known' && typeof found.id === 'string' && found.id.trim() !== '';
};

/** The rights of a linked vault this project says nothing of: in both lists of the computer, the strictest holds. */
const tierEverywhere = (cfg, name) => (alsoLockedEntries(cfg).includes(name) ? 'locked' : alsoWritableEntries(cfg).includes(name) ? 'writable' : 'soft');

/** The same for the primary, once beside another: « never » where it is only another name of the family vault, closed as such. */
const besideFor = (cfg, name, aliases) => (aliases.includes(name) ? 'never' : tierEverywhere(cfg, name));

/** What can be changed now, and the seal of everything that decides it. */
function look(cfg, { project: id, application }) {
  const { target } = panelActionsSource(cfg, id, application, { installation: readInstallationId() });
  if (!target) return null;
  const { state, workspace, project, allowedId, linkingId, identities } = target;
  const links = hasOwnEntry(cfg, workspace);
  const everywhere = [...alsoLockedEntries(cfg), ...alsoWritableEntries(cfg)];
  const aliases = otherFamilyNames(cfg, linkingId !== null);
  const marks = new Map(Object.entries(vaultMarks(cfg)));
  const controls = {
    status: 'allowed',
    links,
    enrichment: enrichmentOf(workspace),
    search: links ? readBinding(cfg, workspace).searchScope ?? 'ask' : null,
    // Rights written for every project of this computer: they hold whatever is chosen here.
    fixed: state.vaults.filter((v) => v.role === 'secondary' && everywhere.includes(v.name)).map((v) => v.name),
    primaryBeside: besideFor(cfg, state.vaults.find((v) => v.role === 'primary')?.name, aliases),
    // Another name of the family vault, told since the project was allowed: a write about its link would be refused.
    settled: state.vaults.filter((v) => v.role === 'secondary' && !v.family && aliases.includes(v.name)).map((v) => v.name),
    openable: askable(target).filter((v) => v.kind === 'local')
      .filter((v) => isListed(placeOf(cfg, v.name).folder)).map((v) => v.name),
    // One that would be writable at once, for every project, is linked on the computer, where that is said.
    candidates: linkingId === null || !links ? null
      : linkableVaults(cfg, project, aliases)
        .filter((v) => tierEverywhere(cfg, v.name) !== 'writable')
        .map((v) => ({ ...v, isReadOnly: tierEverywhere(cfg, v.name) === 'locked' })),
    canDescribe: true,
    // Those of which a description may be proposed by the application's own AI.
    suggestable: state.vaults.map((v) => v.name).filter((vault) => panelExcerptSource(cfg, id, { installation: readInstallationId(), vault }).target),
    ...readPanelSettings(cfg, workspace),
  };
  // One whose name may not be told here is not told by its star either.
  controls.favourites = favouritesOf(cfg).filter((name) => [...state.vaults, ...(controls.candidates ?? [])].some((v) => v.name === name));
  return {
    id, workspace, project, state, controls, aliases,
    // The conventions' authorizations beside it: they matter to a change of the conventions alone.
    seal: [createHash('sha256').update(JSON.stringify([
      // The project's whole entry: a change to a vault this panel does not show counts too.
      bindingEntryDigest(cfg, workspace),
      workspace, state, controls, allowedId, linkingId, identities, target.isRestricted, (controls.candidates ?? []).map((v) => vaultIdentity(cfg, v.name)),
      // The exact address the router calls, which an identity kept with an authorization does not tell to the last slash.
      [...state.vaults, ...(controls.candidates ?? [])].map((v) => marks.get(v.name) ?? null),
      // What each vault is said to hold: a text written elsewhere meanwhile is seen before it is written over.
      state.vaults.map((v) => descriptionOf(cfg, v.name)),
    ])).digest('hex'), ...(Array.isArray(project.conventions) ? project.conventions : []).map((given) => given?.id)].join('.'),
  };
}

/**
 * Claude's automations in this workspace, as its files say: chosen there, or
 * wired for the whole computer. Shown, never changed from another application,
 * where none of them runs. Null: they could not be read.
 */
function hooksOf(configPath, workspace) {
  // A file that is not there turns nothing on; one that cannot be read says nothing at all.
  const read = (file) => {
    try {
      return readJson(file);
    } catch (err) {
      if (err?.code === 'ENOENT') return undefined;
      throw err;
    }
  };
  try {
    const chosen = read(path.join(path.dirname(configPath), 'workspace-hooks.json'));
    // Written by another version: what it turns on is not known.
    if (chosen !== undefined && !isKnownState(chosen)) return null;
    const on = enabledHooks(parseState(chosen), workspace);
    const everywhere = globallyWiredHooks(readKnownSettings());
    return { guides: HOOK_GUIDES, always: [...ALWAYS_ON_HOOKS], chosen: OPT_IN_HOOKS.map((name) => ({ name, isOn: on.includes(name), isEverywhere: everywhere.includes(name) })) };
  } catch {
    return null;
  }
}

/**
 * The library's books: the vaults this panel shows, and this computer's others.
 * Those are named where the person allowed their names; elsewhere a book is a
 * book. Outside the seal: a vault read meanwhile takes nothing back.
 */
function libraryHere(cfg, configPath, { workspace, project, state, controls, aliases }) {
  const named = [...state.vaults, ...(controls.candidates ?? [])].map((v) => v.name);
  const names = [...new Set([...named, ...linkableVaults(cfg, project, aliases).map((v) => v.name)])];
  return libraryOf(cfg, { configPath, workspace, names, canName: (name) => named.includes(name) });
}

/**
 * What tells one vault from another that is given its name: a hash, with this
 * computer's own id, so that no address can be found again from it.
 */
function marksHere(cfg, { state, controls }) {
  const marks = new Map(Object.entries(vaultMarks(cfg)));
  return [...state.vaults, ...(controls.candidates ?? [])].filter((v) => marks.has(v.name))
    .map((v) => ({ name: v.name, mark: createHash('sha256').update(JSON.stringify([readInstallationId(), marks.get(v.name)])).digest('hex') }));
}

/**
 * What the person may change here, with the project it was judged on: a page
 * draws both from this one answer.
 *
 * @param {{ project: string, configPath: string, application: string|null, readFile?: (p: string) => string }} server
 * @returns {{ said: { format: number, controls: object }, seal: string|null }} `seal` is for the holder alone
 */
export function readControls({ readFile = (p) => fs.readFileSync(p, 'utf8'), ...server }) {
  const say = (controls, seal = null) => ({ said: { format: CONTROLS_FORMAT, controls }, seal });
  if (server.project === UNKNOWN_PROJECT || !isProjectId(server.project)) return say({ status: 'not-allowed' });
  try {
    const cfg = parseConfigText(readFile(server.configPath));
    const now = look(cfg, server);
    if (now) return say({ ...now.controls, hooks: hooksOf(server.configPath, now.workspace), library: libraryHere(cfg, server.configPath, now), marks: marksHere(cfg, now), project: now.state }, now.seal);
    // How the panel is shown needs no leave to change anything.
    const workspace = shownWorkspace(cfg, server.project, { installation: readInstallationId() });
    return say({ status: 'not-allowed', ...(workspace !== null ? readPanelSettings(cfg, workspace) : {}) });
  } catch {
    return say({ status: 'unreadable' });
  }
}

/** Is everything the person was shown still so, and still theirs to change? `{ now }`, or why not. */
export function stillHolds(cfg, server, seal) {
  const now = look(cfg, server);
  if (!now) return { status: 'not-allowed' };
  return typeof seal === 'string' && now.seal.split('.')[0] === seal.split('.')[0] ? { now } : { status: 'stale' };
}

/**
 * The other names of the family vault, ONE list for what is offered and for
 * what is written: the config's, its http ports included, and, where vaults
 * may be linked, those the vaults' own files tell. Taken together, since a port
 * the config still keeps may have changed in the vault, and one name may lead
 * to the next by either.
 */
const otherFamilyNames = (cfg, isRead) => {
  const { vault: family } = readFamilyAccess(cfg);
  const names = [...familyNamesFromConfig(cfg), ...familyAliases(cfg, { isRead, isKept: true })];
  return [...new Set(names)].filter((name) => name !== family);
};

/** Why this change is not made, or the state it would be made in. */
function judge(cfg, server, change, seal) {
  const { now, status } = stillHolds(cfg, server, seal);
  if (!now) return { status };
  if (!isOffered(change, { project: now.state, controls: now.controls })) return { status: 'refused' };
  // A new primary too; the one it replaces is told by its place.
  return ['add', 'remove', 'primary'].includes(change.action) && namesIn(change).some((name) => now.aliases.includes(name) || name === readFamilyAccess(cfg).vault) ? { status: 'refused' } : { now };
}

/**
 * Before anything is asked or written: `{ status }` when the change cannot be
 * made, else `{ question }`, null when none is needed.
 */
export function prepareChange({ readFile = (p) => fs.readFileSync(p, 'utf8'), ...server }, change, seal, t) {
  try {
    const { now, status } = judge(parseConfigText(readFile(server.configPath)), server, change, seal);
    return now ? { question: questionOf(change, now.state, t, { controls: now.controls, isShared: true }) } : { status };
  } catch {
    return { status: 'failed' };
  }
}

/** The config with the change made, or null when what it changes moved at the last moment. */
function changed(cfg, { id, workspace, state, controls, aliases }, change) {
  if (change.action === 'enrichment') {
    // Inside the config's lock too: the authorization cannot go away meanwhile.
    // The router's own tools write that file under its lock alone, hence the second look.
    const isSame = () => enrichmentOf(workspace) === controls.enrichment;
    return upsertDotenvVarSync(envFile(workspace), ENRICH_KEY, change.value, { onlyIf: isSame }) ? cfg : null;
  }
  if (change.action === 'count') {
    return withPanelSettings(cfg, workspace, { counts: figuresOf(change) });
  }
  if (change.action === 'family-tab') return withPanelSettings(cfg, workspace, { hidesFamily: change.value === 'hidden' });
  if (change.action === 'favourite') return withFavourite(cfg, change.value, change.isOn);
  if (change.action === 'family') return familyAccessMalformed(cfg) ? null : withWorkspaceActivation(cfg, workspace, false);
  if (change.action === 'describe') return withDescription(cfg, change.vault ?? state.vaults.find((v) => v.role === 'primary').name, change.value);
  // From the entry as it is, not from what is shown: a vault that may not be named here stays where it was.
  const binding = readBinding(cfg, workspace);
  const shown = state.vaults.find((v) => v.role === 'primary').name;
  const linked = (primary, also, primaryMode) => applyBindingWrite(cfg, workspace, {
    // The person's own press, under the question that names the vault.
    mode: BINDING_WRITE_MODE.REPLACE, primary, also, primaryMode, confirmedVia: 'panel', allowGrowUnderNever: change.action === 'add' || change.action === 'primary',
  });
  const without = (names = [], name) => names.filter((n) => n !== name);
  switch (change.action) {
    case 'rights': {
      const { vault = shown, value } = change;
      if (vault === shown) return withBinding(cfg, workspace, { ...binding, primaryTier: { vault, mode: value } });
      return withBinding(cfg, workspace, {
        ...binding,
        alsoLocked: [...without(binding.alsoLocked, vault), ...(value === 'locked' ? [vault] : [])],
        alsoWritable: [...without(binding.alsoWritable, vault), ...(value === 'writable' ? [vault] : [])],
      });
    }
    case 'pause':
      return withBinding(cfg, workspace, { ...binding, alsoPaused: [...without(binding.alsoPaused, change.value), ...(change.isOn ? [change.value] : [])] });
    case 'reach':
      return withBinding(cfg, workspace, { ...binding, locked: change.value === 'primary' });
    case 'search':
      return withBinding(cfg, workspace, { ...binding, searchScope: change.value });
    case 'remove':
      return namesIn(change).reduce((next, name) => withVaultLeft(next, id, name), linked(binding.vault, binding.also.filter((name) => !namesIn(change).includes(name))));
    case 'add': {
      // Linked and shown by one write, or not at all.
      const installation = readInstallationId();
      return namesIn(change).reduce((next, name) => next && withVaultShown(next, id, name, { installation, aliases }), linked(binding.vault, [...binding.also, ...namesIn(change)]));
    }
    default: {
      // Not linked yet, it is linked and shown by the same write.
      const linkedOne = linked(change.value, [...(change.keepOld ? [shown] : []), ...binding.also], tierAsPrimary(state, change.value));
      const next = state.vaults.some((v) => v.name === change.value) ? linkedOne : withVaultShown(linkedOne, id, change.value, { installation: readInstallationId(), aliases });
      return change.keepOld || next === null ? next : withVaultLeft(next, id, shown);
    }
  }
}

/**
 * Make the change, if everything above still holds. The yes, where one is
 * needed, is the caller's to have obtained.
 *
 * @returns {{ status: 'done'|'stale'|'refused'|'not-allowed'|'busy'|'failed' }}
 */
export function applyChange(server, change, seal) {
  let status = 'failed';
  try {
    updateConfigBindings(server.configPath, (cfg) => {
      const { now, status: why } = judge(cfg, server, change, seal);
      if (!now) {
        status = why;
        return cfg;
      }
      const next = changed(cfg, now, change);
      status = next ? 'written' : 'stale';
      return next ?? cfg;
    });
    return { status: status === 'written' ? 'done' : status };
  } catch (err) {
    return { status: /another process is writing/.test(String(err?.message)) ? 'busy' : 'failed' };
  }
}

/**
 * The two steps of this change, in the same form whatever it is: `prepare`, then
 * `apply` once the yes is there. Both may contact the vault, so both are awaited.
 */
export async function stepsOf(change) {
  if (change.action === 'open') return { prepare: prepareChange, apply: (await import('./panel-states.mjs')).applyOpening };
  if (change.action !== 'convention') return { prepare: prepareChange, apply: applyChange };
  const { applyConvention, prepareConvention } = await import('./panel-conventions.mjs');
  return { prepare: prepareConvention, apply: applyConvention };
}
