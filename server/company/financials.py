from __future__ import annotations



from financial_corrections import correction_periods_for
from functools import partial
from typing import Any
import logging
import asyncio
import re
import reports_catalog as catalog_store
import catalogue.evidence as catalogue_evidence
import catalogue.facts as catalogue_facts
import catalogue.fields as catalogue_fields
import catalogue.filings as catalogue_filings
import catalogue.periods as catalogue_periods
import catalogue.snapshots as catalogue_snapshots
from server.company import checked_history
from server.company.quality_marks import RATIO_INPUTS
from server.metrics import checked
import catalogue.evidence as catalogue_evidence
import catalogue.facts as catalogue_facts
import catalogue.fields as catalogue_fields
import catalogue.filings as catalogue_filings
import catalogue.periods as catalogue_periods
import catalogue.snapshots as catalogue_snapshots




logger = logging.getLogger(__name__)


class FinancialDataUnavailable(RuntimeError):
    """The statement sources could not be assembled for this issuer."""


def duplicate_filed_years(series: dict[str, Any], periods: Any,
                          annual_years: set[str]) -> list[str]:
    """Annual periods that are another year's copy — the ones to drop.

    `catalog_financials` is written by upsert and pruned by nothing, so a filing
    once catalogued under one year and later under another leaves the first
    behind. The ghost is bit-identical to its neighbour on every filed line —
    BECM and UZHM both show 2025 and 2024 agreeing to the sum on revenue, gross
    profit, operating income, net profit, cash and liabilities, which is not
    something two trading years do — and it made the page state «Рост г/г
    0.00%» for a year that was never filed.

    What separates the ghost from the real year is the report registry: one of
    the pair has an annual filing behind it and the other does not. Measured
    across all 100 tickers, five rows match — BECM, BECMP, METQ, UZHM and UQEQ
    — and for UQEQ it is the NEWER year that is unsupported, which is why the
    rule is "keep the one with the filing" and not "keep the newest".

    Pairs where BOTH years have a filing are left alone: BNGPP 2022/2021 and
    UZNGP 2023/2022/2021 are identical too, but nothing here can say which of
    two filed years is wrong, and guessing is worse than publishing the source.
    """
    filed_money = [f for f, e in series.items() if e.get("filed") and e.get("money")]
    ordered = sorted(periods, reverse=True)
    ghosts: list[str] = []
    for a, b in zip(ordered, ordered[1:]):
        if a in ghosts or b in ghosts:
            continue
        pair = [(series[f]["values"].get(a), series[f]["values"].get(b)) for f in filed_money]
        both = [(x, y) for x, y in pair if x is not None and y is not None]
        # Three lines, not one: a single matching figure between two years is a
        # coincidence that happens, and dropping a year on it would lose data.
        if len(both) < 3 or not all(x == y for x, y in both):
            continue
        if a in annual_years and b not in annual_years:
            ghosts.append(b)
        elif b in annual_years and a not in annual_years:
            ghosts.append(a)
    return ghosts


# The income-statement lines a quarterly filing states as a RUNNING TOTAL from
# 1 January (NSBU form 2 is cumulative — a Q2 revenue is six months of revenue)
# versus the balance lines, which are a snapshot of the quarter's last day.
# The distinction decides everything below: flows are differenced into
# three-month figures, stocks are served as filed.
QUARTER_FLOW_FIELDS = {"revenue": "net_revenue", "gross_profit": "gross_profit",
                       "operating_income": "operating_income", "operating_expenses": "operating_expenses",
                       "net_income": "net_profit"}


QUARTER_STOCK_FIELDS = {"cash": "cash", "total_liabilities": "total_liabilities",
                        "total_assets": "total_assets", "total_equity": "total_equity"}


def derive_quarterly_series(cumulative: dict[str, Any],
                            annual: dict[str, Any], *,
                            issues: list[dict[str, Any]] | None = None) -> tuple[list[str], dict[str, dict[str, Any]]]:
    """Discrete three-month columns out of NSBU's cumulative quarterly filings.

    This is the standard presentation for comparing quarters — every terminal
    prints Q2 as the three months of Q2, not as «за 6 месяцев» — and it is the
    only one on which a same-quarter-last-year comparison means anything. The
    arithmetic is the one every data vendor applies to running totals:

      Q1 = the Q1 filing;  Qn = filing(Qn) − filing(Qn−1);
      Q4 = the annual filing − the nine-month filing,

    Usually the annual is the Q4 disclosure. An explicitly filed cumulative Q4
    (some banks publish one) is also accepted; a separately filed annual wins.
    A quarter whose predecessor was never filed yields no
    figure rather than a running total masquerading as three months: a six-month
    sum in a column of quarters is exactly the «full year beside a quarter»
    defect _period_months exists to stop.

    Balance-sheet lines (cash, obligations) are snapshots and pass through
    untouched; the year-end snapshot doubles as Q4's.

    Restatements can make a derived quarter negative on lines that are usually
    positive. That is faithful: the two filings really do disagree by that
    amount, and inventing a floor would hide the restatement.

    Returns (periods newest-first, {field: {period: value}}) in the store's own
    unit (thousands of UZS); the endpoint owns the scale contract, as everywhere.
    """
    from decimal import Decimal

    def difference(current: Any, previous: Any) -> float | None:
        if current is None or previous is None:
            return None
        return float(Decimal(str(current)) - Decimal(str(previous)))

    cum: dict[tuple[int, int], dict[str, Any]] = {}
    for p, fields in (cumulative or {}).items():
        m = re.fullmatch(r"(\d{4})Q([1-4])", str(p))
        # A row where every figure is zero-or-missing is an empty filing, the
        # quarterly cousin of the zero-balance-sheet annual purged above.
        if m and any(fields.get(k) for k in (*QUARTER_FLOW_FIELDS, *QUARTER_STOCK_FIELDS)):
            cum[(int(m.group(1)), int(m.group(2)))] = dict(fields)

    # THE WITNESS LINE. A running total of revenue cannot decrease — sales are
    # not returnable in the aggregate — so within one year the cumulative
    # revenue points, annual included, must form a non-decreasing chain. Where
    # they do not, one of the filings misstates its period, and differencing it
    # would print an impossible figure as a fact: TNBN's «Q1 2023» carries
    # 932 B against a 585 B half-year — three months larger than six — and the
    # subtraction served a revenue of −347 B; SQBN's empty 2024 annual (revenue
    # zero against a 8 018 B nine-month) would have made Q4 −8 T. Measured
    # fleet-wide: 14 ticker-years of 832 are inconsistent.
    #
    # The chain itself says which filing is the odd one out: keep the longest
    # non-decreasing run (preferring the later filings on a tie — the annual
    # anchors the tail, and a later filing is the better-corrected one) and
    # drop the INCOME lines of what falls outside it. The whole statement is
    # suspect, not just its revenue, so every flow goes; the balance snapshot
    # stays — it is a statement of some real date even when mislabelled.
    from financial_columns.periods import rising_chain as keep_consistent

    annual_q4_ok: dict[int, bool] = {}
    for year in {y for y, _ in cum}:
        a_rev = ((annual or {}).get(str(year)) or {}).get("revenue")
        points = [(q, cum[(year, q)]["revenue"]) for q in (1, 2, 3)
                  if (year, q) in cum and cum[(year, q)].get("revenue") is not None]
        if a_rev is not None:
            points.append((4, a_rev))
        annual_q4_ok[year] = True
        if len(points) < 2:
            continue
        for q in {q for q, _ in points} - keep_consistent(points):
            if issues is not None:
                issues.append({"period": f"{year}Q{q}", "code": "INCONSISTENT_CUMULATIVE_INCOME",
                               "fields": list(QUARTER_FLOW_FIELDS.values())})
            if q == 4:
                annual_q4_ok[year] = False
            else:
                for src in QUARTER_FLOW_FIELDS:
                    cum[(year, q)].pop(src, None)

    series: dict[str, dict[str, Any]] = {}
    periods: set[str] = set()

    def put(name: str, year: int, q: int, value: Any) -> None:
        if value is None:
            return
        period = f"{year}Q{q}"
        series.setdefault(name, {})[period] = value
        periods.add(period)

    for (year, q), fields in cum.items():
        for src, name in QUARTER_FLOW_FIELDS.items():
            v = fields.get(src)
            if v is None:
                continue
            prev = 0.0 if q == 1 else cum.get((year, q - 1), {}).get(src)
            if prev is None and issues is not None:
                issues.append({"period": f"{year}Q{q}", "code": "MISSING_COMPARATIVE_INPUT",
                               "field": name, "required_period": f"{year}Q{q - 1}"})
            put(name, year, q, difference(v, prev))
        for src, name in QUARTER_STOCK_FIELDS.items():
            put(name, year, q, fields.get(src))

    # Q4 exists only where the year filed quarterlies at all: synthesising a
    # lone Q4 for an annual-only issuer would dress the annual view up as a
    # quarterly one.
    for year in {y for y, _ in cum}:
        a = (annual or {}).get(str(year))
        if not a:
            continue
        # An annual the witness rejected contributes NOTHING — its balance is
        # as unsupported as its income (SQBN 2024 files zeros on both sides,
        # and a 0 in the Q4 cash column beside trillions reads as a figure).
        if not annual_q4_ok.get(year, True):
            continue
        q3 = cum.get((year, 3), {})
        for src, name in QUARTER_FLOW_FIELDS.items():
            v, nine = a.get(src), q3.get(src)
            if v is not None and nine is None and issues is not None:
                issues.append({"period": f"{year}Q4", "code": "MISSING_COMPARATIVE_INPUT",
                               "field": name, "required_period": f"{year}Q3"})
            put(name, year, 4, difference(v, nine))
        for src, name in QUARTER_STOCK_FIELDS.items():
            put(name, year, 4, a.get(src))

    return sorted(periods, reverse=True), series


