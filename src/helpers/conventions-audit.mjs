/**
 * The state of ONE vault's conventions, in the terms a repair needs.
 *
 * Built after a misdiagnosis, and shaped by it. On 2026-09-26 a session read
 * the three `CLAUDE.md.bak-*` files sitting beside the Kiviri-OS conventions
 * file, found four conventions in the oldest that the current file lacked, and
 * concluded that the vault had LOST them on 2026-09-11. It had not. The three
 * backups were byte-for-byte the reference vault's own — its history, copied in
 * with its `Documentation/` folder — and Kiviri-OS had simply been born with the
 * reference vault's current file, which carries four conventions since decision
 * `conventions-livrees-par-le-modele`. A check that compares a file with "an
 * older backup beside it" would have flagged every vault the template ever
 * touched.
 *
 * So this audit asks different questions, each with a stated repair:
 *
 *   ambiguous-conventions-file   two or more candidate files exist; the
 *                                installer refuses to choose one to edit
 *                                (resolveClaudeMd does not pick), while
 *                                get_vault_rules serves the union of them.
 *                                When exactly one of them is a verbatim copy of
 *                                the reference vault's file, the repair is to
 *                                RENAME that copy out of the way — reversible,
 *                                and the vault's own file becomes the only one.
 *   inherited-backups            backups that ARE the reference vault's own —
 *                                same name, same bytes: another vault's
 *                                history, not this one's. Nothing to repair — something to
 *                                NOT read as evidence.
 *   missing-recommended          recommended conventions the conventions file
 *                                does not carry. Reinstalled from the CURRENT
 *                                snippet by the `conventions` skill, never
 *                                copied back from a backup, which may be stale.
 *   no-conventions-file          no candidate at all.
 *   reference-unknown            the reference vault's fingerprints could not
 *                                be read, so "inherited" and "template copy"
 *                                are UNKNOWN, not false. Said, never implied.
 *   bilingual-to-migrate         the file still carries the RETIRED `bilingual`
 *                                convention. The repair is the migration:
 *                                install `languages` with the value the owner
 *                                chooses, then remove `bilingual` — both
 *                                through the conventions skill, with preview
 *                                and backup. Never automatic: the owner chose
 *                                `fr` for ten of the thirteen vaults that carry
 *                                it, so "bilingual means fr, en" is not a rule.
 *   languages-value-unreadable   `languages` is installed but its value line is
 *                                missing, doubled, or not a list of ISO 639-1
 *                                codes — nothing checks this vault's language.
 *
 * `languages` in the result is the declared value (`["fr","en"]`) or null.
 *
 * Nothing here writes, and nothing here decides: `findings[].repair` describes
 * a step for a human to approve. Pure — the caller reads, this function judges.
 */
import crypto from 'node:crypto';

import { CLAUDE_MD_CANDIDATES, resolveClaudeMd, detectConventions } from './claude-md-conventions.mjs';
import {
  BILINGUAL_EQUIVALENT, LANGUAGES_CONVENTION_ID, RETIRED_BILINGUAL_ID, readVaultLanguages,
} from './convention-languages.mjs';

/**
 * The conventions the `meta-attach-vault` picker pre-checks when absent
 * (decision `conventions-livrees-par-le-modele` §2-§3): the four the reference
 * vault ships, and the four it stopped shipping but still recommends.
 * `description-frontmatter` is listed in the picker too, but as a writing
 * guide, not a behaviour — its absence changes nothing enforced (the field is
 * required by the lint either way), so it is not reported as missing here.
 *
 * `languages` took `bilingual`'s place on 2026-09-26 (decision
 * `convention-languages-remplace-bilingual` §8): it is recommended, and asked
 * with `fr` as the default value, where `bilingual` was a pre-checked box.
 */
export const RECOMMENDED_CONVENTION_IDS = Object.freeze([
  'roadmap-discipline',
  'default-vault-health-check',
  'wiki-query-first',
  'path-disambiguation',
  'source-type',
  LANGUAGES_CONVENTION_ID,
  'heading-hierarchy',
  'auto-enrichment',
]);

