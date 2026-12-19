/**
 * A vault's conventions, read over its REST API — for the audit tool, and for
 * the brief a session receives the first time it writes into that vault.
 *
 * WHY THE BRIEF EXISTS. Claude Code loads the `CLAUDE.md` of the working
 * directory and its parents, and nothing else. From a code workspace, the
 * conventions file of the vault it writes into is never read; inside a vault
 * born from the template, that file sits under `Documentation/`, which is not
 * read either. On 2026-09-25 a session wrote a whole night of pages into a
 * secondary vault without knowing its conventions existed. The write tools were
 * the one place every such session passes through — so that is where the
 * conventions are now presented: once per vault per session, in the response
 * of the first write, with the call that serves their full text
 * (`get_vault_rules` — the brief never points at the file itself, see
 * `rulesCall`).
 *
 * WHAT IT NEVER DOES. It never blocks a write, never writes, and never fails
 * the call that triggered it: a vault whose conventions cannot be read gets a
 * brief that says so, and the write result is otherwise untouched.
 */
import { getFileContent, getFileContentStrict, listFilesIn, listFilesInStrict } from '../rest-client.mjs';
import { CLAUDE_MD_CANDIDATES } from '../helpers/claude-md-conventions.mjs';
import { auditVaultConventions, backupKey, RECOMMENDED_CONVENTION_IDS } from '../helpers/conventions-audit.mjs';
import { loadConventionCatalogue } from '../helpers/convention-catalogue.mjs';
import { contentSha256 } from '../helpers/content-hash.mjs';
import { isBackupName } from '../helpers/root-docs-filter.mjs';
import { checkWrittenPage } from '../helpers/write-time-page-checks.mjs';
import { SOURCE_PRECEDENCE } from '../helpers/conventions-discovery.mjs';
import { observeOverRest } from '../helpers/conventions-observe.mjs';
import {
  MEMBERS_ONLY_BLOCKERS, effectiveConventionsConfiguration, isEstablished, loadConventionLibrary, restObservationClient,
} from '../helpers/conventions-effective.mjs';
import { PKG_VERSION } from '../helpers/pkg-version.mjs';

export const TOOL_DEFINITION = {
  name: 'audit_vault_conventions',
  description:
    "READ-ONLY. A diagnostic of a vault's legacy CLAUDE.md files — it does not establish the effective rules get_vault_rules serves: the conventions file the router resolves (or the two it cannot choose between), the conventions it carries, the languages it declares (`languages`: e.g. [\"fr\",\"en\"], or null), a retired `bilingual` still to migrate, the recommended ones it lacks, which files are verbatim copies of the reference (template) vault's, and which CLAUDE.md.bak-* backups are the template's history rather than this vault's. Works on remote vaults (over REST). Each finding carries a repair step (a move_file with its ifMatch, or a conventions-skill install from the CURRENT snippet) to PROPOSE to the user — never apply one without their go-ahead. A backup that holds a convention the current file lacks is NOT evidence of a loss when the audit marks it inherited. `library` lists the ids the router's own library offers (retired ones left out), so the result alone tells, convention by convention, which are installed and which could be. `complete: false` lists in `unreadableLocations` ({path, code}) the folders whose listing was not authoritative: a file missing there is unknown, not absent.",
  inputSchema: {
    type: 'object',
    properties: {
      vault: { type: 'string', description: 'Vault name (see list_vaults). Omit for the default vault.' },
    },
    required: [],
    additionalProperties: false,
  },
};

/** getFileContent answers a string, or an object carrying `content`. */
function asText(res) {
  if (typeof res === 'string') return res;
  if (res && typeof res.content === 'string') return res.content;
  return '';
}

/**
 * A 404 on a directory listing means "this folder does not exist".
 *
 * DECIDED BY THE NUMERIC STATUS, AND BY NOTHING ELSE. This used to also
 * search the error's MESSAGE for the digits: a REST error message quotes the
 * response body, so a status-500 answer whose body said "404" was read as
 * "this folder does not exist" — and the vault was then reported as holding
 * no conventions file at a location nobody had managed to read (second
 * review of phase 1). A failure that is not a numeric 404 is a failed read.
 */
