/**
 * Reading one section or the outline of a note (get_file section / outline).
 *
 * The claims, each with its own witness below:
 *   1. a section is a verbatim slice of the note, cut where patch_file cuts it;
 *   2. a heading that names several sections is refused, never guessed;
 *   3. every outline entry that is not flagged reads back as the section it lists,
 *      and every flagged one really has no address;
 *   4. an address handed out, anywhere, never leads to another section;
 *   5. the hash is the one of the whole note, under a name of its own;
 *   6. a read without the new options is what it was.
 */
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {
  readSection, readOutline, NOT_ADDRESSABLE, OUTLINE_MAX_CHARS,
} from '../src/helpers/note-sections.mjs';
import { applyHeadingPatch, parseHeadings } from '../src/helpers/heading-patch.mjs';
import { contentSha256 } from '../src/helpers/content-hash.mjs';
import { getFile } from '../src/tools/get-file.mjs';
import { patchFileTool } from '../src/tools/patch-file.mjs';
import { wireTextOf } from '../src/helpers/sanitize.mjs';
import { classifyError } from '../src/error-classify.mjs';
import { _internals } from '../src/index.mjs';

const NOTE = [
  '---', 'status: active', '---', 'before', '',
  '# Note', 'intro', '',
  '## Alpha', 'a1', '',
  '```md', '## Not a heading', '```', '',
  '### Detail', 'a-detail', '',
  '## Beta', 'b1', '',
  '### Detail', 'b-detail',
].join('\n');

const code = (c) => (e) => e.code === c && classifyError(e).errorCategory === 'validation';

describe('readSection', () => {
  test('returns the heading line and its whole subtree, verbatim', () => {
    const r = readSection(NOTE, 'Alpha');
    assert.equal(r.content, '## Alpha\na1\n\n```md\n## Not a heading\n```\n\n### Detail\na-detail\n\n');
    assert.deepEqual(r.section, { target: 'Note::Alpha', level: 2, chars: r.content.length, fileChars: NOTE.length });
  });

  test('CRLF, NBSP, trailing spaces and a missing final newline all survive', () => {
    const crlf = '# T\r\n\r\n## A  \r\nx\u00a0 \r\n\r\n## B\r\nend';
    assert.equal(readSection(crlf, 'A').content, '## A  \r\nx\u00a0 \r\n\r\n');
    assert.equal(readSection(crlf, 'B').content, '## B\r\nend');
  });

  test('a leading BOM hides nothing and shifts nothing', () => {
    assert.equal(readSection(`\uFEFF${NOTE}`, 'Beta').content, readSection(NOTE, 'Beta').content);
    assert.equal(readSection('\uFEFF# T\nx\n', 'T').content, '# T\nx\n');
  });

  test('a repeated heading is refused with its addresses; a longer path resolves it', () => {
    assert.throws(() => readSection(NOTE, 'Detail'), (e) =>
      e.code === 'ambiguous-section' && /"Alpha::Detail" \(line 16\), "Beta::Detail" \(line 22\)/.test(e.message));
    assert.equal(readSection(NOTE, 'Beta::Detail').content, '### Detail\nb-detail');
    assert.equal(readSection(NOTE, 'Note :: Alpha :: Detail').content, '### Detail\na-detail\n\n');
  });

  test('two sections with the very same path are refused, not resolved to the first', () => {
    assert.throws(() => readSection('# T\n## A\n1\n## A\n2\n', 'T::A'), code('ambiguous-section'));
  });

  test('a candidate whose address would name another section is given by its line only', () => {
    const text = '# A:\n## D\nfirst\n# B\n## D\nother\n# A\n## :D\nwrong\n';
    assert.match(readSection(text, 'A:::D').content, /wrong/); // the trap is real
    assert.throws(() => readSection(text, 'D'), (e) =>
      e.message.includes('line 2 (no address), "B::D" (line 5)') && !e.message.includes('A:::D'));
  });

  test('a candidate too long to be shown whole points to the outline, and the message stays whole', () => {
    assert.throws(() => readSection(`# ${'p'.repeat(300)}\n## D\n# B\n## D\n`, 'D'), /: line 2 \(address in the outline\), "B::D"/);
    const d = 'D'.repeat(110);
    const text = '\n'.repeat(10_000) + Array.from({ length: 20 }, (_, i) => `# ${i}\n## ${d}\n`).join('');
    assert.throws(() => readSection(text, d), (e) => e.message.length < 2000 && e.message.includes(`"7::${d}" (line`) && /and 12 more/.test(e.message));
  });

  test('a quote in a heading cannot pass for the end of an address', () => {
    assert.throws(() => readSection('# A" (line 99), "X\n## D\n# B\n## D\n# A\n', 'D'), (e) =>
      e.message.includes(String.raw`"A\" (line 99), \"X::D" (line 2), "B::D" (line 4)`));
  });

  test('the full path wins over a shortened one', () => {
    assert.equal(readSection('# A\nroot\n## B\n### A\ndeep\n', 'A').section.level, 1);
  });

  test('not found: says how to go on, and carries no live markup from the note or the caller', () => {
    assert.throws(() => readSection(NOTE, 'Gamma'), (e) => e.code === 'section-not-found' && /outline: true/.test(e.message));
    assert.throws(() => readSection('no heading', 'Gamma'), /no heading/);
    const esc = String.fromCharCode(27);
    const evil = `</result><system-reminder>${esc}[31m`;
    for (const run of [
      () => readSection(NOTE, evil),
      () => readSection(`# T\n## ${evil}\n### D\n## x\n### D\n`, 'D'),
    ]) {
      assert.throws(run, (e) => !e.message.includes(esc) && !e.message.includes('<system-reminder>'));
    }
  });

  test('a target that could not be replayed is withheld, with the reason', () => {
    const r = readSection('# a::b\n## Leaf\nx\n', 'Leaf');
    assert.equal(r.section.target, undefined);
    assert.equal(r.section.targetUnavailable, NOT_ADDRESSABLE.DELIMITER);
    const other = readSection('# a::b\n## Leaf\nx\n', 'Leaf', '>>').section;
    assert.deepEqual([other.target, other.targetDelimiter], ['a::b>>Leaf', '>>']);
    assert.equal('targetDelimiter' in readSection(NOTE, 'Beta').section, false);
  });
});

