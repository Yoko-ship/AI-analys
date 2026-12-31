"""One issuer's page as the catalogue shows it: every figure, every period.

`statement_view` turns an issuer's merged statement lines into what the tabs
draw — indicator history, validated bank balance, the profit «Мост» and
«Поток», balance structure with share changes and data-quality checks — so
that the page only formats (ТЗ §10.7). Labels are the page's Russian source
strings; the page translates them.

Amounts are millions of the requested currency. In dollars a profit and loss
figure uses the period's average CBU rate and a balance figure the rate on
its date (`usd_rates.period_rates`); percentages and multiples are always
computed in sum, before any conversion.
"""
from __future__ import annotations

from datetime import date
from typing import Any

from financial_columns.as_filed import SHOWN
from server.catalog import issuer_model as m, issuer_twelve

# Industrial lines of the page's statement tables (form 2, then form 1).
PL_ROWS = ('F2010', 'F2020', 'F2030', 'F2040', 'F2050', 'F2060', 'F2070', 'F2090', 'F2100', 'F2110', 'F2130', 'F2180',
           'F2240', 'F2250', 'F2270')
BANK_FLOW_CODES = frozenset({'II', 'IL', 'IE', 'PR', 'NI', 'NE', 'FXI', 'FXE', 'OPX', 'PBT', 'NP'})
ASSET_PARTS = (('Основные средства', ('F1012',)), ('Нематериальные', ('F1022',)), ('Инвестиции', ('F1030', 'F1370')),
               ('Капвложения', ('F1100',)), ('Запасы', ('F1140',)), ('Дебиторка', ('F1210',)), ('Деньги', ('F1320',)))
LIAB_PARTS = (('Собственный капитал', 'F1480'), ('Долгосрочные обязательства', 'F1490'), ('Краткосрочные обязательства', 'F1600'))
# Money fields of an indicator row: flows use the period rate, stocks the balance-date rate.
HIST_FLOW = frozenset({'rev', 'gp', 'op', 'np', 'ebitda', 'NP'})
HIST_STOCK = frozenset({'eq', 'as', 'A', 'NL', 'DEP', 'E'})
CHECKED_STOCK = frozenset({'A', 'L', 'E', 'NL', 'GL', 'IEA', 'DEP', 'RES'})
CHECKED_FLOW = frozenset({'NII', 'NI', 'NE', 'FX'})
DQ_FLOW_ARGS = {'gross_profit', 'operating_profit', 'net_profit'}
# Amounts of the auditor's findings: profit and loss figures.
AUDIT_FLOW_ARGS = frozenset({'gross_profit', 'net_income', 'revenue', 'annual_revenue', 'scaled'})
# What the page words of an auditor's finding, beside its period.
AUDIT_ARGS = ('gross_profit', 'net_income', 'revenue', 'annual_revenue', 'scaled', 'months', 'age_months', 'limit', 'first')
# The balance checks whose ✕ is the auditor's FIN-01 on the page: the period's
# balance does not add up, or has no total to add up.
BALANCE_ERRORS = frozenset({'bank_balance_gap', 'balance_gap', 'bank_balance_total_missing', 'balance_total_missing',
                            'balance_filings_differ', 'balance_filing_unsound', 'balance_refuted', 'noncurrent_above_total'})


def is_flow(kind, code) -> bool:
    return code in BANK_FLOW_CODES if kind == 'bank' else code.startswith('F2')


# ------------------------------------------------------------------ «Мост»
def bridge(steps, base) -> dict[str, Any]:
    """Waterfall rows: totals restart from zero, steps add to the running sum;
    `share` is the row against `base` (revenue, or a bank's total income)."""
    cum, segs = 0.0, []
    for label, v, kind, *rest in steps:
        if v is None:
            continue
        if kind == 'tot':
            a, b, cum = 0.0, v, v
        else:
            a, b = cum, cum + v
            cum = b
        sub = [{'l': n, 'v': x} for n, x in (rest[0] if rest else []) if m._truthy(x)]
        segs.append({'l': label, 'v': v, 'k': kind, 'sub': sub, 'a': min(a, b), 'b': max(a, b),
                     'share': v / base * 100 if m._truthy(base) else None})
    lo = min([0.0, *[s['a'] for s in segs]])
    hi = max([1e-9, *[s['b'] for s in segs]])
    return {'segs': segs, 'lo': lo, 'hi': hi}


