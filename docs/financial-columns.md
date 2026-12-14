# Financial columns

The catalog financial view reads a separate, source-preserving matrix. Monetary
amounts are displayed in **thousands of UZS**; per-share amounts remain UZS.
Existing published financial APIs remain public, and catalog access remains
restricted to administrators.

The public company Finance tab displays UZS monetary history in billions
in both tables and charts. This is a display conversion of the full-UZS history
API; source passports and stored amounts are unchanged. Ratios, percentages,
per-share values and the separate USD conversion keep their existing units.

The SUM history charts append the latest reporting period after the completed
annual history for every issuer. NSBU flows require all discrete quarters from
January through that period; IFRS YTD flows are read directly. Balance values
come from the latest period only. Incomplete flows remain missing, and a current
report from a different standard or scope cannot be appended. USD conversion
uses the current report's closing rate for the whole YTD amount.

## Data and publication

* NSBU workbook imports retain every physical sheet, row and cell in immutable
  `financial_form_versions`, with a current pointer per legal issuer and period.
  The existing catalog parser records these during refresh. The NSBU history
  processor's implementation digest invalidates old checkpoints for this release.
* IFRS candidates retain BS, PL/OCI, CF, equity and Notes text, exact mapped
  source rows, and explicit shareholder disclosures. They follow the existing
  validation, review and publication process. A new parser version does not
  silently replace an approved publication.
* The API performs no downloads. Earlier headline-only publications remain
  available in the expandable legacy view while original forms are imported.
* Unreadable scans, ambiguous columns, unresolved units/scope and missing Notes
  remain visibly incomplete. OCR availability and the existing bounded OCR job
  determine recovery; extraction is not a promise that every PDF was readable.

The existing production history job should run with `--nsbu-history` after
deployment. For a bounded manual backfill, use the existing command:

```sh
python -m financial_ingestion.nsbu_history --ticker ALKB --max-periods 20
```

Use the established IFRS worker's propose, approve and publish workflow to
upgrade older snapshots. Inspect candidates and original pages before replacing
published figures. Missing ratio bases are not filled with estimates.

## Calculation contract

* FY, standalone Q, interim YTD and TTM have distinct period semantics. TTM
  requires matching current YTD, prior YTD and prior FY. A stock remains tied to
  a reporting date. EPS is not additive. A conflicting reported quarter and YTD
  calculation are blocked.
* Scope, legal issuer and insurance accounting model are kept separate. Legacy
  insurance and IFRS 17 require explicit policy evidence rather than a year rule.
* ROE/ROA use matching opening/closing bases. NIM requires interest-earning
  assets; CoR requires the matching loan portfolio. Bank CIR uses income before
  credit losses. ROCE needs an explicit NOPAT/invested-capital policy. Combined
  insurance ratios require expenses explicitly excluding claims.
* «Долг / капитал (D/E)» (`liabilities_to_equity`) is all liabilities over equity,
  the same definition as the screener's `de`, so the card is compared with peers.
  «Кредиты / капитал» (`interest_debt_to_equity`) counts loans only; a filed zero
  reads «Кредитов нет». Where F1 760 is over half of all liabilities the D/E card
  says so and gives no peer verdict: an exchange holds participants' money there.
* NSBU interest-bearing debt uses F1 570 + 580 + 730 + 740 + 750. Total
  liabilities are not substituted for debt. Construction or PPE movement is
  not cash CAPEX. NAV per share is restricted to UZNF with verified share counts.
* Zeros, missing cells, dashes and crossed cells retain their meaning. Source
  reconciliation checks flag differences without rewriting the source totals.
  Differences up to one thousand UZS retain the existing rounding allowance.
  Larger differences within 0.1% of both the reported total and the total from
  its components carry a warning; ratios use the reported amount and retain
  that warning. This is a discrepancy policy, not a claim that the source
  reconciles. Larger differences, zero-total and sign conflicts stay blocked.
  Every discrepancy records its source version, reported and reconciled totals,
  signed check difference and severity. A warning cannot downgrade a blocked
  input. Ratio cells explain warnings and missing values, and their source
  passports show the reconciliation evidence.
* A year-end Form 1 whose assets contradict its own funding side stays blocked in
  the statement. Ratios may still use that date when the filing's equity and
  liabilities tie, and the next annual filing plus at least one other later filing
  print the same four totals as their opening balance. This applies to the date
  wherever a ratio needs it, as a closing or an opening balance; any disagreement,
  a missing next annual filing or a review hold keeps the ratio blocked.
* OpenInfo-published ratios remain separate from UZStock calculations.

## Interfaces

For an existing catalogue that predates full-source retention, run
`python -m financial_columns.backfill --inspect`, then
`python -m financial_columns.backfill --annual-periods 2 --max-periods 1000`.
This resumes missing source tables for each issuer's latest two annual reports
and latest quarter, grouping share aliases by issuer. It does not rewrite the
older summary history or IFRS publication. Failed downloads remain retryable;
the nightly NSBU collector fills the longer source history. The CI maintenance
input `backfill_column_sources` runs this on production after deployment.

