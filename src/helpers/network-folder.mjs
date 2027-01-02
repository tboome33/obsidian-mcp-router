/**
 * Is a folder on this computer or reached through the network, as its spelling,
 * or what Windows says of its drive letter, tells it? Answered WITHOUT touching
 * the folder: asking anything of a drive whose server is away makes Windows
 * wait for it, 21 seconds measured on 2026-12-30, and a hook that waits holds
 * the person's message.
 *
 * Elsewhere than on Windows, and where it does not answer, the place is not
 * known: the caller then does what it does for any folder. The same for an
 * answer whose words are not recognised.
 */

import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { subprocessOptions } from './subprocess-env.mjs';
import { stripExtendedPathPrefix } from './vault-path-identity.mjs';

// An answer costs a process (some 50 ms) and a hook may compare tens of vaults
// one after the other: it serves for one second at most. No longer, as a
// letter may be given to another disk, and never across a wait for a server.
const KEPT_MS = 1000;
const kept = new Map();

/** What Windows says the drive of this letter is, in its own language. It does not contact the drive. */
function driveType(letter) {
  const last = kept.get(letter);
  if (last && Math.abs(Date.now() - last.at) < KEPT_MS) return last.said;
  const said = askDriveType(letter);
  kept.set(letter, { said, at: Date.now() });
  return said;
}

function askDriveType(letter) {
  try {
    // Latin-1 for a console code page: only the unaccented letters are compared.
    return execFileSync(path.win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'fsutil.exe'),
      ['fsinfo', 'drivetype', `${letter}:`], subprocessOptions('fsutil', { encoding: 'latin1', timeout: 2000, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }));
  } catch {
    return ''; // not allowed, or no answer: nothing is known of this letter
  }
}

// « Remote/Network Drive », « Lecteur réseau ou distant », „Netzlaufwerk“, « Unidad remota o de red »…
const isRemoteType = (said) => /remot|network|netz|distant/i.test(said);
// « Fixed Drive », « Lecteur fixe », « Unidad fija », « Unità fissa », „Festplattenlaufwerk“…
const isFixedType = (said) => /\bfi[xjs]|\bfest/i.test(said);

/**
 * @param {unknown} p
 * @param {{ platform?: string, typeOf?: (letter: string) => string }} [seams] - for tests
 * @returns {'here'|'network'|'unknown'}
 */
export function placeOf(p, { platform = process.platform, typeOf = driveType } = {}) {
  if (platform !== 'win32' || typeof p !== 'string') return 'unknown';
  const written = stripExtendedPathPrefix(p.replaceAll('/', '\\'));
  if (/^\\\\[^\\.?]/.test(written)) return 'network';
  const letter = /^([A-Za-z]):/.exec(written)?.[1].toUpperCase();
  if (!letter) return 'unknown';
  // Windows' own drive is never a mapped one: nothing to look up.
  if (`${letter}:` === (process.env.SystemDrive || 'C:').toUpperCase()) return 'here';
  const said = typeOf(letter);
  if (isRemoteType(said)) return 'network';
  return isFixedType(said) ? 'here' : 'unknown';
}
