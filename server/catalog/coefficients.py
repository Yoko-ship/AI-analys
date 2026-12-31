"""The added coefficients of the issuer page: which each type of company has, and their formulas.

A leasing company or an insurer is drawn on the enterprise page, but a gross
margin or a current ratio says nothing of it, and what does (the cost of its
debt, its combined ratio) stands on lines that page does not draw. So each
type has a set of its own, struck on the lines of its own form.

Struck once with the issuer's record (`server.metrics.base.record_of`), in the
background; what stands on a price, a share count or a CBU table is added when
the comparison is made. Amounts are millions of sum, percentages per cent.

A figure that cannot be struck has a word instead, never a zero:
`line:F1:370`   the report does not have the line    `held:F1:370`  a check took it off
`balance`       the balance does not add up          `before`       no such balance or months a year earlier
`twelve`        twelve months cannot be assembled    and the words of the formula itself (`to_profit`, `no_debt`…).

A figure that is known but doubted stands under a mark (`unified.status`): the
amount of a refused line as filed, or a share count the charter capital denies.
"""
from __future__ import annotations

from datetime import date
from typing import Any, Callable

from server.catalog import issuer_forms, issuer_model as m
from financial_columns import as_filed
from server.catalog.table_rows import _number, _slot, _usable, lines_of
from unified import periods, status

THOUSAND = m.THOUSAND_TO_BASE
FAMILIES = {'bank': 'bank', 'insurance': 'insurance', 'leasing': 'leasing',
            **dict.fromkeys(('industry', 'non_financial', 'enterprise', 'general', 'generic_nsbu'), 'enterprise')}


def family(template, sector=None) -> str:
    """The type of a company, which decides its coefficients and whom it is compared with; any other
    financial company has the common ones. One that files an enterprise's forms is known by its industry:
    a commodity exchange's balance holds the money of those who trade there, not its own."""
    own = FAMILIES.get(template or 'industry', 'finance')
    return 'finance' if own == 'enterprise' and sector == 'finance' else own


def family_of(co: m.Issuer) -> str:
    return family(co.template or co.kind, co.sector)


# (key, unit, direction): 1 = higher is better, −1 = lower is, 0 = neither: no colour and no place.
# The unit 'sum' is an amount, 'share' an amount per share.
_COMMON = (('npg', '%', 1), ('cgi', '%', 1), ('cgp', '%', 1), ('cga', '%', 1), ('cge', '%', 1), ('eqg', '%', 1), ('ret', '%', 1))
_SHARE = (('eps', 'share', 0), ('bvps', 'share', 0), ('payout', '%', 0))
KEYS = {
    'enterprise': (*_COMMON, ('roic', '%', 1), ('pfx', 'sum', 0), ('clq', '×', 1), ('qlq', '×', 1), ('alq', '×', 1),
                   ('debt', 'sum', 0), ('dte', '×', -1), ('ndebt', 'sum', 0), ('nde', '×', -1), ('ps', '×', -1), ('eve', '×', -1), *_SHARE),
    'bank': (*_COMMON, ('cgl', '%', 1), ('npl', '%', -1), ('msa', '%', 0), ('msl', '%', 0), ('msd', '%', 0), *_SHARE),
    'insurance': (*_COMMON, ('comb', '%', -1), ('cinc', '%', -1), ('exr', '%', -1), ('iyld', '%', 1), ('rese', '×', 0), ('invr', '×', 1), ('ince', '×', 0), *_SHARE),
    'leasing': (*_COMMON, ('port', 'sum', 0), ('pgr', '%', 1), ('pyld', '%', 1), ('cod', '%', -1), ('nlm', '%', 1), ('lci', '%', -1), ('dte', '×', -1), ('lic', '×', 1), ('pdb', '×', 1), *_SHARE),
    'finance': (*_COMMON, *_SHARE),
}
ALL = {k: (unit, direction) for keys in KEYS.values() for k, unit, direction in keys}
_MARGINS = ('gm', 'om', 'em', 'ebitda')
# What the enterprise page would strike for the type though it means nothing for it.
HIDDEN = {'enterprise': (), 'bank': (), 'insurance': (*_MARGINS, 'cr', 'ic'), 'leasing': (*_MARGINS, 'nm', 'cr', 'ic'), 'finance': (*_MARGINS, 'nm', 'cr', 'ic', 'de')}
# Today's price or share count: beside the latest period only.
TODAY = frozenset({'ps', 'eve', 'eps', 'bvps', 'payout'})
# A company's own scale: no median and no place among others.
OWN_ONLY = frozenset({'eps', 'bvps'})
FROM_CBU = {'npl': 'npl', 'msa': 'main', 'msl': 'main', 'msd': 'main'}
# Rates over several years, of whole years: no usual level of theirs is set against them.
OVER_YEARS = frozenset({'cgi', 'cgp', 'cga', 'cge', 'cgl'})
# Of part of a year in the unfinished one.
SINCE_JANUARY = frozenset({'npg', 'eqg', 'pgr'})
MONEY_FLOW, MONEY_STOCK = frozenset({'pfx', 'eps'}), frozenset({'debt', 'ndebt', 'port', 'bvps'})
MONEY = MONEY_FLOW | MONEY_STOCK
# Figures on the last balance alone age with it, not with the twelve months.
AT_DATE = frozenset({'eqg', 'ret', 'clq', 'qlq', 'alq', 'debt', 'dte', 'ndebt', 'rese', 'invr', 'port', 'pgr', 'pdb'})

