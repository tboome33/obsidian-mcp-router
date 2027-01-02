#!/usr/bin/env node
/**
 * workspace-hooks.mjs — reads and changes which opt-in hooks run in a
 * workspace. The vault panel's administration console calls it (a hooks
 * module has no Node of its own); it prints one JSON object on stdout.
 *
 * Usage:
 *   node scripts/workspace-hooks.mjs status --workspace <dir>
 *   node scripts/workspace-hooks.mjs set --workspace <dir> --hook <name> --on|--off
 *   node scripts/workspace-hooks.mjs set --workspace <dir> --hooks '{"on":[name…],"off":[name…]}'
 *
 * `status` answers:
 *   { workspace, file, alwaysOn: [name…],
 *     optIn: [{ name, enabled, global }…] }
 * where `global` says the hook is still wired machine-wide in
 * ~/.claude/settings.json: it runs in every workspace whatever is chosen here
 * (`setup-vault.mjs --uninstall-hooks` takes those entries out).
 *
 * With `--hooks`, all are written at once, or none: one that is already as asked,
 * or on for the whole computer, changed since the person was shown it.
 *
 * `set` writes the choice and answers the new status. Exit 1, with
 * `{ error }`, on a bad call.
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { acquireLock, lockPathFor } from '../src/helpers/file-lock.mjs';
import { jsonOnce } from '../src/helpers/json-once.mjs';
import {
  ALWAYS_ON_HOOKS,
  OPT_IN_HOOKS,
  enabledHooks,
  globallyWiredHooks,
  parseState,
  readKnownRaw,
  readKnownState,
  readKnownSettings,
  withHookKept,
  workspaceHooksPath,
  writeState,
} from '../src/helpers/workspace-hooks.mjs';

/** The panel gives the whole command ten seconds. */
const LOCK_WAIT_MS = 5_000;

function option(args, name) {
  const at = args.indexOf(name);
  return at >= 0 && at + 1 < args.length ? args[at + 1] : null;
}

const OPTIONS = ['--workspace', '--hook', '--hooks', '--on', '--off', '--was'];

/** The hooks of one saving, each with the state it was shown in: the other one. */
function severalOf(text) {
  const said = jsonOnce(text);
  const names = (key) => said[key] ?? [];
  const isSaid = said !== null && typeof said === 'object' && Object.entries(said).every(([key, list]) => ['on', 'off'].includes(key) && Array.isArray(list));
  const all = !isSaid ? [] : [...names('on').map((name) => ({ name, isOn: true, was: 'off' })), ...names('off').map((name) => ({ name, isOn: false, was: 'on' }))];
  if (all.length === 0 || new Set(all.map((one) => one.name)).size !== all.length || all.some((one) => !OPT_IN_HOOKS.includes(one.name))) {
    throw new Error('--hooks must be {"on":[name…],"off":[name…]}, each an opt-in hook, and each once');
  }
  return all;
}

export function status(workspace, file = workspaceHooksPath(), settings = readKnownSettings()) {
  const enabled = enabledHooks(readKnownState(file), workspace);
  const global = globallyWiredHooks(settings);

  return {
    workspace,
    file,
    alwaysOn: [...ALWAYS_ON_HOOKS],
    optIn: OPT_IN_HOOKS.map((name) => ({ name, enabled: enabled.includes(name), global: global.includes(name) })),
  };
}

/** `settingsNow`: the user's Claude Code settings, read when they are judged on and not before, and once. */
export function run(args, file = workspaceHooksPath(), settingsNow = readKnownSettings, waitMs = LOCK_WAIT_MS) {
  const [command] = args;
  // Given twice, which one was meant cannot be told.
  const twice = OPTIONS.find((name) => args.indexOf(name) !== args.lastIndexOf(name));
  if (twice) throw new Error(`${twice} is given twice`);
  const workspace = option(args, '--workspace');
  if (!workspace) {
    throw new Error('--workspace <dir> is required');
  }
  if (command === 'status') {
    return status(workspace, file, settingsNow());
  }
  if (command === 'set') {
    const isSeveral = args.includes('--hooks');
    const hook = option(args, '--hook');
    const isOn = args.includes('--on');
    // Several at once: these two options and nothing beside them, or a part of what was asked may be missing.
    if (isSeveral ? args.length !== 5 || ![args[1], args[3]].every((arg) => ['--workspace', '--hooks'].includes(arg)) || workspace.startsWith('--') : !hook || isOn === args.includes('--off')) {
      throw new Error('set needs --hook <name> and exactly one of --on, --off, or --hooks alone');
    }
    // `--was`: the state the person was asked about. In another one meanwhile, or on for the whole computer, nothing is written.
    const was = option(args, '--was');
    if (args.includes('--was') && was !== 'on' && was !== 'off') throw new Error('--was needs on or off');
    const asked = isSeveral ? severalOf(option(args, '--hooks')) : [{ name: hook, isOn, was }];
    // Read, judged and written in one go: another session's change is neither missed nor lost.
    const release = acquireLock(lockPathFor(file, 'workspace-hooks'), { waitMs });
    if (!release) throw new Error('the hooks are being changed by another session. Nothing was changed; try again.');
    let settings;
    try {
      settings = settingsNow();
      const raw = readKnownRaw(file);
      const enabled = enabledHooks(parseState(raw), workspace);
      const wired = globallyWiredHooks(settings);
      if (asked.some((one) => one.was !== null && (wired.includes(one.name) || one.was !== (enabled.includes(one.name) ? 'on' : 'off')))) {
        throw Object.assign(new Error('this hook changed meanwhile. Nothing was changed.'), { isStale: true });
      }
      writeState(asked.reduce((next, one) => withHookKept(next, workspace, one.name, one.isOn), raw), file);
    } finally {
      release();
    }

    return status(workspace, file, settings);
  }
  throw new Error(`unknown command: ${command ?? '(none)'}`);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  try {
    process.stdout.write(`${JSON.stringify(run(process.argv.slice(2)))}\n`);
  } catch (err) {
    process.stdout.write(`${JSON.stringify({ error: err.message, ...(err.isStale ? { isStale: true } : {}) })}\n`);
    process.exit(1);
  }
}
