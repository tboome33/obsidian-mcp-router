/**
 * Do the vaults of a panel's project answer, and opening one of them in
 * Obsidian. For the panel of an application the person allowed to change the
 * project (panel-projects.mjs, `actions`), when they press a button there.
 * `read_panel_state` contacts nobody and stays so.
 *
 * WHAT IS ASKED: one request to each vault of the project that is in use there,
 * all at once, under one delay. Not a paused one, one turned off, nor a
 * secondary while the project is restricted to its primary.
 *
 * WHAT IS SAID: `open` when the vault itself answered to its own key; `closed`
 * for a local vault without such an answer, `unreachable` for a remote one. The
 * words on screen keep the doubt: a silent vault may be a closed Obsidian, a
 * plugin turned off or another program on its port. None of it changes a right.
 */

import fs from 'node:fs';
import { pingVault } from '../rest-client.mjs';
import { isVaultKnownToObsidian, launchObsidianVault } from './obsidian-launcher.mjs';
import { isOffered } from './memory-view.mjs';
import { stillHolds } from './panel-actions.mjs';
import { panelActionsSource, placeOf, readAllowed } from './panel-projects.mjs';
import { endpointOf } from './vault-connection.mjs';
import { parseConfigText } from './workspace-bindings.mjs';

export const STATES_FORMAT = 1;

/** For all of them together. */
export const STATES_MS = 5000;

/** From the request to open to the vault's first answer: under the 12 seconds the Hermes plugin gives one request. */
export const OPEN_MS = 9000;
const OPEN_EVERY_MS = 700;

async function answers(cfg, name, { deadlineAt, findLocal, ping }) {
  const left = () => Math.max(1, deadlineAt - Date.now());
  const { endpoint } = await endpointOf(cfg, placeOf(cfg, name), { timeoutMs: left(), findLocal });
  if (!endpoint) return false;
  // Its own key accepted: something else on its port is not this vault.
  return (await ping({ name, ...endpoint, timeoutMs: left() }, { deadlineAt })).identity === 'confirmed';
}

/** The vaults that may be asked, in a project as its panel shows it. */
export function askable(state) {
  const isRestricted = state.vaults.some((v) => v.role === 'primary' && v.exclusive);
  return state.vaults.filter((v) => v.state === 'not-checked' && !v.paused && (v.role === 'primary' || !isRestricted));
}

/**
 * @returns {Promise<{ format: number, states: { status: 'found', at: string, vaults: { name: string, state: 'open'|'closed'|'unreachable' }[] } | { status: string } }>}
 */
export async function readPanelStates({ application, findLocal, ping = pingVault, timeoutMs = STATES_MS, ...server }) {
  const find = (cfg, here) => {
    const { target, ...why } = panelActionsSource(cfg, server.project, application, here);
    // Which vaults, and which they are: another answer afterwards, and nothing is said.
    return target ? { target: { identity: JSON.stringify([target.state, target.identities]), readId: target.allowedId, state: target.state } } : why;
  };
  const said = await readAllowed(server, find, async (cfg, { state }) => {
    const deadlineAt = Date.now() + timeoutMs;
    const vaults = await Promise.all(askable(state).map(async ({ name, kind }) => {
      const isOpen = await answers(cfg, name, { deadlineAt, findLocal, ping }).catch(() => false);
      return { name, state: isOpen ? 'open' : kind === 'local' ? 'closed' : 'unreachable' };
    }));
    return { status: 'found', at: new Date().toISOString(), vaults };
  }, 'stale');
  return { format: STATES_FORMAT, states: said.status === 'found' ? said : { status: ['refused', 'unknown'].includes(said.status) ? 'not-allowed' : said.status } };
}

/**
 * Open one local vault in Obsidian, by Obsidian's own id for that very folder,
 * then wait for it to answer. `opening`: asked, and no answer yet, which proves
 * neither that it opened nor that it did not.
 *
 * @returns {Promise<{ status: string }>}
 */
export async function applyOpening({ findLocal, ping = pingVault, launch = launchObsidianVault, known = isVaultKnownToObsidian, waitMs = OPEN_MS,
  readFile = (p) => fs.readFileSync(p, 'utf8'), ...server }, change, seal) {
  try {
    const cfg = parseConfigText(readFile(server.configPath));
    const deadlineAt = Math.min(Date.now() + waitMs, server.deadlineAt ?? Infinity);
    const { now, status } = stillHolds(cfg, server, seal);
    if (!now) return { status };
    if (!isOffered(change, { project: now.state, controls: now.controls })) return { status: 'refused' };
    const isUp = (until) => answers(cfg, change.value, { deadlineAt: until, findLocal, ping }).catch(() => false);
    if (await isUp(Math.min(deadlineAt, Date.now() + 1500))) return { status: 'done' };
    const entry = known(placeOf(cfg, change.value).folder, { includeId: true });
    if (entry.state !== 'known' || typeof entry.id !== 'string' || entry.id.trim() === '') return { status: 'refused' };
    // Withdrawn, or changed, while it was asked: nothing is opened.
    const again = stillHolds(parseConfigText(readFile(server.configPath)), server, seal);
    if (!again.now) return { status: again.status };
    if (!launch(entry.id, { timeoutMs: 2000 }).launched) return { status: 'failed' };
    while (Date.now() + OPEN_EVERY_MS < deadlineAt) {
      await new Promise((resolve) => { setTimeout(resolve, OPEN_EVERY_MS); });
      if (await isUp(deadlineAt)) return { status: 'done' };
    }
    return { status: 'opening' };
  } catch {
    return { status: 'failed' };
  }
}