def _close_balance_by_identity(series: dict[str, dict[str, Any]]) -> None:
    """Close the Капитал and Обязательства holes the sources leave, by the
    balance identity.

    On every published balance assets = liabilities + equity, so a period
    that states two of them states the third — the 2015-style «—» beside two
    filled lines is a presentation gap, not a missing fact (customer,
    2026-08-16). The register gives banks' and insurers' earlier years assets
    and equity only (GRBK 2016–2022), leaving liabilities blank the same way.
    Only periods with no figure of their own are filled: one the feed or a
    filing carries always wins, including a filed zero. The asset total is
    never derived: it is what each side is checked against, and derived from
    a wrong liabilities line it would make a balance that always adds up.
    """
    assets = (series.get("total_assets") or {}).get("values", {})
    for name, other in (("total_equity", "total_liabilities"), ("total_liabilities", "total_equity")):
        known = (series.get(other) or {}).get("values", {})
        entry = series.get(name)
        have = (entry or {}).get("values", {})
        gap = {p: assets[p] - known[p] for p in assets if p in known and p not in have}
        if not gap:
            continue
        if entry is None:
            entry = series[name] = {"unit": "UZS", "money": True, "derived": True, "values": {}}
        entry["values"].update(gap)


# A catalogue row's figures, by the page's line names.
FILED_FIELDS = {'revenue': 'net_revenue', 'net_income': 'net_profit', 'interest_income': 'interest_income',
                'interest_expense': 'interest_expense', 'gross_profit': 'gross_profit',
                'operating_income': 'operating_income', 'operating_expenses': 'operating_expenses',
                'total_liabilities': 'total_liabilities', 'cash': 'cash', 'total_assets': 'total_assets',
                'total_equity': 'total_equity', 'roe': 'roe', 'roa': 'roa', 'debt_ratio': 'debt_ratio',
                'debt_to_equity': 'debt_to_equity'}
NO_ASSET_TOTAL_FIELDS = ['total_assets', 'total_equity', 'total_liabilities']


# The balance totals a filing's own passive total contradicts are withheld.
BALANCE_SIDE_FIELDS = ('total_assets', 'total_equity', 'total_liabilities')


def filed_balances(rows: dict[str, dict[str, Any]], reviewed: Any = ()) -> tuple[
        dict[str, dict[str, Any]], set[str], list[dict[str, Any]]]:
    """The figures each filed row may show, by the rules every view shares.

    The annual table's years and the quarterly table's Q4 — the same
    year-end — and its quarters all pass here, so a balance the annual view
    withholds is never shown in a quarter column: a filing with no usable
    statement gives nothing (catalogue.fields.filing_problem), unless a
    reviewed correction states it; a nought or blank asset total leaves no
    balance (NO_ASSET_TOTAL; GRBK 2024); an asset total taken from line 31
    (ASSETS_FROM_PASSIVE_TOTAL; TNBN 2017) or from the next year's opening
    (ASSETS_FROM_NEXT_OPENING; BIOK 2024) is named, and the asset lines of a
    replaced side go with it (ASSET_SIDE_REJECTED). Rows are in thousands.

    Returns (the usable rows, the periods with no usable filing, the notes).
    """
    from server.company import quality_marks
    kept: dict[str, dict[str, Any]] = {}
    unusable: set[str] = set()
    notes: list[dict[str, Any]] = []
    for period, fields in rows.items():
        checked, problem = catalogue_fields.usable_filing(fields)
        if problem is not None and problem['code'] == 'no_balance':
            # A nought asset total is no balance, reviewed or not: the
            # register copies the filed lines (GRBK 2024 «14. Итого активов»
            # 0, «25. Итого обязательств» 0, the totals typed a line too
            # high), and the year's other balance figures stand on that same
            # broken form.
            fields = checked
            notes.append({'period': period, 'code': 'NO_ASSET_TOTAL', 'fields': list(NO_ASSET_TOTAL_FIELDS)})
        elif problem is not None and period not in reviewed:
            unusable.add(period)
            continue
        if fields.get('assets_from_passive_total'):
            notes.append({'period': period, 'code': 'ASSETS_FROM_PASSIVE_TOTAL', 'fields': ['total_assets'],
                          'severity': 'info'})
        confirmed = fields.get('assets_confirmed_by')
        if confirmed:
            # The filing's own asset total is replaced by the next year's
            # opening (catalogue.snapshots._corroborate_annual_assets); the
            # page says which filing the figure comes from.
            filed = (confirmed['filed'] * catalogue_fields.NSBU_THOUSANDS_UZS
                     if confirmed.get('filed') is not None else None)
            notes.append({'period': period, 'code': 'ASSETS_FROM_NEXT_OPENING', 'fields': ['total_assets'],
                          'severity': 'info', 'filed_value': filed,
                          'source_periods': list(confirmed.get('periods') or [])})
            rejected = [name for name in confirmed.get('withheld') or () if name in FILED_FIELDS.values()]
            if rejected:
                fields = {**fields, **{name: None for name in rejected}}
                notes.append({'period': period, 'code': 'ASSET_SIDE_REJECTED', 'fields': rejected,
                              'filed_value': filed})
        stated, assets, equity, liabilities = (fields.get(k) for k in ('stated_funding', 'total_assets', 'total_equity', 'total_liabilities'))
        # The filing's own «Всего по пассиву» is the witness its asset total
        # must equal. Assets, equity and liabilities typed in the same wrong
        # units agree with one another (CBSK 2021: 13 860 612 300 beside a
        # stated 138 606 123), so only this total shows the side is off. A
        # nought total is a blank cell (KVTS 2026Q3) and settles nothing.
        if stated and assets is not None and catalogue_fields.balance_refused(assets, stated, 0.0):
            fields = {**fields, **{name: None for name in BALANCE_SIDE_FIELDS}}
            notes.append(quality_marks.balance_mismatch_note(period, assets * catalogue_fields.NSBU_THOUSANDS_UZS,
                                                             stated * catalogue_fields.NSBU_THOUSANDS_UZS))
        # One line of a wrong balance corrected and not the others: judged here,
        # on all three totals, because the outlier guard after this takes single
        # figures out and leaves nothing to compare (CBSK 2021 with line 400
        # alone corrected: assets of 138 bn over liabilities of 3 882).
        elif fields.get('_reviewed_correction_fields') and assets is not None and equity is not None and catalogue_fields.balance_refused(
                assets, equity, liabilities if liabilities is not None else max(assets - equity, 0.0)):
            fields = {**fields, **{name: None for name in BALANCE_SIDE_FIELDS}}
            notes.append(quality_marks.balance_mismatch_note(period, assets * catalogue_fields.NSBU_THOUSANDS_UZS,
                                                             (equity + (liabilities or 0.0)) * catalogue_fields.NSBU_THOUSANDS_UZS))
        kept[period] = fields
    return kept, unusable, notes


def _withheld_by(note: dict[str, Any]) -> tuple[str, ...]:
    """The lines a year-end note withholds whatever source fills them."""
    if note['code'] == 'NO_ASSET_TOTAL':
        return catalogue_fields.UNFILLED_BALANCE_KEYS
    if note['code'] in {'ASSET_SIDE_REJECTED', 'BALANCE_MISMATCH'}:
        return tuple(note['fields'])
    return ()


def _repeated_year_ends(rows: dict[str, dict[str, Any]]) -> list[dict[str, Any]]:
    """Year-ends that repeat the year before's balance, by the rule the annual
    table holds its years to (quality_marks.withhold_repeated_balance). Q4
    sits beside Q3, not beside last year's Q4, so the quarterly table's own
    pass cannot see IPKY's 2021 annual repeating its 2020 balance."""
    from server.company import quality_marks

    names = {'total_assets': 'total_assets', 'total_equity': 'total_equity',
             'total_liabilities': 'total_liabilities', 'cash': 'cash', 'net_income': 'net_profit'}
    series = {name: {'values': {p: f[src] for p, f in rows.items() if f.get(src) is not None}}
              for src, name in names.items()}
    notes = quality_marks.withhold_repeated_balance({'series': series})
    for note in notes:
        rows[note['period']] = {**rows[note['period']], **{field: None for field in note['fields']}}
    return notes


