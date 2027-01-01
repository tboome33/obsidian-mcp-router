/**
 * The conventions of one vault of a project, its primary or another, read and changed from the
 * memory panel of another application (ChatGPT, Hermes).
 *
 * They are the VAULT's, not the project's: they hold for every workspace and
 * every member that uses it. So they need an authorization of their own, one
 * vault at a time (panel-projects.mjs, `conventions`). It covers reading which
 * ones are on; changing one needs `actions` for that application as well, and
 * a vault the assistant may write in.
 *
 * A change is one convention, or several at once, turned on or off, never a file or a text chosen by
 * a page. It is judged twice, before the question and before writing, each time
 * on the vault as it is then; and what allows it is read again right before
 * every request that writes. The writing itself, its backup and its check are
 * the router's own tool's (tools/install-conventions.mjs).
 *
 * Each step has ONE deadline for all its requests: the applications stop
 * waiting after a while, and nothing may be written once they have.
 */

import fs from 'node:fs';
import { BACKUP_INFIX, installConventionsTool } from '../tools/install-conventions.mjs';
import { readFailureCategory, readVaultConventionsOverRest } from '../tools/vault-conventions.mjs';
import { detectConventions } from './claude-md-conventions.mjs';
import { loadConventionCatalogue } from './convention-catalogue.mjs';
import { isOffered, questionOf, turnedBy } from './memory-view.mjs';
import { stillHolds } from './panel-actions.mjs';
import { panelConventionsSource, readAllowed, readInstallationId } from './panel-projects.mjs';
import { endpointOf } from './vault-connection.mjs';
import { parseConfigText } from './workspace-bindings.mjs';

export const CONVENTIONS_FORMAT = 1;

/** One page for each convention: what it does, an example, its limits. */
export const CONVENTION_GUIDES = 'https://github.com/tboome33/obsidian-mcp-router/blob/main/docs/conventions/';

/** To read them, or to look before a question. With the two others, under the 60 seconds ChatGPT gives one call. */
export const LOOK_MS = 4000;

/** To look again, write and check. With the look before it, under the 12 seconds the Hermes plugin gives one request. */
export const WRITE_MS = 7000;

/** No write is sent with less than this left: it could not be checked in time. */
const ROOM_TO_WRITE_MS = 2000;

/**
 * Before the copy, room as well for what follows it: written, read back, then
 * the change. A slow vault is told by what its readings took, so that no copy
 * is left there for a change that will not be sent.
 */
const roomBeforeCopy = (spent) => ROOM_TO_WRITE_MS + spent / 5;

/** Every request to it ends at the deadline, whichever tool sends it. */
const until = (deadlineAt, name, endpoint) => ({
  name, ...endpoint, get timeoutMs() { return Math.max(1, deadlineAt - Date.now()); },
});

/** The library's conventions, on or off in this vault: `{ items }`, or `{ status }` when that cannot be told for certain. */
async function inForce(vault, deadlineAt) {
  const offered = loadConventionCatalogue().catalogue.filter((c) => !c.retired);
  const { candidates, unreadableLocations, canonicalFile } = await readVaultConventionsOverRest(vault, {}, { withBackups: false, deadlineAt });
  // Two files are two sets of rules, of which one is not followed: which one is the person's to say.
  // And the installer writes in none but the older file: beside the other, the table would be half of the truth.
  if (canonicalFile || candidates.length > 1) return { status: 'elsewhere' };
  if (offered.length === 0 || unreadableLocations.length > 0) return { status: 'failed' };
  const found = detectConventions(candidates[0]?.content ?? '', offered);
  // `twice`: written more than once, so that taking one out would leave it on. Which one is theirs is for the person to say.
  return { items: found.map(({ id, installed }) => ({ id, isOn: installed })), twice: found.filter((c) => c.duplicate).map((c) => c.id) };
}

const NOT_READ = { elsewhere: 'elsewhere', unknown: 'not-allowed', unavailable: 'not-allowed', unusable: 'silent', unreachable: 'silent' };

/**
 * Which conventions are on in a vault of the project; its primary when none is named.
 *
 * @param {{ project: string, configPath: string }} server
 * @returns {Promise<{ format: number, conventions: { status: 'found', vault: string, guides: string, items: { id: string, isOn: boolean }[] }
 *   | { status: 'not-allowed'|'silent'|'elsewhere'|'failed' } }>}
 */
export async function readPanelConventions({ findLocal, vault = null, ...server }) {
  const said = await readAllowed(server, (cfg, here) => panelConventionsSource(cfg, server.project, { ...here, vault }), async (cfg, target) => {
    const deadlineAt = Date.now() + LOOK_MS;
    const { endpoint, status } = await endpointOf(cfg, target, { timeoutMs: LOOK_MS, findLocal });
    if (!endpoint) return { status };
    try {
      const { items, status: why } = await inForce(until(deadlineAt, target.vault, endpoint), deadlineAt);
      return items ? { status: 'found', vault: target.vault, guides: CONVENTION_GUIDES, items } : { status: why };
    } catch (err) {
      return { status: (err?.category ?? readFailureCategory(err)) === 'error' ? 'failed' : 'unreachable' };
    }
  });
  const status = said.reason === 'not-authorized' ? 'not-allowed' : NOT_READ[said.status] ?? 'failed';
  return { format: CONVENTIONS_FORMAT, conventions: said.status === 'found' ? said : { status } };
}

