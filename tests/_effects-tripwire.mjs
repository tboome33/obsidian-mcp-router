/**
 * Preloaded in a child process (`NODE_OPTIONS=--import`): notes every file
 * write, network connection and program launch it attempts, and every file or
 * folder it reads or looks up, one JSON line each, in the file named by TRIPWIRE_LOG. It changes
 * nothing else. The suites that use it also run it where effects DO happen:
 * a detector that never fires proves nothing.
 */
import fs from 'node:fs';
import net from 'node:net';
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';

const log = process.env.TRIPWIRE_LOG;
const append = fs.appendFileSync.bind(fs);
// Writing the log goes through the watched functions too: not noted again.
let noting = false;
function note(kind, what) {
  if (noting) return;
  noting = true;
  try { append(log, `${JSON.stringify({ kind, what: String(what) })}\n`); } finally { noting = false; }
}

// The names of the variables it was given, never their values.
note('env', JSON.stringify(Object.keys(process.env)));

function watch(target, names, kind, when = () => true) {
  for (const name of names) {
    const original = target[name];
    if (typeof original !== 'function') continue;
    target[name] = function watched(...args) {
      if (when(args)) note(kind, `${name} ${typeof args[0] === 'object' ? JSON.stringify(args[0]) : args[0]}`);
      return original.apply(this, args);
    };
  }
}

const WRITES = ['writeFile', 'appendFile', 'mkdir', 'mkdtemp', 'rename', 'rm', 'rmdir', 'unlink', 'copyFile', 'cp', 'symlink', 'link', 'truncate', 'utimes', 'chmod'];
watch(fs, WRITES.flatMap((n) => [n, `${n}Sync`]), 'write');
watch(fs.promises, WRITES, 'write');
const forWriting = ([, flags]) => flags !== undefined && flags !== 'r' && flags !== 0 && flags !== fs.constants.O_RDONLY;
watch(fs, ['open', 'openSync'], 'write', forWriting);
watch(fs.promises, ['open'], 'write', forWriting);
watch(fs, ['createWriteStream'], 'write');
watch(fs, ['readFile', 'readFileSync'], 'read');
watch(fs.promises, ['readFile'], 'read');
const LOOKUPS = ['stat', 'lstat', 'access', 'exists', 'readdir', 'opendir', 'realpath', 'readlink'];
const natives = [fs.realpathSync.native, fs.realpath.native];
watch(fs, LOOKUPS.flatMap((n) => [n, `${n}Sync`]), 'look');
watch(fs.promises, LOOKUPS, 'look');
[fs.realpathSync.native, fs.realpath.native] = natives;
watch(fs.realpathSync, ['native'], 'look');
watch(fs.realpath, ['native'], 'look');
watch(net.Socket.prototype, ['connect'], 'network');
watch(childProcess, ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork'], 'launch');
syncBuiltinESMExports();
