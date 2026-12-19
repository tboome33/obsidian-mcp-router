/**
 * conventions-effective — the configuration a vault is REALLY under, computed
 * ONCE, for everything that tells a writer about it.
 *
 * WHY ONE FUNCTION. Two things speak to a session about a vault's rules: the
 * `get_vault_rules` tool, and the brief its first write comes back with. They
 * were computed by two readers — the tool from the discovery module (every
 * source path, the canonical file included, the union of what they enable),
 * the brief from the legacy audit (one file among the legacy locations). On a
 * vault whose canonical file declared English and whose legacy file declared
 * French, the tool answered `["en","fr"]` and the brief told the writer to
 * write everything in French; a convention enabled by the canonical file
 * alone was listed by the brief as missing (second review of phase 1).
 *
 * Two readers of one fact disagree sooner or later. So there is one: this
 * function. The tool, the brief and the page checks all take `enabledIds`,
 * `languages`, `complete` and `blockers` from it and from nowhere else.
 *
 * PURE: observations in, a configuration out. No read, no clock, no log.
 * (`restObservationClient` below performs none either: it only wraps the
 * REST functions its caller hands it.)
 */
import { describeVaultConventions, planConventionsMerge } from './conventions-discovery.mjs';
import { loadConventionSnippets } from '../tools/install-conventions.mjs';

/**
 * The client `observeOverRest` reads a vault through — ONE construction for
 * the tool and the brief, so that the two cannot come to read a vault
 * differently. It does no I/O itself: it wraps the two REST functions it is
 * given, for one vault.
 *
 *   - `getFile(rel)` reads one source path;
 *   - `listFiles(dir)` lists one directory, unwrapped to its array of names.
 *     The observer uses a listing ONLY to confirm that a path which answered
 *     404 is really absent (a proxy, or a REST route that is gone, answers 404
 *     for every path); it reads no file a listing names. Without it, the
 *     observer counts no 404 as an absence, and every vault would read as
 *     incomplete.
 *
 * `beforeRequest`, when given, runs before EVERY request and may throw — the
 * brief's deadline gate.
 *
 * @param {object} vault
 * @param {{getFileContent: Function, listFilesIn: Function, beforeRequest?: Function}} rest
 */
export function restObservationClient(vault, { getFileContent, listFilesIn, beforeRequest } = {}) {
  const gate = typeof beforeRequest === 'function' ? beforeRequest : () => {};
  return {
    getFile: async (rel) => { gate(); return getFileContent(vault, rel); },
    listFiles: async (dir) => { gate(); return (await listFilesIn(vault, dir))?.files; },
  };
}

/** The kinds of source a rule may be taken from — never a foreign or damaged file. */
export const RULE_SOURCE_KINDS = Object.freeze(new Set(['managed', 'legacy-candidate']));

/** The library's section texts, by id, and their titles. Never a vault's. */
export function loadConventionLibrary() {
  const snippets = {};
  const titles = {};
  for (const entry of loadConventionSnippets()) {
    snippets[entry.id] = entry.text;
    titles[entry.id] = entry.heading.replace(/^#{1,6}[ \t]+/, '').trim();
  }
  return { snippets, titles };
}

/**
 * @param {object} input
 * @param {object[]} input.observations one per source path, from an observer
 *   of `conventions-observe.mjs`
 * @param {object[]} input.catalogue the convention catalogue
 * @param {Record<string, string>} input.snippets the library's texts, by id
 * @param {string} [input.catalogueVersion]
 * @returns {{
 *   enabledIds: string[],
 *   languages: string[]|null,
 *   complete: boolean,
 *   blockers: string[],
 *   established: boolean,
 *   toRepair: string[],
 *   ruleSourcePaths: string[],
 *   description: object,
 *   plan: object,
 * }}
 *   `enabledIds`  the conventions the vault's files enable, by their union;
 *   `languages`   the declared languages, or null when none is readable —
 *                 never a default;
 *   `complete`    false when a source path could not be read: a rule may be
 *                 missing from `enabledIds`;
 *   `blockers`    what keeps the files from being merged into one;
 *   `established` `complete` and no blocker — the only state in which a
 *                 caller may INSTRUCT a writer from this configuration
 *                 without the tool's own warnings beside it;
 *   `toRepair`    codes, from a closed list, of what the owner should repair;
 *   `description`, `plan`  the discovery module's own results, for the tool.
 */
export function effectiveConventionsConfiguration({ observations, catalogue, snippets, catalogueVersion } = {}) {
  const description = describeVaultConventions({ observations, catalogue, snippets });
  const plan = planConventionsMerge(description, { catalogue, catalogueVersion });
  const languages = Array.isArray(plan.languages?.value) && plan.languages.value.length > 0
    ? [...plan.languages.value]
    : null;
  const complete = description.complete === true;
  const blockers = [...plan.blockers];
  const toRepair = [];
  const contributions = Array.isArray(plan.languages?.contributions) ? plan.languages.contributions : [];
  if (contributions.some((c) => c?.source === 'bilingual')) toRepair.push('bilingual-to-migrate');
  if (plan.languages?.unresolved === true) toRepair.push('languages-value-unreadable');
  return {
    enabledIds: [...plan.enabledIds],
    languages,
    complete,
    blockers,
    established: complete && blockers.length === 0,
    toRepair,
    ruleSourcePaths: description.sources.filter((s) => RULE_SOURCE_KINDS.has(s.classification?.kind)).map((s) => s.path),
    description,
    plan,
  };
}