# ------------------------------------------------------------------ «Поток»
def flow(chain, raw_steps) -> dict[str, Any]:
    """Sankey nodes and side flows. An unexplained difference above 0.3% of the
    first node is drawn as «Прочие расходы/доходы» (`rest`); a loss on any node,
    or one-off income larger than the result, makes the flow unreadable. A node
    without an amount is not a loss: it is named (`missing`)."""
    if any(v is not None and v <= 0 for _, v in chain):
        return {'error': 'loss'}
    missing = [name for name, v in chain if v is None]
    if missing:
        return {'error': 'missing', 'lines': missing}
    steps = []
    for k, step in enumerate(raw_steps):
        ins = [{'l': n, 'v': v, 'rest': False} for n, v in step['ins'] if m._gt(v, 0)]
        outs = [{'l': n, 'v': v, 'rest': False} for n, v in step['outs'] if m._gt(v, 0)]
        d = chain[k][1] + sum(x['v'] for x in ins) - sum(x['v'] for x in outs) - chain[k + 1][1]
        if abs(d) > chain[0][1] * 0.003:
            (outs if d > 0 else ins).append({'l': 'Прочие расходы' if d > 0 else 'Прочие доходы', 'v': abs(d), 'rest': True})
        steps.append({'ins': ins, 'outs': outs})
    if any(chain[k + 1][1] - sum(x['v'] for x in s['ins']) < 0 for k, s in enumerate(steps)):
        return {'error': 'oneoff'}
    first = chain[0][1]
    return {'chain': [{'l': n, 'v': v, 'share': v / first * 100} for n, v in chain], 'steps': steps}


def _abs0(v):
    return 0 if v is None else abs(v)


def _neg(v):
    return None if v is None else -v


def _line_of(co: m.Issuer, code) -> tuple[str, str]:
    """(form, line) of a page code: BANK_PL 4е for NI, F2 010 for F2010."""
    if co.kind == 'bank':
        form, _, line = m.BANK_LINES[code].partition(':')
        return form, line
    return code[:2], code[2:]


def _withheld(co: m.Issuer, i, base, parts) -> dict[str, Any] | None:
    """«Мост» and «Поток» both start from one total (revenue, a bank's total
    income); without it neither adds up, so neither is drawn. The lines it is
    made of that the period lacks are named instead, with the amount the
    statement layer refuted and its reason (`co.w`, `co.wr`) when it refuted
    one (MCBA 9 мес. 2026: line 4е filed 226 against 843 of its own lines)."""
    if base is not None:
        return None
    lines = []
    for code, value in parts:
        if value is None:
            form, line = _line_of(co, code)
            lines.append({'code': code, 'form': form, 'line': line,
                          'filed': (co.w.get(code) or [None] * co.grid['n'])[i],
                          'reason': (co.wr.get(code) or [None] * co.grid['n'])[i]})
    return {'bridge': None, 'flow': {'error': 'withheld'}, 'withheld': lines}


