/**
 * Is a folder reached through the network, as its spelling, or what Windows
 * says its drive letter is now, tells it? Answered WITHOUT touching the folder:
 * asking anything of a drive whose server is away makes Windows wait for it,
 * 21 seconds measured on 2026-12-30, and a hook that waits holds the person's
 * message.
 *
 * Only a "yes" is certain. Elsewhere than on Windows, and where its words are
 * not recognised, the answer is "not known to be": the caller then does what it
 * does for any folder.
 */

import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { stripExtendedPathPrefix } from './vault-path-identity.mjs';

/** What Windows says the drive of this letter is now, in its own language. It does not contact the drive. */
function driveType(letter) {
  try {
    // Latin-1 for a console code page: only the unaccented letters are compared.
    return execFileSync(path.win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'fsutil.exe'),
      ['fsinfo', 'drivetype', `${letter}:`], { encoding: 'latin1', timeout: 2000, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    return ''; // not allowed, or no answer: nothing is known of this letter
  }
}

// A letter may be given to another disk while a server runs: an answer serves
// the comparison under way, which never awaits, and is forgotten after it.
const known = new Map();
function told(letter, typeOf) {
  if (known.size === 0) queueMicrotask(() => known.clear());
  if (!known.has(letter)) known.set(letter, typeOf(letter));
  return known.get(letter);
}

// « Remote/Network Drive », « Lecteur réseau ou distant », „Netzlaufwerk“, « Unidad remota o de red »…
const isRemoteType = (said) => /remot|network|netz|distant/i.test(said);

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
  return isRemoteType(told(letter[1].toUpperCase(), typeOf));
}
