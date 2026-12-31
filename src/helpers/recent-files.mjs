/**
 * recent-files.mjs — the recent files of ONE vault, from one of two lists that
 * are never merged:
 *
 *   - `router-writes`: what the router of THIS computer wrote there (kept in
 *     its own history file). The vault is not contacted.
 *   - `note-dates`: every note's date of last change, asked of the vault. It
 *     covers all its members and all its projects. It says when the file
 *     changed in that copy of the vault, never who changed it.
 *
 * Shared by the full router and the panel server. Reads only.
 */

import { noteDatesStrict } from '../rest-client.mjs';
import { RECENT_MAX, recentWrites } from './vault-activity.mjs';

/** The answer's format. A reader refuses one it does not know. */
export const RECENT_FORMAT = 1;

export const RECENT_LISTS = Object.freeze(['router-writes', 'note-dates']);

/** For the whole question to the vault, its connection and the body included. */
export const NOTE_DATES_TIMEOUT_MS = 10000;

/** The dates of a vault's notes may be asked further back than what the router keeps of its own writes. */
export const NOTE_DATES_MAX = 1000;

export const RECENT_INPUT = Object.freeze({
  type: 'object',
  properties: {
    vault: { type: 'string', description: 'Vault name. Required: one vault per call.' },
    list: {
      type: 'string',
      enum: [...RECENT_LISTS],
      description: '"router-writes": files the router of this computer wrote there; the vault is not contacted. "note-dates": the dates of all the vault\'s notes, asked of the vault.',
    },
    limit: { type: 'integer', minimum: 1, maximum: NOTE_DATES_MAX, description: `How many files at most, newest first. "router-writes": ${RECENT_MAX} at most. Ask for no more than needed.` },
  },
  required: ['vault', 'list', 'limit'],
  additionalProperties: false,
});

/** What both servers' descriptions say of an answer. */
export const RECENT_MEANING = 'status "found": files, newest first ({ path, at }), and total, how many the list holds before '
  + 'the limit. Say which list it is, and never merge the two. "router-writes" covers the files written through this '
  + 'computer\'s router since it records which vault it wrote to, a hundred per vault at most: an empty list does not prove that '
  + 'nothing was written. "note-dates" covers the whole vault, every member and every project: a date says when the '
  + 'note changed in this copy of the vault, never who changed it, and a synchronisation, a restored backup or a clock can '
  + 'move it. receivedAt is when the answer arrived. "unreachable": the vault gave no complete answer in time, often '
  + 'because it is closed. "unreadable": reason "history" (the history file cannot be read), "too-large" or '
  + '"no-valid-answer". Never present these as an empty list. ';

/** The arguments as given, or why they are refused. */
export function checkRecentArguments(args) {
  const given = args && typeof args === 'object' && !Array.isArray(args) ? args : {};
  const extra = Object.keys(given).some((k) => !Object.hasOwn(RECENT_INPUT.properties, k));
  const { vault, list, limit } = given;
  if (extra || typeof vault !== 'string' || vault === '') return { error: 'vault, list and limit are required, and nothing else.' };
  if (!RECENT_LISTS.includes(list)) return { error: `list must be one of ${RECENT_LISTS.map((l) => `"${l}"`).join(', ')}.` };
  const most = list === 'note-dates' ? NOTE_DATES_MAX : RECENT_MAX;
  if (!Number.isInteger(limit) || limit < 1 || limit > most) return { error: `limit must be a whole number from 1 to ${most} for "${list}".` };
  return { vault, list, limit };
}

/** Newest first, by path between equal dates. */
const newestFirst = (a, b) => b.mtime - a.mtime || (a.path < b.path ? -1 : 1);

/**
 * @param {string|null} configPath the history file is beside it
 * @param {{ name: string, source: string }} vault `source`: as `vaultSource` gives it
 * @param {number} limit
 */
export function readRouterWrites(configPath, { name, source }, limit) {
  const { status, ...rest } = recentWrites(configPath, name, source, limit);
  return status === 'found' ? { status, ...rest, receivedAt: new Date().toISOString() } : { status, reason: 'history' };
}

/**
 * Ask the vault once. No address and no error text in the answer.
 *
 * @param {object} vault a connection, as `rest-client.mjs` takes it
 */
export async function readNoteDates(vault, limit, { deadlineAt = Date.now() + NOTE_DATES_TIMEOUT_MS } = {}) {
  let notes;
  try {
    notes = await noteDatesStrict({ ...vault, timeoutMs: NOTE_DATES_TIMEOUT_MS }, { deadlineAt });
  } catch (err) {
    if (err?.kind === 'unreachable' || err?.kind === 'timeout') return { status: 'unreachable' };
    return { status: 'unreadable', reason: err?.reason === 'too-large' ? 'too-large' : 'no-valid-answer' };
  }
  const files = notes.sort(newestFirst).slice(0, limit).map(({ path, mtime }) => ({ path, at: new Date(mtime).toISOString() }));
  // The body may have come at the last moment: an answer is not given late.
  if (Date.now() > deadlineAt) return { status: 'unreachable' };
  return { status: 'found', total: notes.length, files, receivedAt: new Date().toISOString() };
}