`GET /api/company/{ticker}/financials/columns` accepts `form=NSBU|MSFO`,
`scope=separate|consolidated|unknown`, `freq=annual|quarter|interim`, and
`view=full|template|overview` (default `full`). The terminal requests
`view=template`: only the fields listed in the supplied
`UZStock_Financial_Terminal_NSBU_IFRS_Corrected.html` are displayed, in that
reference’s sector/standard order. `reference_fields.json` records all twelve
field lists and explicit source-form/code/metric selectors. Its `overview_rows`
follow the HTML overview's first eight fields per section, in their exact order,
with placeholders for undisclosed fields. HMKB NSBU therefore has 24 overview
rows across the statement tabs: eight income rows in SUM/PL and sixteen balance
rows in BS. The same split applies to all sector and accounting-standard
templates, using each row's stock/flow classification. Charts, Original forms
and CSV/XLSX exports follow the selected statement; headline KPI cards retain
the full reporting context. `statement=all|income|balance` is supported by the
columns and export endpoints (default `all`, preserving audit callers).
Multiple source components share one display row but retain separate
amount buttons and passports; no total is invented. The longer reference list
is available under Original forms. Overview exports request `view=overview` and
retain each component's source code and amount as a separate row.

Terminal downloads use `layout=table`, with indicators down the rows and the
displayed reporting periods across columns. `tab=summary|original|ratios`,
`from_year`, `query`, `lang=ru|uz|en` and the existing statement/period parameters
keep the export aligned with the selected view. XLSX is the first download option:
it preserves numeric cells, units, frozen headers, quality flags and a separate
Sources sheet. Reported ratios have their own sheet when present. Missing values
stay blank, distinct borrowing components are never summed, and values beyond
Excel's 15-digit precision remain text. Formula-like labels are stored literally.

Table CSV uses UTF-8 with BOM and the selected language's separators: semicolon
columns and decimal commas for RU/UZ, comma columns and decimal points for EN.
It deliberately avoids Excel's `sep=` directive, which broke Cyrillic decoding
when verified in the installed Windows Excel. XLSX handles differing spreadsheet
regional settings without relying on delimiter detection. The API's default
`layout=records` keeps the detailed, comma-delimited evidence export compatible
with existing callers.

Chart selectors also expose each component separately, using its source code;
the same component is matched across periods even when the source order changes.
Missing or blocked components are not plotted as zero or added into a new total.
An annual column without an imported annual income statement carries an explicit
notice. When its balance comes only from comparative figures in later filings,
that provenance is explained beside the table and in the missing flow's passport.
Ratio explanations use the shared `!` control: hover or keyboard focus opens
the description above the label when space permits, and tapping/clicking pins
it for reading or copying. A second tap, Escape or an outside press closes it.
The filing's own meaning and formula take precedence over glossary fallback;
missing-data reasons remain visible in the table. Help markers are excluded
from table CSV exports.
In annual mode these two display views show the latest two available year-end
reports followed by the newest interim report, for example 2024, 2025 and
2026 · 9M. The current column contains stocks at the reporting date and flows
from the start of that year (YTD), with original source passports. It is not
TTM or a full-year estimate. Missing periods are not manufactured. Quarter and
interim modes, and the full audit API's historical/TTM columns, remain available.
Table values and passports remain unchanged. Unavailable fields are not inferred, and an empty selection
does not fall back to an unrestricted table. Raw imports remain accessible via
the full API for audit. The reference’s bank tax label is matched to the actual
verified income-tax field (9а), not the unrelated adjustment at its demo code 10а.
The `.csv` and `.xlsx` routes export period, accounting context, source code,
source location/version, quality and formula, including published ratios and
shareholder evidence. The normal v2 aliases are registered too.

The interface includes original forms, source passports, calculation inputs,
history charts, shareholders and data-quality explanations. The new module
contains no fair-value model, DCF or forecast.

The PL screen and every PNL panel set to PL open with the income dashboard
(`IncomeDashboard.jsx`): the bridge from revenue to net profit, margins by period
and the statement beside the same interval one year earlier. It is rendered by
`FinancialColumns` from the filed columns, so both places always match and it does
not depend on a published report. Year-to-date figures compare only with the same
interval; a bank form without a prior-year column shows no comparison. When a
filing's unexplained gap exceeds every amount in it, the bridge and margins are
withheld and the filed rows remain visible. On PL the dashboard replaces the
assets, equity and net-profit strip and comes before the view tabs; a ⚑ on a period
button marks a filing whose totals do not reconcile. In a quarter-screen panel the
bridge uses one-line rows so that up to 15 steps show without scrolling.

On the full PL screen the Chart view puts the revenue and expenses flow diagram in
the bridge's place, because both draw the same steps. Margins, the year-on-year table
and the full list of filed rows below it use the period picked above the diagram.
Table view keeps the bridge, and so do the panels, which show the diagram below it.

Each PNL workspace panel can expand to the viewport with Full screen and return
with Restore or Escape without resetting its controls. Native fullscreen is
used when supported; embedded browsers retain the viewport fallback. A single
panel fills the grid width, while multiple panels keep the comparison layout.

## Verification

Tests cover actual ALKB, IPTB, KFSK, UZAL and UZTL workbook layouts, a damaged
HMKB PDF text layer, period and scope boundaries, namespace collisions,
source versioning, API/export persistence and the rendered desktop/mobile flow.
Real PDF checks also found scanned or damaged pages in HMKB, KVTS and UZAL;
these need OCR and review rather than invented numeric recovery.