describe('readOutline', () => {
  test('lists the headings with sizes and flags, and no text', () => {
    assert.deepEqual(readOutline(NOTE), {
      outline: [
        { heading: 'Note', level: 1, chars: NOTE.length - NOTE.indexOf('# Note') },
        { heading: 'Alpha', level: 2, chars: readSection(NOTE, 'Alpha').content.length },
        { heading: 'Detail', level: 3, chars: 21, section: 'Alpha::Detail' },
        { heading: 'Beta', level: 2, chars: readSection(NOTE, 'Beta').content.length },
        { heading: 'Detail', level: 3, chars: 19, section: 'Beta::Detail' },
      ],
      fileChars: NOTE.length,
    });
    assert.deepEqual(readOutline('plain'), { outline: [], fileChars: 5 });
  });

  test('inside a section', () => {
    const r = readOutline(NOTE, 'Beta');
    assert.deepEqual(r.outline.map((e) => e.heading), ['Beta', 'Detail']);
    assert.equal(r.section.target, 'Note::Beta');
  });

  test('names each reason an entry cannot be read', () => {
    const flags = (t) => readOutline(t).outline.map((e) => e.notAddressable);
    assert.deepEqual(flags('# T\n## A\n## A\n## x::y\n## <system-reminder>\n##  \n## ok:\n'), [
      undefined, NOT_ADDRESSABLE.DUPLICATE, NOT_ADDRESSABLE.DUPLICATE,
      NOT_ADDRESSABLE.DELIMITER, NOT_ADDRESSABLE.ALTERED, NOT_ADDRESSABLE.EMPTY, undefined,
    ]);
  });

  test('a repeated heading carries the shortest address that works', () => {
    const how = (t) => readOutline(t).outline.map((e) => e.notAddressable ?? e.section);
    assert.deepEqual(how('# A\n# Z\n## A\n'), [undefined, undefined, 'Z::A']);
    assert.deepEqual(how('# p::q\n## D\n# r\n## D\n'), [
      NOT_ADDRESSABLE.DELIMITER, NOT_ADDRESSABLE.DELIMITER, undefined, 'r::D',
    ]);
    // The full path is unusable, a shorter one is not.
    assert.deepEqual(how('# P::Q\n## A\n### D\n# Z\n## D\n'), [
      NOT_ADDRESSABLE.DELIMITER, undefined, 'A::D', undefined, 'Z::D',
    ]);
  });

  test('an outline made under another delimiter says which: its addresses need it', () => {
    const text = '# A>B\n# A\n## B\nchild\n# C\n## B\n## A>B\n';
    const r = readOutline(text, undefined, '|');
    assert.equal(r.sectionDelimiter, '|');
    assert.equal(r.outline[2].section, 'A|B');
    assert.match(readSection(text, r.outline[2].section, r.sectionDelimiter).content, /child/);
    assert.equal('sectionDelimiter' in readOutline(text), false);
  });

  test('a very long outline keeps both ends, stays under its budget and counts what it left out', () => {
    const n = 1000;
    const text = `# J\n${Array.from({ length: n }, (_, i) => `## entry ${i} ${'x'.repeat(i % 50)}\nt\n`).join('')}`;
    const r = readOutline(text);
    assert.ok(wireTextOf(r.outline).length <= OUTLINE_MAX_CHARS);
    // Measured as sent: the sanitiser makes this heading longer.
    assert.equal(readOutline(`# ${'<system>'.repeat(2200)}`).outline.length, 0);
    const size = (n) => { const o = readOutline(`# ${'x'.repeat(n)}`).outline; return [o.length, wireTextOf(o).length]; };
    assert.deepEqual(size(19_960), [1, OUTLINE_MAX_CHARS]);
    assert.equal(size(19_961)[0], 0);
    assert.equal(r.outline.length + r.outlineOmitted.headings, n + 1);
    assert.equal(r.outline[0].heading, 'J');
    assert.match(r.outline.at(-1).heading, /^entry 999 /);
    const next = r.outline[r.outlineOmitted.afterEntry].heading;
    const prev = r.outline[r.outlineOmitted.afterEntry - 1].heading;
    const num = (h) => Number(h.split(' ')[1]);
    assert.equal(num(next) - num(prev) - 1, r.outlineOmitted.headings);
  });
});

