// Every documentation page exists in French and in English.
//
// A page is `X.md`, in the language it was first written in, and its
// translation sits beside it: `X.en.md` or `X.fr.md`. The first name never
// changes, because the vault panel and other sites link to it. A few pages
// hold both languages in one file; they are named in BOTH_IN_ONE.
//
// WHAT THIS PROVES: the translation exists, each page links to the other, both
// have the same skeleton (headings, code blocks, tables, numbers), and no link
// between the pages is dead. WHAT IT DOES NOT: that the sentences say the same
// thing. A sentence changed in one language only is for the review to catch.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LANGS = ['en', 'fr'];
const LINK_TEXT = { en: '🇬🇧 [Read this page in English]', fr: '🇫🇷 [Lire cette page en français]' };

/** Pages that hold both languages in one file, with the heading that opens each. */
const BOTH_IN_ONE = {
  'docs/auto-enrichment.md': ['## TL;DR', '## 🇫🇷 Version française'],
  'docs/how-to-update.md': ['## TL;DR', '# 🇫🇷 Version française'],
  'docs/deploy/remote-vault/README.md': ['## English', '## Français'],
  'docs/deploy/remote-vault/PROMPT.md': ['## English', '## Français'],
};

const read = (rel) => fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8').replace(/\r\n?/g, '\n');
const exists = (rel) => fs.existsSync(path.join(REPO_ROOT, rel));

function markdownUnder(dir) {
  return fs.readdirSync(path.join(REPO_ROOT, dir), { withFileTypes: true }).flatMap((e) => {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) return e.name === 'node_modules' ? [] : markdownUnder(rel);
    return e.isFile() && e.name.endsWith('.md') ? [rel] : [];
  });
}

const ALL = ['docs', 'deploy', 'view-agent'].flatMap(markdownUnder).sort();
const langOf = (rel) => /\.(en|fr)\.md$/.exec(rel)?.[1] ?? null;
const BASES = ALL.filter((f) => langOf(f) === null && !(f in BOTH_IN_ONE));
const translationsOf = (base) => LANGS.map((l) => base.replace(/\.md$/, `.${l}.md`)).filter(exists);

/** The lines outside code blocks, and how many code blocks there are. */
export function outsideFences(text) {
  const lines = [];
  let fence = null;
  let fences = 0;
  for (const line of text.split('\n')) {
    const m = /^\s*(?:>\s*)*(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence === null && m) { fence = m[1]; fences += 1; continue; }
    if (fence !== null) {
      if (m && m[1][0] === fence[0] && m[1].length >= fence.length && m[2].trim() === '') fence = null;
      continue;
    }
    lines.push(line);
  }
  return { lines, fences };
}

/** The numbers of a text, whatever the language separates thousands and decimals with. */
export function numbersOf(text) {
  return (text
    .replace(/\]\([^)]*\)/g, ']')
    // « 16 h » is "4 pm": one hour, two numbers.
    .replace(/\b(\d{1,2}) pm\b/g, (_, h) => String((Number(h) % 12) + 12))
    .replace(/(?<=\d)[ \u00a0\u202f,](?=\d{3}(?!\d))/g, '')
    .replace(/(?<=\d),(?=\d)/g, '.')
    .match(/\d+(?:\.\d+)*/g) ?? []).sort();
}

const isLanguageLine = (line) => Object.values(LINK_TEXT).some((t) => line.startsWith(t));

export function skeleton(text) {
  const { lines, fences } = outsideFences(text);
  const kept = lines.filter((l) => !isLanguageLine(l));
  return {
    headings: kept.map((l) => /^(#{1,6}) /.exec(l)?.[1].length).filter(Boolean),
    fences,
    tableRows: kept.filter((l) => l.trimStart().startsWith('|')).length,
    numbers: numbersOf(kept.join('\n')),
  };
}

/** The anchors GitHub gives the headings of a page. */
export function anchorsOf(text) {
  const seen = new Map();
  const out = new Set();
  for (const line of outsideFences(text).lines) {
    const id = /<a (?:id|name)="([^"]+)"/.exec(line);
    if (id) out.add(id[1]);
    const m = /^#{1,6} (.*?)\s*#*$/.exec(line);
    if (!m) continue;
    const slug = m[1]
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .toLowerCase()
      .replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, '')
      .replaceAll(' ', '-');
    const n = seen.get(slug) ?? 0;
    seen.set(slug, n + 1);
    out.add(n ? `${slug}-${n}` : slug);
  }
  return out;
}

