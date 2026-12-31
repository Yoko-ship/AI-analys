"""The Catalogue's coefficients beside the lines of the comparison.

Struck once, with the issuer's record (`server.catalog.coefficients`); here
they only take the comparison's units and names. They exist for the statutory
report of the company alone, for its full years and its latest report: any
other period has the word `period`, never a neighbour's figure.
"""
from __future__ import annotations

from collections.abc import Callable
from datetime import date, timedelta
from typing import Any

from server.catalog import coefficients as catalogue
from server.catalog import issuer_compare

from .evidence import cell

# The Catalogue's code: the row here and in the exported file, and what it is struck on.
NAMES = {
    'npg': ('profit_growth', 'net profit / net profit of the same months a year earlier - 1'),
    'eqg': ('equity_growth', 'equity / equity on 1 January - 1'),
    'cgi': ('income_cagr', 'yearly growth of income over up to 5 full years'),
    'cgp': ('profit_cagr', 'yearly growth of net profit over up to 5 full years'),
    'cga': ('assets_cagr', 'yearly growth of assets over up to 5 full years'),
    'cge': ('equity_cagr', 'yearly growth of equity over up to 5 full years'),
    'cgl': ('loans_cagr', 'yearly growth of net loans over up to 5 full years'),
    'ret': ('retained_share', 'retained earnings / equity'),
    'roic': ('roic', 'operating profit after tax (12M) / average equity and borrowings'),
    'pfx': ('profit_before_fx', 'profit before tax - currency gains + currency losses (12M)'),
    'clq': ('current_ratio', '(cash + short-term investments + receivables + inventories) / current liabilities'),
    'qlq': ('quick_ratio', '(cash + short-term investments + receivables) / current liabilities'),
    'alq': ('cash_ratio', '(cash + short-term investments) / current liabilities'),
    'debt': ('borrowings', 'F1:570 + 580 + 730 + 740 + 750'),
    'dte': ('borrowings_to_equity', 'borrowings / equity'),
    'ndebt': ('net_debt', 'borrowings - cash - short-term investments'),
    'nde': ('net_debt_to_ebitda', 'net debt / EBITDA (12M)'),
    'eve': ('ev_ebitda', '(issuer market cap + net debt) / EBITDA (12M)'),
    'payout': ('payout', 'dividends of all classes decided over 12 months / net profit (12M)'),
    'msa': ('assets_share', 'assets / assets of all banks (CBU)'),
    'msl': ('loans_share', 'loans / loans of all banks (CBU)'),
    'msd': ('deposits_share', 'deposits / deposits of all banks (CBU)'),
    'comb': ('combined_ratio', '(cost of insurance services + period expenses) / net revenue'),
    'cinc': ('insurance_cost_ratio', 'cost of insurance services / net revenue'),
    'exr': ('insurance_expense_ratio', 'period expenses / net revenue'),
    'iyld': ('investment_yield', 'financial income (12M) / average investments and cash'),
    'rese': ('reserves_to_equity', 'insurance reserves / equity'),
    'invr': ('investments_to_reserves', 'investments and cash / insurance reserves'),
    'ince': ('revenue_to_equity', 'net revenue (12M) / equity'),
    'port': ('lease_portfolio', 'F1:110 + 210'),
    'pgr': ('portfolio_growth', 'lease portfolio / portfolio on 1 January - 1'),
    'pyld': ('portfolio_yield', 'revenue (12M) / average lease portfolio'),
    'cod': ('cost_of_debt', 'interest (12M) / average borrowings'),
    'nlm': ('net_lease_margin', '(revenue - interest) (12M) / average lease portfolio'),
    'lci': ('lease_cost_income', 'period expenses / (revenue - interest + other income)'),
    'lic': ('interest_cover', '(profit before tax + interest) / interest'),
    'pdb': ('portfolio_to_borrowings', 'lease portfolio / borrowings'),
}
# The page has rows of its own for them: EPS there is of the chosen months.
OWN_ROWS = {'ps', 'eps', 'npl', 'bvps'}
METRICS = tuple(name for name, _ in NAMES.values())
UNITS = {'sum': 'UZS', '%': '%', '×': 'x'}
BASE = 1e6  # the Catalogue counts in millions of sum
SHARES = frozenset({'msa', 'msl', 'msd'})
# Of twelve months: the others stand on a date, on whole years or on the period itself.
_TWELVE = frozenset(NAMES) - catalogue.AT_DATE - catalogue.OVER_YEARS - SHARES - {'npg'}

