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
 *   - `getFile(rel)` reads one source path WITH ITS PROVENANCE
 *     (`getFileContentStrict` of `src/rest-client.mjs`: `{ content, status,
 *     redirected, contentRange, finalUrlMatches }`). The observer counts a
 *     bare string, or a `{ content }` alone, as INACCESSIBLE
 *     (`read-not-authoritative`): only a complete, unredirected 200 is text;
 *   - `listFiles(dir)` lists one directory, unwrapped to its array of names —
 *     in production `listFilesInStrict`, which THROWS (no HTTP status) for a
 *     listing that is not a whole, unredirected JSON 200 of the route asked:
 *     such a listing confirms nothing (`listing-unavailable`), and a vault
 *     whose absences rest on it is not `complete` (release review: a `206`
 *     of `{"files":[]}` made every location absent).
 *     The observer uses a listing ONLY to confirm that a path which answered
 *     404 is really absent (a proxy, or a REST route that is gone, answers 404
 *     for every path); it reads no file a listing names. Without it, the
 *     observer counts no 404 as an absence, and every vault would read as
 *     incomplete.
 *
 * `beforeRequest`, when given, runs before EVERY logical request and may
 * throw — the brief's deadline gate. `deadlineAt`, when given, is handed to
 * both REST calls, which check it again before every fetch they make, a
 * redirect hop included (a logical request can be several HTTP requests).
 *
 * @param {object} vault
 * @param {{getFileContentStrict: Function, listFilesIn: Function,
 *   beforeRequest?: Function, deadlineAt?: number}} rest
 */
export function restObservationClient(vault, { getFileContentStrict, listFilesIn, beforeRequest, deadlineAt } = {}) {
  const gate = typeof beforeRequest === 'function' ? beforeRequest : () => {};
  const limit = Number.isFinite(deadlineAt) ? { deadlineAt } : {};
  return {
    getFile: async (rel) => { gate(); return getFileContentStrict(vault, rel, limit); },
    listFiles: async (dir) => { gate(); return (await listFilesIn(vault, dir, limit))?.files; },
  };
}

/**
 * Blockers that put the MEMBERS LIST in doubt, and nothing else: which people
 * the vault holds is unknown, while which conventions it enables and which
 * languages it declares were read without doubt (third review: a duplicate
 * Members section beside valid language rules withheld the languages too).
 * They withhold the list only. A Members heading in a document that is out of
 * profile also raises `uncertain-occurrence`, which keeps withholding all.
 */
export const MEMBERS_ONLY_BLOCKERS = Object.freeze(new Set(['members-uncertain', 'members-duplicate', 'members-conflict']));

/**
 * May a caller INSTRUCT a writer from `config` — languages, enabled ids, the
 * brief's values? Every location read, and no blocker but those that only
 * concern the Members list.
 */
export function isEstablished(config) {
  return config?.complete === true
    && Array.isArray(config?.blockers)
    && config.blockers.every((b) => MEMBERS_ONLY_BLOCKERS.has(b));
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
 *   `established` `complete` and no blocker but a Members one
 *                 (`isEstablished`) — the only state in which a caller may
 *                 INSTRUCT a writer from this configuration;
 *   `membersWithheld` the Members blockers present: the list is withheld,
 *                 and only the list;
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
    established: isEstablished({ complete, blockers }),
    // The Members blockers present: the list is withheld, the rest is not.
    membersWithheld: blockers.filter((b) => MEMBERS_ONLY_BLOCKERS.has(b)),
    toRepair,
    ruleSourcePaths: description.sources.filter((s) => RULE_SOURCE_KINDS.has(s.classification?.kind)).map((s) => s.path),
    description,
    plan,
  };
}
