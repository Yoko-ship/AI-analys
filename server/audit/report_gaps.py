"""What is missing or wrong in the issuers' reports, as the site holds them:
the rows of the administrator's workbook (`report_gaps_xlsx` draws it).

It fills in nothing and judges nothing anew. Which reports are listed and
which main lines are empty is `catalogue.history`'s coverage, the arithmetic
is `filing_checks`', the findings are the auditor's; here they are put side by
side, each fault once. «Нет на сайте» is a fact about the site: whether the
issuer filed is known to Openinfo.uz only.
"""
from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
import time
from typing import Any

from admin_data import DISCLOSURE_OPENS_DAYS, DISCLOSURE_WINDOW_DAYS
from audit import filed_lines, store
from catalogue import history, read_batch
from catalogue.storage import get_catalog_conn
from server import parallel
from server.audit import review, statements
from server.audit.periods import TOTALS, period_of
from server.catalog import filing_checks, peer_pack
from unified.periods import month_end

FROM_YEAR = 2020           # year ends
INTERIM_FROM_YEAR = 2022   # three, six and nine months
# When a report is late: the disclosure window of the «Источник» screen.
DUE_DAYS = DISCLOSURE_OPENS_DAYS + DISCLOSURE_WINDOW_DAYS
LIMIT_S = 10 * 60          # of reading the filings
CHUNK = 24                 # issuers read between two looks at the clock

ABSENT, UNREAD, UNREADABLE = 'нет отчёта на сайте', 'отчёт есть, цифры не загружены', 'не удалось прочитать'
READ, UNDATED, EVERY = 'прочитан', 'период не определён', 'все периоды'
FROM_NEIGHBOUR = 'Цифры на сайте взяты из отчёта за другой период'
WITHHELD = 'Сумма в отчёте есть, но в показатели не взята'
STANDARDS = {'NSBU': 'НСБУ', 'MSFO': 'МСФО'}
KINDS = {'bank': 'банк', 'insurance': 'страховая компания'}
SEVERITIES = {'blocking': 'ошибка', 'warning': 'предупреждение', 'info': 'к сведению'}
CULPRITS = {'ours': 'сайт', 'issuer': 'эмитент', 'both': 'эмитент и сайт', 'unclear': 'не определено'}
FORMS = {'F1': 'Форма №1', 'F2': 'Форма №2', 'BANK_BS': 'Баланс банка', 'BANK_PL': 'Отчёт о прибылях и убытках банка',
         'INSURANCE_BS': 'Баланс страховщика', 'INSURANCE_PL': 'Отчёт о финансовых результатах страховщика'}
FILING_TITLES = {
    'filing_sum': 'Итог не равен сумме своих строк',
    'filing_net': 'Сумма за вычетом резерва не равна брутто минус резерв',
    'filing_reserve_added': 'Резерв прибавлен, а не вычтен',
    'filing_gross_in_header': 'Сумма записана в заголовочную строку',
    'filing_opening_empty': 'Графа «на начало периода» заполнена нулями',
}
# The main lines (catalogue.history's required fields): their names, a bank's
# own where its form has another line in that place, and where a filing states them.
NAMES = {'revenue': 'Выручка', 'net_income': 'Чистая прибыль', 'total_assets': 'Активы', 'total_equity': 'Собственный капитал',
         'total_liabilities': 'Обязательства', 'cash': 'Денежные средства', 'gross_profit': 'Валовая прибыль',
         'operating_income': 'Операционная прибыль', 'operating_expenses': 'Операционные расходы',
         'interest_income': 'Процентные доходы', 'interest_expense': 'Процентные расходы'}
BANK_NAMES = {'revenue': 'Процентные доходы', 'gross_profit': 'Чистый доход до операционных расходов',
              'operating_income': 'Прибыль до уплаты налогов'}
