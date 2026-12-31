/**
 * The one convention that is not chosen: every page of a wiki opens with a
 * short summary.
 *
 * A vault has two kinds of readers, people and agents. The summary serves both:
 * a person knows at once what the page holds, an agent knows whether to read on.
 * It is in force in every vault, so it is in no conventions file and is neither
 * installed nor removed: `get_vault_rules` and the brief of the first write
 * state it, and the page checks look for it on each page written.
 *
 * It is not `description:`. That one sentence sits in the frontmatter, for the
 * indexes; the summary is read on the page itself.
 *
 * NEVER BLOCKING, and no page is rewritten for it: an older page is told of when
 * it is written again. Pure, no I/O.
 */
import { isExemptFromLanguageChecks, languageOfHeading } from './convention-languages.mjs';
import { classifyLines, scanHeadings } from './markdown-headings.mjs';

export const PAGE_SUMMARY_ID = 'page-summary';

/** What a writer is told, in the brief and by `get_vault_rules` alike. */
export const EVERY_PAGE_CONTRACT = Object.freeze({
  id: PAGE_SUMMARY_ID,
  scope: 'every page under wiki/, in every vault — it cannot be switched off; navigation files (index, catalog, journal, hot, overview) are exempt',
  rule: 'Open the page with a short summary, right under its title and before the first section: two to four plain sentences saying what the page concludes and what the reader will find in it. Write it for a person who has read nothing else. In a page with one section per language, open each language section with it.',
  notThis: 'not the `description:` of the frontmatter (one sentence, for the indexes), not a list of links, not a table of contents',
  existingPages: 'add the summary when you change the page; never rewrite pages in bulk for it',
});

/** Fewer letters than this is a label or a date, not a summary. */
const LEAST_LETTERS = 20;

/** Is this file one of the pages the rule speaks of? */
export function needsSummary(path) {
  const at = String(path ?? '').replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase();
  return at.startsWith('wiki/') && at.endsWith('.md') && !at.endsWith('.excalidraw.md') && !isExemptFromLanguageChecks(at);
}

/** The letters of a line of plain prose, its links left out; none for a list, a table or an image. */
function lettersOf(raw) {
  const line = raw.replace(/^\s*(?:>\s*)+/, '').replace(/^\[![^\][]*\][+-]?\s*/, '').trim();
  if (/^(?:[-*+]\s|\d+[.)]\s|\||!\[|%%)/.test(line)) return 0;
  const said = line.replace(/!?\[\[[^\][]*\]\]/g, '').replace(/!?\[[^\][]*\](?:\((?:[^()]|\([^()]*\))*\)|\[[^\][]*\])/g, '').replace(/https?:\/\/[^\s<>]+/g, '');
  // One sign of Chinese, Japanese or Korean says about what three letters do.
  const dense = said.match(/[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}]/gu) ?? [];
  return (said.match(/\p{L}/gu) ?? []).length + 2 * dense.length;
}

/**
 * Does this page open with prose, before its first section? A page that holds
 * one section per language opens each of them with it.
 *
 * @param {string} content the whole page, frontmatter included
 */
export function opensWithSummary(content) {
  const headings = scanHeadings(content);
  const isLanguage = (h) => languageOfHeading(h.text) !== null;
  const isTitle = headings[0]?.level === 1 && !isLanguage(headings[0]);
  const first = headings[isTitle ? 1 : 0];
  const starts = first && isLanguage(first) ? headings.filter((h) => h.level === first.level && isLanguage(h)).map((h) => h.line) : [isTitle ? headings[0].line : 0];
  // Read once from top to bottom: each heading closes what stands above it.
  const isStart = new Set(starts);
  const titles = new Set(headings.map((h) => h.line));
  let letters = isStart.has(0) ? 0 : null;
  for (const { line, lineNo, kind } of classifyLines(content)) {
    if (titles.has(lineNo)) {
      if (letters !== null && letters < LEAST_LETTERS) return false;
      letters = isStart.has(lineNo) ? 0 : null;
    } else if (letters !== null && kind === 'prose') letters += lettersOf(line);
  }
  return letters === null || letters >= LEAST_LETTERS;
}