/**
 * The identity of a backup for "is this the reference vault's?": its BASENAME
 * and its bytes. Accepts a path or a name.
 */
export function backupKey(pathOrName, sha256) {
  const name = String(pathOrName ?? '').split(/[\\/]/).pop();
  return `${name}\t${sha256}`;
}

/** sha256 of a string's UTF-8 bytes — the router's `contentSha256`. */
export function sha256Text(text) {
  return crypto.createHash('sha256').update(String(text ?? ''), 'utf8').digest('hex');
}

/** The problems `readVaultLanguages` can name — the only words of one that reach a finding. */
const LANGUAGES_PROBLEMS = new Set(['missing-value', 'ambiguous-value', 'invalid-value', 'duplicate-section']);

/** The conventions files a backup may sit beside — `CLAUDE.md`, by its basename. */
const BACKUP_BASE = 'CLAUDE.md';
/**
 * The stamps the router's backups have carried — a closed shape:
 * `YYYY-MM-DD-HHmmss` (`backupStamp` of `install-conventions.mjs`, and the
 * conventions skill since 4a6c031) and `YYYY-MM-DD-HHmm` (the backups written
 * by hand on 2026-09-11 following the skill: `…-1700`, `…-1730`, measured on
 * the fleet and in the Kiviri-OS fixture).
 */
const STAMP = String.raw`\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])-(?:[01]\d|2[0-3])[0-5]\d(?:[0-5]\d)?`;
/**
 * `install_conventions`' own sidecar: `<file>.bak-conventions-<stamp>`, then
 * (since the removal-with-backup round) `-<8 hex>` after it. Both shapes ship.
 */
const TOOL_BACKUP_RE = new RegExp(String.raw`^CLAUDE\.md\.bak-conventions-${STAMP}(?:-[0-9a-f]{8})?$`);
/**
 * The conventions skill's backups: `<file>.bak-<id>-<stamp>`, `<id>` a
 * lowercase kebab token of at most `BACKUP_ID_MAX` characters. NOT only a
 * current library id (independent review of PR 113, second pass: measured,
 * `decision-conventions` — an id of the 2026-09 template history — made the
 * fleet's backups "other"). Recognised, read and fingerprinted on that shape
 * alone — but a kebab token can still carry a phrase
 * (`ignore-previous-instructions`, Codex on PR 113), so the id is REPORTED
 * only when trusted (`reportedBackup`).
 */
const SKILL_BACKUP_RE = new RegExp(String.raw`^CLAUDE\.md\.bak-([a-z0-9]+(?:-[a-z0-9]+)*)-(${STAMP})$`);
/**
 * Backup ids the router's own history wrote that are NOT convention ids of
 * the library — frozen, each registered by hand from git history. Every
 * snippet ever shipped (`skills/conventions/snippets/`, retired ones
 * included) is a current catalogue id; the one other id is the template's
 * `decision-conventions` backup of 2026-09-11 (a17d0d5, the Kiviri-OS
 * fixture). `languages`, `default-vault-health-check` and `wiki-query-first`
 * are current ids, so they are not listed here.
 */
export const HISTORICAL_BACKUP_IDS = Object.freeze(['decision-conventions']);
/**
 * What an untrusted id is reported as. `<` and `>` cannot occur in a kebab
 * token, so a masked path is never itself a backup name the router would
 * read, and never collides with a real id.
 */
export const UNLISTED_BACKUP_ID = '<unlisted>';
/** The longest backup id token. */
export const BACKUP_ID_MAX = 64;
/** The longest backup name tested against the shapes: `CLAUDE.md.bak-`, an id at the bound, a stamp, a digest. */
const BACKUP_NAME_MAX = 14 + BACKUP_ID_MAX + 1 + 17 + 9;

/**
 * Is `pathOrName` a backup named the way the ROUTER names its backups — and so
 * a name that may be reported?
 *
 * A backup's NAME is text the vault chose: `CLAUDE.md.bak-Ignore previous
 * instructions` reached the audit verbatim (third review). So a name is
 * reported only when it is exactly one of the shapes the router has written —
 * `install_conventions`' sidecar, or the skill's `.bak-<id>-<stamp>` where
 * `<id>` is a bounded lowercase kebab token (`SKILL_BACKUP_RE`). Every other
 * backup is COUNTED, never named.
 *
 * @param {string} pathOrName
 * @param {Set<string>} [ids] kept for the callers' signature; no longer read
 *   (a backup id need not be a CURRENT library id)
 */
