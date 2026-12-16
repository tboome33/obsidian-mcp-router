/**
 * `install_conventions` — install one or more library conventions into a
 * vault's conventions file in ONE guarded write, and prove the result.
 *
 * WHY A TOOL AND NOT A SKILL PROCEDURE
 * ------------------------------------
 * The `conventions` skill used to do `get_file` then one `append_to_file` per
 * convention, with no precondition. Two things were wrong with that:
 *
 *   1. On a vault `list_vaults` reports as shared (`writesRequireIfMatch`) a
 *      bare append is REFUSED by the shared-vault gate — so the installer the
 *      wizards delegate to did not work on exactly the vaults that most need
 *      conventions to be consistent.
 *   2. The model had to COPY each snippet (~31 KB for the whole library) into
 *      its tool calls. A copied rule is an altered rule waiting to happen: a
 *      dropped line, a "fixed" typo, a fence closed one line early.
 *
 * Here the texts are read SERVER-SIDE from this package's own
 * `skills/conventions/snippets/` — never from the vault, never from the
 * caller — and the model only names ids.
 *
 * CONCURRENCY — the same compare-and-swap discipline as `record_source`
 * (src/tools/source-ledger.mjs): read the raw bytes, build ONE new content,
 * write it with `writeFileIfMatch(contentSha256(raw))`; create-if-absent goes
 * through `applyIfContentPreexists: false`. A parallel edit between the read
 * and the write is a 409 with an actionable "re-run" — never a clobber. That is
 * why the tool is `IF_MATCH_EXEMPT` in helpers/vault-sharing.mjs: it already
 * carries its own precondition, derived from bytes it read itself.
 *
 * VERIFICATION IS PART OF THE WRITE. Before writing, the proposed content is
 * checked with `detectConventions` (fence-aware, exact identity): every
 * requested id must be present exactly once, or nothing is written — an
 * earlier section that leaves a fence open would otherwise swallow the new
 * heading. After writing, the file is read BACK and checked again; `verified`
 * reports that second check, and it is false whenever the vault does not hold
 * what was written.
 *
 * AN INSTALL IS APPEND-ONLY BY CONSTRUCTION: the new content is the original
 * bytes followed by the missing snippets. Nothing already in the file is
 * rewritten, and an installed convention is never "updated" — drift is a
 * separate, read-only question (`convention-drift.mjs`).
 *
 * REMOVAL (`remove: [ids]`) is the one path that takes bytes out, and it is
 * built from the helpers the `conventions` skill already required by hand:
 *
 *   1. the section is located by the convention's heading, exactly as
 *      detection locates it (`findConventionSection` — fence-aware, exact
 *      identity, exact level);
 *   2. each cut is computed by `removeConvention` and checked by
 *      `verifyRemoval` BEFORE anything is written: the result must be the
 *      previous content minus exactly the located range, and every other
 *      convention must keep byte-identical text;
 *   3. a duplicated section is REFUSED for the whole call — which copy is the
 *      owner's is a question, not something to guess;
 *   4. a section whose END is in doubt is refused too (`ambiguous-boundary`):
 *      two readings of the whole file (fences at column 0; indented fences
 *      too) must agree that the range is exactly one section, ATX and setext
 *      headings alike — a code block opened or closed by an indented fence
 *      would otherwise take the owner's sections below with the convention,
 *      or leave half of it. The lines named are those of the file as read;
 *   5. the whole current file is copied to a sidecar beside it before the
 *      conventions file is touched. Its name carries the time AND eight random
 *      hex digits, so two removals in the same second are very unlikely to
 *      aim at the same name (32 random bits: a reduced risk, not a proof).
 *      That matters because the REST layer's create-only is a GET followed by
 *      a PUT, not an atomic create — it catches a name already there, not one
 *      being written at the same instant. The copy is still written
 *      create-only, read back and compared. No backup, no removal;
 *   6. the write REQUIRES the bridge's compare-and-swap route. An install
 *      keeps `writeFileIfMatch`, whose fallback (GET, compare, then a plain
 *      PUT) leaves a window in which a concurrent edit is overwritten — the
 *      limit of every conditional write of this router. A removal does not
 *      take that fallback: a lost edit would be in neither the file nor the
 *      backup taken before it. When the route cannot serve the write, the
 *      removal is refused, the file is untouched, and the message names the
 *      backup already written. WHAT THE ROUTE DOES NOT GIVE: it is indivisible
 *      between writers that use it (rest-client.mjs, "cooperative CAS"), not
 *      against the open Obsidian editor or a sync plugin. Requiring it removes
 *      the router's own two-call window; it does not close every window.
 *
 * WHAT A FAILURE SAYS. Every refusal after the backup step states two things
 * separately: what is known about the conventions FILE (unchanged, or unknown
 * when a write did not answer) and what is known about the SIDECAR (its path,
 * and whether it was verified). "Nothing changed" is only said of the file.
 *
 * One call may install some ids and remove others: the removals are cut first,
 * the installs appended after, and ONE write carries both.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import * as defaultRestClient from '../rest-client.mjs';
import { contentSha256 } from '../helpers/content-hash.mjs';
import { buildClickToOpenUrl } from '../helpers/click-to-open.mjs';
import {
  CLAUDE_MD_CANDIDATES,
  resolveClaudeMd,
  detectConventions,
  findConventionSection,
  removeConvention,
  verifyRemoval,
} from '../helpers/claude-md-conventions.mjs';
import { CONFIRM_SECONDARY_WRITE_PROP } from '../helpers/vault-reach.mjs';
import { RETIRED_DIR } from '../helpers/convention-catalogue.mjs';
import {
  LANGUAGES_CONVENTION_ID,
  renderLanguagesSection,
  hasUnfilledPlaceholder,
  readVaultLanguages,
} from '../helpers/convention-languages.mjs';

export const TOOL_NAME = 'install_conventions';

/** The package's own snippet library — `<package>/skills/conventions/snippets/`. */
export const SNIPPETS_DIR = fileURLToPath(new URL('../../skills/conventions/snippets/', import.meta.url));

