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
  accent: ['#6241ac', '#cfbbff'],
  quiet: ['#63616e', '#bdbbc8'],
  edge: ['#777777', '#8a8a8a'],
  line: ['#e4e2eb', '#44414d'],
  // The ground and the frame of what is chosen, the ground of what is set back, the one press a page is for.
  wash: ['#f3efff', '#3e3256'],
  frame: ['#c9b9ee', '#776099'],
  dull: ['#f6f5f8', '#302e36'],
  cta: ['#6847b7', '#cbb6ff'],
});

const FONT = 'system-ui, "Segoe UI", sans-serif';

/** A book's cover, by the rights the assistant has in it; `none`: no right is known. */
export const BOOK_COLORS = Object.freeze({ writable: '#7656c0', soft: '#cbbdf0', locked: '#3f78ad', none: '#b9b6c4', family: '#e0527a' });
const INKS = Object.freeze({ writable: '#ffffff', soft: '#3a2a66', locked: '#ffffff', none: '#2f2b3d', family: '#ffffff' });

/** The square beside a word of the library's legend. */
export const legendColor = (key) => BOOK_COLORS[key];

/** A brain seen from its side: its outline, its folds, the long furrow above its lower lobe, and what is under it at the back. */
const BRAIN = Object.freeze({
  outline: 'M62 456A103 103 0 0 1 22 384A120 120 0 0 1 18 304A61 61 0 0 1 40 254A68 68 0 0 1 46 190A112 112 0 0 1 100 124A133 133 0 0 1 176 78A147 147 0 0 1 270 38A142 142 0 0 1 372 20A127 127 0 0 1 478 6A143 143 0 0 1 580 28A142 142 0 0 1 668 62A120 120 0 0 1 742 116A103 103 0 0 1 796 184A119 119 0 0 1 824 266A109 109 0 0 1 836 352A96 96 0 0 1 814 430A87 87 0 0 1 776 488A133 133 0 0 1 704 512A146 146 0 0 1 632 542A117 117 0 0 1 596 604A134 134 0 0 1 506 642A141 141 0 0 1 404 654A169 169 0 0 1 300 646A124 124 0 0 1 214 618A98 98 0 0 1 160 572A81 81 0 0 1 136 512A186 186 0 0 1 62 456Z',
  folds: 'M270 38C286 66 262 88 284 112S332 120 330 150S286 176 292 204S250 236 262 262M100 124C130 132 128 160 158 166S204 164 204 190S166 214 176 240S150 262 156 284M372 20C392 42 374 66 400 82S452 84 452 112S410 142 418 170S374 204 384 232S346 262 356 290M478 6C486 34 514 40 524 62S506 98 528 118S560 150 542 176S500 206 512 234S478 268 488 296M580 28C570 56 602 70 596 98S562 128 584 152S622 178 604 206S570 240 584 266M668 62C652 90 684 108 674 136S640 164 660 190S690 220 670 246S650 282 662 304M796 184C768 192 772 222 750 230S744 262 762 272M824 266C794 268 796 298 772 300S740 322 752 344M836 352C806 346 800 372 776 368S744 384 752 408M814 430C790 416 776 438 754 430S722 440 716 462M46 190C76 194 82 218 112 216S140 240 132 262M40 254C66 250 92 262 94 288S72 324 96 340S134 352 128 378M22 384C46 374 70 386 78 410S108 440 140 432S176 416 200 430',
  furrow: 'M136 512C176 472 220 492 266 480S352 456 404 470S492 490 540 470S606 458 634 482',
  back: 'M628 536C690 470 800 470 806 528C812 594 744 660 664 662C616 662 578 628 592 590Z',
  backFolds: 'M622 566C680 548 756 520 804 516M606 592C680 584 754 560 800 548M606 618C676 614 742 594 784 584M626 642C680 640 720 626 752 616',
  stem: 'M534 622C560 650 578 682 592 718L656 704C650 676 640 652 622 628Z',
});
const HEART = 'M96 293C60 270 50 254 58 241C66 229 86 231 96 246C106 231 126 229 134 241C142 254 132 270 96 293Z';
const INK = '#2f2b3d';
const WOOD = '#8a6a2a';
/** The family's mark, on its book. */
const heartAt = (x, y) => ['path', { transform: `translate(${near(x)} ${near(y)}) scale(.14) translate(-96 -262)`, d: HEART, fill: '#ffffff' }];
/** A favourite's sign, on any cover: gold, with a white line around its dark edge. */
const starAt = (x, y, size = 17) => ['g', { transform: `translate(${near(x - size / 2)} ${near(y - size / 2)}) scale(${Math.round((size / 24) * 1000) / 1000})`, 'stroke-linejoin': 'round', 'pointer-events': 'none' },
  ['path', { d: ICONS.star[0], fill: '#ffffff', stroke: '#ffffff', 'stroke-width': 5 }], ['path', { d: ICONS.star[0], fill: '#ffc456', stroke: '#a66200', 'stroke-width': 2 }]];