def industry_pl(co: m.Issuer, i) -> dict[str, Any]:
    def g(code):
        return co.g(code, i)

    r, gp, op, pbt, np_ = g('F2010'), g('F2030'), g('F2100'), g('F2240'), g('F2270')
    withheld = _withheld(co, i, r, [('F2010', r)])
    if withheld:
        return withheld
    steps = [('Выручка', r, 'tot'), ('Себестоимость', g('F2020'), 'd'), ('Валовая прибыль', gp, 'tot'),
             ('Расходы периода', g('F2040'), 'd', [('сбыт', g('F2050')), ('управление', g('F2060')), ('прочие', g('F2070'))]),
             ('Прочие доходы', g('F2090'), 'd'), ('Операционная прибыль', op, 'tot'),
             ('Финансовые доходы и расходы', pbt - op if pbt is not None and op is not None else None, 'd',
              [('доходы', g('F2110')), ('проценты к уплате', g('F2180'))]),
             ('Прибыль до налога', pbt, 'tot'), ('Налог на прибыль', g('F2250'), 'd'), ('Чистая прибыль', np_, 'tot')]
    chain = [('Выручка', r), ('Валовая прибыль', gp), ('Операционная прибыль', op), ('Прибыль до налога', pbt), ('Чистая прибыль', np_)]
    raw = [{'ins': [], 'outs': [('Себестоимость', _abs0(g('F2020')))]},
           {'ins': [('Прочие опер. доходы', g('F2090'))], 'outs': [('Расходы периода', _abs0(g('F2040')))]},
           {'ins': [('Финансовые доходы', g('F2110'))], 'outs': [('Финансовые расходы', _abs0(g('F2180')))]},
           {'ins': [], 'outs': [('Налог на прибыль', _abs0(g('F2250')))]}]
    return {'bridge': bridge(steps, r), 'flow': _refuted(co, i, flow(chain, raw), 'F2030', 'F2100', 'F2240', 'F2270')}


def _refuted(co: m.Issuer, i, f, *codes) -> dict[str, Any]:
    """A flow that lacks a node (`flow`): whether its line was filed, but the
    report's own lines contradict it."""
    if f.get('error') == 'missing' and any(co.refusal(code, i) in SHOWN for code in codes):
        f['refuted'] = True
    return f


def bank_pl(co: m.Issuer, i) -> dict[str, Any]:
    """A bank's year from its total income (interest plus non-interest income),
    the base of every share, down to net profit: the total every page shows
    (`financial_columns.bank_income`)."""
    from financial_columns import bank_income
    checked = m.bank_checked(co)[i]

    def g(code):
        return checked[code] if code in ('NII', 'NI', 'NE') else co.g(code, i)

    ii, ni, nii, pbt, np_ = g('II'), g('NI'), g('NII'), g('PBT'), g('NP')
    total = bank_income.total_income(interest=ii, noninterest=ni)
    withheld = _withheld(co, i, total, [('II', ii), ('NI', ni)])
    if withheld:
        return withheld
    noi = nii + ni - (g('NE') or 0) if nii is not None and ni is not None else None
    core = noi - (g('PR') or 0) - (g('OPX') or 0) if noi is not None else None
    other = pbt - core if pbt is not None and core is not None and abs(pbt - core) > abs(pbt) * 0.02 else None
    tax = np_ - pbt if pbt is not None and np_ is not None else None
    steps = [('Совокупный доход', total, 'tot', [('процентные', ii), ('непроцентные', ni)]),
             ('Процентные расходы', _neg(g('IE')), 'd'), ('Непроцентные расходы', _neg(g('NE')), 'd'),
             ('Чистый операционный доход', noi, 'tot'),
             ('Резервы на возможные потери', _neg(g('PR')), 'd'), ('Операционные расходы', _neg(g('OPX')), 'd'), ('Прочее', other, 'd'),
             ('Прибыль до налога', pbt, 'tot'), ('Налог на прибыль', tax, 'd'), ('Чистая прибыль', np_, 'tot')]
    chain = [('Совокупный доход', total), ('Чистый операционный доход', noi), ('Прибыль до налога', pbt), ('Чистая прибыль', np_)]
    raw = [{'ins': [], 'outs': [('Процентные расходы', g('IE')), ('Непроцентные расходы', g('NE'))]},
           {'ins': [], 'outs': [('Резервы', g('PR')), ('Операционные расходы', g('OPX'))]},
           {'ins': [], 'outs': [('Налог на прибыль', _neg(tax))]}]
    f = _refuted(co, i, flow(chain, raw), 'IE', 'PBT', 'NP')
    if 'error' not in f:
        # What the total income is made of, drawn left of its node.
        f['src'] = [{'l': n, 'v': v, 'share': v / total * 100} for n, v in (('Процентные доходы', ii), ('Непроцентные доходы', ni)) if m._gt(v, 0)]
    return {'bridge': bridge(steps, total), 'flow': f}


