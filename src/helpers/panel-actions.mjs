/**
 * What a person can CHANGE from the memory panel of another application
 * (ChatGPT, Hermes), for the one project it shows. A closed list:
 *
 *   rights      the write tier of the primary: locked, soft, writable
 *   enrichment  the enrichment mode the project's folder asks for: off,
 *               ClaudeAsk, Hybrid. Never FullAuto, which no project may set
 *   primary     a secondary the panel shows takes the primary's place; the old
 *               primary stays as a secondary (`keepOld`) or leaves
 *   convention  one of the primary vault's conventions, on or off. It is written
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
import { ENRICHMENTS, isOffered, questionOf } from './memory-view.mjs';
import { UNKNOWN_PROJECT, isProjectId, panelActionsSource, readInstallationId } from './panel-projects.mjs';
import {
  bindingEntryAliases, bindingIncoherences, canonicalWorkspaceKey, parseConfigText, rawBindingEntry, readBinding, updateConfigBindings, withBinding,
} from './workspace-bindings.mjs';

export const CONTROLS_FORMAT = 1;
export const CHANGE_FORMAT = 1;

const ENRICH_KEY = 'OBSIDIAN_ROUTER_AUTO_ENRICH';

/** The only shapes a change may have: anything else is not one. */
export function checkChange(given) {
  const { action, value, keepOld, isOn, ...others } = given && typeof given === 'object' && !Array.isArray(given) ? given : {};
  if (Object.keys(others).length > 0 || typeof value !== 'string') return null;
  if (action === 'convention') return keepOld === undefined && typeof isOn === 'boolean' ? { action, value, isOn } : null;
  if (isOn !== undefined) return null;
  if (action === 'rights' && keepOld === undefined) return ['locked', 'soft', 'writable'].includes(value) ? { action, value } : null;
  if (action === 'enrichment' && keepOld === undefined) return ENRICHMENTS.includes(value) ? { action, value } : null;
  return action === 'primary' && typeof keepOld === 'boolean' ? { action, value, keepOld } : null;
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

/** What can be changed now, and the seal of everything that decides it. */
function look(cfg, { project, application }) {
  const { target } = panelActionsSource(cfg, project, application, { installation: readInstallationId() });
  if (!target) return null;
  const { state, workspace, allowedId, identities } = target;
  const controls = { status: 'allowed', links: hasOwnEntry(cfg, workspace), enrichment: enrichmentOf(workspace) };
  return {
    workspace, state, controls,
    seal: createHash('sha256').update(JSON.stringify([workspace, state, controls, allowedId, identities])).digest('hex'),
  };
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
    const now = look(parseConfigText(readFile(server.configPath)), server);
    return now ? say({ ...now.controls, project: now.state }, now.seal) : say({ status: 'not-allowed' });
  } catch {
    return say({ status: 'unreadable' });
  }
}

/** Is everything the person was shown still so, and still theirs to change? `{ now }`, or why not. */
export function stillHolds(cfg, server, seal) {
  const now = look(cfg, server);
  if (!now) return { status: 'not-allowed' };
  return typeof seal === 'string' && now.seal === seal ? { now } : { status: 'stale' };
}

/** Why this change is not made, or the state it would be made in. */
function judge(cfg, server, change, seal) {
  const { now, status } = stillHolds(cfg, server, seal);
  if (!now) return { status };
  return isOffered(change, { project: now.state, controls: now.controls }) ? { now } : { status: 'refused' };
}

/**
 * Before anything is asked or written: `{ status }` when the change cannot be
 * made, else `{ question }`, null when none is needed.
 */
export function prepareChange({ readFile = (p) => fs.readFileSync(p, 'utf8'), ...server }, change, seal, t) {
  try {
    const { now, status } = judge(parseConfigText(readFile(server.configPath)), server, change, seal);
    return now ? { question: questionOf(change, now.state, t) } : { status };
  } catch {
    return { status: 'failed' };
  }
}

/** The config with the change made, or null when what it changes moved at the last moment. */
function changed(cfg, { workspace, state, controls }, change) {
  if (change.action === 'enrichment') {
    // Inside the config's lock too: the authorization cannot go away meanwhile.
    // The router's own tools write that file under its lock alone, hence the second look.
    const isSame = () => enrichmentOf(workspace) === controls.enrichment;
    return upsertDotenvVarSync(envFile(workspace), ENRICH_KEY, change.value, { onlyIf: isSame }) ? cfg : null;
  }
  // From the entry as it is, not from what is shown: a vault that may not be named here stays where it was.
  const binding = readBinding(cfg, workspace);
  if (change.action === 'rights') return withBinding(cfg, workspace, { ...binding, primaryTier: { vault: binding.vault, mode: change.value } });
  const shown = state.vaults.find((v) => v.role === 'primary').name;
  return applyBindingWrite(cfg, workspace, {
    mode: BINDING_WRITE_MODE.REPLACE, primary: change.value, also: [...(change.keepOld ? [shown] : []), ...binding.also], confirmedVia: 'panel',
  });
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
  if (change.action !== 'convention') return { prepare: prepareChange, apply: applyChange };
  const { applyConvention, prepareConvention } = await import('./panel-conventions.mjs');
  return { prepare: prepareConvention, apply: applyConvention };
}