/** What a cover bears beside its name: the room it takes on each side, and how far that moves the name. */
const besideOf = (book) => { const [left, right] = [book.isFamily ? 26 : 0, book.isStarred ? 22 : 0]; return { taken: left + right, aside: (left - right) / 2 }; };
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
const SHELVES = Object.freeze([{ base: 444, x1: 104, x2: 750, tall: 115 }, { base: 322, x1: 132, x2: 738, tall: 115 }, { base: 200, x1: 190, x2: 652, tall: 112 }]);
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
const onShelf = (book) => 28 + Math.min(pagesOf(book), 1500) / 220;

/** A book lying down, its name along it. `x`, `y`: its left end and its top. */
function lyingBook(book, { x, y, width, tall, most }) {
  const color = colorOf(book);
  const { taken, aside } = besideOf(book);
  const { size, said } = named(book.name ?? '', width - 14 - taken, 11.5, Math.max(11.5, Math.min(most, near(tall * 0.68))));
  return bookOf(book, { x: x + width / 2, top: y, foot: y + tall },
    ['rect', { class: 'edge', x: near(x), y: near(y), width: near(width), height: near(tall), rx: 3, fill: BOOK_COLORS[color] }],
    ...(book.isFamily ? [heartAt(x + 16, y + tall / 2)] : []),
    ...(book.isStarred ? [starAt(x + width - 14, y + tall / 2, Math.min(17, tall * 0.8))] : []),
    ...(book.name ? [word(x + width / 2 + aside, y + tall / 2 + size * 0.36, INKS[color], said, size)] : []));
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
  const [step, edge] = [36, 12];
  const [width, height] = [columns * (ZOOMED.width + 8) - 8 + 2 * edge, lines * step - 3 + 2 * edge];
  const x = Math.min(Math.max(at.x - width / 2, 16), 834 - width);
  const y = Math.min(Math.max(at.y - height / 2, 8), 714 - height);
  const place = (i) => ({ x: x + edge + Math.floor(i / lines) * (ZOOMED.width + 8), y: y + edge + (i % lines) * step });
  const last = place(shown.length);
  return ['g', { class: 'zoom', tabindex: -1 },
    ['rect', { x: near(x), y: near(y), width: near(width), height: near(height), rx: 10, fill: '#ffffff', stroke: '#7a62c4', 'stroke-width': 2 }],
    ...shown.map((book, i) => lyingBook(book, { ...place(i), width: ZOOMED.width, tall: 33, most: 18 })),
    ...(left > 0 ? [word(last.x + ZOOMED.width / 2, last.y + 22, INK, more.replace('{count}', left), 14)] : [])];
}

