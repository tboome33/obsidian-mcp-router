import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

export const hosts = ['claude', 'chatgpt-desktop', 'codex', 'hermes-desktop'];
export const contractPath = 'contracts/host-capabilities.json';
const lf = (s) => s.replace(/\r\n?/g, '\n');
const obj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const words = (x) => typeof x === 'string' && x.trim().length > 0;
const sort = (x) =>
  Array.isArray(x)
    ? x.map(sort)
    : obj(x)
      ? Object.fromEntries(
          Object.keys(x)
            .sort()
            .map((k) => [k, sort(x[k])]),
        )
      : x;
const contentHash = (x) =>
  createHash('sha256')
    .update(JSON.stringify(sort(x)))
    .digest('hex')
    .slice(0, 16);
const err = (code, id, fix, affectedHosts = hosts) => ({
  code: 'host-' + code,
  message: id + ' — ' + fix + ' [' + affectedHosts.join(', ') + ']',
  fix,
});
const unique = (xs) => new Set(xs).size === xs.length;

// JSON.parse validates syntax. Walk just its strings/brackets to catch shadowed keys,
// including "name" and its escaped spelling. Never reconstruct objects from keys.
/** Parse JSON and reject duplicate keys at any depth. */
export function parseContract(text) {
  const value = JSON.parse(text),
    stack = [];
  for (const m of text.matchAll(/"(?:\\.|[^"\\])*"|[{}\[\]]/gs)) {
    const t = m[0];
    if (t === '{' || t === '[') stack.push(new Set());
    else if (t === '}' || t === ']') stack.pop();
    else if (/^\s*:/.test(text.slice(m.index + t.length))) {
      const key = JSON.parse(t),
        seen = stack.at(-1);
      if (seen.has(key)) throw Error('duplicate key: ' + key);
      seen.add(key);
    }
  }
  return value;
}