/**
 * A convention id: the snippet's file name without `.md`. Lowercase ASCII,
 * digits and hyphens, starting with a letter or digit — so no separator, no
 * dot, no `..`, nothing a path join could turn into another directory.
 */
export const CONVENTION_ID_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;

/** Upper bound on ids per call — the library is far smaller; this bounds a hostile array. */
const MAX_IDS = 64;

/**
 * The sidecar a removal writes first:
 * `<conventions file>.bak-conventions-<stamp>-<8 hex>`, beside the file. The
 * stamp is local time to the second; the hex part is random, drawn per
 * attempt, so the name is unique by construction. A name that is taken all the
 * same is never overwritten: another one is drawn, up to five times.
 */
export const BACKUP_INFIX = '.bak-conventions-';
const BACKUP_NAME_TRIES = 5;
/** What a drawn suffix must look like — an injected one is held to it too. */
const BACKUP_SUFFIX_RE = /^[0-9a-f]{8}$/;

/** `YYYY-MM-DD-HHmmss`, local time — the shape the skill's hand-made backups use. */
export function backupStamp(date) {
  const p = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}-`
    + `${p(date.getHours())}${p(date.getMinutes())}${p(date.getSeconds())}`;
}

export const TOOL_DEFINITION = {
  name: TOOL_NAME,
  description:
    "Install one or more CLAUDE.md conventions from the router's own library into a vault's conventions file, in ONE guarded write. Name the conventions by id (the snippet file name, e.g. `source-type`, `heading-hierarchy`); the texts are read server-side from the package, so never paste them. The conventions file is resolved like the `conventions` skill does (`CLAUDE.md`, `wiki-meta/CLAUDE.md`, `Documentation/CLAUDE.md`): two of them present is refused (name the files to the user), none present creates `CLAUDE.md` at the vault root. Conventions already present are skipped and reported in `alreadyPresent` (never as installed); unknown ids are reported in `unknown`; a RETIRED convention (`skills/conventions/retired/`, e.g. `bilingual`) is never installed and is reported in `retired`. The `languages` convention carries the vault's own value: pass `languages` (ISO 639-1 codes, the primary language first — ask the owner, never assume) or the call is refused; the value is rendered server-side into the section's one value line. The write is a compare-and-swap on the bytes read (409 → re-run; nothing is overwritten), so it works on shared vaults with no `ifMatch` from you. The file is read back and checked: `verified: true` means every requested convention is present exactly once in what the vault now holds; `vaultLanguages` reports the value the file declares. `dryRun: true` returns the plan and the full `detection` of the library (retired conventions included, flagged) against the file, writing nothing — call it with `ids: []` to get the state a conventions picker needs. REMOVAL: `remove` names conventions whose section is cut out of the same file, in the same single write (an id may not be in both lists; a retired convention such as `bilingual` is removable). The section is located by the convention's heading exactly as detection does; a section present more than once is refused for the whole call (ask the owner which copy is theirs); an id not in the file is reported in `notPresent`. A section whose END is in doubt is refused as well: when two readings of the file's code fences disagree on where it stops (a code block opened or closed by an indented fence does this), the error lists the lines, numbered as in the file — show them to the owner, nothing is written. Before the file is touched, its whole current content is copied to a sidecar beside it (`<file>.bak-conventions-<YYYY-MM-DD-HHmmss>-<8 random hex>`, never overwriting, read back and compared) — if that backup cannot be confirmed the call fails and the conventions file is not changed (the error says whether a sidecar was left, and that it is not verified); its path comes back in `backup.path` and it is never cleaned up. A call that removes is written ONLY through the bridge plugin's compare-and-swap route (`casMode` is then `atomic`): when that route is unavailable in the vault the removal is refused (kind `cas_unavailable`), the file is unchanged and the verified backup stays — tell the user to enable or update the obsidian-mcp-router-bridge plugin, do not retry. The result is checked before writing (the file minus exactly the removed sections, every other convention byte-identical) and after (`removed` lists what was cut; `verified` is false if a removed convention is still detectable). With `dryRun: true`, `wouldRemove` and `removalPreview` (the exact text of each section) say what would disappear — show it to the user before a real removal they did not spell out.",
  inputSchema: {
    type: 'object',
    properties: {
      vault: { type: 'string', description: 'Vault name (see list_vaults). Omit for the default vault.' },
      ids: {
        type: 'array',
        items: { type: 'string' },
        description: 'Convention ids to install — the snippet file names without `.md` (lowercase letters, digits, hyphens). May be empty only with `dryRun: true` or when `remove` names at least one id.',
      },
      remove: {
        type: 'array',
        items: { type: 'string' },
        description: 'Convention ids whose section is REMOVED from the conventions file (same id alphabet). The whole file is backed up beside itself first. An id may not also be in `ids`.',
      },
      languages: {
        type: 'array',
        items: { type: 'string' },
        description: 'The value of the `languages` convention for THIS vault: ISO 639-1 codes, primary language first (e.g. ["fr"] or ["fr", "en"]). Required when `ids` names `languages` and the call is not a dry run; refused when `languages` is not among `ids`.',
      },
      dryRun: { type: 'boolean', description: 'Report the plan and the detection without writing anything.' },
      confirmSecondaryWrite: CONFIRM_SECONDARY_WRITE_PROP,
    },
    required: ['ids'],
    additionalProperties: false,
  },
};

function validationError(message) {
  const e = new Error(message);
  e.kind = 'validation';
  return e;
}

function conflictError(message) {
  const e = new Error(message);
  e.kind = 'conflict';
  e.status = 409;
  return e;
}

/** Coerce a getFileContent result (string | {content}) into a string. */
function asText(res) {
  if (typeof res === 'string') return res;
  if (res && typeof res.content === 'string') return res.content;
  return '';
}

/**
 * The library as it ships: `[{id, heading, text}]`, id order. A file whose
 * first line is not a `## ` heading is not a convention and is left out — the
 * id then reports as unknown rather than installing something unidentifiable.
 * Text is normalised to LF with one trailing newline and no BOM.
 */