async def financial_passport(ticker: str, period: str, field: str, form: str='NSBU', scope: str | None=None) -> dict[str, Any]:
    """Evidence passport for a value shown in the issuer financial table.

    The endpoint deliberately returns an explicit state for calculated and
    legacy values.  A number without a safe report link is not presented as if
    it had one merely because a report exists for the same issuer and year.
    """
    form = str(form or 'NSBU').strip().upper()
    if form not in {'NSBU', 'MSFO'}:
        raise ValueError('form must be NSBU or MSFO')
    if scope not in {None, 'consolidated', 'separate'} or (scope is not None and form != 'MSFO'):
        raise ValueError('scope must be consolidated or separate and requires MSFO')
    loop = asyncio.get_running_loop()
    from financial_columns import bank_history, microfinance
    if form == 'NSBU' and await asyncio.to_thread(bank_history.handles, ticker.strip().upper(), field):
        result = await asyncio.to_thread(bank_history.passport, ticker.strip().upper(), period, field)
    elif form == 'NSBU' and field.startswith(('mfi_bs_', 'mfi_pl_')):
        result = await asyncio.to_thread(microfinance.passport, ticker.strip().upper(), period, field)
    elif scope is not None:
        from financial_ingestion.publication import passport
        result = await loop.run_in_executor(None, partial(passport, ticker, period, field, scope=scope))
    elif form == 'NSBU' and field in BANK_FORM_TOTALS.values() and await asyncio.to_thread(
            _bank_form_period, ticker.strip().upper(), period):
        # The page reads this bank period's totals from its form (_bank_form_years).
        result = await asyncio.to_thread(bank_history.passport, ticker.strip().upper(), period, field, True)
    else:
        result = (await asyncio.to_thread(_settled_assets_passport, ticker, period, field, form)
                  or await loop.run_in_executor(None, partial(catalogue_evidence.get_financial_value_passport, ticker, period, field, form)))
    return {'ok': True, 'ticker': ticker.strip().upper(), 'contract_version': 'financial-passport-v1', **result}


def _settled_assets_passport(ticker: str, period: str, field: str, form: str) -> dict[str, Any] | None:
    """The passport of an annual asset total the next year's opening settled.

    The table shows the opening (BIOK 2024: 137 385 868 thousand from the 2025
    quarterlies); the filed cell, 94 799 303, is the figure that was rejected,
    so it must not be presented as the confirmed source of the shown value.
    """
    if form != 'NSBU' or field != 'total_assets' or not re.fullmatch(r'\d{4}', str(period or '')):
        return None
    year = catalogue_snapshots.get_financials_series(ticker.strip().upper(), form).get(period) or {}
    scale = catalogue_fields.NSBU_THOUSANDS_UZS
    confirmed = year.get('assets_confirmed_by')
    if not confirmed or year.get('total_assets') is None:
        return None
    links = []
    for source in confirmed.get('periods') or []:
        source_year, quarter = int(source[:4]), int(source[-1])
        report = next((r for r in catalogue_filings.get_company_reports(ticker.strip().upper())
                       if r.get('report_form') == 'NSBU' and r.get('year') == source_year
                       and (r.get('quarter') or 0) == (0 if quarter == 4 else quarter)), None)
        url = report and (report.get('excel_url_form1') or report.get('excel_url') or report.get('pdf_url'))
        if url:
            links.append({'url': url, 'period': source, 'code': ''})
    return {'status': 'NEXT_OPENING', 'period': period, 'field': field, 'standard': form,
            'value': year['total_assets'] * scale,
            'filed_value': confirmed['filed'] * scale if confirmed.get('filed') is not None else None,
            'source_periods': list(confirmed.get('periods') or []), 'filing_links': links,
            'reason': 'The annual total is replaced by the opening balance of the following filings.'}


async def financial_series(ticker: str, freq: str='annual', form: str='NSBU', scope: str | None=None) -> dict[str, Any]:
    from catalogue.read_batch import scope as read_scope
    from server.terminal.quarantine import protect
    with read_scope():
        data = await _financial_series(ticker, freq, form, scope)
        # The record is of the company's own NSBU statements alone.
        own = str(form or 'NSBU').strip().upper() == 'NSBU'
        record = await asyncio.to_thread(checked.record_for, ticker.strip().upper()) if own else None
        data = checked_history.lay(data, record)
        data = await asyncio.to_thread(_bank_form_figures, data, ticker.upper())
        data = await asyncio.to_thread(protect, data, ticker.upper(), form.upper())
        data = await asyncio.to_thread(_sector_presentation, data, ticker.upper())
        from server.company import quality_marks
        return quality_marks.apply(checked_history.withhold(_false_zeros(data), record))


# The lines each ratio is built on: a ratio goes when one of them is a gap.


def _note_lines(data: dict[str, Any], notes: list[dict[str, Any]]) -> None:
    """Add notes that name the lines they explain. Each blank cell reads the
    note naming its own line, so a period's other note does not stand in for
    it (GRBK 2024: revenue missing and total assets a false nought). A line
    already explained, or a period under one period-wide note, is not noted
    again."""
    gaps = list(data.get('data_gaps') or [])
    wide = {g.get('period') for g in gaps if not g.get('field') and not g.get('fields')}
    named = {(g.get('period'), f) for g in gaps for f in ([g['field']] if g.get('field') else g.get('fields') or [])}
    for note in notes:
        fields = [f for f in note['fields'] if (note['period'], f) not in named]
        if fields and note['period'] not in wide:
            gaps.append({**note, 'fields': fields})
    data['data_gaps'] = gaps


def _false_zeros(data: dict[str, Any]) -> dict[str, Any]:
    """A nought on a money line that is non-zero in another period is a gap.

    The forms print 0 in a line they leave blank (HMKB savings deposits after
    2018, SQB's 2022 profit before tax); read as a figure it makes «−100%» and
    a ratio of nought. A line nought in every period is the issuer not using
    it and stays as filed. The table then shows «—», no growth to or from it,
    and no ratio built on it; one note per period says why (ТЗ v2 §5, §7).
    """
    series = data.get('series') or {}
    blanked: dict[str, list[str]] = {}
    for field, entry in series.items():
        values = entry.get('values') or {}
        if not entry.get('money') or not any(v for v in values.values() if v is not None):
            continue
        confirmed = set(entry.get('confirmed') or ())
        for period in [p for p, v in values.items() if v == 0 and p not in confirmed]:
            del values[period]
            blanked.setdefault(period, []).append(field)
    if not blanked:
        return data
    # Every sum of the period nought or blank: the report itself is empty
    # (ТЗ v2 §5 «Пустой отчёт»; DRBK 2020). Nothing in it is a figure.
    empty = {period for period in blanked
             if not any(period in (entry.get('values') or {}) for entry in series.values() if entry.get('money'))}
    for period in empty:
        for entry in series.values():
            (entry.get('values') or {}).pop(period, None)
    for ratio, inputs in RATIO_INPUTS.items():
        values = (series.get(ratio) or {}).get('values') or {}
        for period, fields in blanked.items():
            if period in values and set(inputs) & set(fields):
                del values[period]
    order = {p: i for i, p in enumerate(data.get('periods') or [])}
    _note_lines(data, [
        {'period': p, 'code': 'EMPTY_REPORT' if p in empty else 'FALSE_ZERO', 'fields': sorted(fields)}
        for p, fields in sorted(blanked.items(), key=lambda item: order.get(item[0], len(order)))])
    return data


# A quarter whose income the cumulative chain refused, and the quarter that
# would difference against it: no statement row may show for them either.
HELD_FLOW_CODES = {'INCONSISTENT_CUMULATIVE_INCOME', 'MISSING_COMPARATIVE_INPUT'}


def _hold_differences(raw: dict[str, dict], periods: list[str], held: set[str], gaps: list[dict[str, Any]]) -> None:
    """A quarter's flows are its running total less the one before: under a held
    filing the difference is held too (UQEQ, half-year 2026 filed a thousand
    times too large, made the third quarter's costs −36 114 bn). The balance is
    of its own day and stays."""
    for period in periods:
        year, quarter = period.split('Q')
        if quarter == '1' or f'{year}Q{int(quarter) - 1}' not in held:
            continue
        for name in QUARTER_FLOW_FIELDS.values():
            (raw.get(name) or {}).pop(period, None)
        gaps.append({'period': period, 'code': 'MISSING_COMPARATIVE_INPUT', 'fields': list(QUARTER_FLOW_FIELDS.values())})


def _statement_periods(data: dict[str, Any]) -> list[str]:
    held = {g.get('period') for g in data.get('data_gaps') or [] if g.get('code') in HELD_FLOW_CODES}
    return [p for p in data.get('periods') or [] if p not in held]