STATED_IN = {
    'revenue': ('F2:010', 'INSURANCE_PL:060', 'BANK_PL:1л'), 'net_income': ('F2:270', 'INSURANCE_PL:320', 'BANK_PL:11'),
    'total_assets': ('F1:400', 'INSURANCE_BS:490', 'BANK_BS:14'), 'total_equity': ('F1:480', 'INSURANCE_BS:570', 'BANK_BS:30'),
    'total_liabilities': ('F1:770', 'INSURANCE_BS:1190', 'BANK_BS:25'), 'cash': ('F1:320', 'INSURANCE_BS:410', 'BANK_BS:1'),
    'gross_profit': ('F2:030', 'INSURANCE_PL:080', 'BANK_PL:6'), 'operating_income': ('F2:100', 'INSURANCE_PL:150', 'BANK_PL:9'),
    'operating_expenses': ('F2:040', 'INSURANCE_PL:090', 'BANK_PL:7з')}
_FIELD_AT = {line: field for field, lines in STATED_IN.items() for line in lines}
_BALANCE = ('total_assets', 'total_equity', 'total_liabilities')
# The rules about reports. FIN-25 is not one: it asks the owner for a table.
RULE_GROUPS, OTHER_RULES, LEFT_OUT = ('FIN',), ('CALC-04', 'CALC-06'), ('FIN-25',)
# What is wrong when such a rule has a finding. The rule's own title states what
# is right («капитал строго больше нуля»), so it is never shown as the fault.
FAULT_TITLES = {
    'FIN-01': 'Баланс не сходится или не прошёл проверку',
    'FIN-02': 'Активы в отчётности и в коэффициентах расходятся',
    'FIN-03': 'Выручка за часть года не согласуется с годовой',
    'FIN-04': 'Валовая прибыль больше выручки',
    'FIN-05': 'Чистая прибыль больше валовой прибыли',
    'FIN-06': 'Суммы отличаются от соседних лет в 20 раз и больше',
    'FIN-07': 'Выручка с начала года больше годовой',
    'FIN-08': 'Последний отчёт устарел',
    'FIN-09': 'Нет ни одного годового отчёта',
    'FIN-10': 'Выручка равна нулю при ненулевой капитализации',
    'FIN-11': 'Собственный капитал равен нулю или отрицательный',
    'FIN-12': 'Период отчётности и период коэффициентов не совпадают',
    'FIN-13': 'Заполнены не все обязательные поля отчётности',
    'FIN-14': 'Строка равна нулю, а в соседних отчётах заполнена',
    'FIN-15': 'Прибыль до налога меньше чистой прибыли',
    'FIN-16': 'Итог равен нулю при заполненных слагаемых',
    'FIN-17': 'Показатели выведены без пометки, а баланс не сходится',
    'FIN-18': 'Выручка за 9 месяцев больше годовой',
    'FIN-19': 'Дубль отчётности за один период',
    'FIN-20': 'Выручка отрицательная',
    'FIN-21': 'Конец года не совпадает с началом года в отчётах следующего',
    'FIN-22': 'Цифра банка не совпадает с внешней таблицей или её нет на сайте',
    'FIN-23': 'Итоги года изменены в отчётах следующего года',
    'FIN-24': 'Отчёт загружен, но цифры в нём не прочитаны',
    'FIN-26': 'Резервы банка больше половины его кредитов',
    'FIN-27': 'Одна строка отличается от обоих соседних лет в 10 раз и больше',
    'FIN-28': 'Два года совпадают: похоже, один отчёт загружен дважды',
    'FIN-29': 'Строки отчёта не сходятся между собой',
    'CALC-04': 'Резервы и прочие доходы банка больше 5% кредитов: возможна разовая операция',
    'CALC-06': 'Отчёт устарел',
}

Period = tuple[int, int]   # (2025, 0) is the year, (2026, 3) its nine months


def today() -> date:
    return date.today()


def _end(period: Period) -> date:
    return month_end(period[0], (period[1] or 4) * 3)


def _label(period: Period) -> str:
    return period_of(_end(period).isoformat())[1]


