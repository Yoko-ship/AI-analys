import test from 'node:test';
import assert from 'node:assert/strict';
import { priceTicks } from '../frontend/src/features/company/priceTicks.js';
import { heatStep } from '../frontend/src/features/market/heatStep.js';

// The mobile app's own pictures (uzstock-mobile docs/DESIGN.md §6).
test('the price line has a few round marks at any scale', () => {
  assert.deepEqual(priceTicks(980, 3500), [1000, 2000, 3000]);
  assert.deepEqual(priceTicks(829, 829), []);
  for (const [low, high] of [[0.02, 0.031], [6.1, 6.9], [85, 110], [471200, 890000]]) {
    const ticks = priceTicks(low, high);
    assert.ok(ticks.length >= 1 && ticks.length <= 5, `${low}–${high}: ${ticks}`);
    assert.ok(ticks.every((tick) => tick >= low && tick <= high));
  }
});

test('a map tile is coloured by the size of the move', () => {
  assert.deepEqual([-20, -10, -2, -0.5, 0, 0.6, 2.3, 5.7].map(heatStep), [0, 0, 1, 2, 3, 4, 5, 6]);
  assert.equal(heatStep(null), 3);
});
