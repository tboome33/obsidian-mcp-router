/**
 * The memory panel's shared look (src/helpers/memory-look.mjs): one place for
 * its colours and its brain, whatever application draws it. Invented names.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseHTML } from 'linkedom';

import { BRAIN_COLORS, LOOK_COLORS, ZONE_COLORS, brainDrawing, legendColor, pictureOf } from '../src/helpers/memory-look.mjs';

const css = fs.readFileSync(new URL('../src/memory-page/page.css', import.meta.url), 'utf8');
const words = { primary: 'principal', hooks: 'Hooks', family: 'Family' };
const draw = (more = {}) => pictureOf(brainDrawing({ primary: 'comete', zones: [], isFamilyOn: false, words, ...more }));
const parse = (svg) => parseHTML(`<html><body>${svg}</body></html>`).document;

test('the page writes the shared colours, light then dark', () => {
  for (const name of ['accent', 'tile', 'edge', 'line']) {
    const [light, dark] = LOOK_COLORS[name];
    assert.ok(css.includes(`--${name}: light-dark(${light}, ${dark});`), name);
  }
});

test('a zone for each linked vault, coloured by its state', () => {
  const states = ['open', 'closed', 'unreachable', 'paused', 'unknown'];
  const zones = [...parse(draw({ zones: states.map((state) => ({ state })) })).querySelectorAll('path[data-tab="secondary"]')];
  assert.deepEqual(zones.map((z) => z.getAttribute('fill')), states.map((s) => ZONE_COLORS[s]));
  assert.equal(new Set(states.map(legendColor)).size, states.length);
});

test('a state nobody knows is drawn as unknown, and the heart is lit only by the family vault', () => {
  const zone = parse(draw({ zones: [{ state: 'other' }] })).querySelector('path[data-tab="secondary"]');
  assert.equal(zone.getAttribute('fill'), ZONE_COLORS.unknown);
  const heart = (isFamilyOn) => parse(draw({ isFamilyOn })).querySelector('[data-tab="family"]').getAttribute('fill');
  assert.deepEqual([heart(true), heart(false)], [BRAIN_COLORS.family, BRAIN_COLORS.familyOff]);
});

test('a vault\'s name goes in as text, never as markup', () => {
  const svg = draw({ primary: '<a "b">&' });
  assert.ok(svg.includes('&lt;a &quot;b&quot;&gt;&amp;'));
  assert.ok(!svg.includes('<a '));
});

test('many linked vaults: a zone each, and no numbers on top of one another', () => {
  const doc = parse(draw({ zones: Array.from({ length: 30 }, () => ({ state: 'open' })) }));
  assert.equal(doc.querySelectorAll('path[data-tab="secondary"]').length, 30);
  assert.ok(![...doc.querySelectorAll('text')].some((n) => /^\d+$/.test(n.textContent)));
});
