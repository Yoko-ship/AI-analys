import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { NEWS_PERIODS, REGION_CODES, REGION_NAMES, newsQuery, nextPeriod, periodDates, storyCount } from '../frontend/src/features/news/newsRegions.js';
import { REGION_SHAPES, MAP_WIDTH, MAP_HEIGHT } from '../frontend/src/features/news/regionMapPaths.js';
import { MAX_ZOOM, WEST_TO_EAST, regionBounds, regionZoom } from '../frontend/src/features/news/regionZoom.js';
import { visibleShare } from '../frontend/src/features/news/regionStrip.js';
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

test('the number of stories is said in full and agrees with its noun', () => {
  for (const [listed, total, language, said] of [
    [0, undefined, 'ru', '0 материалов'], [1, undefined, 'ru', '1 материал'], [4, 4, 'ru', '4 материала'],
    [5, 5, 'ru', '5 материалов'], [11, 11, 'ru', '11 материалов'], [21, 21, 'ru', '21 материал'], [112, 112, 'ru', '112 материалов'],
    // After «из» the noun follows the total, in the genitive.
    [60, 284, 'ru', '60 из 284 материалов'], [200, 301, 'ru', '200 из 301 материала'], [200, 311, 'ru', '200 из 311 материалов'],
    [1, 1, 'en', '1 story'], [4, undefined, 'en', '4 stories'], [60, 412, 'en', '60 of 412 stories'],
    [4, 4, 'uz', '4 material'], [60, 412, 'uz', '412 tadan 60 material'],
    [3, 3, undefined, '3 материала'],
  ]) assert.equal(storyCount(listed, total, language), said);
});

test('a chosen region is brought to the middle of the map and stays inside it', () => {
  assert.deepEqual(regionBounds('M10,20L30,5.5L12,40Z'), { left: 10, top: 5.5, right: 30, bottom: 40 });
  assert.deepEqual(regionZoom(null), { scale: 1, x: 0, y: 0 });
  for (const code of REGION_CODES) {
    const { scale, x, y } = regionZoom(code), box = regionBounds(REGION_SHAPES[code].d);
    assert.ok(scale > 1 && scale <= MAX_ZOOM, code);
    const [left, right] = [box.left, box.right].map(v => v * scale + x), [top, bottom] = [box.top, box.bottom].map(v => v * scale + y);
    assert.ok(left >= 0 && right <= MAP_WIDTH && top >= 0 && bottom <= MAP_HEIGHT, code);
    assert.ok(Math.abs((left + right) / 2 - MAP_WIDTH / 2) < 1 && Math.abs((top + bottom) / 2 - MAP_HEIGHT / 2) < 1, code);
  }
  // The capital is a speck: filling the drawing with it would lose its surroundings.
  assert.equal(regionZoom('tc').scale, MAX_ZOOM);
});

test('regions arrive from west to east', () => {
  assert.equal(WEST_TO_EAST.length, 14);
  assert.deepEqual([WEST_TO_EAST[0], WEST_TO_EAST.at(-1)], ['kk', 'an']);
});

test('every region has its own colour in each theme, seen on the panel and apart from its neighbours', () => {
  const css = readFileSync(new URL('../frontend/src/theme.css', import.meta.url), 'utf8');
  const linear = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(c => c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4);
  const light = ([r, g, b]) => .2126 * r + .7152 * g + .0722 * b;
  // OKLab: equal distances look equally different.
  const lab = ([r, g, b]) => {
    const [l, m, s] = [.4122 * r + .5363 * g + .0515 * b, .2119 * r + .6807 * g + .1074 * b, .0883 * r + .2817 * g + .63 * b].map(Math.cbrt);
    return [.2105 * l + .7936 * m - .0041 * s, 1.978 * l - 2.4286 * m + .4506 * s, .0259 * l + .7828 * m - .8087 * s];
  };
  const points = code => new Set(REGION_SHAPES[code].d.match(/[\d.]+,[\d.]+/g));
  for (const [theme, panel] of [['light', '#ffffff'], ['dark', '#11141b']]) {
    const block = css.slice(css.indexOf(`html[data-theme="${theme}"]`)).match(/\{[^}]+\}/)[0];
    const colour = Object.fromEntries(REGION_CODES.map(code => [code, linear(block.match(new RegExp(`--region-${code}: (#[0-9a-f]{6});`))[1])]));
    for (const code of REGION_CODES) {
      const [low, high] = [light(colour[code]), light(linear(panel))].sort((a, b) => a - b);
      assert.ok((high + .05) / (low + .05) >= 3, `${theme} ${code}`);
      for (const other of REGION_CODES.slice(REGION_CODES.indexOf(code) + 1)) {
        const [here, there] = [lab(colour[code]), lab(colour[other])];
        const apart = Math.hypot(...here.map((v, i) => v - there[i]));
        const near = points(other);
        const neighbours = [...points(code)].filter(p => near.has(p)).length >= 2;
        assert.ok(apart >= (neighbours ? .15 : .07), `${theme} ${code}-${other} ${apart}`);
      }
    }
  }
});

test('a period is named by its first and last day', () => {
  const month = { start: '2026-11-16', end: '2026-12-15' };
  assert.equal(periodDates(month, 'ru'), '16 ноября — 15 декабря');
  assert.equal(periodDates(month, 'en'), '16 November — 15 December');
  assert.equal(periodDates(month, 'uz'), '16-noyabr — 15-dekabr');
  assert.equal(periodDates({ start: '2026-12-18', end: '2027-01-16' }, 'en'), '18 December 2026 — 16 January 2027');
  assert.equal(periodDates(null, 'ru'), '');
});

test('an empty region offers the next longer period, and the longest offers none', () => {
  assert.deepEqual(NEWS_PERIODS.map(nextPeriod), [30, 90, null]);
});

test('the bar under the region row covers what is in sight', () => {
  const buttons = [{ code: 'tc', left: 0, width: 100 }, { code: 'bu', left: 108, width: 100 }, { code: 'sa', left: 216, width: 100 }];
  assert.deepEqual(visibleShare(buttons, { left: 0, width: 160, total: 316 }), { start: 0, size: 160 / 316, codes: ['tc', 'bu'] });
  assert.deepEqual(visibleShare(buttons, { left: 156, width: 160, total: 316 }).codes, ['bu', 'sa']);
  assert.deepEqual(visibleShare(buttons, { left: 0, width: 400, total: 316 }), { start: 0, size: 1, codes: ['tc', 'bu', 'sa'] });
});