def _sector_presentation(data, ticker):
    """Keep the history feed's labels and ratio applicability tied to its form."""
    from catalogue.organization import organization_kind
    index = catalogue_filings.get_company_index(ticker) or {}
    kind = organization_kind(ticker, name=index.get('company_name'), sector=index.get('sector'))
    data['organization_type'] = kind
    series = data.setdefault('series', {})
    if data.get('standard') == 'NSBU':
        from financial_columns import bank_history
        withheld = {g.get('period') for g in data.get('data_gaps', []) if g.get('code') == 'VALUE_QUARANTINE'}
        periods = [p for p in data.get('periods') or [] if p not in withheld]
        withheld: dict[str, str] = {}
        failed: dict[str, list[str]] = {}
        series.update(bank_history.series(bank_history.cells(ticker, index.get('org_id'), kind, periods, withheld, failed)))
        mfi_series: dict[str, Any] = {}
        if data.get('freq') == 'quarterly' and kind in {'microfinance', 'financial', 'leasing', 'bank'}:
            from financial_columns import microfinance
            mfi_series = microfinance.series(microfinance.quarter_cells(ticker, index.get('org_id'), periods))
            series.update(mfi_series)
        from financial_columns.service import history_gross_margins
        values = history_gross_margins(ticker, index.get('org_id'), kind, series, data.get('periods') or [])
        series.pop('gross_margin', None)
        if values:
            series['gross_margin'] = {'unit': '%', 'money': False, 'derived': True, 'values': values}
        if kind == 'bank':
            _bank_income_statement(data, withheld, failed)
        from financial_columns.presentation import template_for
        template = template_for(kind, index.get('company_name'))
        if template == 'leasing':
            _leasing_income_statement(data, index.get('org_id'))
        elif kind in {'industry', 'financial'}:
            _commercial_income_statement(data, index.get('org_id'))
        if kind == 'insurance':
            _insurance_income_statement(data, index.get('org_id'))
        if kind == 'fund':
            _fund_income_statement(data, index.get('org_id'))
        if mfi_series:
            _microfinance_common_rows(data, mfi_series, index.get('org_id'))
        if kind == 'financial':
            _name_interest_top_line(data, ticker, index.get('org_id'))
    if kind in {'bank', 'insurance', 'fund'}:
        for field in ('net_margin', 'net_profit_margin'):
            series.pop(field, None)
    if kind != 'bank':
        _no_cost_of_sales(series)
    labels = {'bank': ('Совокупные доходы', 'Jami daromad', 'Total income'),
              'insurance': ('Заработанные премии', 'Ishlab topilgan mukofotlar', 'Earned premiums')}
    if kind in labels and 'net_revenue' in series:
        series['net_revenue'].update(zip(('label_ru', 'label_uz', 'label_en'), labels[kind]))
    if kind == 'bank':
        for field, names in BANK_LINE_LABELS.items():
            if field in series:
                series[field].update(zip(('label_ru', 'label_uz', 'label_en'), names))
    return data


# Currency dealing as a bank files it: the gains inside its non-interest
# income, the losses inside its non-interest expense.
BANK_LINE_LABELS = {
    'fx_income': ('Валютные операции: прибыль, брутто (стр. 4б)', 'Valyuta operatsiyalari: foyda, brutto (4b satr)',
                  'Currency dealing: gains, gross (line 4b)'),
    'fx_expense': ('Валютные операции: убытки, брутто (стр. 5б)', 'Valyuta operatsiyalari: zararlar, brutto (5b satr)',
                   'Currency dealing: losses, gross (line 5b)'),
}


# A bank form period's totals, by the bank history's names and the page's.
BANK_FORM_TOTALS = {'total_assets': 'total_assets', 'total_liabilities': 'total_liabilities',
                    'total_equity': 'total_equity', 'cash': 'cash', 'net_income': 'net_profit'}


def _bank_form_figures(data: dict[str, Any], ticker: str) -> dict[str, Any]:
    """A bank's totals where the statement store holds its form, before the
    value quarantine judges them (financial_series)."""
    if data.get('standard') != 'NSBU' or data.get('freq') not in (None, 'annual', 'quarterly'):
        return data
    from catalogue.organization import organization_kind
    index = catalogue_filings.get_company_index(ticker) or {}
    if organization_kind(ticker, name=index.get('company_name'), sector=index.get('sector')) != 'bank':
        return data
    _bank_form_years(data, ticker, index.get('org_id'))
    return data


def _bank_form_periods(docs: list[dict[str, Any]], freq: str | None) -> dict[str, list[dict[str, Any]]]:
    """The page periods («2025», «2025Q4») a bank's stored forms state."""
    found: dict[str, list[dict[str, Any]]] = {}
    for doc in docs:
        end = str(doc.get('period_end') or '')
        if doc.get('template') != 'bank' or end[5:] not in ('03-31', '06-30', '09-30', '12-31'):
            continue
        if freq == 'quarterly':
            found.setdefault(f"{end[:4]}Q{int(end[5:7]) // 3}", []).append(doc)
        elif end.endswith('-12-31'):
            found.setdefault(end[:4], []).append(doc)
    return found


def _bank_form_period(ticker: str, period: str) -> bool:
    """Whether the page reads a bank's totals for this period from its form."""
    from catalogue.organization import organization_kind
    from financial_columns import source_store
    index = catalogue_filings.get_company_index(ticker) or {}
    if not index.get('org_id') or organization_kind(
            ticker, name=index.get('company_name'), sector=index.get('sector')) != 'bank':
        return False
    docs = source_store.read(str(index['org_id']), standard='NSBU', scope='separate')
    return str(period) in _bank_form_periods(docs, 'quarterly' if 'Q' in str(period) else 'annual')


def _bank_form_years(data: dict[str, Any], ticker: str, issuer_id: Any) -> None:
    """A bank period the statement store holds a form for is read from it.

    Its totals and net profit come from the form's lines (BANK_FORM_TOTALS,
    bank_history.cells(totals=True)) and from nothing else: the filings feed
    carried line 6, «чистый доход до операционных расходов», as the net profit
    of every bank row the bundled seed held (SQBN 2025: 4 265.64 bn against
    1 880 bn of line 11), and Aloqabank's 2025 row a hundred times its form
    (problem report 21.12.2026). A total the form's arithmetic refuses is a
    named gap, never the feed's figure; the feed only fills a period with no
    form.

    The page's years come from the issuer's Openinfo listing, but the store
    dates a filing by the year its own form states. Where the two disagree
    the year was missing here while the catalogue drew it (problem report
    20.12.2026 §5): GRBK's 2021 annual (Openinfo 261) is not in its listing,
    and MCBA's FY2023 annual (334) is listed as 2024. Such a year is added. A
    filing whose balance is nought on every line (SQBN 2024, Openinfo 362)
    adds no year, and its year says the issuer filed it blank
    (EMPTY_SOURCE_FILING) rather than that the report was not read.
    """
    from financial_columns import bank_history, source_store
    if not issuer_id:
        return
    have = set(data.get('periods') or [])
    quarterly = data.get('freq') == 'quarterly'
    last_fy = catalogue_periods._latest_complete_fiscal_year()
    docs = source_store.read(str(issuer_id), standard='NSBU', scope='separate')
    filed = {period: forms for period, forms in _bank_form_periods(docs, data.get('freq')).items()
             if quarterly or int(period) <= last_fy}
    if not filed:
        return
    refused: dict[str, dict[str, dict[str, Any]]] = {}
    found = bank_history.cells(ticker, issuer_id, 'bank', sorted(filed), totals=True, refused=refused)
    blank = {period for period, forms in filed.items() if all(_blank_balance(doc) for doc in forms)}
    # A quarter the listing lacks is left to the quarterly feed. A year whose
    # balance the form states and its checks refuse is a year all the same
    # (GRBK 2021): its column carries the reason.
    added = [] if quarterly else [period for period in sorted(filed) if period not in have and (any(
        metric in found.get(period, {}) for metric in ('total_assets', 'net_income', 'interest_income'))
        or ('total_assets' in refused.get(period, {}) and not all(_blank_balance(doc) for doc in filed[period])))]
    shown = (have & set(filed)) | set(added)
    series = data.setdefault('series', {})
    for period in shown:
        cells = found.get(period, {})
        for metric, name in BANK_FORM_TOTALS.items():
            entry = series.get(name)
            if metric in cells:
                entry = series.setdefault(name, {'unit': 'UZS', 'money': True, 'values': {}})
                entry['values'][period] = bank_history.series({period: {metric: cells[metric]}})[metric]['values'][period]
            elif entry:
                entry.get('values', {}).pop(period, None)
    blank -= set(added)
    data['periods'] = sorted(have | set(added), reverse=True)
    gaps = []
    for gap in data.get('data_gaps') or []:
        period = gap.get('period')
        if period in set(added) | blank and gap.get('code') in ('REPORT_NOT_PARSED', 'EMPTY_SOURCE_FILING'):
            continue
        if period in shown and gap.get('code') == 'MISSING_FINANCIAL_FIELDS':
            # The form now answers for its totals; the note keeps the rest.
            fields = [f for f in gap.get('fields') or [] if f not in BANK_FORM_TOTALS.values()]
            if not fields:
                continue
            gap = {**gap, 'fields': fields}
        gaps.append(gap)
    if not quarterly:
        gaps += [{'period': year, 'code': 'EMPTY_SOURCE_FILING'} for year in sorted(blank, reverse=True)]
    # An asset total the form's line 31 gave (bank_history._passive_totals) is
    # named, whether or not the catalogue row already said so.
    for period in sorted(shown, reverse=True):
        if ((found.get(period) or {}).get('total_assets') or {}).get('passive_total') and not any(
                g.get('period') == period and g.get('code') == 'ASSETS_FROM_PASSIVE_TOTAL' for g in gaps):
            gaps.append({'period': period, 'code': 'ASSETS_FROM_PASSIVE_TOTAL', 'fields': ['total_assets'],
                         'severity': 'info'})
    from server.company import quality_marks
    for period in sorted(shown - blank, reverse=True):
        # A total the form's own arithmetic refused is named under the
        # check's own reason (bank_history.refusal), never «not collected».
        # Two sides that disagree (GRBK 2021: line 14 of 1 063 bn against
        # 25 + 30 of 604 bn) are one note with both sides, as a commercial
        # balance's; a nought asset total among them is a blank one
        # (NO_ASSET_TOTAL; GRBK 2024), not one of two disagreeing totals.
        for metric, name in BANK_FORM_TOTALS.items():
            if metric == 'cash' or metric in found.get(period, {}):
                continue
            why = refused.get(period, {}).get(metric) or {'code': 'MISSING_FINANCIAL_FIELDS'}
            note = {'period': period, 'code': why['code'], 'fields': [name]}
            if why['code'] == 'BALANCE_MISMATCH' and why.get('assets') is not None:
                note = (quality_marks.balance_mismatch_note(
                    period, float(why['assets']) * catalogue_fields.NSBU_THOUSANDS_UZS,
                    float(why['equity_and_liabilities']) * catalogue_fields.NSBU_THOUSANDS_UZS)
                    if why['assets'] > 0 else {'period': period, 'code': 'NO_ASSET_TOTAL',
                                               'fields': list(NO_ASSET_TOTAL_FIELDS)})
            noted = next((g for g in gaps if g.get('period') == period and g.get('code') == note['code']), None)
            if noted is None:
                gaps.append(note)
            elif name not in (noted.get('fields') or [noted.get('field')]):
                if 'fields' in noted:
                    noted['fields'] = [*noted['fields'], name]
                else:
                    gaps.append(note)
    data['data_gaps'] = gaps


