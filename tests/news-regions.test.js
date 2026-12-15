import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { REGION_CODES, REGION_NAMES, newsQuery, storyCount } from '../frontend/src/features/news/newsRegions.js';
import { REGION_SHAPES, MAP_WIDTH, MAP_HEIGHT } from '../frontend/src/features/news/regionMapPaths.js';
import { newsDaysFromLocation, newsRegionFromLocation } from '../frontend/src/features/news/newsRouting.js';

const at = (search, read) => {
  const previous = globalThis.window;
  globalThis.window = { location: { search } };
  try { return read(); } finally {
    if (previous === undefined) delete globalThis.window; else globalThis.window = previous;
  }
};

test('the page and the server know the same 14 regions', () => {
  const server = readFileSync(new URL('../news_regions.py', import.meta.url), 'utf8').match(/^REGIONS = \((.+)\)$/m)[1];
  assert.deepEqual([...REGION_CODES].sort(), server.match(/\w+/g).sort());
  assert.equal(REGION_CODES.length, 14);
});

test('every region has a name in each language and a shape inside the map', () => {
  for (const language of ['ru', 'uz', 'en']) {
    const names = REGION_CODES.map(code => REGION_NAMES[language][code]);
    assert.ok(names.every(Boolean), language);
    assert.equal(new Set(names).size, 14, language);
  }
  for (const code of REGION_CODES) {
    const { d, x, y } = REGION_SHAPES[code];
    assert.match(d, /^M[\d.,LMZ]+Z$/, code);
    const numbers = d.match(/[\d.]+/g).map(Number);
    assert.equal(numbers.length % 2, 0, code);
    const xs = numbers.filter((_, i) => i % 2 === 0), ys = numbers.filter((_, i) => i % 2);
    assert.ok(Math.max(...xs) <= MAP_WIDTH && Math.max(...ys) <= MAP_HEIGHT, code);
    // The label stands on its own region, so a mistyped shape cannot pass unseen.
    assert.ok(x > Math.min(...xs) && x < Math.max(...xs) && y > Math.min(...ys) && y < Math.max(...ys), code);
  }
});

test('neighbouring regions share their borders', () => {
  const points = code => new Set(REGION_SHAPES[code].d.match(/[\d.]+,[\d.]+/g));
  for (const pair of ['bu-na', 'sa-ji', 'qa-su', 'tr-si', 'nm-fe', 'an-fe', 'an-nm', 'kk-xo', 'kk-na', 'tr-tc', 'sa-na', 'sa-qa', 'qa-bu', 'si-ji', 'nm-tr']) {
    const [a, b] = pair.split('-').map(points);
    assert.ok([...a].filter(p => b.has(p)).length >= 4, pair);
  }
});

test('region and period are read from the address, and nonsense falls back', () => {
  assert.equal(at('?region=sa&days=90', newsRegionFromLocation), 'sa');
  assert.equal(at('?region=sa&days=90', newsDaysFromLocation), 90);
  for (const search of ['', '?region=xx&days=45', '?region=constructor&days=abc', '?tab=corporate&region=sa&days=90']) {
    assert.equal(at(search, newsRegionFromLocation), null, search);
    assert.equal(at(search, newsDaysFromLocation), 30, search);
  }
});

test('the address keeps every choice that applies to the open tab', () => {
  assert.equal(newsQuery({ tab: 'general', instrument: 'all', region: null, days: 30 }), '');
  assert.equal(newsQuery({ tab: 'general', instrument: 'all', region: 'sa', days: 90 }), '?region=sa&days=90');
  assert.equal(newsQuery({ tab: 'corporate', instrument: 'bond', region: 'sa', days: 7 }), '?tab=corporate&instrument=bond');
  assert.equal(newsQuery({ tab: 'calendar', instrument: 'stock', region: 'sa', days: 7 }), '?tab=calendar');
});

test('the header says how many stories of the total are listed', () => {
  assert.equal(storyCount(60, 412, 'ru'), '60 из 412');
  assert.equal(storyCount(60, 412, 'en'), '60 of 412');
  assert.equal(storyCount(60, 412, 'uz'), '412 tadan 60');
  assert.equal(storyCount(12, 12, 'ru'), '12');
  assert.equal(storyCount(12, undefined, 'ru'), '12');
});