# ------------------------------------------------------- balance structure
def _shares(total, parts, before=None):
    """Parts with their share of `total` and the share change since `before`."""
    out = []
    for name, v in parts:
        share = v / total * 100 if m._truthy(total) else None
        dd = None
        if before is not None:
            prior = next((p for p in before['parts'] if p['l'] == name), None)
            if prior is not None and prior['share'] is not None and share is not None:
                dd = share - prior['share']
        out.append({'l': name, 'v': v, 'share': share, 'dd': dd})
    return {'total': total, 'parts': out}


def industry_parts(co: m.Issuer, j):
    def g(code):
        return co.g(code, j) or 0

    a = co.g('F1400', j)
    parts = [(n, sum(g(k) for k in ks)) for n, ks in ASSET_PARTS]
    parts.append(('Прочее', max(0, (a or 0) - sum(v for _, v in parts))))
    total = co.g('F1770', j)
    # Form 1's liabilities are its long-term and current sections. Many
    # filings leave the long-term line empty (ABKZ 2020–2024): it is then
    # what the total leaves after the current one.
    long_term = co.g('F1490', j)
    if long_term is None and total is not None and co.g('F1600', j) is not None:
        long_term = max(0, total - g('F1600'))
    liab = [(n, (long_term or 0) if k == 'F1490' else g(k)) for n, k in LIAB_PARTS]
    # Liabilities outside both sections (an insurer's net insurance reserves,
    # or sections that do not add up to the total) stay in the structure.
    other = (total or 0) - (long_term or 0) - g('F1600')
    if other > abs(total or 0) * 0.005:
        liab.append(('Прочие обязательства', other))
    return (a, parts), (sum(v for _, v in liab), liab)


def bank_parts(co: m.Issuer, j):
    checked = m.bank_checked(co)[j]

    def g(code):
        return co.g(code, j) or 0

    a = checked['A']
    parts = [('Кредиты', checked['NL'] or 0)] + [(label, g(code)) for label, code in (('Касса', 'CASH'), ('Средства в ЦБ', 'CBU'), ('Другие банки', 'IB'))
                                                if co.g(code, j) is not None] + [
             ('Ценные бумаги', m.bank_securities(co, j) or 0), ('Инвестиции', m.bank_investments(co, j) or 0), ('РЕПО', g('REPO'))]
    # Every bank files cash, the CBU and other banks; one the statement layer could
    # not read (BRBN 2024 filed one amount on lines 2 and 3) is not a nought, and
    # the remainder says it holds it.
    unread = any(co.g(code, j) is None for code in ('CASH', 'CBU', 'IB')) or checked['NL'] is None
    parts.append(('Прочее и непрочитанные строки' if unread else 'Прочее', max(0, (a or 0) - sum(v for _, v in parts))))
    dd = checked['DD']
    liab = ([('Депозиты до востребования', dd['d']), ('Сберегательные депозиты', dd['s']), ('Срочные депозиты', dd['t'])] if dd
            else [('Депозиты клиентов', checked['DEP'] or 0)])
    liab += [('Привлечённые кредиты', g('BOR')), ('Другие банки', g('DUE')), ('Субординированный долг', g('SUB'))]
    liab.append(('Прочие обязательства', max(0, (checked['L'] or 0) - sum(v for _, v in liab))))
    liab.append(('Собственный капитал', checked['E']))
    return (a, parts), (sum(v or 0 for _, v in liab), liab)


