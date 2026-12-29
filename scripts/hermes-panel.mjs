#!/usr/bin/env node
/**
 * hermes-panel.mjs — writes the memory panel's plugin for Hermes Desktop.
 *
 *   node scripts/hermes-panel.mjs --project <id> --to <Hermes' plugins folder>
 *
 * It copies src/hermes-panel/obsidian-router-panel/ into that folder and writes,
 * beside it, `panel.json`: this node, this router, its config and the one
 * project the panel shows. It allows nothing (scripts/panel-project.mjs does),
 * turns nothing on in Hermes and touches no other file. It writes over a folder it
 * wrote itself and refuses any other. Run it again after
 * updating the router or to show another project. To remove the panel, turn the
 * plugin off in Hermes and delete that folder.
 *
 * Prints one JSON object; exit 1 with `{ error }` on a refusal.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { isFullPath } from '../src/helpers/panel-launch.mjs';
import { isProjectId } from '../src/helpers/panel-projects.mjs';
import { routerConfigPath } from '../src/helpers/workspace-hooks.mjs';

const NAME = 'obsidian-router-panel';
const WRITTEN_BY = 'obsidian-mcp-router scripts/hermes-panel.mjs';
const home = fileURLToPath(new URL('../src/hermes-panel/', import.meta.url));

/** The plugin's files, and nothing a run may have left beside them. */
export const FILES = Object.freeze(['plugin.yaml', '__init__.py', 'dashboard/manifest.json', 'dashboard/plugin_api.py', 'desktop/plugin.js']);

class Refusal extends Error {}

const isThere = (file) => fs.lstatSync(file, { throwIfNoEntry: false });

/** Did this command write that folder? Its settings say so. */
function isOurs(folder) {
  const file = path.join(folder, 'panel.json');
  try {
    return isThere(folder).isDirectory() && isThere(file).isFile() && JSON.parse(fs.readFileSync(file, 'utf8')).writtenBy === WRITTEN_BY;
  } catch {
    return false;
  }
}

export function run(args) {
  const values = new Map();
  for (let i = 0; i < args.length; i += 2) {
    if (!['--project', '--to'].includes(args[i]) || values.has(args[i]) || args[i + 1] === undefined) {
      throw new Refusal('expected: --project <id> --to <plugins folder>');
    }
    values.set(args[i], args[i + 1]);
  }
  const project = values.get('--project');
  const to = values.get('--to');
  if (!isProjectId(project)) throw new Refusal('--project must be an id given by panel-project.mjs');
  if (!isFullPath(to) || !isThere(to)?.isDirectory()) throw new Refusal('--to must be the full path of an existing folder');
  // As in panel-project.mjs: the project was allowed in one config, and the panel must read that one.
  if (process.env.OBSIDIAN_ROUTER_CONFIG && !isFullPath(process.env.OBSIDIAN_ROUTER_CONFIG)) throw new Refusal('OBSIDIAN_ROUTER_CONFIG must be a full path');
  const folder = path.join(to, NAME);
  // Only a folder this script wrote is written over: never a link, nor someone else's plugin.
  if (isThere(folder) && !isOurs(folder)) {
    throw new Refusal(`${NAME} is already there and was not written by this command. Nothing was changed. If a run cut short left it, delete that folder and run this again.`);
  }
  for (const name of [...FILES, 'panel.json', 'dashboard', 'desktop']) {
    if (isThere(path.join(folder, name))?.isSymbolicLink()) throw new Refusal(`${NAME} holds a link. Nothing was changed.`);
  }
  const settings = { writtenBy: WRITTEN_BY, node: process.execPath, ask: path.join(home, 'ask.mjs'), project, config: routerConfigPath() };
  fs.mkdirSync(folder, { recursive: true });
  // First, so that a copy cut short after this is known as this command's: running it again makes it whole.
  fs.writeFileSync(path.join(folder, 'panel.json'), `${JSON.stringify(settings, null, 2)}\n`);
  for (const name of FILES) {
    fs.mkdirSync(path.dirname(path.join(folder, name)), { recursive: true });
    fs.copyFileSync(path.join(home, NAME, name), path.join(folder, name));
  }
  return { written: folder, project };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.stdout.write(`${JSON.stringify(run(process.argv.slice(2)), null, 2)}\n`);
  } catch (err) {
    process.stdout.write(`${JSON.stringify({ error: err instanceof Refusal ? err.message : `the command failed (${err?.code ?? 'error'}).` })}\n`);
    process.exit(1);
  }
}