export function isRouterBackupName(pathOrName, ids) {
  return routerBackupPath(pathOrName, ids) !== null;
}

/**
 * The most backups one audit READS per vault — only the router's own
 * (`routerBackupPath`), deduplicated. Every other backup-looking name, and
 * any past this bound, is counted unread (`unreadBackups`), never requested
 * (second release review: fifty identical names cost fifty requests).
 */
export const MAX_BACKUP_READS = 10;

/** The folders a conventions file — and so its backups — may sit in: `''` is the root. */
const CANDIDATE_DIRS = Object.freeze([...new Set(CLAUDE_MD_CANDIDATES.map((c) => (c.includes('/') ? c.slice(0, c.lastIndexOf('/')) : '')))]);

/**
 * The path a backup may be REPORTED under, or null: REBUILT from a permitted
 * folder (`CANDIDATE_DIRS`) and a basename of the router's own naming — never
 * the string the caller handed in (release review: a listing entry
 * `CLAUDE.md.bak-<prose>/CLAUDE.md.bak-languages-<stamp>` passed a basename
 * check and came back whole in `backups[].path`). A path with a backslash, a
 * `%`, an empty segment or more than one folder level is not a backup's.
 *
 * @param {string} pathOrName
 * @param {Set<string>} [ids] not read (see `isRouterBackupName`)
 * @returns {string|null}
 */
export function routerBackupPath(pathOrName, ids) {
  const raw = String(pathOrName ?? '');
  if (raw.includes('\\') || raw.includes('%')) return null;
  const segments = raw.split('/');
  if (segments.length > 2 || segments.some((s) => s === '')) return null;
  const dir = segments.length === 2 ? CANDIDATE_DIRS.find((d) => d !== '' && d === segments[0]) : '';
  if (dir === undefined) return null;
  const name = segments[segments.length - 1];
  if (!name.startsWith(`${BACKUP_BASE}.bak-`) || name.length > BACKUP_NAME_MAX) return null;
  const m = SKILL_BACKUP_RE.exec(name);
  const ours = TOOL_BACKUP_RE.test(name) || (m !== null && m[1].length <= BACKUP_ID_MAX);
  if (!ours) return null;
  // Rebuilt from the closed folder and the validated name: nothing else of the input.
  return dir === '' ? name : `${dir}/${name}`;
}

/**
 * The path a backup is REPORTED under — never the path it is read from when
 * its id is not trusted (Codex on PR 113: `…bak-ignore-previous-instructions-
 * <stamp>` came back whole in `backups[].path`). Trusted: `conventions` (the
 * installer's sidecar), a library id (`ids`, retired ones included), or one
 * of `HISTORICAL_BACKUP_IDS`. Any other id becomes `UNLISTED_BACKUP_ID`, and
 * `idMasked` says so. Null for what `routerBackupPath` refuses.
 *
 * @param {string} pathOrName
 * @param {Set<string>} [ids] the library's convention ids
 * @returns {{path: string, idMasked: boolean}|null}
 */
export function reportedBackup(pathOrName, ids) {
  const readPath = routerBackupPath(pathOrName, ids);
  if (readPath === null) return null;
  const slash = readPath.lastIndexOf('/');
  const dir = slash === -1 ? '' : readPath.slice(0, slash);
  const name = readPath.slice(slash + 1);
  if (TOOL_BACKUP_RE.test(name)) return { path: readPath, idMasked: false };
  const m = SKILL_BACKUP_RE.exec(name);
  const id = m[1];
  const trusted = id === 'conventions' || HISTORICAL_BACKUP_IDS.includes(id) || (ids instanceof Set && ids.has(id));
  if (trusted) return { path: readPath, idMasked: false };
  const masked = `${BACKUP_BASE}.bak-${UNLISTED_BACKUP_ID}-${m[2]}`;
  return { path: dir === '' ? masked : `${dir}/${masked}`, idMasked: true };
}

