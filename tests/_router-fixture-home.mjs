// Import before router modules: some cache paths computed by os.homedir() at
// module evaluation. node --test isolates each test file in its own process.
import { after } from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function fixtureHomeVars(directory, primaryHome = directory) {
  // A Windows drive (or UNC share) plus its path must reproduce directory.
  const drive = process.platform === 'win32' ? path.parse(directory).root.slice(0, -1) : '';
  return { HOME: primaryHome, USERPROFILE: primaryHome,
    HOMEDRIVE: drive, HOMEPATH: directory.slice(drive.length) };
}

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'router-suite-home-'));
const vars = fixtureHomeVars(directory);
const previous = Object.fromEntries(Object.keys(vars).map(key => [key, process.env[key]]));
Object.assign(process.env, vars);
after(() => {
  for (const [key, value] of Object.entries(previous)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  fs.rmSync(directory, { recursive: true, force: true });
});