_DEBT = ('F1:570', 'F1:580', 'F1:730', 'F1:740', 'F1:750')
_CASH = ('F1:320', 'F1:370')
_INVESTED = ('INSURANCE_BS:030', 'INSURANCE_BS:410', 'INSURANCE_BS:460')
# The lines read beside those the page draws, in the type's own form.
LINES = {
    'enterprise': ('F1:140', 'F1:210', *_CASH, 'F1:410', 'F1:450', *_DEBT, 'F2:150', 'F2:200', 'F2:240'),
    'leasing': ('F1:110', 'F1:210', 'F1:410', 'F1:450', *_DEBT, 'F2:010', 'F2:040', 'F2:090', 'F2:180', 'F2:190', 'F2:240'),
    'insurance': (*_INVESTED, 'INSURANCE_BS:500', 'INSURANCE_BS:540', 'INSURANCE_BS:720', 'INSURANCE_PL:010', 'INSURANCE_PL:060', 'INSURANCE_PL:070', 'INSURANCE_PL:090', 'INSURANCE_PL:160'),
    'bank': ('BANK_BS:26', 'BANK_BS:29'),
    'finance': ('F1:410', 'F1:450'),
}
# The lines whose filed amount is read where a check refused them.
ON_FILED = ('F2:150', 'F2:200', 'F2:240')
CHARTER = {'insurance': 'INSURANCE_BS:500', 'bank': 'BANK_BS:26'}
RETAINED = {'insurance': 'INSURANCE_BS:540', 'bank': 'BANK_BS:29'}
YEARS = 5
SMALL_PORTFOLIO = 1000.0  # millions: on less than a billion of sum a yield says nothing
TAX = .15  # where the report's own share of tax is out of bounds
OVER = 50  # net debt this many times EBITDA is a word, not a figure to compare
SHARES_OFF = .01  # catalogue.market_store holds share counts to the charter capital as closely
CBU_OFF = 1000.0  # millions: the bank's assets in its report and in the CBU table


class NoFigure(Exception):
    """Why a coefficient is not struck."""


