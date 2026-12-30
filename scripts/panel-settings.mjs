#!/usr/bin/env node
/**
 * panel-settings.mjs — reads and changes how the memory panel is shown for one
 * workspace, in the router config: the number of recent files a tile lists, and
 * whether the Family tab is hidden while the family vault is not in use there.
 * Claude's panel calls it (a hooks module has no Node of its own); it prints one
 * JSON object on stdout.
 *
 * Usage:
 *   node scripts/panel-settings.mjs status --workspace <dir>
 *   node scripts/panel-settings.mjs count  --workspace <dir> --place primary|secondary|family --most <1-100>
 *   node scripts/panel-settings.mjs family-tab --workspace <dir> --hidden|--shown
 *
 * Every command answers:
 *   { counts: { primary, secondary, family }, hidesFamily,
 *     fixed: [name…], writableEverywhere: [name…] }
 * `fixed`: the vaults whose rights are written for every workspace of this
 * computer, so no panel can change them for one; `writableEverywhere`: those of
 * them that a link would make writable at once. Names only, never an address or
 * a key.
 *
 * Exit 1, with `{ error }`, on a bad call or a refused change; nothing is
 * written then. An error never quotes the config: it holds every vault's key.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { RECENT_DEFAULTS, isRecentCount } from '../src/helpers/memory-view.mjs';
import { readPanelSettings, withPanelSettings } from '../src/helpers/panel-settings.mjs';
import { alsoLockedEntries, alsoWritableEntries } from '../src/helpers/vault-slug.mjs';
import { canonicalWorkspaceKey, parseConfigText, updateConfigBindings } from '../src/helpers/workspace-bindings.mjs';
import { routerConfigPath } from '../src/helpers/workspace-hooks.mjs';

export class Refusal extends Error {}

const option = (args, name) => {
  const at = args.indexOf(name);
  return at >= 0 && at + 1 < args.length ? args[at + 1] : null;
};

function status(cfg, workspace) {
  return {
    ...readPanelSettings(cfg, workspace),
    fixed: [...new Set([...alsoLockedEntries(cfg), ...alsoWritableEntries(cfg)])],
    // In both lists, the strictest holds.
    writableEverywhere: alsoWritableEntries(cfg).filter((name) => !alsoLockedEntries(cfg).includes(name)),
  };
}

/** What the command asks to change, or null for `status`. */
function changeOf(args) {
  const [command] = args;
  if (command === 'status') return null;
  if (command === 'count') {
    const place = option(args, '--place');
    const most = Number(option(args, '--most') ?? NaN);
    if (!Object.hasOwn(RECENT_DEFAULTS, place ?? '')) throw new Refusal('--place must be primary, secondary or family');
    if (!isRecentCount(most)) throw new Refusal('--most must be a whole number from 1 to 100');
    return { counts: { [place]: most } };
  }
  if (command === 'family-tab') {
    const isHidden = args.includes('--hidden');
    if (isHidden === args.includes('--shown')) throw new Refusal('exactly one of --hidden, --shown is required');
    return { hidesFamily: isHidden };
  }
  throw new Refusal('the command must be status, count or family-tab');
}

export function run(args, configPath = routerConfigPath()) {
  const workspace = option(args, '--workspace');
  if (!workspace || canonicalWorkspaceKey(workspace) === null) throw new Refusal('--workspace <dir> is required');
  const change = changeOf(args);
  if (!change) return status(parseConfigText(fs.readFileSync(configPath, 'utf8')), workspace);
  const written = updateConfigBindings(configPath, (cfg) => {
    const next = withPanelSettings(cfg, workspace, change);
    // A newer version's settings are not written over.
    if (!next) throw new Refusal('the panel settings in the router config are in a form this version does not know. Nothing was changed.');
    return next;
  }, { suppliesBinding: false });
  return status(written, workspace);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  try {
    process.stdout.write(`${JSON.stringify(run(process.argv.slice(2)))}\n`);
  } catch (err) {
    const error = err instanceof Refusal ? err.message : `the router config could not be read or written (${err?.code ?? 'error'}).`;
    process.stdout.write(`${JSON.stringify({ error })}\n`);
    process.exit(1);
  }
}
