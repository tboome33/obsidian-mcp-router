#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  contractPath,
  hosts,
  parseContract,
  repository,
  review,
  renderGaps,
  serialize,
  validate,
} from '../src/helpers/host-capabilities.mjs';
import { _internals } from '../src/index.mjs';

/** List host gaps or review one capability in the specified checkout. */
export function run(root, tools, args, log = console.log) {
  if (args.length && (args.length !== 2 || args[0] !== '--review'))
    throw Error('usage: host-capabilities.mjs [--review <id>]');
  const { facts, read } = repository(root, tools);
  let c;
  try {
    c = parseContract(read(contractPath));
  } catch (e) {
    if (e.code !== 'ENOENT' || args[0] !== '--review' || !args[1].startsWith('tool:')) throw e;
    c = { schemaVersion: 1, hosts: [...hosts], capabilities: {}, screenOnly: {} };
  }
  if (!args.length) {
    const issues = validate(c, facts, read);
    if (issues.length) {
      for (const i of issues) log(i.message);
      return 1;
    }
    log(renderGaps(c));
    return 0;
  }
  const id = args[1];
  // Other rows may still be unfilled. Never certify a panel row with a blind spot.
  const relevant = facts.issues.filter(
    (i) => id.startsWith('panel:') || i.message.startsWith(id + ' '),
  );
  if (relevant.length) throw Error(relevant.map((i) => i.message).join('\n'));
  const { contract, withdrawn } = review(c, facts, id);
  const own = validate(contract, facts, read).filter(
    (i) => i.message.startsWith(id + ' ') && !i.code.endsWith('unclassified'),
  );
  if (own.length) throw Error(own.map((i) => i.message).join('\n'));
  fs.writeFileSync(path.join(root, contractPath), serialize(contract), 'utf8');
  log(
    id +
      ' ' +
      contract.capabilities[id].fingerprint +
      '; withdrawn: ' +
      (withdrawn.join(', ') || 'none'),
  );
  return 0;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = run(
      fileURLToPath(new URL('../', import.meta.url)),
      _internals.TOOLS,
      process.argv.slice(2),
    );
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  }
}