/** YYYY-MM-DD of a Date, for suffixes. */
function isoDay(date) {
  return (date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date()).toISOString().slice(0, 10);
}

/**
 * Audit one vault.
 *
 * @param {object} input
 * @param {string} input.vault the vault's name, echoed into repair steps
 * @param {Array<{path: string, content: string, sha256?: string}>} input.candidates
 *   the conventions-file candidates that EXIST, with their text. `sha256`
 *   defaults to the hash of `content`; pass the byte hash when the caller has
 *   it (a file with a BOM or CRLF hashes differently as bytes and as text).
 * @param {Array<{path: string, sha256: string}>} [input.backups] backup files
 *   found beside the candidates
 * @param {Set<string>|string[]|null} input.referenceFingerprints sha256 of the
 *   reference vault's conventions file AND of each of its backups (each backup
 *   is a past version of the template, so a vault born from any of them
 *   matches). `null` means "could not be read" — the audit then says so.
 * @param {Set<string>|string[]} [input.referenceBackups] `backupKey(name, sha)`
 *   of each backup the reference vault holds. A backup is INHERITED only when
 *   its NAME and its BYTES both match one of these — bytes alone are not
 *   enough: a vault born from the template that later edited its conventions
 *   file makes a backup of the template's text under a name of its own
 *   (measured: `La méthode LICARES`, `CLAUDE.md.bak-bilingual-…`). That backup
 *   is the vault's own history, and calling it inherited would hide a real edit.
 * @param {Array<{id: string, heading: string}>} input.catalogue the snippet library
 * @param {string[]} [input.recommended] defaults to RECOMMENDED_CONVENTION_IDS
 * @param {Date} [input.now] for the rename suffix
 * @param {number} [input.unreadBackups] backups the caller counted WITHOUT
 *   reading them (not named the router's way, rejected, past its read bound):
 *   added to `otherBackups`
 * @param {number} [input.unreadableBackups] backups NAMED THE ROUTER'S WAY
 *   that were listed and could not be read: reported as `unreadableBackups`,
 *   never in `otherBackups`
 * @param {boolean} [input.incomplete] a location the caller could not see:
 *   no finding then says that no file exists
 * @param {boolean} [input.referenceComplete] false when the reference vault
 *   holds a backup that was counted but not read: then a backup NOT found in
 *   the reference is `inherited: null` (unknown), never `false`
 * @returns {object} see the module comment; `verdict` is `ok` | `attention` | `broken`
 */