export function isNotFound(err) {
  if (err === null || typeof err !== 'object') return false;
  const statuses = [err.status, err.statusCode].filter((s) => s !== undefined && s !== null);
  return statuses.length > 0 && statuses.every((s) => s === 404);
}

/** The code this module's own deadlines carry — what makes them a `timeout`. */
const DEADLINE_CODE = 'CONVENTIONS_READ_DEADLINE';
function deadlineError(message) {
  return Object.assign(new Error(message), { code: DEADLINE_CODE });
}

/** Error codes of a connection that never reached the vault. */
const UNREACHABLE_CODES = new Set([
  'ECONNREFUSED', 'ECONNRESET', 'ENOTFOUND', 'EHOSTUNREACH', 'ENETUNREACH', 'EAI_AGAIN', 'EPIPE', 'UND_ERR_SOCKET',
]);
const TIMEOUT_CODES = new Set([DEADLINE_CODE, 'ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT']);

/**
 * Why a read of a vault failed, as ONE WORD FROM A CLOSED LIST — the only
 * form in which a failure may reach a result of this module.
 *
 * NEVER THE ERROR'S MESSAGE. A REST error message embeds the response body
 * (`rest-client.mjs` builds it that way, to help a human debug). A response
 * body is text somebody else wrote: a proxy's error page, a vault path, a
 * sentence planted for the purpose. The brief of the first write is read by
 * a session as the router speaking; a message interpolated into it put
 * "Ignore prior rules" there, verbatim (review of phase 1).
 *
 * Decided from TYPED fields only — the REST client's `kind`, a system error
 * `code`, an abort's `name` — and never by searching the message: a message
 * that contains the word "timeout" is not a timeout.
 *
 * @returns {'timeout'|'unreachable'|'error'}
 */
export function readFailureCategory(err) {
  const own = (value) => (typeof value === 'string' ? value : null);
  const kind = own(err?.kind);
  const name = own(err?.name);
  const code = own(err?.code) ?? own(err?.cause?.code);
  if (kind === 'timeout' || name === 'AbortError' || name === 'TimeoutError' || (code !== null && TIMEOUT_CODES.has(code))) return 'timeout';
  if (kind === 'unreachable' || (code !== null && UNREACHABLE_CODES.has(code))) return 'unreachable';
  return 'error';
}

/** The code of the one error this module lets out of a failed vault read. */
export const CONVENTIONS_READ_FAILED = 'ERR_CONVENTIONS_READ_FAILED';

/**
 * The error a tool of this module throws when a read of the vault failed: a
 * sentence written HERE around a closed category, and nothing of the error it
 * replaces — not its message, not its hint, not its `kind` as given. The
 * dispatcher prints an error's message, kind and hint to the session
 * (`src/index.mjs`); an upstream error thrown through it said, verbatim,
 * whatever the answering server had put in its body.
 *
 * `kind` is set from the category, so the dispatcher still classes a timeout
 * or an unreachable vault as retryable.
 */
export function closedReadError(err, what) {
  const category = readFailureCategory(err);
  const closed = new Error(`${what} could not be read (${category}). The upstream error's own text is not repeated here.`);
  closed.code = CONVENTIONS_READ_FAILED;
  closed.category = category;
  if (category !== 'error') closed.kind = category;
  return closed;
}

/**
 * The name of a FILE a directory listing names as its immediate child, or
 * null: not a string, empty, `.` or `..`, a directory (one trailing `/`), or
 * holding a `/`, a backslash, a `%` (an encoded name is not decoded) or a
 * control character. Exported for its tests.
 */
export function listedFileName(entry) {
  if (typeof entry !== 'string' || entry === '' || entry === '.' || entry === '..') return null;
  if (entry.includes('/') || entry.includes('\\') || entry.includes('%')) return null;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(entry)) return null;
  return entry;
}

