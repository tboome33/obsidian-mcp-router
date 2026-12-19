#!/usr/bin/env node
/**
 * build-conventions-text-history.mjs — the library texts the router SHIPPED,
 * as digests: `contracts/conventions-text-history.json`.
 *
 * WHY. Automatic adoption of a vault's conventions needs every recognised
 * section to be a released library text — identical to it under the
 * versioned comparator (`COMPARABLE_FORM_REVISION`: line endings and trailing
 * whitespace folded), not "identical once rendered"
 * (`src/helpers/conventions-adoption.mjs`).
 * A vault written by an OLDER router holds an older library text: not edited
 * by hand, only old. The owner decided (Roland, 2026-12-19) that the router
 * keeps its older texts, so that such a vault is recognised — while a text
 * edited by hand still waits for him. This script lists them.
 *
 * WHAT IS LISTED. Per ORIGINAL convention id (the file name: `bilingual`,
 * never its successor `languages`), the sha256 of the COMPARABLE form of every
 * snippet text present
 *
 *   - at a PINNED RELEASE TAG — read from git BLOBS, never from a checkout
 *     (line endings, filters), each release tree enumerated on its own; and
 *   - in the current library (`skills/conventions/snippets/`, `retired/`),
 *     which carries the release this checkout will become: its tag does not
 *     exist yet when the file is committed.
 *
 * The comparable form is `comparableSectionDigest` of the discovery module —
 * the one the classifier compares with, not a copy — and its revision
 * (`COMPARABLE_FORM_REVISION`) is written in the file. Every text is first
 * run through the PRODUCTION scanner (`classifyConventionsDocument`, current
 * catalogue): it must be recognised as its own id, alone, on a certain
 * heading, the section covering the whole text. A text the scanner would not
 * recognise is left out and listed under `excluded`, with its reason: a
 * digest cannot rescue a section discovery never finds. A text with a line
 * ending in whitespace (a Markdown hard break the comparable form would fold)
 * stops the build.
 *
 * WHAT IS REVIEWED, AND KEPT. The file is generated, but three things in it
 * are decisions, and regeneration keeps them as they are:
 *
 *   releases    the tags read, each PINNED to its commit. A pinned tag that
 *               moved, or is missing (a shallow clone, a deleted tag), stops
 *               the build. A new tag is read only when ENROLLED (`--enrol`),
 *               so that regenerating after a release gives identical bytes.
 *   transition  per (id, digest): may a vault holding that text be migrated
 *               to the current text WITHOUT the owner? `current` (it is the
 *               current text), `equivalent` (reviewed: the current text adds,
 *               removes and redirects nothing), `owner-endorsed` (the owner
 *               authorised this migration; `note` says when and why), or
 *               `owner-confirmation` — the DEFAULT for anything not reviewed.
 *   target      what a reviewed (`equivalent`, `owner-endorsed`) transition
 *               was reviewed AGAINST: `{id, comparableSha256}` of the current
 *               text of the effective id (the successor of a retired one) and,
 *               for `bilingual`, the typed value `languages` it migrates to
 *               (`BILINGUAL_EQUIVALENT`). A review is of a pair, never of a
 *               source alone (Dot, review of faa357b): when regeneration finds
 *               another target — today's text of that id changed, or the row
 *               was never bound — the row is DEMOTED to `owner-confirmation`,
 *               its note dropped, and the build says so (`demoted`): it needs
 *               a new review, then its target written by hand.
 *   revoked     digests withdrawn (a text whose removal was a fix): still
 *               recognised, never migrated.
 *
 * HOW A RELEASE IS ENROLLED. After `npm run release` has pushed the tag, in a
 * FULL clone (`git fetch origin --tags`, never shallow) whose
 * `refs/remotes/origin/main` is fetched: run with `--enrol`, review the diff
 * of the JSON, write the printed `TEXT_HISTORY_SHA256`, commit both. A tag is
 * enrolled only when BOTH hold:
 *   - the remote (`git ls-remote --tags origin`, asked at every `--enrol`)
 *     advertises that tag name, peeled to the SAME commit as the local tag;
 *   - that commit is reachable from `refs/remotes/origin/main` as fetched —
 *     the released branch.
 * Anything else — a tag that exists only in a local clone (left by two
 * sessions bumping in parallel, an experiment, even on a commit merged since:
 * Codex), a tag the remote points elsewhere, a tag off the branch — is
 * REFUSED and listed (`refusedTags`), never read: a pin must resolve in every
 * full clone of the repository (Dot, review of faa357b: two pins existed only
 * locally). Without that ref, or with the remote unreachable, `--enrol` stops:
 * unavailable is not "nothing to enrol". Regeneration and `--check` never ask
 * the remote: they verify the pins against local objects only.
 *
 * The evaluator reads the JSON, never git: the shipped bundle needs no git.
 *
 * Usage:
 *   node scripts/build-conventions-text-history.mjs            regenerate (pinned tags only)
 *   node scripts/build-conventions-text-history.mjs --check    exit 1 if the file is not what regeneration gives
 *   node scripts/build-conventions-text-history.mjs --enrol    also pin and read every release tag not pinned yet (on origin/main only)
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { loadConventionCatalogue, RETIRED_DIR, SNIPPETS_DIR } from '../src/helpers/convention-catalogue.mjs';
import {
  COMPARABLE_FORM_REVISION, RETIRED_ID_MAP, classifyConventionsDocument, comparableSectionDigest,
} from '../src/helpers/conventions-discovery.mjs';
import { BILINGUAL_EQUIVALENT, RETIRED_BILINGUAL_ID } from '../src/helpers/convention-languages.mjs';
import { subprocessOptions } from '../src/helpers/subprocess-env.mjs';
import { TEXT_HISTORY_SHA256, textHistoryDigest } from '../src/helpers/conventions-adoption.mjs';

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const HISTORY_PATH = 'contracts/conventions-text-history.json';
export const HISTORY_FORMAT = 1;
/** The library directories, as the repository has always held them (measured over every release tag). */
export const LIBRARY_DIRS = Object.freeze(['skills/conventions/snippets', 'skills/conventions/retired']);
export const TRANSITIONS = Object.freeze(['current', 'equivalent', 'owner-endorsed', 'owner-confirmation']);
/** The transitions that are a REVIEW of a (source, target) pair, and carry their target. */
export const REVIEWED_TRANSITIONS = Object.freeze(['equivalent', 'owner-endorsed']);
/** The released branch, as fetched: a tag is enrolled only when its commit is on it. */
export const RELEASE_BRANCH_REF = 'refs/remotes/origin/main';
/** The remote whose advertised tags are the releases. */
export const RELEASE_REMOTE = 'origin';