export function loadConventionSnippets(dir = SNIPPETS_DIR) {
  const entries = fs.readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith('.md'))
    .map((e) => e.name.slice(0, -3))
    .filter((id) => CONVENTION_ID_RE.test(id))
    .sort();
  const out = [];
  for (const id of entries) {
    const file = path.join(dir, `${id}.md`);
    // Belt and braces: the id regex already excludes separators and dots.
    if (path.dirname(path.resolve(file)) !== path.resolve(dir)) continue;
    let text = fs.readFileSync(file, 'utf8');
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    text = text.replace(/\r\n?/g, '\n');
    const firstLine = text.split('\n', 1)[0];
    if (!/^## \S/.test(firstLine)) continue;
    text = `${text.replace(/\n+$/, '')}\n`;
    out.push({ id, heading: firstLine.trim(), text });
  }
  return out;
}

/**
 * The RETIRED conventions — `skills/conventions/retired/` — read like the
 * library but flagged `retired: true`. They are recognised (a vault that still
 * carries one shows up in `detection`, so a picker can propose the migration)
 * and never installed. An absent folder is an empty one: a checkout that has
 * retired nothing has no such folder.
 */
export function loadRetiredCatalogue(dir = RETIRED_DIR) {
  let entries;
  try {
    entries = loadConventionSnippets(dir);
  } catch (err) {
    if (err?.code === 'ENOENT') return [];
    throw err;
  }
  return entries.map((e) => ({ ...e, retired: true }));
}

/**
 * The `languages` value, validated and rendered into the snippet — BEFORE any
 * I/O, so a call that cannot succeed does not read the vault. Returns the
 * rendered snippet entry, or null when `languages` is not being installed.
 *
 * Refused: a value given for a call that does not name `languages` (said, not
 * silently dropped), and a real install of `languages` without a value — the
 * value belongs to the vault and is asked of its owner; defaulting it to
 * anything would declare a language nobody chose.
 */