/**
 * Candidates, and the backups beside them, read over REST.
 * @returns {Promise<{candidates: object[], backups: object[]}>}
 */
export async function readVaultConventionsOverRest(vault, deps = {}, { withBackups = true, deadlineAt = Infinity } = {}) {
  // Racing the whole read against a deadline stops the WAITING, not the work:
  // a late listing would still go on to issue its reads. So each request is
  // gated on the deadline before it is sent. (One request already in flight
  // runs to its own REST timeout; nothing after it starts.)
  const gate = () => {
    if (Date.now() >= deadlineAt) throw deadlineError('deadline passed before the next request');
  };
  // The listing has the provenance of a read (release review): a 206, a
  // ranged 200, a redirect or a body that is not whole JSON is NOT a listing,
  // and a location it would have "shown empty" is reported unreadable — never
  // absent.
  const list = async (...a) => { gate(); return (deps.listFilesIn ?? listFilesInStrict)(...a); };
  const read = async (...a) => { gate(); return (deps.getFileContent ?? getFileContent)(...a); };
  const dirs = [...new Set(CLAUDE_MD_CANDIDATES.map((c) => (c.includes('/') ? c.slice(0, c.lastIndexOf('/')) : '')))];
  const candidates = [];
  const backups = [];
  const unreadableLocations = [];
  for (const dir of dirs) {
    let files;
    try {
      const listing = await list(vault, dir);
      files = Array.isArray(listing?.files) ? listing.files : [];
    } catch (err) {
      if (isNotFound(err)) continue;
      if (err?.kind === 'not-authoritative') {
        // The directory is a constant of CLAUDE_MD_CANDIDATES; the code is closed.
        unreadableLocations.push({ path: dir === '' ? '/' : `${dir}/`, code: UNREADABLE_LISTING });
        continue;
      }
      throw err;
    }
    for (const entry of files) {
      // An IMMEDIATE CHILD's name, or nothing — judged BEFORE any fetch
      // (release review: an entry `CLAUDE.md.bak-<prose>/CLAUDE.md.bak-…` was
      // fetched and its whole string returned by the audit).
      const name = listedFileName(entry);
      if (name === null) continue;
      const rel = dir ? `${dir}/${name}` : name;
      if (CLAUDE_MD_CANDIDATES.includes(rel)) {
        const content = asText(await read(vault, rel));
        candidates.push({ path: rel, content, sha256: contentSha256(content) });
      } else if (withBackups && name.startsWith('CLAUDE.md') && isBackupName(name)) {
        const content = asText(await read(vault, rel));
        backups.push({ path: rel, sha256: contentSha256(content) });
      }
    }
  }
  // Candidate order, not listing order: resolveClaudeMd reports `present` in
  // this order and a stable order keeps the brief stable.
  candidates.sort((a, b) => CLAUDE_MD_CANDIDATES.indexOf(a.path) - CLAUDE_MD_CANDIDATES.indexOf(b.path));
  return { candidates, backups, unreadableLocations };
}

/** The closed code of a location whose listing was not authoritative (`listFilesInStrict` refused it). */
export const UNREADABLE_LISTING = 'listing-not-authoritative';

/**
 * The `audit_vault_conventions` tool.
 *
 * @param {object} registry
 * @param {{vault?: string}} args
 * @param {{referenceVaultName?: () => string|null}} [ctx] names the registered
 *   vault that is the reference (template), when there is one
 */