/**
 * The release tags `git ls-remote --tags` advertises, each with its PEELED
 * commit: the `^{}` line of an annotated tag wins over the tag object's own.
 */
export function remoteTags(listing) {
  const direct = new Map();
  const peeled = new Map();
  for (const line of listing.split('\n')) {
    const m = /^([0-9a-f]{40})\trefs\/tags\/(v\d+\.\d+\.\d+)(\^\{\})?$/.exec(line.replace(/\r$/, ''));
    if (m) (m[3] ? peeled : direct).set(m[2], m[1]);
  }
  return new Map([...direct.keys()].map((tag) => [tag, peeled.get(tag) ?? direct.get(tag)]));
}
const RELEASE_TAG = /^v(\d+)\.(\d+)\.(\d+)$/;

/** A failure of the build: never a partial file. */
export class HistoryBuildError extends Error {}

const fail = (message) => { throw new HistoryBuildError(message); };

/** Release tags in version order. */
export function compareReleases(a, b) {
  const x = RELEASE_TAG.exec(a);
  const y = RELEASE_TAG.exec(b);
  for (let i = 1; i <= 3; i += 1) if (Number(x[i]) !== Number(y[i])) return Number(x[i]) - Number(y[i]);
  return 0;
}

function gitRunner(repo) {
  // Read-only calls, in the repository's allowlisted git environment. What
  // they return is blob bytes and object names: no trace or lock setting a
  // config file may carry changes those, only what git writes beside them.
  // `answers` lists the exit statuses that are an ANSWER, not a failure
  // (`merge-base --is-ancestor` says no with 1): the call then returns the
  // status, a number.
  return (args, { answers = [] } = {}) => {
    try {
      return execFileSync('git', args, subprocessOptions('git', { cwd: repo, encoding: 'buffer', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'pipe'] }));
    } catch (err) {
      if (answers.includes(err.status)) return err.status;
      const why = err.code === 'ENOENT' ? 'git is not installed' : String(err.stderr ?? err.message).trim().split('\n')[0];
      return fail(`git ${args.join(' ')} failed: ${why}`);
    }
  };
}

