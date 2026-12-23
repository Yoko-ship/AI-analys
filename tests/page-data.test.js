import test from 'node:test';
import assert from 'node:assert/strict';
import { createPageData } from '../frontend/src/lib/pageData.js';
import { canPreload, preloadWhenIdle } from '../frontend/src/lib/preloadViews.js';

test('a page finds the answer it received last time until it is too old to show', () => {
  let now = 0;
  const data = createPageData({ owner: () => 'a', now: () => now, maxAge: 100 });
  assert.equal(data.peek('/feed'), undefined);
  data.keeper('/feed')({ items: [1] });
  now = 100;
  assert.deepEqual(data.peek('/feed'), { items: [1] });
  now = 101;
  assert.equal(data.peek('/feed'), undefined);
});

test('a change of account drops everything, including an answer still on its way', () => {
  let owner = 'first';
  const data = createPageData({ owner: () => owner });
  data.keeper('/kept')('first reader');
  const late = data.keeper('/late');
  owner = 'second';
  late('first reader');
  assert.equal(data.peek('/kept'), undefined);
  assert.equal(data.peek('/late'), undefined);
  owner = 'first';
  assert.equal(data.peek('/kept'), undefined);
});

test('only the most recent pages are kept', () => {
  const data = createPageData({ owner: () => '', maxEntries: 2 });
  for (const key of ['a', 'b', 'a', 'c']) data.keeper(key)(key);
  assert.deepEqual(['a', 'b', 'c'].map(data.peek), ['a', undefined, 'c']);
});

test('pages are downloaded one at a time, and a failed one does not stop the rest', async () => {
  // The idle moments are given by hand: a fixed wait in real time ended before
  // the second download on a busy machine.
  const order = [], idle = [];
  const settled = () => new Promise(resolve => setImmediate(resolve));
  const view = name => ({ preload: () => new Promise((resolve, reject) => { order.push({ name, resolve, reject }); }) });
  const names = () => order.map(({ name }) => name);
  const browser = { navigator: {}, requestIdleCallback: run => idle.push(run) };
  preloadWhenIdle([view('market'), view('news'), view('catalog')], browser);
  assert.deepEqual(names(), []);
  idle.shift()();
  await settled();
  assert.deepEqual(names(), ['market']);
  assert.equal(idle.length, 0, 'the next page waits for the one being downloaded');
  order[0].reject(new Error('offline'));
  await settled();
  idle.shift()();
  assert.deepEqual(names(), ['market', 'news']);
  order[1].resolve();
  await settled();
  idle.shift()();
  assert.deepEqual(names(), ['market', 'news', 'catalog']);
});

test('a slow or metered connection keeps its traffic for the page being read', () => {
  assert.equal(canPreload(undefined), true);
  assert.equal(canPreload({ effectiveType: '4g' }), true);
  assert.equal(canPreload({ effectiveType: '3g' }), true);
  assert.equal(canPreload({ effectiveType: '2g' }), false);
  assert.equal(canPreload({ effectiveType: 'slow-2g' }), false);
  assert.equal(canPreload({ saveData: true, effectiveType: '4g' }), false);
});
