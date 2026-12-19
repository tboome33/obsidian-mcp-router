import fs from 'node:fs';
import os from 'node:os';
import { markerPath } from './local-open-marker.js';
import { writeFileAtomicSync } from './write-file-atomic.mjs';

// Host-user preference, never accepted from the workspace .env or a tool argument.
export function localOpenFile(home) {
  if (home === undefined) {
    // On Windows, libuv can throw when it cannot resolve the user's profile.
    try { home = os.homedir(); } catch { home = null; }
  }
  const marker = markerPath(process.platform === 'win32' ? 'windows' : 'posix', home);
  if (!marker) throw new Error('Unsupported home directory for the local-open preference');
  return marker;
}
export function localOpenAllowed(home) {
  try { return fs.readFileSync(localOpenFile(home), 'utf8') === 'yes\n'; }
  catch { return false; }
}
export function setLocalOpenAllowed(on, home) {
  writeFileAtomicSync(localOpenFile(home), on ? 'yes\n' : 'no\n');
}