def balance_view(co: m.Issuer) -> dict[str, Any]:
    """Per period: assets and funding structure with share changes since the
    first sound balance (`from`); None where the balance cannot be used."""
    n = co.grid['n']
    if co.kind == 'bank':
        checked = m.bank_checked(co)
        ok = [checked[j]['bal'] for j in range(n)]
        parts_of = bank_parts
    else:
        ok = [m._truthy(co.g('F1400', j)) and not m.bad_bal(co, j) for j in range(n)]
        parts_of = industry_parts
    first = next((j for j in range(n) if ok[j]), None)
    base = None
    if first is not None:
        (a0, p0), (l0, q0) = parts_of(co, first)
        base = (_shares(a0, p0), _shares(l0, q0))
    out = []
    for j in range(n):
        if not ok[j]:
            out.append(None)
            continue
        (a, p), (lt, q) = parts_of(co, j)
        before = base if j != first else (None, None)
        row = {'assets': _shares(a, p, before[0]), 'funding': _shares(lt, q, before[1])}
        if co.kind == 'bank':
            iea, total = m.bank_checked(co)[j]['IEA'], m.bank_checked(co)[j]['A']
            row['iea'] = iea
            row['iea_share'] = iea / total * 100 if m._truthy(iea) and m._truthy(total) else None
        out.append(row)
    return {'from': first, 'periods': out}


# ------------------------------------------------------- the auditor's warnings
def _today() -> date:
    return date.today()


def audit_findings(co: m.Issuer, dq: list[dict[str, Any]], today: date | None = None) -> list[dict[str, Any]]:
    """What the site auditor finds on this page's own lines, each in a column
    of the «Качество данных» table: {rule, lvl, y, args}.

    FIN-01 is the table's own balance check: a period whose balance it marks
    ✕. The other rules that judge statement periods (audit.checks.
    STATEMENT_RULES) run on the very periods the table judges, when the page
    is built — not read from the last audit run, whose figures can lag the
    table. A finding of a period the table does not show is left out, and so is
    every other rule of the run: they read data the table does not (the
    indicator feed, the board, the registers) and name no column of it. Amounts
    in millions; `first` a period key of the table."""
    from audit.checks import ISSUER_RULES, statement_findings
    from server.audit import periods as statements

    out = []
    for y in sorted({c['y'] for c in dq if c['row'] == 'bal' and c['lvl'] == 'block' and c['code'] in BALANCE_ERRORS
                     and 0 <= c['y'] < co.grid['n']}):
        out.append({'rule': 'FIN-01', 'lvl': 'block', 'y': y, 'args': {}})
    index = {statements.period_of(k)[0]: i for i, k in enumerate(co.grid['keys'])}
    for f in statement_findings(co.ticker, statements.of_issuer(co), today or _today()):
        y = index.get(f.input.get('period'))
        if y is None or f.rule_code in ISSUER_RULES:
            continue
        args = {k: f.input[k] for k in AUDIT_ARGS if f.input.get(k) is not None}
        if 'first' in args:
            args['first'] = co.grid['keys'][index[args['first']]] if args['first'] in index else None
        out.append({'rule': f.rule_code, 'lvl': 'block' if f.severity == 'blocking' else 'warn', 'y': y, 'args': args})
    return out


ISSUER_ARGS = ('period', 'age_months', 'limit', 'first')


def issuer_findings(co: m.Issuer, today: date | None = None) -> list[dict[str, Any]]:
    """What the auditor says of the issuer as a whole (audit.checks.
    ISSUER_RULES): its latest report is stale, or it filed no annual report.
    They are not an error of a column, so the Quality tab says them on a line
    of their own, outside its counts: {rule, args}, `period` / `first` the
    auditor's period keys ('2025Q1')."""
    from audit.checks import ISSUER_RULES, statement_findings
    from server.audit import periods as statements

    return [{'rule': f.rule_code, 'args': {k: f.input[k] for k in ISSUER_ARGS if f.input.get(k) is not None}}
            for f in statement_findings(co.ticker, statements.of_issuer(co), today or _today())
            if f.rule_code in ISSUER_RULES]