function renderLanguagesSnippet(args, ids, requested, byId, dryRun) {
  const named = ids.includes(LANGUAGES_CONVENTION_ID);
  if (args.languages !== undefined && !named) {
    throw validationError(
      'install_conventions: a `languages` value was given but `languages` is not among the ids — '
      + 'nothing was read or written. Name it in `ids` to install it, or drop the value.',
    );
  }
  // Named but not shipped by this library: it reports as `unknown` (or
  // `retired`), and the value has nothing to render into.
  const wanted = named && requested.includes(LANGUAGES_CONVENTION_ID);
  if (!wanted) return null;
  if (args.languages === undefined) {
    if (dryRun) return null;
    throw validationError(
      'install_conventions: `languages` carries a value that belongs to the vault — pass '
      + '`languages: ["fr"]` (ISO 639-1 codes, the primary language first), asked of the owner. '
      + 'Nothing was read or written.',
    );
  }
  const rendered = renderLanguagesSection(byId.get(LANGUAGES_CONVENTION_ID).text, args.languages);
  if (!rendered.ok) {
    throw validationError(`install_conventions: the \`languages\` value was refused — ${rendered.error}. Nothing was read or written.`);
  }
  if (hasUnfilledPlaceholder(rendered.text)) {
    throw validationError('install_conventions: the rendered `languages` section still holds the placeholder. Nothing was read or written.');
  }
  return { ...byId.get(LANGUAGES_CONVENTION_ID), text: rendered.text, languages: rendered.languages };
}

/**
 * Validate the requested ids. A MALFORMED id (separator, dot, uppercase,
 * anything outside the id alphabet) is a refusal — it can only be a mistake or
 * an attempt to name a file outside the library. A WELL-FORMED id the library
 * does not ship is reported in `unknown`, not fatal.
 */
function validateIds(ids, dryRun, removeArg) {
  if (!Array.isArray(ids)) throw validationError('install_conventions: `ids` must be an array of convention ids.');
  if (removeArg !== undefined && !Array.isArray(removeArg)) {
    throw validationError('install_conventions: `remove` must be an array of convention ids. Nothing was read or written.');
  }
  const remove = removeArg ?? [];
  if (ids.length > MAX_IDS || remove.length > MAX_IDS) {
    throw validationError(`install_conventions: at most ${MAX_IDS} ids per call.`);
  }
  const bad = [...ids, ...remove].filter((id) => typeof id !== 'string' || !CONVENTION_ID_RE.test(id));
  if (bad.length) {
    throw validationError(
      `install_conventions: refused ${bad.length} malformed id(s) ${JSON.stringify(bad.slice(0, 5))} — `
      + 'an id is a snippet file name without `.md`: lowercase letters, digits and hyphens only. '
      + 'Nothing was read or written.',
    );
  }
  // Install AND remove the same convention is not an order, it is two: refuse
  // rather than pick one.
  const both = [...new Set(ids.filter((id) => remove.includes(id)))];
  if (both.length) {
    throw validationError(
      `install_conventions: ${JSON.stringify(both)} named in both \`ids\` (install) and \`remove\` — `
      + 'a convention is installed or removed, not both. Nothing was read or written.',
    );
  }
  if (ids.length === 0 && remove.length === 0 && dryRun !== true) {
    throw validationError('install_conventions: `ids` is empty — name at least one convention (or one in `remove`), or pass `dryRun: true` for the state only.');
  }
  return { ids: [...new Set(ids)], remove: [...new Set(remove)] };
}

/**
 * Find the vault's conventions file through REST: the root listing, plus
 * `wiki-meta/` and `Documentation/` when the root shows them. A missing
 * sub-directory is simply "no candidate there"; any other listing failure is
 * the vault's own and surfaces — guessing "absent" from an error is how a
 * second conventions file gets created.
 */
async function probeCandidates(listFilesIn, vault) {
  const found = [];
  const root = await listFilesIn(vault, '');
  const rootNames = Array.isArray(root?.files) ? root.files : [];
  for (const n of rootNames) if (n === 'CLAUDE.md') found.push('CLAUDE.md');
  const dirs = [...new Set(CLAUDE_MD_CANDIDATES.filter((c) => c.includes('/')).map((c) => c.split('/')[0]))];
  for (const dir of dirs) {
    if (!rootNames.includes(`${dir}/`)) continue;
    let listing;
    try {
      listing = await listFilesIn(vault, dir);
    } catch (err) {
      if (err?.kind === 'not_found' || err?.status === 404) continue;
      throw err;
    }
    const names = Array.isArray(listing?.files) ? listing.files : [];
    if (names.includes('CLAUDE.md')) found.push(`${dir}/CLAUDE.md`);
  }
  return found;
}

