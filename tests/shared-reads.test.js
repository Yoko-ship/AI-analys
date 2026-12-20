import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSharedReads } from '../frontend/src/session/sharedReads.js';

const ORIGIN = 'https://uzstock.test';

function setup({ respond } = {}) {
  let clock = 1_000;
  const calls = [];
  const pending = [];
  const network = (input, init = {}) => {
    calls.push({ url: String(input), init });
    if (respond) return Promise.resolve(respond(String(input), init, calls.length));
    return new Promise((resolve, reject) => pending.push({ resolve, reject }));
  };
  const reads = createSharedReads({ fetch: network, now: () => clock, origin: () => ORIGIN });
  return { reads, calls, pending, tick: ms => { clock += ms; } };
}

const json = (body, { status = 200, maxAge } = {}) => new Response(JSON.stringify(body), {
  status, headers: { 'Content-Type': 'application/json', ...(maxAge ? { 'X-Max-Age': String(maxAge) } : {}) },
});
const member = (token = 'member') => ({ headers: new Headers({ Authorization: `Bearer ${token}` }) });

test('pages asking for the same data at the same moment share one request', async () => {
  const { reads, calls, pending } = setup();
  const first = reads.fetch('/api/market/changes', member());
  const second = reads.fetch('/api/market/changes', member());
  assert.equal(calls.length, 1);
  pending[0].resolve(json({ ok: true, changes: { UZMK: 1 } }));
  const [a, b] = await Promise.all([first, second]);
  assert.deepEqual(await a.json(), { ok: true, changes: { UZMK: 1 } });
  assert.deepEqual(await b.json(), { ok: true, changes: { UZMK: 1 } });
});

test('an answer is reused while the server says it is fresh, then asked again', async () => {
  const { reads, calls, tick } = setup({ respond: (url, init, n) => json({ ok: true, n }, { maxAge: 15 }) });
  assert.equal((await (await reads.fetch('/api/market/stocks?type=stock', member())).json()).n, 1);
  tick(14_000);
  assert.equal((await (await reads.fetch('/api/market/stocks?type=stock', member())).json()).n, 1);
  assert.equal(calls.length, 1);
  tick(1_001);
  assert.equal((await (await reads.fetch('/api/market/stocks?type=stock', member())).json()).n, 2);
  assert.equal(calls.length, 2);
});

test('an answer without declared freshness is never reused once it arrived', async () => {
  const { reads, calls } = setup({ respond: (url, init, n) => json({ ok: true, n }) });
  await reads.fetch('/api/profile', member());
  await reads.fetch('/api/profile', member());
  assert.equal(calls.length, 2);
});

test('failures are not kept: an error status, an ok:false answer or a network error', async () => {
  for (const answer of [() => json({ detail: 'x' }, { status: 500, maxAge: 300 }), () => json({ ok: false }, { maxAge: 300 })]) {
    const { reads, calls } = setup({ respond: answer });
    await reads.fetch('/api/price-history/UZMK', member());
    await reads.fetch('/api/price-history/UZMK', member());
    assert.equal(calls.length, 2);
  }
  const { reads, calls, pending } = setup();
  const first = reads.fetch('/api/price-history/UZMK', member());
  const second = reads.fetch('/api/price-history/UZMK', member());
  pending[0].reject(new TypeError('offline'));
  await assert.rejects(first, /offline/);
  await assert.rejects(second, /offline/);
  reads.fetch('/api/price-history/UZMK', member());
  assert.equal(calls.length, 2);
});

test('one account never receives another account\'s kept answer', async () => {
  const { reads, calls } = setup({ respond: (url, init) => json({ ok: true, who: init.headers.get('Authorization') }, { maxAge: 300 }) });
  await reads.fetch('/api/companies', member('alice'));
  const answer = await (await reads.fetch('/api/companies', member('bob'))).json();
  assert.equal(answer.who, 'Bearer bob');
  // Back to the first account: its old answer went when the account changed.
  await reads.fetch('/api/companies', member('alice'));
  assert.equal(calls.length, 3);
});

test('a change the member makes drops kept answers, so the next read is current', async () => {
  const { reads, calls } = setup({ respond: (url, init, n) => json({ ok: true, n }, { maxAge: 300 }) });
  await reads.fetch('/api/securities', member());
  await reads.fetch('/api/favorites/UZMK', { ...member(), method: 'POST' });
  await reads.fetch('/api/securities', member());
  assert.equal(calls.filter(call => call.url.endsWith('/api/securities')).length, 2);
});