_WORDS = {
    'period': 'counted for the latest report and full years only', 'today': 'stands on today\'s price or share count: beside the latest report only',
    'balance': 'the balance is missing or does not add up', 'before': 'no such figures a year earlier', 'twelve': 'twelve months cannot be assembled',
    'years': 'fewer than three full years of reports', 'zero_base': 'the starting figure is zero', 'to_profit': 'a loss a year ago, a profit now',
    'now_loss': 'a loss in this period', 'loss': 'a loss over 12 months', 'start_loss': 'a loss in the first year', 'negative_equity': 'equity is zero or below',
    'no_capital': 'invested capital is zero or below', 'ebitda': 'EBITDA cannot be counted', 'ebitda_neg': 'EBITDA is negative',
    'net_cash': 'more cash than borrowings', 'no_debt': 'no borrowings in the report', 'over_50': 'EBITDA is very small against the debt',
    'zero_due': 'no current liabilities in the report', 'accumulated_loss': 'accumulated loss', 'small_portfolio': 'average portfolio under 1 bn sum',
    'no_interest': 'no interest in the report', 'no_net_income': 'net income is zero or below', 'no_income': 'no net revenue, or it is negative',
    'no_investments': 'no investments in the report', 'no_reserves': 'no insurance reserves in the report', 'no_cap': 'a price or a share count is missing',
    'cash_above_price': 'cash less debt exceeds the price of all shares', 'shares': 'no verified share count', 'shares_differ': 'the share count contradicts the charter capital',
    'no_dividend': 'no dividend decisions over the last 12 months', 'no_dividend_data': 'no dividend data', 'class_dividend': 'no amount for one of the share classes',
    'cbu': 'not in the CBU table of that date', 'cbu_differs': 'assets differ from the CBU table', 'no_data': 'no data',
    'as_filed': 'the report does not add up, counted on the amount it files', 'no_price': 'no recent price', 'old_report': 'old report', 'old_year': 'for an earlier year',
}


def words(reason: str) -> str:
    """A reason in English, for the exported file."""
    kind, _, line = reason.partition(':')
    if line:
        return f'line {line} contradicts the rest of the report' if kind == 'held' else f'the report has no line {line}'
    return _WORDS.get(kind, kind)


def _key(end: date) -> str:
    return str(end.year) if (end.month, end.day) == (12, 31) else f'asof:{end.isoformat()}'


def beside(records: dict[str, dict], classes: dict[str, list[str]], end: date, market: Callable[[], dict]) -> dict[str, dict]:
    """{ticker: {'market': its issuer's row of today, 'cbu': its part of the
    banks', 'day', 'url'}}. Read once for the companies compared; `market`
    only for those whose latest report ends on `end`."""
    held = {t: r for t, r in records.items() if (r or {}).get('coef')}
    out: dict[str, dict] = {t: {} for t in held}
    latest = [t for t, r in held.items() if r.get('end') == end.isoformat()]
    if latest:
        import dividends
        rows = market()
        for t in latest:
            issuer = held[t].get('issuer') or t
            if row := rows.get(issuer) or rows.get(t):
                out[t]['market'] = {**row, 'dividends_12m': dividends.over_twelve_months(dividends.read_snapshot(issuer), row.get('share_classes'))}
    banks = {t: sorted({t, *classes.get(t, ())}) for t, r in held.items() if r['coef']['family'] == 'bank'}
    if banks:
        from server.terminal import cbu
        day = (end + timedelta(days=1)).isoformat()
        stored = cbu.tables(['main'], [day])
        for t, names in banks.items():
            found = issuer_compare.cbu_at({'n': 1, 'keys': [_key(end)]}, stored, {t: names}).get(0) or {}
            out[t].update(cbu=(found.get('rows') or {}).get(t), day=day, url=(found.get('src') or {}).get('main'))
    return out