# ------------------------------------------------------------------- reading
def read(own: str, full: dict, quarters: dict) -> dict[str, Any]:
    """The lines of `LINES` off the statement table and its quarter ends:
    {'template', 'at': {period: {line: millions}}, 'held': {period: [lines a check took off]},
    'ttm': {line: millions}, 'ago': {line: millions} at the same day a year earlier,
    'filed': {period: {line: {'v': millions, 'why'}}} of `ON_FILED` that a check refused, at the amount filed}."""
    wanted = set(LINES[family(own)])
    out: dict[str, Any] = {'template': own, 'at': {}, 'held': {}, 'ttm': {}, 'ago': {}, 'filed': {}}
    ends = [str(c['key']) for c in full.get('columns') or [] if str(c['key']).startswith('ttm:')]
    for row in lines_of(full):
        if row.get('id') not in wanted:
            continue
        for key, cell in (row.get('cells') or {}).items():
            value, slot = _usable(cell), _slot(key)
            if str(key).startswith('ttm:'):
                if value is not None and key == ends[-1]:
                    out['ttm'][row['id']] = value * THOUSAND
            elif value is not None:
                out['at'].setdefault(slot, {})[row['id']] = value * THOUSAND
            elif (cell or {}).get('quality') == 'blocked':
                out['held'].setdefault(slot, []).append(row['id'])
                amount = _number(as_filed.amount(cell)) if row['id'] in ON_FILED and len(slot) == 4 else None
                if amount is not None:
                    out['filed'].setdefault(slot, {})[row['id']] = {'v': amount * THOUSAND, 'why': [{'period': f'{slot}-12-31', 'reason': cell.get('reason')}]}
    if ends:
        day = ends[-1].removeprefix('ttm:')
        ago = f'asof:{int(day[:4]) - 1}{day[4:]}'
        for row in lines_of(quarters):
            if row.get('id') in wanted:
                for key, cell in (row.get('cells') or {}).items():
                    if _slot(key) == ago and (value := _usable(cell)) is not None:
                        out['ago'][row['id']] = value * THOUSAND
        refused = {row['id'] for row in lines_of(full) if row.get('id') in ON_FILED and row['id'] in wanted and ((row.get('cells') or {}).get(ends[-1]) or {}).get('quality') == 'blocked'}
        for row in lines_of(quarters) if refused else ():
            if row.get('id') in refused and (found := _twelve_filed(row, day)):
                out['filed'].setdefault(f'asof:{day}', {})[row['id']] = found
    return out


def _twelve_filed(row: dict, day: str) -> dict | None:
    """A line of the income statement over the twelve months to `day`, of its totals since each
    January as the quarters keep them, a refused one at its filed amount; None where one is not known."""
    year, total, why = int(day[:4]), 0.0, []
    for end, sign in ((day, 1), (f'{year - 1}-12-31', 1), (f'{year - 1}{day[4:]}', -1)):
        cell = next((cell for key, cell in (row.get('cells') or {}).items() if _slot(key).removeprefix('asof:') == end), None) or {}
        parts = [part for part in cell.get('components') or () if part.get('period_end') == end and str(part.get('period_start')) == f'{end[:4]}-01-01']
        if len({(part.get('value'), part.get('quality')) for part in parts}) != 1:
            return None
        value = _usable(parts[0])
        if value is None:
            if (value := _number(as_filed.amount(parts[0]))) is None:
                return None
            why.append({'period': end, 'reason': parts[0].get('reason')})
        total += sign * value
    return {'v': total * THOUSAND, 'why': why}