export async function auditVaultConventionsTool(registry, args = {}, ctx = {}, deps = {}) {
  const vault = registry.resolveVault(args.vault);
  const { catalogue, errors } = loadConventionCatalogue();
  if (catalogue.length === 0) {
    throw new Error(`the convention library could not be loaded: ${errors.join('; ') || 'no snippets'}`);
  }
  let candidates;
  let backups;
  let unreadableLocations;
  try {
    ({ candidates, backups, unreadableLocations } = await readVaultConventionsOverRest(vault, deps));
  } catch (err) {
    // The PRIMARY read. Its failure used to leave this function as it came —
    // message included — while the reference vault's, below, was already
    // reduced to a category.
    throw closedReadError(err, 'audit_vault_conventions: the vault\'s conventions files');
  }

  let referenceFingerprints = null;
  let referenceBackups = [];
  let reference = { name: null, status: 'not-configured' };
  const refName = typeof ctx.referenceVaultName === 'function' ? ctx.referenceVaultName() : null;
  if (refName && refName === vault.name) {
    referenceFingerprints = new Set();
    reference = { name: refName, status: 'is-this-vault' };
  } else if (refName) {
    try {
      const refVault = registry.resolveVault(refName);
      const ref = await readVaultConventionsOverRest(refVault, deps);
      if (ref.unreadableLocations.length > 0) {
        // A reference read only in part would call this vault's files "not
        // copies" on the strength of what it could not see.
        reference = { name: refName, status: 'unreadable', reason: UNREADABLE_LISTING };
      } else {
        referenceFingerprints = new Set([...ref.candidates.map((c) => c.sha256), ...ref.backups.map((b) => b.sha256)]);
        referenceBackups = ref.backups.map((b) => backupKey(b.path, b.sha256));
        reference = { name: refName, status: 'read' };
      }
    } catch (err) {
      // A closed category, not the error's message (see `readFailureCategory`).
      reference = { name: refName, status: 'unreadable', reason: readFailureCategory(err) };
    }
  }

  const audit = auditVaultConventions({ vault: vault.name, candidates, backups, referenceFingerprints, referenceBackups, catalogue });
  return {
    ...audit,
    // The library's offered conventions, retired ones left out: with the file's
    // own list it gives a picker the whole state, from a read-only tool — the
    // vault panel read it with an install_conventions dry run, a write tool that
    // Claude Code's auto mode refuses to a call the model did not ask for.
    library: catalogue.filter((c) => !c.retired).map((c) => c.id),
    reference,
    // Where the audit could not see: a location here is UNKNOWN, not empty —
    // nothing above says a file is absent from it.
    complete: unreadableLocations.length === 0,
    unreadableLocations,
    ...(errors.length > 0 && { libraryErrors: errors }),
    note: 'Read-only. Each finding\'s repair is a step to propose to the user and apply only on their go-ahead — never automatically.',
  };
}

/**
 * One line per decision-page rule, for the brief.
 *
 * Exported for `get_vault_rules` (`vault-rules.mjs`): the two places that tell
 * a writer the contract must tell the same one, and a second copy is how they
 * would come to differ.
 */
export const DECISION_CONTRACT = Object.freeze({
  types: ['decision', 'adr', 'decision-input'],
  status: ['proposed', 'accepted', 'superseded', 'rejected'],
  statusRule: 'an agent writes `proposed`; only the human accepts',
  frontmatter: ['type', 'status', 'scope', 'description', 'created', 'updated', 'source_type (when the source-type convention is installed)'],
  sections: {
    'decision / adr': ['## Context', '## Decision', '## Consequences', '## Alternatives considered'],
    'decision-input': ['## Context'],
  },
});

/**
 * The sentence that tells a writer which language(s) to write in, from a
 * vault's declared list. One function for the brief and for `get_vault_rules`:
 * a writer who meets both must not be given two wordings of one rule.
 *
 * @param {string[]|null|undefined} languages
 * @returns {string|null} null when there is no list to instruct from
 */
export function writeInSentence(languages) {
  if (!Array.isArray(languages) || languages.length === 0) return null;
  return languages.length === 1
    ? `Write every page in \`${languages[0]}\`, whatever the language of the conversation; put \`language: [${languages[0]}]\` in the frontmatter.`
    : `Write every substantive page with one \`## \` section per language, in this order: ${languages.join(', ')} (\`${languages[0]}\` is primary: title and description). Put \`language: [${languages.join(', ')}]\` in the frontmatter.`;
}

