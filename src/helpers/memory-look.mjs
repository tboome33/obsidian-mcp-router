/**
 * The memory panel's look, in ONE place for every application: its colours and
 * the library, which is drawn rather than written.
 *
 * ChatGPT and Hermes show a page, Claude draws elements of its own: neither can
 * use the other's drawing. What they share is here, so that a change of look
 * reaches the three. Pure, like memory-view.mjs: no import, no file, no engine.
 *
 * A drawing is described as plain data, `[name, attributes, ...children]`, a
 * child being another drawing or a text. The page makes elements of it, Claude
 * a picture (`pictureOf`). Names come from the vaults: they go in as text.
 *
 * @typedef {[string, Record<string, string|number>, ...(Drawing|string)[]]} Drawing
 */

/** Light, then dark. `page.css` writes the same ones (tests/memory-look.test.mjs holds them together). */
export const LOOK_COLORS = Object.freeze({
  accent: ['#6040b0', '#b39df0'],
  tile: ['#c4532f', '#d97757'],
  quiet: ['#6b6b6b', '#a8a8a8'],
  edge: ['#777777', '#8a8a8a'],
  line: ['#e4e4e4', '#3d3d3d'],
});

const FONT = 'system-ui, "Segoe UI", sans-serif';

/** A book's cover, by the rights the assistant has in it; `none`: no right is known. */
export const BOOK_COLORS = Object.freeze({ writable: '#7656c0', soft: '#cbbdf0', locked: '#3f78ad', none: '#b9b6c4', family: '#e0527a' });
const INKS = Object.freeze({ writable: '#ffffff', soft: '#3a2a66', locked: '#ffffff', none: '#2f2b3d', family: '#ffffff' });

/** The square beside a word of the library's legend. */
export const legendColor = (key) => BOOK_COLORS[key];

