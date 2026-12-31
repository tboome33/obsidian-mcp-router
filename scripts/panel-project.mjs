#!/usr/bin/env node
/**
 * panel-project.mjs — lets the memory panel of another application (ChatGPT,
 * Hermes) show one project, or takes that back. Prints one JSON object.
 *
 * No MCP tool does this, on purpose: it is the person's act, never a call a
 * model can make (src/helpers/panel-projects.mjs).
 *
 * Usage:
 *   node scripts/panel-project.mjs allow  --workspace <dir> [--label <text>]
 *   node scripts/panel-project.mjs list
 *   node scripts/panel-project.mjs revoke --project <id>
 *   node scripts/panel-project.mjs resume --workspace <dir> [--label <text>] [--source primary]
 *   node scripts/panel-project.mjs allow-resume  --project <id>
 *   node scripts/panel-project.mjs revoke-resume --project <id>
 *   node scripts/panel-project.mjs allow-recent  --project <id> --vault <name>
 *   node scripts/panel-project.mjs revoke-recent --project <id> [--vault <name>]
 *   node scripts/panel-project.mjs allow-conventions  --project <id> --vault <name>
 *   node scripts/panel-project.mjs revoke-conventions --project <id> [--vault <name>]
 *   node scripts/panel-project.mjs allow-excerpt  --project <id> --vault <name>
 *   node scripts/panel-project.mjs revoke-excerpt --project <id> [--vault <name>]
 *   node scripts/panel-project.mjs allow-server-memory  --project <id> --server <address>
 *   node scripts/panel-project.mjs revoke-server-memory --project <id>
 *   node scripts/panel-project.mjs allow-actions  --project <id> --app <chatgpt|hermes|chatgpt,hermes>
 *   node scripts/panel-project.mjs revoke-actions --project <id> [--app <the same>]
 *   node scripts/panel-project.mjs allow-linking  --project <id> --app <chatgpt|hermes|chatgpt,hermes>
 *   node scripts/panel-project.mjs revoke-linking --project <id> [--app <the same>]
 *
 * `allow` covers the vaults of that workspace NOW (the bound ones, and the family
 * vault where it is activated), and answers the id to
 * write in the application's settings:
 *   node bin/obsidian-mcp-router.mjs --panel-project <id>
 * Run it again after adding a vault; the id stays the same. `--label` is the
 * name the panel shows, required the first time. `list` shows what each
 * project may show, and which vaults still wait to be allowed.
 *
 * `resume` says where the project's resume note goes (goal, last decision, next
 * step): one vault, one path. The first time it registers the project and
 * settles its primary vault as the one that holds the note; that lets nobody
 * read it. The place then stays the same when the primary changes, until
 * `--source primary` settles the new one. The note itself is never written,
 * moved or deleted here.
 *
 * `allow-resume` lets every application that starts this project's server READ
 * THE TEXT of that note. `allow` alone does not. `revoke` withdraws every
 * authorization of the project.
 *
 * `allow-recent` lets them read the names and dates of the files of ONE vault:
 * those the router of this computer wrote there, for any project, AND those of
 * ALL the notes of that vault, its other members' included. `revoke-recent`
 * without `--vault` withdraws every vault's.
 *
 * `allow-conventions` lets the PANEL read which writing conventions are on in ONE
 * vault. The page shows them where
 * `allow-actions` is given too: it can then turn them on and off, and they change for every workspace and
 * every member that uses this vault. `revoke-conventions` without `--vault`
 * withdraws every vault's.
 *
 * `allow-excerpt` lets the PANEL have a description of ONE vault proposed by the
 * application's own AI, when the person presses that button: its name, the names of 60 of
 * its pages at most and the beginning of its home page are then sent to that AI.
 * It needs `allow-actions` too. `revoke-excerpt` without `--vault` withdraws every
 * vault's.
 *
 * `allow-server-memory` lets them read how much memory the dedicated server at
 * that address has left. The address is the one of its view agent.
 *
 * `allow-actions` lets the PANEL of the applications named change this
 * project's settings: the rights and the pause of its linked vaults, which one is
 * the primary, unlinking one, how far the assistant may search, the wiki
 * enrichment, what the panel shows. It also lets that panel ask those vaults
 * whether they answer, and open in Obsidian those of this computer. `allow`
 * alone lets nothing be changed. What widens the
 * assistant's rights is asked again each time. ChatGPT's server must also be
 * told its application: add `--panel-app chatgpt` to its command.
 * `revoke-actions` without `--app` withdraws every application's.
 *
 * `allow-linking`, on top of it, shows that panel the NAMES of this computer's
 * other vaults, so that the person can link one to the project there. The
 * family vault is never among them. A vault linked that way is shown to every
 * application that starts this project's server; its files, its conventions and its text
 * still have to be allowed apart.
 *
 * Exit 1 with `{ error }` on a refusal; the config is left as it was, except that a
 * refused `resume` withdraws the vaults the project no longer has, and says so. Errors never
 * quote the config: it holds every vault's API key.
 */