class _Period:
    """One column of the page: its flows and its balance at both ends, or the reason there is none."""

    def __init__(self, co: m.Issuer, raw: dict, rec: dict, lines: dict, i: int):
        self.co, self.raw, self.rec, self.lines, self.i = co, raw, rec, lines, i
        self.key, self.unfinished = co.grid['keys'][i], i == co.grid['ytd']
        self.bank = co.kind == 'bank'

    def _sound(self, i) -> bool:
        return m.bank_checked(self.co)[i]['bal'] if self.bank else not m.bad_bal(self.co, i)

    def _why(self, line, key=None) -> NoFigure:
        return NoFigure(f"{'held' if line in (self.lines['held'].get(key or self.key) or ()) else 'line'}:{line}")

    def drawn(self, code, i=None):
        """A line the page itself draws, by the page's code."""
        i = self.i if i is None else i
        value = self.co.g(code, i)
        if value is None:
            raise NoFigure(f"{'held' if self.co.refusal(code, i) else 'line'}:{code}")
        return value

    # The income statement: a year, or the twelve months of an unfinished one.
    def _twelve(self):
        if (self.rec.get('base') or {}).get('kind') != 'ttm' or self.raw.get('mixed_months'):
            raise NoFigure('twelve')

    def named(self, name, code):
        """Revenue, operating and net profit: the site's own twelve months, decided with the market's row."""
        if not self.unfinished:
            return self.drawn(code)
        self._twelve()
        value = self.rec['flows'].get(name)
        if value is None:
            raise NoFigure(f"{'held' if name in (self.rec.get('refused_flows') or ()) else 'line'}:{code}")
        return value

    def flow(self, line):
        if self.unfinished:
            self._twelve()
            value = self.lines['ttm'].get(line)
        else:
            value = (self.lines['at'].get(self.key) or {}).get(line)
        if value is None:
            raise self._why(line)
        return value

    def filed(self, line, why: list):
        """`flow` with a refused line at the amount its report files; `why` gathers what was refused."""
        try:
            return self.flow(line)
        except NoFigure:
            found = (self.lines.get('filed') or {}).get(self.key, {}).get(line)
            if found is None or self.unfinished and ((self.rec.get('base') or {}).get('kind') != 'ttm' or self.raw.get('mixed_months')):
                raise
            why.extend(found['why'])
            return found['v']

    def cost(self, line, value=None):
        """An expense as a positive amount: the table holds form 2's income less its expenses, so a cost has a minus."""
        value = self.flow(line) if value is None else value
        if value > 0:
            raise NoFigure(f'held:{line}')  # not an expense at all: the line contradicts its own form
        return -value if value else 0.0

    def profit(self):
        return self.named('NP' if self.bank else 'np', 'NP' if self.bank else 'F2270')

    # The balance at the end and at the start.
    def stock(self, *lines):
        if not self._sound(self.i):
            raise NoFigure('balance')
        held = self.lines['at'].get(self.key) or {}
        for line in lines:
            if line not in held:
                raise self._why(line)
        return sum(held[line] for line in lines)

    def equity(self, i=None):
        i = self.i if i is None else i
        if not self._sound(i):
            raise NoFigure('balance')
        return self.drawn('E' if self.bank else 'F1480', i)

    def due(self):
        """What is to be paid within a year."""
        if not self._sound(self.i):
            raise NoFigure('balance')
        return self.drawn('F1600')

    def average(self, *lines, equity=False):
        """The mean of both ends: a year's opening and closing, or the same day a year apart."""
        now = (self.stock(*lines) if lines else 0) + (self.equity() if equity else 0)
        if self.unfinished:
            ago = f'{int(self.key[5:9]) - 1}{self.key[9:]}'
            held, own = self.lines['ago'], ((self.raw.get('points') or {}).get('E') or {}).get(ago)
            if ago in (self.raw.get('refused') or ()) or any(line not in held for line in lines) or equity and own is None:
                raise NoFigure('before')
            return (now + sum(held[line] for line in lines) + (own if equity else 0)) / 2
        i = self.i - 1
        held = self.lines['at'].get(self.co.grid['keys'][i]) if i >= 0 else None
        if not held or not self._sound(i) or any(line not in held for line in lines) or equity and self.co.g('F1480', i) is None:
            raise NoFigure('before')
        return (now + sum(held[line] for line in lines) + (self.co.g('F1480', i) if equity else 0)) / 2

    def opening(self, *lines):
        """The balance the year began with, for a growth since 1 January."""
        i = self.i - 1
        held = self.lines['at'].get(self.co.grid['keys'][i]) if i >= 0 else None
        if not held or not self._sound(i) or any(line not in held for line in lines):
            raise NoFigure('before')
        return sum(held[line] for line in lines)


# ------------------------------------------------------------------ formulas
def _over(a, b, word, times=100.0):
    if b <= 0:
        raise NoFigure(word)
    return a / b * times


