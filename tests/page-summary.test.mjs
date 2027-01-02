// The one convention nobody chooses: a page of the wiki opens with a short summary.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { EVERY_PAGE_CONTRACT, needsSummary, opensWithSummary } from '../src/helpers/page-summary.mjs';
import { checkWrittenPage } from '../src/helpers/write-time-page-checks.mjs';

const HEAD = '---\ntype: concept\ndescription: One sentence for the indexes, which is not the summary.\n---\n\n';
const SUMMARY = 'We keep one base for the application, and this page says why.';
const rulesOf = (path, content) => checkWrittenPage({ path, content }).findings.map((f) => f.rule);

describe('which pages the rule speaks of', () => {
  test('the pages under wiki/, however the path is written', () => {
    for (const path of ['wiki/a.md', 'wiki/decisions/a.md', '/wiki/a.md', 'wiki\\a.md', 'Wiki/A.MD']) assert.ok(needsSummary(path), path);
  });
  test('not the files of navigation, of the vault itself, or that are no page', () => {
    for (const path of ['wiki/index.md', 'wiki/notes/index.md', 'wiki-meta/journal.md', 'wiki-meta/hot.md', 'CLAUDE.md', 'Documentation/a.md', 'wiki/plan.canvas', 'wiki/dessin.excalidraw.md', '', null]) {
      assert.ok(!needsSummary(path), String(path));
    }
  });
});

describe('what opens a page', () => {
  const opens = {
    'a paragraph under the title': `# T\n\n${SUMMARY}\n\n## A\n\nx\n`,
    'a quote': `# T\n\n> ${SUMMARY}\n\n## A\n`,
    'a callout': `# T\n\n> [!summary] In short\n> ${SUMMARY}\n\n## A\n`,
    'a page without a title': `${SUMMARY}\n\n## A\n`,
    'a page without a section': `# T\n\n${SUMMARY}\n`,
    'a title underlined': `T\n===\n\n${SUMMARY}\n\n## A\n`,
    'after a line of links': `# T\n\n🇫🇷 [Lire en français](a.fr.md)\n\n${SUMMARY}\n\n## A\n`,
    'with a link inside': `# T\n\nWe keep [[sqlite]] for the application, and here is why.\n\n## A\n`,
    'inside the section of each language': `# T\n\n## Version française\n\nNous gardons une seule base, et cette page dit pourquoi.\n\n### Contexte\n\n## English version\n\n${SUMMARY}\n\n### Context\n`,
    'a language named further down is one section among others': `# T\n\n${SUMMARY}\n\n## Versions\n\n### English version\n\n- x\n`,
    'lines ended the Windows way': `# T\r\n\r\n${SUMMARY}\r\n\r\n## A\r\n`,
    'Japanese, which spends fewer signs': '# T\n\nこのページは選択の理由を説明する。\n\n## A\n',
  };
  for (const [what, body] of Object.entries(opens)) test(what, () => assert.ok(opensWithSummary(HEAD + body)));

  const doesNot = {
    'a section at once': `# T\n\n## A\n\n${SUMMARY}\n`,
    'the title alone, however long': '# A very long title that says a good deal about the page\n\n## A\n',
    'an underlined title alone': 'A very long title that says a good deal\n===\n\n## A\n',
    'a list of links': '# T\n\n- [[the first page of the list]]\n- [[the second page of the list]]\n\n## A\n',
    'a line made of links alone': '# T\n\n[Read this page in another language](a.fr.md) · [[another page of the wiki]]\n\n## A\n',
    'a table': '# T\n\n| a column with words | another column |\n|---|---|\n\n## A\n',
    'an image': '# T\n\n![a picture with a long description](a.png)\n\n## A\n',
    'code': `# T\n\n\`\`\`\n${SUMMARY}\n\`\`\`\n\n## A\n`,
    'a comment': `# T\n\n<!-- ${SUMMARY} -->\n\n## A\n`,
    'a date': '# T\n\n31 December 2026\n\n## A\n',
    'a language and then a section': `# T\n\n## Version française\n\n### Contexte\n\n${SUMMARY}\n`,
    'one language with it and the other without': `# T\n\n## English version\n\n${SUMMARY}\n\n### Context\n\n## Version française\n\n### Contexte\n\nx\n`,
    'a letter and a long link': '# T\n\nA [[long document with a good many letters in it]]\n\n## A\n',
    'an address': '# T\n\n<https://example.org/long-reference-document>\nhttps://example.org/another-long-document\n\n## A\n',
    'a link whose address has parentheses': '# T\n\n[A very long document title](https://example.org/a_(b))\n\n## A\n',
    'a link named by its own text': '# T\n\n[A very long document title]\n\n[A very long document title]: https://example.org\n\n## A\n',
    'an address with parentheses in parentheses': '# T\n\n[A very long document title](https://example.org/a_(b_(c)))\n\n## A\n',
    'a link to a file': '# T\n\n[A title](documents/a-very-long-name-of-file.md)\n\n## A\n',
    'where a link leads': '# T\n\n[A title]: documents/a-very-long-name-of-file.md\n\n## A\n',
    'a text hidden from the reader': '# T\n\n%%\nThis text is invisible to the reader of the page.\n%%\n\n## A\n',
    'a table without outer bars': '# T\n\nName of the document | Date of the document\n--- | ---\nA first long document | today\n\n## A\n',
    'a link by reference': '# T\n\n[A very long document title][ref]\n\n## A\n',
    'the frontmatter alone': '',
  };
  for (const [what, body] of Object.entries(doesNot)) test(`not ${what}`, () => assert.ok(!opensWithSummary(HEAD + body)));
});

