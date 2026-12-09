# Working in mobile/

These rules add to the repository's root `AGENTS.md` and `CLAUDE.md`; where
they overlap, the root rules still apply (tests first, fix the cause, deploy
rules, no secrets in tracked files).

## Phase

The app is in the **design phase**. Do not add Capacitor, Gradle, Xcode or
other app code until the owner approves the move to implementation and the open
items in `docs/DECISIONS.md` are closed. Documentation and mockup changes are
fine.

## One codebase

- The app is the website's frontend (`frontend/`) packaged with Capacitor. Never
  fork screens into `mobile/`. App-only UI (bottom tabs, back-button handling,
  offline screen) lives in `frontend/src/` behind a native-platform check.
- The app uses the same backend. New backend work for the app (push devices,
  alert events, native sign-in) goes into the existing `server/` modules, not a
  separate service, unless ARCHITECTURE.md says otherwise.
- Customer decisions made for the site hold in the app: the board stays a
  table, the movers strip stays above it, the company page has no news module
  and no 1D chart range. See `docs/DESIGN.md` §4.

## API compatibility

Installed apps stay on old versions for months. Treat every endpoint the app
calls as a public contract:

- The app calls `/api/v2/...` (the alias mounted in `api.py`).
- A change that removes or renames a field the app reads needs a new field or
  endpoint, not an edit in place.
- The app sends its version; the server's minimum-supported-version answer is
  the only way to force an update. See ARCHITECTURE.md §6.

## Platforms

Android first, iOS-ready from day one: no Android-only assumptions in shared
code, login endpoints shaped so Sign in with Apple fits beside Google, WebKit in
the browser test projects. See `docs/STORE-RELEASE.md` for store rules that
shape features (account deletion, Sign in with Apple, in-app purchases).

## Data in mockups and docs

Mockups use real tickers. Say which figures are real (and from which date) and
which are samples. Never present sample turnover, charts, news or alerts as
real.

## Keep these docs current

When a decision is made, move it from "Open" to "Decided" in
`docs/DECISIONS.md` with the date and the reason. When code lands, update the
"Status" line in `README.md`.