def _rate(p: _Period, at: Callable[[int], float | None], negative='start_loss'):
    """(% a year, number of years) from the first of the last five years the site has to the last full one."""
    last = p.i - 1 if p.unfinished else p.i
    end = at(last) if last >= 0 else None
    if end is None:
        raise NoFigure('years')
    first = next((j for j in range(max(0, last - YEARS), last - 1) if at(j) is not None), None)
    if first is None:
        raise NoFigure('years')
    if at(first) <= 0:
        raise NoFigure(negative if at(first) else 'zero_base')
    if end <= 0:
        raise NoFigure('now_loss' if negative == 'start_loss' else negative)
    return ((end / at(first)) ** (1 / (last - first)) - 1) * 100, last - first


def _profit_growth(p: _Period, months: dict | None):
    if p.unfinished:
        if not months or months.get('reason'):
            raise NoFigure('before' if (months or {}).get('reason') != 'line' else f"line:{'NP' if p.bank else 'F2270'}")
        now, before = months['now'], months['before']
    else:
        now = p.profit()
        before = p.co.g('NP' if p.bank else 'F2270', p.i - 1) if p.i else None
        if before is None:
            raise NoFigure('before')
    if now < 0:
        raise NoFigure('now_loss')
    if before < 0:
        raise NoFigure('to_profit')
    return _over(now - before, before, 'zero_base')


def _roic(p: _Period):
    op = p.named('op', 'F2100')
    if op > 0:
        pretax = p.flow('F2:240')
        tax = 1 - p.profit() / pretax if pretax else -1
        op *= 1 - (tax if 0 <= tax <= 1 else TAX)
    return _over(op, p.average(*_DEBT, equity=True), 'no_capital')


def _ebitda(p: _Period):
    value = ((p.rec.get('ebitda') or {}).get('value') if (p.rec.get('base') or {}).get('kind') == 'ttm' else None) if p.unfinished else m.full_history(p.co)[p.i]['ebitda']
    if value is None:
        raise NoFigure('ebitda')
    return value


def _net_debt(p: _Period):
    value = p.stock(*_DEBT) - p.stock(*_CASH)
    return value, 'net_cash' if value < 0 else None


def _net_debt_to_ebitda(p: _Period):
    net, ebitda = _net_debt(p)[0], _ebitda(p)
    if ebitda <= 0:
        raise NoFigure('ebitda_neg')
    return net / ebitda, 'net_cash' if net < 0 else 'over_50' if net / ebitda > OVER else None


def _debt(p: _Period):
    value = p.stock(*_DEBT)
    return value, None if value else 'no_debt'


def _debt_to_equity(p: _Period):
    debt = p.stock(*_DEBT)
    return _over(debt, p.equity(), 'negative_equity', 1), None if debt else 'no_debt'


def _retained(p: _Period, line):
    held = p.stock(line)
    return _over(held, p.equity(), 'negative_equity'), 'accumulated_loss' if held < 0 else None


def _portfolio_mean(p: _Period):
    mean = p.average('F1:110', 'F1:210')
    if mean < SMALL_PORTFOLIO:
        raise NoFigure('small_portfolio')
    return mean


def _interest(p: _Period):
    paid = p.cost('F2:180') + p.cost('F2:190')
    if not paid and _try(lambda: p.stock(*_DEBT)):
        raise NoFigure('no_interest')  # a nought beside borrowings is a line left blank (UZAL Q1 2026), not a free loan
    return paid


def _enterprise() -> dict[str, Callable]:
    short = lambda p: p.stock('F1:320', 'F1:370')
    return {'roic': _roic,
            'pfx': lambda p: p.flow('F2:240') - p.flow('F2:150') + p.cost('F2:200'),
            'clq': lambda p: _over(short(p) + p.stock('F1:210', 'F1:140'), p.due(), 'zero_due', 1),
            'qlq': lambda p: _over(short(p) + p.stock('F1:210'), p.due(), 'zero_due', 1),
            'alq': lambda p: _over(short(p), p.due(), 'zero_due', 1),
            'debt': _debt, 'dte': _debt_to_equity, 'ndebt': _net_debt, 'nde': _net_debt_to_ebitda}