describe('on the page just written', () => {
  test('a warning on any type of page, and on none that has its summary', () => {
    for (const type of ['concept', 'decision', 'prompt']) {
      const bare = `---\ntype: ${type}\n---\n\n# T\n\n## Context\n\nx\n`;
      const found = checkWrittenPage({ path: 'wiki/a.md', content: bare });
      assert.deepEqual([found.checked, found.findings.filter((f) => f.rule === 'summary-missing').map((f) => f.severity)], [true, ['warning']]);
      assert.ok(!rulesOf('wiki/a.md', bare.replace('## Context', `${SUMMARY}\n\n## Context`)).includes('summary-missing'));
    }
    assert.deepEqual(rulesOf('wiki-meta/journal.md', '# T\n\n## A\n'), []);
  });
  test('nothing of the page comes back in the warning', () => {
    const [finding] = checkWrittenPage({ path: 'wiki/a.md', content: '# Planted sentence\n\n## Another planted one\n' }).findings;
    assert.doesNotMatch(finding.detail, /planted/i);
  });
  test('the rule is told as it is checked', () => {
    assert.match(EVERY_PAGE_CONTRACT.rule, /under its title and before the first section/);
    assert.ok(Object.isFrozen(EVERY_PAGE_CONTRACT));
  });
});

test('a summary beside links, a hidden text or a table is still one', () => {
  for (const beside of ['[A title](https://example.org/a_(b))', '%% hidden %%', 'a | b\n--- | ---\nc | d', '[unclosed', '(unclosed [link](']) {
    assert.ok(opensWithSummary(`# T\n\n${beside}\n\n${SUMMARY}\n\n## A\n`), beside);
  }
});

for (const [what, line] of [['brackets that never close', (n) => '[]('.repeat(n)], ['dashes that rule no table', (n) => `|${'-'.repeat(3 * n)}x`]]) test(`a line of ${what} is read once`, () => {
  const time = (n) => { const text = `# T\n\n${line(n)}\n`; const from = process.hrtime.bigint(); opensWithSummary(text); return Number(process.hrtime.bigint() - from) / 1e6; };
  time(4000);
  const best = (n) => Math.min(...Array.from({ length: 5 }, () => time(n)));
  const [small, large] = [best(8000), best(64000)];
  assert.ok(large < small * 24, `8 times the text took ${(large / small).toFixed(1)} times as long`);
});

test('a page of thousands of sections is read once', () => {
  const page = (n) => `# T\n\n${`## English version\n\n${SUMMARY}\n\n`.repeat(n)}`;
  const time = (n) => { const text = page(n); const from = process.hrtime.bigint(); assert.ok(opensWithSummary(text)); return Number(process.hrtime.bigint() - from) / 1e6; };
  time(2000);
  const best = (n) => Math.min(...Array.from({ length: 5 }, () => time(n)));
  const [small, large] = [best(2000), best(16000)];
  assert.ok(large < small * 24, `8 times the text took ${(large / small).toFixed(1)} times as long`);
});