def reports_told(grid: dict[str, Any], dq: list[dict[str, Any]], issuer: list[dict[str, Any]]) -> dict[str, Any] | None:
    """What the page says of the issuer's reports as a whole, None when there is
    nothing to say: the latest annual reports that are `absent` or lie there
    `unread` (a gap an annual report follows is not today's news), the `last`
    report there is, and whether that one is `old` — nothing newer was filed,
    of any length."""
    missing = {c['y']: c['code'] for c in dq if c['row'] == 'have'}
    keys, years = grid['keys'], [i for i in range(len(grid['keys'])) if i != grid.get('ytd')]
    run = []
    for i in reversed(years):
        if i not in missing:
            break
        run.append(i)
    unread = [keys[i] for i in reversed(run) if missing[i] == 'report_unreadable']
    absent = [keys[i] for i in reversed(run) if missing[i] != 'report_unreadable']
    last = next((keys[i] for i in reversed(range(len(keys))) if i not in missing), None)
    old = any(w['rule'] == 'FIN-08' for w in issuer)
    return {'unread': unread, 'absent': absent, 'last': last, 'old': old} if unread or absent or old else None


def joined_checks(page: list[dict], filings: list[dict]) -> list[dict]:
    """The page's own checks and the filings'. A period whose report is there
    without figures is not one without a report."""
    unread = {c['y'] for c in filings if c['code'] == 'report_unreadable'}
    return [c for c in page if not (c['y'] in unread and c['code'] in ('no_report', 'no_annual_report', 'balance_not_shown'))] + filings


def settled_checks(co: m.Issuer) -> list[dict[str, Any]]:
    """A year-end whose asset total the company page settled from the next
    year's opening (issuer_service.settled_assets): shown, and said where it
    comes from. Amounts in millions."""
    return [{'lvl': 'info', 'row': 'bal', 'y': s['y'], 'code': 'balance_from_next_opening', 'src': 'site',
             'args': {'filed': s['filed'], 'assets': s['assets'], 'periods': list(s['periods'])}}
            for s in getattr(co, 'settled', None) or []]


# ------------------------------------------------------------ the payload
def pl_filed(co: m.Issuer, i) -> bool:
    """Whether the period has an income statement: any of its profit and loss
    lines was filed, drawn or refuted. A period whose starting total is
    withheld (UZMK 9 мес. 2026: line 010 refuted) has one and is shown with
    the withheld line named, not replaced by another year; every tab picks
    its period by this one rule (`plFiled`)."""
    def at(rows, code):
        row = rows.get(code)
        return row[i] if row is not None and 0 <= i < len(row) else None
    return any(is_flow(co.kind, code) and (at(co.d, code) is not None or at(co.w, code) is not None or at(co.wr, code))
               for code in {*co.d, *co.w, *co.wr})


def lines_as_filed(co: m.Issuer) -> dict[str, list]:
    """{line: [None | {v, reason}]}: the refused lines as the page shows them,
    with a mark (`Issuer.filed`), or the reason alone where none may be shown.
    Kept apart from `lines`, which every calculated figure reads. A
    bank's net loans are drawn from its sound balances only, so where the
    balance does not add up the filed line 7г stands, marked as well."""
    out = dict(co.filed)
    if co.kind == 'bank':
        checked, row = m.bank_checked(co), list(out.get('NL') or [None] * co.grid['n'])
        for i, c in enumerate(checked):
            if c['NL'] is None and not c['bal'] and m._gt(co.g('NL', i), 0):
                row[i] = {'v': co.g('NL', i), 'reason': 'BALANCE_NOT_SOUND'}
        if any(row):
            out['NL'] = row
    return out


def opening_gap(co: m.Issuer) -> dict[str, Any] | None:
    """What is wrong with the revenue the page's first year would grow from,
    where that year has none: refused by a check, or filed as a nought."""
    was = co.opening
    if not was or was['v'] or co.g('F2010', 0) is None:
        return None
    return {'year': was['year'], 'reason': was['reason'], 'zero': was['v'] == 0}