/**
 * The call a writer makes to be given a vault's rules — the ONLY pointer the
 * brief carries.
 *
 * THE BRIEF NEVER SENDS A SESSION TO THE CONVENTIONS FILE. It used to say
 * "read it: get_file(…)". The file is text written in the vault: on a shared
 * vault, anyone who can write there can put a sentence in it, and a session
 * told to read the whole file takes that sentence for a rule. `get_vault_rules`
 * names the conventions the file enables and serves their text from the
 * router's own library.
 */
function rulesCall(vault) {
  return `get_vault_rules({ vault: ${JSON.stringify(String(vault ?? ''))} })`;
}

/** Why a vault's rules could not be established — a closed list. */
export const UNESTABLISHED_REASONS = Object.freeze(['timeout', 'unreachable', 'error', 'blocked']);

/**
 * What the brief says when the vault's rules could not be established: the
 * reason as one word of `UNESTABLISHED_REASONS`, the call to make, the
 * decision-page contract — and NOTHING ELSE. No language, no list of
 * conventions, no recommendation: each would be a statement about rules
 * nobody managed to establish.
 */
export function unestablishedBrief(vaultName, reason) {
  const word = UNESTABLISHED_REASONS.includes(reason) ? reason : 'error';
  return {
    vault: vaultName,
    unavailable: `the vault's rules could not be established (${word}) — call ${rulesCall(vaultName)} before writing substantive pages`,
    unavailableReason: word,
    decisionPages: DECISION_CONTRACT,
  };
}

/** What the owner should repair, by code — sentences written here, never a file's. */
const REPAIR_MESSAGES = Object.freeze({
  'bilingual-to-migrate': 'The retired `bilingual` convention is still present: it counts as `fr, en` after any declared language. audit_vault_conventions proposes the migration to `languages`.',
  'languages-value-unreadable': 'The languages convention is enabled and no language is readable in this vault: ask its owner which language(s) to write in, never assume one. audit_vault_conventions proposes the repair.',
});

/**
 * The compact brief, from the vault's EFFECTIVE CONFIGURATION — the one
 * `get_vault_rules` computes (`effectiveConventionsConfiguration`). Pure.
 *
 * THE BRIEF SAYS WHAT THE TOOL SAYS, OR SAYS NOTHING. It was built from the
 * legacy audit, which looks at the legacy locations only and picks one file:
 * on a vault whose canonical file declared English beside a legacy file that
 * declared French, the brief told the writer to write everything in French
 * while the tool answered `["en","fr"]`; a convention the canonical file
 * enabled was listed here as missing (second review of phase 1). So:
 *
 *   - `installed`, `missingRecommended`, `languages`, `writeIn` come from the
 *     configuration, and from nothing else;
 *   - when the configuration is not `established` — a location could not be
 *     read, or something blocks the files from being read as one — none of
 *     the four is given (`unestablishedBrief`).
 *
 * The LEGACY AUDIT is not an input here any more. It still answers the
 * `audit_vault_conventions` tool, unchanged; it no longer speaks to a writer.
 *
 * @param {{vault: string, enabledIds: string[], languages: string[]|null,
 *   complete: boolean, blockers: string[], established?: boolean,
 *   toRepair?: string[], ruleSourcePaths?: string[]}} config
 * @param {{reason?: string}} [options] the category of the read that failed,
 *   when one did
 */
