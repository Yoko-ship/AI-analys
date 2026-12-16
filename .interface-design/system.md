# UZStock interface patterns

Recorded from the company-comparison frontend on 2026-10-23.
These patterns guide future analytical screens; they do not describe a redesign
of every existing page.

## Direction

Design for finance professionals comparing Uzbek issuers and checking figures
before using them in their own work. The interface should feel like a calm
research desk: compact controls, aligned financial rows, clear reporting context.

The comparison table is the focal point. Keep navigation and actions subordinate
to the figures. Group controls above the table and source information below it.
Avoid decorative dashboards, winner badges, investment scores and oversized
summary cards.

The comparison feature contains no AI controls, generated commentary or
recommendations.

## Visual foundations

- Use the existing theme tokens in frontend/src/theme.css. Light mode uses cool
  paper surfaces; dark mode uses graphite. Violet identifies interactions and
  selection. Green and red communicate the sign of a change, not an investment
  judgment. Amber identifies sample data or missing reporting context.
- Use --bg for the canvas, --panel for tables, --bg-2 for grouped controls and
  section rows, and --panel-elevated for dialogs and menus.
- Use --text, --text-secondary, --muted and --muted-light to establish hierarchy.
  All borders use --border or --border-hover.
- Prefer subtle borders and surface shifts for depth. Reserve existing shadow
  tokens for dialogs and floating menus.
- Use a 4px spacing grid: 8px control gaps, 12–16px control padding, 16–24px table
  padding and 24px separation between major groups.
- Keep Inter for interface labels. Use IBM Plex Mono with tabular figures for
  tickers, financial values and small research labels.
- Hierarchy: title 30px/600 on desktop and 26px on phones; company names 15px/600;
  values 15px/500; row labels 12px/500; supporting labels 10–11px. Financial rows
  gain emphasis through weight and a restrained surface tint.

- The 14 --region-* tokens are data colours: one hue per region of Uzbekistan, the
  same in both themes, each at least 3:1 on --panel and clearly apart from its
  neighbours (checked in tests/news-regions.test.js). Use them for shapes, dots and
  bars, never for small text. A region without news is grey and shows 0. Violet still
  marks the chosen region and every control.

## Reusable patterns

| Pattern | Established measurements and behavior |
| --- | --- |
| Primary and secondary action | Minimum height 42px; padding 10px 14px; radius 8px; text 12px/500. Primary uses --accent. |
| Icon action | 40px square; radius 6px; visible hover and keyboard focus. |
| Reporting control | Visible label, native select, minimum height 44px; radius 8px. Phone inputs use 16px text. |
| Metric filter | Compact group with 4px gaps; buttons at least 40px high; selected state uses --accent and --panel. |
| Search field | Inset field with icon, visible focus border and accessible label; 40px minimum height. |
| Company identity | Existing CompanyLogo component, ticker and short name; share class remains visible. |
| Financial table | One issuer per column; grouped statement rows; right-aligned values; sticky metric column and headers within the table scroller. |
| Missing figure | Em dash with an explanation distinguishing unavailable from not applicable. Never substitute zero. |
| Modal | Native dialog, accessible title, initial focus, Escape dismissal, focus containment and focus restoration. Maximum width 480px; radius 16px. |

Keep feature-specific implementations under frontend/src/features/comparison/.
Use existing shared components and formatting libraries. Extract common controls
when another feature genuinely needs the same pattern.

## Reporting context and states

Display period, accounting standard, reporting scope and units together.
Make share-price units distinct from financial-statement units. Keep the market
snapshot date distinct from the reporting period.

Changing a period must change its snapshot. If the requested standard or scope
has no data, clear the affected figures and explain why. Mixed-industry selections
require an explanation and appropriate not-applicable cells.

Sample data must remain visibly labeled in the screen and exported files.
Do not display invented source links or publication dates. Guest saves remain
browser-local and state their storage scope. Signed-in comparisons are saved to
the account and loaded from the server, including on other devices. Importing
existing browser saves requires an explicit action; keep failed imports available
for retry. Clear account entries on sign-out or account change, never cache them
in browser storage, and show errors when saving or loading fails.
Saved comparisons have a compact "What changed since your last visit" panel.
Show the last-viewed time in Tashkent, exact before/after figures and source links.
Treat new reporting periods and changed valuation bases as separate events;
never calculate growth between incompatible periods. Missing figures stay missing.
Use a restrained Updated badge in the saved list. Checking badges never marks
anything as seen. Advance the account baseline only after the opened panel is
visible; preserve unread changes and offer Refresh when acknowledgement fails.
Legacy saves start tracking on their first viewed snapshot without invented history.
Financial figures and reporting-period options
come from the comparison backend; Excel exports are generated on the server.
Keep unavailable values empty and retain per-metric source evidence.

Use shared formatting at the display boundary. Do not recalculate financial
ratios from rounded screen values.

## Responsive behavior and verification

The content container needs width: 100% and min-width: 0. Contain horizontal
scrolling inside the table, preserving the sticky metric labels.

At desktop sizes the metric column is 244px and issuer columns are at least
228px. At 390px the metric column is 164px and issuer columns are 188px.
At 360px the metric column is 144px and an issuer column is 186px, allowing
one complete company column to remain readable.

Below 760px, reporting controls form two columns and actions wrap. Below 1180px,
stack the page heading and actions. Long Russian and Uzbek labels must fit.

Verify light and dark themes, empty selection, unavailable data, search with no
results, keyboard dialogs and browser reload. Check actual element boundaries:
the application shell can clip an oversized child without increasing the
document's scroll width.

Reference implementation: frontend/src/features/comparison/comparison.css.
Behavior checks: e2e/company-comparison.spec.js and tests/company-comparison.test.js.
Follow the repository's tests-first instructions when changing behavior.