/** @returns {{ drawn: Drawing[], zooms: Drawing[] }} the shelf, and what goes over everything else */
function shelfOf(books, { base, x1, x2, tall }, number, { isArchive, more, zoomMost = ZOOM_MOST }) {
  const width = (x2 - x1 - 2 * BETWEEN) / 3;
  const drawn = [['path', { d: `M0 ${base + 2}H850`, stroke: '#b08d57', 'stroke-width': 4, fill: 'none' }]];
  const zooms = [];
  [0, 1, 2].forEach((at) => {
    const pile = books.filter((book) => (PILE_OF[book.tier] ?? 2) === at);
    const shown = firstOf(pile, LINES);
    const left = pile.length - shown.length;
    const sorted = [...shown].sort((a, b) => Number(Boolean(a.isFamily)) - Number(Boolean(b.isFamily)) || pagesOf(b) - pagesOf(a));
    const lines = [...sorted.map((book) => ({ book, tall: onShelf(book) })), ...(left > 0 ? [{ tall: 28 }] : [])];
    const fit = Math.min(1, tall / (sum(lines.map((one) => one.tall)) + lines.length));
    let y = base;
    lines.forEach((line, i) => {
      const high = line.tall * fit;
      y -= high + fit;
      const [x, wide] = [x1 + at * (width + BETWEEN) + (i % 2) * 5, width - 5];
      if (line.book) { drawn.push(lyingBook(line.book, { x, y, width: wide, tall: high, most: 18 })); return; }
      const said = more.replace('{count}', left);
      const middle = { x: x + wide / 2, y: y + high / 2 };
      const place = { x: near(x), y: near(y), width: near(wide), height: near(high), rx: 3 };
      drawn.push(['rect', { ...place, fill: '#ffffff', stroke: '#6f6f78', 'stroke-width': 1.2, 'stroke-dasharray': '4 3' }], word(middle.x, middle.y + 5.8, INK, said, 16));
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
  const { taken, aside } = besideOf({ isStarred: book.isStarred });
  const { size, said } = named(book.name, width - 24 - taken, 12, 16);
  return bookOf(book, { x: x + width / 2, top: low - 64, foot: top },
    ['path', { class: 'edge', d: `M${x} ${top}V${near(low - 52)}Q${across(45)} ${near(low - 68)} ${across(90)} ${near(low - 52)}Q${across(135)} ${near(low - 68)} ${across(180)} ${near(low - 52)}V${top}Z`, fill: BOOK_COLORS[colorOf(book)] }],
    ['path', { d: `M${across(8)} ${top - 4}V${near(low - 52)}Q${across(48)} ${near(low - 64)} ${across(90)} ${near(low - 48)}Q${across(132)} ${near(low - 64)} ${across(172)} ${near(low - 52)}V${top - 4}Z`, fill: '#d9d2ea' }],
    ['path', { d: pages, fill: '#ffffff', stroke: '#7656c0', 'stroke-width': 1 }],
    ['path', { d: lines, fill: 'none', stroke: '#b9a8e6', 'stroke-width': 1.8 }],
    ...(book.isStarred ? [starAt(x + width - 18, (low - 2 + top - 4) / 2)] : []),
    word(x + width / 2 + aside, (low - 2 + top - 4) / 2 + 5, '#3a2a66', said, size));
}

/** What a book or a pile is for this project, just above it: a small label of its own light colour, so that it reads on the brain's folds and on a dark panel; around a pile, a line with an end at each side. */
function titled(words, { x, width, y, size = 13, isPile = false }) {
  const said = fitted(words, width + 20, size);
  const wide = wideOf(said) * size + 10;
  const foot = y - (isPile ? 7 : 2);
  return [
    ...(isPile ? [['path', { d: `M${near(x)} ${near(y - 1)}V${near(y - 5)}H${near(x + width)}V${near(y - 1)}`, fill: 'none', stroke: '#7656c0', 'stroke-width': 1.8, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }]] : []),
    ['rect', { x: near(x + width / 2 - wide / 2), y: near(foot - size - 2), width: near(wide), height: size + 2, rx: 5, fill: '#f6f2fd' }],
    word(x + width / 2, foot - size * 0.22, '#5b3fa8', said, size),
  ];
}
const topOf = (drawn) => Math.min(...drawn.map(([, { 'data-top': y }]) => y));

const lying = (book, least) => least + Math.min(pagesOf(book), 650) / 40;

/** Books lying one on the other, from the table up; the thickest first. */
function pileOf(books, { x, top, width, room, least = 22, most = 15 }) {
  const sorted = [...books].sort((a, b) => Number(Boolean(a.isMore)) - Number(Boolean(b.isMore)) || Number(Boolean(a.isFamily)) - Number(Boolean(b.isFamily)) || pagesOf(b) - pagesOf(a));
  const fit = Math.min(1, room / (sum(sorted.map((book) => lying(book, least))) + 2 * sorted.length));
  let y = top;
  return sorted.map((book, i) => {
    const tall = lying(book, least) * fit;
    y -= tall + 2 * fit;
    const left = x + (i % 2) * 6;
    const { taken, aside } = besideOf(book);
    const { size, said } = named(book.name, width - 16 - taken, 12, Math.min(most, near(tall * 0.7)));
    const middle = left + width / 2 + aside;
    const color = colorOf(book);
    return bookOf(book, { x: left + width / 2, top: y, foot: y + tall },
      ['rect', { class: 'edge', x: near(left), y: near(y), width, height: near(tall), rx: 3, fill: BOOK_COLORS[color] }],
      ...(book.isFamily ? [heartAt(left + 16, y + tall / 2)] : []),
      ...(book.isStarred ? [starAt(left + width - 14, y + tall / 2, Math.min(17, tall * 0.8))] : []),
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
const tableOf = (project, x, top, width, foot, inset = 30) => [
  ['path', { d: `M${x + inset} ${top}V${foot}M${x + width - inset} ${top}V${foot}`, stroke: WOOD, 'stroke-width': 9, fill: 'none' }],
  plank(x, top, width, 28), word(x + width / 2, top + 19.5, '#4a3410', fitted(project, width - 20, 16), 16),
];

/**
 * The project's memory. What it uses now is on the table: the primary, open,
 * its secondaries in a pile and the family's pink book. The other vaults lie
 * on the shelves of a brain, by when they last served, in three piles by right.
 *
 * @typedef {{ name: string|null, tier: 'writable'|'soft'|'locked'|null, pages: number|null, tip: string[], tab?: string, isFamily?: boolean, isPaused?: boolean, isStarred?: boolean }} Book
 * @param {{ project: string, names: { primary: string, secondaries: string, withFamily: string }, primary: Book|null, secondaries: Book[], family: Book|null, shelves: Book[][], more: string, hooks: string, zoomMost?: number }} library
 *   `hooks`: the words at the back of the brain, one a line, « · » between them;
 *   `shelves`: from the lowest to the archives; `zoomMost`: the most books an enlarged pile shows
 * @returns {Drawing}
 */
export function libraryDrawing(library) {
  const top = 588;
  const { project, names, primary, family, hooks, more, zoomMost } = library;
  const open = primary && openBook(primary, 180, top, 156);
  const pile = pileOf(piled({ ...library, family: null }), { x: 346, top, width: 142, room: 118, least: 27, most: 17 });
  const shelves = library.shelves.map((books, i) => shelfOf(books, SHELVES[i], i, { isArchive: i === library.shelves.length - 1, more, zoomMost }));
  return ['svg', { xmlns: 'http://www.w3.org/2000/svg', width: 1400, height: near(1400 * 734 / 842), viewBox: '6 -8 842 734', preserveAspectRatio: 'xMidYMin meet' },
    ['defs', {}, ['clipPath', { id: 'memory-brain' }, ['path', { d: BRAIN.outline }]]],
    ['path', { d: BRAIN.stem, fill: '#b7a6de', stroke: '#7a62c4', 'stroke-width': 4, 'stroke-linejoin': 'round' }],
    ['path', { 'data-tab': 'workspace', d: BRAIN.back, fill: '#f3dcae', stroke: WOOD, 'stroke-width': 3 }],
    ['path', { d: BRAIN.backFolds, fill: 'none', stroke: '#dfc48c', 'stroke-width': 3, 'stroke-linecap': 'round', 'pointer-events': 'none' }],
    ['path', { d: BRAIN.outline, fill: '#f6f2fd' }],
    ['g', { 'clip-path': 'url(#memory-brain)' },
      ['path', { d: BRAIN.folds, fill: 'none', stroke: '#d3c6f1', 'stroke-width': 4.5, 'stroke-linecap': 'round' }],
      ['path', { d: BRAIN.furrow, fill: 'none', stroke: '#a48fd8', 'stroke-width': 5, 'stroke-linecap': 'round' }],
      ...shelves.flatMap((one) => one.drawn),
      ...tableOf(project, 168, top, 440, 672, 96),
      ...(open ? [open, ...titled(names.primary, { x: 180, width: 156, y: topOf([open]), size: 15 })] : []),
      ...pile, ...(pile.length > 0 ? titled(names.secondaries, { x: 346, width: 148, y: topOf(pile), size: 15, isPile: true }) : []),
      ...(family ? pileOf([family], { x: 500, top, width: 100, room: 124, least: 27, most: 17 }) : [])],
    ['path', { d: BRAIN.outline, fill: 'none', stroke: '#7a62c4', 'stroke-width': 5, 'stroke-linejoin': 'round', 'pointer-events': 'none' }],
    // What the assistant does by itself and knows how to do: a brain keeps that at the back, too.
    ...hooks.split(' · ').map((said, i, all) => word(706, 590 + (i - (all.length - 1) / 2) * 25, '#6a4c12', said, 19)), ...shelves.flatMap((one) => one.zooms)];
}

/** The same for a narrow panel: the table alone, its other books on a small shelf above the open one. */
export function tableDrawing(library) {
  const top = 318;
  const books = piled(library);
  const shelf = 184;
  const pile = pileOf(books, { x: 42, top: shelf, width: 190, room: 132 });
  const open = library.primary && openBook(library.primary, 50, top, 180);
  const { names } = library;
  // The family's book lies on the same pile here, and its words say so; alone, it says who it is.
  const said = library.secondaries.length === 0 ? null : library.family ? names.withFamily : names.secondaries;
  const high = books.length === 0 ? 192 : topOf(pile) - (said ? 26 : 8);
  return ['svg', { xmlns: 'http://www.w3.org/2000/svg', width: 280, height: near(370 - high), viewBox: `0 ${near(high)} 280 ${near(370 - high)}`, preserveAspectRatio: 'xMidYMin meet' },
    ...pile, ...(said ? titled(said, { x: 42, width: 196, y: topOf(pile), isPile: true }) : []), ...(books.length > 0 ? [plank(22, shelf, 236, 8)] : []),
    ...tableOf(library.project, 14, top, 252, 368),
    ...(open ? [open, ...titled(names.primary, { x: 50, width: 180, y: topOf([open]) })] : [])];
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
  // One pile at a time: the one that was pressed or that the keyboard is in, until a press elsewhere; else the one under the pointer.
  // Not `visibility`: between two books the keyboard is nowhere for a moment, and could not enter a hidden one.
  ['svg:has(.pile:focus-within) .pile:not(:focus-within) .zoom', 'opacity:0;pointer-events:none'],
  // The lines of the other piles are under it, and do not answer through it.
  ['svg:has(.pile:focus-within) .pile:not(:focus-within) .more', 'pointer-events:none'],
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

/** What no XML text may hold, half of a character included: one alone would have the whole picture refused. */
const UNWRITABLE = /[^\t\n\r\x20-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu;
const safe = (text) => String(text).replace(UNWRITABLE, '\uFFFD').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

/** A drawing as the text of an SVG picture, for an application that takes one. */
export function pictureOf(drawing) {
  if (typeof drawing === 'string') return safe(drawing);
  const [name, attributes, ...inside] = drawing;
  const written = Object.entries(attributes).map(([key, value]) => ` ${key}="${safe(value)}"`).join('');
  return `<${name}${written}>${inside.map(pictureOf).join('')}</${name}>`;
}

/** What turns a function on or off, as it is now; fainter where it cannot be changed from here. Its place says it as its colour does. */
export const switchDrawing = (isOn, canTurn) => ['svg', { xmlns: 'http://www.w3.org/2000/svg', viewBox: '0 0 37 22', width: 37, height: 22 },
  ['g', canTurn ? {} : { opacity: 0.45 },
    ['rect', { width: 37, height: 22, rx: 11, fill: isOn ? '#25854b' : '#86858e' }],
    ['circle', { cx: isOn ? 26 : 11, cy: 11, r: 8, fill: '#ffffff' }]]];

/** Alone, and under the sign of what is added to it or taken from it. */
const FOLDER = 'M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z';

/**
 * The signs beside the panel's words: lines of one colour, on a square of 24.
 * From Lucide (https://lucide.dev), under the ISC licence: see NOTICE.
 */
const ICONS = Object.freeze({
  'chevron-down': ['m6 9 6 6 6-6'], 'chevron-up': ['m18 15-6-6-6 6'], 'chevron-left': ['m15 18-6-6 6-6'], 'chevron-right': ['m9 18 6-6-6-6'],
  x: ['M18 6 6 18', 'm6 6 12 12'], check: ['M20 6 9 17l-5-5'], 'arrow-left': ['m12 19-7-7 7-7', 'M19 12H5'],
  swap: ['m16 3 4 4-4 4', 'M20 7H4', 'm8 21-4-4 4-4', 'M4 17h16'],
  search: ['m21 21-4.34-4.34', 'M19 11a8 8 0 1 1-16 0a8 8 0 0 1 16 0z'],
  settings: ['M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915', 'M15 12a3 3 0 1 1-6 0a3 3 0 0 1 6 0z'],
  workflow: ['M5 3h4a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z', 'M7 11v4a2 2 0 0 0 2 2h4', 'M15 13h4a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-4a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2z'],
  panels: ['M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z', 'M3 9h18', 'M9 21V9'],
  server: ['M4 2h16a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z', 'M4 14h16a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2z', 'M6 6h.01', 'M6 18h.01'],
  'app-window': ['M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z', 'M10 4v4', 'M2 8h20', 'M6 4v4'],
  folder: [FOLDER], 'folder-plus': ['M12 10v6', 'M9 13h6', FOLDER], 'folder-minus': ['M9 13h6', FOLDER],
  'folder-open': ['m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2'],
  folders: ['M20 5a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h2.5a1.5 1.5 0 0 1 1.2.6l.6.8a1.5 1.5 0 0 0 1.2.6z', 'M3 8.268a2 2 0 0 0-1 1.738V19a2 2 0 0 0 2 2h11a2 2 0 0 0 1.732-1'],
  users: ['M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2', 'M16 3.128a4 4 0 0 1 0 7.744', 'M22 21v-2a4 4 0 0 0-3-3.87', 'M13 7a4 4 0 1 1-8 0a4 4 0 0 1 8 0z'],
  'cloud-cog': ['m10.852 19.772-.383.924', 'm13.148 14.228.383-.923', 'M13.148 19.772a3 3 0 1 0-2.296-5.544l-.383-.923', 'm13.53 20.696-.382-.924a3 3 0 1 1-2.296-5.544', 'm14.772 15.852.923-.383', 'm14.772 18.148.923.383', 'M4.2 15.1a7 7 0 1 1 9.93-9.858A7 7 0 0 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.2', 'm9.228 15.852-.923-.383', 'm9.228 18.148-.923.383'],
  refresh: ['M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8', 'M21 3v5h-5', 'M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16', 'M8 16H3v5'],
  'shield-check': ['M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z', 'm9 12 2 2 4-4'],
  cloud: ['M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z'],
  monitor: ['M4 3h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z', 'M8 21h8', 'M12 17v4'],
  reset: ['M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8', 'M3 3v5h5'],
  'external-link': ['M15 3h6v6', 'M10 14 21 3', 'M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6'],
  lock: ['M5 11h14a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2z', 'M7 11V7a5 5 0 0 1 10 0v4'],
  layers: ['M12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83z', 'M2 12a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 12', 'M2 17a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 17'],
  eye: ['M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0', 'M15 12a3 3 0 1 1-6 0a3 3 0 0 1 6 0z'],
  hand: ['M18 11V6a2 2 0 0 0-2-2a2 2 0 0 0-2 2', 'M14 10V4a2 2 0 0 0-2-2a2 2 0 0 0-2 2v2', 'M10 10.5V6a2 2 0 0 0-2-2a2 2 0 0 0-2 2v8', 'M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15'],
  zap: ['M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z'],
  star: ['M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z'],
  wand: ['m21.64 3.64-1.28-1.28a1.21 1.21 0 0 0-1.72 0L2.36 18.64a1.21 1.21 0 0 0 0 1.72l1.28 1.28a1.2 1.2 0 0 0 1.72 0L21.64 5.36a1.2 1.2 0 0 0 0-1.72', 'm14 7 3 3', 'M5 6v4', 'M19 14v4', 'M10 2v2', 'M7 8H3', 'M21 16h-4', 'M11 3H9'],
  pencil: ['M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z', 'm15 5 4 4'],
  book: ['M12 7v14', 'M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z'],
  file: ['M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z', 'M14 2v5a1 1 0 0 0 1 1h5', 'M10 9H8', 'M16 13H8', 'M16 17H8'],
});
/** The sign of each right. */
export const RIGHT_ICONS = Object.freeze({ locked: 'eye', soft: 'hand', writable: 'zap' });
/** One of them, in this colour; `isFull`: filled with it. */
export const iconDrawing = (name, color, { size = 16, isFull = false, fill = isFull ? color : 'none' } = {}) => ['svg', { xmlns: 'http://www.w3.org/2000/svg', viewBox: '0 0 24 24', width: size, height: size },
  ['g', { fill, stroke: color, 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, ...ICONS[name].map((d) => ['path', { d }])]];
/**
 * The same colours for a picture or a frame that cannot know whether its ground is light or dark: see-through, so that each
 * gives the light colour on white and the dark one on the dark ground.
 */
export const SEEN_THROUGH = Object.freeze({ wash: '#baa3ff2d', frame: '#a68ce39c', line: '#9a92b444', dull: '#9f95b518', amber: '#ffc43d2b', amberFrame: '#e2a4356b' });
/** `#rrggbbaa` as a drawing takes it. */
const paint = (name, color) => (color ? { [name]: color.slice(0, 7), ...(color.length > 7 ? { [`${name}-opacity`]: Math.round((parseInt(color.slice(7), 16) / 255) * 1000) / 1000 } : {}) } : { [name]: 'none' });
/** How wide each letter is in the buttons' own font (Segoe UI, semibold), in hundredths of its size. */
const WIDTHS = new Map([[24, ',.:;·'], [26, "'ijlîï’‘"], [27, ' \u00a0'], [28, '|'], [29, 'I`ÎÏ'], [30, '!'], [33, '()[]{}'], [34, 'f'], [36, 't'], [37, 'r'], [40, '-1J'], [41, '/'], [43, '*s'], [44, '"?'],
  [46, 'z'], [47, 'cç'], [49, 'L'], [50, 'Fx–'], [51, 'vy'], [52, 'EakÉÈÊËàâ'], [53, 'eéèêë'], [54, '7S«»'], [55, 'T'], [58, '4PYhnuùûü'], [59, '#Z'], [60, 'Bbdgopqô'], [61, 'K'], [62, 'CRXÇ'], [64, 'V'], [67, 'AÀÂ'],
  [70, 'GUÙÛÜ'], [72, '&D'], [74, 'H'], [76, 'OQwÔ'], [77, 'N'], [81, '…'], [84, '%'], [89, 'm'], [92, 'M'], [93, 'œ'], [94, 'Œ'], [95, '@'], [97, 'W'], [100, '—']].flatMap(([wide, letters]) => [...letters].map((l) => [l, wide])));
const wordsWidth = (words, size) => near(([...words].reduce((sum, l) => sum + (WIDTHS.get(l) ?? 57), 0) * size) / 100);
/**
 * A whole button, its words included: an application that has one font of its own draws it as the others do.
 * `signs`: the drawing before the words, and the one after them, or null.
 * @returns {{ drawn: any, width: number, high: number }}
 */
export const pressDrawing = (words, { signs: [before, after], color, fill, stroke, high = 42, size = 14, pad = 13, gap = 8 }) => {
  const long = wordsWidth(words, size);
  const from = 1 + pad + (before ? 17 + gap : 0);
  const width = Math.ceil(from + long + (after ? gap + 16 : 0) + pad + 1);
  const sign = (name, x, side) => ['svg', { x: near(x), y: near((high - side) / 2), width: side, height: side, viewBox: '0 0 24 24' }, iconDrawing(name, color)[2]];
  const drawn = ['svg', { xmlns: 'http://www.w3.org/2000/svg', viewBox: `0 0 ${width} ${high}`, width, height: high },
    ['rect', { x: 0.5, y: 0.5, width: width - 1, height: high - 1, rx: 7.5, ...paint('fill', fill), ...paint('stroke', stroke) }],
    ...(before ? [sign(before, 1 + pad, 17)] : []),
    // Its length is given: another font, where this one is missing, keeps inside the frame.
    ['text', { x: near(from), y: near(high / 2 + size * 0.38), fill: color, 'font-family': '"Segoe UI", system-ui, sans-serif', 'font-size': size, 'font-weight': 600, textLength: long, lengthAdjust: 'spacingAndGlyphs' }, words],
    ...(after ? [sign(after, from + long + gap, 16)] : [])];
  return { drawn, width, high };
};
/** One end of a frame, `width` by `height`, its two outer corners round: Claude gives its own frames one rounding only. */
export const frameEnd = (side, { width, height, radius, fill, stroke }) => {
  const at = (x) => near(side === 'left' ? x : width - x);
  const top = stroke ? 0.5 : 0;
  const bottom = height - top;
  const sweep = side === 'left' ? 1 : 0;
  const edge = `M${at(width)} ${top}H${at(radius + top)}A${radius} ${radius} 0 0 ${1 - sweep} ${at(top)} ${near(radius + top)}V${near(bottom - radius)}A${radius} ${radius} 0 0 ${1 - sweep} ${at(radius + top)} ${bottom}H${at(width)}`;
  return ['svg', { xmlns: 'http://www.w3.org/2000/svg', viewBox: `0 0 ${width} ${height}`, width, height },
    ['path', { d: `${edge}Z`, ...paint('fill', fill) }], ...(stroke ? [['path', { d: edge, fill: 'none', ...paint('stroke', stroke) }]] : [])];
};
/** One choice of several: a ring, and its dot where it is the one. */
export const radioDrawing = (isPicked, color) => ['svg', { xmlns: 'http://www.w3.org/2000/svg', viewBox: '0 0 16 16', width: 16, height: 16 },
  ['circle', { cx: 8, cy: 8, r: 7.25, fill: 'none', stroke: color, 'stroke-width': isPicked ? 1.5 : 1 }], ...(isPicked ? [['circle', { cx: 8, cy: 8, r: 4, fill: color }]] : [])];
/** A box to tick, and its sign where it is. */
export const checkDrawing = (isOn, color) => ['svg', { xmlns: 'http://www.w3.org/2000/svg', viewBox: '0 0 16 16', width: 16, height: 16 },
  ['rect', { x: 0.5, y: 0.5, width: 15, height: 15, rx: 3, fill: isOn ? color : 'none', stroke: color }],
  ...(isOn ? [['path', { d: 'm4 8.3 2.7 2.7L12 5.5', fill: 'none', stroke: '#ffffff', 'stroke-width': 1.8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }]] : [])];
/**
 * A page's number on a shape of one size: `radius` of half its height makes a circle.
 * @param {{ size: number, radius: number, fill: string, stroke: string, color: string, word: string }} given
 */
export const badgeDrawing = ({ size, radius, fill, stroke, color, word: said }) => ['svg', { xmlns: 'http://www.w3.org/2000/svg', viewBox: `0 0 ${size} ${size}`, width: size, height: size },
  ['rect', { x: 0.5, y: 0.5, width: size - 1, height: size - 1, rx: radius, ...paint('fill', fill), ...paint('stroke', stroke) }],
  word(size / 2, size / 2 + 5, color, said, 14, { 'font-weight': 600 })];
/**
 * The pencil on its small square: Claude gives a frame so low round ends, whatever it is asked.
 * @param {Parameters<typeof iconDrawing>[0]} name @param {string} color @param {number} [size] @param {{ fill?: string, stroke?: string }} [look]
 */
export const framedDrawing = (name, color, size = 32, { fill = SEEN_THROUGH.dull, stroke = SEEN_THROUGH.line } = {}) => ['svg', { xmlns: 'http://www.w3.org/2000/svg', viewBox: '0 0 32 32', width: size, height: size },
  ['rect', { x: 0.5, y: 0.5, width: 31, height: 31, rx: 7.5, ...paint('fill', fill), ...paint('stroke', stroke) }],
  ['g', { transform: 'translate(8 8) scale(.6667)' }, ...iconDrawing(name, color).slice(2)]];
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
