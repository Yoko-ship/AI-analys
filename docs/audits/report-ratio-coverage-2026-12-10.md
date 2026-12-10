# Report ratio coverage — uzstock.uz

Checked: 2026-12-10

All **84 catalog entries** were checked as a signed-in member. For each ticker, `/api/v1/issuers/{ticker}/ai-report` (NSBU, separate, latest loaded period) was read. This is the data the catalog «Коэффициенты отчёта» (RAT) table renders; the rendered table was spot-checked for BRBN and HMKB. Four rows were checked: «Балансовая стоимость на акцию, сум», P/BV, «Базовая прибыль на акцию (EPS)» and «P/E по годовому темпу».

This is a snapshot. Values change as new reports are loaded and shares trade.

**Result:** 19 entries do not use these ratios. Of the 65 companies with ordinary shares:

- 34 have all four rows filled
- 8 have all four blank
- 3 have their latest report held by a quality check
- 20 are partly blank

## Legend

| Mark | Meaning |
|---|---|
| C | Confirmed value for the period |
| ≈ | Estimate, shown grey with «оценка» |
| L | Confirmed value from an earlier period (last verified) |
| — | Blank; the reason is in the Note column |

## Companies with ordinary shares

Period is 2026Q3 unless shown.

| Ticker | Period | Type | Book value/share | P/BV | EPS | P/E annual pace | Note |
|---|---|---|---|---|---|---|---|
| ABKZ | 2026Q3 | non_financial | C | L | C | — | P/E: no usable quote |
| AGBA | 2026Q3 | bank | ≈ | ≈ | ≈ | ≈ | |
| ALKB | 2026Q3 | bank | ≈ | ≈ | ≈ | ≈ | |
| ALSM | 2026Q3 | insurance | ≈ | ≈ | ≈ | ≈ | |
| BECM | 2026Q2 | non_financial | — | — | — | — | No share count |
| BIOK | 2026Q3 | non_financial | C | C | C | C | |
| BNGP | 2026Q3 | non_financial | ≈ | ≈ | ≈ | ≈ | |
| BRBN | 2026Q3 | bank | C | C | ≈ | ≈ | |
| BTRL | 2026Q3 | non_financial | C | C | C | C | |
| CBSK | 2026Q3 | non_financial | C | C | C | C | |
| DORI | 2026Q3 | non_financial | C | C | C | — | P/E: loss |
| DRBK | 2026Q3 | bank | C | — | ≈ | — | P/BV and P/E: no usable quote |
| EQQU | 2026Q3 | non_financial | C | C | C | C | |
| GRBK | 2026Q3 | bank | ≈ | ≈ | ≈ | ≈ | |
| HMKB | 2026Q3 | bank | ≈ | ≈ | ≈ | ≈ | |
| INFB | 2026Q3 | bank | — | — | — | — | No share count, no usable quote |
| IPKY | 2026Q3 | bank | C | C | ≈ | ≈ | |
| IPTB | 2026Q3 | bank | ≈ | ≈ | ≈ | ≈ | |
| JASM | 2026Q3 | non_financial | C | C | C | C | |
| KASU | 2026Q3 | insurance | ≈ | ≈ | ≈ | ≈ | Quote 0.01 UZS looks wrong, see below |
| KFSK | 2026Q3 | insurance | — | — | — | — | No share count |
| KSCM | 2026Q3 | non_financial | — | — | — | — | Report held by quality check |
| KVTS | 2026Q3 | non_financial | L | L | L | — | P/E needs current EPS |
| MCBA | 2026Q3 | bank | ≈ | ≈ | ≈ | — | P/E: no EPS for annual pace |
| METQ | 2026Q3 | non_financial | C | C | C | C | |
| MIQE | 2026Q3 | non_financial | C | L | C | — | P/E: no usable quote |
| MXUS | 2025Q3 | non_financial | C | — | C | — | P/BV: no usable quote; P/E: loss |
| NGQS | 2026Q3 | non_financial | C | C | C | C | |
| OCBK | 2026Q3 | bank | — | — | — | — | No share count, no usable quote |
| ODMP | 2026Q3 | non_financial | C | — | C | — | P/BV: no price; P/E: loss |
| OHDN | 2026Q3 | non_financial | C | C | C | C | |
| ORFI | 2026Q3 | bank | — | — | — | — | No share count, no usable quote |
| ORGS | 2026Q3 | non_financial | C | C | C | — | P/E: loss |
| OTNGK | 2026Q3 | non_financial | C | L | C | — | P/E: no usable quote |
| PLST | 2026Q3 | non_financial | ≈ | ≈ | L | — | P/E needs current EPS |
| QATT | 2026Q3 | non_financial | ≈ | ≈ | L | — | P/E needs current EPS |
| QZSM | 2026Q3 | non_financial | C | C | C | C | |
| SANE | 2026Q3 | non_financial | C | L | C | — | P/E: no usable quote |
| SQBN | 2026Q3 | bank | ≈ | ≈ | ≈ | ≈ | |
| TGBK | 2026Q3 | bank | C | — | L | — | P/BV and P/E: no usable quote |
| TGMQ | 2026Q3 | non_financial | — | — | — | — | Report held by quality check |
| TGPG | 2026Q3 | non_financial | C | — | C | — | P/BV: negative equity; P/E: loss |
| TKDM | 2026Q3 | non_financial | — | — | — | — | No share count, no usable quote |
| TMYS | 2026Q3 | insurance | C | C | C | C | |
| TNBN | 2026Q3 | bank | — | — | — | — | No share count |
| TRSB | 2026Q3 | bank | ≈ | ≈ | ≈ | ≈ | |
| UNVB | 2026Q3 | bank | C | C | L | — | P/E needs current EPS |
| UPOS | 2026Q3 | non_financial | ≈ | ≈ | ≈ | ≈ | |
| UQEQ | 2026Q3 | non_financial | C | C | C | C | |
| URTS | 2026Q3 | non_financial | C | C | C | C | |
| UTGA | 2025Q1 | non_financial | ≈ | ≈ | ≈ | ≈ | Latest report is 2025Q1 |
| UTHK | 2026Q2 | non_financial | C | — | C | — | P/BV and P/E: no usable quote |
| UTYK | 2026Q3 | non_financial | C | C | C | C | |
| UVGT | 2026Q3 | non_financial | C | C | C | C | |
| UZAL | 2026Q3 | non_financial | ≈ | ≈ | ≈ | ≈ | |
| UZAS | 2026Q3 | insurance | C | — | L | — | P/BV and P/E: no usable quote |
| UZHM | 2026Q3 | non_financial | C | L | C | — | P/E: loss |
| UZIR | 2026Q3 | non_financial | — | — | — | — | Report held by quality check |
| UZMK | 2026Q3 | non_financial | — | — | — | — | No share count |
| UZML | 2026Q3 | non_financial | C | C | C | — | P/E: loss |
| UZMT | 2025Q3 | non_financial | C | C | C | C | Latest report is 2025Q3 |
| UZPN | 2026Q3 | non_financial | C | C | C | C | |
| UZTL | 2026Q3 | non_financial | ≈ | ≈ | ≈ | ≈ | |
| YGSY | 2025Q2 | non_financial | C | C | C | C | Latest report is 2025Q2 |
| YRFS | 2026Q3 | non_financial | C | C | C | C | |