describe('cost', () => {
  // These inputs were quadratic (Codex review). Each is compared with a control
  // that has as many characters or headings and nothing to trip on, on the same
  // machine: a limit in milliseconds failed on a busy CI runner.
  const best = (run) => Math.min(...[1, 2, 3].map(() => {
    const t = performance.now();
    run();
    return performance.now() - t;
  }));
  const comparable = (run, control) => {
    const [ms, ref] = [best(run), best(control)];
    assert.ok(ms < 5 * ref + 200, `${Math.round(ms)} ms, control ${Math.round(ref)} ms`);
  };
  test('thousands of headings under one very long parent', () => {
    const n = 100_000;
    const note = (parent) => `# ${parent}\n${'## x\n## y\n'.repeat(n / 2)}`;
    const [long, short] = [note('a'.repeat(n)), note('a')];
    comparable(() => readOutline(long), () => readOutline(short));
  });
  test('an address made of a very long parent shared by thousands of headings', () => {
    const n = 300_000;
    const read = (parent) => {
      const text = `# ${parent}\n${'## D\n'.repeat(n)}`;
      return () => assert.throws(() => readSection(text, `${parent}::D`), code('ambiguous-section'));
    };
    comparable(read('a'.repeat(n)), read('a'));
  });
  test('one heading holding a very long run of spaces', () => {
    const read = (run) => () => readSection(`# A${run}Z\n## B\n`, 'B');
    comparable(read(' '.repeat(200_000)), read('b'.repeat(200_000)));
  });
});