def _insurance() -> dict[str, Callable]:
    earned = lambda p: p.flow('INSURANCE_PL:060')
    return {'comb': lambda p: _over(p.cost('INSURANCE_PL:070') + p.cost('INSURANCE_PL:090'), earned(p), 'no_income'),
            'cinc': lambda p: _over(p.cost('INSURANCE_PL:070'), earned(p), 'no_income'),
            'exr': lambda p: _over(p.cost('INSURANCE_PL:090'), earned(p), 'no_income'),
            'iyld': lambda p: _over(p.flow('INSURANCE_PL:160'), p.average(*_INVESTED), 'no_investments'),
            'rese': lambda p: _over(p.stock('INSURANCE_BS:720'), p.equity(), 'negative_equity', 1),
            'invr': lambda p: _over(p.stock(*_INVESTED), p.stock('INSURANCE_BS:720'), 'no_reserves', 1),
            'ince': lambda p: _over(earned(p), p.equity(), 'negative_equity', 1)}


def _leasing() -> dict[str, Callable]:
    portfolio = ('F1:110', 'F1:210')

    def covered(p):
        paid = _interest(p)
        if not paid:
            raise NoFigure('no_interest')
        return (p.flow('F2:240') + paid) / paid
    return {'port': lambda p: p.stock(*portfolio),
            'pgr': lambda p: _over(p.stock(*portfolio) - p.opening(*portfolio), p.opening(*portfolio), 'zero_base'),
            'pyld': lambda p: _over(p.flow('F2:010'), _portfolio_mean(p), 'small_portfolio'),
            'cod': lambda p: _over(_interest(p), p.average(*_DEBT), 'no_debt'),
            'nlm': lambda p: _over(p.flow('F2:010') - _interest(p), _portfolio_mean(p), 'small_portfolio'),
            'lci': lambda p: _over(p.cost('F2:040'), p.flow('F2:010') - _interest(p) + p.flow('F2:090'), 'no_net_income'),
            'dte': _debt_to_equity, 'lic': covered,
            'pdb': lambda p: _over(p.stock(*portfolio), p.stock(*_DEBT), 'no_debt', 1)}


def _before_tax_as_filed(p: _Period) -> dict | None:
    """`pfx` where a check refused a line of it whose amount is known: {'value', 'why'}, to be shown marked."""
    why: list = []
    try:
        value = p.filed('F2:240', why) - p.filed('F2:150', why) + p.cost('F2:200', p.filed('F2:200', why))
    except NoFigure:
        return None
    return {'value': _short(value), 'marks': [], 'why': status.reasons(why)} if why else None


_OWN = {'enterprise': _enterprise(), 'insurance': _insurance(), 'leasing': _leasing(), 'bank': {}, 'finance': {}}


def _common(p: _Period, own: str, months: dict | None) -> dict[str, Callable]:
    co, bank = p.co, p.bank
    sound = lambda code: lambda j: co.g(code, j) if p._sound(j) else None
    income = ((lambda j: (p.lines['at'].get(co.grid['keys'][j]) or {}).get('INSURANCE_PL:010')) if own == 'insurance' else lambda j: co.g('II' if bank else 'F2010', j))
    out = {'npg': lambda _: _profit_growth(p, months),
           'cgi': lambda _: _rate(p, income), 'cgp': lambda _: _rate(p, lambda j: co.g('NP' if bank else 'F2270', j)),
           'cga': lambda _: _rate(p, sound('A' if bank else 'F1400')), 'cge': lambda _: _rate(p, sound('E' if bank else 'F1480'), 'negative_equity'),
           'eqg': lambda _: _equity_growth(p), 'ret': lambda _: _retained(p, RETAINED.get(own, 'F1:450'))}
    if bank:
        out['cgl'] = lambda _: _rate(p, lambda j: m.bank_checked(co)[j]['NL'])
    return out


def _equity_growth(p: _Period):
    now = p.equity()
    if p.i == 0 or not p._sound(p.i - 1) or p.co.g('E' if p.bank else 'F1480', p.i - 1) is None:
        raise NoFigure('before')
    before = p.equity(p.i - 1)
    return _over(now - before, before, 'negative_equity')


def _short(v):
    return float(f'{v:.8g}')


