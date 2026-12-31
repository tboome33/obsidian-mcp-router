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

/** The letters of a line of plain prose; none for a list, a table, an image, or a line made of links alone. */
function lettersOf(raw) {
  const line = raw.replace(/^\s*(?:>\s*)+/, '').replace(/^\[![^\]]*\][+-]?\s*/, '').trim();
  if (/^(?:[-*+]\s|\d+[.)]\s|\||!\[|%%)/.test(line)) return 0;
  const besidesLinks = line.replace(/!?\[\[[^\]]*\]\]/g, '').replace(/!?\[[^\]]*\]\([^)]*\)/g, '');
  if (!/\p{L}/u.test(besidesLinks)) return 0;
  // One sign of Chinese, Japanese or Korean says about what three letters do.
  const dense = line.match(/[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}]/gu) ?? [];
  return (line.match(/\p{L}/gu) ?? []).length + 2 * dense.length;
}

/**
 * Does this page open with prose, before its first section? The headings
 * stepped over are the page's own title and those that open a language.
 *
 * @param {string} content the whole page, frontmatter included
 */
export function opensWithSummary(content) {
  const headings = scanHeadings(content);
  const isOpening = (h, i) => (i === 0 && h.level === 1) || languageOfHeading(h.text) !== null;
  const firstSection = headings.find((h, i) => !isOpening(h, i));
  const titles = new Set(headings.map((h) => h.line));
  let letters = 0;
  for (const { line, lineNo, kind } of classifyLines(content)) {
    if (firstSection && lineNo >= firstSection.line) break;
    if (kind === 'prose' && !titles.has(lineNo)) letters += lettersOf(line);
    if (letters >= LEAST_LETTERS) return true;
  }
  return false;
}