def _blank_balance(doc: dict[str, Any]) -> bool:
    """A bank form whose balance was read and is nought on every line."""
    cells = [row.get('current') or {} for row in doc.get('rows') or [] if row.get('source_form') == 'BANK_BS']
    read = [cell for cell in cells if cell.get('raw_value') is not None or cell.get('value') is not None]
    return bool(read) and all(not float(cell.get('raw_value') or cell.get('value') or 0) for cell in read)


def _leasing_income_statement(data: dict[str, Any], issuer_id: Any) -> None:
    """A lessor's interest under its revenue, and no gross profit (ТЗ v2 §4.4)."""
    from financial_columns import leasing_history
    series = data['series']
    rows = leasing_history.series(leasing_history.cells(issuer_id, _statement_periods(data)))
    if not rows:
        return
    for field in ('gross_profit', 'gross_margin', 'gross_profit_margin', 'ebit_margin', 'operating_income'):
        series.pop(field, None)
    series.update(rows)
    data['income_layout'] = 'leasing'


def _insurance_income_statement(data: dict[str, Any], issuer_id: Any) -> None:
    """An insurer's underwriting and investment lines from its own form (ТЗ v2 §4.3)."""
    from financial_columns import insurance_history
    history = insurance_history.cells(issuer_id, _statement_periods(data))
    rows = insurance_history.series(history)
    if not rows:
        return
    series = data['series']
    for field in ('gross_profit', 'gross_margin', 'gross_profit_margin', 'operating_income', 'operating_expenses'):
        series.pop(field, None)
    for field, entry in rows.items():
        if field == 'net_revenue' and 'net_revenue' in series:
            continue  # the store's 060, kept with its passport
        series[field] = entry
    _note_lines(data, [{'period': p, 'code': 'LINE_CHECK_FAILED', 'fields': ['investment_other_income']}
                       for p in insurance_history.failed_periods(history)])
    data['income_layout'] = 'insurance'


# The microfinance form's lines under the page's common rows (ТЗ v2 §4.5):
# revenue is total income, interest plus non-interest, as for a bank.
MFI_COMMON = {'net_revenue': ('mfi_pl_180', 'mfi_pl_470'), 'interest_expense': ('mfi_pl_270',),
              'profit_before_tax': ('mfi_pl_900',), 'net_profit': ('mfi_pl_1200',)}
FORM_FAMILIES = (('BANK', {'BANK_PL', 'BANK_BS'}), ('INSURANCE', {'INSURANCE_PL', 'INSURANCE_BS'}), ('F2', {'F1', 'F2'}))


def _microfinance_common_rows(data: dict[str, Any], mfi_series: dict[str, Any], issuer_id: Any) -> None:
    """Continue the common rows through the periods filed on the microfinance
    form (DMMT2B from form №2, ACMT1B2 from the bank form), and mark the first
    period on a new form: the comparison across it is approximate."""
    from financial_columns import source_store
    series = data['series']
    mfi_periods = set()
    for field, inputs in MFI_COMMON.items():
        parts = [(mfi_series.get(code) or {}).get('values') or {} for code in inputs]
        for period in set.intersection(*(set(p) for p in parts)) if parts else set():
            mfi_periods.add(period)
            entry = series.setdefault(field, {'unit': 'UZS', 'money': True, 'derived': len(inputs) > 1, 'values': {}})
            entry['values'].setdefault(period, sum(part[period] for part in parts))
    if not mfi_periods:
        return
    families = {}
    for doc in source_store.read(issuer_id, standard='NSBU', scope='separate'):
        forms = {row.get('source_form') for row in doc.get('rows', [])}
        families[doc['period_end']] = next((name for name, codes in FORM_FAMILIES if forms & codes), None)
    from issuer_financials import period_end as end_of
    ordered = sorted(data.get('periods') or [], key=end_of)
    previous = None
    for period in ordered:
        family = 'MFI' if period in mfi_periods else families.get(end_of(period))
        if family and previous and family != previous:
            data.setdefault('data_gaps', []).append({'period': period, 'code': 'FORM_CHANGED', 'from': previous, 'to': family})
        previous = family or previous


def _name_interest_top_line(data: dict[str, Any], ticker: str, issuer_id: Any) -> None:
    """Call a microfinance filer's stored «revenue» what it is: interest income.

    The microfinance and bank forms have no revenue line, so the filings store
    keeps their interest income (180, 1л) under that name. The row keeps the
    name «revenue» when any shown amount is something else: form №2 sales, or
    total income continued from the microfinance form."""
    from catalogue import organization
    from financial_columns import source_store
    series = data['series']
    entry = series.get('net_revenue') or {}
    shown = {p: v for p, v in (entry.get('values') or {}).items() if v is not None}
    if not shown or organization.filing_org_type(ticker) != 'microfinance':
        return
    for field in ('mfi_pl_180', 'interest_income'):
        filed = (series.get(field) or {}).get('values') or {}
        if any(filed.get(p) is not None and abs(filed[p] - v) > 1000 for p, v in shown.items()):
            return
    from issuer_financials import period_end as end_of
    ends = {end_of(p) for p in shown}
    for doc in source_store.read(issuer_id, standard='NSBU', scope='separate'):
        if doc['period_end'] in ends and {r.get('source_form') for r in doc.get('rows', [])} & {'F1', 'F2'}:
            return
    entry.update(basis='interest_income', label_ru='Процентные доходы', label_uz='Foiz daromadi',
                 label_en='Interest income')


def _fund_income_statement(data: dict[str, Any], issuer_id: Any) -> None:
    """A fund's gains, costs and net assets from its form №2 and balance (ТЗ v2 §4.6)."""
    from financial_columns import fund_history
    series = data['series']
    for field in ('net_revenue', 'gross_profit', 'gross_margin', 'gross_profit_margin', 'operating_income',
                  'operating_expenses', 'total_asset_turnover'):
        series.pop(field, None)
    series.update(fund_history.series(fund_history.cells(issuer_id, _statement_periods(data))))
    if 'total_equity' in series:
        series['total_equity'].update(label_ru='Стоимость чистых активов', label_uz='Sof aktivlar qiymati',
                                      label_en='Net asset value')
    data['income_layout'] = 'fund'


# A withheld subtotal takes its own ratios with it.
SUBTOTAL_RATIOS = {'gross_profit': ('gross_margin', 'gross_profit_margin'),
                   'operating_income': ('ebit_margin', 'operating_margin')}


def _commercial_income_statement(data: dict[str, Any], issuer_id: Any) -> None:
    """Every step of form №2 from revenue to net profit; a subtotal that does
    not come out of its own lines withheld with a note (ТЗ v2 §4.2)."""
    from financial_columns import commercial_history
    history = commercial_history.cells(issuer_id, _statement_periods(data))
    if not history:
        return
    series = data['series']
    data['income_layout'] = 'commercial'
    rows = commercial_history.series(history)
    # Period expenses are line 040 as filed: gross less operating profit nets
    # other operating income in, which the next row shows again.
    filed_opex = rows.pop('operating_expenses', {'values': {}})
    if 'operating_expenses' in series or filed_opex['values']:
        entry = series.setdefault('operating_expenses', {'unit': 'UZS', 'money': True, 'values': {}})
        kept = {p: v for p, v in entry['values'].items() if p not in history}
        entry['values'] = {**kept, **filed_opex['values']}
        entry['derived'] = bool(kept) and bool(entry.get('derived'))
        if filed_opex.get('confirmed'):
            entry['confirmed'] = filed_opex['confirmed']
    for field, entry in rows.items():
        series.setdefault(field, entry)
    # A headline served from another filing than the year's form №2 (QZSM
    # 2019 gross profit 569 bn against its own line 030 of 659 bn) is
    # withheld. A form whose subtotals all come out of their own lines keeps
    # its rows; otherwise which filing is right cannot be told and the year's
    # form rows go too, so the column never mixes two filings.
    mixed = commercial_history.disagreeing(
        commercial_history.headlines(issuer_id, list(history)), series)
    form_rows = set(rows) | {'operating_expenses'}
    for period, heads in mixed.items():
        own = set() if history[period].get('_adds_up') else \
            {f for f in form_rows if period in ((series.get(f) or {}).get('values') or {})}
        withheld = sorted(set(heads) | own)
        for field in withheld:
            series[field]['values'].pop(period, None)
            for name in SUBTOTAL_RATIOS.get(field, ()):
                ((series.get(name) or {}).get('values') or {}).pop(period, None)
        for ratio, inputs in RATIO_INPUTS.items():
            if set(inputs) & set(heads):
                ((series.get(ratio) or {}).get('values') or {}).pop(period, None)
        note = {'period': period, 'code': 'SOURCES_DISAGREE', 'fields': withheld}
        if not own:
            note['form_adds_up'] = True
        _note_lines(data, [note])
    failed = commercial_history.failed_periods(history)
    for period, fields in failed.items():
        for field in fields:
            for name in (field, *SUBTOTAL_RATIOS.get(field, ())):
                ((series.get(name) or {}).get('values') or {}).pop(period, None)
    _note_lines(data, [{'period': p, 'code': 'LINE_CHECK_FAILED', 'fields': fields} for p, fields in failed.items()])
    # A corrected line is shown, and said to be, with what the report gives.
    _note_lines(data, [{'period': x['period'], 'code': 'LINE_CORRECTED', 'severity': 'info', 'fields': [x['field']],
                        'filed_value': x['filed'], **({'reason': x['reason']} if x['reason'] else {})}
                       for x in commercial_history.corrections(issuer_id, _statement_periods(data))
                       if x['period'] in ((series.get(x['field']) or {}).get('values') or {})])