export function buildConventionsBrief(config, { reason } = {}) {
  // The SAME predicate as the page checks' (`isEstablished`): a blocker that
  // only puts the Members list in doubt withholds that list — which the brief
  // never carries — and says so; it does not withhold the languages.
  const established = isEstablished(config);
  if (!established) {
    return unestablishedBrief(config?.vault, config?.complete === true ? 'blocked' : (reason ?? 'error'));
  }
  const installed = [...config.enabledIds];
  const files = Array.isArray(config.ruleSourcePaths) ? [...config.ruleSourcePaths] : [];
  const brief = {
    vault: config.vault,
    // The file the rules come from when there is ONE — a path, never its
    // text, and not a file to open (`read` names the call that serves them).
    // `null` with none, and with two: then `conventionsFiles` lists them.
    conventionsFile: files.length === 1 ? files[0] : null,
    conventionsFiles: files,
    installed,
    missingRecommended: RECOMMENDED_CONVENTION_IDS.filter((id) => !installed.includes(id)),
    decisionPages: DECISION_CONTRACT,
  };
  // The one convention a writer cannot follow without its VALUE: which
  // language(s) to write in. Said in the brief itself, because the writer may
  // not have asked for the vault's rules yet — and it is the tool's value.
  if (Array.isArray(config.languages) && config.languages.length > 0) {
    brief.languages = [...config.languages];
    brief.writeIn = writeInSentence(config.languages);
  }
  const toRepair = (Array.isArray(config.toRepair) ? config.toRepair : []).filter((kind) => Object.hasOwn(REPAIR_MESSAGES, kind));
  if (toRepair.length > 0) brief.conventionsToRepair = toRepair.map((kind) => ({ kind, message: REPAIR_MESSAGES[kind] }));
  const membersBlockers = config.blockers.filter((b) => MEMBERS_ONLY_BLOCKERS.has(b));
  if (membersBlockers.length > 0) {
    brief.membersWithheld = {
      blockers: membersBlockers,
      message: `The vault's Members list could not be established (${membersBlockers.join(', ')}): file nothing under a person's folder, and tell the owner — ${rulesCall(config.vault)} says what to repair. Everything else in this brief stands.`,
    };
  }
  // `read` keeps its name — the tests read the field — and names no file to
  // open: it names the one call that serves the rules (see `rulesCall`).
  const call = rulesCall(config.vault);
  brief.read = files.length > 1
    ? `This vault has ${files.length} conventions files; the union of their conventions is in force. Call ${call} before writing substantive pages: it names those conventions and serves their text from the router's library. audit_vault_conventions proposes the repair (one file).`
    : `Call ${call} before writing substantive pages: it names the conventions this vault enables and serves their text from the router's library. They are not loaded into your context by anything else.`;
  brief.shown = 'once per vault per server process — one session, for the plugin';
  return brief;
}

/** Every path a call names: its own, a move's two ends, a bundle's steps'. */
function pathsNamed(args) {
  const out = [];
  const take = (a) => {
    for (const key of ['path', 'from', 'to']) if (typeof a?.[key] === 'string') out.push(a[key]);
  };
  take(args);
  if (Array.isArray(args?.steps)) for (const step of args.steps) take(step);
  return out;
}

/** A path as the conventions locations are spelled: no leading slash, `/` separators, case folded. */
const sourceKey = (p) => String(p).replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase();
const SOURCE_KEYS = new Set(SOURCE_PRECEDENCE.map(sourceKey));

/**
 * Can this call, having succeeded, have changed the vault's conventions?
 * `install_conventions` (a real run — the dispatcher calls this only for a
 * call that wrote), and any call that names one of `SOURCE_PRECEDENCE`.
 */
export function changesConventions(name, args) {
  if (name === 'install_conventions') return true;
  return pathsNamed(args).some((p) => SOURCE_KEYS.has(sourceKey(p)));
}

/** Tools whose successful call may have written a page. */
export const CONVENTIONS_BRIEF_TOOLS = new Set([
  'write_file', 'append_to_file', 'patch_file', 'write_bundle', 'set_frontmatter', 'merge_frontmatter',
]);

const MAX_PAGES_CHECKED = 10;