def struck(co: m.Issuer, raw: dict | None, rec: dict, months: dict | None) -> dict[str, Any] | None:
    """{'family', 'rows': {period: {'v': {key: figure}, 'say': {key: word}, 'n': {key: years},
    'filed': {key: figure on a refused line's filed amount}, 'base': the amounts a price or a share count is set against}}}; `months` is
    the net profit of the unfinished year beside the same months of the last (`issuer_twelve.months`)."""
    lines = (raw or {}).get('lines')
    if not lines:
        return None
    own, rows = family(lines['template']), {}
    for i, key in enumerate(co.grid['keys']):
        p = _Period(co, raw, rec, lines, i)
        row = {'v': {}, 'say': {}, 'n': {}}
        for name, formula in {**_common(p, own, months), **_OWN[own]}.items():
            try:
                found = formula(p)
            except NoFigure as why:
                row['say'][name] = str(why)
                continue
            value, word = found if isinstance(found, tuple) else (found, None)
            row['v'][name] = _short(value)
            if name in OVER_YEARS:
                row['n'][name] = word
            elif word:
                row['say'][name] = word
        if own == 'enterprise' and 'pfx' not in row['v'] and (stood := _before_tax_as_filed(p)):
            row['filed'] = {'pfx': stood}
        try:
            p.profit()
        except NoFigure as why:
            row['no_profit'] = str(why)
        row['base'] = {name: _try(get) for name, get in (('np', p.profit), ('eq', p.equity), ('charter', lambda: p.stock(CHARTER.get(own, 'F1:410'))),
                                                       ('ebitda', lambda: _ebitda(p) if own == 'enterprise' else None))}
        rows[key] = row
    return {'family': own, 'rows': rows}


def _try(get):
    try:
        return get()
    except NoFigure:
        return None


# ------------------------------------------------- beside a price and the CBU
def shares_differ(co: m.Issuer, i: int, mk: dict | None) -> bool:
    """Whether the count behind the price multiples is not the one the charter capital of period i
    makes at the shares' par: whatever stands on it is shown, doubted, and compared with nobody."""
    return _count_off(_row(co.twelve, co.grid['keys'][i]), mk)


def _row(record: dict | None, period: str) -> dict | None:
    return ((record or {}).get('coef') or {}).get('rows', {}).get(period)


def _count_off(row: dict | None, mk: dict | None) -> bool:
    par, charter = (mk or {}).get('issuer_par'), ((row or {}).get('base') or {}).get('charter')
    return bool(par and charter and abs(par / 1e6 - charter) > charter * SHARES_OFF)


def _priced(row: dict, mk: dict, own: bool, filed: dict | None = None) -> tuple[dict, dict, dict]:
    """(figures, words, marks) of the coefficients of today; `filed` is the net profit
    of a refused line as its report gives it ({'value', 'why'})."""
    v, say, marks, base = {}, {}, {}, row['base']
    profit = base['np'] if base['np'] is not None or not filed else filed['value']
    if 'ps' in (mk.get('marks') or {}):
        marks['ps'] = mk['marks']['ps']
    elif mk.get('ps') is not None:
        v['ps'] = mk['ps']
    else:
        say['ps'] = 'line:F2010'
    cap, net = mk.get('market_cap'), row['v'].get('ndebt')
    if cap is None:
        if mk.get('market_cap_reason') == 'STALE_PRICE':
            marks['eve'] = {'value': None, 'status': status.NO_PRICE, 'marks': [status.NO_PRICE]}
        else:
            say['eve'] = 'no_cap'
    elif net is None:
        say['eve'] = row['say'].get('ndebt', 'line')
    elif base['ebitda'] is None or base['ebitda'] <= 0:
        say['eve'] = 'ebitda' if base['ebitda'] is None else 'ebitda_neg'
    elif cap / 1e6 + net <= 0:
        say['eve'] = 'cash_above_price'
    else:
        v['eve'] = (cap / 1e6 + net) / base['ebitda']
    if own:
        shares = mk.get('issuer_shares')
        for key, amount, why in (('eps', profit, row.get('no_profit')), ('bvps', base['eq'], 'balance')):
            if not shares or amount is None:
                say[key] = why if shares else 'shares'
            else:
                v[key] = amount * 1e6 / shares
    paid = mk.get('dividends_12m')
    if profit is None:
        say['payout'] = row['no_profit']
    elif profit <= 0:
        say['payout'] = 'loss'
    elif not paid or paid.get('total') is None:
        say['payout'] = (paid or {}).get('reason') or 'no_dividend_data'
    elif not paid['total']:
        say['payout'] = 'no_dividend'
    else:
        v['payout'] = paid['total'] / (profit * 1e6) * 100
    if base['np'] is None and filed:
        marks.update({key: status.filed_mark({'value': v[key], 'marks': [], 'why': filed['why']}) for key in ('eps', 'payout') if key in v})
    return v, say, marks