def _no_cost_of_sales(series: dict[str, Any]) -> None:
    """A «gross profit» equal to revenue is a form with no cost of sales (020
    empty: rent, leasing, services — CBSK, UZML); it is no gross profit and
    its 100% margin no margin (ТЗ v2 §4.2)."""
    revenue = (series.get('net_revenue') or {}).get('values') or {}
    gross = (series.get('gross_profit') or {}).get('values') or {}
    same = [p for p, v in gross.items() if v and revenue.get(p) == v]
    for period in same:
        del gross[period]
        for margin in ('gross_margin', 'gross_profit_margin'):
            ((series.get(margin) or {}).get('values') or {}).pop(period, None)


def _bank_income_statement(data: dict[str, Any], withheld: dict[str, str],
                           failed: dict[str, list[str]] | None = None) -> None:
    """A bank's top line is its total income, BANK_PL 1л + 4е, or nothing.

    The filings store calls a bank's interest income (1л) «revenue», its line 6
    «gross profit» and its line 9 «operating income». Under the page's labels
    that understated every bank's income by the non-interest part (25–60 %,
    check of 19.12.2026) and named two bank lines as profits a bank does not
    have. Lines 6 and 9 come from the bank form under their own names.
    """
    series = data['series']
    total = series.pop('total_income', None)
    for field in ('net_revenue', 'gross_profit', 'operating_income', 'gross_margin'):
        series.pop(field, None)
    if total:
        series['net_revenue'] = total
    # The store's gap notes name the lines it held; the table now shows the
    # bank's own lines, so a note may only speak of those.
    replaced = {'net_revenue', 'gross_profit', 'operating_income', 'operating_expenses'}
    gaps = []
    for gap in data.get('data_gaps') or []:
        if gap.get('field') in replaced:
            continue
        if 'fields' in gap and gap.get('code') != 'EMPTY_SOURCE_FILING':
            fields = [f for f in gap['fields'] if f not in replaced]
            if not fields:
                continue
            gap = {**gap, 'fields': fields}
        gaps.append(gap)
    # A period without a total says why once: the filing was refused
    # (bank_history.total_refusal) or it is not there. A note that already
    # names the total, or one about the whole period (no line named), keeps
    # it; a note about another line does not explain this one (OCBK 2025Q3:
    # its net profit's note left the blank total income without a reason).
    shown = (total or {}).get('values', {})
    explained = {gap.get('period') for gap in gaps
                 if 'net_revenue' in (gap.get('fields') or [gap.get('field')]) or not (gap.get('fields') or gap.get('field'))}
    for p in data.get('periods') or []:
        if p in shown or p in explained:
            continue
        code = withheld.get(p, 'MISSING_FINANCIAL_FIELDS')
        # A note of the same reason (its net profit, _bank_form_years) names
        # the total too.
        same = next((g for g in gaps if g.get('period') == p and g.get('code') == code and 'fields' in g), None)
        if same is not None:
            same['fields'] = [*same['fields'], 'net_revenue']
        else:
            gaps.append({'period': p, 'code': code, 'fields': ['net_revenue']})
    data['data_gaps'] = gaps
    _note_lines(data, [{'period': p, 'code': 'LINE_CHECK_FAILED', 'fields': (failed or {})[p]}
                       for p in data.get('periods') or [] if p in (failed or {})])


