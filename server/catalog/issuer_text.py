"""«Анализ» of the issuer page's «Обзор»: one text on the latest NSBU report, written by rules.

A pure function of figures the page already shows (`issuer_service.statement`,
`compared`, `quarters`): nothing is read, stored or sent to a model, and the
same figures always give the same text. The words are in `issuer_phrases`.

The assessment word comes from four or five sides of the company, each strong,
middle or weak (`_sides`):
  two weak sides, and fewer strong than weak   слабое
  any weak side, or fewer than two strong      удовлетворительное
  no weak side, two strong                     устойчивое
  no weak side, three strong or more           сильное, when liquidity is at least приемлемая
A heavy debt alone does not make a side weak while interest is covered twice.

A line the checks refused is never built on: its ratios are missing from the
facts, the ⚠ note names it, and a report with several such key lines gets a
short text without the word.
"""
from __future__ import annotations

import hashlib
import logging
import math
import re
from datetime import date

from .issuer_phrases import (ALONE, BAD, BAD_HEAD, BESIDE, BETTER, CHANGED, COLLAPSE, FELL, GOOD, GOOD_HEAD, GREW, LIQUIDITY, LIQUIDITY_END, MID_SIDE, MILD, MILD_ENDS, NAMES, NO_CASH,
                             NO_YEAR_AGO, NOT_READY, NOTHING_STRONG, NOTHING_WEAK, STRONG_SIDE, TIMES, VERDICT, WEAK_SIDE, WORDS, WORSE)

logger = logging.getLogger(__name__)
NB = '\u00a0'
HEADLINE_MOST = 55
FEWEST_IN_INDUSTRY = 4  # companies with the same period, the issuer's own among them
SIGNATURE = 'Анализ UZStock по отчётности компании. Это не кредитный рейтинг и не совет покупать или продавать.'
MONTHS = ('января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря')
SECTORS = {'finance': 'финансы', 'funds': 'фонды', 'manufacturing': 'производство', 'mining': 'добыча', 'construction': 'строительство', 'transport': 'транспорт',
           'logistics': 'логистика', 'telecom': 'телеком', 'trade': 'торговля', 'professional': 'услуги'}
PEERS = {'enterprise': 'предприятий отрасли', 'bank': 'банков', 'insurance': 'страховщиков', 'leasing': 'лизинговых компаний', 'finance': 'финансовых компаний'}
WHO = {'bank': ('банк', 'банка'), 'insurance': ('страховщик', 'страховщика')}
DEBT = ('F1570', 'F1580', 'F1730', 'F1740', 'F1750')
SHORT_DEBT = DEBT[2:]
# A line a check may refuse: its name, and whether the whole text leans on it.
LINES = {'F2010': ('Выручка', True), 'F2100': ('Операционная прибыль', True), 'F2270': ('Чистая прибыль', True), 'F1480': ('Собственный капитал', True), 'F1400': ('Всего активов', True),
         'F1770': ('Всего обязательств', True), **{c: ('Кредиты и займы', True) for c in DEBT}, 'F2030': ('Валовая прибыль', False), 'F2240': ('Прибыль до налогообложения', False),
         'F1130': ('Итого внеоборотные активы', False), 'F1390': ('Итого оборотные активы', False), 'F1140': ('Запасы', False), 'F1210': ('Дебиторская задолженность', False),
         'II': ('Процентные доходы', True), 'NP': ('Чистая прибыль', True), 'A': ('Всего активов', True), 'L': ('Всего обязательств', True), 'E': ('Собственный капитал', True),
         'DEP': ('Депозиты клиентов', True), 'NL': ('Кредиты', True), 'NI': ('Непроцентные доходы', False), 'IE': ('Процентные расходы', False), 'OPX': ('Операционные расходы', False)}
BLANK = frozenset({'UNFILLED_BANK_LINE', 'PART_REFUSED'})  # an empty cell, not an amount that does not add up
UNSOUND = frozenset({'balance_refuted', 'balance_not_shown', 'report_unreadable'})
SUMS = {'operating_profit': 'F2100', 'gross_profit': 'F2030', 'net_profit': 'F2270', 'revenue': 'F2010'}
# (strong from, weak from): a ratio between them is judged by its place among others.
LEVELS = {'om': (10, 2), 'nde': (1.5, 4), 'ic': (5, 2), 'er': (50, 20), 'npl': (3, 5), 'roe': (20, 5), 'cir': (45, 60), 'ldr': (100, 150), 'liq': (25, 12), 'comb': (95, 100),
          'invr': (1.25, 1), 'nlm': (10, 4), 'dte': (1.5, 4), 'pdb': (1.5, 1.2), 'er.bank': (15, 11), 'er.insurance': (40, 25), 'er.leasing': (30, 12)}
DOWN = frozenset({'nde', 'npl', 'cir', 'ldr', 'comb', 'dte'})  # the less, the better
PERCENT = frozenset({'om', 'er', 'npl', 'roe', 'cir', 'ldr', 'liq', 'comb', 'nlm', 'nm'})
TWELVE = frozenset({'om', 'ic', 'nde', 'roe', 'cir', 'comb', 'nlm', 'nm'})  # of the last twelve months, not of a date
# Interest below this share of revenue is what rounding or a correction left of it:
# a cover divided by it says nothing.
LEAST_INTEREST = .001
FACTORS = {'enterprise': ('om', 'nde', 'ic', 'er'), 'bank': ('npl', 'roe', 'cir', 'er', 'ldr', 'liq'), 'insurance': ('comb', 'roe', 'er', 'invr'), 'leasing': ('nlm', 'roe', 'er', 'dte', 'pdb'), 'finance': ('roe', 'er')}
AMONG = {'enterprise': ('om', 'er', 'ic', 'nde', 'roe'), 'bank': ('roe', 'npl', 'ldr', 'er', 'cir'), 'insurance': ('comb', 'er', 'invr', 'roe'), 'leasing': ('er', 'dte', 'roe'), 'finance': ('roe', 'er')}
SIZE = {'enterprise': 'rev', 'insurance': 'rev'}
NUMBER = re.compile(r'\d+(?:[ \u00a0]\d{3})*(?:,\d+)?')
# Advice, a forecast, or the writer's own voice: none of them belongs in the text.
BANNED = re.compile(r'\b(мы|нас|нам|нами|наш\w*|вы|вас|вам|вами|ваш\w*|рекоменду\w+|советуем|стоит (?:купить|продать)|покупайте|продавайте|прогноз\w*|ожидаем\w*|значительно|скачок|рухнул\w*)\b', re.I)
_FORM = r'(?:aksiyadorlik\s+(?:jamiyati|kompaniyasi)|AJ|XAJ|OAJ|YoAJ|ATB|AITB|ATIB|QK|MChJ|XK|АО|ОАО|ЗАО|ПАО|АЖ|АК)'


def display_name(name: str | None, ticker: str) -> str:
    """The company as the page calls it (frontend/src/lib/issuerDisplayName.js)."""
    name = (name or '').strip()
    if not name:
        return ticker
    quoted = re.search(r'["“«]([^"”»]+)["”»]', name)
    short = quoted[1].strip() if quoted and quoted[1].strip() else re.sub(rf'^{_FORM}\s+', '', re.sub(rf'(?:\s+{_FORM})+$', '', name, flags=re.I), flags=re.I).strip() or name
    if any(c.islower() for c in short) or not re.search(r'[A-ZА-ЯЁЎҚҒҲ]{6}', short):
        return short
    return re.sub(r"[^\W\d_]+(?:['‘’ʻ`][^\W\d_]+)*", lambda w: w[0] if sum(c.isalpha() for c in w[0]) < 4 else w[0][0] + w[0][1:].lower(), short)


def _num(v) -> bool:
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)


def _written(v: float, digits: int) -> str:
    text = f'{abs(v):,.{digits}f}'.replace(',', NB).replace('.', ',')
    return text.rstrip('0').rstrip(',') if ',' in text else text


