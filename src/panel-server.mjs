/**
 * The panel server: what `--panel-project <id>` starts instead of the router.
 *
 * It answers one question, "what does the panel show for this project", and
 * can do nothing else. It is a separate module on purpose: it never loads
 * `index.mjs` or `registry.mjs`, so there is no project file read, no binding
 * imported, no default vault, no watcher and no vault upkeep to switch off.
 * It writes nothing, opens nothing and contacts no vault.
 *
 * The config is read again on every call and nothing of it is kept: a
 * withdrawn authorization is refused at the next call. The file also holds the
 * vaults' API keys; they are parsed with it, never used, kept or answered.
 */

import fs from 'node:fs';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { parseConfigText } from './helpers/workspace-bindings.mjs';
import {
  UNKNOWN_PROJECT, isProjectId, panelProjectState, readInstallationId, unknownProjectState, unreadableConfigState,
} from './helpers/panel-projects.mjs';

export const PANEL_TOOL = Object.freeze({
  name: 'read_panel_state',
  description: 'Reads what the memory panel shows for the one project this server was started for: its name and the '
    + 'vaults the person allowed. For each vault: role (primary, secondary, or null for a family vault used without '
    + 'being bound), family (true: it is the shared family vault), kind (local or remote), writeTier (the rights set in the project: "writable", "soft" = '
    + 'ask the person before each write, "locked" = read only), paused (set aside in this project, whatever its '
    + 'rights), exclusive (the project is set to use that primary only; a primary that is not shown may be set so too) and state. All of it is what the settings say: '
    + 'no vault is contacted, so nothing here proves that a vault answers or that a write would succeed. state '
    + '"not-checked": never present the vault as open, closed or unreachable; "disabled": turned off in the router; '
    + '"incomplete": its settings lack an address or a key. A vault that is missing may exist and not be allowed '
    + 'here: do not conclude that there is none. Takes no argument: the project is chosen by the person when the '
    + 'server is set up, never in a call. status "unknown": the server was started without a project. status '
    + '"refused": reason "not-authorized" means that no valid authorization exists on this computer, '
    + '"config-unreadable" that the settings could not be read. In these cases, say so and do not guess the project. '
    + 'Reads only.',
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
});

/** Read the state once. Every failure is an answer, never an exception. */
export function readPanelState({ project, configPath, readFile = (p) => fs.readFileSync(p, 'utf8') }) {
  // Without a project there is nothing to look up: the config is not opened.
  if (project === UNKNOWN_PROJECT || !isProjectId(project)) return unknownProjectState();
  try {
    return panelProjectState(parseConfigText(readFile(configPath)), project, { installation: readInstallationId() });
  } catch {
    return unreadableConfigState();
  }
}

const refusal = (text) => ({ content: [{ type: 'text', text }], isError: true });

export async function startPanelServer({ project, configPath, version }) {
  const server = new Server({ name: 'obsidian-mcp-router', version }, { capabilities: { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: [PANEL_TOOL] }));
  server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
    // The same words for a tool of the full router and for an invented name.
    if (params.name !== PANEL_TOOL.name) return refusal('This server only reads the panel state. No other tool is available.');
    if (params.arguments !== undefined && Object.keys(params.arguments).length > 0) {
      return refusal('read_panel_state takes no argument. The project is set when the server is started.');
    }
    const state = readPanelState({ project, configPath });
    return { content: [{ type: 'text', text: JSON.stringify(state) }], structuredContent: state };
  });
  await server.connect(new StdioServerTransport());
  // No project, vault or path: this line lands in the application's log.
  process.stderr.write('[obsidian-mcp-router] Panel server ready (reads the panel state only).\n');
}
