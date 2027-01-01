"""«Оценка рынком» and «На акцию» of the past years, each at its own year's end.

Today's price says nothing of an earlier year, so a year is valued at the last
traded close of each share class before its 31 December and at the shares there
were then, both restated in today's shares: a split since moves neither a
multiple nor the figures per share against the years beside it.

The share count of a past day is not kept. It is today's where the charter
capital of that year's report is today's less the free issues since
(corporate_actions), else the count the report itself discloses for every class
(financial_columns.share_disclosures), else unknown: the year then says so.

What the store holds is gathered for every issuer at once with the market table
(`of_all`, in the background) and set against the issuer's own report when its
comparison is made (`priced`). It tells whether today's multiple is usual for the
company itself (the matrix, `issuer_compare._points`); nothing here enters a median,
a place among others or a score: other companies are compared by today's price alone.
"""
from __future__ import annotations

from datetime import date
from typing import Any

import corporate_actions
import dividends
import public_contract
from server.catalog import coefficients, issuer_model as m
from server.terminal import analytics
from unified import status

# The words of a year with no figure, beside those of the coefficients:
# `price_then`  no deal in the days before the year's end    `cap_then`  a class of shares has no price of then
# `shares_then` the share count of then is not confirmed     `report`    the year's report does not add up
KEYS = ('pe', 'pb', 'dy', *coefficients.TODAY)
EXCHANGE = 'https://uzse.uz/'


def ended(today: date | None = None) -> list[int]:
    """The years of the page that are over."""
    return list(range(m.FIRST_YEAR, (today or date.today()).year))


# ------------------------------------------------------------------ the store
def of_all(rows: list[dict], payments: dict[str, list], today: date | None = None) -> dict[str, dict[int, dict]]:
    """{ticker: {year: what `priced` needs of it}} of the market table's rows; `payments` are
    the dividends already read for them. Two questions to the store, however many issuers."""
    import catalogue.market_store as market_store
    from financial_columns import share_disclosures
    years = ended(today)
    isins = {c['isin'] for r in rows for c in r.get('share_classes') or () if c.get('isin')} | {r['isin'] for r in rows if r.get('isin')}
    if not isins or not years:
        return {}
    closes = market_store.year_closes(sorted(isins), years[-1])
    disclosed = share_disclosures.at_year_ends()
    decided = [day for paid in payments.values() for p in paid if (day := dividends.valid_decision_date(p))]
    reviewed = dividends.reviewed_decisions()
    out = {}
    for row in rows:
        org, names = str(row.get('org_id') or ''), {row['ticker'], *(row.get('tickers') or ())}
        counts = {year: found for year in years if (found := next((d for t in sorted(names) if (d := disclosed.get((org, t, year)))), None))}
        out[row['ticker']] = of_issuer(row, payments.get(row['ticker']) or (), closes, years, counts,
                                       reviewed.get(row.get('isin'), ()) if row.get('share_type') != 'preferred' else (), min(decided, default='9999'))
    return out


def of_issuer(row: dict, payments, closes: dict, years, disclosed: dict, resolutions=(), decided_from: str = '') -> dict[int, dict]:
    """`closes` is `market_store.year_closes`; `decided_from` is the first dividend decision the store
    has of any issuer: before it a year without one is not known to have had none."""
    return {year: _year(row, payments, closes, year, disclosed.get(year), resolutions, decided_from) for year in years}


def _later(ticker, day: str) -> list:
    return [a for a in corporate_actions.actions_for(ticker) if a.ex_date > day]


def _times(actions) -> float:
    out = 1.0
    for action in actions:
        out *= action.ratio
    return out