def statement_view(co: m.Issuer) -> dict[str, Any]:
    n = co.grid['n']
    pl = bank_pl if co.kind == 'bank' else industry_pl
    view = {
        'kind': co.kind,
        'grid': {k: co.grid[k] for k in ('keys', 'ytd', 'months', 'ytdDate')},
        'lines': co.d,
        'asFiled': lines_as_filed(co),
        'corrected': co.corrected,
        'hist': m.history(co),
        'de': [m.debt_to_equity(co, i) for i in range(n)],
        'badBal': [not c['bal'] for c in m.bank_checked(co)] if co.kind == 'bank' else [m.bad_bal(co, i) for i in range(n)],
        'avail': m.avail_years(co),
        'auto': m.auto_year(co),
        'dq': m.dq_checks(co) + settled_checks(co),
        'pl': [pl(co, i) for i in range(n)],
        'plFiled': [pl_filed(co, i) for i in range(n)],
        'held': m.held_lines(co),
        'bs': balance_view(co),
    }
    view['audit'] = audit_findings(co, view['dq'])
    view['auditIssuer'] = issuer_findings(co)
    if co.twelve:
        view['twelve'] = {**{k: co.twelve.get(k) for k in ('end', 'base', 'old', 'old_balance', 'one_off')}, 'metrics': issuer_twelve.drawn(co.twelve),
                          'deduction': (co.twelve.get('deduction') or {}).get('source'),
                          **({'growth': co.twelve['growth']} if co.twelve.get('growth') else {})}
    if (gap := opening_gap(co)):
        view['opening'] = gap
    if co.kind == 'bank':
        view['checked'] = m.bank_checked(co)
        view['plOk'] = [m.bank_pl_ok(co, i) for i in range(n)]
    return view


# What the tabs say of a figure they do not show (model.js balanceWhy, reasons.js).
_WHY_BALANCE = frozenset({'balance_not_shown', 'balance_filings_differ', 'balance_filing_unsound'})


def for_reader(view: dict[str, Any]) -> dict[str, Any]:
    """The page as a reader is served it: without the auditor's tables (`dq`,
    `audit`, `auditIssuer`), which are the administrator's
    (`/api/admin/catalog/issuer/{t}/quality`). `why` keeps of them only the
    reasons the tabs give for a period or a line that is not shown."""
    if 'dq' not in view:
        return view
    withheld = {(i, x.get('form'), x.get('line')) for i, p in enumerate(view.get('pl') or []) for x in (p or {}).get('withheld') or ()}

    def told(c):
        a = c.get('args') or {}
        return (c['row'] == 'have' or c['code'] == 'close_shifted' or c['row'] == 'bal' and (c['lvl'] == 'block' or c['code'] in _WHY_BALANCE)
                or c['code'] == 'filing_sum' and a.get('col') == 'current' and (c['y'], a.get('form'), a.get('line')) in withheld)
    return {**{k: v for k, v in view.items() if k not in ('dq', 'audit', 'auditIssuer')},
            'why': [{k: c[k] for k in ('row', 'y', 'code', 'args')} for c in view['dq'] if told(c)]}


# ------------------------------------------------------- currency
def _scale(v, rate):
    return None if v is None or rate is None else v / rate


def _dq_arg(c, k, v, flow_rate, stock_rate):
    """One argument of a check in dollars: amounts at the period's rate;
    shares, multiples, line numbers and period labels as they are. A report
    outside the page's periods (y = -1) has no rate there: its amounts are
    left out in dollars rather than shown in sum."""
    if k in ('pct', 'times', 'lines') or not isinstance(v, (int, float)) or isinstance(v, bool):
        return v
    if c['y'] < 0:
        return None
    flow = c['code'] in DQ_FLOW_ARGS or (c.get('row') == 'filing' and str(c['args'].get('form', '')).endswith(('PL', 'F2')))
    return _scale(v, flow_rate(c['y']) if flow else stock_rate(c['y']))