import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

import { routerConfigPath } from '../src/helpers/workspace-hooks.mjs';
import {
  canonicalWorkspaceKey, inheritedBindingSource, parseConfigText, rawBindingEntry, updateConfigBindings,
} from '../src/helpers/workspace-bindings.mjs';
import { familyAccessMalformed, familyActiveInConfig } from '../src/helpers/family-access.mjs';
import { familyAliases } from '../src/helpers/panel-family-names.mjs';
import {
  ACTING_APPLICATIONS, MAX_LABEL, ensureInstallationId, installationFile, isProjectId, listPanelProjects, panelProjectsMalformed, readInstallationId, withPanelGrant,
  resumePath, withApplicationRight, withoutApplicationRight, withResumeReading, withResumeSource, withServerMemory, withVaultReading, withoutPanelGrant, withoutVaultReading,
} from '../src/helpers/panel-projects.mjs';
import { normalAddress } from '../src/helpers/server-memory.mjs';
import { isFullPath } from '../src/helpers/panel-launch.mjs';
import { resumeTemplate } from '../src/helpers/project-resume.mjs';

// An error said as it is; any other one is reported by its code only.
export class Refusal extends Error {}

const OPTIONS = {
  allow: ['--workspace', '--label'], list: [], revoke: ['--project'],
  resume: ['--workspace', '--label', '--source'], 'allow-resume': ['--project'], 'revoke-resume': ['--project'],
  'allow-recent': ['--project', '--vault'], 'revoke-recent': ['--project', '--vault'],
  'allow-conventions': ['--project', '--vault'], 'revoke-conventions': ['--project', '--vault'],
  'allow-excerpt': ['--project', '--vault'], 'revoke-excerpt': ['--project', '--vault'],
  'allow-server-memory': ['--project', '--server'], 'revoke-server-memory': ['--project'],
  'allow-actions': ['--project', '--app'], 'revoke-actions': ['--project', '--app'],
  'allow-linking': ['--project', '--app'], 'revoke-linking': ['--project', '--app'],
};

function parse(args) {
  const [command, ...rest] = args;
  if (!Object.hasOwn(OPTIONS, command ?? '')) throw new Refusal(`expected one command: ${Object.keys(OPTIONS).join(', ')}`);
  const values = new Map();
  for (let i = 0; i < rest.length; i += 2) {
    const name = rest[i];
    if (!OPTIONS[command].includes(name)) throw new Refusal(`unknown option for ${command}`);
    if (values.has(name)) throw new Refusal(`${name} is given twice`);
    if (rest[i + 1] === undefined) throw new Refusal(`${name} needs a value`);
    values.set(name, rest[i + 1]);
  }
  return { command, values };
}

function checkedLabel(label) {
  if (label === undefined) return null;
  const text = label.trim();
  // eslint-disable-next-line no-control-regex
  if (text === '' || text.length > MAX_LABEL || /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(text)) {
    throw new Refusal(`--label must be 1 to ${MAX_LABEL} characters on one line`);
  }
  return text;
}

/** The folder's name as a label, when the person gives none. */
function folderLabel(dir) {
  // eslint-disable-next-line no-control-regex
  return path.basename(dir).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, '').trim().slice(0, MAX_LABEL) || 'project';
}

function readConfig(configPath) {
  try {
    return parseConfigText(fs.readFileSync(configPath, 'utf8'));
  } catch (err) {
    throw new Refusal(`cannot read the router config (${err?.code ?? 'not valid JSON'}). Nothing was changed.`);
  }
}

function refuseMalformed(cfg) {
  if (familyAccessMalformed(cfg)) {
    throw new Refusal('the family vault setting in the router config is malformed. Choose the family vault again first. Nothing was changed.');
  }
  if (panelProjectsMalformed(cfg)) {
    throw new Refusal('the panelProjects block of the router config is not in a form this version knows. Nothing was changed.');
  }
}

