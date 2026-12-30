/**
 * Is a folder on another computer, as its spelling or Windows' own list of
 * mapped drives says it? Answered WITHOUT touching the folder: asking anything
 * of a drive whose server is away makes Windows wait for it, 21 seconds
 * measured on 2026-12-30, and a hook that waits holds the person's message.
 *
 * Only Windows is answered for. Elsewhere, and for a drive mapped for one
 * session alone (Windows does not list it), the answer is "not known to be":
 * the caller then does what it does for any folder.
 */

import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { stripExtendedPathPrefix } from './vault-path-identity.mjs';

let mapped = null;

/** The letters Windows maps again at each logon, upper case. Read once per process. */
function mappedLetters() {
  if (mapped === null) {
    mapped = new Set();
    try {
      const said = execFileSync(path.win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'reg.exe'),
        ['query', 'HKCU\\Network'], { encoding: 'utf8', timeout: 2000, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
      for (const [, letter] of said.matchAll(/^HKEY_CURRENT_USER\\Network\\([A-Za-z])\s*$/gm)) mapped.add(letter.toUpperCase());
    } catch {
      // no such key, or no answer: no letter is known to be a mapped one
    }
  }
  return mapped;
}

/**
 * @param {string} p
 * @param {{ platform?: string, letters?: () => Set<string> }} [seams] - for tests
 * @returns {boolean}
 */
export function isNetworkFolder(p, { platform = process.platform, letters = mappedLetters } = {}) {
  if (platform !== 'win32' || typeof p !== 'string') return false;
  const written = stripExtendedPathPrefix(p.replaceAll('/', '\\'));
  if (/^\\\\[^\\.?]/.test(written)) return true;
  const letter = /^([A-Za-z]):/.exec(written);
  // Windows' own drive is never a mapped one: nothing to look up.
  if (letter === null || `${letter[1]}:`.toUpperCase() === (process.env.SystemDrive || 'C:').toUpperCase()) return false;
  return letters().has(letter[1].toUpperCase());
}