/** The state this change would be made in, or why it is not made. */
async function judge({ findLocal, readFile = (p) => fs.readFileSync(p, 'utf8'), ...server }, change, seal, deadlineAt) {
  const look = () => {
    const cfg = parseConfigText(readFile(server.configPath));
    const { target } = panelConventionsSource(cfg, server.project, { installation: readInstallationId(), vault: change.vault ?? null });
    if (!target) return { status: 'not-allowed' };
    const seen = stillHolds(cfg, server, seal);
    if (!seen.now) return seen;
    // Withdrawn and given again: the person was asked under another authorization.
    return seal.split('.').slice(1).includes(target.readId) ? { cfg, now: seen.now, target } : { status: 'stale' };
  };
  const seen = look();
  if (!seen.target) return seen;
  const { cfg, now, target } = seen;
  const { endpoint } = await endpointOf(cfg, target, { timeoutMs: Math.max(1, deadlineAt - Date.now()), findLocal });
  if (!endpoint) return { status: 'failed' };
  const vault = until(deadlineAt, target.vault, endpoint);
  const { items, twice } = await inForce(vault, deadlineAt);
  if (!items) return { status: 'failed' };
  const turned = turnedBy(change);
  // Somebody else did one of them meanwhile: what the person saw is no longer so.
  if (items.some((c) => turned.some((one) => one.id === c.id && one.isOn === c.isOn))) return { status: 'stale' };
  if (!isOffered(change, { project: now.state, controls: now.controls, conventions: { status: 'found', items } })) return { status: 'refused' };
  if (turned.some((one) => !one.isOn && twice.includes(one.id))) return { status: 'twice' };
  /** Why it may not be written any more, or null. */
  const lost = () => {
    try {
      const again = look();
      if (!again.target) return again.status;
      return again.target.readId === target.readId ? null : 'stale';
    } catch {
      return 'failed';
    }
  };
  return { now, vault, lost };
}

/** The end of a step: its own, or that of the application's whole request where it is told (`deadlineAt`). */
const endOf = (server, ms) => Math.min(Date.now() + ms, server.deadlineAt ?? Infinity);

/** What the router's own tool is asked for: all of it in one write of the file. */
function idsOf(change) {
  const some = (isOn) => turnedBy(change).filter((one) => one.isOn === isOn).map((one) => one.id);
  return { ids: some(true), ...(some(false).length > 0 ? { remove: some(false) } : {}) };
}

/** As `prepareChange` (panel-actions.mjs), for a convention. */
export async function prepareConvention(server, change, seal, t) {
  try {
    const { now, status } = await judge(server, change, seal, endOf(server, LOOK_MS));
    return now ? { question: questionOf(change, now.state, t) } : { status };
  } catch {
    return { status: 'failed' };
  }
}

/**
 * As `applyChange` (panel-actions.mjs), for a convention. `unsure`: the vault
 * was sent the change, and did not say, or did not show, that it is made.
 */
export async function applyConvention(server, change, seal) {
  const startedAt = Date.now();
  const deadlineAt = endOf(server, WRITE_MS);
  // Kept here: the tool reports a refused write in words of its own.
  let held = null;
  let isSent = false;
  try {
    const { vault, lost, status } = await judge(server, change, seal, deadlineAt);
    if (!vault) return { status };
    vault.beforeWrite = (urlPath) => {
      // A backup beside the file changes nothing of the conventions.
      const isCopy = urlPath.includes(BACKUP_INFIX);
      const room = isCopy ? roomBeforeCopy(Date.now() - startedAt) : ROOM_TO_WRITE_MS;
      held = lost() ?? (deadlineAt - Date.now() < room ? 'slow' : null);
      if (held) throw new Error('not written');
      isSent ||= !isCopy;
    };
    const { written, verified } = await installConventionsTool({ resolveVault: () => vault }, idsOf(change));
    // Somebody else did it since the look above: not this change.
    if (!written) return { status: 'stale' };
    return { status: verified ? 'done' : 'unsure' };
  } catch (err) {
    if (held) return { status: held };
    if (err?.kind === 'conflict') return { status: 'stale' };
    // Any other answer than "not found" comes from a route that is there: the plugin is not what is missing.
    if (err?.kind === 'cas_unavailable') return { status: err.status === 404 ? 'no-bridge' : 'failed' };
    // An answer that refuses proves that nothing was written; silence proves nothing.
    const isRefusal = err?.status >= 400 && err?.status < 500;
    return { status: isSent && !isRefusal ? 'unsure' : 'failed' };
  }
}
