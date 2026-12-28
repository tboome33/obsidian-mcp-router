/**
 * panel-launch.mjs — reads `--panel-project` from the command line.
 *
 * node: builtins only: the launcher and serve-http.mjs both load this before
 * anything else is known to be installed.
 */

import path from 'node:path';

export const PANEL_FLAG = '--panel-project';

/**
 * Does this path name the same place from any folder and any drive? On
 * Windows `\\config.json` counts as absolute, and is read on the current drive.
 */
export function isFullPath(p, api = path) {
  return typeof p === 'string' && api.isAbsolute(p) && (api.sep !== '\\' || api.parse(p).root.length > 1);
}

/**
 * Which application this server is set up in. Written by the person in that
 * application's settings, never deduced from what a connection says of itself:
 * only a server that was told can offer changes, and only its application's.
 */
export const APPLICATION_FLAG = '--panel-app';

/** Hermes is not here: its changes never go through an MCP server (hermes-panel/ask.mjs). */
const APPLICATIONS = ['chatgpt'];

/**
 * Is this the panel server's command line, and is it well formed?
 *
 * The flag's PRESENCE decides, whatever follows it: a mistake in its value
 * must never start the full router instead. Only `--panel-app` and `--config`
 * may go with it.
 *
 * @param {string[]} argv
 * @param {{ config?: string }} [host] the host's own config path, if it sets one
 * @returns {null | { error: string } | { project: string, configPath: string|null, application?: string }}
 */
export function parsePanelLaunch(argv, { config } = {}) {
  if (!argv.some((a) => a === PANEL_FLAG || a.startsWith(`${PANEL_FLAG}=`))) return null;
  let project = null;
  let configPath = null;
  let application = null;
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === APPLICATION_FLAG) {
      if (application !== null) return { error: `${a} is given twice.` };
      application = argv[i += 1];
      if (!APPLICATIONS.includes(application)) return { error: `${a} takes one value: ${APPLICATIONS.join(', ')}.` };
      continue;
    }
    const isProject = a === PANEL_FLAG;
    if (!isProject && a !== '--config' && a !== '-c') {
      return { error: `${PANEL_FLAG} <id> can only be used with ${APPLICATION_FLAG} <name> and --config <path>.` };
    }
    const value = argv[i += 1];
    if (typeof value !== 'string' || value === '' || value.startsWith('-')) {
      return { error: isProject ? `${PANEL_FLAG} needs a project id, or "unknown".` : `${a} needs a path.` };
    }
    if ((isProject ? project : configPath) !== null) return { error: `${a} is given twice.` };
    if (isProject) project = value; else configPath = value;
  }
  configPath ??= config || null;
  // A relative path would be read from the folder the application happened to
  // start in: exactly the guess this mode exists to avoid.
  if (configPath !== null && !isFullPath(configPath)) return { error: 'the config path must be absolute, drive included on Windows.' };
  return { project, configPath, ...(application ? { application } : {}) };
}