def _of_key(key: Any) -> Period | None:
    """'2025', '2025A', '2026Q3' or a balance date; a fourth quarter is the year."""
    text = str(key or '').removesuffix('A').removeprefix('asof:')
    if len(text) == 10:
        year, quarter = int(text[:4]), (int(text[5:7]) + 2) // 3
    else:
        year, _, quarter = text.partition('Q')
        if not (year.isdigit() and (quarter or '0').isdigit()):
            return None
        year, quarter = int(year), int(quarter or 0)
    return None if quarter > 4 else (year, 0 if quarter == 4 else quarter)


def _covered(period: Period) -> bool:
    return period[0] >= (INTERIM_FROM_YEAR if period[1] else FROM_YEAR) and _end(period) < today()


def expected() -> list[Period]:
    """The periods whose reports were due by today."""
    day = today()
    return [p for year in range(FROM_YEAR, day.year + 1) for p in ((year, 1), (year, 2), (year, 3), (year, 0))
            if _covered(p) and _end(p) + timedelta(days=DUE_DAYS) <= day]


# ------------------------------------------------------------------- reading
def read_filings(ticker: str) -> dict[str, Any]:
    """One issuer's stored filings: their arithmetic errors, and per period what
    they state on the main lines. Raises when they cannot be read."""
    docs = filing_checks.issuer_docs(ticker)
    names, held, unread = {}, {}, set(filed_lines.unread_years(docs))
    for slot, doc in filing_checks.as_read(docs):
        stated, filled, any_amount = {}, set(), False
        for row in doc.get('rows') or []:
            line, cell = f"{row.get('source_form')}:{row.get('source_code')}", row.get('current') or {}
            names.setdefault((slot, line), filed_lines.line_name(row.get('raw_label')))
            amount = filed_lines.number(cell.get('value') if cell.get('value') is not None else cell.get('filed_amount'))
            any_amount = any_amount or bool(amount)
            if amount is not None and line in _FIELD_AT:
                filled.add(_FIELD_AT[line])
            # A filing whose unit nobody could tell states a sum, not how much.
            if amount and line in _FIELD_AT:
                stated.setdefault(_FIELD_AT[line], {'line': line, 'filed': None if doc.get('quality') == 'blocked' else amount / 1e3})
        held[_of_key(slot)] = {'stated': stated, 'filled': filled, 'read': any_amount and doc.get('period_end') not in unread,
                               'url': next((f['source_url'] for f in doc.get('source_forms') or [] if f.get('source_url')), None)}
    errors = [{**e['args'], 'rule': e['code'], 'name': names.get((e['args']['period'], f"{e['args']['form']}:{e['args']['line']}"))}
              for e in filing_checks.dq_entries({'index': {}}, docs) if e['lvl'] == 'warn']
    return {'held': held, 'errors': errors}


def _all_filings(tickers: list[str]) -> dict[str, dict | None]:
    until, out = time.monotonic() + LIMIT_S, {}
    for start in range(0, len(tickers), CHUNK):
        if time.monotonic() >= until:
            raise TimeoutError('reading the stored filings took too long')
        part = tickers[start:start + CHUNK]
        out.update((ticker, None if error else found) for ticker, (found, error) in zip(part, parallel.each(read_filings, part)))
    return out


def _listed() -> tuple[dict[tuple, str | None], list[dict]]:
    """({(ticker, form, period): link}, the reports without a period)."""
    conn = get_catalog_conn()
    try:
        rows = [dict(r) for r in conn.execute("SELECT ticker, report_form, period_type, year, quarter, pdf_url, excel_url, excel_url_form1 "
                                              "FROM catalog_reports WHERE report_form IN ('NSBU','MSFO') ORDER BY published_at")]
    finally:
        conn.close()
    dated, undated = {}, []
    for row in rows:
        row['url'] = row['pdf_url'] or row['excel_url'] or row['excel_url_form1']
        period = None if row['period_type'] == 'quarter' and not row['quarter'] else _of_key(f"{row['year']}Q{row['quarter'] or 0}")
        if period is None:
            undated.append(row)
        else:
            dated[row['ticker'], row['report_form'], period] = row['url']
    return dated, _still_undated(undated)


