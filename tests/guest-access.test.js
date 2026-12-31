import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGuestAccess, GUEST_PASS_KEY, guestView, installGuestAccess } from '../frontend/src/lib/guestAccess.js';

// The website and the mobile app read market data without an account: they ask the
// server for a guest pass once and send it with the data reads of a guest.
const DAY = 86_400_000;
const NOW = 1_800_000_000_000;

function storage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, String(value)), removeItem: (key) => values.delete(key) };
}
const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), { status, headers });
const saved = (pass, days = 20) => ({ [GUEST_PASS_KEY]: JSON.stringify({ pass, expires_at: (NOW + days * DAY) / 1000 }) });

/** A server that knows which passes are good; `calls` records what reached it. */
function setup({ good = ['p1', 'p2'], issue = null, initial = {}, read = null, origin = 'https://localhost', native = true } = {}) {
  const calls = [];
  let issued = 0;
  const server = async (input, init = {}) => {
    const request = input instanceof Request ? input : null;
    const url = request ? new URL(request.url).pathname : String(input);
    const headers = new Headers(init.headers || request?.headers);
    const call = { url, method: init.method || request?.method || 'GET', pass: headers.get('X-App-Guest'), auth: headers.get('Authorization') };
    calls.push(call);
    if (url === '/api/app/guest') {
      if (issue) return issue();
      return json({ ok: true, pass: good[issued++], expires_at: (NOW + 30 * DAY) / 1000 });
    }
    if (read) return read(call);
    if (call.auth) return json({ ok: true });
    return good.includes(call.pass) ? json({ ok: true }) : json({ detail: 'no' }, 401, call.pass ? { 'X-App-Guest': 'renew' } : {});
  };
  const store = storage(initial);
  const win = {
    ...(native ? { Capacitor: { isNativePlatform: () => true } } : {}),
    location: { origin, href: `${origin}/` },
    localStorage: store,
    fetch: server,
  };
  const guest = createGuestAccess({ storage: store, fetcher: server, now: () => NOW });
  installGuestAccess(win, guest);
  return { win, guest, calls, store };
}

test('the first reads wait for one pass and share it', async () => {
  const { win, guest, calls, store } = setup();
  assert.equal(guest.getSnapshot(), 'open');
  const answers = await Promise.all(['/api/market/stocks?type=stock', '/api/companies', '/api/securities'].map((path) => win.fetch(path)));
  assert.deepEqual(answers.map((answer) => answer.status), [200, 200, 200]);
  assert.equal(calls.filter((call) => call.url === '/api/app/guest').length, 1);
  assert.deepEqual(calls.slice(1).map((call) => call.pass), ['p1', 'p1', 'p1']);
  assert.equal(JSON.parse(store.getItem(GUEST_PASS_KEY)).pass, 'p1');
});

test('a stored pass is reused until its last day', async () => {
  const fresh = setup({ good: ['kept', 'p2'], initial: saved('kept') });
  await fresh.win.fetch('/api/companies');
  assert.deepEqual(fresh.calls.map((call) => call.url), ['/api/companies']);
  const old = setup({ initial: saved('old', 0.5) });
  await old.win.fetch('/api/companies');
  assert.equal(old.calls[1].pass, 'p1');
});

test('the pass goes only to the data reads of someone without an account', async () => {
  const { win, calls } = setup({ initial: saved('p1') });
  await win.fetch('/api/market/stocks', { headers: { Authorization: 'Bearer member' } });
  await win.fetch('/api/auth/options');
  await win.fetch('/api/track', { method: 'POST', body: '{}' });
  await win.fetch('/logos/HMKB.png');
  await win.fetch('https://cbu.uz/api/rates');
  assert.deepEqual(calls.map((call) => call.pass), [null, null, null, null, null]);
  await win.fetch(new Request('https://localhost/api/news/feed', { headers: { Accept: 'application/json' } }));
  assert.equal(calls.at(-1).pass, 'p1');
});

test('a pass the server no longer accepts is replaced once and the read repeated', async () => {
  const { win, calls } = setup({ good: ['p1'], initial: saved('revoked') });
  const answers = await Promise.all([win.fetch('/api/companies'), win.fetch('/api/securities')]);
  assert.deepEqual(answers.map((answer) => answer.status), [200, 200]);
  assert.equal(calls.filter((call) => call.url === '/api/app/guest').length, 1);
});

