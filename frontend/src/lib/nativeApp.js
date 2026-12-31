// The Android/iOS app (github.com/Yoko-ship/uzstock-mobile) ships this same
// build inside Capacitor, which serves it from https://localhost. There, every
// request the site makes to its own server would be answered by the app's
// local file server (index.html for an extensionless path), so the paths only
// the server can answer are sent to uzstock.uz instead. On the website none of
// this runs.

export const API_ORIGIN = (import.meta.env?.VITE_APP_API_ORIGIN || 'https://uzstock.uz').replace(/\/+$/, '');

// Served by FastAPI, not bundled: the API and the issuer logos (api.py mounts).
const SERVER_PATHS = ['/api/', '/logos/'];
const WRAPPED = Symbol.for('uzstock.serverOrigin');

export function isNativeApp(win = globalThis) {
  try {
    return Boolean(win?.Capacitor?.isNativePlatform?.());
  } catch {
    return false;
  }
}

/** The server URL for a same-origin server path, or null when it is anything else. */
function serverTarget(url, win) {
  let parsed;
  try {
    parsed = new URL(url, win.location?.href || win.location?.origin);
  } catch {
    return null;
  }
  if (parsed.origin !== win.location?.origin) return null;
  if (!SERVER_PATHS.some((prefix) => parsed.pathname.startsWith(prefix))) return null;
  return `${API_ORIGIN}${parsed.pathname}${parsed.search}`;
}

/** Wraps fetch and sendBeacon so server paths reach uzstock.uz. Native app only; idempotent. */
export function installServerOrigin(win = globalThis) {
  if (!isNativeApp(win) || typeof win.fetch !== 'function' || win.fetch[WRAPPED]) return;
  const nativeFetch = win.fetch.bind(win);
  const redirected = (input, init) => {
    if (typeof Request !== 'undefined' && input instanceof Request) {
      const target = serverTarget(input.url, win);
      return nativeFetch(target ? new Request(target, input) : input, init);
    }
    const target = serverTarget(String(input), win);
    return nativeFetch(target || input, init);
  };
  redirected[WRAPPED] = true;
  win.fetch = redirected;

  // A beacon to another origin needs CORS the server does not grant the app;
  // a fetch from the app does not (it goes through Capacitor's native HTTP).
  const beacon = win.navigator?.sendBeacon?.bind(win.navigator);
  if (beacon) {
    win.navigator.sendBeacon = (url, data) => {
      const target = serverTarget(String(url), win);
      if (!target) return beacon(url, data);
      redirected(target, { method: 'POST', body: data, keepalive: true }).catch(() => {});
      return true;
    };
  }
}

/**
 * Marks <html> for the app's styles (`.is-native-app`) and lets the page draw
 * under Android's edge-to-edge system bars, so env(safe-area-inset-*) reports
 * them. The website keeps its viewport as it is.
 */
export function prepareNativeDocument(win = globalThis) {
  if (!isNativeApp(win)) return;
  const doc = win.document;
  doc.documentElement.classList.add('is-native-app');
  const viewport = doc.querySelector('meta[name="viewport"]');
  if (viewport && !/viewport-fit=/.test(viewport.content)) viewport.content = `${viewport.content}, viewport-fit=cover`;
}

/**
 * App test builds (CI emulator, testers) are given VITE_APP_INTERNAL_TRAFFIC=1
 * and flag themselves the way a browser test against production does, so the
 * site's audience numbers count people, not test runs. Release builds are not.
 */
export function markInternalTraffic(win = globalThis, env = import.meta.env || {}) {
  if (!isNativeApp(win) || env.VITE_APP_INTERNAL_TRAFFIC !== '1') return;
  try { win.localStorage.setItem('uz_track_internal', '1'); } catch { /* storage blocked */ }
}

/**
 * Keeps the icons of Android's status bar readable on the header under it, which
 * is `header`: "dark" or "light". The tab bar behind the gesture bar is dark in
 * both themes. Capacitor's SystemBars plugin: DARK = light icons for a dark page.
 */
export function syncSystemBars(header, win = globalThis) {
  if (!isNativeApp(win)) return;
  const bars = win.Capacitor?.Plugins?.SystemBars;
  bars?.setStyle?.({ style: header === 'dark' ? 'DARK' : 'LIGHT', bar: 'StatusBar' })?.catch?.(() => {});
  bars?.setStyle?.({ style: 'DARK', bar: 'NavigationBar' })?.catch?.(() => {});
}

/** For <img src>: a server path gets the server origin inside the app. */
export function serverUrl(path, win = globalThis) {
  if (!path || !isNativeApp(win)) return path;
  return serverTarget(path, win) || path;
}

/**
 * The app has no landing page; it opens on the board. Its «Избранное» tab is a
 * screen of its own, which the website does not have: there /watchlist is the
 * profile, where the site keeps the watchlist.
 */
export function nativeView(view, native = isNativeApp()) {
  if (view === 'watchlist') return native ? view : 'profile';
  return native && view === 'main' ? 'market' : view;
}

/**
 * The test account a test build signs «Войти как гость» into, from build-time
 * variables CI sets for test builds only (uzstock-mobile DECISIONS.md D-01).
 * Production builds are given neither, so they get no guest button.
 */
export function testGuestCredentials(env = import.meta.env || {}) {
  const email = String(env.VITE_APP_TEST_GUEST_EMAIL || '').trim();
  const password = String(env.VITE_APP_TEST_GUEST_PASSWORD || '');
  return email && password ? { email, password } : null;
}

/**
 * Watches the height of the status bar over the page. It is 0 where the page
 * cannot reach under the bar (WebView older than 140): there the app's own dark
 * window shows instead of the header.
 */
export function watchStatusBar(onHeight, doc = document) {
  const probe = doc.createElement('div');
  probe.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:env(safe-area-inset-top);visibility:hidden;pointer-events:none';
  doc.body.append(probe);
  const observer = new ResizeObserver(() => onHeight(probe.offsetHeight));
  observer.observe(probe);
  return () => { observer.disconnect(); probe.remove(); };
}