// A same-offset code view, not a TS compiler. Keep executable template substitutions.
// String starts are marked @ so a literal cannot vanish between punctuation.
function mask(s) {
  const out = s.split(''),
    bt = String.fromCharCode(96);
  function hide(a, b, marker = false) {
    for (let i = a; i < b; i++) if (s[i] !== '\n') out[i] = ' ';
    if (marker) out[a] = '@';
  }
  function scan(i, sub = false) {
    let depth = 0,
      prev = '';
    while (i < s.length) {
      const a = i,
        c = s[i++];
      if (c === '/' && s[i] === '/' && s[a - 1] !== ':') {
        while (i < s.length && s[i] !== '\n') i++;
        hide(a, i);
        continue;
      }
      if (c === '/' && s[i] === '*') {
        const end = s.indexOf('*/', i + 1);
        i = end < 0 ? s.length : end + 2;
        hide(a, i);
        continue;
      }
      if (c === '"' || c === "'") {
        while (i < s.length && s[i] !== '\n') {
          const v = s[i++];
          if (v === '\\') i++;
          else if (v === c) break;
        }
        hide(a, Math.min(i, s.length), true);
        prev = 'v';
        continue;
      }
      if (c === bt) {
        let start = a;
        while (i < s.length) {
          const v = s[i++];
          if (v === '\\') i++;
          else if (v === bt) {
            hide(start, i, true);
            break;
          } else if (v === '$' && s[i] === '{') {
            hide(start, i + 1, true);
            i = scan(i + 1, true);
            start = i;
          }
        }
        prev = 'v';
        continue;
      }
      if (c === '/' && /[=(,:!]/.test(prev)) {
        const re = s.slice(a).match(/^\/(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\\n])+\/[a-z]*/);
        if (re) {
          i = a + re[0].length;
          hide(a, i, true);
          prev = 'v';
          continue;
        }
      }
      if (sub && c === '}' && depth === 0) {
        hide(a, i);
        return i;
      }
      if (c === '{') depth++;
      if (c === '}') depth--;
      if (!/\s/.test(c)) prev = c;
    }
    return i;
  }
  scan(0);
  return out.join('');
}
function closing(m, start, left, right) {
  let n = 1;
  for (let i = start + 1; i < m.length; i++) {
    if (m[i] === left) n++;
    else if (m[i] === right && --n === 0) return i;
  }
  throw Error('unclosed ' + left + ' at offset ' + start);
}
// The end of the statement or expression that starts at `from`: the first character of `stops`
// outside its brackets, or an unmatched bracket. A line that an operator continues does not end it.
function expressionEnd(m, from, stops) {
  for (let i = from, n = 0; i < m.length; i++) {
    if ('([{'.includes(m[i])) n++;
    else if (')]}'.includes(m[i]) && n-- === 0) return i;
    else if (n === 0 && stops.includes(m[i])) {
      const goesOn =
        m[i] === '\n' &&
        (/^\s*[.?:&|=!<>+*/%-]/.test(m.slice(i, i + 200)) ||
          /[?:&|=!<>+*/%-]\s*$/.test(m.slice(from, i)));
      if (!goesOn) return i;
    }
  }
  return m.length;
}
// The outermost callback, `(…) => { … }` or `(…) => …`, around an offset, or null. A JSX expression
// ends the search, and so do an `on('ui.render')` handler (a whole drawing) and `register` itself.
function callbackAround(m, raw, at) {
  let best = null;
  for (let i = at - 1, n = 0; i >= 0; i--) {
    const c = m[i];
    if (')]}'.includes(c)) n++;
    else if ('([{'.includes(c) && n > 0) n--;
    else if (n === 0 && (c === '{' || (c === '>' && m[i - 1] === '='))) {
      const block = c === '{',
        before = m.slice(0, block ? i : i + 1).trimEnd();
      if (!before.endsWith('=>')) {
        if (/(?:\)|\belse|\btry|\bfinally)$/.test(before)) continue;
        return best;
      }
      const params =
        /(?:async\s*)?(?:\(([^()]*(?:\([^()]*\)[^()]*)*)\)|(?<![\w$])[\w$]+)\s*(?::[^=()]*)?=>$/.exec(before);
      if (!params || !before.includes('{')) return best;
      const handler =
        /(?<![\w$])\$(?![\w$])/.test(params[0]) &&
        /(?<![\w$.])on\(\s*(['"])([\w.]+)\1(?:(?!\bon\()[\s\S])*$/.exec(
          raw.slice(Math.max(0, params.index - 300), params.index),
        );
      if (handler && handler[2] === 'ui.render') return best;
      if (block) {
        // A handler comes with its registration: the event and its filter.
        best = [handler ? params.index - handler[0].length : i, closing(m, i, '{', '}') + 1];
        continue;
      }
      const body = i + 1 + /^\s*/.exec(m.slice(i + 1, i + 400))[0].length,
        assigned = before.slice(0, params.index).trimEnd().endsWith('='),
        end = expressionEnd(m, body, assigned ? ',;\n' : ',;');
      if (m[body] !== '{' && end > at) best = [params.index, end];
    }
  }
  return best;
}
/** Collect tool fingerprints, panel entries and unsupported drawing constructs. */
export function collect({ index, panel, tools, read }) {
  index = lf(index);
  panel = lf(panel);
  const defs = new Map(),
    calls = new Map(),
    toolFingerprints = new Map(),
    issues = [];
  const issue = (code, id, fix) => issues.push(err(code, id, fix));
  const panelMask = mask(panel);
  for (const d of panelMask.matchAll(
    /^(?:export\s+)?(?:async\s+)?function\s+(\w+)(?:<[^\n>]+>)?\s*\(/gm,
  )) {
    // At the pinned revision each top-level definition ends with a column-zero brace.
    const end = /^}/gm;
    end.lastIndex = d.index + d[0].length;
    const lineEnd = panelMask.indexOf('\n', d.index),
      line = panelMask.slice(d.index, lineEnd < 0 ? undefined : lineEnd);
    if (/\{.*\}\s*;?\s*$/.test(line)) {
      defs.set(d[1], panel.slice(d.index, d.index + line.length));
      continue;
    }
    const definitionEnd = end.exec(panelMask);
    if (!definitionEnd) {
      issue('definition', d[1], 'delimit the top-level definition');
      continue;
    }
    defs.set(d[1], panel.slice(d.index, definitionEnd.index + 1));
  }
  const add = (name, raw) => calls.set(name, [...(calls.get(name) || []), raw]);
  const start = /^export const register\b/m.exec(panelMask);
  if (!start) issue('region', 'panel', 'restore the export const register drawing region');
  else {
    const m = panelMask.slice(start.index),
      raw = panel.slice(start.index);
    const engineFns = new Set([...defs].filter(([,body]) =>
      /\(\s*\$(?=\s*[:,)])/.test(mask(body).split('{')[0])).map(([name]) => name));
    const at = (code, offset, fix) => {
      const p = start.index + offset, line = panel.slice(0, p).split('\n').length;
      issue(code, 'hooks/vault-panel/register.tsx:' + line,
        fix + ' | ' + panel.split('\n')[line - 1].trim());
    };
    for (const token of m.matchAll(/(?<![\w$])\$(?![\w$])|[A-Za-z_][\w$]*/g)) {
      const [word] = token, i = token.index, after = m.slice(i + word.length);
      if (word !== '$') {
        if (engineFns.has(word) && !/\.\s*$/.test(m.slice(0,i)) &&
            !/^\s*\(\s*\$\s*[,)]/.test(after)) at('reference', i, 'call it directly');
        continue;
      }
      const before = m.slice(0,i);
      if (/\basync\s*$/.test(before) && /^\s*=>/.test(after)) continue;
      if (/\basync\s*\(\s*$/.test(before) && /^\s*[,)]/.test(after) &&
          /^\s*=>/.test(m.slice(closing(m, before.lastIndexOf('('), '(', ')')+1))) continue;
      if (/^\s*\.\s*ui\s*\.\s*close\s*\(/.test(after)) {
        // The one engine call the panel makes directly: tracked as `ui.close`.
        const end = closing(m, m.indexOf('(', i), '(', ')') + 1;
        add('ui.close', raw.slice(...(callbackAround(m, raw, i) || [i, end])));
        continue;
      }
      if (/^\s*\.\s*(?:env\s*\.\s*get|ui\s*\.\s*resolve|clock\s*\.\s*after)\b(?!\s*(?:\.|\?\.|\[))/.test(after)) continue;
      const direct = /(?<![\w$.])([A-Za-z_]\w*)\s*\(\s*$/.exec(before);
      if (!direct || /\.\s*$/.test(before.slice(0,direct.index)) || !/^\s*[,)]/.test(after)) {
        at(/^\s*(?:\.|\?\.|\[)/.test(after) ? 'effect' : 'position', i, 'pass $ first in a direct named call'); continue;
      }
      const name = direct[1];
      if (!defs.has(name)) {
        if (!['read','update'].includes(name)) at('unknown-call', i, 'declare a named top-level function');
        continue;
      }
      const op = before.lastIndexOf('('), end = closing(m, op, '(', ')');
      const body = callbackAround(m, raw, direct.index);
      const call = body ? raw.slice(...body) : raw.slice(direct.index, end + 1);
      if (name !== 'act') {
        add(name, call);
        continue;
      }
      // Read only a direct property of the action literal, not a nested args.tool.
      const argumentMask = m.slice(op + 1, end);
      let depth = 0,
        selected = [];
      for (let j = 0; j < argumentMask.length; j++) {
        const token = argumentMask[j];
        if ('({['.includes(token)) depth++;
        else if (')}]'.includes(token)) depth--;
        else if (
          depth === 1 &&
          (j === 0 || !/\w/.test(argumentMask[j - 1])) &&
          /^tool\s*:/.test(argumentMask.slice(j))
        ) {
          const valueStart = raw.slice(op + 1 + j).match(/^tool\s*:\s*/)[0].length + j;
          // Stop at the next direct property. Strings/comments are masked during delimiter scan.
          let stop = valueStart,
            nested = 0;
          for (; stop < argumentMask.length; stop++) {
            const t = argumentMask[stop];
            if (nested === 0 && (t === ',' || t === '}')) break;
            if ('({['.includes(t)) nested++;
            else if (')}]'.includes(t)) nested--;
          }
          const value = raw.slice(op + 1 + valueStart, op + 1 + stop).trim();
          const direct = /^(['"])(\w+)\1$/.exec(value);
          // One conditional only; the then/else expressions must both be exact string literals.
          const choice = /^([^?]+?)\?\s*(['"])(\w+)\2\s*:\s*(['"])(\w+)\4$/.exec(value);
          if (direct) selected = [direct[2]];
          else if (
            choice &&
            !/[,:]/.test(argumentMask.slice(valueStart, valueStart + choice[1].length))
          )
            selected = [...new Set([choice[3], choice[5]])];
        }
      }
      if (selected.length) for (const tool of selected) add('act:' + tool, call);
      else
        issue(
          'inline',
          'panel:act',
          'use a literal tool or a conditional with two literal branches',
        );
    }
    if (!calls.size)
      issue('entries', 'panel', 'classify at least one live drawing entry; scan found none');
  }
  const indexMask = mask(index),
    imports = new Map();
  for (const d of indexMask.matchAll(/^import\s*\{([^}]+)\}\s*from\s*@/gm)) {
    const source = index.slice(d.index + d[0].length - 1).match(/^['"](\.[^'"]+)['"]/);
    if (!source) continue;
    for (const item of d[1].split(',')) {
      const [symbol, alias] = item.trim().split(/\s+as\s+/);
      if (symbol) imports.set(alias || symbol, [path.posix.normalize('src/' + source[1]), symbol]);
    }
  }
  const table = /\bconst\s+TOOL_HANDLERS\s*=\s*\{/.exec(indexMask),
    handlers = new Map();
  if (table) {
    const op = table.index + table[0].length - 1,
      end = closing(indexMask, op, '{', '}');
    let at = op + 1,
      depth = 0;
    for (let i = at; i <= end; i++) {
      const c = indexMask[i];
      if ((c === ',' && depth === 0) || i === end) {
        const part = indexMask.slice(at, i),
          key = /^\s*(\w+)\s*:/.exec(part);
        if (key) {
          const begin = at + key[0].indexOf(key[1]);
          const targets = [
            ...new Set(
              [...part.slice(key[0].length).matchAll(/\b(\w+)\s*\(/g)]
                .map((x) => x[1])
                .filter((x) => imports.has(x)),
            ),
          ];
          if (targets.length)
            handlers.set(key[1], [index.slice(begin, i), targets.map((t) => imports.get(t))]);
        }
        at = i + 1;
      } else if ('([{'.includes(c)) depth++;
      else if (')]}'.includes(c)) depth--;
    }
  }
  // A dispatcher branch written for one tool by name belongs to that tool.
  const branches = new Map();
  for (const d of indexMask.matchAll(/\bif\s*\(/g)) {
    const open = d.index + d[0].length - 1,
      after = closing(indexMask, open, '(', ')') + 1,
      names = [...indexMask.slice(open, after).matchAll(/\b(?:name|toolName)\s*===\s*@/g)]
        .map((x) => /^(['"])(\w+)\1/.exec(index.slice(open + x.index + x[0].length - 1))?.[2])
        .filter(Boolean);
    if (!names.length) continue;
    const block = /^\s*\{/.exec(indexMask.slice(after)),
      end = block
        ? closing(indexMask, after + block[0].length - 1, '{', '}')
        : expressionEnd(indexMask, after, ';'),
      text = index.slice(d.index, end + 1);
    for (const name of new Set(names)) branches.set(name, [...(branches.get(name) || []), text]);
  }
  for (const t of tools) {
    const h = handlers.get(t.name);
    if (!h) {
      issue('handler', 'tool:' + t.name, 'trace its TOOL_HANDLERS entry to a named import');
      continue;
    }
    toolFingerprints.set(
      'tool:' + t.name,
      contentHash([
        t,
        h[0],
        h[1].map(([p, s]) => [p + '#' + s, lf(read(p))]),
        branches.get(t.name) || [],
      ]),
    );
  }
  return { defs, calls, toolFingerprints, issues };
}
function fingerprint(id, row, f) {
  if (id.startsWith('tool:')) return f.toolFingerprints.get(id);
  if (!Array.isArray(row.code) || !words(row.what)) return;
  if (!row.code.every((n) => f.defs.has(n) || f.calls.has(n))) return;
  if (!row.code.some((n) => f.calls.has(n))) return;
  return contentHash([
    row.what,
    [...row.code]
      .sort()
      .map((n) => [n, f.defs.get(n.startsWith('act:') ? 'act' : n), f.calls.get(n) || []]),
  ]);
}
/** Compare the contract with source facts and validate evidence without executing it. */
export function validate(c, f, read, today = new Date().toISOString().slice(0, 10)) {
  const issues = [...f.issues],
    issue = (...args) => issues.push(err(...args));
  const keys = (x, allowed, id) => {
    for (const k of Object.keys(x))
      if (!allowed.includes(k)) issue('key', id, 'remove unknown key ' + k);
  };
  if (!obj(c)) return [...issues, err('format', 'contract', 'use a V1 object')];
  keys(c, ['schemaVersion', '$comment', 'hosts', 'capabilities', 'screenOnly'], 'contract');
  if (
    c.schemaVersion !== 1 ||
    JSON.stringify(c.hosts) !== JSON.stringify(hosts) ||
    ('$comment' in c && !words(c.$comment))
  )
    issue('header', 'contract', 'restore the four ordered V1 hosts, version and comment');
  if (!obj(c.capabilities) || !obj(c.screenOnly))
    return [...issues, err('format', 'contract', 'provide capabilities and screenOnly objects')];
  const classified = new Set();
  for (const [name, reason] of Object.entries(c.screenOnly)) {
    // It may hand the engine to the panel's own state (read, update) and to nothing else.
    const body = mask(f.defs.get(name) || '').replace(/\(\s*\$(?=\s*[:,)])/, '(');
    if (/(?<![\w$])\$(?![\w$])/.test(body.replace(/(?<![\w$.])(?:read|update)\s*\(\s*\$(?=\s*[,)])/g, '')))
      issue('screen', name, 'this function now reaches the engine: give it a capability line');
    if (!f.calls.has(name) || !f.defs.has(name) || !words(reason))
      issue('screen', name, 'name a live screen-only function and its reason or remove exception');
    classified.add(name);
  }
  for (const id of f.toolFingerprints.keys())
    if (!Object.hasOwn(c.capabilities, id)) issue('missing', id, 'create line with --review ' + id);
  for (const [id, r] of Object.entries(c.capabilities)) {
    const panel = /^panel:[\w-]+$/.test(id);
    if (!obj(r) || (!panel && !/^tool:\w+$/.test(id))) {
      issue('row', id, 'use a named V1 capability object');
      continue;
    }
    keys(r, ['fingerprint', ...hosts, ...(panel ? ['what', 'code'] : [])], id);
    if (panel) {
      if (!words(r.what) || !Array.isArray(r.code) || !r.code.every(words) || !unique(r.code)) {
        issue('code', id, 'provide what and distinct code names');
        continue;
      }
      for (const n of r.code) {
        if (!f.defs.has(n) && !f.calls.has(n)) issue('unknown', id, 'remove or restore ' + n);
        if (Object.hasOwn(c.screenOnly, n)) issue('overlap', id, 'remove screenOnly overlap ' + n);
        if (f.calls.has(n)) classified.add(n);
      }
      if (!r.code.some((n) => f.calls.has(n)))
        issue('orphan', id, 'restore a live drawing entry or remove this capability');
    } else if (!f.toolFingerprints.has(id))
      issue('gone', id, 'remove line or restore tool and handler');
    const hash = fingerprint(id, r, f);
    if (!hash || r.fingerprint !== hash)
      issue('fingerprint', id, 'inspect code then --review ' + id);
    for (const h of hosts) {
      const cell = r[h],
        bad = (why) => issue('cell', id, why, [h]);
      if (cell === 'unverified') continue;
      if (!obj(cell)) {
        bad('supply a valid host cell');
        continue;
      }
      const s = cell.state;
      if (!['done', 'planned', 'no-equivalent'].includes(s)) {
        bad('use a known state');
        continue;
      }
      keys(
        cell,
        s === 'planned'
          ? ['state', 'next']
          : s === 'done'
            ? ['state', 'for', 'evidence']
            : ['state', 'for', 'reason', 'instead'],
        id + ' ' + h,
      );
      if (s === 'planned') {
        if (!words(cell.next)) bad('name the next step');
        continue;
      }
      if (!/^[a-f0-9]{16}$/.test(cell.for) || cell.for !== r.fingerprint)
        bad('withdraw claim or re-establish it for this fingerprint');
      if (s === 'no-equivalent') {
        if (!words(cell.reason) || !words(cell.instead)) bad('name reason and alternative');
        continue;
      }
      const e = cell.evidence;
      if (!obj(e)) {
        bad('supply complete evidence');
        continue;
      }
      const fields = ['kind', 'date', 'surface', 'ref', 'result'];
      keys(e, fields, id + ' ' + h);
      if (fields.some((k) => !words(e[k])) || !['test', 'observed'].includes(e.kind)) {
        bad('supply kind, date, surface, ref and result');
        continue;
      }
      const dt = new Date(e.date + 'T00:00:00Z');
      if (
        !/^\d{4}-\d\d-\d\d$/.test(e.date) ||
        !Number.isFinite(+dt) ||
        dt.toISOString().slice(0, 10) !== e.date ||
        e.date > today
      )
        bad('use a real, non-future evidence date');
      if (e.kind === 'observed' && /\.test\.\w+/i.test(e.ref))
        bad('a test file is not an observation: say where the host itself was seen');
      if (e.kind === 'test') {
        const [p, title, ...extra] = e.ref.split('::');
        if (!p || !title || extra.length || /^(?:\/|[a-z]:)|\\|(?:^|\/)\.\.(?:\/|$)/i.test(p)) {
          bad('use a repository-relative file::exact test title');
          continue;
        }
        let src;
        try {
          src = lf(read(p));
        } catch {
          bad('restore referenced test file ' + p);
          continue;
        }
        // The only host with a test engine here is Claude; elsewhere, observe the host itself.
        const code = mask(src),
          engine = [...src.matchAll(/^import\s*\{[^}]*\}\s*from\s*(['"])claude-code\/testing\1/gm)];
        // Read in the code view, where a comment is blank: `test` under its own name, not a type.
        if (
          h !== 'claude' ||
          !engine.some((x) =>
            /^import\s*\{(?:[^}]*,)?\s*test\s*[,}]/.test(code.slice(x.index, x.index + x[0].length)),
          )
        ) {
          bad('this test does not run on this host: use its own test engine, or observed evidence');
          continue;
        }
        if (
          ![...code.matchAll(/(?<![\w$.])test\s*\(\s*(@)/g)].some((m) => {
            const off = m.index + m[0].length - 1,
              q = src[off];
            if (!['"', "'"].includes(q)) return false;
            let literal = '';
            for (let i = off + 1; i < src.length; i++) {
              const ch = src[i];
              if (ch === q) return literal === title;
              if (ch === '\n') break;
              if (ch === '\\') {
                const next = src[++i];
                if (next !== q && next !== '\\') return false;
                literal += next;
              } else literal += ch;
            }
            return false;
          })
        )
          bad('restore the exact runnable test title in ' + p);
      }
    }
  }
  for (const name of f.calls.keys())
    if (!classified.has(name))
      issue('unclassified', 'panel:' + name, 'classify the live entry in code or screenOnly');
  return issues;
}
/** Recalculate one row and withdraw any stale host claims. */
export function review(c, f, id) {
  const copy = structuredClone(c),
    rows = copy.capabilities;
  if (!Object.hasOwn(rows, id)) {
    if (!f.toolFingerprints.has(id)) throw Error('unknown capability ' + id);
    rows[id] = Object.fromEntries(hosts.map((h) => [h, 'unverified']));
  }
  const r = rows[id],
    h = fingerprint(id, r, f);
  if (!h)
    throw Error('cannot fingerprint ' + id + ': restore its code and at least one live entry');
  const withdrawn = [];
  for (const host of hosts)
    if (['done', 'no-equivalent'].includes(r[host]?.state)) {
      withdrawn.push(host + ': ' + r[host].state);
      r[host] = 'unverified';
    }
  r.fingerprint = h;
  return { contract: copy, withdrawn };
}
/** Render per-host coverage and the explicit gaps. */
export function renderGaps(c) {
  const rows = Object.entries(c.capabilities).sort(([a], [b]) => (a < b ? -1 : 1));
  return hosts
    .map((h) => {
      const counts = { test: 0, observed: 0, planned: 0, unverified: 0, 'no-equivalent': 0 },
        gaps = [];
      for (const [id, r] of rows) {
        const cell = r[h],
          s = cell?.state || cell;
        counts[s === 'done' ? cell.evidence.kind : s]++;
        if (s !== 'done')
          gaps.push(
            '  ' +
              id +
              ' ' +
              s +
              (s === 'planned'
                ? ': ' + cell.next
                : s === 'no-equivalent'
                  ? ': ' + cell.reason + '; ' + cell.instead
                  : ''),
          );
      }
      return (
        h +
        ' ' +
        (counts.test + counts.observed) +
        '/' +
        rows.length +
        ' done (test ' +
        counts.test +
        ', observed ' +
        counts.observed +
        '); planned ' +
        counts.planned +
        ', unverified ' +
        counts.unverified +
        ', no-equivalent ' +
        counts['no-equivalent'] +
        '\n' +
        gaps.join('\n')
      );
    })
    .join('\n');
}
/** Serialize with deterministic key order and a final newline. */
export const serialize = (c) => JSON.stringify(sort(c), null, 2) + '\n';
/** Collect source facts for a checkout with the supplied tool declarations. */
export function repository(root, tools) {
  const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
  const facts = collect({
    index: read('src/index.mjs'),
    panel: read('hooks/vault-panel/register.tsx'),
    tools,
    read,
  });
  return { facts, read };
}
/** Return all integration issues, including unreadable or malformed inputs. */
export function repositoryIssues(root, tools) {
  try {
    const { facts, read } = repository(root, tools);
    return validate(parseContract(read(contractPath)), facts, read);
  } catch (e) {
    return [err('input', 'contract', 'correct input: ' + String(e.message).replace(/\s+/g, ' '))];
  }
}
