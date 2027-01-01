#!/usr/bin/env node
/**
 * panel-settings.mjs — reads and changes how the memory panel is shown for one
 * workspace, in the router config: the number of recent files a tile lists, and
 * whether the Family tab is hidden while the family vault is not in use there.
 * It also gives what the panel's library is drawn from, and writes a vault's
 * description. Claude's panel calls it (a hooks module has no Node of its own); it prints one
 * JSON object on stdout.
 *
 * Usage:
 *   node scripts/panel-settings.mjs status --workspace <dir>
 *   node scripts/panel-settings.mjs count  --workspace <dir> --most primary:<1-100>[,secondary:<1-100>][,family:<1-100>]
 *   node scripts/panel-settings.mjs family-tab --workspace <dir> --hidden|--shown
 *   node scripts/panel-settings.mjs favourite --workspace <dir> --vault <name> --on|--off
 *   node scripts/panel-settings.mjs describe --workspace <dir> --vault <name> --text <one line, 200 characters at most, empty to remove it>
 *
 * Every command answers:
 *   { counts: { primary, secondary, family }, hidesFamily, favourites: [name…],
 *     fixed: [name…], writableEverywhere: [name…], library: { since, books } }
 * `fixed`: the vaults whose rights are written for every workspace of this
 * computer, so no panel can change them for one; `writableEverywhere`: those of
 * them that a link would make writable at once. Names only, never an address or
 * a key. `library`: src/helpers/vault-library.mjs; a family vault that is not
 * activated in this workspace is not in it.
 *
 * Exit 1, with `{ error }`, on a bad call or a refused change; nothing is
 * written then. An error never quotes the config: it holds every vault's key.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { countOf, isDescription } from '../src/helpers/memory-view.mjs';
import { favouritesOf, readPanelSettings, withFavourite, withPanelSettings } from '../src/helpers/panel-settings.mjs';
import { descriptionOf, libraryOf, shelvedNames, withDescription } from '../src/helpers/vault-library.mjs';
import { alsoLockedEntries, alsoWritableEntries } from '../src/helpers/vault-slug.mjs';
import { canonicalWorkspaceKey, parseConfigText, updateConfigBindings } from '../src/helpers/workspace-bindings.mjs';
import { routerConfigPath } from '../src/helpers/workspace-hooks.mjs';

export class Refusal extends Error {}

const option = (args, name) => {
  const at = args.indexOf(name);
  return at >= 0 && at + 1 < args.length ? args[at + 1] : null;
};

function status(cfg, workspace, configPath) {
  const names = shelvedNames(cfg, workspace);
  return {
    ...readPanelSettings(cfg, workspace),
    // Only those this workspace may be told of.
    favourites: favouritesOf(cfg).filter((name) => names.includes(name)),
    fixed: [...new Set([...alsoLockedEntries(cfg), ...alsoWritableEntries(cfg)])],
    // In both lists, the strictest holds.
    writableEverywhere: alsoWritableEntries(cfg).filter((name) => !alsoLockedEntries(cfg).includes(name)),
    library: libraryOf(cfg, { configPath, workspace, names }),
  };
}

/** What the command does to the config, or null for `status`. */
function changeOf(args) {
  const settled = (next) => {
    // A newer version's settings are not written over.
    if (!next) throw new Refusal('the panel settings in the router config are in a form this version does not know. Nothing was changed.');
    return next;
  };
  const [command] = args;
  if (command === 'status') return null;
  if (command === 'count') {
    // All by one write, or none.
    const asked = (option(args, '--most') ?? '').split(',').map(countOf);
    if (asked.includes(null) || new Set(asked.map((one) => one.place)).size !== asked.length) throw new Refusal('--most must give primary, secondary or family a whole number from 1 to 100, each once, as in primary:10,family:5');
    return (cfg, workspace) => settled(withPanelSettings(cfg, workspace, { counts: Object.fromEntries(asked.map(({ place, count }) => [place, count])) }));
  }
  if (command === 'family-tab') {
    const isHidden = args.includes('--hidden');
    if (isHidden === args.includes('--shown')) throw new Refusal('exactly one of --hidden, --shown is required');
    return (cfg, workspace) => settled(withPanelSettings(cfg, workspace, { hidesFamily: isHidden }));
  }
  if (command === 'favourite') {
    const name = option(args, '--vault');
    const isOn = args.includes('--on');
    if (isOn === args.includes('--off')) throw new Refusal('exactly one of --on, --off is required');
    return (cfg, workspace) => {
      if (!shelvedNames(cfg, workspace).includes(name)) throw new Refusal('no vault of that name is known from this workspace. Nothing was changed.');
      return settled(withFavourite(cfg, name, isOn));
    };
  }
  if (command === 'describe') {
    const name = option(args, '--vault');
    const said = option(args, '--text');
    // What the panel showed: a text written elsewhere meanwhile is not written over unseen.
    const was = option(args, '--was');
    if (!isDescription(said)) throw new Refusal('--text must be one line of 200 characters at most');
    return (cfg, workspace) => {
      if (was !== null && was !== (descriptionOf(cfg, name) ?? '')) throw Object.assign(new Refusal('the description changed meanwhile. Nothing was changed.'), { isStale: true });
      const next = shelvedNames(cfg, workspace).includes(name) ? withDescription(cfg, name, said) : null;
      if (!next) throw new Refusal('no vault of that name can be described from this workspace. Nothing was changed.');
      return next;
    };
  }
  throw new Refusal('the command must be status, count, family-tab, favourite or describe');
}

export function run(args, configPath = routerConfigPath()) {
  const workspace = option(args, '--workspace');
  if (!workspace || canonicalWorkspaceKey(workspace) === null) throw new Refusal('--workspace <dir> is required');
  const change = changeOf(args);
  if (!change) return status(parseConfigText(fs.readFileSync(configPath, 'utf8')), workspace, configPath);
  const written = updateConfigBindings(configPath, (cfg) => change(cfg, workspace), { suppliesBinding: false });
  return status(written, workspace, configPath);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  try {
    process.stdout.write(`${JSON.stringify(run(process.argv.slice(2)))}\n`);
  } catch (err) {
    const error = err instanceof Refusal ? err.message : `the router config could not be read or written (${err?.code ?? 'error'}).`;
    process.stdout.write(`${JSON.stringify({ error, ...(err?.isStale ? { isStale: true } : {}) })}\n`);
    process.exit(1);
  }
}