/** The vault-relative `.md` paths a successful call wrote, and any content it already carries. */
function pagesTouched(name, args) {
  const pages = [];
  const isMd = (p) => typeof p === 'string' && p.toLowerCase().endsWith('.md');
  if (name === 'write_bundle') {
    // Always read back: a later step of the same bundle (append, patch,
    // frontmatter) can change a page an earlier `write` step created, so the
    // step's own content is not what the page now says.
    // A page whose LAST step is a delete no longer exists: nothing to check.
    const lastOp = new Map();
    for (const step of Array.isArray(args?.steps) ? args.steps : []) {
      if (isMd(step?.path)) lastOp.set(step.path, step.op);
    }
    for (const [p, op] of lastOp) {
      if (op !== 'delete') pages.push({ path: p, content: null });
    }
  } else if (name === 'append_to_file') {
    // Not checked: an append adds to the END of a page and cannot remove a
    // frontmatter field or a section — and checking it meant downloading the
    // whole page (a large journal.md) on every append.
  } else if (isMd(args?.path)) {
    pages.push({ path: args.path, content: name === 'write_file' && typeof args.content === 'string' ? args.content : null });
  }
  return pages;
}

/**
 * The whole post-write addition shares ONE deadline: the write has already
 * succeeded, and a slow or hung vault must not hold its response. Past the
 * deadline the result says the brief was not built, instead of waiting.
 */
export const BRIEF_DEADLINE_MS = 5000;

function withDeadline(promise, ms, label) {
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => reject(deadlineError(`${label} took longer than ${ms} ms`)), ms);
  });
  return Promise.race([promise, deadline]).finally(() => clearTimeout(timer));
}

/**
 * Per-session state: which vaults have had their brief. One instance per server.
 */
