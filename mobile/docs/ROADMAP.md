# Roadmap

Phases run in order; each ends with something that works end to end.

## Phase 0 — Design (current)

- [x] Agree the approach: reuse the web frontend with Capacitor (D-02)
- [x] Mockups of the main tabs and flows (DESIGN.md)
- [x] Architecture written down (ARCHITECTURE.md)
- [ ] Owner feedback on the mockups
- [ ] Close D-01 (login wall), D-09 (PRO alerts), D-10 (in-app sales), D-11 (languages)
- [ ] Design the screens listed in DESIGN.md §6
- [ ] Request a D-U-N-S number for the company (needed by both stores)

## Phase 1 — App shell on Android

- Capacitor project in `mobile/`, app id, icon, splash
- App build mode, API base-URL shim, CORS for the app origin
- Native shell in `frontend/`: bottom tabs, back button, offline screen
- Secure token storage; email/password login works in the app
- CI builds a signed debug APK

## Phase 2 — Native sign-in

- Google sign-in through the platform SDK + `/api/auth/oauth/google/native`
- Endpoints shaped so Sign in with Apple can be added in phase 5

## Phase 3 — Push alerts

- `alert_events`, `push_devices`, register / unregister endpoints
- Alert engine hooked after quote, report and material-fact collection
- FCM sender worker; invalid tokens cleaned up
- Web bell switched to read `alert_events`
- «±N % за сессию» rule; the alert sheet from the mockups

## Phase 4 — Google Play release

- `/api/app/config` with `min_supported_version`; version headers
- Play listing, privacy policy, data-safety form (STORE-RELEASE.md)
- Internal testing → closed testing → production

## Phase 5 — iOS

- WebKit project in the Playwright config; fix Safari layout differences
- Sign in with Apple; APNs key in Firebase
- macOS CI build, TestFlight, App Store review
