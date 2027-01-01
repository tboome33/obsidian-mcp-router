/**
 * The memory panel as ONE page, for an application that shows MCP panels.
 *
 * The panel server hands it over (`resources/read`). It holds everything it
 * needs: the shared logic (helpers/memory-view.mjs), the shared colours and brain
 * (helpers/memory-look.mjs), the drawing (client.mjs), its look and the texts of both languages. It holds nothing about the project
 * or its vaults: those come later, from the server's own readings. It may load
 * nothing and contact nobody, and the page says so itself.
 */

import fs from 'node:fs';
import { createHash } from 'node:crypto';

export const PAGE_TYPE = 'text/html;profile=mcp-app';

/** The languages the page can speak; any other is given English. */
export const PAGE_LANGUAGES = Object.freeze(['fr', 'en']);

/** Of the panel's texts, those the shared logic and this page can ask for. */
const isPageText = (key) => /^(?:memory\.|mode\.|primary\.|add\.(?:search|filter|noMatch)$|link\.(?:local|remote)Short$|convention\.|config\.enrich\.(?:title|label\.)|config\.conventions\.reading$|hook\.|hidden\.locked$|nav\.workspace$|link\.retry$)/.test(key);

const source = (name) => fs.readFileSync(new URL(name, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const hashOf = (text) => createHash('sha256').update(text).digest('base64');
const plain = (name) => source(name).replace(/^export /gm, '');

const textsOf = (language) => Object.fromEntries(
  Object.entries(JSON.parse(source(`../../locales/${language}.json`))).filter(([key]) => isPageText(key)),
);

/** The panel's words in one of the page's languages, for a question asked outside the page. */
export function pageWords(language) {
  const texts = textsOf(PAGE_LANGUAGES.includes(language) ? language : 'en');
  return (key, vars = {}) => String(texts[key] ?? key).replace(/\{(\w+)\}/g, (all, name) => (Object.hasOwn(vars, name) ? String(vars[name]) : all));
}

function build() {
  const texts = JSON.stringify(Object.fromEntries(PAGE_LANGUAGES.map((l) => [l, textsOf(l)]))).replace(/</g, '\\u003c');
  const script = `'use strict';\n${plain('../helpers/memory-view.mjs')}\n${plain('../helpers/memory-look.mjs')}\n${plain('./client.mjs')}\nstart(window, { memoryView, isLinkPast, questionOf, madeIn, tabInSight, memoryOf, describedAs, proposedIn, movedBy, ticked, leftTicked, cardAfter, cardsThatFit, libraryDrawing, tableDrawing, pencilDrawing, githubDrawing, switchDrawing, lockDrawing, legendColor, texts: ${texts} });\n`;
  const style = source('./page.css');
  if (/<\/script|<!--/i.test(script) || /<\/style/i.test(style)) throw new Error('memory page: a source would end its own element.');
  const policy = `default-src 'none'; script-src 'sha256-${hashOf(script)}'; style-src 'sha256-${hashOf(style)}'; connect-src 'none'; base-uri 'none'; form-action 'none'`;
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${policy}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Memory</title><style>${style}</style></head><body>
<header><p><span id="project-title"></span> <strong id="project-name"></strong></p><div id="heading"><h1 id="title"></h1><button id="brain-toggle" type="button" hidden></button><button id="workspace-open" type="button"></button></div></header>
<section id="brain" hidden></section>
<nav id="tabs"></nav>
<div id="pages" class="row" hidden></div>
<main id="screen" tabindex="-1"></main>
<p id="said" role="status"></p>
<div id="tip" aria-hidden="true" hidden></div>
<script>${script}</script></body></html>
`;
  // Named after its content: an application that kept an older page asks for the new one.
  const uri = `ui://obsidian-mcp-router/memory-${createHash('sha256').update(html).digest('hex').slice(0, 16)}.html`;
  return Object.freeze({ html, uri });
}

let built = null;

/** The page and its address, built once. */
export function memoryPage() {
  built ??= build();
  return built;
}
