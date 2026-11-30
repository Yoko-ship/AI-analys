import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dataFetch } from '../frontend/src/session/dataFetch.js';

test('data reads send the current session only to the same-origin API', async t => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (...args) => { calls.push(args); return new Response('{}'); });
  const previous = globalThis.localStorage;
  globalThis.localStorage = { getItem: () => 'member' };
  t.after(() => { if (previous) globalThis.localStorage = previous; else delete globalThis.localStorage; });
  await dataFetch('/api/news/feed');
  assert.equal(calls[0][1].headers.get('Authorization'), 'Bearer member');
  assert.equal(calls[0][1].cache, 'no-store');
  await dataFetch('https://outside.example/api/news/feed');
  assert.equal(calls[1][1].headers, undefined);
});
