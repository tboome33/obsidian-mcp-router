/**
 * Is a folder on another computer, as its spelling, or what Windows says its
 * drive letter is at this moment, tells it? Answered WITHOUT touching the folder: asking anything
 * of a drive whose server is away makes Windows wait for it, 21 seconds
 * measured on 2026-12-30, and a hook that waits holds the person's message.
 *
 * Only a "yes" is certain. Elsewhere than on Windows, and where its words are
 * not recognised, the answer is "not known to be": the caller then does what it
 * does for any folder.
 */

import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { stripExtendedPathPrefix } from './vault-path-identity.mjs';

// A letter may be given to another disk while a server runs: an answer is kept for a few seconds only.
const KEPT_MS = 5000;
const known = new Map();

/** What Windows says the drive of this letter is now, in its own language. It does not contact the drive. */
function driveType(letter) {
  const kept = known.get(letter);
  if (kept && Date.now() - kept.at < KEPT_MS) return kept.said;
  let said = '';
  try {
    // Latin-1 for a console code page: only the unaccented letters are compared.
    said = execFileSync(path.win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'fsutil.exe'),
      ['fsinfo', 'drivetype', `${letter}:`], { encoding: 'latin1', timeout: 2000, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    // not allowed, or no answer: nothing is known of this letter
  }
  known.set(letter, { said, at: Date.now() });
  return said;
}

// « Remote/Network Drive », « Lecteur réseau ou distant », „Remote-/Netzwerklaufwerk“, « Unidad remota o de red »…
const isRemoteType = (said) => /remot|network|netzwerk|distant/i.test(said);

/**
 * @param {string} p
 * @param {{ platform?: string, typeOf?: (letter: string) => string }} [seams] - for tests
 * @returns {boolean}
 */
export function isNetworkFolder(p, { platform = process.platform, typeOf = driveType } = {}) {
  if (platform !== 'win32' || typeof p !== 'string') return false;
  const written = stripExtendedPathPrefix(p.replaceAll('/', '\\'));
  if (/^\\\\[^\\.?]/.test(written)) return true;
  const letter = /^([A-Za-z]):/.exec(written);
  // Windows' own drive is never a mapped one: nothing to look up.
  if (letter === null || `${letter[1]}:`.toUpperCase() === (process.env.SystemDrive || 'C:').toUpperCase()) return false;
  return isRemoteType(typeOf(letter[1].toUpperCase()));
}
