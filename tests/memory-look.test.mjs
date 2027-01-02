/**
 * The memory panel's shared look (src/helpers/memory-look.mjs): one place for
 * its colours and its library, whatever application draws it. Invented names.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseHTML } from 'linkedom';

import { BOOK_COLORS, LIFT, LOOK_COLORS, PICTURE_MOST, ZOOM, ZOOM_MOST, legendColor, libraryDrawing, libraryPicture, pictureOf, tableDrawing, withBubbles } from '../src/helpers/memory-look.mjs';

const css = fs.readFileSync(new URL('../src/memory-page/page.css', import.meta.url), 'utf8');
const book = (name, more = {}) => ({ name, tier: 'writable', pages: 100, tab: 'secondary', tip: [name, 'Une description.'], ...more });
const library = (more = {}) => ({ project: 'Projet Comète', names: { primary: 'Vault principal', secondaries: 'Vaults secondaires', withFamily: 'Vaults secondaires et Family' }, primary: book('comete', { tab: 'main' }), secondaries: [], family: null, shelves: [[], [], []], more: '+ {count} autres', hooks: 'Hooks', ...more });
const parse = (drawing) => parseHTML(`<html><body>${pictureOf(drawing)}</body></html>`).document;
const booksOf = (doc) => [...doc.querySelectorAll('.book')];
const nameOf = (node) => node.getAttribute('data-tip').split('\n')[0];
const number = (node, name) => Number(node.getAttribute(name));

test('the page writes the shared colours, light then dark', () => {
  for (const name of ['accent', 'quiet', 'edge', 'line', 'wash', 'frame', 'dull', 'cta']) {
    const [light, dark] = LOOK_COLORS[name];
    assert.ok(css.includes(`--${name}: light-dark(${light}, ${dark});`), name);
  }
});

test('the page moves a book under the pointer as Claude\'s picture does, and not where movement is refused', () => {
  const plain = (text) => text.replace(/\s+/g, '').replace(/;}/g, '}').replace(/#brain/g, '');
  for (const [on, said] of [...LIFT, ...ZOOM]) assert.ok(plain(css).includes(plain(`${on}{${said}}`)), on);
  // And the other way round: a rule kept in one place only is a difference between the applications.
  assert.equal(css.split('\n').filter((line) => /^#brain .*\.(?:book|more|zoom|pile)\b/.test(line)).length, LIFT.length + ZOOM.length);
  assert.ok(plain(css).includes('prefers-reduced-motion:reduce){:is(.book,.zoom){transition:none}}'));
  const svg = plain(pictureOf(withBubbles(libraryDrawing(library()))));
  assert.ok(svg.includes('prefers-reduced-motion:reduce){.book,.zoom{transition:none}}') && svg.includes('transform:scale(1.1)'));
});

test('a name is written as large as its room allows, never under a size that can be read, and is cut past it', () => {
  const written = (name, at) => {
    const doc = parse(libraryDrawing(library(at === 'shelf' ? { shelves: [[book(name, { pages: 400 })], [], []] } : { secondaries: [book(name)] })));
    const text = booksOf(doc).find((n) => nameOf(n) === name).querySelector('text');
    return [text.textContent, number(text, 'font-size')];
  };
  for (const [at, most, least] of [['shelf', 18, 11.5], ['pile', 17, 12]]) {
    assert.deepEqual(written('notes', at), ['notes', most]);
    const [said, size] = written('un-nom-vraiment-beaucoup-trop-long-pour-un-livre', at);
    assert.ok(said.endsWith('…') && said.length > 9, said);
    assert.equal(size, least);
  }
  assert.equal(written('Documentation technique', 'shelf')[0], 'Documentation technique');
  assert.ok(written('MMMMMMMMMMMMMMMMMMMMMM', 'shelf')[0].length < 18, 'wide letters take more room');
});

test('a book has the colour of its rights, the same as in the legend, in the archives too', () => {
  const colorOf = (doc, name) => booksOf(doc).find((n) => nameOf(n) === name).querySelector('.edge').getAttribute('fill');
  const secondaries = ['writable', 'soft', 'locked', null].map((tier) => book(String(tier), { tier }));
  const doc = parse(libraryDrawing(library({ secondaries, family: book('Family', { isFamily: true }), shelves: [[book('proche', { tier: 'locked' })], [], [book('oublié', { tier: 'locked' })]] })));
  assert.deepEqual(['writable', 'soft', 'locked', 'null', 'Family', 'proche', 'oublié'].map((n) => colorOf(doc, n)),
    [...['writable', 'soft', 'locked', 'none', 'family', 'locked', 'locked'].map(legendColor)]);
  assert.equal(new Set(Object.values(BOOK_COLORS)).size, Object.keys(BOOK_COLORS).length);
});

test('the open book bears the primary\'s name, the table\'s edge the project\'s', () => {
  for (const draw of [libraryDrawing, tableDrawing]) {
    const doc = parse(draw(library()));
    assert.equal(booksOf(doc)[0].querySelector('text').textContent, 'comete');
    assert.ok([...doc.querySelectorAll('svg > text, svg > g > text')].some((n) => n.textContent === 'Projet Comète'), draw.name);
  }
});

const boxOf = (node) => { const r = node.querySelector('rect'); return ['x', 'y', 'width', 'height'].map((k) => number(r, k)); };
const TIERS = ['writable', 'soft', 'locked', null];

test('the words above the open book and above the pile say which is the primary and which are the secondaries, and only where there are some', () => {
  const wordsOf = (d) => [...d.querySelectorAll('text')].map((n) => n.textContent).filter((said) => said.startsWith('Vault'));
  const two = [book('jardin'), book('cave')];
  const home = book('Family', { isFamily: true });
  const all = (given) => [libraryDrawing(library(given)), tableDrawing(library(given))].map(parse);
  assert.deepEqual(all({ secondaries: two }).map((d) => wordsOf(d).sort()), [['Vault principal', 'Vaults secondaires'], ['Vault principal', 'Vaults secondaires']]);
  assert.deepEqual(all({}).map(wordsOf), [['Vault principal'], ['Vault principal']]);
  assert.deepEqual(all({ primary: null, secondaries: two }).map(wordsOf), [['Vaults secondaires'], ['Vaults secondaires']]);
  // The family's book lies on the pile of the narrow drawing alone, whose words say so; by itself it says who it is.
  assert.deepEqual(all({ secondaries: two, family: home }).map((d) => wordsOf(d).at(-1) && wordsOf(d).some((said) => /et Family/.test(said))), [false, true]);
  assert.deepEqual(all({ family: home }).map(wordsOf), [['Vault principal'], ['Vault principal']]);
  // Never on a book, nor out of the picture, however high the pile.
  for (const d of all({ secondaries: Array.from({ length: 12 }, (_, i) => book(`v${i}`, { pages: 3000 })), family: home })) {
    const svg = d.querySelector('svg').getAttribute('viewBox').split(' ').map(Number);
    const label = [...d.querySelectorAll('text')].find((n) => n.textContent.startsWith('Vaults secondaires'));
    const tops = booksOf(d).filter((n) => /^v\d/.test(nameOf(n))).map((n) => number(n, 'data-top'));
    assert.ok(number(label, 'y') < Math.min(...tops) && number(label, 'y') - number(label, 'font-size') > svg[1], `${number(label, 'y')} ${tops}`);
  }
});

test('a shelf holds three piles by right, always in the same order; a vault no project uses is with those only read', () => {
  const doc = parse(libraryDrawing(library({ shelves: [['locked', null, 'soft', 'writable'].map((tier) => book(String(tier), { tier })), [book('seul', { tier: 'locked' })], []] })));
  const x = (name) => boxOf(booksOf(doc).find((n) => nameOf(n) === name))[0];
  assert.ok(x('writable') + 150 < x('soft') && x('soft') + 150 < x('locked'));
  assert.ok(Math.abs(x('null') - x('locked')) < 10);
  assert.ok(x('seul') > 450, 'an empty pile keeps its place');
});

test('a bigger vault is a thicker book, under the others, and a full pile holds between its shelf and the one above', () => {
  const doc = parse(libraryDrawing(library({ shelves: [[book('petit', { pages: 5 }), book('gros', { pages: 1400 })], [], []] })));
  const [small, big] = ['petit', 'gros'].map((name) => boxOf(booksOf(doc).find((n) => nameOf(n) === name)));
  assert.ok(big[3] > small[3] + 5 && big[1] > small[1]);
  for (const at of [0, 1, 2]) {
    const shelves = [[], [], []];
    shelves[at] = TIERS.flatMap((tier) => Array.from({ length: 9 }, (_, i) => book(`v${i}`, { tier, pages: 2000 })));
    const full = parse(libraryDrawing(library({ shelves })));
    const boxes = [...full.querySelectorAll('g[clip-path] > .book:not([data-tab="main"]), .more')].map(boxOf);
    assert.equal(boxes.length, 12);
    for (const [x, y, width, height] of boxes) {
      assert.ok(x >= [104, 132, 190][at] - 1 && x + width <= [750, 738, 652][at] + 1, `${x}–${x + width}`);
      assert.ok(y >= [326, 204, 85][at] && y + height <= [444, 322, 200][at] + 1 && height > 22, `${y}–${y + height}`);
    }
  }
});

test('four books are all there; past them, the last line of the pile says how many others there are, and enlarges it with all of them', () => {
  const draw = (count, more = []) => parse(libraryDrawing(library({ shelves: [[], [...Array.from({ length: count }, (_, i) => book(`v${i}`, { tier: 'locked' })), ...more], []] })));
  assert.deepEqual([draw(4).querySelectorAll('.more, .zoom').length, booksOf(draw(4)).length], [0, 5]);
  const saidOf = (d) => [...d.querySelectorAll('g[clip-path] > text')].map((n) => n.textContent).find((said) => said.startsWith('+ '));
  const doc = draw(5);
  const more = doc.querySelector('.more');
  assert.deepEqual([more.getAttribute('class'), saidOf(doc), more.getAttribute('aria-label')], ['more m5', '+ 2 autres', '+ 2 autres, v3, v4']);
  const zoom = doc.querySelector('.zoom');
  // Right after what shows it, for the keyboard; a press between two books keeps it open too.
  assert.equal(more.nextElementSibling, zoom);
  assert.equal(zoom.getAttribute('tabindex'), '-1');
  assert.equal(doc.querySelector('svg').lastElementChild, zoom.parentElement, 'over everything else');
  assert.deepEqual([...zoom.querySelectorAll('.book')].map(nameOf), ['v0', 'v1', 'v2', 'v3', 'v4']);
  // The family's is shown whatever its place: it is the way to its tab.
  const family = draw(9, [book('Family', { isFamily: true, tier: null, tab: 'family' })]);
  assert.ok([...family.querySelectorAll('g[clip-path] > .book')].some((n) => nameOf(n) === 'Family'));
  assert.equal(saidOf(family), '+ 7 autres');
});

test('an enlarged pile holds in the picture, over the line it comes from, and says what it leaves out', () => {
  for (const at of [0, 1, 2]) for (const tier of ['writable', 'soft', 'locked']) for (const count of [5, 9, 25, ZOOM_MOST, 60]) {
    const shelves = [[], [], []];
    shelves[at] = Array.from({ length: count }, (_, i) => book(`v${i}`, { tier }));
    const drawing = libraryDrawing(library({ shelves }));
    const doc = parse(drawing);
    const [x0, y0, wide, high] = drawing[1].viewBox.split(' ').map(Number);
    const [x, y, width, height] = boxOf(doc.querySelector('.zoom'));
    assert.ok(x >= x0 && y >= y0 && x + width <= x0 + wide && y + height <= y0 + high, `${count} at ${at}`);
    const [mx, my, mw, mh] = boxOf(doc.querySelector('.more'));
    assert.ok(x < mx + mw / 2 && mx + mw / 2 < x + width && y < my + mh / 2 && my + mh / 2 < y + height, 'the pointer is already on it');
    const books = [...doc.querySelectorAll('.zoom .book')].map(boxOf);
    for (const [bx, by, bw, bh] of books) assert.ok(bx >= x && by >= y && bx + bw <= x + width && by + bh <= y + height);
    assert.equal(books.length, count > ZOOM_MOST ? ZOOM_MOST - 1 : count);
    const left = [...doc.querySelectorAll('.zoom > text')].map((n) => n.textContent);
    assert.deepEqual(left, count > ZOOM_MOST ? [`+ ${count - ZOOM_MOST + 1} autres`] : []);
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
  // What no XML may hold would have the whole picture refused; a character made of two halves stays.
  assert.equal(pictureOf(['text', { x: 'a\uD83D' }, 'b\uFFFF\u0001\uDE00 😀 é']), '<text x="a\uFFFD">b\uFFFD\uFFFD\uFFFD 😀 é</text>');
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

test('thousands of vaults with endless names never make the picture go away', () => {
  const name = (s, i) => `${'collection-de-notes-de-projet-'.repeat(6)}${s}-${i}`;
  // Written in the picture, a sign may take six letters.
  for (const start of ['', '&'.repeat(45), '"'.repeat(45)]) {
    const of = (s, i, more = {}) => book(`${start}${name(s, i)}`, { tip: [`${start}${name(s, i)}`, '"'.repeat(200)], ...more });
    const shelves = [0, 1, 2].map((s) => Array.from({ length: 900 }, (_, i) => of(s, i, { tier: TIERS[i % 3] })));
    const secondaries = Array.from({ length: 1000 }, (_, i) => of('s', i));
    for (const isWide of [true, false]) {
      const picture = libraryPicture(library({ shelves, secondaries }), isWide);
      assert.ok(picture && picture.source.length <= PICTURE_MOST, `${start.slice(0, 1)} ${isWide}`);
      assert.equal((picture.source.match(/class="zoom"/g) ?? []).length, isWide ? 9 : 0);
    }
  }
});

test('with many vaults the picture is still one Claude draws: its bubbles say less', () => {
  const many = (count, line) => library({ shelves: [0, 1, 2].map((s) => Array.from({ length: count }, (_, i) => book(`v${s}-${i}`, { tier: TIERS[i % 3], tip: [`v${s}-${i}`, line, 'Lu hier'] }))) });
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
