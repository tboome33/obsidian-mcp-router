/**
 * How the memory panel is shown for one workspace, the same in every
 * application: how many recent files a tile lists, and whether the Family tab is
 * hidden while the family vault is not activated there.
 *
 *   panelSettings: { version: 1, workspaces: { "<key>": { counts: { primary, secondary, family }, hidesFamily } } }
 *
 * Kept in the router's config, by exact workspace: nothing is taken from a
 * parent folder. It is about the drawing only. It gives no access, reads
 * nothing, and changes no authorization: a larger number shows more lines of a
 * list the panel may already read.
 *
 * `secondary` is ONE number for all the secondary vaults, and the numbers go
 * with the place (primary, secondary, family), not with the vault that is in it.
 */

import { canonicalWorkspaceKey } from './workspace-bindings.mjs';
import { RECENT_DEFAULTS, isRecentCount } from './memory-view.mjs';

export const PANEL_SETTINGS_KEY = 'panelSettings';
const VERSION = 1;

const isObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

/** The workspaces of the block; null when it is there in a form this version does not know. */
function blockOf(cfg) {
  const block = isObject(cfg) ? cfg[PANEL_SETTINGS_KEY] : undefined;
  if (block === undefined) return {};
  return isObject(block) && block.version === VERSION && isObject(block.workspaces) ? block.workspaces : null;
}

/**
 * The settings of this workspace. What is missing, or written in a way this
 * version does not know, reads as the default: only the drawing depends on it.
 *
 * @returns {{ counts: { primary: number, secondary: number, family: number }, hidesFamily: boolean }}
 */
export function readPanelSettings(cfg, workspace) {
  const key = canonicalWorkspaceKey(workspace);
  const all = blockOf(cfg) ?? {};
  const own = key !== null && Object.hasOwn(all, key) && isObject(all[key]) ? all[key] : {};
  const counts = isObject(own.counts) ? own.counts : {};
  return {
    counts: Object.fromEntries(Object.entries(RECENT_DEFAULTS).map(([place, most]) => [place, isRecentCount(counts[place]) ? counts[place] : most])),
    hidesFamily: own.hidesFamily === true,
  };
}

/**
 * The config with these settings changed for this workspace. Pure. Null when the
 * block is in a form this version does not know: it is not written over.
 *
 * @param {{ counts?: Partial<Record<'primary'|'secondary'|'family', number>>, hidesFamily?: boolean }} change
 */
export function withPanelSettings(cfg, workspace, change) {
  const key = canonicalWorkspaceKey(workspace);
  const all = blockOf(cfg);
  if (key === null || all === null) return null;
  const before = readPanelSettings(cfg, workspace);
  const counts = { ...before.counts, ...change.counts };
  const hidesFamily = change.hidesFamily ?? before.hidesFamily;
  if (!Object.keys(RECENT_DEFAULTS).every((place) => isRecentCount(counts[place])) || Object.keys(counts).length !== Object.keys(RECENT_DEFAULTS).length
    || typeof hidesFamily !== 'boolean') return null;
  return { ...cfg, [PANEL_SETTINGS_KEY]: { version: VERSION, workspaces: { ...all, [key]: { counts, hidesFamily } } } };
}