def _class_at(cls: dict, closes: dict, year: int) -> dict:
    """The class at the year's end by the rules of today's value (public_contract.market_class_input), in today's shares."""
    held = max((y for isin, y in closes if isin == cls['isin'] and y <= year), default=None)
    deal = closes[(cls['isin'], held)] if held else None
    price = None
    if deal:
        [[restated], _] = corporate_actions.adjust_history([deal], cls['ticker'], cls['isin'], price_fields=('close',))
        price = restated['close']
    checked = public_contract.market_class_input(
        {'ticker': cls['ticker'], 'isin': cls['isin'], 'is_preferred': cls['preferred'], 'last_price': price, 'last_trade_date': deal and deal['date'],
         # No price of then is no deal of then only for a class that has never had one.
         'inactive': None if cls.get('traded', True) else True},
        shares_outstanding=1, reference_date=date(year, 12, 31))
    fresh = checked['calculation_status'] == public_contract.CALCULATED
    return {'price': price if fresh else None, 'deal': deal, 'counts': checked['included_in_issuer_cap']}


def _year(row: dict, payments, closes: dict, year: int, disclosed: dict | None, resolutions, decided_from: str) -> dict[str, Any]:
    end, classes = f'{year}-12-31', row.get('share_classes') or []
    at = {c['ticker']: _class_at(c, closes, year) for c in classes}
    decisions = [p for p in payments if (dividends.valid_decision_date(p) or '')[:4] == str(year)]
    known = decided_from <= f'{year}-01-01'
    page = {'ticker': row.get('ticker'), 'isin': row.get('isin'), 'preferred': row.get('share_type') == 'preferred'}
    own = at.get(page['ticker']) or _class_at(page, closes, year)

    def basis(counted: list[dict]) -> dict[str, Any]:
        """The market's row of the year on these counts, in the shape `coefficients._priced` reads."""
        cap, why = 0.0, None
        for cls in counted:
            then = at[cls['ticker']]
            if not then['counts']:
                continue
            if then['price'] is None:
                why = 'price_then' if not cls['preferred'] else why or 'cap_then'
            else:
                cap += then['price'] * cls['shares']
        if not cap:
            why = why or 'price_then'
        return {'market_cap': None if why else cap, 'cap_why': why, 'issuer_shares': sum(c['shares'] for c in counted), 'dividends_12m': paid(counted)}

    def paid(counted):
        if not decisions and not known:
            return {'total': None, 'decisions': 0, 'reason': 'no_dividend_data'}
        return dividends.over_twelve_months(decisions, counted, date(year, 12, 31))

    unshown = {s.ticker for s in corporate_actions.unrestated_splits() if s.date > end}
    whole = classes and not unshown & at.keys()  # a split no price confirms: what a share was then is not known
    filed = _disclosed(classes, disclosed, end) if whole and disclosed else None
    dy, dy_why = _yield(page, own['price'], decisions, [r for r in resolutions if str(r['decision_date'])[:4] == str(year)], year)
    return {'price': [{'ticker': t, 'date': c['deal']['date'], 'close': c['deal']['close']} for t, c in at.items() if c['counts'] and c['price'] is not None],
            'capital': _capital(classes, end) if whole else [], 'today': basis(classes) if whole else None, 'filed': basis(filed) if filed else None,
            'paid': paid(None), 'dy': dy, 'dy_why': 'no_dividend_data' if dy_why == 'no_dividend' and not known else dy_why}


def _capital(classes: list[dict], end: str) -> list[float]:
    """The charter capital today's shares make at the day `end`, sum: a free issue since had not been
    paid in yet, a new par value changed none. The exchange's list names no kind, so its splits are
    tried as either; the report of that day tells which it was."""
    if not all(c.get('par') for c in classes):
        return []
    out = set()
    for free in (False, True):
        out.add(sum(c['par'] * c['shares'] / _times(a for a in _later(c['ticker'], end) if (free if a.source.startswith(EXCHANGE) else a.kind == 'bonus')) for c in classes))
    return sorted(out)


def _disclosed(classes: list[dict], data: dict, end: str) -> list[dict] | None:
    """The classes at the counts the report of the day discloses, in today's shares; None unless it gives every class."""
    ordinary, preferred = [[c for c in classes if c['preferred'] is x] for x in (False, True)]
    count, held = data.get('ordinary_shares'), (data.get('preferred_liquidation') or {}).get('outstanding_shares')
    if len(ordinary) != 1 or not count or len(preferred) > 1:
        return None
    pairs = [(ordinary[0], count)]
    if held is not None and preferred:
        pairs.append((preferred[0], held))
    elif held is not None or not (data.get('ordinary_only') or data.get('ordinary_only_at_end')):
        return None
    return [{**c, 'shares': float(n) * _times(_later(c['ticker'], end))} for c, n in pairs]