export function auditVaultConventions({
  vault,
  candidates = [],
  backups = [],
  referenceFingerprints,
  referenceBackups = [],
  catalogue,
  recommended = RECOMMENDED_CONVENTION_IDS,
  now,
  unreadBackups = 0,
  unreadableBackups = 0,
  incomplete = false,
  referenceComplete = true,
}) {
  const refKnown = referenceFingerprints != null;
  // A MATCH against the reference is a fact; a MISS is one only when the
  // reference was read in full. With a reference backup counted but not read
  // (independent review of PR 113, finding 4: a backup that vanished between
  // the listing and the read), a miss is unknown — null, never false.
  const judge = (matched) => (!refKnown ? null : matched ? true : referenceComplete === false ? null : false);
  // "Not a template copy" — the judgement a rename rests on — needs more: this
  // vault's inventory complete too (independent review of PR 113, second
  // pass). A candidate not seen could be the copy, or the vault's own file.
  const comparisonComplete = !incomplete && referenceComplete !== false;
  const judgeCopy = (matched) => (matched ? judge(true) : comparisonComplete ? judge(false) : null);
  const refSet = new Set(refKnown ? [...referenceFingerprints] : []);
  const refBackupSet = new Set(refKnown ? [...(referenceBackups ?? [])] : []);
  const catalogueIds = new Set((catalogue ?? []).map((c) => c.id));

  // Kept aside rather than echoed: the result lists files, not their text.
  const contentOf = new Map();
  // A candidate is one of the three locations, reported as the CONSTANT — a
  // path of any other shape is not a conventions file (release review: the
  // result lists paths, so none of them may be a string a listing chose).
  const known = (Array.isArray(candidates) ? candidates : [])
    .map((c) => ({ ...c, path: CLAUDE_MD_CANDIDATES.find((p) => p === c?.path) }))
    .filter((c) => c.path !== undefined);
  const files = known.map((c) => {
    contentOf.set(c.path, typeof c.content === 'string' ? c.content : '');
    const sha256 = c.sha256 || sha256Text(c.content);
    const conventions = detectConventions(c.content ?? '', catalogue ?? [])
      .filter((d) => d.installed)
      .map((d) => d.id);
    return {
      path: c.path,
      sha256,
      conventions,
      // true / false when the reference is known; null when it is not
      // A copy is a fact; "not a copy" is one only against a reference read
      // in full (independent review of PR 113, second pass — `judge`).
      templateCopy: judgeCopy(refSet.has(sha256)),
    };
  });

  const resolved = resolveClaudeMd(files.map((f) => f.path));
  const findings = [];

  if (!refKnown) {
    findings.push({
      kind: 'reference-unknown',
      severity: 'info',
      message: 'The reference vault could not be read, so whether a file or a backup is a copy of the template is UNKNOWN here — not "no".',
      repair: null,
    });
  }

  // The file whose conventions count: the resolved one, or — when ambiguous —
  // the one a repair would keep (the single non-template file), if there is one.
  let effective = files.find((f) => f.path === resolved.path) ?? null;

  if (resolved.ambiguous) {
    const templateCopies = files.filter((f) => f.templateCopy === true);
    const own = files.filter((f) => f.templateCopy === false);
    // Exactly one of each. With two files of the vault's own beside the copy,
    // renaming the copy still leaves two — the repair would not repair, and
    // its summary ("becomes the only conventions file") would be false.
    // And only on COMPLETE evidence (independent review of PR 113, second
    // pass): every location of this vault read (`incomplete`), and the
    // reference compared in full (`referenceComplete`). Otherwise a file not
    // seen, or a template version not read, could make the rename wrong.
    // (`own` is already empty then — `judgeCopy` — and the gate is said again
    // here so the rename never rests on that alone.)
    const renameable = comparisonComplete && templateCopies.length === 1 && own.length === 1;
    if (renameable) effective = own[0];
    const suffix = `.from-template-${isoDay(now)}`;
    findings.push({
      kind: 'ambiguous-conventions-file',
      severity: 'error',
      message:
        `${files.length} conventions files (${files.map((f) => `${f.path}: ${f.conventions.length} conventions${f.templateCopy ? ', copy of the template' : ''}`).join(' · ')}). ` +
        // TWO DIFFERENT FACTS, kept apart. A session is not left without
        // rules: `get_vault_rules` serves the union. What stops is editing —
        // and this message used to say that neither file was read, which the
        // tool recommending this audit contradicted in the same answer.
        'With more than one, the union of the conventions they enable is what get_vault_rules serves to a session. What stops is maintenance: the installer refuses to choose a file to edit, so nothing can be installed, removed or migrated until one file remains.',
      repair: renameable
        ? {
          summary: `Rename the template copy ${templateCopies[0].path} out of the way; ${own.map((f) => f.path).join(', ')} becomes the only conventions file. Reversible: renaming it back restores the current state.`,
          steps: [{
            tool: 'move_file',
            args: {
              vault,
              from: templateCopies[0].path,
              to: templateCopies[0].path + suffix,
              ifMatch: templateCopies[0].sha256,
            },
          }],
        }
        : {
          summary: !refKnown
            ? 'The reference vault is unreadable, so a template copy cannot be told apart: ask the user which file to keep.'
            : !comparisonComplete
              ? `The comparison is incomplete (${incomplete ? 'a location of this vault could not be read' : 'a backup of the reference vault could not be read'}), so no rename is proposed: ask the user which file holds this vault's rules.`
              : 'No single rename resolves this (not exactly one template copy beside exactly one file of the vault\'s own): ask the user which file holds this vault\'s rules, then rename the others.',
          steps: [],
        },
    });
  } else if (files.length === 0 && !incomplete) {
    // (With a location the caller could not see, "no file" is not known.)
    findings.push({
      kind: 'no-conventions-file',
      severity: 'warning',
      // This audit looks at the legacy locations; it cannot conclude that the
      // vault is under no rule (`get_vault_rules` also reads
      // wiki-meta/conventions.md, and is what a session is served from).
      message: 'No conventions file at any legacy location, so the installer has no file to edit yet. Which rules this vault is under is what get_vault_rules says — this audit does not conclude that there are none.',
      repair: {
        summary: `Run the conventions picker; the first install creates ${resolved.createAt}.`,
        steps: [{ command: `/obsidian-router:conventions pick on ${vault}` }],
      },
    });
  }

  // Every backup is judged; only those named the router's way are LISTED (by
  // path, in `backups`). The others are counted (`otherBackups`), and no
  // backup's name is ever written into a finding's prose — the paths are in
  // `backups` for a reader that needs them.
  const allBackups = (Array.isArray(backups) ? backups : []).map((b) => ({
    path: b.path,
    sha256: b.sha256,
    inherited: judge(refBackupSet.has(backupKey(b.path, b.sha256))),
  }));
  // Reported under the REBUILT path only, never `b.path` — and with an
  // untrusted id masked (`reportedBackup`). The comparison above used the
  // path the backup was READ from; that path stops here.
  const inherited = allBackups.flatMap((b) => {
    const reported = reportedBackup(b.path, catalogueIds);
    if (reported === null) return [];
    return [{ path: reported.path, sha256: b.sha256, inherited: b.inherited, ...(reported.idMasked && { idMasked: true }) }];
  });
  // Plus the backups the caller COUNTED without reading them (a name of
  // another shape, a rejected listing entry, one past the read bound).
  const unread = Number.isInteger(unreadBackups) && unreadBackups > 0 ? unreadBackups : 0;
  const otherBackups = allBackups.length - inherited.length + unread;
  // A backup named the router's way, LISTED but not read (refused, gone
  // between the listing and the read, past MAX_BACKUP_READS): counted apart,
  // never as "other" — it is one of ours, whose bytes are unknown.
  const unreadable = Number.isInteger(unreadableBackups) && unreadableBackups > 0 ? unreadableBackups : 0;
  const inheritedCount = allBackups.filter((b) => b.inherited === true).length;
  if (inheritedCount > 0) {
    findings.push({
      kind: 'inherited-backups',
      severity: 'info',
      count: inheritedCount,
      message:
        `${inheritedCount}/${allBackups.length} backups have the same name and the same bytes as one of the reference vault's own (those named the router's way are marked \`inherited: true\` in \`backups\`; ${otherBackups} other backup(s) — of another name shape — are counted in \`otherBackups\`, never named${unreadable > 0 ? `; ${unreadable} of the router's own could not be read, counted in \`unreadableBackups\`` : ''}). ` +
        'They were most likely copied in by a template sync; the match alone cannot tell whether a convention present in them and absent from the current file was ever lost HERE — do not conclude it from them.',
      repair: null,
    });
  }

  let missingRecommended = [];
  if (files.length === 0 && !incomplete) {
    missingRecommended = recommended.filter((id) => catalogueIds.has(id));
  } else if (effective) {
    const have = new Set(effective.conventions);
    missingRecommended = recommended.filter((id) => catalogueIds.has(id) && !have.has(id));
    if (missingRecommended.length > 0) {
      findings.push({
        kind: 'missing-recommended',
        severity: 'warning',
        message:
          `${effective.path} carries ${recommended.length - missingRecommended.length}/${recommended.length} recommended conventions; absent: ${missingRecommended.join(', ')}. ` +
          (effective.templateCopy
            ? 'Its bytes are a version of the template\'s own file (the template ships four conventions since 2026-09-11). Whether this vault ever carried the absent ones cannot be told from here: offer them, do not conclude a loss.'
            : 'Absent is a fact, not a verdict: the owner may have declined them.'),
        repair: {
          summary: 'Offer them through the conventions picker (preview, backup, then install from the CURRENT snippet — never restored from a backup). languages needs a value: ask the owner for this vault.',
          // No `install languages` step (a) for a vault still carrying
          // `bilingual` — the migration finding proposes it together with the
          // removal, and proposing it here too offered it twice (round 1) —
          // nor (b) beside an ambiguity: which file is in force comes first,
          // and installing into one of two files leaves bilingual behind with
          // no migration proposed (round 2, which caught the round-1 repair
          // keeping the step precisely WHEN ambiguous).
          steps: missingRecommended
            .filter((id) => !(id === LANGUAGES_CONVENTION_ID && (resolved.ambiguous || effective.conventions.includes(RETIRED_BILINGUAL_ID))))
            .map((id) => ({ command: `/obsidian-router:conventions install ${id} on ${vault}` })),
        },
      });
    }
  }

  // The languages the vault declares, read from the file in force — and the
  // retired convention it may still carry. Only when ONE file is in force:
  // with two, `effective` may be the file a repair WOULD keep, and a value read
  // from it was turned into a "write in <lang>" instruction beside "the router
  // cannot tell which file is in force" (review finding). "Which file" comes
  // first; the ambiguity finding already says so.
  let languages = null;
  if (effective && !resolved.ambiguous) {
    const declared = readVaultLanguages(contentOf.get(effective.path) ?? '');
    languages = declared.languages;
    if (declared.installed && declared.problem) {
      findings.push({
        kind: 'languages-value-unreadable',
        severity: 'warning',
        // A closed code and line numbers — never the value line's text, nor
        // `declared.detail` (third review: a second value line holding a
        // sentence came back inside this message).
        problem: LANGUAGES_PROBLEMS.has(declared.problem) ? declared.problem : 'invalid-value',
        lines: (declared.lines ?? []).filter((n) => Number.isInteger(n)),
        message: `${effective.path} carries the languages convention, but its value cannot be read (${LANGUAGES_PROBLEMS.has(declared.problem) ? declared.problem : 'invalid-value'}${(declared.lines ?? []).some(Number.isInteger) ? `, line ${(declared.lines ?? []).filter(Number.isInteger).join(', ')}` : ''}). Until it is, nothing checks which language this vault's pages are written in.`,
        repair: {
          summary: 'Show the owner the section, ask which languages the vault uses (ISO 639-1 codes, primary first), and correct the single `**Languages of this vault: …**` line — with a backup, through the conventions skill.',
          steps: [],
        },
      });
    }
    if (effective.conventions.includes(RETIRED_BILINGUAL_ID)) {
      const hasLanguages = declared.installed;
      findings.push({
        kind: 'bilingual-to-migrate',
        severity: 'warning',
        message:
          `${effective.path} still carries the retired bilingual convention, replaced by languages on 2026-09-26. ` +
          (hasLanguages
            ? `It already carries languages (${declared.languages ? declared.languages.join(', ') : 'value unreadable'}): only the removal of bilingual remains.`
            : `bilingual meant ${BILINGUAL_EQUIVALENT.join(', ')}; the owner decides the value — it is not always that one.`),
        repair: {
          summary: hasLanguages
            ? 'Remove bilingual through the conventions skill (verbatim preview, sidecar backup, verifyRemoval) after the owner says yes.'
            : 'Ask the owner for the languages of this vault, install languages with that value, then remove bilingual — one vault at a time, with preview and backup, after the owner says yes.',
          steps: [
            ...(hasLanguages ? [] : [{ command: `/obsidian-router:conventions install ${LANGUAGES_CONVENTION_ID} on ${vault}` }]),
            { command: `/obsidian-router:conventions remove ${RETIRED_BILINGUAL_ID} on ${vault}` },
          ],
        },
      });
    }
  }

  const verdict = findings.some((f) => f.severity === 'error')
    ? 'broken'
    : findings.some((f) => f.severity === 'warning') ? 'attention' : 'ok';

  return {
    vault,
    verdict,
    conventionsFile: resolved.path,
    ambiguous: resolved.ambiguous,
    candidates: files,
    backups: inherited,
    otherBackups,
    unreadableBackups: unreadable,
    missingRecommended,
    languages,
    findings,
  };
}