def convert_as_filed(kind, rows, flow_rate, stock_rate, amount='v'):
    """`asFiled` in dollars, or `corrected` by its `filed`. An amount without a rate for its period is not shown."""
    def cell(x, rate):
        if not x or x[amount] is None:
            return x
        return {**x, amount: _scale(x[amount], rate)} if rate else None
    return {code: [cell(x, flow_rate(i) if is_flow(kind, code) else stock_rate(i)) for i, x in enumerate(row)]
            for code, row in rows.items()}


def convert_view(view: dict[str, Any], rates: list[dict | None]) -> dict[str, Any]:
    """The same view in dollars: amounts divided by the period's rate
    (`{'flow': …, 'stock': …}` sum per dollar), percentages untouched."""
    kind = view['kind']

    def flow_rate(i):
        return (rates[i] or {}).get('flow')

    def stock_rate(i):
        return (rates[i] or {}).get('stock')

    out = dict(view)
    out['lines'] = {code: [_scale(v, flow_rate(i) if is_flow(kind, code) else stock_rate(i)) for i, v in enumerate(row)]
                    for code, row in view['lines'].items()}
    out['asFiled'] = convert_as_filed(kind, view['asFiled'], flow_rate, stock_rate)
    out['corrected'] = convert_as_filed(kind, view['corrected'], flow_rate, stock_rate, 'filed')
    out['hist'] = [{k: _scale(v, flow_rate(i)) if k in HIST_FLOW else _scale(v, stock_rate(i)) if k in HIST_STOCK else v
                    for k, v in h.items()} for i, h in enumerate(view['hist'])]
    if 'checked' in view:
        out['checked'] = [{k: (_scale(v, stock_rate(i)) if k in CHECKED_STOCK else _scale(v, flow_rate(i)) if k in CHECKED_FLOW
                              else {p: _scale(x, stock_rate(i)) for p, x in v.items()} if k == 'DD' and v else v)
                           for k, v in c.items()} for i, c in enumerate(view['checked'])]
    pls = []
    for i, p in enumerate(view['pl']):
        r = flow_rate(i)
        if 'withheld' in p:
            pls.append({**p, 'withheld': [{**x, 'filed': _scale(x['filed'], r)} for x in p['withheld']]})
            continue
        b = p['bridge']
        bridge_usd = {'segs': [{**s, 'v': _scale(s['v'], r), 'a': _scale(s['a'], r), 'b': _scale(s['b'], r),
                                'sub': [{**x, 'v': _scale(x['v'], r)} for x in s['sub']]} for s in b['segs']],
                      'lo': _scale(b['lo'], r), 'hi': _scale(b['hi'], r)}
        f = p['flow']
        if 'error' not in f:
            f = {**f, 'chain': [{**c, 'v': _scale(c['v'], r)} for c in f['chain']],
                 'steps': [{side: [{**x, 'v': _scale(x['v'], r)} for x in st[side]] for side in ('ins', 'outs')} for st in f['steps']]}
            if 'src' in f:
                f['src'] = [{**x, 'v': _scale(x['v'], r)} for x in f['src']]
        pls.append({'bridge': bridge_usd, 'flow': f})
    out['pl'] = pls
    periods = []
    for i, row in enumerate(view['bs']['periods']):
        if row is None:
            periods.append(None)
            continue
        r = stock_rate(i)
        conv = {side: {'total': _scale(row[side]['total'], r), 'parts': [{**x, 'v': _scale(x['v'], r)} for x in row[side]['parts']]}
                for side in ('assets', 'funding')}
        if 'iea' in row:
            conv['iea'], conv['iea_share'] = _scale(row['iea'], r), row['iea_share']
        periods.append(conv)
    out['bs'] = {'from': view['bs']['from'], 'periods': periods}
    out['dq'] = [{**c, 'args': {k: _dq_arg(c, k, v, flow_rate, stock_rate) for k, v in c['args'].items()}} for c in view['dq']]
    out['audit'] = [{**w, 'args': {k: _scale(v, flow_rate(w['y'])) if k in AUDIT_FLOW_ARGS else v for k, v in w['args'].items()}}
                    for w in view.get('audit') or []]
    return out