async def _financial_series(ticker: str, freq: str='annual', form: str='NSBU', scope: str | None=None) -> dict[str, Any]:
    """The issuer's annual series — one row per indicator, one column per year.

    Reads the `financial_indicators` fact store, which is where openinfo's
    published indicators and the NSBU-derived ones both land, and which already
    holds nine to eleven years for most issuers. It was serving nobody: the
    Финансы tab showed a single period's ratios out of the reports cache.

    **Absolute sums are scaled here, coefficients are not.** The store keeps
    money in thousands of UZS (see NSBU_THOUSANDS_UZS); a raw read would print a
    10.5-trillion revenue as ten billion, beside a market cap in full UZS on the
    same page. That is the ~1000x class of defect this contract exists to stop,
    so the field list is pinned by a test.

    A period can carry the same field twice — openinfo publishes an indicator
    and the NSBU pass derives it. The newest write wins, which is the derived
    one when it exists: it is computed from the filing this platform parsed.
    """
    ticker = ticker.strip().upper()
    standard = str(form or 'NSBU').strip().upper()
    if standard not in {'NSBU', 'MSFO'}:
        raise ValueError('form must be NSBU or MSFO')
    if scope not in {None, 'consolidated', 'separate'} or (scope is not None and standard != 'MSFO'):
        raise ValueError('scope must be consolidated or separate and requires MSFO')
    scope_info = {}
    if standard == 'MSFO':
        from financial_ingestion.publication import scopes as published_scopes, series as snapshot_series, snapshots as published_snapshots
        available_scopes = await asyncio.to_thread(partial(published_scopes, ticker))
        default_snapshots = await asyncio.to_thread(partial(published_snapshots, ticker)) if scope is None else []
        scope_info = {'scope': scope or (default_snapshots[0]['scope'] if default_snapshots else None), 'available_scopes': available_scopes}
        if scope is not None:
            quarterly = str(freq or '').lower().startswith('q')
            values = await asyncio.to_thread(partial(snapshot_series, ticker, quarterly=quarterly, scope=scope)) or {}
            entries = {}
            gaps = []
            for period, fields in values.items():
                for field, value in fields.items():
                    name = {'net_income': 'net_profit', 'revenue': 'net_revenue'}.get(field, field)
                    entries.setdefault(name, {'unit': 'UZS', 'money': True, 'filed': True, 'values': {}})['values'][period] = value * 1000
                missing = [f for f in ('total_assets', 'total_equity', 'total_liabilities', 'net_income', 'revenue' if 'revenue' in fields else 'interest_income') if fields.get(f) is None]
                if missing:
                    gaps.append({'period': period, 'code': 'MISSING_FINANCIAL_FIELDS', 'fields': missing})
            from financial_ingestion.store import public_status
            ingestion = await asyncio.to_thread(partial(public_status, ticker))
            return {'ok': True, 'ticker': ticker, 'currency': 'UZS', 'standard': standard, 'freq': 'quarterly' if quarterly else 'annual', **scope_info, 'period_basis': 'cumulative_ytd' if quarterly else 'annual', 'periods': sorted(values, reverse=True), 'series': entries, 'data_gaps': gaps, 'ingestion': ingestion, 'availability': 'NO_PARSED_FINANCIALS' if not entries else 'PARTIAL' if gaps or ingestion.get('status') == 'PARTIAL' else 'AVAILABLE', 'reason': None if entries else 'No reviewed figures have been published for this accounting scope and frequency.'}
    if str(freq or '').lower().startswith('q'):
        if standard != 'NSBU':
            from financial_ingestion.publication import series as snapshot_series
            cumulative = await asyncio.to_thread(partial(snapshot_series, ticker, quarterly=True)) or {}
            entries = {}
            for period, fields in cumulative.items():
                for field, value in fields.items():
                    name = {'net_income': 'net_profit', 'revenue': 'net_revenue'}.get(field, field)
                    entries.setdefault(name, {'unit': 'UZS', 'money': True, 'filed': True, 'values': {}})['values'][period] = value * 1000
            gaps = []
            for period, fields in cumulative.items():
                missing = [key for key in ('total_assets', 'total_equity', 'net_income', 'revenue' if 'revenue' in fields else 'interest_income') if fields.get(key) is None]
                if missing:
                    gaps.append({'period': period, 'code': 'MISSING_FINANCIAL_FIELDS', 'fields': missing})
            from financial_ingestion.store import public_status
            ingestion = await asyncio.to_thread(public_status, ticker)
            return {'ok': True, 'ticker': ticker, 'currency': 'UZS', 'standard': standard, 'freq': 'quarterly', 'periods': sorted(cumulative, reverse=True), **scope_info, 'series': entries, 'availability': 'NO_QUARTERLY_IFRS' if not entries else 'PARTIAL' if gaps or ingestion.get('status') == 'PARTIAL' else 'AVAILABLE', 'period_basis': 'cumulative_ytd', 'data_gaps': gaps, 'ingestion': ingestion, 'reason': 'Flows cover January through the stated period end; they are not standalone three-month figures.' if entries else 'No reviewed interim IFRS figures have been published.'}
        try:
            cumulative = await asyncio.to_thread(partial(catalogue_snapshots.get_financials_series_quarterly, ticker, standard))
            annual = await asyncio.to_thread(partial(catalogue_snapshots.get_financials_series, ticker, standard))
            sibling = ticker[:-1] if ticker.endswith('P') else f'{ticker}P'
            if sibling and sibling != ticker:
                sib_cum = await asyncio.to_thread(partial(catalogue_snapshots.get_financials_series_quarterly, sibling, standard))
                for period, fields in (sib_cum or {}).items():
                    merged = dict(fields)
                    merged.update(cumulative.get(period) or {})
                    cumulative[period] = merged
                sib_annual = await asyncio.to_thread(partial(catalogue_snapshots.get_financials_series, sibling, standard))
                for period, fields in (sib_annual or {}).items():
                    merged = dict(fields)
                    merged.update(annual.get(period) or {})
                    annual[period] = merged
            data_gaps: list[dict[str, Any]] = []
            # The quarters and the year-ends Q4 takes go by the annual view's
            # rules (filed_balances): Q4 shows no balance the annual withholds.
            reviewed = {period for alias in {ticker, sibling} - {''}
                        for period in correction_periods_for(alias)}
            cumulative, unusable, quarter_notes = filed_balances(cumulative, reviewed)
            annual, unusable_years, year_end_notes = filed_balances(
                annual, {period[:4] for period in reviewed if period.endswith('Q4')})
            year_end_notes += _repeated_year_ends(annual)
            quarters_filed = {period[:4] for period in cumulative}
            data_gaps.extend({'period': period, 'code': 'EMPTY_SOURCE_FILING'} for period in sorted(
                unusable | {f'{year}Q4' for year in unusable_years if year in quarters_filed}, reverse=True))
            q_periods, raw = derive_quarterly_series(cumulative, annual, issues=data_gaps)
            # A year-end with no balance stays a column, as its year does in
            # the annual view (GRBK 2024Q4, known from the register alone):
            # the quarter's income from the bank form still has a place.
            refused = {g['period'] for g in data_gaps if g['code'] == 'INCONSISTENT_CUMULATIVE_INCOME'}
            q_periods = sorted(set(q_periods) | {
                f"{note['period']}Q4" for note in year_end_notes if note['code'] == 'NO_ASSET_TOTAL'
                and note['period'] in quarters_filed and f"{note['period']}Q4" not in refused}, reverse=True)
            data_gaps.extend(note for note in quarter_notes + [
                {**note, 'period': f"{note['period']}Q4"} for note in year_end_notes] if note['period'] in q_periods)
            import data_quality
            held_periods = await asyncio.to_thread(partial(data_quality.held_public_periods, ticker, standard))
            if held_periods:
                data_gaps.extend(({'period': p, 'code': 'UNDER_REVIEW'} for p in sorted(held_periods)))
                q_periods = [period for period in q_periods if period not in held_periods]
                raw = {name: {period: value for period, value in values.items() if period not in held_periods} for name, values in raw.items()}
                _hold_differences(raw, q_periods, held_periods, data_gaps)
            series: dict[str, dict[str, Any]] = {name: {'unit': 'UZS', 'money': True, 'values': {p: v * catalogue_fields.NSBU_THOUSANDS_UZS for p, v in values.items()}} for name, values in raw.items()}
            gp = raw.get('gross_profit') or {}
            oi = raw.get('operating_income') or {}
            reported_opex = raw.get('operating_expenses') or {}
            fallback_opex = {p: gp[p] - oi[p] for p in gp if p in oi}
            opex = {**fallback_opex, **reported_opex}
            if opex:
                series['operating_expenses'] = {'unit': 'UZS', 'money': True, 'derived': bool(fallback_opex), 'filed': bool(reported_opex), 'values': {p: v * catalogue_fields.NSBU_THOUSANDS_UZS for p, v in opex.items()}}
            rev = raw.get('net_revenue') or {}
            prof = raw.get('net_profit') or {}
            margin = {p: round(prof[p] / rev[p] * 100.0, 4) for p in rev if rev.get(p) and p in prof}
            if margin:
                series['net_margin'] = {'unit': '%', 'money': False, 'derived': True, 'values': margin}
            _close_balance_by_identity(series)
            # A cached quarter its stored form contradicts (catalogue.snapshots
            # ._add_stored_quarters): the figure is withheld and named.
            names = {**QUARTER_FLOW_FIELDS, **QUARTER_STOCK_FIELDS}
            disputed = {p: sorted(names.get(f, f) for f in fields['source_conflicts'])
                        for p, fields in cumulative.items() if fields.get('source_conflicts')}
            data_gaps.extend({'period': p, 'code': 'SOURCES_DISAGREE', 'fields': fields} for p, fields in disputed.items())
            for p in q_periods:
                explained = {f for gap in data_gaps if gap['period'] == p for f in gap.get('fields') or ()}
                missing = [field for field in ('net_revenue', 'net_profit', 'total_assets', 'total_equity', 'total_liabilities') if (series.get(field) or {}).get('values', {}).get(p) is None and field not in explained]
                if missing:
                    data_gaps.append({'period': p, 'code': 'MISSING_FINANCIAL_FIELDS', 'fields': missing})
            comparative_sources = {p: fields['comparative_sources'] for p, fields in cumulative.items() if fields.get('comparative_sources')}
            supplemental_sources = {p: fields['supplemental_sources'] for p, fields in cumulative.items() if fields.get('supplemental_sources')}
            return {'ok': True, 'ticker': ticker, 'currency': 'UZS', 'standard': standard, 'freq': 'quarterly', 'periods': q_periods, 'series': series, 'availability': 'NO_PARSED_FINANCIALS' if not series else 'PARTIAL' if data_gaps else 'AVAILABLE', 'data_gaps': data_gaps, 'comparative_sources': comparative_sources, 'supplemental_sources': supplemental_sources}
        except Exception as exc:
            logger.exception('company quarterly financials failed for %s', ticker)
            raise FinancialDataUnavailable(str(exc)) from exc
    try:
        index = await asyncio.to_thread(partial(catalogue_filings.get_company_index, ticker))
        org_id = (index or {}).get('org_id')
        sibling = ticker[:-1] if ticker.endswith('P') else f'{ticker}P'
        if not org_id and sibling and (sibling != ticker):
            alt = await asyncio.to_thread(partial(catalogue_filings.get_company_index, sibling))
            org_id = (alt or {}).get('org_id')
        if not org_id:
            return {'ok': True, 'ticker': ticker, 'org_id': None, 'currency': 'UZS', 'standard': standard, 'periods': [], 'series': {}}
        facts = await asyncio.to_thread(partial(catalogue_facts.get_facts, org_id, 'financial_indicators')) if standard == 'NSBU' else []
        series: dict[str, dict[str, Any]] = {}
        periods: set[str] = set()
        last_fy = catalogue_periods._latest_complete_fiscal_year()
        reports = await asyncio.to_thread(catalogue_filings.get_company_reports, ticker) or []
        annual_reports = [r for r in reports if r.get('report_form') == standard and r.get('period_type') == 'annual'
                          and not r.get('quarter') and r.get('year')]
        workbook_years = {str(r['year']) for r in annual_reports if r.get('excel_url') or r.get('excel_url_form1')}
        from financial_columns import reviewed_annual
        audits = await asyncio.to_thread(reviewed_annual.selected, org_id) if standard == 'NSBU' else []
        audited_years = {r['period_end'][:4] for r in audits}
        for f in facts:
            value = f.get('value_num')
            period = str(f.get('period') or '').strip()
            if f.get('source') == 'nsbu_derived_indicators':
                # Older computed facts can carry a bare year for a quarterly workbook.
                workbook_source = str(f.get('source_url') or '').startswith('nsbu-excel:')
                if period in audited_years or (workbook_source and period not in workbook_years):
                    continue
            if value is None or len(period) != 4 or (not period.isdigit()):
                continue
            if int(period) > last_fy:
                continue
            field = f['field']
            money = field in catalogue_fields.FACT_MONEY_FIELDS
            share = field in catalogue_fields.FACT_SHARE_FIELDS
            unit = 'UZS' if money else '%' if share or field in catalogue_fields.FACT_PERCENT_FIELDS else None
            entry = series.setdefault(field, {'unit': unit, 'money': money, 'values': {}})
            scaled = value * catalogue_fields.NSBU_THOUSANDS_UZS if money else round(value * 100.0, 6) if share else value
            entry['values'][period] = scaled
            periods.add(period)
        purged_empty: set[str] = set()
        for period in list(periods):
            assets = (series.get('total_assets') or {}).get('values', {}).get(period)
            equity = (series.get('total_equity') or {}).get('values', {}).get(period)
            revenue = (series.get('net_revenue') or {}).get('values', {}).get(period)
            money = [e['values'][period] for f, e in series.items() if e['money'] and period in e['values']]
            empty = (assets == 0 and not equity and not revenue) or (money and not any(money))
            if empty:
                purged_empty.add(period)
                periods.discard(period)
                for entry in series.values():
                    entry['values'].pop(period, None)
            elif assets is not None and assets <= 0:
                # «Итого активов 0» beside a real income statement: the balance
                # was not filled in, and a nought is not a figure
                # (catalogue.fields.usable_filing, ORGS 2025).
                for name in ('total_assets', 'total_equity', 'total_liabilities', 'cash'):
                    (series.get(name) or {}).get('values', {}).pop(period, None)
        series = {f: e for f, e in series.items() if e['values']}
        FILED = FILED_FIELDS
        filed = await asyncio.to_thread(partial(catalogue_snapshots.get_financials_series, ticker, standard))
        if sibling and sibling != ticker:
            filed_sib = await asyncio.to_thread(partial(catalogue_snapshots.get_financials_series, sibling, standard))
            filed = filed or {}
            for period, fields in (filed_sib or {}).items():
                merged = dict(fields)
                merged.update(filed.get(period) or {})
                filed[period] = merged
        # A filed year stands on its own figures. The indicator feed calling a
        # year empty must not hide a usable filing (the feed was wrong for UZTL
        # before), and a filing with no usable statement — every line nought,
        # a nought balance, line numbers typed in as amounts — is a gap however
        # many cells it fills (catalogue.fields.filing_problem, the rule the
        # loaders refuse such filings by).
        correction_tickers = {ticker}
        if sibling and sibling != ticker:
            correction_tickers.add(sibling)
        reviewed_annuals = {period[:4] for correction_ticker in correction_tickers for period in (correction_periods_for(correction_ticker) if standard == 'NSBU' else {}) if period.endswith('Q4')}
        usable_filed: set[str] = set()
        feed_periods = set(periods)
        annual_rows = {period: fields for period, fields in (filed or {}).items()
                       if len(period) == 4 and period.isdigit() and int(period) <= last_fy}
        annual_rows, unusable_filed, year_end_notes = filed_balances(annual_rows, reviewed_annuals)
        for period in unusable_filed:
            if period not in feed_periods:
                purged_empty.add(period)
        for note in year_end_notes:
            # A withheld line goes whatever source filled it — the feed's
            # figures for that year stand on the same broken form.
            for name in _withheld_by(note):
                (series.get(name) or {}).get('values', {}).pop(note['period'], None)
            if note['code'] == 'NO_ASSET_TOTAL':
                periods.add(note['period'])
        for period, fields in annual_rows.items():
            usable_filed.add(period)
            for src, name in FILED.items():
                if fields.get(src) is None:
                    continue
                money = name in catalogue_fields.FACT_MONEY_FIELDS or src in catalogue_fields.FIN_MONEY_FIELDS
                unit = 'UZS' if money else '%' if name in catalogue_fields.FACT_PERCENT_FIELDS else None
                entry = series.setdefault(name, {'unit': unit, 'money': money, 'values': {}})
                entry['unit'], entry['money'] = (unit, money)
                entry['values'][period] = fields[src] * catalogue_fields.NSBU_THOUSANDS_UZS if money else fields[src]
                entry['filed'] = True
                periods.add(period)
        # A year with no usable filing of its own, stated in the next year's
        # annual as its prior-year column (financial_ingestion.comparative).
        # The indicator feed's figures for such a year are a mislabelled copy
        # of a neighbour (UTYK «2023» = FY2022), so they give way entirely.
        period_sources: dict[str, dict[str, Any]] = {}
        if standard == 'NSBU':
            from financial_ingestion import comparative
            stated: dict[str, dict[str, Any]] = {}
            for alias in sorted(correction_tickers, key=lambda t: t != ticker):
                for period, values in (await asyncio.to_thread(partial(comparative.comparative_years, alias)) or {}).items():
                    stated.setdefault(period, values)
            for period, values in stated.items():
                if period in usable_filed or period in reviewed_annuals or int(period) > last_fy:
                    continue
                for entry in series.values():
                    entry['values'].pop(period, None)
                for src, name in FILED.items():
                    if values.get(src) is None:
                        continue
                    entry = series.setdefault(name, {'unit': 'UZS', 'money': True, 'values': {}})
                    entry['values'][period] = values[src] * catalogue_fields.NSBU_THOUSANDS_UZS
                periods.add(period)
                usable_filed.add(period)
                source = values['source']
                period_sources[period] = {'kind': 'comparative', 'source_year': source['year'], 'source_url': comparative.source_url(source)}
        unusable = purged_empty - reviewed_annuals - usable_filed
        for period in unusable:
            periods.discard(period)
            for entry in series.values():
                entry['values'].pop(period, None)
        series = {f: e for f, e in series.items() if e['values']}
        # A catalogue row with no workbook and no PDF is not a filing: BECM's
        # «2022» and «2025» rows carry neither, and counting them let the copies
        # of 2021 and 2024 stand as years of their own.
        annual_years = audited_years | {str(r['year']) for r in annual_reports
                                       if r.get('excel_url') or r.get('excel_url_form1') or r.get('pdf_url')}
        data_gaps = [{'period': p, 'code': 'EMPTY_SOURCE_FILING'} for p in sorted(unusable, reverse=True) if int(p) <= last_fy]
        for ghost in duplicate_filed_years(series, periods, annual_years):
            data_gaps.append({'period': ghost, 'code': 'UNSUPPORTED_DUPLICATE_PERIOD'})
            logger.info('financials %s: dropping %s — identical to its neighbour on every filed line and with no annual filing of its own', ticker, ghost)
            periods.discard(ghost)
            for entry in series.values():
                entry['values'].pop(ghost, None)
        series = {f: e for f, e in series.items() if e['values']}
        gp = (series.get('gross_profit') or {}).get('values', {})
        oi = (series.get('operating_income') or {}).get('values', {})
        reported_opex = (series.get('operating_expenses') or {}).get('values', {})
        fallback_opex = {p: gp[p] - oi[p] for p in gp if p in oi}
        opex = {**fallback_opex, **reported_opex}
        if opex:
            series['operating_expenses'] = {'unit': 'UZS', 'money': True, 'derived': bool(set(fallback_opex) - set(reported_opex)), 'filed': bool(reported_opex), 'values': opex}
        rev = (series.get('net_revenue') or {}).get('values', {})
        prof = (series.get('net_profit') or {}).get('values', {})
        derived = {p: round(prof[p] / rev[p] * 100.0, 4) for p in rev if rev.get(p) and p in prof}
        if derived:
            series['net_margin'] = {'unit': '%', 'money': False, 'derived': True, 'values': derived}
        _close_balance_by_identity(series)
        if audits:
            from catalogue.organization import organization_kind
            kind = organization_kind(ticker, name=(index or {}).get('company_name'), sector=(index or {}).get('sector'))
            reviewed_annual.add_history_ratios(audits, ticker, kind, series)
        for p, source in sorted(period_sources.items(), reverse=True):
            data_gaps.append({'period': p, 'code': 'FROM_COMPARATIVE', 'severity': 'info', **source})
        no_total = [n for n in year_end_notes if n['code'] == 'NO_ASSET_TOTAL']
        sourced = [n for n in year_end_notes if n['code'] != 'NO_ASSET_TOTAL']
        data_gaps.extend(note for note in sorted(no_total, key=lambda n: n['period'], reverse=True)
                         + sorted(sourced, key=lambda n: n['period'], reverse=True)
                         if note['period'] in periods and note['period'] not in period_sources)
        for p in sorted(annual_years - periods, reverse=True):
            if int(p) <= last_fy and (not any((gap['period'] == p for gap in data_gaps))):
                data_gaps.append({'period': p, 'code': 'REPORT_NOT_PARSED'})
        for p in sorted(periods, reverse=True):
            bank_reports = ((index or {}).get('availability') or {}).get('NSBU') or {}
            bank_ifrs = standard == 'MSFO' and ('interest_income' in series or any(('org_type=bank' in str(report.get(link) or '') for reports in bank_reports.values() for report in reports for link in ('excel_url', 'excel_url_form1'))))
            top_line = 'interest_income' if bank_ifrs else 'net_revenue'
            # A line another note already explains is not «not collected yet».
            explained = {f for gap in data_gaps if gap['period'] == p for f in gap.get('fields') or ()}
            missing = [field for field in (top_line, 'net_profit', 'total_assets', 'total_equity', 'total_liabilities') if (series.get(field) or {}).get('values', {}).get(p) is None and field not in explained]
            if missing:
                data_gaps.append({'period': p, 'code': 'MISSING_FINANCIAL_FIELDS', 'fields': missing})
        ingestion = None
        if standard == 'MSFO':
            from financial_ingestion.store import public_status
            ingestion = await asyncio.to_thread(partial(public_status, ticker))
        return {'ok': True, 'ticker': ticker, 'org_id': org_id, 'currency': 'UZS', 'standard': standard, **scope_info, 'periods': sorted(periods, reverse=True), 'series': series, 'availability': 'NO_PARSED_FINANCIALS' if not series else 'PARTIAL' if data_gaps or (ingestion or {}).get('status') == 'PARTIAL' else 'AVAILABLE', 'reports_available': bool(annual_years), 'data_gaps': data_gaps, 'period_sources': period_sources, **({'ingestion': ingestion} if ingestion is not None else {})}
    except Exception as exc:
        logger.exception('company financials failed for %s', ticker)
        raise FinancialDataUnavailable(str(exc)) from exc
