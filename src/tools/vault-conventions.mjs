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
import { getFileContent, listFilesIn } from '../rest-client.mjs';
import { CLAUDE_MD_CANDIDATES } from '../helpers/claude-md-conventions.mjs';
import { auditVaultConventions, backupKey, RECOMMENDED_CONVENTION_IDS } from '../helpers/conventions-audit.mjs';
import { loadConventionCatalogue } from '../helpers/convention-catalogue.mjs';
import { contentSha256 } from '../helpers/content-hash.mjs';
import { isBackupName } from '../helpers/root-docs-filter.mjs';
import { checkWrittenPage } from '../helpers/write-time-page-checks.mjs';

export const TOOL_DEFINITION = {
  name: 'audit_vault_conventions',
  description:
    "READ-ONLY. Which conventions a vault is really under: the conventions file the router resolves (or the two it cannot choose between), the conventions it carries, the languages it declares (`languages`: e.g. [\"fr\",\"en\"], or null), a retired `bilingual` still to migrate, the recommended ones it lacks, which files are verbatim copies of the reference (template) vault's, and which CLAUDE.md.bak-* backups are the template's history rather than this vault's. Works on remote vaults (over REST). Each finding carries a repair step (a move_file with its ifMatch, or a conventions-skill install from the CURRENT snippet) to PROPOSE to the user — never apply one without their go-ahead. A backup that holds a convention the current file lacks is NOT evidence of a loss when the audit marks it inherited. `library` lists the ids the router's own library offers (retired ones left out), so the result alone tells, convention by convention, which are installed and which could be.",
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
 * Exported so that the conventions observer (`conventions-observe.mjs`) asks
 * the SAME question of a failed read: two predicates for "is this a 404" would
 * let one reader call a file absent that the other calls unreadable.
 */
export function isNotFound(err) {
  return err?.status === 404 || err?.statusCode === 404 || /\b404\b/.test(String(err?.message ?? ''));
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
  const list = async (...a) => { gate(); return (deps.listFilesIn ?? listFilesIn)(...a); };
  const read = async (...a) => { gate(); return (deps.getFileContent ?? getFileContent)(...a); };
  const dirs = [...new Set(CLAUDE_MD_CANDIDATES.map((c) => (c.includes('/') ? c.slice(0, c.lastIndexOf('/')) : '')))];
  const candidates = [];
  const backups = [];
  for (const dir of dirs) {
    let files;
    try {
      const listing = await list(vault, dir);
      files = Array.isArray(listing?.files) ? listing.files : [];
    } catch (err) {
      if (isNotFound(err)) continue;
      throw err;
    }
    for (const name of files) {
      if (typeof name !== 'string' || name.endsWith('/')) continue;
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
  return { candidates, backups };
}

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
  const { candidates, backups } = await readVaultConventionsOverRest(vault, deps);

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
      referenceFingerprints = new Set([...ref.candidates.map((c) => c.sha256), ...ref.backups.map((b) => b.sha256)]);
      referenceBackups = ref.backups.map((b) => backupKey(b.path, b.sha256));
      reference = { name: refName, status: 'read' };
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

/** The compact brief, from an audit. Pure. */
export function buildConventionsBrief(audit) {
  const effective = audit.candidates.find((c) => c.path === audit.conventionsFile) ?? null;
  const installed = effective ? effective.conventions : [];
  const brief = {
    vault: audit.vault,
    conventionsFile: audit.conventionsFile,
    installed,
    missingRecommended: audit.missingRecommended.filter((id) => RECOMMENDED_CONVENTION_IDS.includes(id)),
    decisionPages: DECISION_CONTRACT,
  };
  // The one convention a writer cannot follow without its VALUE: which
  // language(s) to write in. Said in the brief itself, because the writer may
  // not have asked for the vault's rules yet.
  // Never beside an ambiguity: the audit this brief is built from reads no
  // value when there are two conventions files (review finding — the audit
  // guards this too, and the brief does not rely on it). `get_vault_rules`
  // resolves the value across both files, and the brief points there.
  if (!audit.ambiguous && Array.isArray(audit.languages) && audit.languages.length > 0) {
    brief.languages = audit.languages;
    brief.writeIn = writeInSentence(audit.languages);
  }
  const toMigrate = (audit.findings ?? []).filter((f) => f.kind === 'bilingual-to-migrate' || f.kind === 'languages-value-unreadable');
  if (toMigrate.length > 0) brief.conventionsToRepair = toMigrate.map((f) => ({ kind: f.kind, message: f.message }));
  // `read` keeps its name — the panel and the tests read the field — and no
  // longer names a file: in all three branches it names the one call that
  // serves the rules (see `rulesCall`).
  const call = rulesCall(audit.vault);
  if (audit.ambiguous) {
    brief.ambiguous = audit.candidates.map((c) => ({ path: c.path, conventions: c.conventions }));
    brief.read = `This vault has ${audit.candidates.length} conventions files; the union of their conventions is in force. Call ${call} before writing substantive pages: it names those conventions and serves their text from the router's library. audit_vault_conventions proposes the repair (one file).`;
  } else if (audit.conventionsFile) {
    brief.read = `Call ${call} before writing substantive pages: it names the conventions this vault enables and serves their text from the router's library. They are not loaded into your context by anything else.`;
  } else {
    // NO CLAIM ABOUT THE VAULT'S RULES HERE. The audit this brief is built
    // from looks at the legacy locations only; `get_vault_rules` also reads
    // `wiki-meta/conventions.md`. The absence of any convention was stated,
    // from this branch, of a vault whose rules the tool served the same minute
    // (review of phase 1). What this branch knows is what it says: nothing at
    // the legacy locations. Whether the vault has rules is the tool's answer.
    brief.read = `The legacy locations hold no conventions file. That does not settle which rules this vault is under: ${call} is the source of truth — call it before writing substantive pages. The decision-page contract below holds in every vault; the wiki lint enforces it.`;
  }
  brief.shown = 'once per vault per server process — one session, for the plugin';
  return brief;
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
  const audits = new Map(); // vault name → the audit its brief was built from
  const read = deps.getFileContent ?? getFileContent;
  const deadlineMs = Number.isFinite(deps.deadlineMs) && deps.deadlineMs > 0 ? deps.deadlineMs : BRIEF_DEADLINE_MS;
  return {
    /** For tests and diagnostics. */
    briefedVaults: () => [...briefed],
    /**
     * @returns {Promise<object|null>} fields to merge into the write result
     */
    async forWrite(registry, name, args, result) {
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

      if (!briefed.has(vault.name)) {
        briefed.add(vault.name);
        try {
          const { catalogue } = loadConventionCatalogue();
          // The brief needs the conventions file(s), not the backups: reading
          // them would add one GET per backup to the session's first write.
          const { candidates } = await withDeadline(
            readVaultConventionsOverRest(vault, deps, { withBackups: false, deadlineAt: started + deadlineMs }), remaining(), 'reading the conventions file',
          );
          const fresh = auditVaultConventions({
            vault: vault.name, candidates, backups: [], referenceFingerprints: null, catalogue,
          });
          audits.set(vault.name, fresh);
          out.vaultConventions = buildConventionsBrief(fresh);
        } catch (err) {
          const reason = readFailureCategory(err);
          out.vaultConventions = {
            vault: vault.name,
            // Not "read the file yourself": the rules are served by the router
            // or not at all (see `rulesCall`). A second attempt is the repair.
            // And not the error's own message: see `readFailureCategory`.
            unavailable: `the vault's rules could not be read (${reason}) — call ${rulesCall(vault.name)} again before writing substantive pages`,
            unavailableReason: reason,
            decisionPages: DECISION_CONTRACT,
          };
        }
      }

      const audit = audits.get(vault.name) ?? null;
      const vaultHasSourceType = audit
        ? (audit.ambiguous ? null : (audit.candidates.find((c) => c.path === audit.conventionsFile)?.conventions.includes('source-type') ?? false))
        : null;
      // Only a value the audit READ from the file in force: an ambiguous pair,
      // an unreadable value or a vault without the convention checks nothing.
      const vaultLanguages = audit && !audit.ambiguous && Array.isArray(audit.languages) ? audit.languages : null;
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
          try { content = asText(await withDeadline(read(vault, page.path), remaining(), `reading ${page.path}`)); } catch { skipped.push(page.path); continue; }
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