def _still_undated(rows: list[dict]) -> list[dict]:
    """Without the IFRS files whose period was settled when they were published."""
    from financial_ingestion.publication import catalog_labels

    known = {ticker: catalog_labels(ticker) for ticker in {r['ticker'] for r in rows if r['report_form'] == 'MSFO'}}
    return [r for r in rows if r['pdf_url'] not in known.get(r['ticker'], {})]


def open_findings() -> list[dict[str, Any]]:
    """The auditor's open findings about reports; a rejected one is not open."""
    return [f for f in store.find_findings(limit=20000) if f['ticker'] and f['rule_code'] not in LEFT_OUT
            and (f['rule_code'].split('-')[0] in RULE_GROUPS or f['rule_code'] in OTHER_RULES)]


# --------------------------------------------------------------- putting together
def collect() -> dict[str, Any]:
    """{issuers, missing, empty, errors: rows; partial: whether an issuer could
    not be read; when, and for which periods}. Blocking, for a background thread."""
    with read_batch.scope():
        companies = peer_pack.universe()
        coverage = {form: history.get_financial_history_coverage(form, unlisted=True) for form in STANDARDS}
        listed, undated = _listed()
        shown, failed = statements.read_all()
        filings = _all_filings([c['ticker'] for c in companies])
        found: dict[str, list[dict]] = {}
        for f in open_findings():
            for name in f['ticker'].split(', '):
                found.setdefault(name.upper(), []).append(f)
        due, run = expected(), store.latest_run()
        out: dict[str, Any] = {'issuers': [], 'missing': [], 'empty': [], 'errors': []}
        for company in companies:
            tickers = company.get('tickers') or [company['ticker']]
            one = _Issuer(company, filings[company['ticker']], {f: coverage[f].get(company['ticker']) or {} for f in STANDARDS},
                          {(form, period): url for (t, form, period), url in listed.items() if t in tickers},
                          [r for r in undated if r['ticker'] in tickers], shown.get(company['ticker'].upper()),
                          [f for t in tickers for f in found.get(t.upper(), [])], due)
            one.add_to(out, readable=filings[company['ticker']] is not None and company['ticker'].upper() not in failed)
    return {**out, 'partial': any(r['state'] == UNREADABLE for r in out['issuers']), 'day': today(),
            'prepared_at': datetime.now(timezone.utc), 'audit_at': (run or {}).get('finished_at'), 'periods': [_label(p) for p in due]}