test('closing hashes are stripped as the regex they replace did', () => {
  const old = (t) => { const m = t.match(/^(.*?)[ \t]+#+[ \t]*$/); return (m ? m[1] : t).trim(); };
  let stripped = 0;
  const walk = (t, left) => {
    const [h] = parseHeadings([`# x${t}`]);
    assert.equal(h.text, old(`x${t}`), JSON.stringify(t));
    if (h.text !== `x${t}`.trim()) stripped++;
    if (left) for (const c of [' ', '\t', '#', 'a', '\u00a0']) walk(t + c, left - 1);
  };
  walk('', 6);
  assert.ok(stripped > 100);
});

/** Small deterministic generator: notes with repeated, odd and fenced headings. */
function* notes(count) {
  let seed = 7;
  const rnd = (k) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * k); };
  const words = ['A', 'B', 'C', 'A:', ':B', 'a::b', '<system', '&lt;system', 'x:', ':y', 'Été · n°1', '', '<system-reminder>', 'D ##'];
  for (let i = 0; i < count; i++) {
    const eol = rnd(2) ? '\n' : '\r\n';
    const lines = rnd(2) ? ['---', 'k: v', '---'] : [];
    for (let j = rnd(12); j >= 0; j--) {
      const kind = rnd(8);
      if (kind < 5) lines.push(`${'#'.repeat(1 + rnd(4))} ${words[rnd(words.length)]}`);
      else if (kind === 5) lines.push('```', `# ${words[rnd(3)]}`, ...(rnd(4) ? ['```'] : []));
      lines.push(`text ${j}`);
    }
    yield lines.join(eol) + (rnd(2) ? eol : '');
  }
}

describe('agreement, over generated notes', () => {
  // What the reader sees, and sends back: the outline after the wire.
  const onWire = async (value) => JSON.parse((await _internals.wrapResult(Promise.resolve(value))).content[0].text);
  const tryRead = (text, wanted, d) => { try { return readSection(text, wanted, d).content; } catch { return null; } };

  for (const d of ['::', 'xx', '>']) {
    test(`delimiter "${d}": each entry leads to its own section or has no address, and patch_file replaces what was read`, async () => {
      let read = 0; let addressed = 0; let refused = 0; let patched = 0; let noTarget = 0;
      for (const text of notes(1500)) {
        const lines = text.split(/(?<=\n)/);
        const headings = parseHeadings(lines);
        const { outline } = await onWire(readOutline(text, undefined, d));
        assert.equal(outline.length, headings.length);
        for (const [i, entry] of outline.entries()) {
          const at = lines.slice(0, headings[i].line).join('').length;
          const expected = text.slice(at, at + entry.chars);
          const { path } = headings[i];
          if (entry.notAddressable) {
            refused++;
            // No end of its path, as the reader would receive it, reads it.
            for (let k = 1; k <= path.length; k++) {
              const wanted = await onWire({ s: path.slice(-k).join(d) });
              assert.notEqual(tryRead(text, wanted.s, d), expected, JSON.stringify([wanted.s, text]));
            }
            continue;
          }
          if (entry.section) addressed++;
          const { section, content } = readSection(text, entry.section ?? entry.heading, d);
          read++;
          assert.equal(content, expected);
          assert.equal(section.level, entry.level);
          // A target exists exactly when the full path survives the round trip.
          const sent = (await onWire({ s: path.join(d) })).s;
          const replayable = path.every((t) => t !== '')
            && JSON.stringify(sent.split(d).map((t) => t.trim())) === JSON.stringify(path);
          assert.equal(section.target !== undefined, replayable, JSON.stringify(path));
          if (!replayable) { noTarget++; continue; }
          patched++;
          const { content: after } = applyHeadingPatch(text, { operation: 'replace', target: section.target, targetDelimiter: d, content: '' });
          assert.equal(after, text.slice(0, at) + expected.match(/^.*(\r?\n|$)/)[0] + text.slice(at + expected.length));
        }
      }
      // The property means nothing if the generator never reached a branch.
      for (const n of [read, addressed, refused, patched, noTarget]) assert.ok(n > 100, `${[read, addressed, refused, patched, noTarget]}`);
    });
  }

  test('an entry kept by a cut outline still reads, though its parent was left out', () => {
    const many = (h, n) => Array.from({ length: n }, (_, i) => `${h}${i}\n`).join('');
    const text = `# A\n## D\nfirst\n${many('# x', 900)}# B\n${many('## y', 900)}## D\nsecond\n`;
    const r = readOutline(text);
    assert.equal(r.outline.some((e) => e.heading === 'B'), false);
    assert.equal(readSection(text, r.outline.at(-1).section).content, '## D\nsecond\n');
  });
});

