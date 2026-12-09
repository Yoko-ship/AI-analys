# UZStock mobile app

The Android (then iOS) app for uzstock.uz.

**Status: design phase.** No app code exists yet; this folder holds the agreed
design and architecture. Implementation starts only after the open decisions in
[docs/DECISIONS.md](docs/DECISIONS.md) are settled.

## The idea in one paragraph

The app is the website's own React frontend (`frontend/`), packaged with
[Capacitor](https://capacitorjs.com/) and given an app layer the site does not
have: bottom tabs, a watchlist with push alerts, native sign-in, an offline
screen. It talks to the same FastAPI backend as the site. There is no second
frontend and no second API.

## Documents

| File | What it holds |
|---|---|
| [AGENTS.md](AGENTS.md) | Rules for anyone (human or agent) working in `mobile/` |
| [docs/DESIGN.md](docs/DESIGN.md) | Screens, navigation, visual tokens, the mockups canvas |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | How the app, the API and the push pipeline fit together |
| [docs/DECISIONS.md](docs/DECISIONS.md) | Decisions made, and the ones still open |
| [docs/ROADMAP.md](docs/ROADMAP.md) | Phases from shell to store release |
| [docs/STORE-RELEASE.md](docs/STORE-RELEASE.md) | Google Play and App Store requirements |

## Planned layout (once implementation starts)

```
mobile/
├── README.md, AGENTS.md, CLAUDE.md
├── docs/                    design, architecture, decisions
├── capacitor.config.ts      app id, web dir = ../frontend/build output
├── android/                 generated Android project (committed)
└── ios/                     generated iOS project (phase 5)
```

The web code for the app layer lives in `frontend/src/` like everything else,
switched on by a native-platform check — see ARCHITECTURE.md §2.