/**
 * The target a reviewed transition of `id` must name today: the current text
 * of its effective id, and for `bilingual` the typed value it migrates to.
 * `null` when the effective id has no current offered text.
 */
function expectedTarget(id, currentDigests) {
  const effective = Object.hasOwn(RETIRED_ID_MAP, id) ? RETIRED_ID_MAP[id] : id;
  const digest = currentDigests.get(effective);
  if (typeof digest !== 'string') return null;
  return id === RETIRED_BILINGUAL_ID
    ? { id: effective, comparableSha256: digest, languages: [...BILINGUAL_EQUIVALENT] }
    : { id: effective, comparableSha256: digest };
}

/** Is the reviewed target `held` exactly `expected` — the same keys, the same values? */
function sameTarget(held, expected) {
  if (!held || typeof held !== 'object' || Array.isArray(held) || expected === null) return false;
  const keys = Object.keys(held).sort();
  if (keys.join(',') !== Object.keys(expected).sort().join(',')) return false;
  return held.id === expected.id && held.comparableSha256 === expected.comparableSha256
    && (expected.languages === undefined || (Array.isArray(held.languages) && held.languages.length === expected.languages.length
      && held.languages.every((v, i) => v === expected.languages[i])));
}

const decoder = new TextDecoder('utf-8', { fatal: true });

/**
 * Is `text` the library text of convention `id`, as the PRODUCTION scanner
 * reads it — recognised as `id`, alone, on a certain heading, the section the
 * whole text? The comparable digest when it is; `{reason}` when it is not.
 */
export function verifyLibraryText(id, text, catalogue, snippets) {
  if (text.split(/\r?\n|\r/).some((line) => /[ \t]+$/.test(line))) {
    fail(`${id}: a line ends in whitespace — a Markdown hard break the comparable form (${COMPARABLE_FORM_REVISION}) would fold. Stop: the form must change first.`);
  }
  const c = classifyConventionsDocument(text, catalogue, { snippets });
  if (c.profile.inProfile !== true) return { reason: `out-of-profile:${c.profile.feature}` };
  if (c.occurrences.length !== 1) return { reason: `occurrences:${c.occurrences.length}` };
  const o = c.occurrences[0];
  if (o.id !== id) return { reason: 'recognised-as-another-id' };
  if (o.uncertain) return { reason: 'uncertain-heading' };
  const blank = (s) => /^[ \t\r\n]*$/.test(s);
  if (!blank(text.slice(0, o.start)) || !blank(text.slice(o.end))) return { reason: 'section-not-whole-text' };
  if (c.unknownSections.length > 0 || c.typedConfig.members.sections.length > 0) return { reason: 'additional-sections' };
  return { digest: comparableSectionDigest(id, text.slice(o.start, o.end)) };
}