class _Issuer:
    def __init__(self, company, filings, coverage, listed, undated, shown, findings, due):
        self.company, self.listed, self.undated, self.findings, self.due = company, listed, undated, findings, due
        self.held, self.filing_errors = (filings or {}).get('held') or {}, (filings or {}).get('errors') or []
        self.kind = company.get('kind')
        self.shown = {_of_key(p['period']): p for p in (shown or {}).get('periods') or []}
        self.totals = dict(zip((line.split(':')[1] for line in TOTALS[(shown or {}).get('kind') or 'industry']), _BALANCE))
        collected = {form: {_of_key(p) for p in c.get('periods') or []} - {_of_key(p) for p in c.get('missing_periods') or []} - {None} for form, c in coverage.items()}
        # A period with every main line empty is a report without figures, not a report with nine empty lines.
        self.empty = {form: {_of_key(p): fields for p, fields in (c.get('missing_fields') or {}).items() if _of_key(p) in collected[form]} for form, c in coverage.items()}
        self.loaded = {form: periods - {p for p, fields in self.empty[form].items() if len(fields) == len(coverage[form]['required'])} for form, periods in collected.items()}
        for period, doc in self.held.items():
            if doc['read'] and period not in self.loaded['NSBU']:   # the statement tables read the filing itself
                self.loaded['NSBU'].add(period)
                self.empty['NSBU'][period] = [field for field in coverage['NSBU'].get('required') or [] if field not in doc['filled']]

    def _row(self, period, standard='NSBU', **values):
        url = self.listed.get((standard, period)) or (self.held.get(period, {}).get('url') if standard == 'NSBU' else None)
        return {'ticker': self.company['ticker'], 'company': self.company['name'], 'standard': STANDARDS[standard],
                'period': _label(period) if period else None, 'order': _end(period) if period else date.min, 'url': url, **values}

    def missing(self) -> list[dict]:
        listed = {period for form, period in self.listed if form == 'NSBU'}
        here = listed | set(self.held) | self.loaded['NSBU']
        rows = [{**self._row(None, status=ABSENT, note=None), 'period': EVERY}] if not here and not any(r['report_form'] == 'NSBU' for r in self.undated) else []
        first = min(map(_end, here), default=None)
        for period in sorted({*self.due, *filter(_covered, here)}, key=_end):
            if period in self.loaded['NSBU'] or first is None or _end(period) < first:
                continue
            rows.append(self._row(period, status=UNREAD if period in here else ABSENT, note=FROM_NEIGHBOUR if period in self.shown else None))
        rows += [self._row(p, 'MSFO', status=UNREAD, note=None) for form, p in self.listed if form == 'MSFO' and _covered(p) and p not in self.loaded['MSFO']]
        rows += [{**self._row(None, r['report_form'], status=UNREAD, note=None), 'period': UNDATED, 'url': r['url']} for r in self.undated]
        return rows

    def lines(self) -> tuple[list[dict], list[dict]]:
        """The empty main lines, and those the filing does state."""
        empty, withheld = [], {}
        for form, periods in self.empty.items():
            for period, fields in periods.items():
                if period not in self.loaded[form] or not _covered(period):
                    continue
                stated = self.held.get(period, {}).get('stated') or {} if form == 'NSBU' else {}
                for field in fields:
                    if field in stated:
                        withheld[period, field] = stated[field]
                    else:
                        empty.append(self._row(period, form, line=self._name(field, form)))
        for period, x in self.shown.items():
            stated = self.held.get(period, {}).get('stated') or {}
            withheld.update({(period, self.totals[code]): stated[self.totals[code]] for code in x.get('refuted') or () if self.totals.get(code) in stated})
        return empty, [self._row(period, severity='warning', rule='withheld', title=WITHHELD, detail=None, culprit='unclear', first_seen=None,
                                 **_line(x['line']), name=self._name(field, 'NSBU'), column=None, filed=x['filed'], field=field) for (period, field), x in withheld.items()]

    def _name(self, field, form):
        return (BANK_NAMES if self.kind == 'bank' and form == 'NSBU' else {}).get(field) or NAMES.get(field, field)

    def errors(self, missing, empty, withheld) -> list[dict]:
        findings, seen = [], set()
        for f in self.findings:
            said = f['rule_code'], f['metric'], f['message']
            if said not in seen:   # both share classes carry the issuer's finding
                seen.add(said)
                findings.append(f)
        rules = {f['rule_code'] for f in findings}
        unread = {r['period'] for r in missing if r['status'] == UNREAD}
        totals = {((f['input'] or {}).get('line'), _of_key(review.end_of(f))): f for f in findings if f['rule_code'] == 'FIN-16'}
        rows, summed = [], set()
        for e in self.filing_errors:
            line, period = f"{e['form']}:{e['line']}", _of_key(e['period'])
            same = totals.get((line, period)) if e['rule'] == 'filing_sum' and e['col'] == 'current' else None
            summed.add((line, period)) if e['col'] == 'current' else None
            rows.append(self._row(period, severity='warning', rule=e['rule'], title=FILING_TITLES.get(e['rule'], e['rule']), detail=_detail(e), culprit='issuer',
                                  first_seen=same and same['first_seen'], **_line(line), name=e['name'], column='на начало / прошлый период' if e['col'] == 'previous' else 'отчётный период',
                                  filed=e.get('filed'), computed=e.get('computed'), diff=e.get('diff')))
        balance, marked = set(), []
        for f in findings:
            rule, end = f['rule_code'], review.end_of(f)
            period = _of_key(end)
            if ((rule == 'FIN-16' and ((f['input'] or {}).get('line'), period) in summed) or (rule == 'FIN-24' and period and _label(period) in unread)
                    or (rule == 'CALC-06' and 'FIN-08' in rules) or (rule == 'FIN-13' and (empty or withheld))):
                continue   # said already, on this sheet or its own
            if rule == 'FIN-01':
                balance.add(period)
            if rule == 'FIN-29':
                marked.append((f, period))
                continue
            rows.append(self._row(period, severity=f['severity'], rule=rule, title=FAULT_TITLES.get(rule) or _sentence(f['message']), detail=_sentence(f['message']),
                                  culprit=review.culprit_of(rule, [f]), first_seen=f['first_seen']))
        rows += [r for r in withheld if (f"{r['form_code']}:{r['code']}", _of_key(r['order'].isoformat())) not in summed
                 and not (r['field'] in _BALANCE and _of_key(r['order'].isoformat()) in balance)]
        # Of the lines the catalogue marks, those no row above has named.
        told = summed | {(f"{r['form_code']}:{r['code']}", _of_key(r['order'].isoformat())) for r in withheld}
        for f, period in marked:
            lines = [x for x in f['input'].get('lines') or [] if (x['line'], period) not in told and not (period in balance and _FIELD_AT.get(x['line']) in _BALANCE)]
            if lines:
                rows.append(self._row(period, severity=f['severity'], rule=f['rule_code'], title=FAULT_TITLES['FIN-29'], culprit=review.culprit_of(f['rule_code'], [f]), first_seen=f['first_seen'],
                                      detail='; '.join(dict.fromkeys(f"«{x['label']}»: {x['why']}" for x in lines))))
        return rows

    def add_to(self, out, *, readable):
        missing, (empty, withheld) = (self.missing(), self.lines()) if readable else ([self._row(None, status=UNREADABLE, note=None)], ([], []))
        errors = self.errors(missing, empty, withheld)
        for rows in (missing, empty, errors):
            rows.sort(key=lambda r: r['order'], reverse=True)
        out['missing'] += missing
        out['empty'] += empty
        out['errors'] += [{**r, 'severity': SEVERITIES.get(r['severity'], r['severity']), 'culprit': CULPRITS.get(r['culprit'], CULPRITS['unclear'])} for r in errors]
        latest = max(self.loaded['NSBU'], key=_end, default=None)
        count = lambda rows, **same: sum(all(r[k] == v for k, v in same.items()) for r in rows)  # noqa: E731
        out['issuers'].append({'ticker': self.company['ticker'], 'company': self.company['name'], 'kind': KINDS.get(self.kind, 'предприятие'),
                               'state': READ if readable else UNREADABLE, 'latest': _label(latest) if latest else None,
                               **(dict(absent=count(missing, status=ABSENT), unread=count(missing, status=UNREAD), empty=len(empty)) if readable else dict(absent=None, unread=None, empty=None)),
                               'blocking': count(errors, severity='blocking'), 'warnings': count(errors, severity='warning'), 'notes': count(errors, severity='info')})


def _line(line):
    form, code = line.split(':', 1)
    return {'form_code': form, 'form': FORMS.get(form, form), 'code': None if code == 'None' else code}


def _sentence(text):
    return text[:1].upper() + text[1:]


def _detail(e) -> str | None:
    """Which lines were compared, by their numbers."""
    if e['rule'] == 'filing_sum':
        parts = ' + '.join(e['parts']).replace('+ -', '− ')
        return f"стр. {e['line']} должна быть равна: {parts}"
    if e['rule'] in ('filing_net', 'filing_reserve_added'):
        return f"стр. {e['line']} должна быть равна: {' + '.join(e['gross_lines'])} − {e['reserve_line']}"
    if e['rule'] == 'filing_gross_in_header':
        return f"стр. {e['line']} равна нулю, а {e['header_value']:,.1f} млн сум стоит в стр. {e['header']}".replace(',', ' ')
    return None