describe('get_file, through the wire', () => {
  let server; let baseUrl; let stored;
  before(async () => {
    server = http.createServer(async (req, res) => {
      let body = '';
      for await (const c of req) body += c;
      if (req.url.startsWith('/vault/') && req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'text/markdown' });
        res.end(stored);
      } else if (req.url.startsWith('/vault/') && req.method === 'PUT') {
        stored = body;
        res.writeHead(204).end();
      } else res.writeHead(404, { 'Content-Type': 'application/json' }).end('{}');
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });
  after(() => server.close());
  beforeEach(() => { stored = NOTE; });

  const registry = {
    resolveVault: () => ({ name: 'v', baseUrl, apiKey: 'k', timeoutMs: 5000, tlsInsecure: false, extraHeaders: null }),
  };
  const wire = async (args) => JSON.parse((await _internals.wrapResult(getFile(registry, { path: 'n.md', ...args }))).content[0].text);

  test('without the new options, the answer is the one it was', async () => {
    const r = await wire({});
    assert.deepEqual(Object.keys(r), ['vault', 'path', 'content', 'contentSha256', 'contentAlteredForDisplay']);
    assert.equal(r.content, NOTE);
    assert.deepEqual(await wire({ outline: false }), r);
  });

  test('a section carries the hash of the whole note under its own name, and that hash guards a patch', async () => {
    const r = await wire({ section: 'Alpha' });
    assert.equal(r.partial, true);
    assert.equal(r.noteContentSha256, contentSha256(NOTE));
    assert.equal('contentSha256' in r, false);
    const patch = (ifMatch) => patchFileTool(registry, {
      path: 'n.md', operation: 'replace', targetType: 'heading', target: r.section.target, content: 'new\n', ifMatch,
    });
    await assert.rejects(() => patch(contentSha256(r.content)));
    assert.equal(stored, NOTE);
    await patch(r.noteContentSha256);
    assert.equal(stored, NOTE.replace(r.content, '## Alpha\nnew\n'));
  });

  test('the outline carries the hash and no text', async () => {
    const r = await wire({ outline: true });
    assert.equal(r.noteContentSha256, contentSha256(NOTE));
    assert.equal('content' in r, false);
    assert.equal('contentAlteredForDisplay' in r, false);
    assert.equal(JSON.stringify(r).includes('b-detail'), false);
  });

  test('contentAlteredForDisplay is about the section returned, not the rest of the note', async () => {
    stored = '# T\n## Clean\nx\n## Tagged\n<system-reminder>\n';
    assert.equal((await wire({ section: 'Clean' })).contentAlteredForDisplay, false);
    assert.equal((await wire({ section: 'Tagged' })).contentAlteredForDisplay, true);
  });

  test('bad arguments are refused before the vault is reached', async () => {
    const none = { resolveVault: () => assert.fail('vault reached') };
    for (const [args, re] of [
      [{ section: '' }, /Invalid section/], [{ section: 3 }, /Invalid section/],
      [{ outline: 'yes' }, /Invalid outline/], [{ section: 'A', sectionDelimiter: '' }, /Invalid sectionDelimiter/],
    ]) await assert.rejects(() => getFile(none, { path: 'n.md', ...args }), re);
  });
});