/** The current library, read from the shipped directories: `{id, dir, text}`. */
function currentLibrary() {
  const out = [];
  for (const [dir, rel] of [[SNIPPETS_DIR, LIBRARY_DIRS[0]], [RETIRED_DIR, LIBRARY_DIRS[1]]]) {
    let files = [];
    try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.md')).sort(); } catch (err) {
      if (!(rel === LIBRARY_DIRS[1] && err.code === 'ENOENT')) fail(`cannot read ${rel}: ${err.message}`);
    }
    for (const f of files) out.push({ id: f.slice(0, -3), path: `${rel}/${f}`, text: decoder.decode(fs.readFileSync(path.join(dir, f))) });
  }
  return out;
}

/** The existing file, or null when there is none. A file that does not parse stops the build. */
export function readExisting(repo) {
  const file = path.join(repo, HISTORY_PATH);
  if (!fs.existsSync(file)) return null;
  let parsed;
  try { parsed = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (err) { return fail(`${HISTORY_PATH} does not parse: ${err.message}`); }
  if (!parsed || parsed.format !== HISTORY_FORMAT || !Array.isArray(parsed.releases) || !parsed.conventions || !Array.isArray(parsed.revoked)) {
    fail(`${HISTORY_PATH} is not a format-${HISTORY_FORMAT} history`);
  }
  return parsed;
}

/**
 * Build the history. Pure but for git and the library on disk.
 *
 * @param {{repo?: string, existing?: object|null, enrol?: boolean}} [options]
 * @returns {{text: string, history: object, report: object}}
 */
export function buildConventionsTextHistory({ repo = REPO_ROOT, existing = readExisting(repo), enrol = false, releaseRef = RELEASE_BRANCH_REF, remote = RELEASE_REMOTE } = {}) {
  const git = gitRunner(repo);
  if (git(['rev-parse', '--is-shallow-repository']).toString('utf8').trim() !== 'false') {
    fail('the repository is a shallow clone: its release history is incomplete. Fetch the full history and the tags first.');
  }
  const tagsInRepo = git(['tag', '--list', 'v*']).toString('utf8').split('\n').map((t) => t.replace(/\r$/, '')).filter((t) => RELEASE_TAG.test(t));
  const resolve = (tag) => git(['rev-parse', '--verify', '--quiet', `refs/tags/${tag}^{commit}`]).toString('utf8').trim();

  // --- the releases: every pinned tag must still be where it was ------------
  const pinned = new Map();
  for (const r of existing?.releases ?? []) {
    if (!r || typeof r.tag !== 'string' || !RELEASE_TAG.test(r.tag) || typeof r.commit !== 'string') fail(`${HISTORY_PATH}: a malformed release entry`);
    if (!tagsInRepo.includes(r.tag)) fail(`pinned release ${r.tag} is missing from this repository (deleted, or the tags were not fetched)`);
    const now = resolve(r.tag);
    if (now !== r.commit) fail(`pinned release ${r.tag} MOVED: pinned at ${r.commit}, now ${now}. A moved tag is never enrolled silently.`);
    pinned.set(r.tag, r.commit);
  }
  const unpinned = tagsInRepo.filter((t) => !pinned.has(t)).sort(compareReleases);
  // ENROLMENT: a tag is a release only when its commit is on the released
  // branch as fetched (see "How a release is enrolled"). Refused tags are
  // listed, never read.
  const refusedTags = [];
  if (enrol) {
    // Asked whenever enrolment is requested, candidates or not (Codex): an
    // enrolment that could not have told a release from a local tag never
    // reports success.
    const tip = git(['rev-parse', '--verify', '--quiet', `${releaseRef}^{commit}`], { answers: [1] });
    if (typeof tip === 'number') fail(`--enrol needs ${releaseRef} (origin/main) fetched: a tag is enrolled only when its commit is on the released branch. Fetch origin first.`);
    const branch = tip.toString('utf8').trim();
    // THE REMOTE, asked (Codex, review of the Dot fixes): "an ancestor of
    // origin/main" is not "a release" — a local tag on a merged commit is one.
    // A release is a tag the remote ADVERTISES, on the same peeled commit as
    // here. Unreachable, the call fails: never read as "nothing advertised".
    const advertised = remoteTags(git(['ls-remote', '--tags', remote]).toString('utf8'));
    for (const t of unpinned) {
      const commit = resolve(t);
      const onRemote = advertised.get(t) === commit;
      if (!onRemote || git(['merge-base', '--is-ancestor', commit, branch], { answers: [1] }) === 1) refusedTags.push(t);
      else pinned.set(t, commit);
    }
  }
  if (tagsInRepo.length === 0) fail('no release tag in this repository: the tags were not fetched. Fetch them first.');
  if (pinned.size === 0) fail('no release is pinned: run with --enrol to pin the release tags');
  const releases = [...pinned.keys()].sort(compareReleases);

  const { catalogue, errors } = loadConventionCatalogue();
  if (errors.length > 0) fail(`the current library does not load: ${errors.join('; ')}`);
  const snippets = Object.fromEntries(currentLibrary().filter((e) => e.path.startsWith(LIBRARY_DIRS[0])).map((e) => [e.id, e.text]));

  // --- every text, by (id, digest) ------------------------------------------
  const texts = new Map(); // `${id}\t${digest}` -> {id, digest, tags: [], current}
  const excluded = new Map(); // `${id}\t${path}\t${reason}` -> {id, path, reason, tags: [], current}
  const blobs = new Map();
  const note = (id, file, verified, tag, current) => {
    if (verified.digest) {
      const key = `${id}\t${verified.digest}`;
      if (!texts.has(key)) texts.set(key, { id, digest: verified.digest, tags: [], current: false });
      const e = texts.get(key);
      if (tag) e.tags.push(tag);
      if (current) e.current = true;
    } else {
      const key = `${id}\t${file}\t${verified.reason}`;
      if (!excluded.has(key)) excluded.set(key, { id, path: file, reason: verified.reason, tags: [], current: false });
      const e = excluded.get(key);
      if (tag) e.tags.push(tag);
      if (current) e.current = true;
    }
  };
  let blobsRead = 0;
  for (const tag of releases) {
    const listing = git(['ls-tree', '-r', '-z', pinned.get(tag), '--', ...LIBRARY_DIRS]).toString('utf8');
    for (const record of listing.split('\0').filter(Boolean)) {
      const tab = record.indexOf('\t');
      const [, type, sha] = record.slice(0, tab).split(' ');
      const file = record.slice(tab + 1);
      if (type !== 'blob' || !file.endsWith('.md')) continue;
      const id = path.posix.basename(file, '.md');
      // Keyed by (id, blob): a verification depends on the id the text is read under (Codex, review of the history).
      const key = `${id}\t${sha}`;
      if (!blobs.has(key)) {
        let text;
        try { text = decoder.decode(git(['cat-file', 'blob', sha])); } catch (err) {
          if (err instanceof HistoryBuildError) throw err;
          fail(`${file} at ${tag} is not UTF-8`);
        }
        blobsRead += 1;
        blobs.set(key, verifyLibraryText(id, text, catalogue, snippets));
      }
      note(id, file, blobs.get(key), tag, false);
    }
  }
  for (const e of currentLibrary()) note(e.id, e.path, verifyLibraryText(e.id, e.text, catalogue, snippets), null, true);

  // --- the reviewed decisions, kept -------------------------------------------
  const reviewed = new Map();
  for (const [id, list] of Object.entries(existing?.conventions ?? {})) {
    for (const e of Array.isArray(list) ? list : []) reviewed.set(`${id}\t${e.comparableSha256}`, e);
  }
  const offered = new Set(catalogue.filter((c) => c.retired !== true).map((c) => c.id));
  // Today's text of each offered id: what a reviewed transition must have been reviewed against.
  const currentDigests = new Map([...texts.values()].filter((e) => e.current && offered.has(e.id)).map((e) => [e.id, e.digest]));
  const conventions = {};
  const demoted = [];
  for (const e of [...texts.values()]) {
    const tags = [...new Set(e.tags)].sort(compareReleases);
    const prior = reviewed.get(`${e.id}\t${e.digest}`);
    let transition = 'owner-confirmation';
    let noteText = null;
    let target = null;
    if (e.current && offered.has(e.id)) {
      transition = 'current';
    } else if (prior && REVIEWED_TRANSITIONS.includes(prior.transition)) {
      const expected = expectedTarget(e.id, currentDigests);
      if (sameTarget(prior.target, expected)) {
        transition = prior.transition;
        noteText = typeof prior.note === 'string' ? prior.note : null;
        target = expected;
      } else {
        demoted.push({ id: e.id, first: tags[0] ?? null, last: tags.at(-1) ?? null, was: prior.transition, why: prior.target ? 'target-changed' : 'target-unbound' });
      }
    } else if (prior && prior.transition === 'owner-confirmation') {
      // What changes towards the current text, as reviewed: kept, never a target.
      noteText = typeof prior.note === 'string' ? prior.note : null;
    }
    if (transition === 'owner-endorsed' && noteText === null) fail(`${e.id} ${e.digest}: an owner-endorsed transition needs its note (who, when, why)`);
    (conventions[e.id] ??= []).push({
      comparableSha256: e.digest,
      first: tags[0] ?? null,
      last: tags.at(-1) ?? null,
      current: e.current,
      transition,
      note: noteText,
      target,
    });
  }
  const order = (a, b) => (a.first === b.first ? 0 : a.first === null ? 1 : b.first === null ? -1 : compareReleases(a.first, b.first))
    || (a.comparableSha256 < b.comparableSha256 ? -1 : a.comparableSha256 > b.comparableSha256 ? 1 : 0);
  const sortedConventions = Object.fromEntries(Object.keys(conventions).sort().map((id) => [id, conventions[id].sort(order)]));

  const revoked = [];
  for (const r of existing?.revoked ?? []) {
    if (!r || typeof r.id !== 'string' || typeof r.comparableSha256 !== 'string' || typeof r.reason !== 'string' || r.reason === '') fail(`${HISTORY_PATH}: a malformed revoked entry`);
    if (!(sortedConventions[r.id] ?? []).some((e) => e.comparableSha256 === r.comparableSha256)) {
      fail(`revoked ${r.id} ${r.comparableSha256} is not a text of the history: a revocation is never dropped silently`);
    }
    revoked.push({ id: r.id, comparableSha256: r.comparableSha256, reason: r.reason });
  }
  revoked.sort((a, b) => (a.id + a.comparableSha256 < b.id + b.comparableSha256 ? -1 : 1));

  const excludedList = [...excluded.values()].map((e) => {
    const tags = [...new Set(e.tags)].sort(compareReleases);
    return { id: e.id, path: e.path, reason: e.reason, first: tags[0] ?? null, last: tags.at(-1) ?? null, current: e.current };
  }).sort((a, b) => (`${a.id}\t${a.path}\t${a.reason}` < `${b.id}\t${b.path}\t${b.reason}` ? -1 : 1));

  const history = {
    $comment: [
      'GENERATED by scripts/build-conventions-text-history.mjs (npm run build:conventions-history) — the library texts the router shipped, as digests of their comparable form, per ORIGINAL convention id.',
      'Kept on regeneration, because they are decisions: the pinned releases, each transition with its note and target, the revoked list. Edit those by hand, review them, then regenerate: the file must come out byte-identical.',
      'transition: current | equivalent (reviewed: the current text adds, removes and redirects nothing) | owner-endorsed (note: who, when, why) | owner-confirmation (the default for anything not reviewed).',
      'target: what an equivalent or owner-endorsed transition was reviewed against (the current text of the effective id; for bilingual, the typed value too). Another target on regeneration demotes the row to owner-confirmation: a new review, then the target written by hand.',
      'No vault text and no library text is in this file: digests, ids, release tags and commits only.',
    ],
    format: HISTORY_FORMAT,
    normalisation: COMPARABLE_FORM_REVISION,
    releases: releases.map((tag) => ({ tag, commit: pinned.get(tag) })),
    successors: Object.fromEntries(Object.keys(RETIRED_ID_MAP).sort().map((id) => [id, RETIRED_ID_MAP[id]])),
    revoked,
    conventions: sortedConventions,
    excluded: excludedList,
  };
  const text = `${JSON.stringify(history, null, 2)}\n`;
  const report = {
    releasesPinned: releases.length,
    releaseTagsInRepository: tagsInRepo.length,
    unpinnedTags: enrol ? refusedTags : unpinned,
    refusedTags,
    demoted,
    blobsRead,
    digestsPerId: Object.fromEntries(Object.entries(sortedConventions).map(([id, list]) => [id, list.length])),
    digests: Object.values(sortedConventions).reduce((n, l) => n + l.length, 0),
    excluded: excludedList.length,
  };
  return { text, history, report };
}

/**
 * Does `TEXT_HISTORY_SHA256` (the evaluator's pin) name `text`? When not, the
 * message says the value to review and write there: a regeneration that
 * changes the history is a TWO-file change, never one.
 */
export function pinVerdict(text) {
  const digest = textHistoryDigest(text);
  if (digest === TEXT_HISTORY_SHA256) return { ok: true, digest };
  return {
    ok: false,
    digest,
    message: `TEXT_HISTORY_SHA256 in src/helpers/conventions-adoption.mjs pins ${TEXT_HISTORY_SHA256}, not this history. `
      + `If the change is reviewed, set it to '${digest}' — until then the evaluator adopts NOTHING (text-history-unverified).`,
  };
}

async function main(argv) {
  const check = argv.includes('--check');
  const enrol = argv.includes('--enrol');
  const target = path.join(REPO_ROOT, HISTORY_PATH);
  const { text, report } = buildConventionsTextHistory({ enrol });
  console.log(`releases pinned ${report.releasesPinned}/${report.releaseTagsInRepository} release tags; ${report.blobsRead} blobs read; ${report.digests} digests over ${Object.keys(report.digestsPerId).length} ids; ${report.excluded} text(s) left out`);
  for (const [id, n] of Object.entries(report.digestsPerId)) console.log(`  ${id}: ${n}`);
  if (report.refusedTags.length > 0) console.error(`REFUSED, not enrolled: ${report.refusedTags.join(', ')} — not on origin/main, so not a release any full clone holds`);
  else if (report.unpinnedTags.length > 0) console.log(`not enrolled (run with --enrol to read them): ${report.unpinnedTags.join(', ')}`);
  for (const d of report.demoted) {
    console.error(`DEMOTED to owner-confirmation: ${d.id} ${d.first}..${d.last} (was ${d.was}; ${d.why === 'target-changed' ? 'its target text changed' : 'it was never bound to a target'}) — it needs a NEW REVIEW against today's text, then its target written by hand`);
  }
  // Compared with line endings folded, as the evaluator pins it: a CRLF checkout is not stale.
  const current = fs.existsSync(target) ? fs.readFileSync(target, 'utf8').replace(/\r\n/g, '\n') : null;
  const verdict = pinVerdict(text);
  if (check) {
    let stale = 0;
    if (current === text) console.log(`${HISTORY_PATH} is up to date`);
    else { console.error(`${HISTORY_PATH} is NOT what regeneration gives: run npm run build:conventions-history`); stale = 1; }
    if (verdict.ok) console.log(`TEXT_HISTORY_SHA256 pins it (${verdict.digest})`);
    else { console.error(verdict.message); stale = 1; }
    return stale;
  }
  fs.writeFileSync(target, text);
  console.log(`${current === text ? 'unchanged' : 'written'}: ${HISTORY_PATH}`);
  if (!verdict.ok) { console.error(verdict.message); return 1; }
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (err) => {
    console.error(err instanceof HistoryBuildError ? `build-conventions-text-history: ${err.message}` : err);
    process.exitCode = 2;
  });
}
