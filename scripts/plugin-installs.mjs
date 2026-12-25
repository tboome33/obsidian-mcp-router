#!/usr/bin/env node
/**
 * plugin-installs.mjs — `obsidian-mcp-router --plugin-installs [--json]`.
 *
 * Read-only. Lists every install Claude Code has recorded for the router plugin
 * in ~/.claude/plugins/installed_plugins.json, and names the redundant ones: a
 * `scope: project` / `local` entry beside the user install, a git worktree's
 * entry, an entry whose folder no longer exists, versions that diverge — with,
 * for each folder that still exists, the command that removes its entry.
 * It never runs that command and writes nothing. The logic is
 * src/helpers/plugin-install-audit.mjs.
 *
 * Exit codes: 0 one active user install and no folder install;
 * 1 something to report (redundant / vanished entries, no user install, or the
 * user install disabled); 2 usage, or installed_plugins.json unreadable.
 */

import {
  auditPluginInstalls,
  formatPluginInstallAudit,
  ROUTER_PLUGIN_KEY,
} from '../src/helpers/plugin-install-audit.mjs';

const USAGE = `Usage:
  obsidian-mcp-router --plugin-installs [--json] [--plugin <name@marketplace>]

Read-only. Reports redundant installs of the plugin (default ${ROUTER_PLUGIN_KEY})
and prints the cleanup command for each folder; runs nothing.`;

function main(argv) {
  const args = argv.slice(2).filter((a) => a !== '--plugin-installs');
  let json = false;
  let pluginKey = ROUTER_PLUGIN_KEY;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--json') json = true;
    else if (a === '--plugin' && /^[A-Za-z0-9._-]+@[A-Za-z0-9._-]+$/.test(args[i + 1] || '')) pluginKey = args[++i];
    else if (a === '-h' || a === '--help') { process.stdout.write(USAGE + '\n'); return 0; }
    else { process.stderr.write(`Unknown argument: ${a}\n${USAGE}\n`); return 2; }
  }
  const audit = auditPluginInstalls({ pluginKey });
  if (json) process.stdout.write(JSON.stringify(audit, null, 2) + '\n');
  else process.stdout.write(formatPluginInstallAudit(audit) + '\n');
  if (audit.error && audit.error !== 'missing') return 2;
  return audit.healthy ? 0 : 1;
}

process.exitCode = main(process.argv);