def _of_cbu(own: str, found: dict | None, assets: float | None) -> tuple[dict, dict]:
    """A bank's figures of the CBU tables of the period's end; its share is doubted where the two differ on its assets."""
    if own != 'bank':
        return {}, {}
    found, v, say = found or {}, {}, {}
    differs = assets is not None and found.get('cbuA') is not None and abs(assets - found['cbuA']) > CBU_OFF
    for key in FROM_CBU:
        if found.get(key) is None:
            say[key] = 'cbu'
        else:
            v[key] = found[key]
            if differs and FROM_CBU[key] == 'main':
                say[key] = 'cbu_differs'
    return v, say


def laid(co: m.Issuer, i: int, mk: dict | None, cbu: dict | None, own: bool = False) -> dict[str, Any]:
    """`of_record` for period i of the issuer's page."""
    kind = family_of(co)
    assets = m.bank_checked(co)[i]['A'] if kind == 'bank' else None
    return of_record(kind, co.twelve, co.grid['keys'][i], mk, cbu, assets, own)


def of_record(kind: str, record: dict | None, period: str, mk: dict | None, cbu: dict | None, assets: float | None = None, own: bool = False) -> dict[str, Any]:
    """The coefficients of a company of type `kind` (`family`) for a period of its record: {'v', 'say', 'n', 'marks'}.
    `mk` is the market's row beside the latest period and None beside any other,
    `assets` the bank's own in its report. A figure under a mark keeps out of
    every median and place (`issuer_compare`)."""
    record = record or {}
    found = _row(record, period)
    v, say = _of_cbu(kind, cbu, assets)
    out = {'v': v, 'say': say, 'n': {}, 'marks': {}}
    if found:
        out['v'], out['say'], out['n'] = {**found['v'], **v}, {**found['say'], **say}, found['n']
        for key, stood in (found.get('filed') or {}).items():
            out['v'][key], out['marks'][key] = stood['value'], status.filed_mark(stood)
            out['say'].pop(key, None)
        if mk:
            profit = ((record.get('as_filed') or {}).get('flows') or {}).get('np')
            for part, more in zip(('v', 'say', 'marks'), _priced(found, mk, own, profit)):
                out[part] = {**out[part], **more}
            if _count_off(found, mk):
                for key in TODAY & set(out['v']):
                    out['marks'][key] = status.doubted(out['marks'].get(key) or {'value': out['v'][key]}, status.SHARES_DIFFER)
        if period.startswith('asof:'):
            for key, value in out['v'].items():
                old = record.get('old_balance') if key in AT_DATE else None if key in FROM_CBU else record.get('old')
                if old:
                    word = status.OLD_YEAR if old == 'year' else status.OLD
                    mark = out['marks'].setdefault(key, {'value': value, 'status': word, 'marks': []})
                    if word not in (mark.get('marks') or ()):
                        out['marks'][key] = {**mark, 'marks': [*(mark.get('marks') or [mark['status']]), word]}
    for key, word in out['say'].items():
        if key in out['v'] and word in ('cbu_differs', 'over_50'):
            out['marks'][key] = {'value': out['v'][key], 'status': word, 'marks': [word]}
    keys = {k for k, *_ in KEYS[kind]}
    return {part: {k: x for k, x in values.items() if k in keys} for part, values in out.items()}
