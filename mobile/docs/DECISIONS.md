# Decisions

Each entry: what was decided, when, and why. Move an item from **Open** to
**Decided** when the owner settles it; never delete the reasoning.

## Decided

**D-02 · Capacitor over the existing frontend, not a native rewrite** — 2026-12-09.
The site already has a measured phone layout (`frontend/src/mobile.css`,
`e2e/mobile-shell.spec.js` at 320–390 px). React Native or Flutter would mean a
second frontend for the same screens. Capacitor reuses the React build and
gives native plugins for push and sign-in.

**D-03 · Android first, iOS-ready** — 2026-12-09.
Android is the target market's main platform and its store review is lighter.
Shared code stays platform-neutral so iOS is a second build, not a second app.

**D-04 · Design before code** — 2026-12-09.
The owner asked for design only for now. Mockups:
https://claude.ai/artifact/3KdpRNhd5T7LxBB9bsYxc8

**D-06 · One backend; push alerts come from a server-side alert engine** — 2026-12-09.
The current bell computes alerts on request and its ids change with the price
(ARCHITECTURE.md §4). An `alert_events` table written by a worker feeds both
push and the web bell.

**D-07 · Four tabs: Рынок · Избранное · Новости · Ещё** — 2026-12-09 (proposed in the mockups).
Companies are reached from the board and search. Reopen if usage shows people
hunting for a company list.

**D-08 · Bundled web build** — 2026-12-09 (recommended).
Fast start and an offline screen beat instant updates; see ARCHITECTURE.md §2.
Confirm together with D-05.

## Open

**D-01 · Login wall or guest access?**
Every market endpoint requires a user today (`include_member_router`). Either
the app opens on the login screen, or some read-only data opens to guests. The
mockups show a guest on the board, so a login wall means redesigning the first
screen.

**D-05 · Live updates for the bundled build?**
A live-update service (e.g. Capgo, Capawesome Cloud) pushes frontend-only
changes without a store release. Adds a vendor and a cost; can wait until
after the first release.

**D-09 · Are push alerts PRO-only?**
They are PRO-only on the site (`server/accounts/notifications.py:34`). Push is
the main reason to install the app: free alerts grow installs, PRO-only alerts
sell subscriptions.

**D-10 · Is PRO sold inside the app?**
Selling digital subscriptions in the app means Google Play Billing and Apple
in-app purchase, with their commission. The simplest first release sells
nothing in the app: existing subscribers sign in, with no purchase buttons or
payment links. On iOS, Apple may still ask for PRO to be purchasable in the
app if the app unlocks it; see STORE-RELEASE.md.

**D-11 · App languages at launch**
The site serves ru / uz / en. Decide whether the first release ships all three
or Russian first.