def _list(items) -> str:
    items = list(items)
    return items[0] if len(items) == 1 else f"{', '.join(items[:-1])} и {items[-1]}"


def _upper(s: str) -> str:
    return s[:1].upper() + s[1:]


def _real_cover(row):
    """The ratios of a report without an interest cover that stands on no interest to
    speak of: operating margin over cover is interest over revenue."""
    ic, om = row.get('ic'), row.get('om')
    return {**row, 'ic': None} if _num(ic) and _num(om) and ic and om and abs(om / 100 / ic) < LEAST_INTEREST else row


class Facts:
    """The figures of one report, and everything already said of them."""

    def __init__(self, ticker, view, compared, quarters=None, tickers=(), rates=None):
        self.ticker, self.view, self.q = ticker, view, quarters or {}
        self.tickers = list(dict.fromkeys([ticker, *tickers]))
        grid, self.i = view['grid'], view['auto']
        self.keys, self.lines, self.hist = grid['keys'], view['lines'], view['hist']
        self.part = self.i == grid['ytd']  # an unfinished year
        self.months = grid['months'] if self.part else 12
        self.year = int((grid['ytdDate'] if self.part else self.keys[self.i])[:4])
        self.end = grid['ytdDate'] if self.part else f'{self.year}-12-31'
        self.before_i = self.keys.index(str(self.year - 1)) if str(self.year - 1) in self.keys else None
        self.bank = view['kind'] == 'bank'
        compared = compared or {}
        self.family = (compared.get('coef') or {}).get('family') or ('bank' if self.bank else 'enterprise')
        at = (compared.get('years') or {}).get(str(self.i)) or {}
        self.at = {t: _real_cover(r or {}) for t, r in (at.get('at') or {}).items()}
        self.row = self.at.get(ticker) or _real_cover(self.hist[self.i] or {})
        self.own = (compared.get('coef') or {}).get('own') or []
        self.sector, self.issuers = compared.get('sector'), compared.get('issuers') or {}
        same, all_ = ([t for t in at.get(k) or () if t != ticker] for k in ('same', 'all'))
        self.narrow = len(same) + 1 >= FEWEST_IN_INDUSTRY
        self.peers = same if self.narrow else all_
        pools = ((compared.get('sel') or {}).get(str(self.i)) or {}).get('pools') or {}
        self.pool = (pools.get('same' if self.narrow else 'all') or {}).get('rows') or {}
        self.among = PEERS[self.family] if self.narrow or self.family != 'enterprise' else 'всех предприятий'
        self.who, self.whose = WHO.get(self.family, ('компания', 'компании'))
        self._rates, self._rate, self.currency = rates, {}, '$' if rates else 'сум'
        self.told: set[str] = set()   # every amount and ratio written from a figure
        self.labels: set[str] = set()  # periods, dates and tickers: digits that are not figures
        span = {3: '3 месяца', 6: '6 месяцев', 9: '9 месяцев'}.get(self.months)
        self.span = self.label(f'{span} {self.year} года' if span else f'{self.year} год')
        day = date.fromisoformat(self.end)
        self.day = self.label(f'{day.day} {MONTHS[day.month - 1]} {day.year} года')
        if rates:
            ago = [f'asof:{self.year - 1}{self.end[4:]}', f'ttm:{self.end}', *(f'q:{k}' for k in ([] if self.bank else _quarter_keys(self, 5)))] if self.part else []
            wanted = [*self.keys[-5:], *ago]  # together: the days missing from the CBU archive are read at once
            self._rate = dict(zip(wanted, rates(wanted)))
        self.base = self.row.get('base') or (view.get('twelve') or {}).get('base') or {}
        self.twelve = self.part and self.base.get('kind') != 'last_year'
        if self.twelve and (self.year_of('F2180', _quarter_keys(self)) or 0) > 0:
            self.row = {**self.row, 'ic': None}  # more interest was given back than paid
        self.over = ' за ' + self.label('12 месяцев' if self.twelve else f'{self.year - self.part} год')

    # ---- figures
    def line(self, code, i=None):
        values = self.lines.get(code) or ()
        i = self.i if i is None else i
        return values[i] if i is not None and i < len(values) and _num(values[i]) else None

    def year_ago(self, code):
        """The same months of the year before, as its quarters add up."""
        if not self.part:
            return self.line(code, self.before_i)
        keys, values = self.q.get('keys') or [], (self.q.get('lines') or {}).get(code) or []
        asked = [f'{self.year - 1}-{end}' for end in ('03-31', '06-30', '09-30')[:self.months // 3]]
        found = [values[keys.index(k)] if k in keys and keys.index(k) < len(values) else None for k in asked]
        return sum(found) if all(map(_num, found)) else None

    def quarter(self, code, key):
        keys, values = self.q.get('keys') or [], (self.q.get('lines') or {}).get(code) or []
        v = values[keys.index(key)] if key in keys and keys.index(key) < len(values) else None
        return v if _num(v) else None

    def year_of(self, code, keys):
        """Four quarters together, or None when one of them is absent."""
        found = [self.quarter(code, k) for k in keys]
        return None if None in found else sum(found)

    def ratio(self, k, i=None):
        """A ratio now, or of an earlier year."""
        if i is None:
            v = self.row.get(k)
            # The CBU table prints a zero where it has no figure of a bank.
            return v if _num(v) and not (k == 'npl' and v == 0) else None
        past = ((self.own[i] or {}).get('v') or {}).get(k) if i < len(self.own) else None
        past = past if _num(past) else (self.hist[i] or {}).get(k)
        if k == 'ic':
            past = _real_cover({'om': (self.hist[i] or {}).get('om'), 'ic': past})['ic']
        return past if _num(past) else None

    def debt(self, codes=DEBT, i=None):
        """Loans and borrowings; an absent line of a balance that is shown is none,
        unless the same day's balance among the quarters has it."""
        i = self.i if i is None else i
        if i == self.i and any(not self.line(c, i) and self.quarter(c, self.end) for c in codes):
            return None
        if self.bank or self.line('F1400', i) is None or any(self.refused(c, i) for c in codes):
            return None
        return sum(self.line(c, i) or 0 for c in codes)

    def money(self):
        """Cash and short-term investments, which a loan falling due can be paid from."""
        cash = self.line('F1320')
        return None if cash is None else cash + (self.line('F1370') or 0)

    def refused(self, code, i=None):
        row = (self.view.get('asFiled') or {}).get(code) or ()
        i = self.i if i is None else i
        x = row[i] if i is not None and i < len(row) else None
        return x if x and x.get('reason') not in BLANK else None

    # ---- words
    def label(self, s):
        self.labels.add(s)
        return s

    def tell(self, s):
        self.told.add(s)
        return s

    def rate(self, key, part):
        if key not in self._rate:
            self._rate[key] = self._rates([key])[0]
        return self._rate[key][part]

    def sum(self, v, key=None, part='flow', unit=True):
        """An amount in millions of soums, in the currency of the page at its own period's rate."""
        key = key or self.keys[self.i]
        if self._rates:
            v = v / self.rate(key, part)
        if not v:
            return self.tell(f'0{NB}{self.currency}' if unit else '0')
        for size, name in ((1e6, 'трлн'), (1e3, 'млрд'), (1, 'млн'), (1e-3, 'тыс.')):
            if abs(v) >= size * .9995 or size == 1e-3:
                break
        n = abs(v) / size
        text = f"{'' if v >= 0 else '−'}{_written(n, 0 if n >= 100 else 1)}"
        return self.tell(f'{text}{NB}{name}{NB}{self.currency}' if unit else f'{text}{NB}{name}')

    def stock(self, v, key=None):
        return self.sum(v, key, 'stock')

    def cell(self, v, key, part='flow'):
        """An amount in a table, whose head names the currency."""
        return '—' if v is None else self.sum(v, key, part, unit=False)

    def pct(self, v):
        return self.tell(f"{'−' if v < 0 and _written(v, 1) != '0' else ''}{_written(v, 0 if abs(v) >= 100 else 1)}{NB}%")

    def write(self, k, v):
        if k in PERCENT:
            return self.pct(v)
        text = _written(v, 2 if abs(v) < 1 or k == 'invr' else 1)
        return self.tell(f"{'−' if v < 0 and text != '0' else ''}{text}")

    def pick(self, options, thought):
        """A variant that is the company's and the period's own, and never changes."""
        mark = hashlib.sha256(f'{self.ticker}|{self.keys[self.i]}|{thought}'.encode()).digest()
        return options[int.from_bytes(mark[:4], 'big') % len(options)]

    def figures_in(self, text) -> list[str]:
        for s in sorted(self.labels, key=len, reverse=True):
            text = text.replace(s, '')
        return NUMBER.findall(text)


# ------------------------------------------------------------------ doubt
def _doubt(f: Facts) -> tuple[bool, str | None]:
    """(most of the report does not add up, the note beside the first line)."""
    checks = [c for c in f.view.get('dq') or () if c.get('y') == f.i and c.get('src') != 'issuer']
    unsound = f.view.get('bad', {}).get(str(f.i)) or any(c['code'] in UNSOUND for c in checks)
    held, seen = [], set()
    for code, (name, key) in LINES.items():
        if f.refused(code) and name not in seen:
            seen.add(name)
            held.append((code, name, key))
    draft = bool(unsound) or sum(key for *_, key in held) >= 2
    if draft or len(_sides(f)) < 3:
        return True, 'Большая часть цифр за этот год не сходится. Анализ предварительный.' if draft else 'В отчёте мало строк для оценки. Анализ предварительный.'
    if not held:
        return False, None
    code, name, _ = next((h for h in held if h[2]), held[0])
    filed = f.refused(code).get('v')
    counted = next((c['args'].get('computed') for c in checks if SUMS.get(c['code']) == code and c.get('args')), None)
    part = 'stock' if code.startswith('F1') or code in ('A', 'L', 'E', 'DEP', 'NL') else 'flow'
    said = f'в отчёте указано {f.sum(filed, part=part)}' if _num(filed) else 'сумма в отчёте не читается'
    if _num(filed) and not _num(counted):
        said += ', с другими строками она не сходится'
    if _num(filed) and _num(counted):
        said += f', по его же строкам выходит {f.sum(counted, part=part)}'
    more = [n for c, n, _ in held if c != code]
    also = f' Не сходятся и строки: {_list(f"«{n}»" for n in more)}.' if more else ''
    return False, f'Осторожно со строкой «{name}»: {said}.{also} {"Эти суммы" if more else "Эта сумма"} в анализе не {"используются" if more else "используется"}.'


# ------------------------------------------------------------------ assessment
def _level(v, strong, weak, down=False):
    if v is None:
        return None
    if down:
        v, strong, weak = -v, -strong, -weak
    return 1 if v >= strong else -1 if v < weak else 0


def _profit(f):
    return f.line('NP' if f.bank else 'F2270')


def _sides(f: Facts) -> dict[str, tuple[int, str]]:
    """{side: (1 strong, 0 middle, −1 weak; how the text calls it)}. Sides whose figures are missing are left out."""
    r, out = f.ratio, {}

    def put(side, level, words):
        if level is not None:
            out[side] = (level, words)

    def told(k):
        return f.write(k, r(k))

    np, er = _profit(f), r('er')
    roe = r('roe')
    if roe is not None:
        # Twelve good months with a loss since January are not a strong side.
        put('profit', min(_level(roe, 15, 0), 0 if np is not None and np < 0 else 1), f"прибыльность (ROE {told('roe')})")
    elif np is not None:
        put('profit', 0 if np >= 0 else -1, f"чистый результат ({'прибыль' if np >= 0 else 'убыток'} {f.sum(abs(np))})")
    capital = {'bank': (15, 10), 'insurance': (40, 25), 'leasing': (25, 10), 'finance': (60, 20)}.get(f.family, (40, 20))
    # An exchange's balance holds the money of those who trade there: the share of its own says nothing.
    if er is not None and not (f.family == 'finance' and (f.view.get('template') or 'industry') == 'industry'):
        put('capital', _level(er, *capital), f"капитал ({told('er')} активов)")
    if f.family == 'bank':
        if r('cir') is not None:
            put('work', _level(r('cir'), 50, 65, True), f"экономность (расходы {told('cir')} доходов)")
        if r('npl') is not None:
            put('quality', _level(r('npl'), 3, 6, True), f"качество кредитов (проблемных {told('npl')})")
        ldr, liq = r('ldr'), r('liq')
        if ldr is not None and liq is not None:
            put('funding', 1 if ldr <= 100 and liq >= 15 else -1 if ldr > 200 or liq < 8 else 0, f"фондирование (кредиты {told('ldr')} депозитов)")
        return out
    if f.family == 'insurance':
        if r('comb') is not None:
            put('work', _level(r('comb'), 95, 100, True), f"страхование (комбинированный коэффициент {told('comb')})")
        if r('invr') is not None:
            put('reserves', _level(r('invr'), 1.25, 1), f"обеспечение резервов (вложения к резервам {told('invr')})")
        return out
    if f.family == 'leasing':
        if r('nlm') is not None:
            put('work', _level(r('nlm'), 10, 3), f"маржа портфеля ({told('nlm')})")
        if r('pdb') is not None:
            put('debt', -1 if r('pdb') < 1 or (r('lic') or 9) < 1 else 1 if r('pdb') >= 1.5 and (r('lic') or 0) >= 1.2 else 0, f"покрытие долга (портфель к долгу {told('pdb')})")
        elif f.debt() == 0:
            put('debt', 1, 'отсутствие долга')
        return out
    op, rev = f.line('F2100'), f.line('F2010')
    if f.family == 'finance':
        if op is not None:
            put('work', 1 if op > 0 and op > (f.year_ago('F2100') or 0) else 0 if op > 0 else -1, f"основная деятельность ({'прибыль' if op > 0 else 'убыток'} {f.sum(abs(op))})")
        if f.money() is not None and f.line('F1600'):
            put('cash', _level(_liquidity_level(f), 3, 2), f"запас денег (к краткосрочным обязательствам {f.write('cash', f.money() / f.line('F1600'))})")
        return out
    if op is not None and op < 0 and not rev:
        put('work', -1, f'основная деятельность (убыток {f.sum(abs(op))})')
    om = r('om') if r('om') is not None else op / rev * 100 if op is not None and rev else None
    if om is not None:
        put('work', 1 if om >= 10 else 0 if om > 0 else -1, f"основная деятельность (маржа {f.pct(om)})")
    debt, money = f.debt(), f.money()
    if debt is not None:
        ic, nde, word = r('ic'), r('nde'), _liquidity_level(f)
        if word == 0:
            level, words = -1, 'расчёты с кредиторами'
        elif not debt or (money is not None and debt <= money):
            level, words = 1, 'отсутствие чистого долга' if debt else 'работа без кредитов'
        elif ic is None:
            level, words = int(nde is not None and nde < 1.5), f'долг ({f.stock(debt)})'
        else:
            level, words = 1 if ic >= 4 and nde is not None and nde < 4 else 0 if ic >= 2 else -1, f"обслуживание долга (покрытие процентов {told('ic')})"
        put('debt', level, words)
    return out


def assess(f: Facts) -> str:
    levels = [level for level, _ in _sides(f).values()]
    strong, weak = levels.count(1), levels.count(-1)
    if weak >= 2 and strong < weak:
        return WORDS[0]
    level = _liquidity_level(f)
    return WORDS[1] if weak or strong < 2 else WORDS[2] if strong == 2 or (level is not None and level < 2) else WORDS[3]


def _liquidity_level(f: Facts) -> int | None:
    """0 критическая … 4 хорошая; None when the balance does not say."""
    if f.family == 'bank':
        ldr, liq = f.ratio('ldr'), f.ratio('liq')
        if ldr is None or liq is None:
            return None
        return next((n for n, (most, least) in ((4, (100, 20)), (3, (130, 15)), (2, (200, 10))) if ldr <= most and liq >= least), 1 if liq >= 5 else 0)
    if f.family == 'insurance':
        v = f.ratio('invr')
        return None if v is None else next((n for n, least in ((4, 1.5), (3, 1), (2, .75), (1, .4)) if v >= least), 0)
    current, short, money = f.line('F1390'), f.line('F1600'), f.money()
    if short is None or money is None:
        return None
    due = f.debt(SHORT_DEBT) or 0
    if short <= 0:
        return 4
    if f.family in ('leasing', 'finance') or current is None:
        v = money / short
        return 4 if v >= 1.5 else 3 if v >= 1 else 2 if v >= .4 or due <= money else 1 if v >= .05 else 0
    cover = current / short
    # Almost no money against loans that all fall due within the year.
    if cover < .5 or (money / short < .05 and due > money * 5 and cover < 1.2):
        return 0
    level = 4 if cover >= 2 and due <= money else 3 if cover >= 1.5 else 2 if cover >= 1 else 1
    return min(level, 2) if due > money * 2 else level


# ------------------------------------------------------------------ factors
def _place(f, k):
    """How many of the compared are behind, per cent; None without a comparison."""
    pp = (f.pool.get(k) or {}).get('pp') or {}
    return pp.get('gd') if f.ratio(k) is not None else None


def _versus(f, k, thought):
    """The evidence: the ratio beside the usual one."""
    v, usual = f.ratio(k), (f.pool.get(k) or {}).get('pmed')
    name = NAMES[k][0]
    words = {'N': name, 'n': name if name.isupper() else name[0].lower() + name[1:], 'p': f.over if k in TWELVE else '', 'v': f.write(k, v), 'peers': f.among}
    if _num(usual) and f.write(k, usual) != words['v']:
        return f.pick(BESIDE, thought).format(m=f.write(k, usual), **words)
    return f.pick(ALONE, thought).format(**words)


def _changed(f, k, thought):
    before = f.ratio(k, f.before_i) if f.before_i is not None else None
    if before is None or f.write(k, before) == f.write(k, f.ratio(k)):
        return None
    when = ('за ' if k in TWELVE else 'на конец ') + f.label(f'{f.year - 1} год' + ('' if k in TWELVE else 'а'))
    return f.pick(CHANGED, thought).format(When=_upper(when), when=when, b=f.write(k, before))


def _moved(f, name, now, ago, thought):
    """An amount of the period beside a year ago. Between a profit and a loss both sums stand, without a percentage."""
    p = f"за {f.span}"
    if now is None:
        return None
    if ago is None or ago == 0:
        return f'{name} {p} — {f.sum(now)}.' if now else None
    ago_key = f.keys[f.before_i] if not f.part and f.before_i is not None else f'asof:{f.year - 1}{f.end[4:]}' if f.part else str(f.year - 1)
    a, b = f.sum(now), f.sum(ago, ago_key)
    if now < 0 or ago < 0:
        kind = lambda v, s: ('прибыль ' if v >= 0 else 'убыток ') + s.lstrip('−')  # noqa: E731
        f.tell(a.lstrip('−')), f.tell(b.lstrip('−'))
        return f"{name.replace('ая прибыль', 'ый результат')} {p}: {kind(now, a)}, годом ранее — {kind(ago, b)}."
    change = (now / ago - 1) * 100
    forms = GREW if change >= 0 else FELL
    if abs(change) < .1:
        return f'{name} {p} — {a}, как и годом ранее.'
    form = forms[3] if change > 100 else f.pick(forms, thought)
    return form.format(N=name, p=p, v=a, b=b, d=f.pct(abs(change)))


def _turned(f, name, now, ago):
    """The same of a second amount, in one figure."""
    if now is None or not ago or now < 0 or ago < 0 or now / ago > 2:
        return None if not now else f"{name.replace('ая прибыль', 'ый результат') if now < 0 else name} за это время — {'убыток ' if now < 0 else ''}{f.sum(abs(now))}."
    change = (now / ago - 1) * 100
    return f"{name} за это время {'выросла' if change >= 0 else 'снизилась'} на {f.pct(abs(change))}." if abs(change) >= .1 else f'{name} за это время не изменилась.'


def _reasons(f, k) -> list[str]:
    """What stands behind a ratio, in the report's own amounts."""
    L, out = f.line, []
    if k == 'om' and L('F2010') and L('F2020'):
        out.append(f"Себестоимость забирает {f.pct(abs(L('F2020')) / L('F2010') * 100)} выручки.")
    if k == 'nde' and f.debt():
        out.append(f'Кредиты и займы на {f.day} — {f.stock(f.debt())}.')
    if k == 'ic' and L('F2180'):
        out.append(f"Расходы на проценты за {f.span} — {f.sum(abs(L('F2180')))}.")
    if k == 'er' and f.line('E' if f.bank else 'F1480'):
        out.append(f"Собственный капитал на {f.day} — {f.stock(L('E' if f.bank else 'F1480'))}.")
    if k == 'npl' and f.ratio('res') is not None:
        out.append(f"Резервы составляют {f.pct(f.ratio('res'))} кредитов.")
    if k == 'roe' and _profit(f) is not None:
        np = _profit(f)
        out.append(f"{'Чистая прибыль' if np >= 0 else 'Чистый убыток'} за {f.span} — {f.sum(abs(np))}.")
    if k == 'cir' and L('OPX'):
        out.append(f"Операционные расходы за {f.span} — {f.sum(abs(L('OPX')))}.")
    if k == 'ldr' and f.ratio('DEP'):
        out.append(f"Депозиты клиентов на {f.day} — {f.stock(f.ratio('DEP'))}.")
    if k == 'liq' and f.ratio('A'):
        out.append(f"Активы банка на {f.day} — {f.stock(f.ratio('A'))}.")
    if k == 'comb' and f.ratio('cinc') is not None:
        out.append(f"На выплаты и резервы уходит {f.pct(f.ratio('cinc'))} премий.")
    if k == 'invr' and L('F1030'):
        out.append(f"Долгосрочные вложения на {f.day} — {f.stock(L('F1030'))}.")
    if k in ('nlm', 'dte') and f.ratio('cod') is not None:
        out.append(f"Займы обходятся в {f.pct(f.ratio('cod'))} годовых.")
    if k in ('pdb', 'dte') and f.debt():
        out.append(f'Кредиты и займы на {f.day} — {f.stock(f.debt())}.')
    return out


def _source_of_growth(f):
    """(strong, sentence) when the pre-tax profit grew: sales or items outside them gave more than half."""
    codes = ('F2030', 'F2040', 'F2110', 'F2170', 'F2240')
    now, ago = ([read(c) for c in codes] for read in (f.line, f.year_ago))
    if f.family != 'enterprise' or None in now or None in ago or ago[4] <= 0:
        return None
    gross, period, income, costs, total = (a - b for a, b in zip(now, ago))
    if total <= ago[4] * .05:
        return None
    np, np_ago = f.line('F2270'), f.year_ago('F2270')
    if np is not None and np_ago is not None and np < np_ago:
        return None
    for strong, part, source in ((False, income + costs, 'финансовые статьи'), (True, gross + period, 'основная работа')):
        if part > total / 2:
            gave = f"из них {f.sum(part)} {'дала' if strong else 'дали'} {source}" if part <= total else f"{source} {'добавила' if strong else 'добавили'} {f.sum(part)}"
            return strong, f'Прибыль до налога за год выросла на {f.sum(total)}, {gave}.'
    return None


def _thoughts(f: Facts) -> list[dict]:
    """Everything the report says of the company, each with its side and weight."""
    out = []

    def add(key, strong, weight, *said, mild=False):
        said = [s for s in said if s]
        if said:
            out.append({'key': key, 'strong': strong, 'weight': weight, 'said': said, 'mild': mild})

    op = f.line('F2100')
    if not f.bank and not f.line('F1400') and not f.line('F2010'):
        return out  # a report nobody could read

    def no_debt():
        debt, money = f.debt(), f.money()
        if debt == 0:
            cash = () if money is None else (f'Деньги и краткосрочные вложения — {f.stock(money)}.' if money else 'Денег в балансе тоже нет.',)
            add('free', True, 1.2, 'Кредитов и займов в балансе нет.', *cash)
        elif debt is not None and money is not None and debt <= money:
            add('nodebt', True, 1.2, f'Деньги и краткосрочные вложения на {f.day} — {f.stock(money)}.', f'Кредиты и займы — {f.stock(debt)}.')

    for n, k in enumerate(FACTORS[f.family]):
        v = f.ratio(k)
        if v is None:
            if k == 'nde':
                no_debt()
            continue
        if k == 'er' and f.family == 'finance' and (f.view.get('template') or 'industry') == 'industry':
            add('er', False, .5, _versus(f, k, k), 'В балансе лежат и деньги участников торгов.', *_reasons(f, k)[:1])
            continue
        if k == 'ic' and f.debt() is not None and f.debt() <= (f.money() or 0):
            continue  # the loans are covered by cash: interest is not what presses
        if (k == 'nde' and v <= 0) or (k == 'dte' and v == 0):
            no_debt()
            continue
        if k == 'roe' and (_profit(f) or 0) < 0 < v:
            continue  # the loss since January is told instead
        level, place = _level(v, *LEVELS.get(f'{k}.{f.family}', LEVELS[k]), k in DOWN), _place(f, k)
        before = f.ratio(k, f.before_i) if f.before_i is not None else None
        moved = 0 if before is None else (before - v if k in DOWN else v - before)
        out_of_line = place is not None and (place >= 200 / 3 or place <= 100 / 3)
        strong = level > 0 if level else place >= 50 if place is not None else moved >= 0
        weight = 1 + 2 * abs(level) * .6 + (abs(place - 50) / 50 if out_of_line else 0) + min(.5, abs(moved) / max(abs(v), 1)) - n * .05
        if (level and place is not None and (place - 50) * level < 0) or not (level or out_of_line):
            weight -= .8  # good in itself and behind the others, or the reverse, or nothing special
        key = 'loss' if k == 'roe' and v < 0 else 'oploss' if k == 'om' and v < 0 else 'icnone' if k == 'ic' and v < 1 else 'eqneg' if k == 'er' and v < 0 else k
        why = [] if key == 'loss' else _reasons(f, k)
        add(key, strong, weight, _versus(f, k, k), _changed(f, k, k), *why, mild=not level and not strong)
    np, np_ago = _profit(f), f.year_ago('NP' if f.bank else 'F2270')
    growth = _source_of_growth(f)
    if growth:
        add('gain', growth[0], 2.6, growth[1], _turned(f, 'Чистая прибыль', np, np_ago))
    elif np is not None and not any(t['key'] == 'loss' for t in out):
        change = 0 if not np_ago or np_ago <= 0 else np / np_ago - 1
        said = _moved(f, 'Чистая прибыль' if np >= 0 or np_ago is not None else 'Чистый убыток', np if np_ago is not None else abs(np), np_ago, 'np')
        other = f"Чистый процентный доход за это время — {f.sum(_net_interest(f)[0])}." if f.bank and _net_interest(f)[0] else _turned(f, 'Операционная прибыль', op, f.year_ago('F2100'))
        if np < 0:
            add('loss', False, 3, said, other)
        elif np_ago:
            add('np', np >= np_ago, 1.2 + min(1.5, abs(change) * 1.5), said, other)
    if f.bank:
        loans, deposits = f.ratio('lg'), f.ratio('dg')
        if loans is not None and deposits is not None:
            verb = lambda v: 'выросли' if v >= 0 else 'снизились'  # noqa: E731
            add('grow', loans >= 0, 1 + min(1, abs(loans) / 40), f'Кредиты за год {verb(loans)} на {f.pct(abs(loans))}, депозиты {verb(deposits)} на {f.pct(abs(deposits))}.',
                f"Кредитный портфель на {f.day} — {f.stock(f.ratio('NL'))}." if f.ratio('NL') else None)
        return sorted(out, key=lambda t: -t['weight'])
    rev, rev_ago = f.line('F2010'), f.year_ago('F2010')
    if rev and rev_ago and f.family != 'leasing':
        name = {'insurance': 'Чистая страховая выручка', 'finance': 'Выручка'}.get(f.family, 'Выручка')
        add('rev', rev >= rev_ago, 1.1 + min(2, abs(rev / rev_ago - 1) * 2), _moved(f, name, rev, rev_ago, 'rev'), _turned(f, 'Операционная прибыль', op, f.year_ago('F2100')),
            f"Себестоимость забирает {f.pct(abs(f.line('F2020')) / rev * 100)} выручки." if f.line('F2020') else None)
    assets = f.line('F1400')
    if f.family == 'enterprise' and assets:
        cip, stock = f.line('F1100'), f.line('F1140')
        if cip and cip / assets > .25:
            add('cip', False, 1.6 + cip / assets, f'Капитальные вложения на {f.day} — {f.stock(cip)}.', f'Это {f.pct(cip / assets * 100)} всех активов.')
        if stock and rev and stock / (rev * 12 / f.months) > .6:
            add('stock', False, 1.7 + min(1, stock / rev / 5), f'Запасы на {f.day} — {f.stock(stock)}.', f'Выручка за {f.span} — {f.sum(rev)}.')
    owed = f.line('F1210')
    if f.family in ('enterprise', 'insurance') and assets and owed and owed / assets > .4:
        add('recv', False, 1.3 + owed / assets, f'Дебиторская задолженность на {f.day} — {f.stock(owed)}.', f'Это {f.pct(owed / assets * 100)} всех активов.')
    if f.family == 'leasing' and f.ratio('pgr') is not None and f.ratio('port') is not None:
        grown = f.ratio('pgr')
        add('pgr', grown >= 0, 1.2 + min(1, abs(grown) / 50), f"Портфель на {f.day} — {f.stock(f.ratio('port'))}.", f"С начала года он {'вырос' if grown >= 0 else 'снизился'} на {f.pct(abs(grown))}.")
    if f.family == 'finance':
        held, short = (f.line('F1030') or 0) + (f.line('F1370') or 0), f.line('F1600')
        if assets and held / assets > .4:
            add('inv', True, 1.3, f'Вложения на {f.day} — {f.stock(held)}.', f'Это {f.pct(held / assets * 100)} всех активов.')
        if f.money() is not None and short:
            add('cash', f.money() >= short, 1.25, f'Деньги и краткосрочные вложения на {f.day} — {f.stock(f.money())}.', f'Краткосрочные обязательства — {f.stock(short)}.')
    return sorted(out, key=lambda t: -t['weight'])


def _net_interest(f):
    now, ago = ((read('II'), read('IE')) for read in (f.line, f.year_ago))
    return tuple(None if None in x else x[0] - abs(x[1]) for x in (now, ago))


def _chosen(thoughts, most=5):
    """The weightiest, with the strong and the weak both heard when both exist."""
    kept = thoughts[:most]
    for side in (True, False):
        mine = [t for t in thoughts if t['strong'] is side]
        while sum(t['strong'] is side for t in kept) < min(2, len(mine)):
            spare = next(t for t in reversed(kept) if t['strong'] is not side)
            kept[kept.index(spare)] = next(t for t in mine if t not in kept)
    return sorted(kept, key=lambda t: -t['weight'])


def _paragraphs(f, thoughts, plain=False):
    out, used = [], set()
    for t in thoughts:
        theses, ends = (MILD[t['key']], MILD_ENDS) if t['mild'] else (GOOD if t['strong'] else BAD)[t['key']]
        said, count = [], 0
        for s in t['said']:
            n = len(f.figures_in(s))
            if s in used or said and count + n > 3:
                continue
            said, count = [*said, s], count + n
            used.add(s)
            if len(said) == 3:
                break
        if plain:
            out.append({'text': ' '.join(said)})
            continue
        if len(said) == 1:
            said.append(f.pick(NO_YEAR_AGO, t['key']) if f.before_i is None else f.pick(VIEWED, t['key']).format(day=f.day))
        out.append({'b': f.pick(theses, f"{t['key']}.b") + '.', 'text': ' '.join([*said, f.pick(ends, f"{t['key']}.so")])})
    return out


VIEWED = ('Это данные отчёта на {day}.', 'Расчёт сделан на {day}.', 'Состояние — на {day}.', 'Дата баланса — {day}.')


# ------------------------------------------------------------------ the sections
def _headline(f, thoughts):
    good, bad = ([t for t in thoughts if t['strong'] is side and t['key'] in heads] for side, heads in ((True, GOOD_HEAD), (False, BAD_HEAD)))
    rev, ago = f.line('F2010'), f.year_ago('F2010')
    fell = rev and ago and rev > 0 and ago / rev >= 2
    broke = not f.bank and f.family == 'enterprise' and _liquidity_level(f) == 0 and (f.money() or 0) < .05 * (f.line('F1600') or 0)
    said_bad = lambda t: f"{MILD[t['key']][0]}." if t['mild'] else BAD_HEAD[t['key']][1]  # noqa: E731
    tries = []
    if fell:
        first = f.pick(COLLAPSE, 'head').format(times=TIMES.get(round(ago / rev), 'более чем в десять раз'))
        tries.append(f"{first} {NO_CASH if broke else next((said_bad(t) for t in bad if t['key'] != 'rev'), '')}".strip())
    elif broke:
        tries.append(f"{said_bad(bad[0]) if bad else NOTHING_STRONG[0]} {NO_CASH}")
    if good:
        first = 'Производство прибыльное.' if good[0]['key'] == 'om' and f.sector == 'manufacturing' else f.pick(GOOD_HEAD[good[0]['key']], 'head')
        nouns = list(dict.fromkeys(BAD_HEAD[t['key']][0] for t in bad if not t['mild']))
        tries += [f'{first} Мешают {nouns[0]} и {other}.' for other in nouns[1:3]]
        tries += [f'{first} {said_bad(t)}' for t in bad[:3]] or [f"{first} {f.pick(NOTHING_WEAK, 'head')}"]
        tries.append(first)
    else:
        first = list(map(said_bad, bad))
        tries += [*(' '.join([first[0], x]) for x in first[1:3] if x != first[0]), ' '.join([*first[:1], f.pick(NOTHING_STRONG, 'head')])]
    return next((t for t in tries if t and len(t) <= HEADLINE_MOST), NOT_READY)


def _assessment(f, word):
    sides = _sides(f)
    said = []
    for level, forms in ((1, STRONG_SIDE), (-1, WEAK_SIDE), (0, MID_SIDE)):
        names = [words for lv, words in sides.values() if lv == level]
        if names:
            said.append(f.pick(forms, f'side{level}').format(x=_list(names), who=f.whose))
    now, ago, name = (*_net_interest(f), 'Чистый процентный доход') if f.bank else (f.line('F2010'), f.year_ago('F2010'), 'Выручка')
    if now and ago:
        said.append(_moved(f, name, now, ago, 'assess'))
    elif _profit(f) is not None:
        said.append(_moved(f, 'Чистая прибыль', _profit(f), f.year_ago('NP' if f.bank else 'F2270'), 'assess'))
    growth = _source_of_growth(f)
    if growth and not growth[0]:
        said.append('Большую часть прироста прибыли дали финансовые статьи.')
    return {'id': 'assessment', 'title': 'Оценка положения', 'word': word, 'paras': [{'text': ' '.join([*said, f.pick(VERDICT[word], 'verdict')])}]}


AHEAD = {True: (('Где {who} сильнее', 'В чём преимущество', 'Сильнее аналогов', 'Сравнение в пользу {whose}'), ('Это преимущество видно по отчётам.', 'Здесь запас больше, чем у них.', 'По этим показателям отставания нет.', 'Такой разрыв даёт опору.')),
         False: (('Где {who} слабее', 'В чём отставание', 'Слабее аналогов', 'Сравнение не в пользу {whose}'), ('Это отставание видно по отчётам.', 'Здесь запас меньше, чем у них.', 'Разрыв пока не закрыт.', 'По этим показателям нужен рост.'))}
PAIR = ('У {name} {n} — {p}, здесь — {v}.', '{N}: {name} — {p}, {who} — {v}.', '{N} у {name} — {p} против {v} здесь.', 'Здесь {n} — {v}, у {name} — {p}.')


def _among(f):
    """Named companies: the largest of the group and the nearest in size."""
    size = SIZE.get(f.family, 'as')
    mine = f.row.get(size)
    rows = {t: f.at[t] for t in f.peers if _num((f.at.get(t) or {}).get(size)) and f.at[t][size] > 0}
    if len(rows) < 2 or not _num(mine) or mine <= 0:
        return None
    first = max(rows, key=lambda t: rows[t][size])
    near = sorted((t for t in rows if t != first), key=lambda t: abs(math.log(rows[t][size] / mine)))
    paras = []
    for ahead in (False, True):
        said, used = [], set()
        for t in (first, *near[:4]):
            gaps = []
            for k in AMONG[f.family]:
                v, p = f.ratio(k), rows[t].get(k)
                if k in used or v is None or not _num(p) or f.write(k, v) == f.write(k, p):
                    continue
                if ((v < p) if k in DOWN else (v > p)) is ahead and min(abs(v), abs(p)) > 0 and not (ahead and v < 0):
                    gaps.append((abs(v - p) / max(abs(v), abs(p)), k, v, p))
            if not gaps or len(said) == 2:
                continue
            _, k, v, p = max(gaps)
            used.add(k)
            name = NAMES[k][0]
            form = f.pick(PAIR, f'pair{len(said)}{ahead}')
            company = f.label(display_name((f.issuers.get(t) or {}).get('name'), t))
            said.append(_upper(form.format(name=f'«{company}»' + (' (крупнейшая в сравнении)' if t == first and not f.bank else ' (крупнейший в сравнении)' if t == first else ''),
                                           N=name, n=name if name.isupper() else name[0].lower() + name[1:], p=f.write(k, p), v=f.write(k, v), who=f.who)))
        if said:
            thesis, ends = AHEAD[ahead]
            paras.append({'b': f.pick(thesis, f'ahead{ahead}').format(who=f.who, whose=f.whose) + '.', 'text': ' '.join([*said, f.pick(ends, f'ahead.so{ahead}')])})
    if not paras:
        return None
    note = None if f.narrow or f.family != 'enterprise' else 'Отрасль мала: сравнение со всеми предприятиями каталога.'
    return {'id': 'peers', 'title': 'Сравнение с аналогами', 'paras': paras, **({'note': note} if note else {})}


def _points(f, table):
    """Two measurable conditions; a level already passed gives way to the next one, or to another indicator."""
    out = []
    for k, way, levels, leads in table[f.family]:
        v = {'op': f.line('F2100'), 'np': _profit(f)}.get(k) if k in ('op', 'np') else f.ratio(k)
        if k == 'cr' and v is None and f.line('F1390') is not None and f.line('F1600'):
            v = f.line('F1390') / f.line('F1600')
        level = None if v is None else next((x for x in levels if (v < x if way > 0 else v > x)), None)
        if level is None or (k in ('op', 'np') and v >= 0 and way > 0):
            continue
        if isinstance(leads, tuple):
            leads = leads[level != levels[0]]
        name, many = NAMES[k]
        if k in ('op', 'np'):
            amount = f.sum(abs(v))
            out.append(f"Убыток сменится прибылью (сейчас минус {amount}). {_upper(leads)}." if way > 0 else f'Прибыль сменится убытком (сейчас прибыль {amount}). {_upper(leads)}.')
        else:
            verb = ('поднимутся выше' if many else 'поднимется выше') if way > 0 else ('опустятся ниже' if many else 'опустится ниже')
            out.append(f'{name} {verb} {f.write(k, level)} (сейчас {f.write(k, v)}). {_upper(leads)}.')
        if len(out) == 2:
            break
    return out


def _watch(f):
    lists = [{'title': f'Оценка {verb}, если:', 'items': items} for verb, items in (('ухудшится', _points(f, WORSE)), ('улучшится', _points(f, BETTER))) if items]
    following = {3: f'2 квартал {f.year} года', 6: f'3 квартал {f.year} года', 9: f'4 квартал и весь {f.year} год'}.get(f.months, f'1 квартал {f.year + 1} года')
    return {'id': 'watch', 'title': 'Что изменит оценку', 'lists': lists, 'note': f'Условия проверяются в каждом квартальном отчёте. Следующий: за {f.label(following)}.'} if lists else None


def _liquidity(f):
    level, r, L = _liquidity_level(f), f.ratio, f.line
    if level is None:
        return None
    word, said = LIQUIDITY[level], []
    if f.family == 'bank':
        said.append(f"Кредиты составляют {f.pct(r('ldr'))} депозитов клиентов.")
        ago = r('liq', f.before_i) if f.before_i is not None else None
        said.append(f"Ликвидные активы — {f.pct(r('liq'))} всех активов" + (f", на конец {f.label(f'{f.year - 1} года')} было {f.pct(ago)}." if ago is not None and f.pct(ago) != f.pct(r('liq')) else '.'))
        if r('dsh') is not None:
            said.append(f"Депозиты дают {f.pct(r('dsh'))} обязательств банка.")
    elif f.family == 'insurance':
        said.append(f"Вложения покрывают страховые резервы в {f.write('invr', r('invr'))} раза.")
        if L('F1320') is not None:
            said.append(f"Денег на {f.day} — {f.stock(L('F1320'))}.")
        if L('F1210') and L('F1400'):
            said.append(f"Ещё {f.pct(L('F1210') / L('F1400') * 100)} активов — долги клиентов и партнёров.")
    else:
        short, due, debt = L('F1600'), f.debt(SHORT_DEBT), f.debt()
        if f.family == 'enterprise' and L('F1390') is not None and short > 0:
            said.append(f"Оборотные активы к краткосрочным обязательствам — {f.write('cr', L('F1390') / short)}.")
        else:
            said.append(f'Краткосрочные обязательства на {f.day} — {f.stock(short)}.')
        money = f'деньги и краткосрочные вложения — {f.stock(f.money())}' if f.money() else 'денег в балансе нет'
        if due:
            part = (f.money() or 0) / due
            said.append(f'Кредиты к погашению за год — {f.stock(due)}, {money}' + (f', это {f.pct(part * 100)} этой суммы.' if part < 1 else '.'))
        else:
            said.append(f'{_upper(money)}{"" if due is None else ", кредитов к погашению за год нет" if f.money() else ", краткосрочных кредитов тоже"}.')
        if debt and due is not None:
            said.append('Все кредиты и займы долгосрочные.' if not due else f'Долгосрочная часть — {f.pct((debt - due) / debt * 100)} всех кредитов и займов.' if debt > due else f'Все кредиты и займы, {f.stock(debt)}, нужно погасить или продлить за год.')
    title = {'bank': 'Фондирование и ликвидность', 'insurance': 'Ликвидность и вложения'}.get(f.family, 'Ликвидность и структура долга')
    return {'id': 'liquidity', 'title': title, 'word': word, 'paras': [{'text': ' '.join([*said, f.pick(LIQUIDITY_END[word], 'liquidity')])}]}


YEARS = {'enterprise': (('Выручка', 'rev'), ('Операционная маржа', 'om'), ('Капитал к активам', 'er')), 'bank': (('Кредиты', 'NL'), ('ROE', 'roe'), ('Проблемные кредиты', 'npl'), ('Кредиты к депозитам', 'ldr')),
         'insurance': (('Выручка', 'rev'), ('Чистая прибыль', 'np'), ('Капитал к активам', 'er')), 'leasing': (('Выручка', 'rev'), ('Чистая прибыль', 'np'), ('Капитал к активам', 'er')),
         'finance': (('Выручка', 'rev'), ('Чистая прибыль', 'np'), ('Капитал к активам', 'er'))}


def _years(f):
    """Three last whole years and the last twelve months."""
    last = f.i if not f.part else f.before_i
    shown = [i for i in range(len(f.keys)) if last is not None and i <= last and ':' not in f.keys[i]][-3 if f.part else -4:]
    rows = []
    for i in [*shown, *([f.i] if f.part else [])]:
        twelve = i == f.i and f.part
        cells = []
        for _, k in YEARS[f.family]:
            v = f.ratio(k) if i == f.i else f.ratio(k, i)
            code = {'rev': 'F2010', 'np': 'F2270', 'NL': 'NL'}.get(k)
            filed = (f.refused(code, i) or {}).get('v') if code and v is None else None
            v = filed if _num(filed) else v
            # Twelve months are not the amount of the unfinished year: without them the cell stays empty.
            key = f.keys[i] if not twelve or k == 'NL' else f'ttm:{f.end}'
            text = f.write(k, v) if v is not None and k in PERCENT else f.cell(v, key, 'stock' if k == 'NL' else 'flow')
            cells.append(text + (' ⚠' if _num(filed) else ''))
        rows.append([f.label('12 месяцев') if twelve else f.label(f.keys[i]), *cells])
    rows = [r for r in rows if set(r[1:]) != {'—'}]
    note = f"12 месяцев — по {f.day}." if f.part else None
    return {'id': 'years', 'title': 'По годам', 'table': {'head': ['Год', *(n if k in PERCENT else f'{n}, {f.currency}' for n, k in YEARS[f.family])], 'rows': rows}, **({'note': note} if note and rows and rows[-1][0] == '12 месяцев' else {})} if len(rows) > 1 else None


def _quarter_keys(f, back=4):
    year, n, out = f.year, f.months // 3, []
    for _ in range(back):
        out.append(f"{year}-{('03-31', '06-30', '09-30', '12-31')[n - 1]}")
        year, n = (year, n - 1) if n > 1 else (year - 1, 4)
    return out


def _quarter_name(f, key):
    return f.label(f'{int(key[5:7]) // 3} кв. {key[:4]}')


def _quarters(f):
    """Four last quarters of a company that files them; a bank's are on its own tabs."""
    if f.bank or not f.part:
        return None
    keys, rows = _quarter_keys(f), []
    company = f.family == 'enterprise'
    head = ['Квартал', *(f'{n}, {f.currency}' for n in (('Выручка', 'Операционная прибыль', 'Кредиты и займы') if company else ('Выручка', 'Чистая прибыль', 'Собственный капитал'))),
            *(['Прибыль к процентам за год'] if company else [])]
    for n, key in enumerate(keys):
        flow = lambda code, key=key: f.cell(f.quarter(code, key), f'q:{key}')  # noqa: E731
        balance = f.quarter('F1400', key) is not None
        if company:
            debt = sum(f.quarter(c, key) or 0 for c in DEBT) if balance else None
            year = _quarter_keys(f, n + 4)[n:]
            op, interest, revenue = (f.year_of(c, year) for c in ('F2100', 'F2180', 'F2010'))
            paid = interest is not None and interest < 0 and -interest >= LEAST_INTEREST * (revenue or 0)
            cover = op / -interest if paid and op is not None else None
            # The latest one is the page's own ratio.
            cover = f.ratio('ic') if n == 0 and f.ratio('ic') is not None else cover
            cells = [flow('F2010'), flow('F2100'), f.cell(debt, f'q:{key}', 'stock'), '—' if cover is None else f.write('ic', cover)]
        else:
            cells = [flow('F2010'), flow('F2270'), f.cell(f.quarter('F1480', key), f'q:{key}', 'stock')]
        rows.append([_quarter_name(f, key), *cells])
    rows = [r for r in reversed(rows) if set(r[1:]) != {'—'}]
    return {'id': 'quarters', 'title': 'По кварталам', 'table': {'head': head, 'rows': rows}} if len(rows) > 1 else None


def _quarter_change(f):
    """«Что изменилось за квартал»: against the same quarter a year ago, then the quarter before."""
    if f.bank or not f.part:
        return None
    key, previous = _quarter_keys(f, 2)
    ago, said = f'{f.year - 1}{key[4:]}', []
    name = f.label(f'{int(key[5:7]) // 3} квартал {f.year} года')
    for title, code in (('Выручка', 'F2010'), ('Чистая прибыль', 'F2270') if f.family != 'enterprise' else ('Операционная прибыль', 'F2100'), ('Чистая прибыль', 'F2270')):
        now, then = f.quarter(code, key), f.quarter(code, ago)
        if now is None or not (now or then) or any(s.startswith(title) for s in said):
            continue
        a = f.sum(now, f'q:{key}')
        if then is None:
            said.append(f'{title} за {name} — {a}.')
        elif now < 0 or then < 0 or not then:
            b = f.sum(then, f'q:{ago}')
            f.tell(a.lstrip('−')), f.tell(b.lstrip('−'))
            kind = lambda v, s: ('' if code == 'F2010' else 'прибыль ' if v >= 0 else 'убыток ') + s.lstrip('−')  # noqa: E731
            said.append(f"{title.replace('ая прибыль', 'ый результат')} за {name}: {kind(now, a)}, год назад — {kind(then, b)}.")
        else:
            change = (now / then - 1) * 100
            said.append(f"{title} за {name} — {a}, год назад было {f.sum(then, f'q:{ago}')}." if abs(change) > 100 or abs(change) < .1 else f"{title} за {name} — {a}, на {f.pct(abs(change))} {'больше' if change > 0 else 'меньше'}, чем год назад.")
    now, then = f.quarter('F2010', key), f.quarter('F2010', previous)
    if said and now and then and now > 0 and then > 0 and abs(now / then - 1) >= .001:
        change = (now / then - 1) * 100
        said.append(f"К предыдущему кварталу выручка {'выросла' if change > 0 else 'снизилась'} на {f.pct(abs(change))}." if abs(change) <= 100 else f"В предыдущем квартале выручка была {f.sum(then, f'q:{previous}')}.")
    return {'id': 'quarter', 'title': 'Что изменилось за квартал', 'paras': [{'text': ' '.join(said)}]} if said else None


def _about(f):
    said = []
    industry = {'bank': 'банки', 'insurance': 'страхование', 'leasing': 'лизинг'}.get(f.family) or SECTORS.get(f.sector)
    if industry:
        said.append(f'Отрасль: {industry}.')
    assets = f.line('A' if f.bank else 'F1400')
    if assets:
        said.append(f'Активы на {f.day} — {f.stock(assets)}.')
    now = f.own[f.i] if f.i < len(f.own) and f.own[f.i] else {}
    place, share = now.get('place'), (now.get('v') or {}).get('msa')
    if f.bank and place and all(map(_num, place)):
        said.append(f'По активам банк {f.tell(str(place[0]))}-й из {f.tell(str(place[1]))}' + (f', доля — {f.pct(share)}.' if _num(share) else '.'))
    elif not f.bank and assets:
        sizes = [r['as'] for t, r in f.at.items() if t != f.ticker and t in f.peers and _num(r.get('as'))]
        if len(sizes) >= 3:
            said.append(f'По активам — {f.tell(str(1 + sum(s > assets for s in sizes)))}-е место из {f.tell(str(len(sizes) + 1))} среди {f.among}.')
    said.append(f"{'Тикеры' if len(f.tickers) > 1 else 'Тикер'}: {', '.join(map(f.label, f.tickers))}.")
    return {'id': 'about', 'title': 'О компании' if not f.bank else 'О банке', 'paras': [{'text': ' '.join(said)}]}


# ------------------------------------------------------------------ the whole
def _compose(f: Facts, plain: bool) -> dict:
    draft, caution = _doubt(f)
    thoughts = _chosen(_thoughts(f), 3 if draft else 5)
    word = None if draft else assess(f)
    factors = {'id': 'factors', 'title': 'Ключевые факторы', 'paras': _paragraphs(f, thoughts, plain)} if thoughts else None
    if draft:
        sections = [factors, _years(f), _about(f)]
        headline = f"{f.pick(GOOD_HEAD[thoughts[0]['key']], 'head') if thoughts[0]['strong'] else BAD_HEAD[thoughts[0]['key']][1]} Отчёт нужно уточнить." if thoughts else NOT_READY
    else:
        sections = [_quarter_change(f), _assessment(f, word), factors, _among(f), _watch(f), _liquidity(f), _years(f), _quarters(f), _about(f)]
        headline = _headline(f, thoughts)
    return {'headline': headline, 'caution': caution, 'draft': draft, 'word': word, 'sections': [s for s in sections if s]}


def texts(answer: dict) -> list[str]:
    """Every sentence-bearing text of an answer."""
    out = [answer['headline'], answer.get('caution') or '']
    for s in answer['sections']:
        out += [s.get('note') or '', *(f"{p.get('b', '')} {p['text']}".strip() for p in s.get('paras') or ()), *(i for x in s.get('lists') or () for i in x['items']),
                *(c for row in (s.get('table') or {}).get('rows') or () for c in row)]
    return [t for t in out if t]


def problems(answer: dict, f: Facts) -> list[str]:
    """Why this text may not be shown: a figure no fact stands behind, a word the figures do not give, a headline too long, or a voice that is not ours."""
    known = {n for s in f.told for n in NUMBER.findall(s)}
    out = [f'figure {n} of nothing: {t}' for t in texts(answer) for n in f.figures_in(t) if n not in known]
    if answer['word'] != (None if answer['draft'] else assess(f)):
        out.append('the word is not what the figures give')
    if len(answer['headline']) > HEADLINE_MOST:
        out.append('headline too long')
    out += [f'not our voice: {t}' for t in texts(answer) if BANNED.search(t)]
    starts = [p['b'] for s in answer['sections'] for p in s.get('paras') or () if p.get('b')]
    return [*out, *(['two paragraphs start alike'] if len(starts) != len(set(starts)) else [])]


def build(ticker: str, view: dict, compared: dict | None, quarters: dict | None = None, tickers=(), rates=None) -> dict:
    """The analysis of the latest report. `view` with its checks (`dq`), amounts in
    soums; `rates(keys)` turns them into dollars, and nothing else of the text."""
    if not view.get('supported'):
        return {'ok': True, 'supported': False}
    f = Facts(ticker, view, compared, quarters, tickers, rates)
    answer = None
    for plain in (False, True):
        made = _compose(f, plain)
        wrong = problems(made, f)
        if not wrong:
            answer = made
            break
        logger.warning('analysis of %s, %s: %s', ticker, 'plain' if plain else 'full', '; '.join(wrong[:3]))
    if answer is None:  # the figures alone
        answer = {'headline': NOT_READY, 'caution': 'Большая часть цифр за этот год не сходится. Анализ предварительный.', 'draft': True, 'word': None, 'sections': [s for s in (_years(f), _about(f)) if s]}
    for s in answer['sections']:
        for p in s.get('paras') or ():
            p['text'] = p['text'].replace('— −', '— минус ')
    when = f'{f.span.rsplit(" ", 1)[0]}' if f.part else f.span
    return {'ok': True, 'supported': True, 'ticker': ticker, 'ccy': 'USD' if rates else 'UZS', 'period': f.i, 'key': f.keys[f.i], 'year': f.year,
            'line': f'Анализ · отчёт за {when} · НСБУ', **answer, 'signature': SIGNATURE + (' Темпы роста посчитаны в сумах.' if rates else '')}