// The servers refuse a relative setting: allowing in a config they will not
// read would leave the person with an authorization that does nothing.
function ownConfigPath() {
  const set = process.env.OBSIDIAN_ROUTER_CONFIG;
  if (set && !isFullPath(set)) throw new Refusal('OBSIDIAN_ROUTER_CONFIG must be an absolute path, drive included on Windows. Nothing was changed.');
  return routerConfigPath();
}

export function run(args, configPath = ownConfigPath(), { now = () => new Date().toISOString(), newId = randomUUID } = {}) {
  const { command, values } = parse(args);

  if (command === 'list') {
    const cfg = readConfig(configPath);
    refuseMalformed(cfg);
    return { projects: listPanelProjects(cfg, { installation: readInstallationId(), aliases: familyAliases(cfg) }) };
  }

  let answer;
  let change;
  // Said once the config is written: the command failed, but a right was lost on the way.
  let refusedAfter = null;
  if (command === 'allow' || command === 'resume') {
    const dir = values.get('--workspace');
    // Relative would mean "wherever this was run from": said, not guessed.
    if (!isFullPath(dir)) throw new Refusal('--workspace <absolute folder> is required');
    const label = checkedLabel(values.get('--label'));
    const source = values.get('--source');
    if (source !== undefined && source !== 'primary') throw new Refusal('--source takes one value: primary');
    const workspace = canonicalWorkspaceKey(dir);
    change = (cfg) => {
      refuseMalformed(cfg);
      // A git worktree may take its binding from its main checkout. Which entry
      // that is, is settled HERE, by the person's act; the server never follows
      // a folder's own files to find one.
      const own = rawBindingEntry(cfg, dir) !== undefined;
      const inherited = own ? null : inheritedBindingSource(cfg, dir);
      // `resume` goes on without a binding: a project that lost its own loses its rights below.
      if (command === 'allow' && !own && !inherited && !familyActiveInConfig(cfg, dir)) throw new Refusal('this workspace has no vault bound yet. Bind one first. Nothing was changed.');
      const given = {
        workspace,
        bindingKey: inherited ? canonicalWorkspaceKey(inherited.from) : workspace,
        label,
        installation: readInstallationId(),
        newId: newId(),
        at: now(),
        aliases: familyAliases(cfg),
      };
      if (command === 'resume') {
        const found = withResumeSource(cfg, { ...given, label: label ?? folderLabel(dir), usePrimary: source === 'primary' });
        if (found.vault === null) {
          refusedAfter = 'no vault can hold this note: the project has no primary vault that can be shown, or the vault settled earlier is no longer the same one. '
            + 'Bind a primary vault, or run it again with --source primary. '
            + (found.next === cfg ? 'Nothing was changed.' : 'This folder takes its vaults from elsewhere now: those the project no longer has were withdrawn from what was allowed.');
          return found.next;
        }
        answer = {
          id: found.id, vault: found.vault, path: resumePath(found.id), isPrimary: found.isPrimary, readable: found.readable, template: resumeTemplate(found.id),
        };
        return found.next;
      }
      const { next, id, vaults } = withPanelGrant(cfg, given);
      if (!next.panelProjects.projects[id].label) throw new Refusal('--label <text> is required the first time');
      if (vaults.length === 0) throw new Refusal('no vault of this workspace can be shown. Nothing was changed.');
      answer = { id, vaults };
      // Last, once nothing can refuse any more: it may create this computer's id.
      // Filled into the grant just checked: computed twice, it could differ.
      const installation = ensureInstallationId();
      if (!installation) {
        throw new Refusal(`${installationFile()} does not hold a valid id. Delete it, then allow each project again. Nothing was changed.`);
      }
      next.panelProjects.projects[id].grant.installation = installation;
      return next;
    };
  } else {
    const id = values.get('--project');
    if (!isProjectId(id)) throw new Refusal('--project <id> is required (see: list)');
    change = (cfg) => {
      refuseMalformed(cfg);
      if (command === 'revoke') {
        const next = withoutPanelGrant(cfg, id);
        if (next === null) throw new Refusal('no project has that id. Nothing was changed.');
        answer = { id, allowed: false };
        return next;
      }
      const given = { installation: readInstallationId(), at: now(), newId: newId() };
      const ofVault = /^(allow|revoke)-(recent|conventions|excerpt)$/.exec(command);
      if (ofVault) {
        const vault = values.get('--vault');
        const allow = ofVault[1] === 'allow';
        const kind = ofVault[2];
        if (allow && !vault) throw new Refusal(`--vault <name> is required: the ${{ recent: 'recent files are', excerpt: 'text sent to the AI is' }[kind] ?? `${kind} are`} allowed one vault at a time`);
        const next = allow ? withVaultReading(cfg, id, kind, vault, given) : withoutVaultReading(cfg, id, kind, vault ?? null);
        const covers = kind === 'recent'
          ? `names and dates of the files written in "${vault}" from this computer, and of all the notes of that vault, its other members' included`
          : kind === 'excerpt' ? `with allow-actions, sending the name of "${vault}", the names of 60 of its pages at most and the beginning of its home page to the application's AI, when the person presses "propose a description"`
          : `which writing conventions are on in "${vault}"; with allow-actions, changing them for every workspace and member that uses it`;
        // The same words for a vault that does not exist and for one that may not be shown.
        if (next === null) throw new Refusal(allow ? 'this vault is not among those allowed for that project (see: list). Nothing was changed.' : 'no project has that id. Nothing was changed.');
        answer = { id, ...(allow ? { covers } : {}), [kind]: listPanelProjects(next, { installation: given.installation }).find((p) => p.id === id)[kind] ?? [] };
        return next;
      }
      if (command === 'allow-server-memory' || command === 'revoke-server-memory') {
        const allow = command === 'allow-server-memory';
        const address = allow ? normalAddress(values.get('--server')) : null;
        if (allow && address === null) throw new Refusal('--server <http(s) address> is required, without a name, a password or a question mark in it');
        const next = withServerMemory(cfg, id, address, given);
        if (next === null) throw new Refusal(allow ? 'this project is not allowed yet: run allow for its folder first. Nothing was changed.' : 'no project has that id. Nothing was changed.');
        answer = { id, serverMemory: address };
        return next;
      }
      const ofApplication = /^(allow|revoke)-(actions|linking)$/.exec(command);
      if (ofApplication) {
        const allow = ofApplication[1] === 'allow';
        const kind = ofApplication[2];
        const apps = values.has('--app') ? values.get('--app').split(',') : [];
        if ((allow && apps.length === 0) || apps.some((app) => !ACTING_APPLICATIONS.includes(app))) {
          throw new Refusal(`--app takes ${ACTING_APPLICATIONS.join(' or ')}, or both with a comma. Nothing was changed.`);
        }
        let next = apps.length === 0 ? withoutApplicationRight(cfg, id, kind) : cfg;
        for (const app of apps) {
          if (next) next = allow ? withApplicationRight(next, id, kind, app, { ...given, newId: newId() }) : withoutApplicationRight(next, id, kind, app);
        }
        if (!next) {
          throw new Refusal(!allow ? 'no project has that id. Nothing was changed.'
            : `this project is not allowed yet: run allow for its folder first${kind === 'linking' ? ', then allow-actions for the same application' : ''}. Nothing was changed.`);
        }
        const covers = kind === 'linking' ? 'the names of this computer\'s other registered vaults, the family vault apart, shown in that panel so that the person can link one' : undefined;
        answer = { id, ...(allow && covers ? { covers } : {}), [kind]: listPanelProjects(next, { installation: given.installation }).find((p) => p.id === id)[kind] ?? [] };
        return next;
      }
      const allowed = command === 'allow-resume';
      const next = withResumeReading(cfg, id, { installation: readInstallationId(), at: now(), newId: newId(), allowed });
      if (next === null) {
        throw new Refusal(allowed
          ? 'this note cannot be allowed yet: run resume, then allow, for this project\'s folder first. Its vault must be among those allowed. Nothing was changed.'
          : 'no project with that id has a resume note. Nothing was changed.');
      }
      // The vault is named only when it may be shown, which allowing has just checked.
      answer = { id, readable: allowed, ...(allowed ? { vault: next.panelProjects.projects[id].resume.vault, path: resumePath(id) } : {}) };
      return next;
    };
  }

  try {
    updateConfigBindings(configPath, change);
  } catch (err) {
    if (err instanceof Refusal) throw err;
    if (/another process is writing/.test(String(err?.message))) {
      throw new Refusal('another process is writing the router config. Nothing was changed; run the command again.');
    }
    readConfig(configPath); // an unreadable config says so in its own words
    throw new Refusal(`the change failed (${err?.code ?? 'error'}). Nothing was changed.`);
  }
  if (refusedAfter) throw new Refusal(refusedAfter);
  return answer;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.stdout.write(`${JSON.stringify(run(process.argv.slice(2)), null, 2)}\n`);
  } catch (err) {
    process.stdout.write(`${JSON.stringify({ error: err instanceof Refusal ? err.message : `the command failed (${err?.code ?? 'error'}).` })}\n`);
    process.exit(1);
  }
}
