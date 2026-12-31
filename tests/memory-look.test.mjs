/**
 * The memory panel's shared look (src/helpers/memory-look.mjs): one place for
 * its colours and its library, whatever application draws it. Invented names.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseHTML } from 'linkedom';

import { BOOK_COLORS, LIFT, LOOK_COLORS, PICTURE_MOST, legendColor, libraryDrawing, libraryPicture, pictureOf, tableDrawing, withBubbles } from '../src/helpers/memory-look.mjs';

const css = fs.readFileSync(new URL('../src/memory-page/page.css', import.meta.url), 'utf8');
const book = (name, more = {}) => ({ name, tier: 'writable', pages: 100, tab: 'secondary', tip: [name, 'Une description.'], ...more });
const library = (more = {}) => ({ project: 'Projet Comète', primary: book('comete', { tab: 'main' }), secondaries: [], family: null, shelves: [[], [], []], more: '+ {count} autres', hooks: 'Hooks', ...more });
const parse = (drawing) => parseHTML(`<html><body>${pictureOf(drawing)}</body></html>`).document;
const booksOf = (doc) => [...doc.querySelectorAll('.book')];
const nameOf = (node) => node.getAttribute('data-tip').split('\n')[0];
const number = (node, name) => Number(node.getAttribute(name));

test('the page writes the shared colours, light then dark', () => {
  for (const name of ['accent', 'tile', 'edge', 'line']) {
    const [light, dark] = LOOK_COLORS[name];
    assert.ok(css.includes(`--${name}: light-dark(${light}, ${dark});`), name);
  }
});

test('the page moves a book under the pointer as Claude\'s picture does, and not where movement is refused', () => {
  const plain = (text) => text.replace(/\s+/g, '').replace(/;}/g, '}');
  for (const [on, said] of LIFT) assert.ok(plain(css).includes(plain(`#brain ${on}{${said}}`)), on);
  const still = 'prefers-reduced-motion:reduce){#brain.book{transition:none}}';
  assert.ok(plain(css).includes(still));
  const svg = plain(pictureOf(withBubbles(libraryDrawing(library()))));
  assert.ok(svg.includes(still.replace('#brain', '')) && svg.includes('transform:scale(1.1)'));
});

test('a name is written as large as its room allows, never under a size that can be read, and is cut past it', () => {
  const written = (name, at) => {
    const doc = parse(libraryDrawing(library(at === 'shelf' ? { shelves: [[book(name, { pages: 400 })], [], []] } : { secondaries: [book(name)] })));
    const text = booksOf(doc).find((n) => nameOf(n) === name).querySelector('text');
    return [text.textContent, number(text, 'font-size')];
  };
  for (const [at, most, least] of [['shelf', 14, 11.5], ['pile', 15, 12]]) {
    assert.deepEqual(written('notes', at), ['notes', most]);
    const [said, size] = written('un-nom-vraiment-beaucoup-trop-long', at);
    assert.ok(said.endsWith('…') && said.length > 9, said);
    assert.equal(size, least);
  }
  assert.equal(written('cuisine-pro', 'shelf')[0], 'cuisine-pro');
  assert.ok(written('MMMMMMMMMMMMMMMM', 'shelf')[0].length < 9, 'wide letters take more room');
});

test('a book has the colour of its rights, the same as in the legend; the archives have their own', () => {
  const colorOf = (doc, name) => booksOf(doc).find((n) => nameOf(n) === name).querySelector('.edge').getAttribute('fill');
  const secondaries = ['writable', 'soft', 'locked', null].map((tier) => book(String(tier), { tier }));
  const doc = parse(libraryDrawing(library({ secondaries, family: book('Family', { isFamily: true }), shelves: [[book('proche', { tier: 'locked' })], [], [book('oublié', { tier: 'locked' })]] })));
  assert.deepEqual(['writable', 'soft', 'locked', 'null', 'Family', 'proche', 'oublié'].map((n) => colorOf(doc, n)),
    [...['writable', 'soft', 'locked', 'none', 'family', 'locked', 'archive'].map(legendColor)]);
  assert.equal(new Set(Object.values(BOOK_COLORS)).size, Object.keys(BOOK_COLORS).length);
});

test('the open book bears the primary\'s name, the table\'s edge the project\'s; a book out leaves its place', () => {
  for (const draw of [libraryDrawing, tableDrawing]) {
    const doc = parse(draw(library()));
    assert.equal(booksOf(doc)[0].querySelector('text').textContent, 'comete');
    assert.ok([...doc.querySelectorAll('svg > text, svg > g > text')].some((n) => n.textContent === 'Projet Comète'), draw.name);
  }
  const doc = parse(libraryDrawing(library({ shelves: [[{ isOut: true, pages: 100 }, book('autre')], [], []] })));
  assert.equal(doc.querySelectorAll('rect[stroke-dasharray]').length, 1);
  assert.equal(booksOf(doc).length, 2, 'a place is no book');
});

test('a bigger vault is a thicker book, and forty of them still hold on their shelf', () => {
  const doc = parse(libraryDrawing(library({ shelves: [[book('petit', { pages: 5 }), book('gros', { pages: 900 })], [], []] })));
  const width = (name) => number(booksOf(doc).find((n) => nameOf(n) === name).querySelector('rect'), 'width');
  assert.ok(width('gros') > width('petit') + 10);
  for (const at of [0, 1, 2]) {
    const shelves = [[], [], []];
    shelves[at] = Array.from({ length: 40 }, (_, i) => book(`v${i}`, { pages: 2000 }));
    const rects = booksOf(parse(libraryDrawing(library({ shelves })))).slice(0, 40).map((n) => n.querySelector('rect'));
    const [left, right] = [Math.min(...rects.map((r) => number(r, 'x'))), Math.max(...rects.map((r) => number(r, 'x') + number(r, 'width')))];
    assert.ok(left >= [116, 168, 246][at] - 1 && right <= [676, 622, 552][at] + 1, `${left}–${right}`);
  }
});

test('a pile shows five books at most: past them, the last says how many there are and leads to their tab', () => {
  const secondaries = Array.from({ length: 9 }, (_, i) => book(`v${i}`));
  for (const [draw, family] of [[libraryDrawing, null], [tableDrawing, null], [tableDrawing, book('Family', { isFamily: true, tab: 'family' })]]) {
    const piled = booksOf(parse(draw(library({ secondaries, family })))).filter((n) => n.getAttribute('data-tab') !== 'main');
    assert.equal(piled.length, 5);
    const more = piled.find((n) => /^\+ /.test(n.querySelector('text').textContent));
    const shown = piled.filter((n) => /^v\d$/.test(nameOf(n)) && n !== more).length;
    assert.equal(more.querySelector('text').textContent, `+ ${9 - shown} autres`);
    assert.equal(more.getAttribute('data-tip').split('\n').length, 9 - shown);
    assert.equal(more.getAttribute('data-tab'), 'secondary');
  }
});

test('the narrow drawing has no brain and no shelf vault', () => {
  const doc = parse(tableDrawing(library({ secondaries: [book('deux')], shelves: [[book('trois')], [], []] })));
  assert.deepEqual(booksOf(doc).map(nameOf).sort(), ['comete', 'deux']);
  assert.equal(doc.querySelector('clipPath'), null);
});

test('a vault\'s name goes in as text, never as markup', () => {
  const svg = pictureOf(withBubbles(libraryDrawing(library({ primary: book('<a "b">&') }))));
  assert.ok(svg.includes('&lt;a &quot;b&quot;&gt;&amp;'));
  assert.ok(!svg.includes('<a '));
});

test('with its bubbles: one for each book, inside the picture, shown by the pointer or the keyboard, and no script', () => {
  const long = 'Une description assez longue pour tenir sur plusieurs lignes, avec unmotinterminablequineseraitpascoupésansaide'.padEnd(200, ' mot');
  for (const [draw, min] of [[libraryDrawing, 5], [tableDrawing, 2]]) {
    const drawing = withBubbles(draw(library({ secondaries: [book('deux', { tip: ['deux', long] })], shelves: [[book('trois')], [book('quatre', { tip: ['quatre', long] })], [book('cinq', { tip: ['cinq', long] })]] })));
    const svg = pictureOf(drawing);
    assert.ok(svg.length < 131072 && !/<script|onmouse|href/i.test(svg));
    const doc = parse(drawing);
    const books = booksOf(doc);
    const tips = [...doc.querySelectorAll('.tip')];
    assert.ok(books.length >= min);
    assert.equal(tips.length, books.length);
    const [x, y, wide, high] = drawing[1].viewBox.split(' ').map(Number);
    books.forEach((one, i) => {
      assert.ok(one.classList.contains(`b${i + 1}`) && tips[i].classList.contains(`t${i + 1}`));
      assert.equal([...tips[i].querySelectorAll('text')].map((n) => n.textContent).join('').replace(/\s/g, ''), one.getAttribute('data-tip').replace(/\s/g, ''), 'nothing of it is lost');
      const box = tips[i].querySelector('rect');
      assert.ok(number(box, 'x') >= x && number(box, 'x') + number(box, 'width') <= x + wide, 'inside, left and right');
      assert.ok(number(box, 'y') >= y && number(box, 'y') + number(box, 'height') <= y + high, `${nameOf(one)} inside, top and bottom`);
      const [top, foot] = [number(one, 'data-top'), number(one, 'data-foot')];
      const [first, last] = [number(box, 'y'), number(box, 'y') + number(box, 'height')];
      assert.ok(last <= top || first >= foot || top - (last - first) - 12 < y + 2, `${nameOf(one)} is not under its own bubble while there is room`);
      assert.ok(svg.includes(`.b${i + 1}:is(:hover,:focus-visible)) .t${i + 1}{visibility:visible}`));
    });
  }
});

test('a bubble holds in the picture, however little room there is: its name and its last line stay', () => {
  const words = Array.from({ length: 8 }, () => 'x'.repeat(22)).join(' ');
  const cases = [['comete', words, 'Écriture automatique', 'Lu hier'], ['comete', ...Array.from({ length: 30 }, (_, i) => `v${i}`)]];
  for (const tip of cases) {
    const drawing = withBubbles(tableDrawing(library({ primary: book('comete', { tab: 'main', tip }) })));
    const [, y, , high] = drawing[1].viewBox.split(' ').map(Number);
    const bubble = parse(drawing).querySelector('.tip');
    const box = bubble.querySelector('rect');
    assert.ok(number(box, 'y') >= y && number(box, 'y') + number(box, 'height') <= y + high);
    const lines = [...bubble.querySelectorAll('text')].map((n) => n.textContent);
    assert.equal(lines[0], 'comete');
    assert.ok(lines.some((l) => l.endsWith('…')), 'what is left out is told');
    if (tip.length === 4) assert.equal(lines.at(-1), 'Lu hier');
  }
});

test('past forty books, the last of a shelf says how many others there are', () => {
  const doc = parse(libraryDrawing(library({ shelves: [[], Array.from({ length: 70 }, (_, i) => book(`v${i}`)), []] })));
  const names = booksOf(doc).map(nameOf).filter((n) => n !== 'comete');
  assert.deepEqual([names.length, names[38], names[39]], [40, 'v38', '+ 31 autres']);
  const withFamily = booksOf(parse(libraryDrawing(library({ shelves: [[...Array.from({ length: 40 }, (_, i) => book(`v${i}`)), book('Family', { isFamily: true })], [], []] })))).map(nameOf);
  assert.deepEqual(withFamily.slice(-4), ['v37', '+ 2 autres', 'Family', 'comete'].slice(0, 4));
});

test('with many vaults the picture is still one Claude draws: its bubbles say less', () => {
  const many = (count, line) => library({ shelves: [0, 1, 2].map((s) => Array.from({ length: count }, (_, i) => book(`v${s}-${i}`, { tip: [`v${s}-${i}`, line, 'Lu hier'] }))) });
  for (const isWide of [true, false]) {
    const small = libraryPicture(many(2, 'd'.repeat(200)), isWide);
    assert.equal(small.source, pictureOf(withBubbles((isWide ? libraryDrawing : tableDrawing)(many(2, 'd'.repeat(200))))), 'whole while there is room');
    assert.ok(small.width > 0 && small.height > 0);
  }
  for (const line of ['d'.repeat(200), '&'.repeat(200)]) {
    const { source } = libraryPicture(many(60, line), true);
    assert.ok(source.length < PICTURE_MOST, String(source.length));
    assert.ok(source.includes('v0-0') && source.includes('class="tip t1"'));
  }
  assert.ok(pictureOf(withBubbles(libraryDrawing(many(60, '&'.repeat(200))))).length > PICTURE_MOST, 'the case is a real one');
});
