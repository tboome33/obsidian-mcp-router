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

/** A line without what stands between brackets, nor the address that follows: a link, a picture, a callout's kind. Read once, whatever is in it. */
function outOfBrackets(line) {
  const closes = new Map();
  const open = [];
  for (let i = 0; i < line.length; i += 1) {
    if (line[i] === '(') open.push(i);
    else if (line[i] === ')' && open.length > 0) closes.set(open.pop(), i);
  }
  const kept = [];
  const starts = [];
  for (let i = 0; i < line.length; i += 1) {
    if (line[i] === '[') starts.push(kept.length);
    if (line[i] === ']' && starts.length > 0) {
      kept.length = starts.pop();
      i = closes.get(i + 1) ?? i;
    } else kept.push(line[i]);
  }
  return kept.join('');
}

/** The letters of a line of plain prose, its links left out; none for a list, a table, an image or a link's address. */
function lettersOf(raw) {
  const line = raw.replace(/^\s*(?:>\s*)+/, '').trim();
  if (/^(?:[-*+]\s|\d+[.)]\s|\||!\[|\[[^\][]*\]:)/.test(line)) return 0;
  const said = outOfBrackets(line).replace(/https?:\/\/[^\s<>]+/g, '').replace(/<[^<>]*>/g, '');
  // One sign of Chinese, Japanese or Korean says about what three letters do.
  const dense = said.match(/[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}]/gu) ?? [];
  return (said.match(/\p{L}/gu) ?? []).length + 2 * dense.length;
}

/** The line under a table's headings, which makes a table of the lines around it. */
const isTableRule = (line) => line.includes('|') && line.includes('-') && /^[\s|:-]+$/.test(line);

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
  // Obsidian shows nothing of what stands between two `%%`, on one line or over several.
  let isHidden = false;
  let isTable = false;
  let last = 0;
  for (const { line, lineNo, kind } of classifyLines(content)) {
    if (titles.has(lineNo)) {
      if (letters !== null && letters < LEAST_LETTERS) return false;
      letters = isStart.has(lineNo) ? 0 : null;
      isTable = false;
      last = 0;
    } else if (letters !== null && kind === 'prose') {
      const shown = line.split('%%').filter((_, at) => { if (at > 0) isHidden = !isHidden; return !isHidden; }).join('');
      if (isTableRule(shown)) { letters -= last; isTable = true; }
      if (shown.trim() === '') isTable = false;
      last = isTable ? 0 : lettersOf(shown);
      letters += last;
    }
  }
  return letters === null || letters >= LEAST_LETTERS;
}