def _yield(page: dict, price, decisions, resolutions, year: int) -> tuple[float | None, str | None]:
    """The last dividend decided in the year to the price at its end, one share of the page's own class; both in today's shares."""
    if price is None:
        return None, 'price_then'
    field = f"{'preferred' if page['preferred'] else 'ordinary'}_amount"
    restated = [{**p, field: amount / _times(_later(page['ticker'], dividends.valid_decision_date(p)))} for p in decisions if (amount := analytics.number(p.get(field))) is not None]
    found = analytics.dividend(restated, price, today=date(year, 12, 31), share_type=field.removesuffix('_amount'), resolutions=resolutions)['dy']
    return found, None if found is not None else 'no_dividend'


# ----------------------------------------------------------------- the report
def _counted(co: m.Issuer, i: int, mk: dict, year: dict) -> dict | None:
    """The basis whose share count the report of period i confirms."""
    rows = co.twelve['coef']['rows']
    charter = lambda j: (rows.get(co.grid['keys'][j]) or {}).get('base', {}).get('charter')
    near = lambda a, b: abs(a - b) <= b * coefficients.SHARES_OFF
    latest = next((v for j in reversed(range(co.grid['n'])) if (v := charter(j))), None)
    then, par = charter(i), mk.get('issuer_par')
    if year['today'] and par and latest and then and near(par / 1e6, latest) and any(near(x / 1e6, then) for x in year['capital']):
        return year['today']
    return year['filed']


def priced(co: m.Issuer, i: int, mk: dict | None, spoiled: bool = False) -> dict[str, Any] | None:
    """{'v', 'say', 'marks', 'price'} of the past year i, as `coefficients.laid` words them; `price` is
    the deals it is valued at. `spoiled` says that the year's report does not add up."""
    key = co.grid['keys'][i]
    year = ((mk or {}).get('market_years') or {}).get(int(key)) if key.isdigit() else None
    found = ((co.twelve or {}).get('coef') or {}).get('rows', {}).get(key)
    if not year or not found:
        return None
    v, say, marks = {}, {}, {}
    if spoiled:
        say = dict.fromkeys(KEYS, 'report')
    else:
        base, basis = found['base'], _counted(co, i, mk, year)
        cap = (basis or {}).get('market_cap')
        why = basis['cap_why'] if basis else 'shares_then'
        v, say, marks = coefficients._priced(found, basis or {'dividends_12m': year['paid']}, True)
        say = {k: why if word == 'no_cap' else 'shares_then' if word == 'shares' else word for k, word in say.items()}
        rev = co.g('F2010', i)
        for k, amount, none, below in (('pe', base['np'], found.get('no_profit'), {'loss': True}), ('pb', base['eq'], 'balance', {'negative_equity': True}),
                                       ('ps', rev, f"{'held' if co.refusal('F2010', i) else 'line'}:F2010", None)):
            say.pop(k, None)
            if amount is None or amount <= 0 and below is None:
                say[k] = none
                continue
            if amount > 0 and cap is None:
                say[k] = why
                continue
            judged = status.judge(k, None if amount <= 0 else cap / 1e6 / amount, **(below if amount <= 0 else {}))
            if status.counted(judged):
                v[k] = judged['value']
            else:
                marks[k] = judged
    if year['dy'] is None:
        say['dy'] = year['dy_why']
    else:
        v['dy'] = year['dy']
        say.pop('dy', None)
    own = coefficients.family_of(co)
    keys = {'pe', 'pb', 'dy', *(k for k, *_ in coefficients.KEYS[own])} - set(coefficients.HIDDEN[own])
    kept = lambda part: {k: x for k, x in part.items() if k in keys}
    return {'v': {k: coefficients._short(x) for k, x in kept(v).items()}, 'say': kept(say), 'marks': kept(marks), 'price': year['price']}
