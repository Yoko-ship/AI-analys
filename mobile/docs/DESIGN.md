# Design

**Mockups:** https://claude.ai/artifact/3KdpRNhd5T7LxBB9bsYxc8 (private canvas;
share it from its Share menu before sending the link to anyone).

Eight clickable screens at 360×800 dp, the most common Android size on this
market (Galaxy A series). Play mode follows the bottom tabs, table rows, the
bell, search and the «Уведомить» button.

## 1. Navigation

Four bottom tabs (Material 3 navigation bar, 80 dp):

| Tab | Holds |
|---|---|
| **Рынок** | The board; company pages open inside this tab |
| **Избранное** | Watchlist and the user's alerts (app-only) |
| **Новости** | Общие / Корпоративные / Календарь |
| **Ещё** | Account, tools without a tab, settings |

Search sits in the top bar of Рынок and Новости and opens a full screen.
A separate «Компании» tab was left out: companies are reached from the board
and from search. Revisit if usage says otherwise (DECISIONS.md D-07).

## 2. Screens in the canvas

1. **Рынок** — period chips (Сессия, 1Н, 1М, 3М, 6М, 1Г, С начала года), the
   movers strip (Топ роста / Топ падения / Топ ликвидности), the Акции /
   Облигации switch, and the board as a table with a pinned first column that
   scrolls sideways.
2. **Компания** — price and session change, line chart with ranges
   1Н · 1М · 3М · 6М · YTD · 1Г · 3Г · 5Л · Макс, tabs Обзор / Финансы /
   Дивиденды / Отчёты, key-stat cards, a floating «Уведомить» button.
3. **Избранное** — saved securities with sparklines; active alerts with on/off
   switches.
4. **Новости** — the site's three tabs plus the Все бумаги / Акции / Облигации
   filter.
5. **Ещё** — sign-in card; Тепловая карта, Облигации и кривая ГЦБ, Курсы валют
   в банках, Сравнение компаний, Каталог отчётов; settings (Уведомления, Тема,
   Язык).
6. **Alert sheet** — bottom sheet: price above / below a threshold, ±5 % per
   session, new issuer report, material facts, dividends and meetings.
7. **Поиск** — one search over tickers, companies and news.
8. **Рынок, light theme** — the app follows the system light/dark setting.

## 3. Visual system

Taken from the site's `frontend/src/theme.css`, not invented. Re-read that file
before building; these values are a snapshot from 2026-12-09.

| Token | Light | Dark |
|---|---|---|
| Background | `#e8e6e1` | `#0b0d12` |
| Panel | `#f5f3ef` | `#11141b` |
| Text | `#182137` | `#f3f5fb` |
| Muted | `#596575` | `#8f9aaf` |
| Accent | `#6257d9` | `#8b7cff` |
| Up | `#08734f` | `#34d399` |
| Down | `#b93835` | `#ff7f7a` |
| Second accent | `#c98208` | `#f0b35a` |

- Type: Inter for text (tabular figures for numbers), Space Grotesk for screen
  titles and the headline price, IBM Plex Mono for tickers.
- Numbers in Russian format: `3 099`, `95,49`, `+6,86 %`, true minus `−`.
- Logo: the site's `frontend/public/favicon.svg`, also the launcher icon.
- Touch targets ≥ 44 dp; text on accent fills is dark in the dark theme
  (white on `#8b7cff` fails contrast).
- No fake status bar or keyboard drawn in mockups.

## 4. Site decisions that carry into the app

These were made by the customer for the website; the app does not reopen them.

- The board stays a **table** on phones, never a card list.
- The movers strip stays **above** the board.
- The company page has **no news module**; chart is a **line**, no candles,
  and **no 1D range** (UZSE publishes one row per session).
- P/E, P/B and other multiples come from `/api/market/multiples`, never
  recomputed on the client.

## 5. Mockup data

Prices and session changes are real: the local `data/securities.db` snapshot of
07.08.2026. Turnover, chart lines, news headlines and alerts are samples.

## 6. Not designed yet

- Login and registration screens (depends on DECISIONS.md D-01).
- Onboarding and the push-permission prompt.
- Empty, loading and offline states.
- Company sub-tabs (Финансы, Дивиденды, Отчёты) at phone size.
- iOS variants (back swipe, switches, share sheet).
