/**
 * The memory panel's look, in ONE place for every application: its colours and
 * the brain, which is drawn rather than written.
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

/** What a zone of the brain is filled with, by the state of its vault. */
export const ZONE_COLORS = Object.freeze({ open: '#cbbdf0', closed: '#e3e3e6', unreachable: '#f3c0bb', paused: '#d9d9de', unknown: '#ece8f6' });
export const BRAIN_COLORS = Object.freeze({ primary: '#6040b0', hooks: '#f3dcae', family: '#e0527a', familyOff: '#e3e3e6' });

/** The square beside a word of the brain's legend. */
export const legendColor = (key) => ZONE_COLORS[key] ?? BRAIN_COLORS[key];

const BRAIN = 'M60 185C38 150 48 100 92 78C112 42 168 28 212 40C262 20 326 34 352 70C400 86 422 134 402 176C398 214 356 232 318 226C286 246 236 246 206 232C176 250 128 244 112 218C84 218 66 206 60 185Z';
const HEART = 'M96 293C60 270 50 254 58 241C66 229 86 231 96 246C106 231 126 229 134 241C142 254 132 270 96 293Z';
const cut = (name, most) => ([...name].length > most ? `${[...name].slice(0, most - 1).join('')}…` : name);
const near = (n) => Math.round(n * 10) / 10;

/**
 * The brain: the primary vault is the front, each secondary a zone behind it,
 * the automations the small part below, the family a heart. The zones share the
 * room whatever their number; `data-tab` says which tab a part belongs to.
 *
 * @param {{ primary: string|null, zones: { state: string }[], isFamilyOn: boolean, familyTab?: string,
 *   words: { primary: string, hooks: string, family: string } }} brain
 * @returns {Drawing}
 */
export function brainDrawing({ primary, zones, isFamilyOn, familyTab = 'family', words }) {
  const cx = 196;
  const cy = 172;
  const from = -98;
  const to = 30;
  const point = (deg) => [near(cx + 400 * Math.cos(deg * Math.PI / 180)), near(cy + 400 * Math.sin(deg * Math.PI / 180))];
  const angle = (i) => from + (to - from) * i / zones.length;
  const text = (x, y, fill, words_, more = {}) => ['text', {
    x: near(x), y: near(y), fill, 'text-anchor': 'middle', 'font-family': FONT, 'font-size': 13, 'font-weight': 600, 'pointer-events': 'none', ...more,
  }, words_];
  const parts = zones.map((zone, i) => {
    const [x1, y1] = point(angle(i));
    const [x2, y2] = point(angle(i + 1));
    return ['path', { 'data-tab': 'secondary', d: `M${cx} ${cy}L${x1} ${y1}A400 400 0 0 1 ${x2} ${y2}Z`, fill: ZONE_COLORS[zone.state] ?? ZONE_COLORS.unknown, stroke: '#ffffff', 'stroke-width': 4 }];
  });
  // Past this many, the numbers would run into one another: the list beside the brain has them.
  const numbers = zones.length > 14 ? [] : zones.map((_, i) => {
    const middle = angle(i + 0.5) * Math.PI / 180;
    return text(cx + (132 + 10 * Math.cos(middle)) * Math.cos(middle) + 4, cy + 132 * 0.82 * Math.sin(middle) + 4, '#3a2a66', String(i + 1));
  });
  return ['svg', { xmlns: 'http://www.w3.org/2000/svg', width: 400, height: 285, viewBox: '30 15 400 285' },
    ['defs', {}, ['clipPath', { id: 'memory-brain' }, ['path', { d: BRAIN }]]],
    ['ellipse', { 'data-tab': 'workspace', cx: 338, cy: 248, rx: 54, ry: 32, fill: BRAIN_COLORS.hooks, stroke: '#8a6a2a', 'stroke-width': 2 }],
    ['path', { d: 'M250 236C254 262 262 280 268 294', fill: 'none', stroke: '#8a7ab5', 'stroke-width': 16, 'stroke-linecap': 'round' }],
    ['g', { 'clip-path': 'url(#memory-brain)' },
      ['rect', { 'data-tab': 'main', x: 0, y: 0, width: 460, height: 300, fill: BRAIN_COLORS.primary }],
      ...parts,
      ['path', { d: 'M78 112c22-10 34 8 54-4s26-22 44-12M72 205c20-14 32 4 52-6s24-10 42 2M112 66c8 14 26 4 34 18', fill: 'none', stroke: '#ffffff', 'stroke-opacity': 0.45, 'stroke-width': 3, 'stroke-linecap': 'round', 'pointer-events': 'none' }]],
    ['path', { d: BRAIN, fill: 'none', stroke: '#4a3590', 'stroke-width': 3, 'pointer-events': 'none' }],
    ...(primary === null ? [] : [text(128, 150, '#ffffff', cut(primary, 17)), text(128, 168, '#e3d9ff', words.primary, { 'font-weight': 400 })]),
    ...numbers,
    text(340, 253, '#6a4c12', words.hooks, { 'font-size': 12 }),
    ['path', { 'data-tab': familyTab, d: HEART, fill: isFamilyOn ? BRAIN_COLORS.family : BRAIN_COLORS.familyOff, stroke: isFamilyOn ? '#a32c50' : '#77777d', 'stroke-width': 2 }],
    text(96, 264, isFamilyOn ? '#ffffff' : '#444444', words.family, { 'font-size': 12 })];
}

const safe = (text) => String(text).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

/** A drawing as the text of an SVG picture, for an application that takes one. */
export function pictureOf(drawing) {
  if (typeof drawing === 'string') return safe(drawing);
  const [name, attributes, ...inside] = drawing;
  const written = Object.entries(attributes).map(([key, value]) => ` ${key}="${safe(value)}"`).join('');
  return `<${name}${written}>${inside.map(pictureOf).join('')}</${name}>`;
}
