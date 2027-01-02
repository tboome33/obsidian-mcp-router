#!/usr/bin/env node
/**
 * One question of the memory panel in Hermes Desktop, and its answer.
 *
 *   node src/hermes-panel/ask.mjs --panel-project <id> [--config <path>] < question.json
 *
 * Hermes hands every tool of an MCP server to its assistant, the ones meant for
 * a panel included. So the panel has its own way in, through its plugin, and
 * nothing is added to the server the assistant uses.
 *
 * The question goes to the very panel server every application gets
 * (../panel-server.mjs), held in this process: the same authorizations and the
 * same page as in ChatGPT. The list of questions is closed:
 *   { "page": true }                          -> { "page": "<!doctype html>..." }
 *   { "tool": "...", "arguments": { ... } }   -> { "result": <the tool's result> }
 *   { "controls": true }                      -> { "said": { ... }, "seal": "..." }
 *   { "conventions": true, "vault": absent | "..." } -> { "said": { ... } }
 *   { "states": true }                        -> { "said": { ... } }
 *   { "excerpt": true, "vault": absent | "...", "language": "fr"|"en" } -> { "said": { ... } }
 *   { "change": { ... }, "seal": "...", "language": "fr"|"en", "confirmed": false|true }
 *                                              -> { "said": { ... }, "question": absent | { ... } }
 * and of the recent files, only what this computer's router wrote. Each may say
 * `until`: the time (ms) after which nobody waits for the answer.
 *
 * The last five are what may be changed or checked here (../helpers/panel-actions.mjs,
 * ../helpers/panel-conventions.mjs, ../helpers/panel-states.mjs, ../helpers/panel-excerpt.mjs).
 * They are asked by the plugin's backend alone, never by the page: it keeps the
 * seal, and says `confirmed` only for the question it was given and that the
 * person answered in Hermes' own window. The panel server is not involved, so
 * the one the assistant uses has nothing that changes a setting.
 * A failure exits 1 with nothing on stdout.
 */

import { readFileSync } from 'node:fs';
import { parsePanelLaunch } from '../helpers/panel-launch.mjs';
import { routerConfigPath } from '../helpers/workspace-hooks.mjs';

/** The readings the page draws. The other tool of that server is the assistant's. */
const READINGS = new Set(['read_panel_state', 'read_recent_files', 'read_server_memory']);

/** Room for the most vaults one change moves, with long names whose every letter is written as a code. */
const MAX_QUESTION = 1_000_000;

async function answerChange({ change, seal, language, confirmed }, server) {
  const { CHANGE_FORMAT, checkChange, stepsOf } = await import('../helpers/panel-actions.mjs');
  const { pageWords } = await import('../memory-page/page.mjs');
  const say = (status) => ({ said: { format: CHANGE_FORMAT, change: { status } } });
  const wanted = checkChange(change);
  if (!wanted) return say('refused');
  const { prepare, apply } = await stepsOf(wanted);
  const { status, question } = await prepare(server, wanted, seal, pageWords(language));
  if (status) return say(status);
  if (question && confirmed !== true) return { ...say('confirm'), question };
  return say((await apply(server, wanted, seal)).status);
}

async function answer(question, launch) {
  // `until`: when the plugin stops waiting. Counted by the plugin, it includes the start of this program.
  const deadlineAt = Number.isFinite(question?.until) ? question.until : undefined;
  const given = { project: launch.project, configPath: launch.configPath ?? routerConfigPath(), application: 'hermes', deadlineAt };
  // Loaded here: a missing dependency then ends as any other failure.
  if (question?.controls === true) return (await import('../helpers/panel-actions.mjs')).readControls(given);
  if (question?.conventions === true) {
    const vault = typeof question.vault === 'string' && question.vault !== '' ? question.vault : null;
    return { said: await (await import('../helpers/panel-conventions.mjs')).readPanelConventions({ ...given, vault }) };
  }
  if (question?.excerpt === true) {
    const vault = typeof question.vault === 'string' && question.vault !== '' ? question.vault : null;
    return { said: await (await import('../helpers/panel-excerpt.mjs')).readPanelExcerpt({ ...given, vault, language: question.language }) };
  }
  if (question?.states === true) return { said: await (await import('../helpers/panel-states.mjs')).readPanelStates(given) };
  if (question?.change !== undefined) return answerChange(question, given);
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js');
  const { createPanelServer } = await import('../panel-server.mjs');
  const { PAGE_TYPE } = await import('../memory-page/page.mjs');
  const server = createPanelServer({ project: given.project, configPath: given.configPath, version: 'hermes' });
  const client = new Client({ name: 'obsidian-router-panel', version: '1' }, {
    capabilities: { extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: [PAGE_TYPE] } } },
  });
  const [here, there] = InMemoryTransport.createLinkedPair();
  await server.connect(there);
  await client.connect(here);
  if (question?.page === true) {
    const { resources } = await client.listResources();
    const { contents } = await client.readResource({ uri: resources[0].uri });
    return { page: contents[0].text };
  }
  if (!READINGS.has(question?.tool)) throw new Error('not a question of the panel');
  // The other list contacts the vault, which this page never asks for.
  if (question.tool === 'read_recent_files' && question.arguments?.list !== 'router-writes') throw new Error('not a question of the panel');
  return { result: await client.callTool({ name: question.tool, arguments: question.arguments ?? {} }) };
}

try {
  const launch = parsePanelLaunch(process.argv.slice(2));
  if (!launch || launch.error || launch.application) throw new Error('not started for a project');
  const asked = readFileSync(0, 'utf8');
  if (asked.length > MAX_QUESTION) throw new Error('too long');
  process.stdout.write(JSON.stringify(await answer(JSON.parse(asked), launch)));
} catch (err) {
  // The code alone: a message may quote a path or a name.
  process.stderr.write(`[obsidian-mcp-router] The panel's question was not answered (${err?.code ?? 'error'}).\n`);
  process.exitCode = 1;
}
