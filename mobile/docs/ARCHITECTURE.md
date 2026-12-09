# Architecture

## 1. Shape

```
┌────────────────────── Mobile app (Capacitor) ───────────────────────┐
│  frontend/ React build, "app mode"                                   │
│   · app layer: bottom tabs, back button, splash, offline screen      │
│  Native plugins: push (FCM) · Google / Apple sign-in · secure        │
│                  storage · share · app links                         │
└──────────────────────────────┬───────────────────────────────────────┘
                               │ HTTPS, Bearer token
┌──────────────────────────────▼───────────────────────────────────────┐
│  uzstock.uz FastAPI — the same API the site uses, via /api/v2        │
│   new: push device registration · native sign-in · min app version   │
├──────────────────────────────────────────────────────────────────────┤
│  Alert engine (worker) — runs after each data update                 │
│   quotes after the session · reports_watch hourly · openinfo facts   │
│   → alert_events table → FCM (Android) / FCM→APNs (iOS)              │
└──────────────────────────────────────────────────────────────────────┘
```

## 2. The app shell

**Bundled build, not a remote URL.** The React build ships inside the app
package. It starts instantly, can show an offline screen, and feels native. A
WebView pointed at `https://uzstock.uz` would update for free but shows a blank
page offline and reads as a wrapped website (an App Store rejection reason).
Frontend changes then need an app release; a live-update service can close
that gap later (DECISIONS.md D-05).

**API base URL.** Inside the app the page origin is `https://localhost`, so the
frontend's relative `/api/...` calls (about 140 call sites) would miss the
server. One startup shim, active only on a native platform, prefixes `/api/`
with the API origin. No call site changes.

**CORS.** `api.py` reads `CORS_ORIGINS` (default `*`). Production must list
`https://localhost` (Android) and `capacitor://localhost` (iOS). Auth is a
Bearer header, not cookies, so no credentialed-CORS work is needed.

**App layer in the shared code.** `Capacitor.isNativePlatform()` switches the
shell (bottom tabs instead of the top nav), hooks the Android back button to
history, and hides pieces that only make sense in a browser. Routes stay the
same, so links and deep links work in both.

## 3. Authentication

Today: `POST` login returns a session token; the frontend keeps it in
`localStorage` under `uz_stock_analyzer_token`
(`frontend/src/session/session.js:1`) and sends `Authorization: Bearer …`.

In the app:

- **Token storage** moves to the platform's secure storage (Android Keystore,
  iOS Keychain) through a plugin; the session module already takes storage as
  an adapter.
- **Google sign-in must be native.** Google refuses OAuth inside embedded
  WebViews (`disallowed_useragent`), so the current redirect flow
  (`/api/auth/oauth/google/start`, `server/auth/routes.py:227`) cannot run in
  the app. The app uses the platform Google sign-in, then calls a new
  `POST /api/auth/oauth/google/native` that verifies the Google ID token and
  returns the same session token.
- **Sign in with Apple** is required on iOS once Google sign-in is offered
  (App Store guideline 4.8). Same shape: `POST /api/auth/oauth/apple/native`.
- Email + password and TOTP 2FA work unchanged.

**All market data needs a login.** Data routers are mounted through
`include_member_router` (`server/auth/member_routes.py`), which requires a
user on every route. Whether the app opens on a login screen or gets guest
read access is DECISIONS.md D-01.

## 4. Push alerts

### What exists

- Favorites carry the alert settings: `price_alert_enabled`,
  `price_alert_above`, `price_alert_below`, `news_alert_enabled`,
  `report_alert_enabled`, `pattern_alert_enabled` (`identity/favorites.py`).
- `GET /api/notifications` (`server/accounts/notifications.py:26`) builds price,
  report, chart-pattern and corporate-event alerts. They are PRO-only
  (`notifications.py:34`).

### Why it cannot drive push as it is

1. **Pull, not push.** Alerts are computed when someone opens the bell. Push
   needs the server to evaluate them on its own after each data update.
2. **Unstable identity.** An alert's id is a hash of the whole item
   (`notifications.py:94`), price included. A triggered price alert gets a new
   id whenever the price moves, so it would be re-sent after every update.

### Target design

- **`alert_events`** — one row per fired alert, unique on
  `(user_id, ticker, rule, trigger_key)`. `trigger_key` makes "fire once per
  crossing" explicit: a price rule fires when the price crosses the threshold
  and re-arms only after it crosses back.
- **Alert engine** — a worker step run at the end of the quote collection after
  the session, after each `reports_watch` pass and after openinfo material-fact
  collection. It evaluates rules and inserts events; the unique key makes
  re-runs harmless.
- **`push_devices`** — `(user_id, token, platform, app_version, language,
  last_seen_at)`, with `POST /api/push/devices` and
  `DELETE /api/push/devices/{token}`. Tokens Firebase reports as invalid are
  deleted on send.
- **Sender** — reads unsent events, sends through the FCM HTTP v1 API (one
  Firebase project; iOS goes FCM → APNs with an uploaded APNs key), marks them
  sent. Never sends from inside a web request.
- **The web bell reads `alert_events` too**, so site and app show the same
  alerts from one source.
- **New rule:** «±N % за сессию» — one column on favorites and one check in the
  engine.

Respect the user's language preference in the message text, and quiet hours if
added later.

## 5. Data the app reads

Everything goes through existing endpoints. The board and company screens use
the same calls as the site's market and company views. Nothing is computed on
the device that the site takes from the server (multiples, session
reconciliation, dividend summary).

## 6. Versioning

- The app calls `/api/v2/...`; `api.py` already mounts every `/api` route
  there (`_mount_v2_alias`).
- Every request carries `X-App-Version` and `X-App-Platform`.
- `GET /api/app/config` returns `min_supported_version` (and later feature
  flags). Below it, the app shows a blocking «Обновите приложение» screen.
- App traffic is tagged `platform=android|ios` in `web_events`.

## 7. Repository and builds

- `mobile/` holds `capacitor.config.ts` and the generated `android/` (and later
  `ios/`) projects. `npm run build -- --mode app` produces the bundle Capacitor
  copies in.
- CI builds a signed Android App Bundle (AAB). The upload key lives in CI
  secrets, never in the repo. Releases go to the Play Console internal track
  first.
- iOS builds need macOS: a macOS CI runner, not a local Mac.
- Browser tests gain a WebKit project (`playwright.config.js` runs Chromium
  only today), because the iOS app runs on Safari's engine.
