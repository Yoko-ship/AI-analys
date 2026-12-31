import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  API_ORIGIN, installServerOrigin, isNativeApp, markInternalTraffic, nativeView, prepareNativeDocument, serverUrl, syncSystemBars, testGuestCredentials,
} from '../frontend/src/lib/nativeApp.js';

// The Android app (uzstock-mobile) serves this build from https://localhost.
// Every request the site makes to its own server must leave for uzstock.uz,
// or Capacitor answers it with index.html.
const nativeWindow = (fetchImpl) => ({
  Capacitor: { isNativePlatform: () => true },
  location: { origin: 'https://localhost', href: 'https://localhost/market' },
  fetch: fetchImpl,
  navigator: { sendBeacon: () => true },
});

test('only a Capacitor native platform counts as the app', () => {
  assert.equal(isNativeApp({}), false);
  assert.equal(isNativeApp({ Capacitor: { isNativePlatform: () => false } }), false);
  assert.equal(isNativeApp(nativeWindow()), true);
});

test('server paths go to uzstock.uz; bundled files and other sites stay put', async () => {
  const calls = [];
  const win = nativeWindow(async (input, init) => { calls.push([input, init]); return new Response('{}'); });
  installServerOrigin(win);
  await win.fetch('/api/market/stocks?type=stock', { headers: { Authorization: 'Bearer t' } });
  await win.fetch('https://localhost/api/auth/me');
  await win.fetch(new URL('https://localhost/logos/HMKB.png'));
  await win.fetch('/assets/index-abc.mjs');
  await win.fetch('https://cbu.uz/ru/arkhiv-kursov-valyut/json/');
  assert.equal(calls[0][0], `${API_ORIGIN}/api/market/stocks?type=stock`);
  assert.equal(calls[0][1].headers.Authorization, 'Bearer t');
  assert.equal(calls[1][0], `${API_ORIGIN}/api/auth/me`);
  assert.equal(calls[2][0], `${API_ORIGIN}/logos/HMKB.png`);
  assert.equal(calls[3][0], '/assets/index-abc.mjs');
  assert.equal(calls[4][0], 'https://cbu.uz/ru/arkhiv-kursov-valyut/json/');
});

test('a Request object keeps its method, headers and body when redirected', async () => {
  const calls = [];
  const win = nativeWindow(async (input) => { calls.push(input); return new Response('{}'); });
  installServerOrigin(win);
  await win.fetch(new Request('https://localhost/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"email":"a@b.uz"}',
  }));
  assert.equal(calls[0].url, `${API_ORIGIN}/api/auth/login`);
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].headers.get('Content-Type'), 'application/json');
  assert.equal(await calls[0].text(), '{"email":"a@b.uz"}');
});

test('beacons are sent as requests to the server, which the app can make', async () => {
  const calls = [];
  const win = nativeWindow(async (input, init) => { calls.push([input, init]); return new Response(''); });
  installServerOrigin(win);
  assert.equal(win.navigator.sendBeacon('/api/track', '{"e":"view"}'), true);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(calls[0][0], `${API_ORIGIN}/api/track`);
  assert.equal(calls[0][1].method, 'POST');
  assert.equal(calls[0][1].body, '{"e":"view"}');
});

test('installing twice wraps fetch once', async () => {
  const calls = [];
  const win = nativeWindow(async (input) => { calls.push(input); return new Response('{}'); });
  installServerOrigin(win);
  installServerOrigin(win);
  await win.fetch('/api/x');
  assert.equal(calls[0], `${API_ORIGIN}/api/x`);
});

test('the website is left alone', async () => {
  const original = async () => new Response('{}');
  const site = { location: { origin: 'https://uzstock.uz' }, fetch: original, navigator: { sendBeacon: () => true } };
  installServerOrigin(site);
  assert.equal(site.fetch, original);
  assert.equal(serverUrl('/logos/HMKB.png', site), '/logos/HMKB.png');
});

test('image paths served by the server get its origin in the app', () => {
  const win = nativeWindow();
  assert.equal(serverUrl('/logos/HMKB.png', win), `${API_ORIGIN}/logos/HMKB.png`);
  assert.equal(serverUrl('https://cdn.example/x.png', win), 'https://cdn.example/x.png');
  assert.equal(serverUrl('', win), '');
  assert.equal(serverUrl(null, win), null);
});