/** Append the missing snippets to `original`, one blank line between sections. */
function buildContent(original, snippets) {
  const eol = original.includes('\r\n') ? '\r\n' : '\n';
  let out = original;
  for (const s of snippets) {
    const text = eol === '\n' ? s.text : s.text.replace(/\n/g, '\r\n');
    if (out.length === 0) {
      out = text;
      continue;
    }
    if (!out.endsWith('\n')) out += eol;
    out += eol + text;
  }
  return out;
}

/** Every requested id present exactly once? Returns the problems, empty when fine. */
function checkInstalled(detection, requested) {
  const problems = [];
  for (const id of requested) {
    const d = detection.find((x) => x.id === id);
    if (!d || !d.installed) problems.push(`${id} is not detectable in the file`);
    else if (d.duplicate) problems.push(`${id} appears more than once in the file`);
  }
  return problems;
}

/** Every removed id absent? Returns the problems, empty when fine. */
function checkRemoved(detection, removed) {
  return removed
    .filter((id) => detection.find((x) => x.id === id)?.installed)
    .map((id) => `${id} is still detectable in the file`);
}

/**
 * Copy the conventions file, as read, to a sidecar beside it — BEFORE a
 * removal touches it. Create-only (a name already taken is never overwritten:
 * the next suffix is tried), then read back and compared, because a backup
 * nobody checked is a belief. Any failure throws, and the caller has written
 * nothing yet: no backup, no removal.
 */
async function writeBackup(deps, vault, filePath, original) {
  const stem = `${filePath}${BACKUP_INFIX}${backupStamp(deps.now())}`;
  // `sidecar` says what is known of the copy itself, apart from the
  // conventions file — which this function never touches.
  const failed = (why, sidecar) => {
    const e = new Error(
      `install_conventions: the backup of ${filePath} in vault "${vault.name}" could not be confirmed (${why}), `
      + `so the removal was not attempted: ${filePath} was not changed. ${sidecar.said}`,
    );
    e.kind = 'backup_failed';
    e.backupPath = sidecar.path;
    e.backupState = sidecar.state;
    return e;
  };
  const none = { path: null, state: 'absent', said: 'No sidecar file was written.' };
  for (let n = 1; n <= BACKUP_NAME_TRIES; n += 1) {
    const suffix = String(deps.randomSuffix());
    if (!BACKUP_SUFFIX_RE.test(suffix)) throw failed('no random name could be drawn for it', none);
    const backupPath = `${stem}-${suffix}`;
    try {
      await deps.writeFile(vault, backupPath, original, { applyIfContentPreexists: false });
    } catch (err) {
      if (err?.kind === 'conflict' || err?.status === 409) continue; // that name is taken: never overwrite it
      // A refusal the server gave is "not written"; a write that did not
      // answer (timeout, network, 5xx) may have landed.
      const answered = Number.isInteger(err?.status) && err.status >= 400 && err.status < 500;
      throw failed(err?.message || String(err), answered ? none : {
        path: backupPath,
        state: 'unknown',
        said: `Whether a sidecar file exists at ${backupPath} is unknown (the write did not answer); if it does, it is not verified.`,
      });
    }
    const unverified = {
      path: backupPath,
      state: 'unverified',
      said: `A sidecar file was written at ${backupPath} but is NOT verified: do not rely on it, and delete it once looked at.`,
    };
    let readBack;
    try {
      readBack = asText(await deps.getFileContent(vault, backupPath));
    } catch (err) {
      throw failed(`it could not be read back: ${err?.message || err}`, unverified);
    }
    if (readBack !== original) throw failed(`${backupPath} read back differs from the file`, unverified);
    return { path: backupPath, contentSha256: contentSha256(original) };
  }
  throw failed(`${BACKUP_NAME_TRIES} names drawn after ${stem}- were all taken`, none);
}

/**
 * The one write of a call that REMOVES: the bridge's compare-and-swap route,
 * or nothing. `routeUnusable` is the route answering 404 (bridge absent or too
 * old) or 400/413/415 (it cannot take this request — an empty body is one);
 * `writeFileIfMatch` would then compare and PUT in two steps, which is the
 * window a removal does not accept.
 */
async function writeRemoval(deps, vault, filePath, next, expectedSha) {
  const res = await deps.attemptAtomicCas(vault, filePath, next, expectedSha);
  if (res?.routeUnusable) {
    const e = new Error(
      `install_conventions: the removal from ${filePath} in vault "${vault.name}" was NOT written — ${filePath} was not changed. `
      + `A removal is only written through the router bridge's compare-and-swap route (PUT /vault-cas, bridge 0.7.0 or later), `
      + `and that route answered HTTP ${res.status}: the plugin is absent, disabled or too old in this vault, or it cannot take this content `
      + '(a file left empty by the removal is one such case). Without it the write would be "read, compare, then write" in two steps, '
      + 'and an edit made in between would be lost with no copy anywhere. Enable or update the obsidian-mcp-router-bridge plugin in '
      + 'that vault and run again, or remove the section by hand in Obsidian.',
    );
    e.kind = 'cas_unavailable';
    e.status = res.status;
    throw e;
  }
  return 'atomic';
}