test('a route that needs an account is refused once, without asking for another pass', async () => {
  const { win, calls, guest } = setup({ initial: saved('p1'), read: () => json({ detail: 'Authorization header is required' }, 401) });
  assert.equal((await win.fetch('/api/company/HMKB/forecast')).status, 401);
  assert.equal(calls.length, 1);
  assert.equal(guest.getSnapshot(), 'open');
});

test('when the server turns guest access off the app goes back to signing in', async () => {
  const seen = [];
  const { win, guest, store, calls } = setup({ good: [], initial: saved('p1'), issue: () => json({ detail: 'off' }, 404) });
  guest.subscribe(() => seen.push(guest.getSnapshot()));
  assert.equal((await win.fetch('/api/companies')).status, 401);
  assert.equal(guest.getSnapshot(), 'closed');
  assert.deepEqual(seen, ['closed']);
  assert.equal(store.getItem(GUEST_PASS_KEY), null);
  // Closed is for this run only, and it does not keep asking.
  await win.fetch('/api/securities');
  assert.equal(calls.filter((call) => call.url === '/api/app/guest').length, 1);
});

test('no connection or a busy server is not a refusal: the next read asks again', async () => {
  const answers = [() => { throw new TypeError('offline'); }, () => json({}, 429), () => json({ ok: true, pass: 'p1', expires_at: (NOW + 30 * DAY) / 1000 })];
  const { win, guest } = setup({ issue: () => answers.shift()() });
  assert.equal((await win.fetch('/api/companies')).status, 401);
  assert.equal((await win.fetch('/api/companies')).status, 401);
  assert.equal(guest.getSnapshot(), 'open');
  assert.equal((await win.fetch('/api/companies')).status, 200);
});

test('a phone that blocks storage still gets a pass for this run', async () => {
  const blocked = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); }, removeItem() { throw new Error('blocked'); } };
  const guest = createGuestAccess({ storage: blocked, fetcher: async () => json({ ok: true, pass: 'p1', expires_at: (NOW + 30 * DAY) / 1000 }), now: () => NOW });
  assert.equal(await guest.pass(), 'p1');
  assert.equal(await guest.pass(), 'p1');
});

const website = (options) => setup({ native: false, origin: 'https://uzstock.uz', ...options });

test('the website asks for one pass and sends it only with a guest\'s own data reads', async () => {
  const { win, calls } = website();
  const answers = await Promise.all(['/api/market/stocks?type=stock', '/api/companies', '/api/news/feed'].map((path) => win.fetch(path)));
  assert.deepEqual(answers.map((answer) => answer.status), [200, 200, 200]);
  assert.equal(calls.filter((call) => call.url === '/api/app/guest').length, 1);
  await win.fetch('/api/market/stocks', { headers: { Authorization: 'Bearer member' } });
  await win.fetch('/api/track', { method: 'POST', body: '{}' });
  await win.fetch('/logos/HMKB.png');
  await win.fetch('https://cbu.uz/api/rates');
  assert.deepEqual(calls.slice(-4).map((call) => call.pass), [null, null, null, null]);
});

test('what anyone may read is read without a pass, and does not ask for one', async () => {
  for (const { win, calls } of [website(), setup()]) {
    for (const path of ['/api/landing', '/api/config', '/api/market/quotes-time', '/api/campaigns/autumn/visit', '/api/auth/options']) await win.fetch(path);
    assert.deepEqual(calls.map((call) => [call.url, call.pass]), [['/api/landing', null], ['/api/config', null], ['/api/market/quotes-time', null], ['/api/campaigns/autumn/visit', null], ['/api/auth/options', null]]);
  }
});

test('when the server refuses the website a pass the sign-in wall returns', async () => {
  const { win, guest, calls } = website({ good: [], issue: () => json({ detail: 'off' }, 404) });
  assert.equal((await win.fetch('/api/companies')).status, 401);
  assert.equal(guest.getSnapshot(), 'closed');
  await win.fetch('/api/securities');
  assert.equal(calls.filter((call) => call.url === '/api/app/guest').length, 1);
});

test('market, company and news screens open without an account; personal ones do not', () => {
  for (const view of ['market', 'heatmap', 'issuers', 'company', 'chart', 'bond', 'companyCompare', 'bankfx', 'news', 'newsArticle', 'announcementArticle', 'feedback', 'backtest']) {
    assert.equal(guestView(view), true, view);
  }
  for (const view of ['profile', 'watchlist', 'portfolio', 'admin', 'catalog', 'something-new']) assert.equal(guestView(view), false, view);
});