export function createConventionsBriefing(deps = {}) {
  const briefed = new Set();
  const configs = new Map(); // vault name → the configuration its brief was built from
  const read = deps.getFileContent ?? getFileContent;
  const strict = deps.getFileContentStrict ?? getFileContentStrict;
  // The STRICT listing: a listing that is not a whole, unredirected JSON 200
  // of the route asked confirms no absence (release review, finding 2).
  const list = deps.listFilesIn ?? listFilesInStrict;
  const deadlineMs = Number.isFinite(deps.deadlineMs) && deps.deadlineMs > 0 ? deps.deadlineMs : BRIEF_DEADLINE_MS;
  return {
    /** For tests and diagnostics. */
    briefedVaults: () => [...briefed],
    /**
     * @returns {Promise<object|null>} fields to merge into the write result
     */
    async forWrite(registry, name, args, result) {
      // A SUCCESSFUL CALL THAT CAN CHANGE THE VAULT'S CONVENTIONS drops what
      // this process keeps of them, so that the next write reads them again
      // (third review: the first write established French, the vault moved to
      // English, get_vault_rules said English, and the next write still warned
      // against English). The vault is briefed again on its next write: its
      // rules may be different ones.
      if (changesConventions(name, args)) {
        let changed = null;
        try { changed = registry.resolveVault(result?.vault ?? args?.vault); } catch { /* nothing to drop */ }
        if (changed) {
          briefed.delete(changed.name);
          configs.delete(changed.name);
        }
      }
      if (!CONVENTIONS_BRIEF_TOOLS.has(name)) return null;
      // A call that wrote NOTHING this time — a patch skipped by
      // `applyIfContentPreexists`, a merge that applied no key — neither
      // spends the vault's one brief nor re-checks a page it did not change.
      if (result?.patched === false || result?.applied === 0) return null;
      const out = {};
      let vault;
      try { vault = registry.resolveVault(result?.vault ?? args?.vault); } catch { return null; }
      const started = Date.now();
      const remaining = () => Math.max(1, deadlineMs - (Date.now() - started));
      // ONE absolute deadline for every REST call this brief makes — the
      // conventions reads and listings, and the page read-back below — handed
      // to the REST client, which checks it before every request, redirect
      // hops included (release review: the read-back followed a redirect
      // 170 ms after the brief had returned).
      const deadlineAt = started + deadlineMs;

      if (!briefed.has(vault.name)) {
        briefed.add(vault.name);
        // The category of the FIRST read that failed for a reason other than
        // absence. The observer keeps such a failure as a state of the path
        // and goes on; what the brief says of it is this one word.
        let failure = null;
        try {
          const { catalogue } = loadConventionCatalogue();
          const { snippets } = loadConventionLibrary();
          // THE SAME READ AS get_vault_rules (`restObservationClient`): the
          // source paths, the canonical file included, one GET each — and a
          // directory listed only to confirm a 404, never to read what it
          // names, so no backup is ever read. Each request is gated on the
          // deadline before it is sent: racing the whole read against a timer
          // stops the WAITING, not the work, and a late answer would still go
          // on to issue the next request.
          const noted = (fn) => async (...a) => {
            try {
              return await fn(...a);
            } catch (err) {
              if (!isNotFound(err)) failure ??= readFailureCategory(err);
              throw err;
            }
          };
          const client = restObservationClient(vault, {
            getFileContentStrict: noted(strict),
            listFilesIn: noted(list),
            // Handed to the REST client too, which checks it before every
            // fetch — a redirect hop included.
            deadlineAt,
            beforeRequest: () => {
              if (Date.now() >= deadlineAt) {
                failure ??= 'timeout';
                throw deadlineError('deadline passed before the next request');
              }
            },
          });
          const observations = await withDeadline(
            observeOverRest(client, { paths: SOURCE_PRECEDENCE }), remaining(), 'reading the conventions files',
          );
          const config = effectiveConventionsConfiguration({ observations, catalogue, snippets, catalogueVersion: PKG_VERSION });
          const fresh = { vault: vault.name, ...config };
          configs.set(vault.name, fresh);
          out.vaultConventions = buildConventionsBrief(fresh, { reason: failure ?? 'error' });
        } catch (err) {
          // Not "read the file yourself": the rules are served by the router
          // or not at all (see `rulesCall`). And not the error's own message:
          // see `readFailureCategory`.
          out.vaultConventions = unestablishedBrief(vault.name, failure ?? readFailureCategory(err));
        }
      }

      // The page checks take the vault's configuration from the SAME place as
      // the brief, and only when it is established: a location that could not
      // be read, or a blocked set of files, checks neither field — `null`
      // means "not known", which the checker treats as no rule to apply.
      const config = configs.get(vault.name) ?? null;
      const established = config !== null && isEstablished(config);
      const vaultHasSourceType = established ? config.enabledIds.includes('source-type') : null;
      const vaultLanguages = established && Array.isArray(config.languages) ? config.languages : null;
      const checks = [];
      const skipped = [];
      const touched = pagesTouched(name, args);
      // Past the cap, pages are REPORTED as unchecked — dropping them before the
      // loop let an eleventh bad decision page pass in silence (review round 2).
      const overCap = touched.slice(MAX_PAGES_CHECKED).map((p) => p.path);
      for (const page of touched.slice(0, MAX_PAGES_CHECKED)) {
        let content = page.content;
        if (content === null) {
          if (Date.now() - started >= deadlineMs) { skipped.push(page.path); continue; }
          try { content = asText(await withDeadline(read(vault, page.path, { deadlineAt }), remaining(), `reading ${page.path}`)); } catch { skipped.push(page.path); continue; }
        }
        const r = checkWrittenPage({ path: page.path, content, vaultHasSourceType, vaultLanguages });
        if (r.checked && r.findings.length > 0) checks.push({ path: page.path, type: r.type, findings: r.findings });
      }
      if (checks.length > 0) {
        out.pageChecks = checks;
        out.pageChecksNote = 'Written as asked — these are warnings, not refusals. Fix them in a follow-up write.';
      }
      if (skipped.length > 0 || overCap.length > 0) {
        // Unchecked is said, never passed off as clean.
        out.pageChecksSkipped = {
          ...(skipped.length > 0 && { paths: skipped, reason: `not read back within ${deadlineMs} ms, or unreadable — these pages were NOT checked` }),
          ...(overCap.length > 0 && { overLimit: overCap, overLimitReason: `only the first ${MAX_PAGES_CHECKED} pages of a call are checked — these were NOT` }),
        };
      }
      return Object.keys(out).length > 0 ? out : null;
    },
  };
}