/** MCP tool — install and/or remove conventions with one compare-and-swap write, then verify. */
export async function installConventionsTool(registry, args = {}, _deps = {}) {
  const deps = {
    getFileContent: _deps.getFileContent || defaultRestClient.getFileContent,
    listFilesIn: _deps.listFilesIn || defaultRestClient.listFilesIn,
    writeFile: _deps.writeFile || defaultRestClient.writeFile,
    writeFileIfMatch: _deps.writeFileIfMatch || defaultRestClient.writeFileIfMatch,
    attemptAtomicCas: _deps.attemptAtomicCas || defaultRestClient.attemptAtomicCas,
    randomSuffix: _deps.randomSuffix || (() => crypto.randomBytes(4).toString('hex')),
    loadCatalogue: _deps.loadCatalogue || (() => loadConventionSnippets()),
    loadRetired: _deps.loadRetired || (() => loadRetiredCatalogue()),
    now: _deps.now || (() => new Date()),
  };
  const dryRun = args.dryRun === true;
  const { ids, remove: removeIds } = validateIds(args.ids, dryRun, args.remove);

  // Recognised, never offered: a retired id is reported, not installed, and
  // its heading still counts in `detection` (a vault to migrate is visible).
  // An id present in BOTH folders is retired — the safe reading of a state
  // the catalogue helper already reports as an error.
  const retiredCatalogue = deps.loadRetired();
  const retiredById = new Map(retiredCatalogue.map((c) => [c.id, c]));
  const catalogue = deps.loadCatalogue().filter((c) => !retiredById.has(c.id));
  const byId = new Map(catalogue.map((c) => [c.id, c]));
  const identities = [...catalogue, ...retiredCatalogue];
  const identityById = new Map(identities.map((c) => [c.id, c]));
  // A removal needs a heading to look for: an id neither folder ships has none.
  // A RETIRED id has one, and removing it is the migration's second half.
  const removeUnknown = removeIds.filter((id) => !identityById.has(id));
  const removeKnown = removeIds.filter((id) => identityById.has(id));
  const unknown = [...ids.filter((id) => !byId.has(id) && !retiredById.has(id)), ...removeUnknown];
  const retired = ids.filter((id) => retiredById.has(id));
  const requested = ids.filter((id) => byId.has(id));
  const languagesSnippet = renderLanguagesSnippet(args, ids, requested, byId, dryRun);

  const vault = registry.resolveVault(args.vault);

  const resolved = resolveClaudeMd(await probeCandidates(deps.listFilesIn, vault));
  if (resolved.ambiguous) {
    throw validationError(
      `install_conventions: vault "${vault.name}" has ${resolved.present.length} conventions files `
      + `(${resolved.present.join(', ')}). Two files means two sets of rules, one of which is not being read, `
      + 'so nothing was written. Ask the user which one is theirs, merge or remove the other, then run again.',
    );
  }

  let filePath = resolved.path;
  let raw = null;
  if (filePath) {
    try {
      raw = asText(await deps.getFileContent(vault, filePath));
    } catch (err) {
      // Listed a moment ago, gone now: treat as absent, and let the
      // create-only write below refuse if it reappears.
      if (err?.kind !== 'not_found' && err?.status !== 404) throw err;
      raw = null;
    }
  }
  const existed = raw !== null;
  if (!filePath) filePath = resolved.createAt;
  const original = existed ? raw : '';

  const before = detectConventions(original, identities);
  const alreadyPresent = requested.filter((id) => before.find((d) => d.id === id)?.installed);
  const toInstall = requested.filter((id) => !alreadyPresent.includes(id));
  const duplicates = before.filter((d) => d.duplicate && requested.includes(d.id)).map((d) => d.id);

  // ---- the removals, computed and checked before any write -----------------
  const notPresent = removeKnown.filter((id) => !before.find((d) => d.id === id)?.installed);
  const toRemove = removeKnown.filter((id) => !notPresent.includes(id));
  const doubled = toRemove.filter((id) => before.find((d) => d.id === id)?.duplicate);
  if (doubled.length) {
    const where = doubled.map((id) => {
      const lines = findConventionSection(original, identityById.get(id).heading).lines ?? [];
      return `${id} (lines ${lines.join(', ')})`;
    });
    throw validationError(
      `install_conventions: ${filePath} in vault "${vault.name}" holds more than one copy of ${where.join('; ')}. `
      + 'Removing one copy would leave the convention installed, and which copy is the owner\'s is theirs to say — '
      + 'so nothing was written. Show them the occurrences, remove the extra copy by hand, then run again.',
    );
  }
  const inDoubt = (id, doubts, counted) => {
    const shown = doubts.slice(0, 5).map((d) => `line ${d.line}: ${d.text.slice(0, 80)} (${d.why})`).join(' | ');
    return validationError(
      `install_conventions: where the section of ${id} ends in ${filePath} (vault "${vault.name}") is in doubt, so nothing was written. `
      + `Two readings of the code fences of this file disagree on ${doubts.length === 1 ? 'one line' : `${doubts.length} lines`} `
      + `(${shown}${doubts.length > 5 ? ' | …' : ''}). Line numbers are counted ${counted}. `
      + 'This is what a code block opened or closed by an INDENTED fence looks like: sections below the convention would be removed '
      + 'with it, or part of it would stay. Show these lines to the owner; put the fence at the start of its line (or remove the '
      + 'section by hand), then run again.',
    );
  };
  // Asked of the file AS READ first, for every id, so the line numbers a
  // refusal shows are the ones the owner sees in the editor — not those of a
  // plan from which an earlier section of the same call is already gone.
  for (const id of toRemove) {
    const probe = removeConvention(original, identityById.get(id).heading);
    if (probe.reason === 'ambiguous-boundary') throw inDoubt(id, probe.doubts, 'in the file as it is now');
  }
  let afterRemovals = original;
  const removalPreview = [];
  for (const id of toRemove) {
    const { heading } = identityById.get(id);
    const cut = removeConvention(afterRemovals, heading);
    if (cut.reason === 'ambiguous-boundary') {
      throw inDoubt(id, cut.doubts, 'AFTER the earlier removals of this same call, not in the file as it is now');
    }
    const verdict = cut.removed
      ? verifyRemoval({ before: afterRemovals, after: cut.content, heading, catalogue: identities })
      : { ok: false, problems: [`the section could not be cut (${cut.reason})`] };
    if (!verdict.ok) {
      throw validationError(
        `install_conventions: removing ${id} from ${filePath} in vault "${vault.name}" did not pass its check `
        + `(${verdict.problems.join('; ')}). Nothing was written.`,
      );
    }
    removalPreview.push({ id, heading, text: cut.section });
    afterRemovals = cut.content;
  }

  const base = {
    vault: vault.name,
    path: filePath,
    fileExisted: existed,
    unknown,
    retired,
    alreadyPresent,
    notPresent,
    duplicates,
    // `verified` speaks of the conventions the library could install; this
    // says whether EVERY id the caller named was one of them. A run that
    // installed two of three and dropped an unknown one is verified, not
    // satisfied — a summary must not read the first as the second.
    satisfied: unknown.length === 0 && retired.length === 0,
  };

  if (dryRun) {
    const clickToOpenUrl = existed ? buildClickToOpenUrl(vault, filePath) : null;
    return {
      ...base,
      dryRun: true,
      written: false,
      wouldInstall: toInstall,
      installed: [],
      wouldRemove: toRemove,
      removed: [],
      ...(removalPreview.length ? { removalPreview } : {}),
      detection: before,
      catalogue: identities.map(({ id, heading, retired: r }) => ({ id, heading, ...(r && { retired: true }) })),
      vaultLanguages: readVaultLanguages(original),
      contentSha256: existed ? contentSha256(original) : null,
      ...(clickToOpenUrl && { clickToOpenUrl }),
    };
  }

  if (toInstall.length === 0 && toRemove.length === 0) {
    const problems = checkInstalled(before, requested);
    const clickToOpenUrl = existed ? buildClickToOpenUrl(vault, filePath) : null;
    return {
      ...base,
      written: false,
      installed: [],
      removed: [],
      // Nothing to do is verified when the file already IS what was asked:
      // every id to install present once, every id to remove absent (that is
      // what `notPresent` just established).
      verified: requested.length + removeKnown.length > 0 && problems.length === 0,
      problems,
      detection: before,
      vaultLanguages: readVaultLanguages(original),
      contentSha256: existed ? contentSha256(original) : null,
      ...(clickToOpenUrl && { clickToOpenUrl }),
    };
  }

  // The `languages` snippet is appended RENDERED — its value line holds the
  // owner's value, never the library's placeholder.
  if (toInstall.includes(LANGUAGES_CONVENTION_ID) && !languagesSnippet) {
    // Unreachable by construction (a real install of `languages` rendered it
    // above, or was refused); kept as a hard stop rather than a belief.
    throw validationError('install_conventions: the `languages` section was not rendered — nothing was written.');
  }
  const snippets = toInstall.map((id) => (id === LANGUAGES_CONVENTION_ID ? languagesSnippet : byId.get(id)));
  const next = buildContent(afterRemovals, snippets);

  // PRE-WRITE CHECK: refuse a content in which a requested convention would not
  // be readable — an unclosed fence above the append point swallows it.
  const planned = detectConventions(next, identities);
  const preProblems = checkInstalled(planned, requested);
  if (preProblems.length) {
    throw validationError(
      `install_conventions: the file ${filePath} in vault "${vault.name}" would not hold the requested `
      + `conventions after the append (${preProblems.join('; ')}). This usually means a fenced code block `
      + 'above the end of the file is never closed. Nothing was written — close the fence, then run again.',
    );
  }
  const stillThere = checkRemoved(planned, toRemove);
  if (stillThere.length) {
    throw validationError(
      `install_conventions: the planned content of ${filePath} in vault "${vault.name}" still holds what was `
      + `to be removed (${stillThere.join('; ')}). Nothing was written.`,
    );
  }

  // THE BACKUP COMES FIRST, and a removal does not happen without it: the whole
  // file as read, beside itself, under a name nothing else holds.
  let backup = null;
  if (toRemove.length) {
    backup = await writeBackup(deps, vault, filePath, original);
  }
  const backupNote = backup
    ? ` The backup written and verified just before stays at ${backup.path} (it holds the file as this call read it).`
    : '';

  let casMode = null;
  try {
    if (toRemove.length) {
      // A removal implies the file existed: its sections were found in it.
      casMode = await writeRemoval(deps, vault, filePath, next, contentSha256(original));
    } else if (existed) {
      const res = await deps.writeFileIfMatch(vault, filePath, next, contentSha256(original));
      casMode = res?.casMode ?? null;
    } else {
      await deps.writeFile(vault, filePath, next, { applyIfContentPreexists: false });
    }
  } catch (err) {
    if (err?.kind === 'conflict' || err?.status === 409) {
      const refusal = conflictError(
        `install_conventions: ${filePath} in vault "${vault.name}" `
        + (existed ? 'changed since it was read' : 'was created by someone else while this install was prepared')
        + `, so nothing was written to ${filePath}. Run install_conventions again with the same ids — it re-reads the file, `
        + `skips what is already present, and never overwrites.${backupNote}`,
      );
      // The same two fields every failure after the backup carries: a caller
      // reads them, it does not parse the sentence.
      refusal.fileState = 'unchanged';
      if (backup) refusal.backupPath = backup.path;
      throw refusal;
    }
    if (backup && err && typeof err === 'object') {
      // The sidecar exists whatever happened to the file: say where, and say
      // what is known of the file — unchanged when the write was refused,
      // unknown when it did not answer.
      const refused = err.kind === 'cas_unavailable'
        || (Number.isInteger(err.status) && err.status >= 400 && err.status < 500);
      const fileState = refused
        ? ''
        : ` Whether ${filePath} was changed is UNKNOWN (the write did not answer): read it before running again.`;
      try {
        err.message = `${err.message}${fileState}${backupNote}`;
        err.backupPath = backup.path;
        err.fileState = refused ? 'unchanged' : 'unknown';
      } catch { /* a frozen error keeps its own words */ }
    }
    throw err;
  }

  // POST-WRITE CHECK — read back what the vault now holds.
  let after = null;
  const problems = [];
  try {
    after = asText(await deps.getFileContent(vault, filePath));
  } catch (err) {
    problems.push(`the file could not be read back (${err?.message || err})`);
  }
  const detection = detectConventions(after ?? '', identities);
  if (after !== null) {
    problems.push(...checkInstalled(detection, requested));
    problems.push(...checkRemoved(detection, toRemove));
    if (after !== next) problems.push('the file read back differs from what was written');
  }
  const vaultLanguages = readVaultLanguages(after ?? next);
  if (languagesSnippet && toInstall.includes(LANGUAGES_CONVENTION_ID)) {
    // The value is part of what was written: a read-back that does not
    // declare it is not verified, whatever the heading check says.
    const got = Array.isArray(vaultLanguages.languages) ? vaultLanguages.languages.join(',') : null;
    if (got !== languagesSnippet.languages.join(',')) {
      problems.push(`the languages value read back (${got ?? vaultLanguages.problem ?? 'none'}) is not the one written (${languagesSnippet.languages.join(', ')})`);
    }
  }
  const clickToOpenUrl = buildClickToOpenUrl(vault, filePath);
  return {
    ...base,
    written: true,
    created: !existed,
    ...(casMode ? { casMode } : {}),
    installed: toInstall,
    removed: toRemove,
    ...(backup ? { backup } : {}),
    verified: problems.length === 0,
    problems,
    detection,
    vaultLanguages,
    contentSha256: after !== null ? contentSha256(after) : null,
    ...(clickToOpenUrl && { clickToOpenUrl }),
  };
}
