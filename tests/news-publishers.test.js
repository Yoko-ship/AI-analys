import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { KNOWN_PUBLISHERS, publisherInitial, publisherLogo } from '../frontend/src/features/news/publisherLogos.js';

const { sources } = JSON.parse(readFileSync(new URL('../news_sources.json', import.meta.url), 'utf8'));

test('every source we collect from has a decided logo and every logo file exists', () => {
  const shown = sources.filter(s => s.enabled && !s.hidden && !s.paywall).map(s => s.name);
  assert.deepEqual(shown.filter(name => !KNOWN_PUBLISHERS.includes(name)), []);
  for (const name of KNOWN_PUBLISHERS) {
    const src = publisherLogo(name);
    if (src) assert.ok(existsSync(new URL(`../frontend/public${src}`, import.meta.url)), src);
  }
});

test('a publisher without a logo shows its initial', () => {
  assert.equal(publisherLogo('Новое издание'), null);
  assert.equal(publisherLogo('constructor'), null);
  assert.equal(publisherInitial('«новое» издание'), 'Н');
  assert.equal(publisherInitial(''), '');
});