def add(cells: dict[str, dict], record: dict | None, end: date, source: dict | None, beside: dict | None = None, sector: str | None = None) -> tuple[dict[str, dict], dict | None]:
    """The cells with the issuer's coefficients, and which it has: {'family',
    'keys': rows}, None where it has none. The industry has a say in the type,
    as in the Catalogue: a financial company may file an enterprise's forms."""
    record, beside = record or {}, beside or {}
    if not record.get('coef'):
        return _old_formula(cells), None
    kind, key, latest = catalogue.family(record['coef']['family'], sector), _key(end), record.get('end') == end.isoformat()
    codes = [k for k, *_ in catalogue.KEYS[kind] if k not in OWN_ROWS]
    assets = (cells.get('assets') or {}).get('value')
    known = key in record['coef']['rows']
    ask = lambda period, market: catalogue.of_record(kind, record, period, market, beside.get('cbu'), None if assets is None else assets / BASE, True)
    shown = ask(key, beside.get('market') if latest else None)
    base, today = record.get('base') or {}, shown
    if latest and kind != 'bank' and base.get('kind') == 'last_year':  # the issuer's page sets today's price beside its last full year too
        today = ask(str(base['year']), beside.get('market'))
    out = dict(cells)
    for code in codes:
        name, formula = NAMES[code]
        if code == 'clq' and not known:
            continue
        at = today if code in catalogue.TODAY else shown
        told = _told(code, at, known or code in SHARES, latest)
        origin = {'source': {'url': beside.get('url')}, 'as_of': beside.get('day')} if code in SHARES else {'source': source}
        out[name] = cell(told.pop('value'), UNITS[catalogue.ALL[code][0]], period=_period(end), derived=True, formula=formula, coef=code, **origin, **told)
        if out[name]['value'] is not None and code in _TWELVE and key.startswith('asof:'):
            out[name]['twelve'] = base
    return (out if known and 'clq' in codes else _old_formula(out)), {'family': kind, 'keys': [NAMES[k][0] for k in codes]}


def _period(end: date) -> str:
    return str(end.year) if end.month == 12 else f'{end.year}Q{end.month // 3}'


def _told(code: str, at: dict, known: bool, latest: bool) -> dict[str, Any]:
    """The figure of a coefficient with the word or the mark beside it."""
    mark, value = at['marks'].get(code) or {}, at['v'].get(code)
    value = mark.get('value') if value is None else value
    word = at['say'].get(code)
    if value is None and not word and not mark:
        word = 'period' if not known else 'today' if code in catalogue.TODAY and not latest else 'no_cap' if code in catalogue.TODAY else 'no_data'
    out: dict[str, Any] = {'value': None if value is None else value * (BASE if catalogue.ALL[code][0] == 'sum' else 1)}
    if word:
        out['say'] = word
    if code in at['n']:
        out['years'] = at['n'][code]
    if mark and mark['status'] != word:
        out['mark'], out['marks'] = mark['status'], mark.get('marks') or [mark['status']]
        if mark.get('why'):
            out['why'] = mark['why']
    return out


def _old_formula(cells: dict[str, dict]) -> dict[str, dict]:
    """Current liquidity of a period the Catalogue does not have: over all
    current assets, some of which pay no debt. The cell says so."""
    held = cells.get('current_ratio') or {}
    return {**cells, 'current_ratio': {**held, 'basis': 'current_assets'}} if held.get('value') is not None else cells