## Not applicable («Только для обычных акций»)

- Bonds (13): AAB1B3U, ACMT1B2, ANBK3B, ASAK4B5, BFMT2B5 (report held by quality check), CTFB3, DMMT2B, IFMT4, IQMK5B8, MKLS3B2, UASH3B1U, UZUMN2B2, UZUMS3B (report held by quality check)
- Preferred shares (5): AGMKP, FRAZP, UZGFP, UZINP, UZNGP
- Investment fund (1): UZNF

## Fully blank (8)

- BECM, KFSK, TNBN, UZMK: no share count that matches the capital in the balance sheet, so neither a confirmed value nor an estimate.
- INFB, OCBK, ORFI, TKDM: no matching share count and no usable quote.

## Report held by quality check (3)

KSCM, TGMQ, UZIR: the 2026Q3 report is `quality_blocked`, so no ratios are shown.

## Data to verify

KASU's last price on the site is 0.01 UZS. Its P/BV and P/E estimates are calculated from that price, so the quote should be checked against the exchange.

## Next steps

1. Find share counts in Openinfo.uz filings (charter, share issues, meeting results) for the 8 fully blank companies.
2. Find why the 2026Q3 reports of KSCM, TGMQ and UZIR are held by the quality check.
3. Check the last trades for the tickers marked "no usable quote".
4. Verify the KASU quote.