/** A brain seen from its side: its outline, its folds, and what is under it at the back, with its own. */
const BRAIN = Object.freeze({
  outline: 'M30 350A146 146 0 0 1 40 218A139 139 0 0 1 116 110A136 136 0 0 1 236 45A174 174 0 0 1 392 17A172 172 0 0 1 548 28A152 152 0 0 1 690 83A151 151 0 0 1 790 187A133 133 0 0 1 828 314A120 120 0 0 1 790 428A95 95 0 0 1 704 490A116 116 0 0 1 622 526A115 115 0 0 1 556 585A149 149 0 0 1 392 604A226 226 0 0 1 220 579A102 102 0 0 1 146 509A55 55 0 0 1 134 449A201 201 0 0 1 30 350Z',
  folds: 'M40 218C66 216 84 231 82 254S96 293 120 288M58 318C76 314 88 329 84 348S96 386 116 384M116 110C130 131 122 153 138 165S172 167 174 193M176 98C196 102 200 121 218 123S244 106 262 114M236 45C240 66 258 74 276 68S306 76 304 98M330 42C336 59 356 64 370 55S398 59 402 78M392 17C398 36 420 45 438 38S470 47 470 68M548 28C540 49 552 66 572 66S598 85 590 106M500 47C508 61 526 61 530 83M690 83C672 93 672 114 688 125S700 157 684 170M628 78C634 95 652 102 650 121M790 187C768 189 758 208 768 225S764 261 744 263M742 144C726 151 724 167 734 178M828 314C804 310 790 324 794 343S780 375 760 371M800 250C784 259 784 278 796 284M790 428C772 418 756 426 754 443S734 464 720 456M134 449C170 445 190 466 220 458',
  back: 'M636 515C690 479 786 466 806 524C822 579 762 636 696 630C644 623 606 572 636 515Z',
  backFolds: 'M646 536C700 509 756 502 800 524M638 560C700 534 760 530 808 549M644 585C700 562 756 558 800 575M662 608C704 589 744 585 778 600',
  stem: 'M560 562C584 589 596 625 598 664L652 664C648 625 642 594 632 558Z',
});
const HEART = 'M96 293C60 270 50 254 58 241C66 229 86 231 96 246C106 231 126 229 134 241C142 254 132 270 96 293Z';
const INK = '#2f2b3d';
const WOOD = '#8a6a2a';
/** The family's mark, on its book. */
const heartAt = (x, y) => ['path', { transform: `translate(${near(x)} ${near(y)}) scale(.14) translate(-96 -262)`, d: HEART, fill: '#ffffff' }];
const cut = (name, most) => ([...name].length > most ? `${[...name].slice(0, most - 1).join('')}…` : name);
const near = (n) => Math.round(n * 10) / 10;
const sum = (list) => list.reduce((all, n) => all + n, 0);
const word = (x, y, fill, said, size, more = {}) => ['text', {
  x: near(x), y: near(y), fill, 'text-anchor': 'middle', 'font-family': FONT, 'font-size': size, 'font-weight': 700, 'pointer-events': 'none', ...more,
}, said];
/** How wide a bold name is, for a size of 1: about, and rather more than less. */
const wideOf = (name) => sum([...name].map((c) => (/[ijl.,:;'’|!]/.test(c) ? 0.31 : /[frt\s()-]/.test(c) ? 0.42 : /[mwMW…]|[^\u0000-\u024f]/u.test(c) ? 0.95 : /[A-Z\u00c0-\u00de]/.test(c) ? 0.7 : 0.6)));
/** A name, cut where its room ends. */
function fitted(name, room, size) {
  let said = name;
  for (let most = [...name].length - 1; most > 0 && wideOf(said) * size > room; most -= 1) said = cut(name, most);
  return said;
}
/** A name as large as its room lets it be, between two sizes; under the smaller one, it is cut. */
function named(name, room, least, most) {
  const size = Math.max(Math.min(least, most), Math.min(most, Math.floor((room / Math.max(1, wideOf(name))) * 2) / 2));
  return { size, said: fitted(name, room, size) };
}

/** A vault whose size nobody counted yet is drawn as one of this many pages. */
const PAGES_UNKNOWN = 200;
const pagesOf = (book) => book.pages ?? PAGES_UNKNOWN;
const colorOf = (book) => (book.isFamily ? 'family' : book.tier ?? 'none');

/**
 * A book: what is drawn of it, what is said of it, and the tab it leads to.
 * `at`: where its bubble points, its top and its foot.
 */
const bookOf = (book, at, ...inside) => ['g', {
  class: 'book', tabindex: 0, role: 'img', 'aria-label': book.tip.join(' '), 'data-tip': book.tip.join('\n'),
  'data-x': near(at.x), 'data-top': near(at.top), 'data-foot': near(at.foot), ...(book.tab ? { 'data-tab': book.tab } : {}), ...(book.isPaused ? { opacity: 0.5 } : {}),
}, ...inside];

// --- the shelves -------------------------------------------------------------

/** From the lowest, the most used, to the archives at the top, where the brain is narrower. */
const SHELVES = Object.freeze([{ base: 392, x1: 104, x2: 750, tall: 101 }, { base: 284, x1: 132, x2: 738, tall: 101 }, { base: 176, x1: 196, x2: 672, tall: 98 }]);
/** Between two piles of a shelf. */
const BETWEEN = 14;
/** How many books a pile of a shelf shows, and the line that says how many others there are: four lines can be read, no more. */
const LINES = 4;
/** Of an enlarged pile: its columns, and the books in each. */
const ZOOMED = Object.freeze({ columns: 3, lines: 14, width: 200 });
/** Of a pile's other books, how many the line that stands for them names to a screen reader: the enlarged pile has them all. */
const NAMED = 8;
export const ZOOM_MOST = ZOOMED.columns * ZOOMED.lines;

/** A shelf's three piles, always in this order: written to at once, on request, never; with these last, the vaults no project uses. */
const PILE_OF = Object.freeze({ writable: 0, soft: 1 });
const onShelf = (book) => 24 + Math.min(pagesOf(book), 1500) / 220;

/** A book lying down, its name along it. `x`, `y`: its left end and its top. */
function lyingBook(book, { x, y, width, tall, most }) {
  const color = colorOf(book);
  const { size, said } = named(book.name ?? '', width - (book.isFamily ? 40 : 14), 11.5, Math.max(11.5, Math.min(most, near(tall * 0.68))));
  return bookOf(book, { x: x + width / 2, top: y, foot: y + tall },
    ['rect', { class: 'edge', x: near(x), y: near(y), width: near(width), height: near(tall), rx: 3, fill: BOOK_COLORS[color] }],
    ...(book.isFamily ? [heartAt(x + 16, y + tall / 2)] : []),
    ...(book.name ? [word(x + width / 2 + (book.isFamily ? 8 : 0), y + tall / 2 + size * 0.36, INKS[color], said, size)] : []));
}

/** The first ones of a pile, the family's among them whatever its place: it is the way to its tab. */
function firstOf(books, most) {
  if (books.length <= most) return books;
  const family = books.filter((one) => one.isFamily);
  return [...books.filter((one) => !one.isFamily).slice(0, most - 1 - family.length), ...family];
}

/**
 * A pile too high for its shelf, enlarged over it with all its books: shown
 * while the pointer rests on the line that says how many others there are, or
 * once it was pressed. `at`: that line's middle.
 */
function enlarged(books, at, more, most) {
  const shown = firstOf(books, most);
  const left = books.length - shown.length;
  const lines = Math.ceil((shown.length + (left > 0 ? 1 : 0)) / Math.min(ZOOMED.columns, Math.ceil(shown.length / 8)));
  const columns = Math.ceil((shown.length + (left > 0 ? 1 : 0)) / lines);
  const [step, edge] = [32, 12];
  const [width, height] = [columns * (ZOOMED.width + 8) - 8 + 2 * edge, lines * step - 3 + 2 * edge];
  const x = Math.min(Math.max(at.x - width / 2, 16), 834 - width);
  const y = Math.min(Math.max(at.y - height / 2, 8), 660 - height);
  const place = (i) => ({ x: x + edge + Math.floor(i / lines) * (ZOOMED.width + 8), y: y + edge + (i % lines) * step });
  const last = place(shown.length);
  return ['g', { class: 'zoom', tabindex: -1 },
    ['rect', { x: near(x), y: near(y), width: near(width), height: near(height), rx: 10, fill: '#ffffff', stroke: '#7a62c4', 'stroke-width': 2 }],
    ...shown.map((book, i) => lyingBook(book, { ...place(i), width: ZOOMED.width, tall: 29, most: 17 })),
    ...(left > 0 ? [word(last.x + ZOOMED.width / 2, last.y + 20, INK, more.replace('{count}', left), 14)] : [])];
}

/** @returns {{ drawn: Drawing[], zooms: Drawing[] }} the shelf, and what goes over everything else */
function shelfOf(books, { base, x1, x2, tall }, number, { isArchive, more, zoomMost = ZOOM_MOST }) {
  const width = (x2 - x1 - 2 * BETWEEN) / 3;
  const drawn = [['path', { d: `M20 ${base + 2}H836`, stroke: '#b08d57', 'stroke-width': 4, fill: 'none' }]];
  const zooms = [];
  [0, 1, 2].forEach((at) => {
    const pile = books.filter((book) => (PILE_OF[book.tier] ?? 2) === at);
    const shown = firstOf(pile, LINES);
    const left = pile.length - shown.length;
    const sorted = [...shown].sort((a, b) => Number(Boolean(a.isFamily)) - Number(Boolean(b.isFamily)) || pagesOf(b) - pagesOf(a));
    const lines = [...sorted.map((book) => ({ book, tall: onShelf(book) })), ...(left > 0 ? [{ tall: 24 }] : [])];
    const fit = Math.min(1, tall / (sum(lines.map((one) => one.tall)) + lines.length));
    let y = base;
    lines.forEach((line, i) => {
      const high = line.tall * fit;
      y -= high + fit;
      const [x, wide] = [x1 + at * (width + BETWEEN) + (i % 2) * 5, width - 5];
      if (line.book) { drawn.push(lyingBook(line.book, { x, y, width: wide, tall: high, most: 17 })); return; }
      const said = more.replace('{count}', left);
      const middle = { x: x + wide / 2, y: y + high / 2 };
      const place = { x: near(x), y: near(y), width: near(wide), height: near(high), rx: 3 };
      drawn.push(['rect', { ...place, fill: '#ffffff', stroke: '#6f6f78', 'stroke-width': 1.2, 'stroke-dasharray': '4 3' }], word(middle.x, middle.y + 5.4, INK, said, 15));
      // What answers is over everything, and the books it shows come right after it for the keyboard.
      const others = pile.filter((one) => !shown.includes(one) && one.name).slice(0, NAMED).map((one) => cut(one.name, 40));
      zooms.push(['g', { class: 'pile' },
        ['g', { class: `more m${number * 3 + at}`, tabindex: 0, role: 'img', 'aria-label': [said, ...others].join(', ') }, ['rect', { ...place, fill: '#ffffff', 'fill-opacity': 0 }]],
        enlarged(pile, middle, more, zoomMost)]);
    });
    if (isArchive && lines.length > 0) {
      drawn.push(...[0.2, 0.55, 0.8].map((k, i) => ['circle', { cx: near(x1 + at * (width + BETWEEN) + width * k), cy: near(y - 3 - (i % 2) * 3), r: 1.6, fill: '#a39a89' }]));
    }
  });
  return { drawn, zooms };
}

// --- the table ---------------------------------------------------------------

/** The primary, open; its name on the thickness of its pages. */
function openBook(book, x, top, width) {
  const low = top - Math.min(44, Math.max(30, 22 + Math.sqrt(pagesOf(book)) * 0.4));
  const k = width / 180;
  const across = (n) => near(x + n * k);
  const pages = `M${across(8)} ${near(low - 4)}V${near(low - 52)}Q${across(48)} ${near(low - 64)} ${across(90)} ${near(low - 48)}V${near(low - 2)}Q${across(48)} ${near(low - 12)} ${across(8)} ${near(low - 4)}Z`
    + `M${across(172)} ${near(low - 4)}V${near(low - 52)}Q${across(132)} ${near(low - 64)} ${across(90)} ${near(low - 48)}V${near(low - 2)}Q${across(132)} ${near(low - 12)} ${across(172)} ${near(low - 4)}Z`;
  const lines = [42, 31, 20].map((up) => `M${across(18)} ${near(low - up)}Q${across(48)} ${near(low - up - 8)} ${across(78)} ${near(low - up + 4)}M${across(162)} ${near(low - up)}Q${across(132)} ${near(low - up - 8)} ${across(102)} ${near(low - up + 4)}`).join('');
  const { size, said } = named(book.name, width - 24, 12, 16);
  return bookOf(book, { x: x + width / 2, top: low - 64, foot: top },
    ['path', { class: 'edge', d: `M${x} ${top}V${near(low - 52)}Q${across(45)} ${near(low - 68)} ${across(90)} ${near(low - 52)}Q${across(135)} ${near(low - 68)} ${across(180)} ${near(low - 52)}V${top}Z`, fill: BOOK_COLORS[colorOf(book)] }],
    ['path', { d: `M${across(8)} ${top - 4}V${near(low - 52)}Q${across(48)} ${near(low - 64)} ${across(90)} ${near(low - 48)}Q${across(132)} ${near(low - 64)} ${across(172)} ${near(low - 52)}V${top - 4}Z`, fill: '#d9d2ea' }],
    ['path', { d: pages, fill: '#ffffff', stroke: '#7656c0', 'stroke-width': 1 }],
    ['path', { d: lines, fill: 'none', stroke: '#b9a8e6', 'stroke-width': 1.8 }],
    word(x + width / 2, (low - 2 + top - 4) / 2 + 5, '#3a2a66', said, size));
}

const lying = (book) => 22 + Math.min(pagesOf(book), 650) / 40;

/** Books lying one on the other, from the table up; the thickest first. */
function pileOf(books, { x, top, width, room }) {
  const sorted = [...books].sort((a, b) => Number(Boolean(a.isMore)) - Number(Boolean(b.isMore)) || Number(Boolean(a.isFamily)) - Number(Boolean(b.isFamily)) || pagesOf(b) - pagesOf(a));
  const fit = Math.min(1, room / (sum(sorted.map(lying)) + 2 * sorted.length));
  let y = top;
  return sorted.map((book, i) => {
    const tall = lying(book) * fit;
    y -= tall + 2 * fit;
    const left = x + (i % 2) * 6;
    const { size, said } = named(book.name, width - (book.isFamily ? 40 : 16), 12, Math.min(15, near(tall * 0.75)));
    const middle = left + width / 2 + (book.isFamily ? 8 : 0);
    const color = colorOf(book);
    return bookOf(book, { x: left + width / 2, top: y, foot: y + tall },
      ['rect', { class: 'edge', x: near(left), y: near(y), width, height: near(tall), rx: 3, fill: BOOK_COLORS[color] }],
      ...(book.isFamily ? [heartAt(left + 16, y + tall / 2)] : []),
      word(middle, y + tall / 2 + size * 0.36, INKS[color], said, size));
  });
}

/** The most vaults a pile shows; past it, its last book says how many others there are. */
const PILED = 5;
function piled({ secondaries, family, more }) {
  const room = PILED - (family ? 1 : 0);
  const shown = secondaries.length > room ? secondaries.slice(0, room - 1) : secondaries;
  const left = secondaries.length - shown.length;
  return [...shown, ...(left > 0 ? [{ name: more.replace('{count}', left), tier: null, pages: 0, isMore: true, tab: 'secondary', tip: [...secondaries.slice(-left).slice(0, NAMED).map((v) => cut(v.name, 40)), ...(left > NAMED ? ['…'] : [])] }] : []), ...(family ? [family] : [])];
}

const plank = (x, y, width, height) => ['rect', { x, y, width, height, rx: 2, fill: '#e9c98f', stroke: WOOD, 'stroke-width': 1 }];

/** Its edge bears the project's name. */
const tableOf = (project, x, top, width, foot) => [
  ['path', { d: `M${x + 30} ${top}V${foot}M${x + width - 30} ${top}V${foot}`, stroke: WOOD, 'stroke-width': 9, fill: 'none' }],
  plank(x, top, width, 28), word(x + width / 2, top + 19.5, '#4a3410', fitted(project, width - 20, 16), 16),
];

/**
 * The project's memory. What it uses now is on the table: the primary, open,
 * its secondaries in a pile and the family's pink book. The other vaults lie
 * on the shelves of a brain, by when they last served, in three piles by right.
 *
 * @typedef {{ name: string|null, tier: 'writable'|'soft'|'locked'|null, pages: number|null, tip: string[], tab?: string, isFamily?: boolean, isPaused?: boolean }} Book
 * @param {{ project: string, primary: Book|null, secondaries: Book[], family: Book|null, shelves: Book[][], more: string, hooks: string, zoomMost?: number }} library
 *   `hooks`: the words at the back of the brain, one a line, « · » between them;
 *   `shelves`: from the lowest to the archives; `zoomMost`: the most books an enlarged pile shows
 * @returns {Drawing}
 */
export function libraryDrawing(library) {
  const top = 522;
  const { project, primary, family, hooks, more, zoomMost } = library;
  const shelves = library.shelves.map((books, i) => shelfOf(books, SHELVES[i], i, { isArchive: i === library.shelves.length - 1, more, zoomMost }));
  return ['svg', { xmlns: 'http://www.w3.org/2000/svg', width: 900, height: 737, viewBox: '12 -8 828 678' },
    ['defs', {}, ['clipPath', { id: 'memory-brain' }, ['path', { d: BRAIN.outline }]]],
    ['path', { d: BRAIN.stem, fill: '#b7a6de', stroke: '#7a62c4', 'stroke-width': 4 }],
    ['path', { 'data-tab': 'workspace', d: BRAIN.back, fill: '#f3dcae', stroke: WOOD, 'stroke-width': 3 }],
    ['path', { d: BRAIN.backFolds, fill: 'none', stroke: '#dfc48c', 'stroke-width': 3, 'stroke-linecap': 'round', 'pointer-events': 'none' }],
    ['path', { d: BRAIN.outline, fill: '#f6f2fd' }],
    ['g', { 'clip-path': 'url(#memory-brain)' },
      ['path', { d: BRAIN.folds, fill: 'none', stroke: '#c9baec', 'stroke-width': 5, 'stroke-linecap': 'round' }],
      ...shelves.flatMap((one) => one.drawn),
      ...tableOf(project, 168, top, 440, 620),
      ...(primary ? [openBook(primary, 180, top, 156)] : []),
      ...pileOf(piled({ ...library, family: null }), { x: 346, top, width: 142, room: 116 }),
      ...(family ? pileOf([family], { x: 500, top, width: 100, room: 116 }) : [])],
    ['path', { d: BRAIN.outline, fill: 'none', stroke: '#7a62c4', 'stroke-width': 5, 'stroke-linejoin': 'round', 'pointer-events': 'none' }],
    // What the assistant does by itself and knows how to do: a brain keeps that at the back, too.
    ...hooks.split(' · ').map((said, i, all) => word(722, 566 + (i - (all.length - 1) / 2) * 25, '#6a4c12', said, 19)), ...shelves.flatMap((one) => one.zooms)];
}

/** The same for a narrow panel: the table alone, its other books on a small shelf above the open one. */
export function tableDrawing(library) {
  const top = 300;
  const books = piled(library);
  const shelf = 184;
  const pile = pileOf(books, { x: 42, top: shelf, width: 190, room: 132 });
  const high = books.length === 0 ? 192 : Math.min(...pile.map(([, { 'data-top': y }]) => y)) - 8;
  return ['svg', { xmlns: 'http://www.w3.org/2000/svg', width: 280, height: near(352 - high), viewBox: `0 ${near(high)} 280 ${near(352 - high)}` },
    ...pile, ...(books.length > 0 ? [plank(22, shelf, 236, 8)] : []),
    ...tableOf(library.project, 14, top, 252, 350),
    ...(library.primary ? [openBook(library.primary, 50, top, 180)] : [])];
}

/** Text cut into lines of so many letters at most, at its spaces. */
function linesOf(text, most) {
  const lines = [''];
  for (const part of text.split(' ').flatMap((w) => w.match(new RegExp(`.{1,${most}}`, 'gu')) ?? [])) {
    if (lines.at(-1) !== '' && [...lines.at(-1), ...part].length + 1 > most) lines.push('');
    lines.push([lines.pop(), part].filter(Boolean).join(' '));
  }
  return lines;
}

/** As many of a bubble's lines as the picture has room for: its longest text is cut first, then its last ones go. */
function held(texts, most) {
  const lines = () => sum(texts.map((one) => one.length));
  while (lines() > most) {
    const longest = texts.reduce((a, b) => (b.length > a.length ? b : a));
    if (longest.length === 1) return [...texts.slice(0, most - 1), ['…']];
    longest.pop();
    longest.push(`${longest.pop().replace(/…$/, '')}…`);
  }
  return texts;
}

/** The book under the pointer, or reached by the keyboard, grows from its foot: it never slips from under the pointer. `page.css` says the same. */
export const LIFT = Object.freeze([
  ['.book', 'outline:none;transform-box:fill-box;transform-origin:50% 100%;transition:transform .15s ease-out,filter .15s ease-out'],
  ['.book:is(:hover,:focus-visible)', 'transform:scale(1.1);filter:brightness(1.08) drop-shadow(0 3px 4px rgba(47,43,61,.45))'],
  ['.book:is(:hover,:focus-visible) .edge', 'stroke:#2f2b3d;stroke-width:2.5'],
]);
/** A pile's other books, enlarged over it: under the pointer, or from a press until another one elsewhere. `page.css` says the same. */
export const ZOOM = Object.freeze([
  ['.more', 'outline:none;cursor:zoom-in'],
  ['.more:is(:hover,:focus) rect', 'stroke:#6040b0;stroke-width:2.5'],
  ['.zoom', 'visibility:hidden;opacity:0;transform:scale(.6);transform-box:fill-box;transform-origin:50% 50%;transition:transform .15s ease-out,opacity .15s ease-out'],
  ['.pile:is(:hover,:focus-within) .zoom', 'outline:none;visibility:visible;opacity:1;transform:none'],
  // One pile at a time: the one the keyboard is in, else the one under the pointer, before the one that was pressed.
  // Not `visibility`: between two books the keyboard is nowhere for a moment, and could not enter a hidden one.
  ['svg:has(.pile :focus-visible) .pile:not(:focus-within) .zoom', 'opacity:0;pointer-events:none'],
  ['svg:has(.pile:hover):not(:has(.pile :focus-visible)) .pile:not(:hover) .zoom', 'opacity:0;pointer-events:none'],
  // The lines of the other piles are under it, and do not answer through it.
  ['.pile:has(.zoom:hover) ~ .pile .more', 'pointer-events:none'],
]);

/**
 * The drawing with its books' bubbles in it, for an application that shows a
 * picture and no bubble over its parts: a pointer or the keyboard on a book is
 * enough, with no script. The page has bubbles of its own.
 */
export function withBubbles(drawing) {
  const [, { viewBox }] = drawing;
  const [x0, y0, wide, high] = viewBox.split(' ').map(Number);
  const books = [];
  const numbered = (part) => {
    if (typeof part === 'string') return part;
    const [name, attributes, ...inside] = part;
    if (attributes.class !== 'book') return [name, attributes, ...inside.map(numbered)];
    books.push(attributes);
    return [name, { ...attributes, class: `book b${books.length}` }, ...inside];
  };
  const [name, attributes, ...inside] = numbered(drawing);
  const size = wide > 400 ? 16 : 11;
  const most = Math.min(60, Math.floor((wide - 40) / (size * 0.56)));
  const bubbles = books.map((book, i) => {
    const said = held(book['data-tip'].split('\n').map((line) => linesOf(line, most)), Math.floor((high - 18) / (size * 1.35)))
      .flatMap((lines, n) => lines.map((l) => [l, n === 0]));
    const width = Math.min(wide - 8, Math.max(...said.map(([l]) => [...l].length)) * size * 0.56 + 24);
    const height = said.length * size * 1.35 + 14;
    const left = Math.min(Math.max(book['data-x'] - width / 2, x0 + 4), x0 + wide - width - 4);
    const above = book['data-top'] - height - 12;
    const top = above >= y0 + 2 ? above : Math.min(book['data-foot'] + 6, y0 + high - height - 2);
    return ['g', { class: `tip t${i + 1}`, 'aria-hidden': 'true' },
      ['rect', { x: near(left), y: near(top), width: near(width), height: near(height), rx: 8, fill: '#ffffff', stroke: '#7a62c4', 'stroke-width': 1.5 }],
      ...said.map(([line, isName], n) => ['text', { x: near(left + 12), y: near(top + 6 + size * (0.95 + n * 1.35)), fill: INK, 'font-family': FONT, 'font-size': size, 'font-weight': isName ? 700 : 400 }, line])];
  });
  const rules = [`.tip{visibility:hidden;pointer-events:none}${[...LIFT, ...ZOOM].map(([on, said]) => `${on}{${said}}`).join('')}@media (prefers-reduced-motion:reduce){.book,.zoom{transition:none}}`,
    ...books.map((_, i) => `svg:has(.b${i + 1}:is(:hover,:focus-visible)) .t${i + 1}{visibility:visible}`)];
  return [name, attributes, ['style', {}, rules.join('')], ...inside, ...bubbles];
}

const safe = (text) => String(text).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

/** A drawing as the text of an SVG picture, for an application that takes one. */
export function pictureOf(drawing) {
  if (typeof drawing === 'string') return safe(drawing);
  const [name, attributes, ...inside] = drawing;
  const written = Object.entries(attributes).map(([key, value]) => ` ${key}="${safe(value)}"`).join('');
  return `<${name}${written}>${inside.map(pictureOf).join('')}</${name}>`;
}

/** The pencil that lets a right be changed: in lines of one colour, unlike the ✏️ that says « read and write ». */
export const pencilDrawing = (color) => ['svg', { xmlns: 'http://www.w3.org/2000/svg', viewBox: '0 0 24 24', width: 16, height: 16 },
  ['path', { d: 'M4 20L5.2 14.8L16 4L20 8L9.2 18.8ZM13.4 6.6L17.4 10.6', fill: 'none', stroke: color, 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }]];

/** Claude takes no longer picture; a page draws elements, and has no such limit. */
export const PICTURE_MOST = 131072;
/** What the bubbles say, less and less: all; a short description; none. Then the enlarged piles show fewer books. */
const [WHOLE, SHORT, NAME] = [(tip) => tip, (tip) => tip.slice(0, 12).map((line) => cut(line, 60)), (tip) => tip.slice(0, 1).map((line) => cut(line, 40))];
const LEAST = (tip) => [cut(tip[0] ?? '', 12)];
const SAYING = [[WHOLE, ZOOM_MOST], [SHORT, ZOOM_MOST], [NAME, ZOOM_MOST], [NAME, 20], [NAME, 8], [LEAST, 6]];

/**
 * The library as one picture, with its bubbles, wide or narrow: with many
 * vaults the bubbles say less, so that it is still drawn. Null: even so it
 * would be too long.
 *
 * @returns {{ source: string, width: number, height: number }|null}
 */
export function libraryPicture(library, isWide) {
  for (const [say, zoomMost] of SAYING) {
    const less = (book) => (book?.tip ? { ...book, tip: say(book.tip) } : book);
    const drawing = withBubbles((isWide ? libraryDrawing : tableDrawing)({
      ...library, zoomMost, primary: less(library.primary), family: less(library.family), secondaries: library.secondaries.map(less), shelves: library.shelves.map((books) => books.map(less)),
    }));
    const source = pictureOf(drawing);
    if (source.length < PICTURE_MOST) return { source, width: drawing[1].width, height: drawing[1].height };
  }
  return null;
}