test('the app marks the page and lets it reach under the system bars', () => {
  const classes = new Set();
  const meta = { content: 'width=device-width, initial-scale=1.0' };
  const doc = {
    documentElement: { classList: { add: (c) => classes.add(c) } },
    querySelector: (selector) => (selector === 'meta[name="viewport"]' ? meta : null),
  };
  prepareNativeDocument({ ...nativeWindow(), document: doc });
  assert.ok(classes.has('is-native-app'));
  assert.equal(meta.content, 'width=device-width, initial-scale=1.0, viewport-fit=cover');
  prepareNativeDocument({ ...nativeWindow(), document: doc });
  assert.equal(meta.content, 'width=device-width, initial-scale=1.0, viewport-fit=cover');

  const siteClasses = new Set();
  prepareNativeDocument({ document: { documentElement: { classList: { add: (c) => siteClasses.add(c) } }, querySelector: () => meta } });
  assert.equal(siteClasses.size, 0);
});

// Test builds of the app (CI emulator, testers) must not inflate the site's
// audience: they flag themselves internal, as a browser test against prod does.
test('an app test build counts itself as internal traffic; a release build does not', () => {
  const store = new Map();
  const win = { ...nativeWindow(), localStorage: { setItem: (k, v) => store.set(k, v) } };
  markInternalTraffic(win, {});
  assert.equal(store.size, 0);
  markInternalTraffic(win, { VITE_APP_INTERNAL_TRAFFIC: '1' });
  assert.equal(store.get('uz_track_internal'), '1');
  const site = new Map();
  markInternalTraffic({ localStorage: { setItem: (k, v) => site.set(k, v) } }, { VITE_APP_INTERNAL_TRAFFIC: '1' });
  assert.equal(site.size, 0);
});

// The page draws under Android's status and navigation bars; their icons must
// stay readable on the header under it, and the gesture bar's on the plum tab bar (Capacitor SystemBars: DARK = light
// icons for a dark background).
test('status bar icons follow the header, the gesture bar stays light on plum', () => {
  const calls = [];
  const win = { ...nativeWindow(), Capacitor: { isNativePlatform: () => true, Plugins: { SystemBars: { setStyle: (o) => { calls.push(o); return Promise.resolve(); } } } } };
  syncSystemBars('dark', win);
  syncSystemBars('light', win);
  const tabs = { style: 'DARK', bar: 'NavigationBar' };
  assert.deepEqual(calls, [{ style: 'DARK', bar: 'StatusBar' }, tabs, { style: 'LIGHT', bar: 'StatusBar' }, tabs]);
  syncSystemBars('dark', { Capacitor: { isNativePlatform: () => true, Plugins: {} } });
  syncSystemBars('dark', {});
});

test('the app has no landing page: it opens on the board', () => {
  assert.equal(nativeView('main', true), 'market');
  assert.equal(nativeView('news', true), 'news');
  assert.equal(nativeView('main', false), 'main');
});

test('the watchlist is a tab of its own in the app and the profile on the website', () => {
  assert.equal(nativeView('watchlist', true), 'watchlist');
  assert.equal(nativeView('watchlist', false), 'profile');
  assert.equal(nativeView('profile', true), 'profile');
});

// DECISIONS.md D-01 (uzstock-mobile): the guest button exists only when a test
// build is given the test account; production builds are given nothing.
test('guest sign-in exists only when a build is given both test credentials', () => {
  assert.equal(testGuestCredentials({}), null);
  assert.equal(testGuestCredentials({ VITE_APP_TEST_GUEST_EMAIL: 'guest@uzstock.uz' }), null);
  assert.equal(testGuestCredentials({ VITE_APP_TEST_GUEST_EMAIL: ' ', VITE_APP_TEST_GUEST_PASSWORD: 'x' }), null);
  assert.deepEqual(
    testGuestCredentials({ VITE_APP_TEST_GUEST_EMAIL: 'guest@uzstock.uz', VITE_APP_TEST_GUEST_PASSWORD: 'secret' }),
    { email: 'guest@uzstock.uz', password: 'secret' },
  );
});