describe('the instruments', () => {
  test('numbers are the same in both notations, and a changed one shows', () => {
    assert.deepEqual(numbersOf('40 000 caractères, 6,6 % en v0.10.3'), numbersOf('40,000 characters, 6.6% in v0.10.3'));
    assert.notDeepEqual(numbersOf('40 000'), numbersOf('4,000'));
  });
  test('a heading inside a code block is not a heading', () => {
    assert.deepEqual(skeleton('# A\n```sh\n# b\n```\n## C').headings, [1, 2]);
  });
  test('anchors follow GitHub', () => {
    assert.ok(anchorsOf('## Dater — `valid_from` et l\'été').has('dater--valid_from-et-lété'));
  });
  test('there are pages to compare', () => {
    assert.ok(BASES.length > 30, `only ${BASES.length} page(s) found`);
  });
});

describe('every documentation page exists in both languages', () => {
  for (const base of BASES) {
    test(base, () => {
      const found = translationsOf(base);
      assert.equal(found.length, 1, `${base} needs exactly one translation beside it (.en.md or .fr.md), found: ${found.join(', ') || 'none'}`);
      const [other] = found;
      const otherLang = langOf(other);
      const baseLang = LANGS.find((l) => l !== otherLang);
      const a = read(base);
      const b = read(other);
      assert.ok(a.split('\n').includes(`${LINK_TEXT[otherLang]}(${path.posix.basename(other)})`), `${base} does not link to ${other}`);
      assert.ok(b.split('\n').includes(`${LINK_TEXT[baseLang]}(${path.posix.basename(base)})`), `${other} does not link to ${base}`);
      assert.deepEqual(skeleton(b), skeleton(a), `${other} and ${base} do not have the same skeleton`);
    });
  }

  test('no translation is left without its page', () => {
    assert.deepEqual(ALL.filter((f) => langOf(f) && !exists(f.replace(/\.(en|fr)\.md$/, '.md'))), []);
  });

  for (const [file, headings] of Object.entries(BOTH_IN_ONE)) {
    test(`${file} holds both languages`, () => {
      const lines = read(file).split('\n');
      for (const h of headings) assert.ok(lines.includes(h), `${file}: no "${h}"`);
      assert.deepEqual(translationsOf(file), [], `${file} holds both languages and must have no translation file`);
    });
  }
});

describe('links between the pages', () => {
  for (const file of [...ALL, 'README.md']) {
    test(file, () => {
      const dead = [];
      // A page in one language sends its reader to pages in the same language.
      const wrongLanguage = [];
      const lang = langOf(file) ?? (BASES.includes(file) && translationsOf(file)[0]
        ? LANGS.find((l) => l !== langOf(translationsOf(file)[0])) : null);
      for (const line of outsideFences(read(file)).lines) {
        if (isLanguageLine(line)) continue;
        for (const [, target] of line.replace(/`[^`]*`/g, '``').matchAll(/\]\(([^)\s]+)\)/g)) {
          if (/^[a-z]+:/i.test(target)) continue;
          const [rawPath, anchor] = target.split('#');
          const rel = rawPath ? path.posix.normalize(path.posix.join(path.posix.dirname(file), decodeURIComponent(rawPath))) : file;
          if (!exists(rel)) { dead.push(target); continue; }
          if (anchor && rel.endsWith('.md') && !anchorsOf(read(rel)).has(decodeURIComponent(anchor))) dead.push(target);
          if (lang && rel !== file && ALL.includes(rel) && !(rel in BOTH_IN_ONE)) {
            const base = rel.replace(/\.(en|fr)\.md$/, '.md');
            const twin = [base, ...translationsOf(base)].find((f) => (langOf(f)
              ?? LANGS.find((l) => l !== langOf(translationsOf(base)[0] ?? ''))) === lang);
            if (twin && twin !== rel) wrongLanguage.push(`${target} → ${twin}`);
          }
        }
      }
      assert.deepEqual(dead, [], `${file}: dead link(s)`);
      assert.deepEqual(wrongLanguage, [], `${file}: link(s) to a page in the other language`);
    });
  }
});