test('an explicit refresh replaces the kept answer for the same data', async () => {
  const { reads, calls } = setup({ respond: (url, init, n) => json({ ok: true, n }, { maxAge: url.includes('refresh') ? 0 : 15 }) });
  await reads.fetch('/api/market/stocks?type=stock', member());
  await reads.fetch('/api/market/stocks?type=stock&refresh=true', member());
  const after = await (await reads.fetch('/api/market/stocks?type=stock', member())).json();
  assert.equal(after.n, 3);
  assert.equal(calls.length, 3);
});

test('a non-API address and another site go straight to the network', async () => {
  const { reads, calls } = setup({ respond: () => json({ ok: true }, { maxAge: 300 }) });
  await reads.fetch('/assets/logo.svg');
  await reads.fetch('/assets/logo.svg');
  await reads.fetch('https://other.example/api/x');
  await reads.fetch('https://other.example/api/x');
  assert.equal(calls.length, 4);
});

test('callers that can cancel still share; one cancel ends only its own read', async () => {
  const { reads, calls, pending } = setup();
  const leaving = new AbortController();
  const staying = new AbortController();
  const left = reads.fetch('/api/news/feed', { ...member(), signal: leaving.signal });
  const stayed = reads.fetch('/api/news/feed', { ...member(), signal: staying.signal });
  assert.equal(calls.length, 1);
  leaving.abort();
  await assert.rejects(left, error => error.name === 'AbortError');
  assert.equal(calls[0].init.signal.aborted, false);
  pending[0].resolve(json({ ok: true, items: [] }));
  assert.deepEqual(await (await stayed).json(), { ok: true, items: [] });
});

test('a caller that cannot cancel keeps the shared read alive when another cancels', async () => {
  const { reads, calls, pending } = setup();
  const plain = reads.fetch('/api/companies', member());
  const controller = new AbortController();
  const cancelled = reads.fetch('/api/companies', { ...member(), signal: controller.signal });
  controller.abort();
  await assert.rejects(cancelled, error => error.name === 'AbortError');
  assert.equal(calls[0].init.signal.aborted, false);
  pending[0].resolve(json({ ok: true }));
  assert.deepEqual(await (await plain).json(), { ok: true });
});

test('when every caller cancels, the request itself is cancelled and nothing is kept', async () => {
  const { reads, calls } = setup({ respond: undefined });
  const controller = new AbortController();
  const read = reads.fetch('/api/news/feed?q=a', { ...member(), signal: controller.signal });
  controller.abort();
  await assert.rejects(read, error => error.name === 'AbortError');
  assert.equal(calls[0].init.signal.aborted, true);
  reads.fetch('/api/news/feed?q=a', member());
  assert.equal(calls.length, 2);
});

test('an answer with no body is shared without breaking', async () => {
  const { reads } = setup({ respond: () => new Response(null, { status: 204, headers: { 'X-Max-Age': '60' } }) });
  const [a, b] = await Promise.all([reads.fetch('/api/notifications/seen', member()), reads.fetch('/api/notifications/seen', member())]);
  assert.equal(a.status, 204);
  assert.equal(b.status, 204);
});

test('an answer the page fetched before the app started is kept like any other', async () => {
  const { reads, calls } = setup({ respond: () => json({ ok: true, late: true }, { maxAge: 300 }) });
  const early = json({ ok: true, early: true }, { maxAge: 300 });
  const adopted = await reads.adopt('/api/market/changes', member(), early);
  assert.deepEqual(await adopted.json(), { ok: true, early: true });
  assert.deepEqual(await (await reads.fetch('/api/market/changes', member())).json(), { ok: true, early: true });
  assert.equal(calls.length, 0);
});

test('a public read between member reads keeps the member\'s answers, and is never served to the member', async () => {
  const { reads, calls } = setup({ respond: (url, init) => json({ ok: true, who: new Headers(init.headers).get('Authorization') || 'guest' }, { maxAge: 300 }) });
  await reads.fetch('/api/market/changes', member());
  await reads.fetch('/api/config');
  const kept = await (await reads.fetch('/api/market/changes', member())).json();
  assert.equal(kept.who, 'Bearer member');
  const guest = await (await reads.fetch('/api/market/changes')).json();
  assert.equal(guest.who, 'guest');
  assert.equal(calls.length, 3);
});
